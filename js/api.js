/**
 * Google Apps Script Bridge (POST text/plain + redirect: follow + 25s timeout + strict URL validation)
 * + Direct optional Gemini Free Tier in-app caller (using user's own local API key via x-goog-api-key header)
 * + Open Food Facts EAN lookup (product endpoint only, 10s AbortController timeout)
 */
import { kvGet, getOutbox, removeOutboxIds } from './db.js';

export async function getSyncConfig() {
  return (await kvGet('sync_config', { webAppUrl: '', appToken: '', localGeminiKey: '' })) || { webAppUrl: '', appToken: '', localGeminiKey: '' };
}

export function validateGasUrl(url) {
  const u = String(url || '').trim();
  if (!u) return { ok: false, code: 'EMPTY', msg: 'Cola o URL da Aplicação Web (/exec).' };
  if (u.includes('/home/projects/') || u.includes('/edit')) {
    return {
      ok: false,
      code: 'EDITOR_URL',
      msg: 'Esse é o link do Editor do Apps Script! Precisas do link da Aplicação Web (Implementar → Nova implementação → Aplicação Web → começa por https://script.google.com/macros/s/... e termina em /exec).'
    };
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(\?.*)?$/.test(u)) {
    return {
      ok: false,
      code: 'BAD_FORMAT',
      msg: 'O URL deve começar por https://script.google.com/macros/s/... e terminar em /exec.'
    };
  }
  return { ok: true, url: u };
}

export async function postGas(action, extra = {}, timeoutMs = 25000) {
  const cfg = await getSyncConfig();
  if (!cfg.webAppUrl || !cfg.appToken) {
    return { ok: false, error: 'NOT_CONFIGURED' };
  }
  const check = validateGasUrl(cfg.webAppUrl);
  if (!check.ok) {
    return { ok: false, error: check.code, detail: check.msg };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(check.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      signal: ctrl.signal,
      body: JSON.stringify({ token: cfg.appToken, action, ...extra })
    });
    if (!res.ok) return { ok: false, error: `HTTP_${res.status}` };
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { ok: false, error: 'RESPOSTA_HTML_OU_PERMISSAO', detail: 'O Apps Script devolveu HTML em vez de JSON — confirma que "Quem tem acesso" está definido como "Qualquer pessoa" na implementação.' };
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, error: 'TIMEOUT_25S' };
    }
    return { ok: false, error: 'REDE_OU_URL_INVALIDO' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * In-app direct Gemini recipe generation (runs inside Fitness Lab without leaving the app!)
 * Returns an aiDraft payload validated deterministically by FitnessEngine.validateAiRecipe.
 */
export async function generateRecipeWithGeminiDirect(apiKey, pantryItems, flavorSystems, targets) {
  const key = String(apiKey || '').trim();
  if (!key || !navigator.onLine) return { ok: false, error: 'NO_LOCAL_KEY' };

  const schema = {
    type: 'object',
    properties: {
      title_pt: { type: 'string' },
      tagline_pt: { type: 'string' },
      prep_min: { type: 'integer' },
      ingredient_ids: { type: 'array', items: { type: 'string' } },
      flavor_id: { type: 'string' },
      method: { type: 'string' },
      steps_pt: { type: 'array', items: { type: 'string' } }
    },
    required: ['title_pt', 'tagline_pt', 'prep_min', 'ingredient_ids', 'flavor_id', 'steps_pt']
  };

  const ingList = (Array.isArray(pantryItems) ? pantryItems : [])
    .slice(0, 24)
    .map((i) => (typeof i === 'string' ? i : `${i.id}: ${String(i.name || '').split('(')[0].trim()} [${i.role || 'item'}]`))
    .join('; ');
  const flavList = (Array.isArray(flavorSystems) ? flavorSystems : [])
    .slice(0, 12)
    .map((f) => `${f.id}: ${f.name}`)
    .join('; ');

  const prompt = [
    `Cria 1 receita apetitosa em Português de Portugal (comida real, NÃO pareça dieta!) usando APENAS IDs exatos da despensa fornecida.`,
    `Despensa disponível (escolhe exatamente 1 proteína [protein] + 1 hidrato [carb] e opcionalmente 1-2 extras): ${ingList}.`,
    `Molhos compatíveis (escolhe 1 flavor_id exato): ${flavList}.`,
    `Alvo por dose: ~${targets?.targetKcal || 540} kcal e >=${targets?.targetProt || 40} g proteína (os pesos exatos e macros serão calculados determinísticamente pelo motor).`,
    `Regras obrigatórias: ZERO leite líquido; 4-6 passos práticos e detalhados em steps_pt; method deve ser um de: airfryer, pan, oven, boiled, stew, ready.`
  ].join(' ');

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const modelId of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 22000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature: 0.65
        }
      };
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        signal: ctrl.signal,
        body: JSON.stringify(body)
      });
      clearTimeout(timer);
      if (resp.ok) {
        const parsed = await resp.json();
        const txt = parsed?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (txt) {
          const data = JSON.parse(txt);
          return { ok: true, model: modelId, data };
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: 'GEMINI_DIRECT_FAILED' };
}

