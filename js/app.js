import {
  initialTargetsFromRenpho,
  computeGapAwareEWMA,
  generateAppetizingRecipes,
  validateAiRecipe,
  suggestWeeklyShopping,
  getNextWorkoutSession,
  parseRenphoCsv
} from './engine.js';
import { kvGet, kvSet, enqueueOutbox, getOutbox } from './db.js';
import { getSyncConfig, postGas, flushOutbox, requestBackgroundSync, lookupOpenFoodFactsEan } from './api.js';

const TODAY_ISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const STAPLES = [
  { id: 'stp_batido', slot: 'Pequeno-almoço', title: 'Batido matinal (ZERO leite)', sub: '30 g Whey + 1 banana + 36 g aveia + 250 ml água fria/gelo', kcal: 335, p: 30, c: 46, f: 4 },
  { id: 'stp_manha', slot: 'Meio da manhã', title: 'Iogurte +Proteínas + 2 bolachas aveia', sub: '120 g +Proteínas Mercadona + 2 bolachas (~22 g)', kcal: 168, p: 14, c: 19, f: 4 },
  { id: 'stp_pre', slot: 'Pré-treino (~17h30)', title: 'Fruta + Iogurte Grego Ligeiro / Skyr', sub: '1 fruta da época + 150 g Skyr ou Grego Ligeiro', kcal: 175, p: 13, c: 24, f: 2 },
  { id: 'stp_creatina', slot: 'Noite', title: 'Creatina 5 g + Água ≥1,5 L (Stanley)', sub: 'Toma diária contínua', kcal: 0, p: 0, c: 0, f: 0 }
];

const DEFAULT_STATE = {
  targetKcal: 1990,
  tdeeEst: 2343,
  ffmKg: 54.5,
  proteinG: 140,
  proteinLowFloorG: 110,
  fatG: 55,
  carbsG: 234,
  blendRule: 'Estimativa provisória — importa o CSV da Renpho para calibrar',
  queueIndex: 0,
  trainingBlock: 1,
  scarOverride: '',
  previewPhase2: false,
  tiredMode: false,
  coachNote: 'Bem-vindo! Hoje (1 Dez) é dia de tirar os pontos — descanso total de ginásio. Amanhã arrancamos na Fase 2 da cicatriz com pernas a 100% e parte superior segura. Na aba Cozinha já tens receitas reais feitas com o que tens em casa!',
  pantryIds: [],
  customIngredients: [],
  mealsByDate: {},
  mealHistory: [],
  weights: [{ date: '2026-12-01', day: Math.floor(Date.parse('2026-12-01') / 86400000), kg: 69.0, bfPct: null, waistCm: null }],
  exerciseHistory: {},
  workoutSessionsCompleted: 0,
  checkins: [],
  ifThenCards: [
    'Se às 18h15 estiver cansado ou sem vontade, visto a roupa na mesma e faço o modo Express (35 min) em vez de faltar.',
    'Se acabar o almoço no trabalho, dou uma volta de 10–15 min a pé antes de voltar ao ecrã.',
    'Se derem 23h15, baixo a luz, ponho o telemóvel fora da cama e não bebo café depois das 15h00.'
  ]
};

const APP = {
  tab: 'hoje',
  kitchenSub: 'receitas',
  recipeMode: 'sugerir', // 'sugerir' | 'escolher'
  selectedIngs: [],
  recipeOffset: 0,
  catalog: null,
  flavorData: null,
  program: null,
  portfir: null,
  state: null,
  restTimerId: null,
  restSecondsLeft: 0,
  demoIntervalId: null
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 2800);
}

function getMergedCatalog() {
  return {
    ...APP.catalog,
    ingredients: [...APP.catalog.ingredients, ...(APP.state.customIngredients || [])]
  };
}

function getTodayMeals() {
  const d = TODAY_ISO();
  return APP.state.mealsByDate[d] || [];
}

function sumTodayMacros() {
  return getTodayMeals().reduce(
    (acc, m) => ({ kcal: acc.kcal + (m.kcal || 0), p: acc.p + (m.p || 0), c: acc.c + (m.c || 0), f: acc.f + (m.f || 0) }),
    { kcal: 0, p: 0, c: 0, f: 0 }
  );
}

async function saveState() {
  await kvSet('app_state', APP.state);
}

async function queueAndTrySync(type, payload) {
  await enqueueOutbox(type, payload);
  await updateSyncBadge();
  requestBackgroundSync();
  const cfg = await getSyncConfig();
  if (cfg.webAppUrl && cfg.appToken && navigator.onLine) {
    const res = await flushOutbox();
    await updateSyncBadge();
    return res;
  }
  return { ok: true, offlineQueued: true };
}

async function updateSyncBadge() {
  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-label');
  const pending = (await getOutbox()).length;
  const cfg = await getSyncConfig();
  dot.className = 'sync-dot';

  if (!cfg.webAppUrl || !cfg.appToken) {
    label.textContent = pending ? `Local (${pending})` : 'Modo local';
    return;
  }
  if (!navigator.onLine) {
    dot.classList.add('pending');
    label.textContent = `Offline (${pending})`;
    return;
  }
  if (pending > 0) {
    dot.classList.add('pending');
    label.textContent = `Por sincronizar (${pending})`;
  } else {
    dot.classList.add('ok');
    label.textContent = 'Sincronizado';
  }
}

/* ---------------- Rest Timer ---------------- */
function startRestTimer(seconds) {
  stopRestTimer();
  APP.restSecondsLeft = seconds;
  const bar = document.getElementById('rest-timer-bar');
  const cd = document.getElementById('rest-countdown');
  bar.classList.remove('hidden');
  const tick = () => {
    const mm = String(Math.floor(APP.restSecondsLeft / 60)).padStart(2, '0');
    const ss = String(APP.restSecondsLeft % 60).padStart(2, '0');
    cd.textContent = `${mm}:${ss}`;
    if (APP.restSecondsLeft <= 0) {
      stopRestTimer();
      toast('Descanso terminado — próxima série!');
      if (navigator.vibrate) navigator.vibrate([150, 80, 150]);
    }
    APP.restSecondsLeft--;
  };
  tick();
  APP.restTimerId = setInterval(tick, 1000);
}

function stopRestTimer() {
  clearInterval(APP.restTimerId);
  APP.restTimerId = null;
  document.getElementById('rest-timer-bar').classList.add('hidden');
}

/* ---------------- Modal ---------------- */
function openModal(html, onMount) {
  closeModal();
  const backdrop = document.getElementById('modal-backdrop');
  const content = document.getElementById('modal-content');
  content.innerHTML = html;
  backdrop.classList.remove('hidden');
  if (onMount) onMount(content);
}

function closeModal() {
  clearInterval(APP.demoIntervalId);
  APP.demoIntervalId = null;
  document.getElementById('modal-backdrop').classList.add('hidden');
}

