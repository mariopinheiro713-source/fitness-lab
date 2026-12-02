/**
 * Google Apps Script Bridge (POST text/plain + redirect: follow + 25s timeout, zero CORS preflight)
 * + Open Food Facts EAN lookup (product endpoint only)
 */
import { kvGet, getOutbox, removeOutboxIds } from './db.js';

export async function getSyncConfig() {
  return (await kvGet('sync_config', { webAppUrl: '', appToken: '' })) || { webAppUrl: '', appToken: '' };
}

export async function postGas(action, extra = {}, timeoutMs = 25000) {
  const cfg = await getSyncConfig();
  if (!cfg.webAppUrl || !cfg.appToken) {
    return { ok: false, error: 'NOT_CONFIGURED' };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.webAppUrl, {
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
      return { ok: false, error: 'RESPOSTA_INVALIDA_APPS_SCRIPT' };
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
    return { ok: false, error: resp?.error || 'SYNC_FAILED', remaining: items.length };
  } catch (err) {
    return { ok: false, error: String(err), remaining: items.length };
  }
}

export async function requestBackgroundSync() {
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.sync.register('flush-queue');
    } catch {
      // Fallback handled by online + visibilitychange listeners
    }
  }
}

export async function lookupOpenFoodFactsEan(ean) {
  const clean = String(ean || '').replace(/[^0-9]/g, '');
  if (clean.length < 8) return { ok: false, error: 'Código de barras inválido (mínimo 8 dígitos).' };

  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json?fields=product_name,brands,nutriments`;
  const resp = await fetch(url);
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
}