export async function generateLiveCoachWithGeminiDirect(apiKey, snapshot) {
  const key = String(apiKey || '').trim();
  if (!key || !navigator.onLine) return { ok: false, error: 'NO_LOCAL_KEY' };
  const schema = {
    type: 'object',
    properties: {
      badge: { type: 'string' },
      tone: { type: 'string', enum: ['positive', 'focus', 'caution', 'recovery', 'review'] },
      observation: { type: 'string' },
      priority_title: { type: 'string' },
      why_it_matters: { type: 'string' },
      next_step: { type: 'string' }
    },
    required: ['badge', 'tone', 'observation', 'priority_title', 'why_it_matters', 'next_step']
  };
  const prompt =
    'És o Head Coach de força e recomposição corporal (PT-PT, trata por tu, estilo Eric Helms / Greg Nuckols / Mike Israetel: leitura cruzada real dos dados primeiro, 1 única prioridade tática para as próximas horas, autonomia sem culpa). ' +
    'Regras invioláveis: (1) Cruza ≥2 domínios reais do JSON com números exatos em "observation". (2) Se protein_g >= protein_target_g - 5 e rem_kcal > 200, NUNCA peças mais proteína — orienta para hidratos/glicogénio e gordura boa até 45g. (3) ZERO leite líquido. (4) PROIBIDO clichés ("bebe água", "trabalha nos bastidores", "força campeão", "sem dados da balança hoje"). (5) Total dos 4 textos <= 75 palavras. Snapshot ao vivo: ' +
    JSON.stringify(snapshot || {});
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const modelId of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 16000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.45 }
        })
      });
      clearTimeout(timer);
      if (resp.ok) {
        const parsed = await resp.json();
        const txt = parsed?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (txt) {
          const briefing = JSON.parse(txt);
          if (briefing && briefing.observation) return { ok: true, model: modelId, briefing };
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: 'GEMINI_COACH_FAILED' };
}

export async function flushOutbox() {
  const items = await getOutbox();
  if (!items.length) return { ok: true, flushed: 0, remaining: 0 };
  if (!navigator.onLine) return { ok: false, error: 'OFFLINE', remaining: items.length };

  try {
    const resp = await postGas('syncBatch', { items });
    if (resp && resp.ok) {
      await removeOutboxIds(items.map((i) => i.client_uuid));
      return { ok: true, flushed: items.length, remaining: 0 };
    }
    return { ok: false, error: resp?.error || 'SYNC_FAILED', detail: resp?.detail, remaining: items.length };
  } catch (err) {
    return { ok: false, error: String(err), remaining: items.length };
  }
}

export async function requestBackgroundSync() {
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.sync.register('flush-queue');
    } catch {}
  }
}

export async function lookupOpenFoodFactsEan(ean, timeoutMs = 10000) {
  const clean = String(ean || '').replace(/[^0-9]/g, '');
  if (clean.length < 8) return { ok: false, error: 'Código de barras inválido (mínimo 8 dígitos).' };

  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json?fields=product_name,brands,nutriments`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) return { ok: false, error: `Open Food Facts devolveu HTTP ${resp.status}.` };
    const data = await resp.json();
    if (data.status !== 1 || !data.product) return { ok: false, error: 'Produto não encontrado no Open Food Facts.' };

    const n = data.product.nutriments || {};
    const kcal = Math.round(Number(n['energy-kcal_100g']) || 0);
    const p = Number((Number(n['proteins_100g']) || 0).toFixed(1));
    const c = Number((Number(n['carbohydrates_100g']) || 0).toFixed(1));
    const f = Number((Number(n['fat_100g']) || 0).toFixed(1));
    const calc = p * 4 + c * 4 + f * 9;
    const macroWarning = kcal > 40 && Math.abs(kcal - calc) / kcal > 0.18
      ? 'Aviso: os macros comunitários deste EAN divergem das kcal — confirma no rótulo físico!'
      : null;

    return {
      ok: true,
      product: {
        ean: clean,
        name: `${data.product.product_name || 'Produto'} ${data.product.brands ? `(${data.product.brands})` : ''}`.trim(),
        kcal, p, c, f,
        macroWarning
      }
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, error: 'Tempo limite esgotado (10s) ao consultar Open Food Facts.' };
    }
    return { ok: false, error: 'Sem ligação à internet para consultar código EAN.' };
  } finally {
    clearTimeout(timer);
  }
}