/* ---------------- VIEW 1: HOJE ---------------- */
function renderHoje() {
  const m = sumTodayMacros();
  const st = APP.state;
  const pct = (val, target) => Math.min(100, Math.round((val / Math.max(1, target)) * 100));
  const loggedIds = new Set(getTodayMeals().map((x) => x.refId));

  const mainMealTarget = { targetKcal: Math.round((st.targetKcal - 678) / 2), targetProt: 42, maxFat: 22 };
  const gen = generateAppetizingRecipes(st.pantryIds, getMergedCatalog(), APP.flavorData, {
    history: st.mealHistory,
    targets: mainMealTarget,
    batch2x: true,
    limit: 6
  });
  const featured = gen.recipes.length ? gen.recipes[APP.recipeOffset % gen.recipes.length] : null;

  return `
    <section class="card">
      <div class="macro-hero">
        <div>
          <span class="muted">Hoje consumido</span>
          <div class="kcal-big tabular">${m.kcal} <span class="kcal-sub">/ ${st.targetKcal} kcal</span></div>
        </div>
        <span class="tag">${Math.max(0, st.targetKcal - m.kcal)} kcal livres</span>
      </div>
      <div class="macro-bars">
        <div class="macro-item">
          <label><span>Proteína</span><strong class="tabular">${m.p}/${st.proteinG}g</strong></label>
          <div class="bar-track"><div class="bar-fill" style="width:${pct(m.p, st.proteinG)}%"></div></div>
        </div>
        <div class="macro-item">
          <label><span>Hidratos</span><strong class="tabular">${m.c}/${st.carbsG}g</strong></label>
          <div class="bar-track"><div class="bar-fill accent" style="width:${pct(m.c, st.carbsG)}%"></div></div>
        </div>
        <div class="macro-item">
          <label><span>Gordura</span><strong class="tabular">${m.f}/${st.fatG}g</strong></label>
          <div class="bar-track"><div class="bar-fill muted-fill" style="width:${pct(m.f, st.fatG)}%"></div></div>
        </div>
      </div>
      <p class="muted" style="margin-top:10px">Piso mínimo de proteína em dias difíceis: <strong>${st.proteinLowFloorG} g</strong> · Gordura mínima hormonal: <strong>45 g</strong> · Zero leite líquido.</p>
    </section>

    <section class="card card-subtle">
      <div class="section-head" style="margin-bottom:6px">
        <h3>Nota do Coach</h3>
        <span class="muted">Autónomo 03:00</span>
      </div>
      <p style="font-size:14px">${esc(st.coachNote)}</p>
    </section>

    <section class="card">
      <div class="section-head">
        <h2>Jantar + Marmita de Amanhã (2 doses)</h2>
        <span class="tag tag-accent">Peso cozinhado</span>
      </div>
      ${featured ? `
        <h3 style="font-size:16px;margin-bottom:4px">${esc(featured.title)}</h3>
        <p class="muted" style="margin-bottom:10px">${esc(featured.tagline)} · ${featured.prep_min} min</p>
        <div class="portion-line tabular">
          <span><strong>${featured.protein.cooked_g} g</strong> ${esc(featured.protein.name)} ${featured.protein.show_raw_note ? `<span class="muted">(≈${featured.protein.raw_g}g cru)</span>` : ''}</span>
          <span><strong>${featured.carb.cooked_g} g</strong> ${esc(featured.carb.name)} ${featured.carb.show_raw_note ? `<span class="muted">(≈${featured.carb.raw_g}g seco)</span>` : ''}</span>
        </div>
        <div class="recipe-meta" style="margin-top:8px">
          <span class="tag">${featured.macros.kcal} kcal</span>
          <span class="tag">${featured.macros.p} g P</span>
          <span>${featured.macros.c} g HC · ${featured.macros.f} g G</span>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" id="btn-eat-featured" type="button">✓ Comi (1 dose)</button>
          <button class="btn btn-secondary" id="btn-open-featured" type="button">Ver receita</button>
          <button class="btn btn-outline" id="btn-next-featured" type="button">Outra ideia</button>
        </div>
      ` : `<p class="muted">Marca pelo menos 1 proteína e 1 hidrato na aba <strong>Cozinha → Despensa</strong> para gerar receitas.</p>`}
      <div class="btn-row" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
        <button class="btn btn-secondary btn-sm" id="btn-no-appetite" type="button">Sem apetite (≥30 g P)</button>
        <button class="btn btn-outline btn-sm" id="btn-free-meal" type="button">Refeição livre (P / M / G)</button>
      </div>
    </section>

    <section class="card">
      <div class="section-head">
        <h2>Base Diária (1 toque)</h2>
        <span class="muted">Sem contar calorias</span>
      </div>
      <div class="check-list">
        ${STAPLES.map((s) => {
          const done = loggedIds.has(s.id);
          return `
            <div class="check-row ${done ? 'done' : ''}">
              <div>
                <div class="row-title">${esc(s.title)}</div>
                <div class="row-sub">${esc(s.sub)} ${s.kcal ? `· ${s.kcal} kcal · ${s.p}g P` : ''}</div>
              </div>
              <button class="btn ${done ? 'btn-outline' : 'btn-primary'} btn-sm" data-staple="${s.id}" type="button">${done ? 'Feito' : '✓ Comi'}</button>
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

/* ---------------- VIEW 2: COZINHA ---------------- */
function renderCozinha() {
  const catalog = getMergedCatalog();
  const st = APP.state;
  const mainTarget = { targetKcal: Math.round((st.targetKcal - 678) / 2), targetProt: 42, maxFat: 22 };

  let body = '';
  if (APP.kitchenSub === 'receitas') {
    const pantryIngs = catalog.ingredients.filter((i) => (i.role === 'protein' || i.role === 'carb') && st.pantryIds.includes(i.id));
    const gen = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
      selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
      history: st.mealHistory,
      targets: mainTarget,
      batch2x: true,
      limit: 8
    });
    APP._lastRecipes = gen.recipes;

    body = `
      <div class="card">
        <div class="subtabs" style="margin-bottom:12px">
          <button class="subtab-btn ${APP.recipeMode === 'sugerir' ? 'active' : ''}" data-rmode="sugerir" type="button">Sugere-me hoje</button>
          <button class="subtab-btn ${APP.recipeMode === 'escolher' ? 'active' : ''}" data-rmode="escolher" type="button">Escolher ingredientes</button>
        </div>
        ${APP.recipeMode === 'escolher' ? `
          <p class="muted" style="margin-bottom:8px">Toca nos ingredientes que te apetecem hoje — aparecem logo várias receitas reais (sem parecer dieta):</p>
          <div class="chip-wrap" id="pick-ing-chips">
            ${pantryIngs.map((ing) => `
              <button class="chip ${APP.selectedIngs.includes(ing.id) ? 'selected' : ''}" data-pick-ing="${ing.id}" type="button">${esc(ing.name.split('(')[0].trim())}</button>
            `).join('')}
          </div>
          ${APP.selectedIngs.length ? `<div class="btn-row"><button class="btn btn-outline btn-sm" id="btn-clear-picks" type="button">Limpar seleção</button></div>` : ''}
        ` : `
          <p class="muted">Receitas saborosas com o que tens em casa, rodadas automaticamente para não enjoares e prontas em 6–14 min. <strong>Todos os pesos são cozinhados.</strong></p>
          <div class="btn-row">
            <button class="btn btn-secondary btn-sm" id="btn-ai-recipe" type="button">✨ Pedir ideia extra (Gemini)</button>
          </div>
        `}
      </div>

      <div class="recipe-grid">
        ${gen.recipes.length ? gen.recipes.map((r, idx) => `
          <article class="recipe-card">
            <div class="section-head" style="margin-bottom:0">
              <h3 style="font-size:15.5px">${esc(r.title)}</h3>
              <span class="tag">${r.prep_min} min</span>
            </div>
            <p class="muted">${esc(r.tagline)}</p>
            <div class="portion-line tabular">
              <span><strong>${r.protein.cooked_g} g</strong> ${esc(r.protein.name)} ${r.protein.show_raw_note ? `<span class="muted">(≈${r.protein.raw_g}g cru)</span>` : ''}</span>
              <span><strong>${r.carb.cooked_g} g</strong> ${esc(r.carb.name)} ${r.carb.show_raw_note ? `<span class="muted">(≈${r.carb.raw_g}g seco)</span>` : ''}</span>
            </div>
            <div class="recipe-meta">
              <span class="tag">${r.macros.kcal} kcal</span>
              <span class="tag tag-accent">${r.macros.p} g proteína</span>
              <span>${r.macros.c}g HC · ${r.macros.f}g G</span>
            </div>
            <div class="btn-row" style="margin-top:2px">
              <button class="btn btn-primary btn-sm" data-log-recipe="${idx}" type="button">✓ Comi esta</button>
              <button class="btn btn-outline btn-sm" data-view-recipe="${idx}" type="button">Passos &amp; molho</button>
            </div>
          </article>
        `).join('') : `
          <div class="card"><p class="muted">Nenhuma combinação encontrada para essa seleção exata. Experimenta desmarcar um ingrediente ou adicionar mais opções na Despensa.</p></div>
        `}
      </div>

      ${gen.unlockSuggestions.length ? `
        <div class="card card-subtle">
          <h3 style="font-size:14.5px;margin-bottom:6px">Desbloqueia ainda mais receitas</h3>
          <p class="muted" style="margin-bottom:8px">Se comprares um destes na próxima ida ao supermercado:</p>
          <div class="chip-wrap">
            ${gen.unlockSuggestions.map((u) => `
              <button class="chip" data-quick-pantry="${u.id}" type="button">+ ${esc(u.name.split('(')[0].trim())} (${esc(u.store)})</button>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;
  } else if (APP.kitchenSub === 'despensa') {
    body = `
      <div class="card">
        <div class="section-head">
          <h2>O que tens em casa</h2>
          <span class="muted">${st.pantryIds.length} ativos</span>
        </div>
        <p class="muted" style="margin-bottom:10px">Toca para ativar/desativar. As receitas atualizam na hora (zero leite líquido).</p>
        <div class="chip-wrap">
          ${catalog.ingredients.map((ing) => `
            <button class="chip ${st.pantryIds.includes(ing.id) ? 'selected' : ''}" data-toggle-pantry="${ing.id}" type="button">
              ${st.pantryIds.includes(ing.id) ? '✓ ' : ''}${esc(ing.name.split('(')[0].trim())}
            </button>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:8px">Adicionar produto por código de barras (EAN)</h3>
        <p class="muted" style="margin-bottom:10px">Consulta direta ao Open Food Facts (ex.: Mercadona, Continente, Lidl, Auchan).</p>
        <div style="display:flex;gap:8px">
          <input id="ean-input" class="input" type="text" inputmode="numeric" placeholder="Ex: 8480000209085" />
          <button id="btn-ean-lookup" class="btn btn-primary" type="button">Procurar</button>
        </div>
        <div id="ean-result" style="margin-top:10px"></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:6px">Tabela Portuguesa Oficial (INSA PortFIR v7.1)</h3>
        <p class="muted" style="margin-bottom:10px">Pesquisa offline nos ${APP.portfir.count} alimentos oficiais portugueses.</p>
        <input id="insa-search" class="input" type="search" placeholder="Ex: linguado, coelho, frango, arroz, banana..." />
        <div id="insa-results" class="check-list" style="margin-top:10px"></div>
        <p class="muted" style="font-size:11.5px;margin-top:10px">${esc(APP.portfir.citation)}</p>
      </div>
    `;
  } else {
    const shop = suggestWeeklyShopping(st.pantryIds, catalog);
    body = `
      <div class="card">
        <div class="section-head">
          <h2>Sugestões de Compras (Matosinhos)</h2>
          <span class="tag">Rotação semanal</span>
        </div>
        <p class="muted" style="margin-bottom:12px">Toca num item depois de comprares para passar logo para a Despensa.</p>
        ${Object.entries(shop.byStore).map(([store, items]) => `
          <div style="margin-bottom:14px">
            <h3 style="font-size:14px;color:var(--primary);margin-bottom:6px">${esc(store)}</h3>
            <div class="check-list">
              ${items.map((it) => `
                <div class="check-row ${it.inPantry ? 'done' : ''}">
                  <div>
                    <div class="row-title">${esc(it.name)}</div>
                    <div class="row-sub">${it.kcal} kcal · ${it.p} g P /100g ${it.alert ? `· ⚠️ ${esc(it.alert)}` : ''}</div>
                  </div>
                  <button class="btn ${it.inPantry ? 'btn-outline' : 'btn-secondary'} btn-sm" data-toggle-pantry="${it.id}" type="button">${it.inPantry ? 'Em casa' : '+ Comprei'}</button>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>
      ${shop.foodChainingWeekly ? `
        <div class="card card-subtle">
          <h3 style="font-size:14.5px;margin-bottom:4px">Experiência opcional da semana (Food Chaining)</h3>
          <p><strong>${esc(shop.foodChainingWeekly.name)}</strong> (${esc(shop.foodChainingWeekly.store)})</p>
          <p class="muted" style="margin-top:4px">${esc(shop.foodChainingWeekly.note)}</p>
        </div>
      ` : ''}
      <div class="card card-subtle">
        <p class="muted">${esc(shop.snackMonotonyTip)}</p>
      </div>
    `;
  }

  return `
    <div class="subtabs">
      <button class="subtab-btn ${APP.kitchenSub === 'receitas' ? 'active' : ''}" data-ksub="receitas" type="button">Receitas</button>
      <button class="subtab-btn ${APP.kitchenSub === 'despensa' ? 'active' : ''}" data-ksub="despensa" type="button">Despensa</button>
      <button class="subtab-btn ${APP.kitchenSub === 'compras' ? 'active' : ''}" data-ksub="compras" type="button">Compras</button>
    </div>
    ${body}
  `;
}

/* ---------------- VIEW 3: TREINO ---------------- */
function renderTreino() {
  const st = APP.state;
  const effectiveDate = st.previewPhase2 ? '2026-12-02' : TODAY_ISO();
  const session = getNextWorkoutSession(st.queueIndex, APP.program, {
    dateStr: effectiveDate,
    scarOverride: st.scarOverride || null,
    tiredMode: st.tiredMode,
    block: st.trainingBlock,
    exerciseHistory: st.exerciseHistory
  });
  APP._currentSession = session;

  return `
    <section class="card card-warn">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <strong>${esc(session.phaseInfo.label)}</strong> <span style="opacity:.8">(${esc(session.phaseInfo.dates)})</span>
          <p style="margin-top:5px">${esc(session.phaseInfo.summary)}</p>
          <p style="margin-top:6px;font-weight:600">Cuidado cicatriz: ${esc(session.phaseInfo.care_tip)}</p>
        </div>
      </div>
      ${session.phase === '1' ? `
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" id="btn-preview-phase2" type="button">Pré-ver treino de amanhã (Fase 2)</button>
        </div>
      ` : st.previewPhase2 ? `
        <div class="btn-row">
          <button class="btn btn-outline btn-sm" id="btn-exit-preview" type="button">Voltar à data real (hoje)</button>
        </div>
      ` : ''}
    </section>

    <section class="card">
      <div class="section-head">
        <div>
          <span class="muted">Próximo da fila · ${esc(APP.program.gym)}</span>
          <h2 style="margin-top:2px">${esc(session.title)}</h2>
        </div>
        ${!session.isRestDay ? `<span class="tag tabular">~${session.durationMin} min</span>` : ''}
      </div>
      ${!session.isRestDay ? `
        <div class="btn-row" style="margin-top:0">
          <button class="btn ${st.tiredMode ? 'btn-accent' : 'btn-secondary'} btn-sm" id="btn-toggle-tired" type="button">
            ${st.tiredMode ? '⚡ Modo Express 35 min ATIVO' : '😴 Estou cansado (Express 35 min)'}
          </button>
          <button class="btn btn-outline btn-sm" id="btn-rotate-queue-preview" type="button">Ver outro dia da fila</button>
        </div>
      ` : `<p class="muted">Hoje descansas porque tiras os pontos à noite. Podes dar uma caminhada leve (sem suar sobre o penso) ou clicar acima para pré-ver o treino de amanhã.</p>`}
    </section>

    ${!session.isRestDay ? `
      <div class="recipe-grid">
        ${session.exercises.map((ex, idx) => `
          <article class="exercise-card" data-ex-card="${ex.id}">
            <div class="ex-header">
              <button class="ex-thumb-wrap" data-demo-ex="${idx}" type="button" title="Ver demonstração animada">
                <img class="ex-thumb" src="./${ex.images[0]}" alt="${esc(ex.name_pt)}" loading="lazy" />
                <span class="ex-play-badge">▶ Ver</span>
              </button>
              <div style="flex:1">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
                  <h3 style="font-size:15.5px">${ex.superset ? `<span class="tag tag-accent" style="margin-right:4px">${ex.superset}</span>` : ''}${esc(ex.name_pt)}</h3>
                </div>
                <div class="ex-title-en">${esc(ex.name_en)} · ${esc(ex.muscle)}</div>
                <div class="recipe-meta" style="margin-top:6px">
                  <span class="tag tabular">${ex.sets} × ${ex.rep_min}–${ex.rep_max}</span>
                  <span>RIR ${ex.rir}</span>
                  <span>Descanso ${ex.rest_s}s</span>
                </div>
              </div>
            </div>

            ${ex.scarNote ? `<div class="card-warn" style="padding:9px 11px;font-size:12.5px">🛡️ ${esc(ex.scarNote)}</div>` : ''}
            <div class="prog-hint">🎯 ${esc(ex.progression.suggestion)}</div>

            <div class="set-row">
              <span class="muted">Série</span>
              <input class="input tabular" type="number" step="0.5" min="0" placeholder="kg" id="kg-${ex.id}" value="${ex.progression.nextKg || ''}" />
              <input class="input tabular" type="number" step="1" min="1" placeholder="reps (${ex.rep_min}-${ex.rep_max})" id="reps-${ex.id}" />
              <button class="btn btn-primary btn-sm" data-log-set="${idx}" type="button">✓ Série</button>
            </div>
          </article>
        `).join('')}
      </div>

      ${session.omitted.length ? `
        <section class="card card-subtle">
          <h3 style="font-size:14px;margin-bottom:6px">Protegidos nesta fase da cicatriz (${session.omitted.length})</h3>
          <ul class="steps-list">
            ${session.omitted.map((o) => `<li><strong>${esc(o.name_pt)}:</strong> ${esc(o.reason)}</li>`).join('')}
          </ul>
        </section>
      ` : ''}

      <section class="card">
        <div class="section-head">
          <h3>Fechar Treino</h3>
          <span class="muted">Desconforto na cicatriz tem de ser 0/10</span>
        </div>
        <div class="field" style="margin-bottom:10px">
          <label for="scar-discomfort-sel">Sentiste algum repuxo ou desconforto na cicatriz?</label>
          <select id="scar-discomfort-sel" class="input">
            <option value="0">0/10 — Zero desconforto (tudo ótimo)</option>
            <option value="1">1–2/10 — Ligeiro repuxo (registar alerta)</option>
            <option value="3">3+/10 — Desconforto claro (parar e avisar médico)</option>
          </select>
        </div>
        <button class="btn btn-primary btn-full" id="btn-finish-workout" type="button">✓ Concluir Treino e Avançar Fila</button>
      </section>
    ` : ''}
  `;
}

/* ---------------- VIEW 4: PROGRESSO ---------------- */
function buildWeightChartSvg(ewma) {
  if (!ewma.length) return '<p class="muted">Sem pesagens ainda.</p>';
  const W = 560, H = 190, padL = 40, padR = 16, padT = 16, padB = 26;
  const allVals = ewma.flatMap((p) => [p.kg, p.trend]);
  const minY = Math.floor(Math.min(...allVals) - 0.6);
  const maxY = Math.ceil(Math.max(...allVals) + 0.6);
  const spanY = Math.max(1, maxY - minY);
  const xPos = (i) => padL + (ewma.length === 1 ? (W - padL - padR) / 2 : (i / (ewma.length - 1)) * (W - padL - padR));
  const yPos = (v) => padT + ((maxY - v) / spanY) * (H - padT - padB);

  const path = ewma.map((p, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(p.trend).toFixed(1)}`).join(' ');
  const dots = ewma.map((p, i) => `<circle cx="${xPos(i).toFixed(1)}" cy="${yPos(p.kg).toFixed(1)}" r="3.6" fill="var(--accent)" opacity="0.85" />`).join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de peso diário e tendência EWMA">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="var(--border)" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border)" />
      <text x="6" y="${padT + 5}" font-size="11" fill="var(--ink-muted)">${maxY} kg</text>
      <text x="6" y="${H - padB}" font-size="11" fill="var(--ink-muted)">${minY} kg</text>
      <path d="${path}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linecap="round" />
      ${dots}
      <text x="${padL}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)">${esc(ewma[0].date)}</text>
      <text x="${W - padR - 64}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)">${esc(ewma[ewma.length - 1].date)}</text>
    </svg>
  `;
}

function renderProgresso() {
  const st = APP.state;
  const ewma = computeGapAwareEWMA(st.weights);
  const latest = ewma.length ? ewma[ewma.length - 1] : { kg: 69, trend: 69 };

  return `
    <section class="card">
      <div class="section-head">
        <h2>Peso &amp; Tendência EWMA</h2>
        <span class="tag tabular">${latest.trend.toFixed(1)} kg tendência</span>
      </div>
      <div class="chart-box">${buildWeightChartSvg(ewma.slice(-30))}</div>
      <div class="recipe-meta" style="margin-top:10px">
        <span>Última pesagem: <strong class="tabular">${latest.kg} kg</strong></span>
        <span>· TDEE est.: <strong class="tabular">${st.tdeeEst} kcal</strong></span>
        <span>· Meta: <strong class="tabular">${st.targetKcal} kcal</strong></span>
      </div>
      <p class="muted" style="margin-top:6px">Calibração: ${esc(st.blendRule)}</p>
    </section>

    <section class="card">
      <h3 style="margin-bottom:8px">Importar Histórico da RENPHO Health (CSV)</h3>
      <p class="muted" style="margin-bottom:10px">Na app RENPHO Health: <strong>History → Export data</strong>. Ao escolher o ficheiro aqui, a app calcula logo a tua meta inicial pela regra 60/40 Mifflin/Katch-McArdle.</p>
      <input type="file" id="renpho-csv-input" accept=".csv,text/csv" class="input" />
    </section>

    <section class="card">
      <h3 style="margin-bottom:10px">Registo Rápido (Manhã em jejum)</h3>
      <div class="form-grid">
        <div class="field">
          <label for="in-weight">Peso (kg)</label>
          <input id="in-weight" class="input tabular" type="number" step="0.1" value="${latest.kg}" />
        </div>
        <div class="field">
          <label for="in-bf">% Gordura (opcional)</label>
          <input id="in-bf" class="input tabular" type="number" step="0.1" placeholder="Ex: 21.0" />
        </div>
        <div class="field">
          <label for="in-waist">Cintura cm (ativa guarda recomp.)</label>
          <input id="in-waist" class="input tabular" type="number" step="0.5" placeholder="Ex: 84" />
        </div>
        <div class="field" style="display:flex;align-items:flex-end">
          <button id="btn-log-weight" class="btn btn-primary btn-full" type="button">Guardar medição</button>
        </div>
      </div>
    </section>
  `;
}

/* ---------------- VIEW 5: ROTINA & CONFIG ---------------- */
function renderRotina() {
  const st = APP.state;
  const lastCheckin = st.checkins.length ? st.checkins[st.checkins.length - 1] : null;
  const syncCfg = APP._syncCfg || { webAppUrl: '', appToken: '' };

  return `
    <section class="card">
      <div class="section-head">
        <h2>Check-in Rápido (30 s)</h2>
        <span class="tag">Meta passos: 6.500 → 8.500</span>
      </div>
      <p class="muted" style="margin-bottom:10px">Regra de ouro (Lally 2010): <strong>nunca falhar dois dias seguidos</strong>. Consistência &gt; perfeição.</p>
      <div class="form-grid">
        <div class="field">
          <label for="ck-bed">Hora de deitar</label>
          <input id="ck-bed" class="input" type="time" value="${lastCheckin?.bedtime || '00:45'}" />
        </div>
        <div class="field">
          <label for="ck-wake">Hora de acordar (âncora fixa)</label>
          <input id="ck-wake" class="input" type="time" value="${lastCheckin?.waketime || '08:00'}" />
        </div>
        <div class="field">
          <label for="ck-steps">Passos de hoje</label>
          <input id="ck-steps" class="input tabular" type="number" step="100" placeholder="Ex: 6500" value="${lastCheckin?.steps || ''}" />
        </div>
        <div class="field">
          <label for="ck-mood">Energia &amp; Humor (1–5)</label>
          <select id="ck-mood" class="input">
            <option value="5">5 — Muito bem</option>
            <option value="4">4 — Bem</option>
            <option value="3" selected>3 — Normal / neutro</option>
            <option value="2">2 — Cansado / em baixo</option>
            <option value="1">1 — Dia difícil</option>
          </select>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13.5px">
        <input type="checkbox" id="ck-caffeine" checked /> Último café antes das 15h00 (e 0 mg pré-treino às 18h30)
      </label>
      <div class="btn-row">
        <button id="btn-save-checkin" class="btn btn-primary btn-full" type="button">Guardar check-in de hoje</button>
      </div>
    </section>

    <section class="card">
      <h3 style="margin-bottom:8px">Cartões «Se–Então» (Ativação sem esforço)</h3>
      <div class="check-list">
        ${st.ifThenCards.map((c) => `<div class="card-subtle" style="font-size:13.5px">${esc(c)}</div>`).join('')}
      </div>
    </section>

    <section class="card card-subtle">
      <h3 style="margin-bottom:6px">Apoio &amp; Bem-Estar (Portugal)</h3>
      <p class="muted" style="margin-bottom:8px">Passar por uma rutura mexe com o sono, o apetite e a energia. Se o peso emocional durar ≥2 semanas ou estiver difícil carregar sozinho, pedir apoio é prático — não é fraqueza:</p>
      <ul class="steps-list">
        <li><strong>SNS 24 — Aconselhamento Psicológico (24h, grátis):</strong> <a href="tel:808242424">808 24 24 24</a> (Opção 4 — psicólogos clínicos)</li>
        <li><strong>Linha Nacional de Prevenção do Suicídio (24h, grátis):</strong> <a href="tel:1411">1411</a> · Emergência: <a href="tel:112">112</a></li>
        <li><strong>Médico de Família / Psicólogo OPP:</strong> <a href="https://www.ordemdospsicologos.pt/pt/membros" target="_blank" rel="noopener">Diretório OPP</a> · <a href="https://www.sns24.gov.pt/pt/servico/marcacao-de-consultas/" target="_blank" rel="noopener">Portal SNS 24</a></li>
        <li><strong>Linhas de escuta:</strong> SOS Voz Amiga (<a href="tel:213544545">213 544 545</a>, 15h30–00h30) · Voz de Apoio Porto (<a href="tel:225506070">225 50 60 70</a>)</li>
      </ul>
    </section>

    <section class="card">
      <h3 style="margin-bottom:8px">Ligação ao Google Sheet &amp; Cicatriz</h3>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-url">URL da Aplicação Web (Apps Script /exec)</label>
        <input id="cfg-url" class="input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(syncCfg.webAppUrl)}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-token">APP_TOKEN (guardado apenas neste telemóvel)</label>
        <input id="cfg-token" class="input" type="password" placeholder="A tua senha secreta do Apps Script" value="${esc(syncCfg.appToken)}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-scar-override">Fase da cicatriz (automática por data, ou indicação médica)</label>
        <select id="cfg-scar-override" class="input">
          <option value="" ${!st.scarOverride ? 'selected' : ''}>Automática por data (Recomendado)</option>
          <option value="1" ${st.scarOverride === '1' ? 'selected' : ''}>Fase 1 — Descanso</option>
          <option value="2" ${st.scarOverride === '2' ? 'selected' : ''}>Fase 2 — Proteção Ativa</option>
          <option value="3" ${st.scarOverride === '3' ? 'selected' : ''}>Fase 3 — Regresso Controlado</option>
          <option value="4" ${st.scarOverride === '4' ? 'selected' : ''}>Fase 4 — Programa Pleno</option>
        </select>
      </div>
      <div class="btn-row">
        <button id="btn-save-sync" class="btn btn-primary" type="button">Guardar ligação</button>
        <button id="btn-pull-sheet" class="btn btn-secondary" type="button">Sincronizar agora</button>
      </div>
    </section>
  `;
}

/* ---------------- MODAL HELPERS ---------------- */
function openRecipeModal(recipe) {
  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <h2>${esc(recipe.title)}</h2>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    <p class="muted">${esc(recipe.tagline)} · ${recipe.prep_min} min · 1 dose (cozinha o dobro para amanhã!)</p>
    <div class="portion-line tabular">
      <span><strong>${recipe.protein.cooked_g} g</strong> ${esc(recipe.protein.name)} ${recipe.protein.show_raw_note ? `<span class="muted">(≈${recipe.protein.raw_g} g cru)</span>` : ''}</span>
      <span><strong>${recipe.carb.cooked_g} g</strong> ${esc(recipe.carb.name)} ${recipe.carb.show_raw_note ? `<span class="muted">(≈${recipe.carb.raw_g} g seco)</span>` : ''}</span>
    </div>
    <div class="recipe-meta">
      <span class="tag">${recipe.macros.kcal} kcal</span>
      <span class="tag tag-accent">${recipe.macros.p} g Proteína</span>
      <span>${recipe.macros.c} g HC · ${recipe.macros.f} g Gordura</span>
    </div>
    <div class="card-subtle">
      <strong>Sistema de Sabor — ${esc(recipe.flavor.name)}</strong>
      <p class="muted" style="margin-top:4px">${esc(recipe.flavor.ingredients_pt)}</p>
    </div>
    <div>
      <strong>Preparação rápida:</strong>
      <ol class="steps-list">${recipe.steps_pt.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>
    ${recipe.reheat_tip ? `<div class="card-warn">♨️ ${esc(recipe.reheat_tip)}</div>` : ''}
    <button class="btn btn-primary btn-full" id="modal-eat-recipe" type="button">✓ Registar como comido</button>
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    el.querySelector('#modal-eat-recipe').onclick = async () => {
      await logMeal({
        refId: recipe.id,
        slot: 'Refeição principal',
        title: recipe.title,
        kcal: recipe.macros.kcal,
        p: recipe.macros.p,
        c: recipe.macros.c,
        f: recipe.macros.f,
        proteinId: recipe.protein.id,
        carbId: recipe.carb.id,
        flavorId: recipe.flavor.id
      });
      closeModal();
    };
  });
}

function openExerciseDemoModal(ex) {
  let frame = 0;
  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <div>
        <h2>${esc(ex.name_pt)}</h2>
        <p class="ex-title-en">${esc(ex.name_en)} · ${esc(ex.muscle)}</p>
      </div>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    <div class="demo-stage">
      <img id="demo-img" src="./${ex.images[0]}" alt="${esc(ex.name_pt)}" />
      <span class="ex-play-badge" id="demo-frame-lbl">Posição 1 / 2</span>
    </div>
    ${ex.scarNote ? `<div class="card-warn">🛡️ ${esc(ex.scarNote)}</div>` : ''}
    <div>
      <strong>Como executar:</strong>
      <ol class="steps-list">${ex.steps_pt.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>
    <div class="recipe-meta">
      <span class="tag">${ex.sets} séries × ${ex.rep_min}–${ex.rep_max} reps</span>
      <span class="tag tag-accent">RIR ${ex.rir}</span>
      <span>Descanso: ${ex.rest_s} s</span>
    </div>
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    const img = el.querySelector('#demo-img');
    const lbl = el.querySelector('#demo-frame-lbl');
    APP.demoIntervalId = setInterval(() => {
      frame = frame === 0 ? 1 : 0;
      img.src = `./${ex.images[frame]}`;
      lbl.textContent = `Posição ${frame + 1} / 2 (offline)`;
    }, 1050);
  });
}

async function logMeal(meal) {
  const d = TODAY_ISO();
  if (!APP.state.mealsByDate[d]) APP.state.mealsByDate[d] = [];
  APP.state.mealsByDate[d].push({ ...meal, ts: new Date().toISOString() });
  if (meal.proteinId) {
    APP.state.mealHistory.unshift({ daysAgo: 1, proteinId: meal.proteinId, flavorId: meal.flavorId, carbId: meal.carbId });
    APP.state.mealHistory = APP.state.mealHistory.slice(0, 15);
  }
  await saveState();
  await queueAndTrySync('meal', { date: d, slot: meal.slot, title: meal.title, kcal: meal.kcal, p: meal.p, c: meal.c, f: meal.f });
  toast(`Registado: ${meal.title}`);
  render();
}

/* ---------------- RENDER & EVENTS ---------------- */
function render() {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === APP.tab));
  const main = document.getElementById('app-main');
  if (APP.tab === 'hoje') main.innerHTML = renderHoje();
  else if (APP.tab === 'cozinha') main.innerHTML = renderCozinha();
  else if (APP.tab === 'treino') main.innerHTML = renderTreino();
  else if (APP.tab === 'progresso') main.innerHTML = renderProgresso();
  else main.innerHTML = renderRotina();
  bindViewEvents();
}

function bindViewEvents() {
  const main = document.getElementById('app-main');

  // HOJE events
  main.querySelectorAll('[data-staple]').forEach((btn) => {
    btn.onclick = async () => {
      const s = STAPLES.find((x) => x.id === btn.dataset.staple);
      if (s) await logMeal({ refId: s.id, slot: s.slot, title: s.title, kcal: s.kcal, p: s.p, c: s.c, f: s.f });
    };
  });

  const mainTarget = { targetKcal: Math.round((APP.state.targetKcal - 678) / 2), targetProt: 42, maxFat: 22 };
  const btnNextFeat = main.querySelector('#btn-next-featured');
  if (btnNextFeat) btnNextFeat.onclick = () => { APP.recipeOffset++; render(); };

  const btnEatFeat = main.querySelector('#btn-eat-featured');
  const btnOpenFeat = main.querySelector('#btn-open-featured');
  if (btnEatFeat || btnOpenFeat) {
    const gen = generateAppetizingRecipes(APP.state.pantryIds, getMergedCatalog(), APP.flavorData, { history: APP.state.mealHistory, targets: mainTarget, batch2x: true, limit: 6 });
    const feat = gen.recipes[APP.recipeOffset % Math.max(1, gen.recipes.length)];
    if (btnEatFeat && feat) btnEatFeat.onclick = () => logMeal({ refId: feat.id, slot: 'Jantar/Almoço', title: feat.title, kcal: feat.macros.kcal, p: feat.macros.p, c: feat.macros.c, f: feat.macros.f, proteinId: feat.protein.id, carbId: feat.carb.id, flavorId: feat.flavor.id });
    if (btnOpenFeat && feat) btnOpenFeat.onclick = () => openRecipeModal(feat);
  }

  const btnNoApp = main.querySelector('#btn-no-appetite');
  if (btnNoApp) {
    btnNoApp.onclick = () => {
      openModal(`
        <div class="section-head"><h2>Sem apetite? (≥30 g P, &lt;5 min, zero leite)</h2><button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button></div>
        <div class="check-list">
          ${APP.flavorData.zero_effort_emergency.map((e, i) => `
            <div class="card-subtle">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <strong>${esc(e.name)}</strong>
                <span class="tag">${e.p}g P · ${e.kcal} kcal</span>
              </div>
              <p class="muted" style="margin:4px 0">${esc(e.ingredients_pt)}</p>
              <button class="btn btn-primary btn-sm" data-emg="${i}" type="button">✓ Escolhi esta</button>
            </div>
          `).join('')}
        </div>
      `, (el) => {
        el.querySelector('#modal-close').onclick = closeModal;
        el.querySelectorAll('[data-emg]').forEach((b) => {
          b.onclick = async () => {
            const e = APP.flavorData.zero_effort_emergency[Number(b.dataset.emg)];
            await logMeal({ refId: e.id, slot: 'Emergência proteica', title: e.name, kcal: e.kcal, p: e.p, c: e.c, f: e.f });
            closeModal();
          };
        });
      });
    };
  }

  const btnFree = main.querySelector('#btn-free-meal');
  if (btnFree) {
    btnFree.onclick = () => {
      openModal(`
        <div class="section-head"><h2>Refeição Livre (sem culpa)</h2><button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button></div>
        <p class="muted">Regista com 1 toque — o motor equilibra suavemente nos dias seguintes.</p>
        <div class="btn-row">
          <button class="btn btn-secondary btn-full" data-free="650,35,65,26" type="button">Pequena (~650 kcal)</button>
          <button class="btn btn-secondary btn-full" data-free="950,40,95,42" type="button">Média (~950 kcal)</button>
          <button class="btn btn-secondary btn-full" data-free="1300,45,130,62" type="button">Grande (~1300 kcal)</button>
        </div>
      `, (el) => {
        el.querySelector('#modal-close').onclick = closeModal;
        el.querySelectorAll('[data-free]').forEach((b) => {
          b.onclick = async () => {
            const [kcal, p, c, f] = b.dataset.free.split(',').map(Number);
            await logMeal({ refId: `free_${Date.now()}`, slot: 'Refeição livre', title: `Refeição livre (${kcal} kcal)`, kcal, p, c, f });
            closeModal();
          };
        });
      });
    };
  }

  // COZINHA events
  main.querySelectorAll('[data-ksub]').forEach((b) => { b.onclick = () => { APP.kitchenSub = b.dataset.ksub; render(); }; });
  main.querySelectorAll('[data-rmode]').forEach((b) => { b.onclick = () => { APP.recipeMode = b.dataset.rmode; render(); }; });
  main.querySelectorAll('[data-pick-ing]').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.pickIng;
      APP.selectedIngs = APP.selectedIngs.includes(id) ? APP.selectedIngs.filter((x) => x !== id) : [...APP.selectedIngs, id];
      render();
    };
  });
  const btnClear = main.querySelector('#btn-clear-picks');
  if (btnClear) btnClear.onclick = () => { APP.selectedIngs = []; render(); };

  main.querySelectorAll('[data-log-recipe]').forEach((b) => {
    b.onclick = () => {
      const r = APP._lastRecipes?.[Number(b.dataset.logRecipe)];
      if (r) logMeal({ refId: r.id, slot: 'Refeição principal', title: r.title, kcal: r.macros.kcal, p: r.macros.p, c: r.macros.c, f: r.macros.f, proteinId: r.protein.id, carbId: r.carb.id, flavorId: r.flavor.id });
    };
  });
  main.querySelectorAll('[data-view-recipe]').forEach((b) => {
    b.onclick = () => {
      const r = APP._lastRecipes?.[Number(b.dataset.viewRecipe)];
      if (r) openRecipeModal(r);
    };
  });

  const btnAiRec = main.querySelector('#btn-ai-recipe');
  if (btnAiRec) {
    btnAiRec.onclick = async () => {
      btnAiRec.disabled = true;
      btnAiRec.textContent = 'A gerar com Gemini...';
      const resp = await postGas('generateAiRecipe', { pantryIds: APP.state.pantryIds, targets: mainTarget });
      btnAiRec.disabled = false;
      btnAiRec.textContent = '✨ Pedir ideia extra (Gemini)';
      if (!resp.ok) {
        toast(resp.error === 'NOT_CONFIGURED' ? 'Configura o Apps Script na aba Rotina para usar a Gemini.' : `Gemini: ${resp.error}`);
        return;
      }
      const validated = validateAiRecipe(resp.aiDraft, APP.state.pantryIds, getMergedCatalog(), APP.flavorData, mainTarget);
      if (!validated.ok) {
        toast(`Receita rejeitada pela validação (${validated.error}).`);
        return;
      }
      openRecipeModal(validated.recipe);
    };
  }

  main.querySelectorAll('[data-toggle-pantry],[data-quick-pantry]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.togglePantry || b.dataset.quickPantry;
      const set = new Set(APP.state.pantryIds);
      if (set.has(id)) set.delete(id); else set.add(id);
      APP.state.pantryIds = [...set];
      await saveState();
      await queueAndTrySync('pantry_update', { pantryIds: APP.state.pantryIds });
      toast('Despensa atualizada!');
      render();
    };
  });

  const btnEan = main.querySelector('#btn-ean-lookup');
  if (btnEan) {
    btnEan.onclick = async () => {
      const ean = main.querySelector('#ean-input').value;
      const out = main.querySelector('#ean-result');
      out.innerHTML = '<p class="muted">A consultar Open Food Facts...</p>';
      const res = await lookupOpenFoodFactsEan(ean);
      if (!res.ok) {
        out.innerHTML = `<p class="muted">${esc(res.error)}</p>`;
        return;
      }
      const p = res.product;
      out.innerHTML = `
        <div class="card-subtle">
          <strong>${esc(p.name)}</strong>
          <p class="muted">${p.kcal} kcal · ${p.p}g P · ${p.c}g HC · ${p.f}g G (/100 g)</p>
          ${p.macroWarning ? `<p style="color:var(--accent);font-size:12.5px;margin-top:4px">${esc(p.macroWarning)}</p>` : ''}
          <button class="btn btn-primary btn-sm" id="btn-add-ean-prod" style="margin-top:8px" type="button">+ Adicionar à despensa</button>
        </div>
      `;
      out.querySelector('#btn-add-ean-prod').onclick = async () => {
        const newId = `ING_EAN_${p.ean}`;
        if (!APP.state.customIngredients.some((x) => x.id === newId)) {
          APP.state.customIngredients.push({
            id: newId, name: p.name, role: p.p >= 14 ? 'protein' : 'carb', store: 'EAN',
            kcal: p.kcal, p: p.p, c: p.c, f: p.f, fiber: 0,
            yield_by_method: { ready: 1.0 }, default_method: 'ready',
            reheat_moisture_score: 0.85, contains_liquid_milk: false, liking: 'love', bounds_raw_g: [100, 220]
          });
        }
        if (!APP.state.pantryIds.includes(newId)) APP.state.pantryIds.push(newId);
        await saveState();
        toast('Produto adicionado à despensa!');
        render();
      };
    };
  }

  const insaInput = main.querySelector('#insa-search');
  if (insaInput) {
    insaInput.oninput = () => {
      const q = insaInput.value.trim().toLowerCase();
      const box = main.querySelector('#insa-results');
      if (q.length < 2) { box.innerHTML = ''; return; }
      const hits = APP.portfir.foods.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 12);
      box.innerHTML = hits.length ? hits.map((f) => `
        <div class="check-row">
          <div>
            <div class="row-title">${esc(f.name)}</div>
            <div class="row-sub tabular">${f.kcal} kcal · ${f.p}g P · ${f.c}g HC · ${f.f}g G · ${f.fiber}g fibra (/100 g)</div>
          </div>
          <span class="muted">#${esc(f.cod)}</span>
        </div>
      `).join('') : '<p class="muted">Sem resultados na tabela INSA.</p>';
    };
  }

  // TREINO events
  const btnPrev2 = main.querySelector('#btn-preview-phase2');
  if (btnPrev2) btnPrev2.onclick = async () => { APP.state.previewPhase2 = true; await saveState(); render(); };
  const btnExitPrev = main.querySelector('#btn-exit-preview');
  if (btnExitPrev) btnExitPrev.onclick = async () => { APP.state.previewPhase2 = false; await saveState(); render(); };
  const btnTired = main.querySelector('#btn-toggle-tired');
  if (btnTired) btnTired.onclick = async () => { APP.state.tiredMode = !APP.state.tiredMode; await saveState(); render(); };
  const btnRotQ = main.querySelector('#btn-rotate-queue-preview');
  if (btnRotQ) btnRotQ.onclick = async () => { APP.state.queueIndex = (APP.state.queueIndex + 1) % 4; await saveState(); render(); };

  main.querySelectorAll('[data-demo-ex]').forEach((b) => {
    b.onclick = () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.demoEx)];
      if (ex) openExerciseDemoModal(ex);
    };
  });

  main.querySelectorAll('[data-log-set]').forEach((b) => {
    b.onclick = async () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.logSet)];
      if (!ex) return;
      const kg = Number(main.querySelector(`#kg-${ex.id}`).value) || 0;
      const reps = Number(main.querySelector(`#reps-${ex.id}`).value) || ex.rep_min;
      if (!APP.state.exerciseHistory[ex.id]) APP.state.exerciseHistory[ex.id] = [];
      APP.state.exerciseHistory[ex.id].push({ kg, reps, date: TODAY_ISO() });
      APP.state.exerciseHistory[ex.id] = APP.state.exerciseHistory[ex.id].slice(-12);
      await saveState();
      await queueAndTrySync('workout_set', {
        date: TODAY_ISO(),
        sessionKey: APP._currentSession.sessionKey,
        exerciseId: ex.id,
        setNum: APP.state.exerciseHistory[ex.id].filter((s) => s.date === TODAY_ISO()).length,
        kg, reps, rir: ex.rir, scarDiscomfort: 0
      });
      startRestTimer(ex.rest_s);
      toast(`Série registada: ${kg} kg × ${reps} reps`);
    };
  });

  const btnFinishW = main.querySelector('#btn-finish-workout');
  if (btnFinishW) {
    btnFinishW.onclick = async () => {
      const disc = Number(main.querySelector('#scar-discomfort-sel').value) || 0;
      APP.state.queueIndex = (APP.state.queueIndex + 1) % 4;
      APP.state.workoutSessionsCompleted = (APP.state.workoutSessionsCompleted || 0) + 1;
      if (APP.state.workoutSessionsCompleted > 0 && APP.state.workoutSessionsCompleted % 20 === 0) {
        APP.state.trainingBlock = APP.state.trainingBlock === 1 ? 2 : 1;
      }
      await saveState();
      await queueAndTrySync('queue_advance', { nextQueueIndex: APP.state.queueIndex, date: TODAY_ISO(), scarDiscomfort: disc });
      stopRestTimer();
      toast(disc > 0 ? 'Treino fechado. Atenção ao desconforto na cicatriz — evita esse exercício e confirma com o médico!' : 'Treino concluído! Fila avançada para a próxima sessão.');
      render();
    };
  }

  // PROGRESSO events
  const csvInput = main.querySelector('#renpho-csv-input');
  if (csvInput) {
    csvInput.onchange = async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      const rows = parseRenphoCsv(text);
      if (!rows.length) { toast('Não foi possível ler medições desse CSV.'); return; }
      APP.state.weights = rows;
      const init = initialTargetsFromRenpho(rows, { heightCm: 165, age: 31, sex: 'male', pal: 1.50, deficitKcal: 350 });
      APP.state.targetKcal = init.targetKcal;
      APP.state.tdeeEst = init.tdeeEst;
      APP.state.ffmKg = init.ffmKg;
      APP.state.proteinG = init.proteinG;
      APP.state.proteinLowFloorG = init.proteinLowAppetiteFloorG;
      APP.state.fatG = init.fatG;
      APP.state.carbsG = init.carbsG;
      APP.state.blendRule = init.blendRule;
      await saveState();
      const cfg = await getSyncConfig();
      if (cfg.webAppUrl && cfg.appToken && navigator.onLine) {
        postGas('importRenphoCsv', { csvText: text }).catch(() => {});
      }
      toast(`Importadas ${rows.length} pesagens Renpho! Meta calibrada: ${init.targetKcal} kcal.`);
      render();
    };
  }

  const btnLogW = main.querySelector('#btn-log-weight');
  if (btnLogW) {
    btnLogW.onclick = async () => {
      const kg = parseFloat(main.querySelector('#in-weight').value);
      const bfPct = parseFloat(main.querySelector('#in-bf').value) || null;
      const waistCm = parseFloat(main.querySelector('#in-waist').value) || null;
      if (!kg || kg < 35 || kg > 200) { toast('Introduz um peso válido.'); return; }
      const d = TODAY_ISO();
      const row = { date: d, day: Math.floor(Date.parse(d) / 86400000), kg, bfPct, waistCm };
      APP.state.weights.push(row);
      await saveState();
      await queueAndTrySync('weight', { ...row, source: 'pwa' });
      toast(`Peso registado: ${kg} kg`);
      render();
    };
  }

  // ROTINA & CONFIG events
  const btnCheckin = main.querySelector('#btn-save-checkin');
  if (btnCheckin) {
    btnCheckin.onclick = async () => {
      const bedtime = main.querySelector('#ck-bed').value;
      const waketime = main.querySelector('#ck-wake').value;
      const steps = Number(main.querySelector('#ck-steps').value) || 0;
      const mood = Number(main.querySelector('#ck-mood').value) || 3;
      const caffeineCutoffOk = main.querySelector('#ck-caffeine').checked;
      const payload = { date: TODAY_ISO(), bedtime, waketime, steps, mood, caffeineCutoffOk };
      APP.state.checkins.push(payload);
      await saveState();
      await queueAndTrySync('checkin', payload);
      toast('Check-in guardado! Continuidade > perfeição.');
    };
  }

  const btnSaveSync = main.querySelector('#btn-save-sync');
  if (btnSaveSync) {
    btnSaveSync.onclick = async () => {
      const webAppUrl = main.querySelector('#cfg-url').value.trim();
      const appToken = main.querySelector('#cfg-token').value.trim();
      const scarOverride = main.querySelector('#cfg-scar-override').value;
      APP._syncCfg = { webAppUrl, appToken };
      await kvSet('sync_config', APP._syncCfg);
      APP.state.scarOverride = scarOverride;
      await saveState();
      await queueAndTrySync('scar_override', { override: scarOverride });
      await updateSyncBadge();
      toast('Definições guardadas neste telemóvel.');
      render();
    };
  }

  const btnPull = main.querySelector('#btn-pull-sheet');
  if (btnPull) btnPull.onclick = () => doFullSync();
}

async function doFullSync() {
  const flush = await flushOutbox();
  const boot = await postGas('getBootstrap');
  if (boot && boot.ok) {
    if (boot.state?.target_kcal) APP.state.targetKcal = Number(boot.state.target_kcal);
    if (boot.state?.tdee_est) APP.state.tdeeEst = Number(boot.state.tdee_est);
    if (boot.state?.queue_index !== undefined && boot.state.queue_index !== '') APP.state.queueIndex = Number(boot.state.queue_index);
    if (boot.latestCoachNote) APP.state.coachNote = boot.latestCoachNote;
    if (Array.isArray(boot.pantryIds) && boot.pantryIds.length) APP.state.pantryIds = boot.pantryIds;
    if (Array.isArray(boot.weights) && boot.weights.length) {
      APP.state.weights = boot.weights.map((w, i) => ({ ...w, day: Math.floor(Date.parse(w.date) / 86400000) || i }));
    }
    await saveState();
    await updateSyncBadge();
    toast(`Sincronizado! (${flush.flushed || 0} enviados)`);
    render();
  } else {
    toast(boot?.error === 'NOT_CONFIGURED' ? 'Cola o URL e Token do Apps Script na aba Rotina.' : `Erro de sincronização: ${boot?.error}`);
  }
}

/* ---------------- BOOTSTRAP ---------------- */
async function init() {
  document.getElementById('header-date').textContent = new Intl.DateTimeFormat('pt-PT', {
    weekday: 'long', day: 'numeric', month: 'long'
  }).format(new Date());

  const [catalog, flavorData, program, portfir, savedState, syncCfg] = await Promise.all([
    fetch('./data/pt_products.json').then((r) => r.json()),
    fetch('./data/flavor_systems.json').then((r) => r.json()),
    fetch('./data/program.json').then((r) => r.json()),
    fetch('./data/portfir_v7_1.json').then((r) => r.json()),
    kvGet('app_state', null),
    getSyncConfig()
  ]);

  APP.catalog = catalog;
  APP.flavorData = flavorData;
  APP.program = program;
  APP.portfir = portfir;
  APP._syncCfg = syncCfg;

  const defaultPantry = catalog.ingredients.filter((i) => i.default_pantry).map((i) => i.id);
  APP.state = savedState
    ? { ...DEFAULT_STATE, ...savedState, pantryIds: savedState.pantryIds?.length ? savedState.pantryIds : defaultPantry }
    : { ...DEFAULT_STATE, pantryIds: defaultPantry };

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => { APP.tab = btn.dataset.tab; window.scrollTo(0, 0); render(); };
  });
  document.getElementById('btn-sync').onclick = () => doFullSync();
  document.getElementById('btn-rest-add').onclick = () => { APP.restSecondsLeft += 15; };
  document.getElementById('btn-rest-stop').onclick = stopRestTimer;
  document.getElementById('modal-backdrop').onclick = (e) => { if (e.target.id === 'modal-backdrop') closeModal(); };

  window.addEventListener('online', async () => { await flushOutbox(); await updateSyncBadge(); });
  document.addEventListener('visibilitychange', async () => { if (!document.hidden) { await flushOutbox(); await updateSyncBadge(); } });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'TRIGGER_FLUSH') flushOutbox(); });
  }

  await updateSyncBadge();
  render();
}

init();
