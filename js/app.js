import {
  initialTargetsFromRenpho,
  computeGapAwareEWMA,
  generateAppetizingRecipes,
  searchCuratedRecipes,
  validateAiRecipe,
  suggestWeeklyShopping,
  getNextWorkoutSession,
  computeEpleyE1rm,
  analyzeExerciseEvolution,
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

const QUOTES = [
  { text: 'Tens poder sobre a tua mente — não sobre os acontecimentos externos. Percebe isto e encontrarás força.', author: 'Marco Aurélio', role: 'Imperador Romano & Filósofo Estóico' },
  { text: 'Não é porque as coisas são difíceis que não ousamos; é porque não ousamos que elas são difíceis.', author: 'Séneca', role: 'Filósofo Estóico' },
  { text: 'Primeiro diz a ti mesmo o que queres ser; depois faz o que tens de fazer.', author: 'Epiteto', role: 'Filósofo Grego' },
  { text: 'Somos o que fazemos repetidamente. A excelência, portanto, não é um ato, mas um hábito.', author: 'Aristóteles', role: 'Filósofo Grego' },
  { text: 'Faz o que puderes, com o que tens, onde estás.', author: 'Theodore Roosevelt', role: '26.º Presidente dos EUA' },
  { text: 'Não conto os abdominais. Só começo a contar quando começa a doer, porque são esses que realmente contam.', author: 'Muhammad Ali', role: 'Tricampeão Mundial de Boxe' },
  { text: 'Talento sem trabalho duro não é nada. A consistência diária constrói o que ninguém consegue tirar-te.', author: 'Cristiano Ronaldo', role: '5× Bola de Ouro' },
  { text: 'A resistência que enfrentas no ginásio e a resistência que enfrentas na vida só podem construir um caráter mais forte.', author: 'Arnold Schwarzenegger', role: '7× Mr. Olympia' },
  { text: 'Não rezes por uma vida fácil; reza pela força de suportar uma difícil.', author: 'Bruce Lee', role: 'Artista Marcial & Filósofo' },
  { text: 'Parece sempre impossível até estar feito.', author: 'Nelson Mandela', role: 'Nobel da Paz' },
  { text: 'O sucesso não é definitivo, o fracasso não é fatal: o que conta é a coragem de continuar.', author: 'Winston Churchill', role: 'Estadista Britânico' },
  { text: 'Hoje vence o teu eu de ontem; amanhã vencerás obstáculos ainda maiores.', author: 'Miyamoto Musashi', role: 'Estrategista & Samurai' },
  { text: 'No meio da dificuldade encontra-se a oportunidade.', author: 'Albert Einstein', role: 'Físico Teórico' },
  { text: 'Aprende como se fosses viver para sempre; vive como se o dia de hoje importasse mesmo.', author: 'Leonardo da Vinci', role: 'Polímata Renascentista' },
  { text: 'Entre o estímulo e a resposta existe um espaço. Nesse espaço reside o nosso poder de escolher a resposta e o nosso crescimento.', author: 'Viktor Frankl', role: 'Neurologista & Psiquiatra' }
];

const DEFAULT_IF_THEN = [
  { id: 'it_1', text: 'Se às 18h15 estiver cansado ou sem vontade, visto a roupa na mesma e faço o modo Express (~32 min) em vez de faltar.', doneDates: [] },
  { id: 'it_2', text: 'Se acabar o almoço no trabalho, dou uma volta de 10–15 min a pé antes de voltar ao ecrã.', doneDates: [] },
  { id: 'it_3', text: 'Se derem 23h15, baixo a luz e ponho o telemóvel a carregar fora da cama.', doneDates: [] }
];

function buildDailyStaples(afternoonMode = 'pao') {
  const afternoon = afternoonMode === 'iogurte'
    ? { id: 'stp_tarde', slot: 'Lanche da tarde', title: 'Fruta + Skyr / Iogurte Grego Ligeiro', sub: '1 fruta da época + 150 g Skyr ou Grego Ligeiro', kcal: 175, p: 13, c: 24, f: 2, swappable: true }
    : { id: 'stp_tarde', slot: 'Lanche da tarde', title: 'Pão de mistura com fiambre e queijo light', sub: '1 pão de mistura (70 g) + 4 fatias fiambre + 2 fatias queijo flamengo light', kcal: 345, p: 31, c: 37, f: 7, swappable: true };

  return {
    breakfast: { id: 'stp_batido', slot: 'Pequeno-almoço', title: 'Batido matinal', sub: '30 g Whey + 1 banana + 36 g aveia + 250 ml água natural', kcal: 335, p: 30, c: 46, f: 4 },
    midMorning: { id: 'stp_manha', slot: 'Meio da manhã', title: 'Iogurte +Proteínas + 1 pacote bolachas de aveia', sub: '120 g +Proteínas + 1 pacote (4 bolachas ~44 g)', kcal: 272, p: 15, c: 33, f: 9 },
    afternoon,
    night: { id: 'stp_creatina', slot: 'Noite', title: 'Creatina 5 g + Água ≥1,5 L (Stanley)', sub: '5 g num copo de água à noite — excelente! Atua por saturação diária.', kcal: 0, p: 0, c: 0, f: 0 }
  };
}

const DEFAULT_STATE = {
  targetKcal: 1990,
  tdeeEst: 2343,
  ffmKg: 54.5,
  proteinG: 140,
  proteinLowFloorG: 110,
  fatG: 55,
  carbsG: 234,
  blendRule: 'Estimativa provisória — importa o CSV da RENPHO para calibrar',
  queueIndex: 0,
  trainingBlock: 1,
  scarOverride: '',
  previewPhase2: false,
  tiredMode: false,
  afternoonSnack: 'pao', // 'pao' | 'iogurte'
  todayAutoSteps: null,
  coachNote: 'Bem-vindo à v2 do Fitness Lab! Tens agora 22 receitas completas passo a passo com molhos à escolha, treinos completos de 6 exercícios (16 séries) adaptados à cicatriz e acompanhamento de evolução & recordes.',
  pantryIds: [],
  customIngredients: [],
  mealsByDate: {},
  mealHistory: [],
  weights: [{ date: '2026-12-01', day: Math.floor(Date.parse('2026-12-01') / 86400000), kg: 69.0, bfPct: null, waistCm: null }],
  exerciseHistory: {},
  extraSetsByDate: {}, // { 'YYYY-MM-DD:exId': extraCount }
  workoutSessionsCompleted: 0,
  checkins: [],
  ifThenCards: DEFAULT_IF_THEN
};

const APP = {
  tab: 'hoje',
  kitchenSub: 'receitas', // 'receitas' | 'despensa' | 'compras'
  workoutSub: 'sessao',   // 'sessao' | 'evolucao'
  recipeMode: 'sugerir',  // 'sugerir' | 'escolher'
  recipeCategory: 'todas', // 'todas' | 'jantar_almoco' | 'lanche_pre_treino' | 'pequeno_almoco' | 'dinamicas'
  quickOnly: false,
  recipeSearch: '',
  pantrySearch: '',
  selectedIngs: [],
  recipeOffset: 0,
  quoteIndex: new Date().getDate() % QUOTES.length,
  catalog: null,
  flavorData: null,
  recipesLib: null,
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
  el._t = setTimeout(() => el.classList.add('hidden'), 3000);
}

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('fl_theme', t); } catch {}
  const icon = document.getElementById('theme-icon');
  if (icon) icon.textContent = t === 'dark' ? '☀️' : '🌙';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0B1220' : '#059669');
}

function normalizeIfThenCards(cards) {
  if (!Array.isArray(cards) || !cards.length) return DEFAULT_IF_THEN;
  return cards.map((c, i) => typeof c === 'string'
    ? { id: `it_mig_${i}`, text: c, doneDates: [] }
    : { id: c.id || `it_${i}`, text: String(c.text || ''), doneDates: Array.isArray(c.doneDates) ? c.doneDates : [] }
  );
}

function getMergedCatalog() {
  return {
    ...APP.catalog,
    ingredients: [...APP.catalog.ingredients, ...(APP.state.customIngredients || [])]
  };
}

function getTodayMeals() {
  return APP.state.mealsByDate[TODAY_ISO()] || [];
}

function sumTodayMacros() {
  return getTodayMeals().reduce(
    (acc, m) => ({ kcal: acc.kcal + (m.kcal || 0), p: acc.p + (m.p || 0), c: acc.c + (m.c || 0), f: acc.f + (m.f || 0) }),
    { kcal: 0, p: 0, c: 0, f: 0 }
  );
}

function getMainMealTarget() {
  const st = APP.state;
  const fixedKcal = st.afternoonSnack === 'iogurte' ? 782 : 952;
  return {
    targetKcal: Math.max(420, Math.round((st.targetKcal - fixedKcal) / 2)),
    targetProt: 42,
    maxFat: 20
  };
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
    label.textContent = `Sync (${pending})`;
  } else {
    dot.classList.add('ok');
    label.textContent = 'Ligado';
  }
}

/* ---------------- Rest Timer ---------------- */
function startRestTimer(seconds) {
  stopRestTimer();
  APP.restSecondsLeft = Math.max(5, Number(seconds) || 90);
  const bar = document.getElementById('rest-timer-bar');
  const cd = document.getElementById('rest-countdown');
  bar.classList.remove('hidden');
  const tick = () => {
    const rem = Math.max(0, APP.restSecondsLeft);
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    cd.textContent = `${mm}:${ss}`;
    if (APP.restSecondsLeft <= 0) {
      stopRestTimer();
      toast('⏱️ Descanso terminado — próxima série!');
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

/* ---------------- Gemini Web Deep Link Helper ---------------- */
async function openGeminiWebWithPrompt(selectedIds = []) {
  const catalog = getMergedCatalog();
  const byId = Object.fromEntries(catalog.ingredients.map((i) => [i.id, i]));
  const poolIds = selectedIds.length ? selectedIds : APP.state.pantryIds.slice(0, 14);
  const names = poolIds.map((id) => byId[id]?.name?.split('(')[0]?.trim()).filter(Boolean);
  const mainT = getMainMealTarget();

  const prompt = [
    `Cria 2 receitas apetitosas em Português de Portugal (que NÃO pareçam comida de dieta — têm de dar vontade de comer!) usando estes ingredientes que tenho em casa: ${names.join(', ')}.`,
    `Requisitos obrigatórios:`,
    `- Aproximadamente ${mainT.targetKcal} kcal e ≥${mainT.targetProt} g de proteína por dose`,
    `- Sem leite líquido (posso usar queijo creme light, mozzarella light, iogurte grego ligeiro ou skyr)`,
    `- Indica pesos COZINHADOS e os passos detalhados (incluindo como fazer o molho passo a passo)`,
    `- Boa para fazer 2 doses (jantar hoje + marmita suculenta amanhã no micro-ondas).`
  ].join('\n');

  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(prompt);
      copied = true;
    }
  } catch {}

  toast(copied
    ? 'Prompt copiado! Cola no Gemini Web que acabou de abrir.'
    : 'A abrir Gemini Web — pede a receita com os teus ingredientes!'
  );
  window.open('https://gemini.google.com/app', '_blank', 'noopener');
}

/* ---------------- VIEW 1: HOJE ---------------- */
function renderHoje() {
  const m = sumTodayMacros();
  const st = APP.state;
  const pct = (val, target) => Math.min(100, Math.round((val / Math.max(1, target)) * 100));
  const todayMeals = getTodayMeals();
  const loggedIds = new Set(todayMeals.map((x) => x.refId));
  const staples = buildDailyStaples(st.afternoonSnack);

  const curatedMains = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, { category: 'jantar_almoco', limit: 12 });
  const featured = curatedMains.length ? curatedMains[APP.recipeOffset % curatedMains.length] : null;
  APP._featuredHoje = featured;

  const lunchLogged = todayMeals.find((x) => x.slot === 'Almoço');
  const dinnerLogged = todayMeals.find((x) => x.slot === 'Jantar' || x.slot === 'Refeição principal');

  const renderStapleRow = (s) => {
    const done = loggedIds.has(s.id);
    return `
      <div class="check-row ${done ? 'done' : ''}">
        <div style="min-width:0;flex:1">
          <span class="slot-pill">${esc(s.slot)}</span>
          <div class="row-title">${esc(s.title)}</div>
          <div class="row-sub">${esc(s.sub)} ${s.kcal ? `· <strong>${s.kcal} kcal</strong> · ${s.p}g P` : ''}</div>
          ${s.swappable ? `<button class="btn btn-outline btn-xs" id="btn-swap-afternoon" style="margin-top:6px" type="button">⇄ Trocar para ${st.afternoonSnack === 'iogurte' ? 'Pão de mistura c/ fiambre & queijo' : 'Iogurte + Fruta'}</button>` : ''}
        </div>
        <button class="btn ${done ? 'btn-outline' : 'btn-primary'} btn-sm" data-staple="${s.id}" type="button">${done ? '✓ Feito' : '✓ Comi'}</button>
      </div>
    `;
  };

  return `
    <section class="card card-hero">
      <div class="macro-hero">
        <div>
          <span class="muted">Hoje consumido</span>
          <div class="kcal-big tabular">${m.kcal} <span class="kcal-sub">/ ${st.targetKcal} kcal</span></div>
        </div>
        <span class="tag tabular">${Math.max(0, st.targetKcal - m.kcal)} kcal livres</span>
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
          <div class="bar-track"><div class="bar-fill sky-fill" style="width:${pct(m.f, st.fatG)}%"></div></div>
        </div>
      </div>
      <p class="muted" style="margin-top:11px;font-size:12.5px">Piso proteico em dias difíceis: <strong>${st.proteinLowFloorG} g</strong> · Mínimo gordura hormonal: <strong>45 g</strong></p>
    </section>

    <section class="card card-subtle">
      <div class="section-head" style="margin-bottom:6px">
        <h3>Nota do Coach</h3>
        <span class="tag tag-sky">Autónomo 03:00</span>
      </div>
      <p style="font-size:14px">${esc(st.coachNote)}</p>
    </section>

    <section class="card">
      <div class="section-head">
        <h2>Plano do Dia (Base Diária)</h2>
        <span class="muted">1 toque por refeição</span>
      </div>
      <div class="check-list">
        ${renderStapleRow(staples.breakfast)}
        ${renderStapleRow(staples.midMorning)}

        <div class="check-row ${lunchLogged ? 'done' : ''}">
          <div style="min-width:0;flex:1">
            <span class="slot-pill">Almoço</span>
            <div class="row-title">${lunchLogged ? esc(lunchLogged.title) : (featured ? esc(featured.title) : 'Escolher prato principal')}</div>
            <div class="row-sub">${lunchLogged ? `${lunchLogged.kcal} kcal · ${lunchLogged.p}g P` : (featured ? `Marmita / Almoço · ${featured.macros.kcal} kcal · ${featured.macros.p}g P` : 'Abre a aba Cozinha para escolher')}</div>
          </div>
          ${lunchLogged
            ? `<button class="btn btn-outline btn-sm" data-goto-kitchen="jantar_almoco" type="button">Trocar</button>`
            : `<div style="display:flex;gap:6px;flex-shrink:0">
                 ${featured ? `<button class="btn btn-primary btn-sm" id="btn-log-lunch-feat" type="button">✓ Comi</button>` : ''}
                 <button class="btn btn-secondary btn-sm" data-goto-kitchen="jantar_almoco" type="button">Escolher</button>
               </div>`}
        </div>

        ${renderStapleRow(staples.afternoon)}

        <div class="check-row ${dinnerLogged ? 'done' : ''}">
          <div style="min-width:0;flex:1">
            <span class="slot-pill">Jantar</span>
            <div class="row-title">${dinnerLogged ? esc(dinnerLogged.title) : (featured ? esc(featured.title) : 'Escolher jantar')}</div>
            <div class="row-sub">${dinnerLogged ? `${dinnerLogged.kcal} kcal · ${dinnerLogged.p}g P` : (featured ? `Cozinha 2 doses (jantar + marmita) · ${featured.macros.kcal} kcal · ${featured.macros.p}g P` : 'Abre a aba Cozinha para escolher')}</div>
          </div>
          ${dinnerLogged
            ? `<button class="btn btn-outline btn-sm" data-goto-kitchen="jantar_almoco" type="button">Outro</button>`
            : `<div style="display:flex;gap:6px;flex-shrink:0">
                 ${featured ? `<button class="btn btn-primary btn-sm" id="btn-log-dinner-feat" type="button">✓ Comi</button>` : ''}
                 <button class="btn btn-secondary btn-sm" data-goto-kitchen="jantar_almoco" type="button">Escolher</button>
               </div>`}
        </div>

        ${renderStapleRow(staples.night)}
      </div>
    </section>

    ${featured ? `
      <article class="recipe-card">
        <div class="recipe-hero">
          <img src="./${featured.image}" alt="${esc(featured.title)}" loading="lazy" />
          <div class="recipe-badges">
            <span class="pill-glass accent">Destaque do Dia · ${esc(featured.style_tag)}</span>
            <span class="pill-glass">⏱ ${featured.prep_min} min</span>
          </div>
        </div>
        <div class="recipe-body">
          <div>
            <h3 style="font-size:17px">${esc(featured.title)}</h3>
            <p class="muted" style="margin-top:3px">${esc(featured.tagline)}</p>
          </div>
          <div class="portion-line tabular">
            <span><strong>Porção:</strong> ${esc(featured.portions_summary)}</span>
          </div>
          <div class="recipe-meta">
            <span class="tag">${featured.macros.kcal} kcal</span>
            <span class="tag tag-accent">${featured.macros.p} g Proteína</span>
            <span>${featured.macros.c} g HC · ${featured.macros.f} g G</span>
          </div>
          <div class="btn-row" style="margin-top:4px">
            <button class="btn btn-primary btn-sm" id="btn-open-featured" type="button">📖 Ver receita &amp; molhos</button>
            <button class="btn btn-outline btn-sm" id="btn-next-featured" type="button">↻ Outra ideia</button>
          </div>
          <div class="btn-row" style="margin-top:8px;padding-top:10px;border-top:1px solid var(--border)">
            <button class="btn btn-secondary btn-xs" id="btn-no-appetite" type="button">Sem apetite (≥30 g P)</button>
            <button class="btn btn-outline btn-xs" id="btn-free-meal" type="button">Refeição livre (P / M / G)</button>
          </div>
        </div>
      </article>
    ` : ''}
  `;
}

/* ---------------- VIEW 2: COZINHA ---------------- */
function renderRecipeCardHtml(r, idx) {
  const isDynamic = r.source === 'dynamic_solver';
  const portionHtml = isDynamic
    ? `<span><strong>${r.protein.cooked_g} g</strong> ${esc(r.protein.name)} ${r.protein.show_raw_note ? `<span class="muted">(≈${r.protein.raw_g}g cru)</span>` : ''}</span>
       <span><strong>${r.carb.cooked_g} g</strong> ${esc(r.carb.name)} ${r.carb.show_raw_note ? `<span class="muted">(≈${r.carb.raw_g}g seco)</span>` : ''}</span>`
    : `<span>${esc(r.portions_summary)}</span>`;

  const matchPill = !isDynamic && typeof r.matchPct === 'number'
    ? (r.missingIds.length === 0
      ? `<span class="tag">✓ Tens tudo em casa</span>`
      : `<span class="tag tag-sky">Tens ${r.matchPct}% · falta ${r.missingIds.length}</span>`)
    : `<span class="tag">Pesos exatos</span>`;

  return `
    <article class="recipe-card">
      <div class="recipe-hero">
        <img src="./${r.image || 'assets/recipes/wok.jpg'}" alt="${esc(r.title)}" loading="lazy" />
        <div class="recipe-badges">
          <span class="pill-glass accent">${esc(r.style_tag || 'Receita Fit')}</span>
          <span class="pill-glass">⏱ ${r.prep_min} min</span>
        </div>
      </div>
      <div class="recipe-body">
        <h3 style="font-size:16px">${esc(r.title)}</h3>
        <p class="muted">${esc(r.tagline)}</p>
        <div class="portion-line tabular">${portionHtml}</div>
        <div class="recipe-meta">
          <span class="tag">${r.macros.kcal} kcal</span>
          <span class="tag tag-accent">${r.macros.p} g P</span>
          <span>${r.macros.c}g HC · ${r.macros.f}g G</span>
          ${matchPill}
        </div>
        <div class="btn-row" style="margin-top:4px">
          <button class="btn btn-primary btn-sm" data-view-recipe="${idx}" type="button">📖 Passos &amp; Molho</button>
          <button class="btn btn-secondary btn-sm" data-log-recipe="${idx}" type="button">✓ Comi esta</button>
        </div>
      </div>
    </article>
  `;
}

function renderCozinha() {
  const catalog = getMergedCatalog();
  const st = APP.state;
  const mainTarget = getMainMealTarget();

  let body = '';
  if (APP.kitchenSub === 'receitas') {
    const pantryPickable = catalog.ingredients.filter((i) => st.pantryIds.includes(i.id) && i.role !== 'fat_spray');
    let list = [];
    let unlockSuggestions = [];

    if (APP.recipeCategory === 'dinamicas') {
      const gen = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
        selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
        history: st.mealHistory,
        targets: mainTarget,
        batch2x: true,
        quickOnly: APP.quickOnly,
        limit: 10
      });
      list = gen.recipes;
      unlockSuggestions = gen.unlockSuggestions;
    } else {
      const curated = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, {
        selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
        category: APP.recipeCategory,
        quickOnly: APP.quickOnly,
        query: APP.recipeSearch,
        limit: 22
      });
      // When choosing ingredients, also append exact dynamic combinations matching those ingredients!
      if (APP.recipeMode === 'escolher' && APP.selectedIngs.length > 0) {
        const dyn = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
          selectedIds: APP.selectedIngs,
          history: st.mealHistory,
          targets: mainTarget,
          batch2x: true,
          quickOnly: APP.quickOnly,
          limit: 4
        });
        list = [...curated, ...dyn.recipes];
      } else {
        list = curated;
      }
      const dynUnlock = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, { limit: 1 });
      unlockSuggestions = dynUnlock.unlockSuggestions;
    }

    APP._lastRecipes = list;

    body = `
      <div class="card">
        <div class="subtabs" style="margin-bottom:12px">
          <button class="subtab-btn ${APP.recipeMode === 'sugerir' ? 'active' : ''}" data-rmode="sugerir" type="button">Explorar Receitas</button>
          <button class="subtab-btn ${APP.recipeMode === 'escolher' ? 'active' : ''}" data-rmode="escolher" type="button">Escolher ingredientes</button>
        </div>

        ${APP.recipeMode === 'escolher' ? `
          <p class="muted" style="margin-bottom:8px">Toca nos ingredientes que te apetecem hoje — filtramos logo receitas completas e combinações à tua medida:</p>
          <div class="chip-wrap">
            ${pantryPickable.map((ing) => `
              <button class="chip ${APP.selectedIngs.includes(ing.id) ? 'selected' : ''}" data-pick-ing="${ing.id}" type="button">${esc(ing.name.split('(')[0].trim())}</button>
            `).join('')}
          </div>
          ${APP.selectedIngs.length ? `<div class="btn-row"><button class="btn btn-outline btn-xs" id="btn-clear-picks" type="button">Limpar seleção (${APP.selectedIngs.length})</button></div>` : ''}
        ` : `
          <input id="recipe-search" class="input" type="search" placeholder="Procurar: frango, massa, burger, bacalhau, wrap, açaí..." value="${esc(APP.recipeSearch)}" style="margin-bottom:10px" />
        `}

        <div class="chip-wrap" style="margin-top:8px">
          <button class="chip ${APP.recipeCategory === 'todas' ? 'selected' : ''}" data-rcat="todas" type="button">Todas (${APP.recipesLib.recipes.length})</button>
          <button class="chip ${APP.recipeCategory === 'jantar_almoco' ? 'selected' : ''}" data-rcat="jantar_almoco" type="button">Almoço &amp; Jantar</button>
          <button class="chip ${APP.recipeCategory === 'lanche_pre_treino' ? 'selected' : ''}" data-rcat="lanche_pre_treino" type="button">Lanches</button>
          <button class="chip ${APP.recipeCategory === 'pequeno_almoco' ? 'selected' : ''}" data-rcat="pequeno_almoco" type="button">Peq-almoço</button>
          <button class="chip ${APP.recipeCategory === 'dinamicas' ? 'selected' : ''}" data-rcat="dinamicas" type="button">À tua medida (gramas)</button>
          <button class="chip ${APP.quickOnly ? 'accent-on' : ''}" id="btn-toggle-quick" type="button">⚡ Só rápidas (≤15 min)</button>
        </div>

        <div class="btn-row" style="margin-top:11px;padding-top:11px;border-top:1px solid var(--border)">
          <button class="btn btn-sky btn-sm" id="btn-gemini-web" type="button">🌐 Gerar receita no Gemini Web</button>
          <button class="btn btn-secondary btn-sm" id="btn-ai-recipe" type="button">✨ Ideia extra (Apps Script)</button>
        </div>
      </div>

      <div class="recipe-grid">
        ${list.length ? list.map((r, idx) => renderRecipeCardHtml(r, idx)).join('') : `
          <div class="card"><p class="muted">Sem receitas com esses filtros exatos. Experimenta desativar "Só rápidas" ou limpar a seleção de ingredientes.</p></div>
        `}
      </div>

      ${unlockSuggestions.length ? `
        <div class="card card-subtle">
          <h3 style="font-size:14.5px;margin-bottom:5px">Desbloqueia ainda mais pratos</h3>
          <p class="muted" style="margin-bottom:8px">Adiciona à despensa se já tiveres ou na próxima ida às compras:</p>
          <div class="chip-wrap">
            ${unlockSuggestions.map((u) => `
              <button class="chip" data-quick-pantry="${u.id}" type="button">+ ${esc(u.name.split('(')[0].trim())} (${esc(u.store)})</button>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;
  } else if (APP.kitchenSub === 'despensa') {
    const q = APP.pantrySearch.trim().toLowerCase();
    const groups = ['Proteínas', 'Hidratos & Pão', 'Laticínios & Queijos', 'Fruta, Snacks & Despensa'];
    const filtered = catalog.ingredients.filter((i) => !q || i.name.toLowerCase().includes(q) || (i.store || '').toLowerCase().includes(q));

    body = `
      <div class="card">
        <div class="section-head">
          <h2>Despensa Portuguesa (${catalog.ingredients.length} itens)</h2>
          <span class="tag">${st.pantryIds.length} em casa</span>
        </div>
        <p class="muted" style="margin-bottom:10px">Mercadona, Continente, Lidl, Pingo Doce, Auchan e padaria. Toca para marcar o que tens em casa:</p>
        <input id="pantry-search" class="input" type="search" placeholder="Filtrar ingrediente ou supermercado (ex: Mercadona, queijo, bacalhau)..." value="${esc(APP.pantrySearch)}" style="margin-bottom:12px" />

        ${groups.map((grp) => {
          const items = filtered.filter((i) => (i.category || 'Fruta, Snacks & Despensa') === grp);
          if (!items.length) return '';
          return `
            <div style="margin-bottom:14px">
              <h3 style="font-size:13.5px;color:var(--primary-ink);margin-bottom:7px">${esc(grp)} (${items.length})</h3>
              <div class="chip-wrap">
                ${items.map((ing) => `
                  <button class="chip ${st.pantryIds.includes(ing.id) ? 'selected' : ''}" data-toggle-pantry="${ing.id}" type="button">
                    ${st.pantryIds.includes(ing.id) ? '✓ ' : ''}${esc(ing.name.split('(')[0].trim())}
                  </button>
                `).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="card">
        <h3 style="margin-bottom:6px">Adicionar produto por código de barras (EAN)</h3>
        <p class="muted" style="margin-bottom:10px">Consulta direta ao Open Food Facts (Mercadona, Continente, Lidl, Pingo Doce, Auchan).</p>
        <div style="display:flex;gap:8px">
          <input id="ean-input" class="input" type="text" inputmode="numeric" placeholder="Ex: 8480000209085" />
          <button id="btn-ean-lookup" class="btn btn-primary" type="button">Procurar</button>
        </div>
        <div id="ean-result" style="margin-top:10px"></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:6px">Tabela Portuguesa Oficial (INSA PortFIR v7.1)</h3>
        <p class="muted" style="margin-bottom:10px">Pesquisa offline nos ${APP.portfir.count} alimentos oficiais portugueses.</p>
        <input id="insa-search" class="input" type="search" placeholder="Ex: linguado, coelho, frango, arroz, pão de mistura..." />
        <div id="insa-results" class="check-list" style="margin-top:10px"></div>
        <p class="muted" style="font-size:11.5px;margin-top:10px">${esc(APP.portfir.citation)}</p>
      </div>
    `;
  } else {
    const shop = suggestWeeklyShopping(st.pantryIds, catalog);
    body = `
      <div class="card">
        <div class="section-head">
          <h2>Sugestões de Compras</h2>
          <span class="tag">Supermercados PT</span>
        </div>
        <p class="muted" style="margin-bottom:12px">Toca num item quando comprares para passar logo para a Despensa.</p>
        ${Object.entries(shop.byStore).map(([store, items]) => `
          <div style="margin-bottom:14px">
            <h3 style="font-size:14px;color:var(--primary-ink);margin-bottom:6px">${esc(store)}</h3>
            <div class="check-list">
              ${items.map((it) => `
                <div class="check-row ${it.inPantry ? 'done' : ''}">
                  <div style="min-width:0;flex:1">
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
          <h3 style="font-size:14.5px;margin-bottom:4px">Sugestão opcional da semana</h3>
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
      <button class="subtab-btn ${APP.kitchenSub === 'despensa' ? 'active' : ''}" data-ksub="despensa" type="button">Despensa (${catalog.ingredients.length})</button>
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

  const subBar = `
    <div class="subtabs">
      <button class="subtab-btn ${APP.workoutSub === 'sessao' ? 'active' : ''}" data-wsub="sessao" type="button">Treino de Hoje</button>
      <button class="subtab-btn ${APP.workoutSub === 'evolucao' ? 'active' : ''}" data-wsub="evolucao" type="button">Evolução &amp; Recordes</button>
    </div>
  `;

  if (APP.workoutSub === 'evolucao') {
    const evo = analyzeExerciseEvolution(st.exerciseHistory, APP.program);
    const totalSets = Object.values(st.exerciseHistory || {}).reduce((acc, arr) => acc + (arr?.length || 0), 0);
    const improvingCount = evo.filter((e) => e.trend === 'improving').length;

    return `
      ${subBar}
      <section class="card">
        <div class="section-head">
          <h2>Progresso &amp; Força (e1RM)</h2>
          <span class="tag">Fórmula Epley</span>
        </div>
        <div class="kpi-grid">
          <div class="kpi-box">
            <div class="kpi-val tabular">${st.workoutSessionsCompleted || 0}</div>
            <div class="kpi-lbl">Treinos fechados</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val tabular">${totalSets}</div>
            <div class="kpi-lbl">Séries registadas</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val tabular">${improvingCount}</div>
            <div class="kpi-lbl">A evoluir ↑</div>
          </div>
        </div>
        <p class="muted" style="margin-top:10px">O <strong>e1RM (1RM estimado)</strong> converte qualquer carga × repetições num número comparável para saberes se estás a ganhar força mesmo quando mudas as reps.</p>
      </section>

      ${evo.length ? evo.map((ev) => {
        const badge = ev.trend === 'improving'
          ? `<span class="tag">↑ +${ev.deltaPct}% A evoluir</span>`
          : ev.trend === 'fatigue'
            ? `<span class="tag tag-accent">↓ ${ev.deltaPct}% Fadiga</span>`
            : ev.trend === 'stable'
              ? `<span class="tag tag-sky">→ Estável</span>`
              : `<span class="tag tag-sky">1.ª sessão</span>`;
        return `
          <section class="card">
            <div class="section-head" style="margin-bottom:6px">
              <div>
                <h3 style="font-size:15.5px">${ev.isPrToday ? '🏆 ' : ''}${esc(ev.name_pt)}</h3>
                <span class="muted">${esc(ev.muscle)} · ${ev.sessionsCount} ${ev.sessionsCount === 1 ? 'sessão' : 'sessões'}</span>
              </div>
              ${badge}
            </div>
            <div class="recipe-meta" style="margin-bottom:8px">
              <span class="tag tabular">PR e1RM: ${ev.prE1rm} kg</span>
              <span>Última: <strong class="tabular">${ev.latest.topKg} kg × ${ev.latest.topReps}</strong></span>
              <span>· Volume: <strong class="tabular">${ev.latest.tonnage} kg</strong></span>
            </div>
            <div class="card-subtle" style="font-size:13px">
              <strong>Como melhorar:</strong> ${esc(ev.advice_pt)}
            </div>
            ${ev.sessions.length > 1 ? `
              <div class="chip-wrap" style="margin-top:8px">
                ${ev.sessions.map((s) => `<span class="chip tabular" style="min-height:28px;font-size:11.5px;padding:3px 9px">${esc(s.date.slice(5))}: ${s.topKg}×${s.topReps} (${s.bestE1rm})</span>`).join('')}
              </div>
            ` : ''}
          </section>
        `;
      }).join('') : `
        <section class="card">
          <h3 style="margin-bottom:6px">Ainda sem séries registadas</h3>
          <p class="muted">Assim que registares as tuas primeiras séries no separador <strong>Treino de Hoje</strong>, aparece aqui automaticamente o teu recorde (PR 🏆), tonelagem, tendência de evolução e dicas de como subir de nível em cada exercício.</p>
        </section>
      `}
    `;
  }

  const todayStr = TODAY_ISO();

  return `
    ${subBar}

    <section class="card card-warn">
      <strong>${esc(session.phaseInfo.label)}</strong> <span style="opacity:.82">(${esc(session.phaseInfo.dates)})</span>
      <p style="margin-top:5px">${esc(session.phaseInfo.summary)}</p>
      <p style="margin-top:6px;font-weight:700">🛡️ Cuidado cicatriz: ${esc(session.phaseInfo.care_tip)}</p>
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
      <div class="section-head" style="margin-bottom:6px">
        <div>
          <span class="muted">Próximo da fila · ${session.exercises.length} exercícios · ${session.totalSets} séries</span>
          <h2 style="margin-top:2px">${esc(session.title)}</h2>
        </div>
        ${!session.isRestDay ? `<span class="tag tabular">~${session.durationMin} min</span>` : ''}
      </div>
      ${!session.isRestDay ? `
        <div class="btn-row" style="margin-top:8px">
          <button class="btn ${st.tiredMode ? 'btn-accent' : 'btn-secondary'} btn-sm" id="btn-toggle-tired" type="button">
            ${st.tiredMode ? '⚡ Modo Express ATIVO' : '😴 Estou cansado (Express)'}
          </button>
          <button class="btn btn-outline btn-sm" id="btn-rotate-queue-preview" type="button">Ver outro dia</button>
        </div>
        <div class="btn-row" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);align-items:center">
          <span class="muted" style="font-weight:600">⏱️ Cronómetro descanso:</span>
          <button class="btn btn-outline btn-xs" data-quick-timer="60" type="button">60s</button>
          <button class="btn btn-outline btn-xs" data-quick-timer="90" type="button">90s</button>
          <button class="btn btn-outline btn-xs" data-quick-timer="120" type="button">2 min</button>
        </div>
      ` : `<p class="muted" style="margin-top:6px">Hoje descansas porque tiras os pontos à noite. Podes dar uma caminhada leve (sem suar sobre o penso) ou clicar acima para pré-ver o treino completo de amanhã.</p>`}
    </section>

    ${!session.isRestDay ? `
      <div class="recipe-grid">
        ${session.exercises.map((ex, idx) => {
          const allHist = st.exerciseHistory[ex.id] || [];
          const todayLogged = allHist.filter((s) => s.date === todayStr);
          const prevHist = allHist.filter((s) => s.date !== todayStr);
          const extraCount = (st.extraSetsByDate || {})[`${todayStr}:${ex.id}`] || 0;
          const totalRows = Math.max(ex.sets + extraCount, todayLogged.length);
          const defaultKg = ex.progression.nextKg || (prevHist.length ? prevHist[prevHist.length - 1].kg : '');

          return `
            <article class="exercise-card" data-ex-card="${ex.id}">
              <div class="ex-header">
                <button class="ex-thumb-wrap" data-demo-ex="${idx}" type="button" title="Ver demonstração animada">
                  <img class="ex-thumb" src="./${ex.images[0]}" alt="${esc(ex.name_pt)}" loading="lazy" />
                  <span class="ex-play-badge">▶ Ver</span>
                </button>
                <div style="flex:1;min-width:0">
                  <h3 style="font-size:15.5px">${ex.superset ? `<span class="tag tag-accent" style="margin-right:4px">${ex.superset}</span>` : ''}${esc(ex.name_pt)}</h3>
                  <div class="ex-title-en">${esc(ex.muscle)} · ${esc(ex.name_en)}</div>
                  <div class="recipe-meta" style="margin-top:6px">
                    <span class="tag tabular">${ex.sets} × ${ex.rep_min}–${ex.rep_max}</span>
                    <span>RIR ${ex.rir}</span>
                    <span>Descanso ${ex.rest_s}s</span>
                    ${ex.bestE1rm ? `<span class="tag tag-sky tabular">PR ${ex.bestE1rm} kg</span>` : ''}
                  </div>
                </div>
              </div>

              ${ex.scarNote ? `<div class="card-warn" style="padding:9px 11px;font-size:12.5px">🛡️ ${esc(ex.scarNote)}</div>` : ''}
              <div class="prog-hint">🎯 ${esc(ex.progression.suggestion)}</div>

              <div class="set-table">
                <div class="set-table-head">
                  <span style="text-align:center">Série</span>
                  <span style="text-align:center">Carga (kg)</span>
                  <span style="text-align:center">Reps</span>
                  <span style="text-align:center">OK</span>
                </div>
                ${Array.from({ length: totalRows }, (_, sIdx) => {
                  const logged = todayLogged[sIdx];
                  const prevRef = prevHist[sIdx] || prevHist[prevHist.length - 1];
                  const kgVal = logged ? logged.kg : (prevRef?.kg ?? defaultKg);
                  const repVal = logged ? logged.reps : '';
                  return `
                    <div class="set-row ${logged ? 'set-done' : ''}">
                      <span class="set-num tabular">S${sIdx + 1}</span>
                      <input class="input input-sm tabular" type="number" step="0.5" min="0" placeholder="${prevRef ? prevRef.kg : 'kg'}" id="kg-${ex.id}-${sIdx}" value="${kgVal !== '' && kgVal !== undefined ? kgVal : ''}" />
                      <input class="input input-sm tabular" type="number" step="1" min="1" placeholder="${ex.rep_min}-${ex.rep_max}" id="reps-${ex.id}-${sIdx}" value="${repVal}" />
                      <button class="set-check-btn" data-log-set="${idx}" data-set-idx="${sIdx}" type="button" title="Registar série ${sIdx + 1}">${logged ? '✓' : '○'}</button>
                    </div>
                  `;
                }).join('')}
              </div>

              <div class="ex-footer-bar">
                <button class="btn btn-outline btn-xs" data-add-set="${ex.id}" type="button">+ Série</button>
                <button class="btn btn-secondary btn-xs" data-quick-timer="${ex.rest_s}" type="button">⏱️ Descanso (${ex.rest_s}s)</button>
              </div>
            </article>
          `;
        }).join('')}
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
        <div class="section-head" style="margin-bottom:8px">
          <h3>Fechar Treino</h3>
          <span class="muted">Desconforto cicatriz tem de ser 0/10</span>
        </div>
        <div class="field" style="margin-bottom:10px">
          <label for="scar-discomfort-sel">Sentiste algum repuxo ou desconforto na cicatriz?</label>
          <select id="scar-discomfort-sel" class="input">
            <option value="0">0/10 — Zero desconforto (tudo ótimo)</option>
            <option value="1">1–2/10 — Ligeiro repuxo (registar alerta)</option>
            <option value="3">3+/10 — Desconforto claro (parar e confirmar com médico)</option>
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
  const W = 560, H = 195, padL = 42, padR = 16, padT = 16, padB = 26;
  const allVals = ewma.flatMap((p) => [p.kg, p.trend]);
  const minY = Math.floor(Math.min(...allVals) - 0.6);
  const maxY = Math.ceil(Math.max(...allVals) + 0.6);
  const spanY = Math.max(1, maxY - minY);
  const xPos = (i) => padL + (ewma.length === 1 ? (W - padL - padR) / 2 : (i / (ewma.length - 1)) * (W - padL - padR));
  const yPos = (v) => padT + ((maxY - v) / spanY) * (H - padT - padB);

  const path = ewma.map((p, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(p.trend).toFixed(1)}`).join(' ');
  const dots = ewma.map((p, i) => `<circle cx="${xPos(i).toFixed(1)}" cy="${yPos(p.kg).toFixed(1)}" r="3.8" fill="var(--accent)" opacity="0.88" />`).join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de peso diário e tendência real">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="var(--border)" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border)" />
      <text x="6" y="${padT + 5}" font-size="11" fill="var(--ink-muted)">${maxY} kg</text>
      <text x="6" y="${H - padB}" font-size="11" fill="var(--ink-muted)">${minY} kg</text>
      <path d="${path}" fill="none" stroke="var(--primary)" stroke-width="3.2" stroke-linecap="round" />
      ${dots}
      <text x="${padL}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)">${esc(ewma[0].date)}</text>
      <text x="${W - padR - 66}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)">${esc(ewma[ewma.length - 1].date)}</text>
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
        <h2>Peso &amp; Tendência Real</h2>
        <span class="tag tabular">${latest.trend.toFixed(1)} kg tendência</span>
      </div>
      <div class="chart-box">${buildWeightChartSvg(ewma.slice(-30))}</div>
      <div class="recipe-meta" style="margin-top:10px">
        <span>Última balança: <strong class="tabular">${latest.kg} kg</strong></span>
        <span>· Gasto est. (TDEE): <strong class="tabular">${st.tdeeEst} kcal</strong></span>
        <span>· Meta: <strong class="tabular">${st.targetKcal} kcal</strong></span>
      </div>
      <p class="muted" style="margin-top:5px">Calibração: ${esc(st.blendRule)}</p>

      <div class="card-info" style="margin-top:12px">
        <strong>💡 O que significa "Tendência Real" e como é calculado?</strong>
        <p style="margin-top:5px">Os <strong>pontos laranja</strong> são o teu peso diário na balança (que oscila 0,5–1,5 kg por água, sal, treino ou jantar). A <strong>linha verde (Tendência Real / média EWMA)</strong> suaviza esse ruído dando mais peso aos últimos dias e ignorando picos isolados — é ela que mostra se estás mesmo a perder gordura.</p>
        <p style="margin-top:6px"><strong>De onde vêm os dados?</strong> Quando importas o ficheiro CSV da <strong>RENPHO Health</strong> abaixo (ou sincronizas automaticamente via <em>Health Data Export</em> no Android), o peso e a % de gordura são preenchidos sozinhos. O registo manual em baixo serve apenas para anotações rápidas ou medida de cintura.</p>
      </div>
    </section>

    <section class="card">
      <h3 style="margin-bottom:8px">Importar Histórico da RENPHO Health (CSV)</h3>
      <p class="muted" style="margin-bottom:10px">Na app RENPHO Health: <strong>History → Export data</strong>. Ao escolheres o CSV aqui, os pesos entram automaticamente e a app calibra a tua meta de calorias pela regra 60/40 Mifflin/Katch-McArdle.</p>
      <input type="file" id="renpho-csv-input" accept=".csv,text/csv" class="input" style="padding-top:8px" />
    </section>

    <section class="card">
      <h3 style="margin-bottom:10px">Registo Manual / Cintura (opcional)</h3>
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
          <label for="in-waist">Cintura (cm)</label>
          <input id="in-waist" class="input tabular" type="number" step="0.5" placeholder="Ex: 84" />
        </div>
        <div class="field">
          <button id="btn-log-weight" class="btn btn-primary btn-full" type="button">Guardar</button>
        </div>
      </div>
    </section>
  `;
}

/* ---------------- VIEW 5: ROTINA & CONFIG ---------------- */
function countLast7Days(dates = []) {
  const cutoff = Date.now() - 7 * 86400000;
  return dates.filter((d) => Date.parse(d) >= cutoff).length;
}

function renderRotina() {
  const st = APP.state;
  const today = TODAY_ISO();
  const lastCheckin = st.checkins.length ? st.checkins[st.checkins.length - 1] : null;
  const syncCfg = APP._syncCfg || { webAppUrl: '', appToken: '' };
  const quote = QUOTES[APP.quoteIndex % QUOTES.length];
  const cards = normalizeIfThenCards(st.ifThenCards);
  const autoSteps = st.todayAutoSteps;
  const stepsVal = (lastCheckin && lastCheckin.date === today && lastCheckin.steps)
    ? lastCheckin.steps
    : (autoSteps || '');

  return `
    <section class="card">
      <div class="section-head">
        <h2>Check-in Rápido (30 s)</h2>
        <span class="tag">Meta passos: 6.500 → 8.500</span>
      </div>
      <p class="muted" style="margin-bottom:12px">Regra de ouro: <strong>nunca falhar dois dias seguidos</strong>. Consistência vence sempre a perfeição.</p>
      <div class="form-grid">
        <div class="field">
          <label for="ck-bed">Hora de deitar</label>
          <input id="ck-bed" class="input" type="time" value="${lastCheckin?.bedtime || '00:45'}" />
        </div>
        <div class="field">
          <label for="ck-wake">Hora de acordar</label>
          <input id="ck-wake" class="input" type="time" value="${lastCheckin?.waketime || '08:00'}" />
        </div>
        <div class="field">
          <label for="ck-steps">Passos de hoje ${autoSteps ? '(auto)' : ''}</label>
          <input id="ck-steps" class="input tabular" type="number" step="100" placeholder="Ex: 6500" value="${stepsVal}" />
        </div>
        <div class="field">
          <label for="ck-mood">Energia (1–5)</label>
          <select id="ck-mood" class="input">
            <option value="5" ${lastCheckin?.mood === 5 ? 'selected' : ''}>5 — Excelente</option>
            <option value="4" ${lastCheckin?.mood === 4 ? 'selected' : ''}>4 — Boa</option>
            <option value="3" ${!lastCheckin || lastCheckin.mood === 3 ? 'selected' : ''}>3 — Normal</option>
            <option value="2" ${lastCheckin?.mood === 2 ? 'selected' : ''}>2 — Cansado</option>
            <option value="1" ${lastCheckin?.mood === 1 ? 'selected' : ''}>1 — Em baixo</option>
          </select>
        </div>
      </div>
      <p class="muted" style="font-size:12px;margin-top:8px">
        ${autoSteps ? `✓ Pré-preenchido com ${autoSteps} passos sincronizados do Android Health Connect (podes corrigir manualmente).` : 'Dica passos automáticos: quando ligares o Health Data Export (aba Activity no Google Sheet), os passos do telemóvel entram aqui automaticamente e continuam editáveis.'}
      </p>
      <label style="display:flex;align-items:center;gap:9px;margin-top:11px;font-size:14px;font-weight:500">
        <input type="checkbox" id="ck-caffeine" style="width:18px;height:18px;accent-color:var(--primary)" ${lastCheckin?.caffeineCutoffOk !== false ? 'checked' : ''} />
        Último café antes das 15h00
      </label>
      <div class="btn-row">
        <button id="btn-save-checkin" class="btn btn-primary btn-full" type="button">Guardar check-in de hoje</button>
      </div>
    </section>

    <section class="quote-card">
      <div class="section-head" style="margin-bottom:2px">
        <span class="tag">Dose Diária de Foco</span>
        <button id="btn-next-quote" class="btn btn-outline btn-xs" type="button">🎲 Nova citação</button>
      </div>
      <p class="quote-text">“${esc(quote.text)}”</p>
      <div class="quote-author">— ${esc(quote.author)} <span class="muted">· ${esc(quote.role)}</span></div>
    </section>

    <section class="card">
      <div class="section-head">
        <div>
          <h3>Cartões «Se–Então»</h3>
          <span class="muted">Regras automáticas para dias corridos — marca quando cumprires!</span>
        </div>
        <button id="btn-add-ifthen" class="btn btn-secondary btn-xs" type="button">+ Novo</button>
      </div>
      <div class="check-list">
        ${cards.map((c) => {
          const doneToday = c.doneDates.includes(today);
          const wk = countLast7Days(c.doneDates);
          return `
            <div class="ifthen-card ${doneToday ? 'done' : ''}">
              <div style="font-size:13.5px;font-weight:500">${esc(c.text)}</div>
              <div class="ifthen-actions">
                <span class="muted" style="font-size:12px">🔥 ${wk}× nos últimos 7 dias</span>
                <div style="display:flex;gap:6px">
                  <button class="btn ${doneToday ? 'btn-primary' : 'btn-outline'} btn-xs" data-ifthen-toggle="${esc(c.id)}" type="button">${doneToday ? '✓ Cumprido hoje' : '○ Cumpri hoje'}</button>
                  <button class="btn btn-outline btn-xs" data-ifthen-edit="${esc(c.id)}" type="button" title="Editar">✎</button>
                  <button class="btn btn-outline btn-xs" data-ifthen-del="${esc(c.id)}" type="button" title="Apagar">✕</button>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </section>

    <section class="card">
      <h3 style="margin-bottom:8px">Ligação ao Google Sheet &amp; Cicatriz</h3>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-url">URL da Aplicação Web (Apps Script /exec)</label>
        <input id="cfg-url" class="input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(syncCfg.webAppUrl)}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-token">APP_TOKEN (guardado apenas neste telemóvel)</label>
        <input id="cfg-token" class="input" type="password" placeholder="A senha que criaste nas Propriedades do Script" value="${esc(syncCfg.appToken)}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-scar-override">Fase da cicatriz (automática por data, ou indicação médica)</label>
        <select id="cfg-scar-override" class="input">
          <option value="" ${!st.scarOverride ? 'selected' : ''}>Automática por data (Recomendado)</option>
          <option value="1" ${st.scarOverride === '1' ? 'selected' : ''}>Fase 1 — Descanso</option>
          <option value="2" ${st.scarOverride === '2' ? 'selected' : ''}>Fase 2 — Proteção Ativa (6 exerc. seguros)</option>
          <option value="3" ${st.scarOverride === '3' ? 'selected' : ''}>Fase 3 — Regresso Controlado</option>
          <option value="4" ${st.scarOverride === '4' ? 'selected' : ''}>Fase 4 — Programa Pleno</option>
        </select>
      </div>
      <div class="btn-row">
        <button id="btn-save-sync" class="btn btn-primary" type="button">Guardar ligação</button>
        <button id="btn-pull-sheet" class="btn btn-secondary" type="button">Sincronizar agora</button>
        <button id="btn-run-nightly" class="btn btn-outline btn-sm" type="button">⚡ Testar Motor</button>
      </div>
      <details style="margin-top:12px" class="card-subtle">
        <summary>▸ Como ligar em 3 passos (se ainda estiver em Modo local)</summary>
        <ol class="steps-list" style="margin-top:8px">
          <li>No Apps Script, clica em <strong>Implementar → Nova implementação → Aplicação Web</strong> (Executar como: <em>Eu</em> · Quem tem acesso: <em>Qualquer pessoa</em>) e copia o URL terminado em <code>/exec</code>.</li>
          <li>Cola esse URL e o teu <code>APP_TOKEN</code> (de <em>Definições do projeto → Propriedades do script</em>) nos campos acima e toca em <strong>Guardar ligação</strong>.</li>
          <li>Toca em <strong>⚡ Testar Motor</strong> — vai gerar logo a primeira Nota do Coach no teu Google Sheet (aba <em>Relatorios</em>) e aparecer aqui na app!</li>
        </ol>
      </details>
    </section>
  `;
}

/* ---------------- MODAL HELPERS ---------------- */
function openRecipeModal(recipe) {
  const compat = Array.isArray(recipe.compatibleFlavors) && recipe.compatibleFlavors.length
    ? recipe.compatibleFlavors
    : (recipe.flavor ? [recipe.flavor] : []);
  let activeFlavor = recipe.flavor || compat[0] || null;

  const renderSauceBox = (fl) => {
    if (!fl) return '';
    return `
      <p style="font-size:13px;margin-top:6px"><strong>Ingredientes do molho:</strong> ${esc(fl.ingredients_pt)}</p>
      ${Array.isArray(fl.prep_steps_pt) && fl.prep_steps_pt.length ? `
        <div style="margin-top:7px">
          <strong style="font-size:13px">Como fazer este molho:</strong>
          <ol class="steps-list" style="margin-top:4px">${fl.prep_steps_pt.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        </div>
      ` : ''}
    `;
  };

  const ingListHtml = Array.isArray(recipe.ingredients_list_pt) && recipe.ingredients_list_pt.length
    ? `<ul class="steps-list">${recipe.ingredients_list_pt.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<div class="portion-line tabular">
         <span><strong>${recipe.protein.cooked_g} g</strong> ${esc(recipe.protein.name)} ${recipe.protein.show_raw_note ? `<span class="muted">(≈${recipe.protein.raw_g} g cru)</span>` : ''}</span>
         <span><strong>${recipe.carb.cooked_g} g</strong> ${esc(recipe.carb.name)} ${recipe.carb.show_raw_note ? `<span class="muted">(≈${recipe.carb.raw_g} g seco)</span>` : ''}</span>
       </div>`;

  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <h2 style="font-size:18px">${esc(recipe.title)}</h2>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    ${recipe.image ? `<img class="modal-photo" src="./${recipe.image}" alt="${esc(recipe.title)}" />` : ''}
    <p class="muted">${esc(recipe.tagline)} · ⏱ ${recipe.prep_min} min ${recipe.batch_2x_safe !== false ? '· Boa para fazer 2 doses (jantar + marmita)' : ''}</p>
    <div class="recipe-meta">
      <span class="tag">${recipe.macros.kcal} kcal</span>
      <span class="tag tag-accent">${recipe.macros.p} g Proteína</span>
      <span>${recipe.macros.c} g HC · ${recipe.macros.f} g Gordura</span>
    </div>

    <div>
      <strong>Ingredientes (por dose):</strong>
      ${ingListHtml}
    </div>

    ${activeFlavor ? `
      <div class="card-subtle">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>🥣 Molho &amp; Tempero</strong>
          ${compat.length > 1 ? `<span class="tag tag-sky">${compat.length} opções</span>` : ''}
        </div>
        ${compat.length > 1 ? `
          <select id="modal-flavor-sel" class="input" style="margin-top:8px">
            ${compat.map((fl) => `<option value="${esc(fl.id)}" ${fl.id === activeFlavor.id ? 'selected' : ''}>${esc(fl.name)} (+${fl.kcal_per_serving || 25} kcal)</option>`).join('')}
          </select>
        ` : `<div style="font-weight:700;margin-top:4px">${esc(activeFlavor.name)}</div>`}
        <div id="modal-sauce-details">${renderSauceBox(activeFlavor)}</div>
      </div>
    ` : ''}

    <div>
      <strong>👨‍🍳 Preparação passo a passo:</strong>
      <ol class="steps-list">${(recipe.steps_pt || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>

    ${recipe.reheat_tip ? `<div class="card-warn">♨️ ${esc(recipe.reheat_tip)}</div>` : ''}
    <div class="btn-row" style="margin-top:4px">
      <button class="btn btn-primary btn-full" id="modal-eat-recipe" type="button">✓ Registar como comido</button>
    </div>
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    const sel = el.querySelector('#modal-flavor-sel');
    if (sel) {
      sel.onchange = () => {
        activeFlavor = compat.find((f) => f.id === sel.value) || activeFlavor;
        el.querySelector('#modal-sauce-details').innerHTML = renderSauceBox(activeFlavor);
      };
    }
    el.querySelector('#modal-eat-recipe').onclick = async () => {
      await logMeal({
        refId: recipe.id,
        slot: recipe.category === 'pequeno_almoco' ? 'Pequeno-almoço' : recipe.category === 'lanche_pre_treino' ? 'Lanche' : 'Jantar',
        title: recipe.title,
        kcal: recipe.macros.kcal,
        p: recipe.macros.p,
        c: recipe.macros.c,
        f: recipe.macros.f,
        proteinId: recipe.protein?.id || recipe.ingredient_ids?.[0],
        carbId: recipe.carb?.id || recipe.ingredient_ids?.[1],
        flavorId: activeFlavor?.id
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
        <p class="ex-title-en">${esc(ex.muscle)} · ${esc(ex.name_en)}</p>
      </div>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    <div class="demo-stage">
      <img id="demo-img" src="./${ex.images[0]}" alt="${esc(ex.name_pt)}" />
      <span class="ex-play-badge" id="demo-frame-lbl">Posição 1 / 2</span>
    </div>
    ${ex.scarNote ? `<div class="card-warn">🛡️ ${esc(ex.scarNote)}</div>` : ''}
    <div>
      <strong>Como executar corretamente:</strong>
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
  const mainTarget = getMainMealTarget();

  // HOJE events
  const staples = buildDailyStaples(APP.state.afternoonSnack);
  const stapleList = [staples.breakfast, staples.midMorning, staples.afternoon, staples.night];

  main.querySelectorAll('[data-staple]').forEach((btn) => {
    btn.onclick = async () => {
      const s = stapleList.find((x) => x.id === btn.dataset.staple);
      if (s) await logMeal({ refId: s.id, slot: s.slot, title: s.title, kcal: s.kcal, p: s.p, c: s.c, f: s.f });
    };
  });

  const btnSwapAfternoon = main.querySelector('#btn-swap-afternoon');
  if (btnSwapAfternoon) {
    btnSwapAfternoon.onclick = async () => {
      APP.state.afternoonSnack = APP.state.afternoonSnack === 'iogurte' ? 'pao' : 'iogurte';
      await saveState();
      render();
    };
  }

  main.querySelectorAll('[data-goto-kitchen]').forEach((b) => {
    b.onclick = () => {
      APP.tab = 'cozinha';
      APP.kitchenSub = 'receitas';
      APP.recipeCategory = b.dataset.gotoKitchen || 'todas';
      window.scrollTo(0, 0);
      render();
    };
  });

  const btnLogLunchFeat = main.querySelector('#btn-log-lunch-feat');
  if (btnLogLunchFeat && APP._featuredHoje) {
    btnLogLunchFeat.onclick = () => {
      const f = APP._featuredHoje;
      logMeal({ refId: `lunch_${f.id}`, slot: 'Almoço', title: f.title, kcal: f.macros.kcal, p: f.macros.p, c: f.macros.c, f: f.macros.f });
    };
  }
  const btnLogDinnerFeat = main.querySelector('#btn-log-dinner-feat');
  if (btnLogDinnerFeat && APP._featuredHoje) {
    btnLogDinnerFeat.onclick = () => {
      const f = APP._featuredHoje;
      logMeal({ refId: `dinner_${f.id}`, slot: 'Jantar', title: f.title, kcal: f.macros.kcal, p: f.macros.p, c: f.macros.c, f: f.macros.f });
    };
  }

  const btnNextFeat = main.querySelector('#btn-next-featured');
  if (btnNextFeat) btnNextFeat.onclick = () => { APP.recipeOffset++; render(); };
  const btnOpenFeat = main.querySelector('#btn-open-featured');
  if (btnOpenFeat && APP._featuredHoje) btnOpenFeat.onclick = () => openRecipeModal(APP._featuredHoje);

  const btnNoApp = main.querySelector('#btn-no-appetite');
  if (btnNoApp) {
    btnNoApp.onclick = () => {
      openModal(`
        <div class="section-head"><h2>Sem apetite? (≥30 g P, &lt;5 min)</h2><button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button></div>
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
  main.querySelectorAll('[data-rcat]').forEach((b) => { b.onclick = () => { APP.recipeCategory = b.dataset.rcat; render(); }; });

  const btnQuick = main.querySelector('#btn-toggle-quick');
  if (btnQuick) btnQuick.onclick = () => { APP.quickOnly = !APP.quickOnly; render(); };

  const recSearch = main.querySelector('#recipe-search');
  if (recSearch) {
    recSearch.oninput = (e) => {
      APP.recipeSearch = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const inp = document.getElementById('recipe-search');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    };
  }

  const pantrySearch = main.querySelector('#pantry-search');
  if (pantrySearch) {
    pantrySearch.oninput = (e) => {
      APP.pantrySearch = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const inp = document.getElementById('pantry-search');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    };
  }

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
      if (r) logMeal({ refId: r.id, slot: 'Jantar', title: r.title, kcal: r.macros.kcal, p: r.macros.p, c: r.macros.c, f: r.macros.f, proteinId: r.protein?.id, carbId: r.carb?.id, flavorId: r.flavor?.id });
    };
  });
  main.querySelectorAll('[data-view-recipe]').forEach((b) => {
    b.onclick = () => {
      const r = APP._lastRecipes?.[Number(b.dataset.viewRecipe)];
      if (r) openRecipeModal(r);
    };
  });

  const btnGeminiWeb = main.querySelector('#btn-gemini-web');
  if (btnGeminiWeb) {
    btnGeminiWeb.onclick = () => openGeminiWebWithPrompt(APP.recipeMode === 'escolher' ? APP.selectedIngs : []);
  }

  const btnAiRec = main.querySelector('#btn-ai-recipe');
  if (btnAiRec) {
    btnAiRec.onclick = async () => {
      btnAiRec.disabled = true;
      btnAiRec.textContent = 'A gerar (máx 25s)...';
      try {
        const resp = await postGas('generateAiRecipe', { pantryIds: APP.state.pantryIds, targets: mainTarget }, 25000);
        if (!resp.ok) {
          toast(resp.error === 'NOT_CONFIGURED'
            ? 'Apps Script não ligado — usa "Gerar no Gemini Web" ou liga na aba Rotina!'
            : `Gemini API indisponível (${resp.error}) — usa "Gerar no Gemini Web"!`);
          return;
        }
        const validated = validateAiRecipe(resp.aiDraft, APP.state.pantryIds, getMergedCatalog(), APP.flavorData, mainTarget);
        if (!validated.ok) {
          toast(`Receita rejeitada (${validated.error}) — tenta no Gemini Web!`);
          return;
        }
        openRecipeModal(validated.recipe);
      } catch {
        toast('Erro de rede — usa "Gerar no Gemini Web"!');
      } finally {
        btnAiRec.disabled = false;
        btnAiRec.textContent = '✨ Ideia extra (Apps Script)';
      }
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
      try {
        const res = await lookupOpenFoodFactsEan(ean);
        if (!res.ok) { out.innerHTML = `<p class="muted">${esc(res.error)}</p>`; return; }
        const p = res.product;
        out.innerHTML = `
          <div class="card-subtle">
            <strong>${esc(p.name)}</strong>
            <p class="muted">${p.kcal} kcal · ${p.p}g P · ${p.c}g HC · ${p.f}g G (/100 g)</p>
            ${p.macroWarning ? `<p style="color:var(--accent-ink);font-size:12.5px;margin-top:4px">${esc(p.macroWarning)}</p>` : ''}
            <button class="btn btn-primary btn-sm" id="btn-add-ean-prod" style="margin-top:8px" type="button">+ Adicionar à despensa</button>
          </div>
        `;
        out.querySelector('#btn-add-ean-prod').onclick = async () => {
          const newId = `ING_EAN_${p.ean}`;
          if (!APP.state.customIngredients.some((x) => x.id === newId)) {
            APP.state.customIngredients.push({
              id: newId, name: p.name, role: p.p >= 14 ? 'protein' : 'carb',
              category: p.p >= 14 ? 'Proteínas' : 'Hidratos & Pão', store: 'EAN',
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
      } catch {
        out.innerHTML = '<p class="muted">Sem ligação à internet para consultar código EAN.</p>';
      }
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
  main.querySelectorAll('[data-wsub]').forEach((b) => { b.onclick = () => { APP.workoutSub = b.dataset.wsub; render(); }; });
  main.querySelectorAll('[data-quick-timer]').forEach((b) => {
    b.onclick = () => startRestTimer(Number(b.dataset.quickTimer) || 90);
  });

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

  main.querySelectorAll('[data-add-set]').forEach((b) => {
    b.onclick = async () => {
      const key = `${TODAY_ISO()}:${b.dataset.addSet}`;
      if (!APP.state.extraSetsByDate) APP.state.extraSetsByDate = {};
      APP.state.extraSetsByDate[key] = (APP.state.extraSetsByDate[key] || 0) + 1;
      await saveState();
      render();
    };
  });

  main.querySelectorAll('[data-log-set]').forEach((b) => {
    b.onclick = async () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.logSet)];
      const sIdx = Number(b.dataset.setIdx);
      if (!ex) return;
      const kgEl = main.querySelector(`#kg-${ex.id}-${sIdx}`);
      const repsEl = main.querySelector(`#reps-${ex.id}-${sIdx}`);
      const kg = Number(kgEl?.value) || 0;
      const reps = Number(repsEl?.value) || ex.rep_min;
      const todayStr = TODAY_ISO();

      if (!APP.state.exerciseHistory[ex.id]) APP.state.exerciseHistory[ex.id] = [];
      const prevBest = Math.max(0, ...APP.state.exerciseHistory[ex.id].map((s) => computeEpleyE1rm(s.kg, s.reps)));
      const newE1rm = computeEpleyE1rm(kg, reps);

      // Update existing set index for today if re-clicked, otherwise append
      const todayIndices = [];
      APP.state.exerciseHistory[ex.id].forEach((s, i) => { if (s.date === todayStr) todayIndices.push(i); });
      if (todayIndices[sIdx] !== undefined) {
        APP.state.exerciseHistory[ex.id][todayIndices[sIdx]] = { kg, reps, date: todayStr, setNum: sIdx + 1 };
      } else {
        APP.state.exerciseHistory[ex.id].push({ kg, reps, date: todayStr, setNum: sIdx + 1 });
      }
      APP.state.exerciseHistory[ex.id] = APP.state.exerciseHistory[ex.id].slice(-60);
      await saveState();
      await queueAndTrySync('workout_set', {
        date: todayStr,
        sessionKey: APP._currentSession.sessionKey,
        exerciseId: ex.id,
        setNum: sIdx + 1,
        kg, reps, rir: ex.rir, scarDiscomfort: 0
      });
      startRestTimer(ex.rest_s);
      const prTxt = prevBest > 0 && newE1rm > prevBest ? ` · 🏆 Novo PR (${newE1rm} kg e1RM)!` : '';
      toast(`Série ${sIdx + 1} guardada: ${kg} kg × ${reps}${prTxt}`);
      render();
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
      toast(`Importadas ${rows.length} pesagens RENPHO! Meta calibrada: ${init.targetKcal} kcal.`);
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
      toast('Check-in guardado! Consistência > perfeição.');
      render();
    };
  }

  const btnQuote = main.querySelector('#btn-next-quote');
  if (btnQuote) {
    btnQuote.onclick = () => {
      APP.quoteIndex = (APP.quoteIndex + 1) % QUOTES.length;
      render();
    };
  }

  // Interactive Se-Entao events
  main.querySelectorAll('[data-ifthen-toggle]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.ifthenToggle;
      const today = TODAY_ISO();
      APP.state.ifThenCards = normalizeIfThenCards(APP.state.ifThenCards).map((c) => {
        if (c.id !== id) return c;
        const has = c.doneDates.includes(today);
        return { ...c, doneDates: has ? c.doneDates.filter((d) => d !== today) : [...c.doneDates, today] };
      });
      await saveState();
      toast('Cartão «Se–Então» atualizado!');
      render();
    };
  });

  main.querySelectorAll('[data-ifthen-edit]').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.ifthenEdit;
      const cards = normalizeIfThenCards(APP.state.ifThenCards);
      const card = cards.find((c) => c.id === id);
      if (!card) return;
      openModal(`
        <div class="section-head"><h2>Editar Cartão «Se–Então»</h2><button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button></div>
        <textarea id="edit-ifthen-txt" class="input" style="height:105px;padding:10px">${esc(card.text)}</textarea>
        <button class="btn btn-primary btn-full" id="btn-save-ifthen-edit" type="button">Guardar alteração</button>
      `, (el) => {
        el.querySelector('#modal-close').onclick = closeModal;
        el.querySelector('#btn-save-ifthen-edit').onclick = async () => {
          const val = el.querySelector('#edit-ifthen-txt').value.trim();
          if (!val) return;
          APP.state.ifThenCards = cards.map((c) => c.id === id ? { ...c, text: val } : c);
          await saveState();
          closeModal();
          render();
        };
      });
    };
  });

  main.querySelectorAll('[data-ifthen-del]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.ifthenDel;
      APP.state.ifThenCards = normalizeIfThenCards(APP.state.ifThenCards).filter((c) => c.id !== id);
      await saveState();
      render();
    };
  });

  const btnAddIfThen = main.querySelector('#btn-add-ifthen');
  if (btnAddIfThen) {
    btnAddIfThen.onclick = () => {
      openModal(`
        <div class="section-head"><h2>Novo Cartão «Se–Então»</h2><button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button></div>
        <p class="muted">Formato simples: "Se [situação difícil], então [pequena ação automática]."</p>
        <textarea id="new-ifthen-txt" class="input" style="height:100px;padding:10px" placeholder="Ex: Se chegar cansado do trabalho, faço logo a tosta mista ou wrap em 6 minutos em vez de pedir comida."></textarea>
        <button class="btn btn-primary btn-full" id="btn-confirm-ifthen" type="button">+ Criar cartão</button>
      `, (el) => {
        el.querySelector('#modal-close').onclick = closeModal;
        el.querySelector('#btn-confirm-ifthen').onclick = async () => {
          const val = el.querySelector('#new-ifthen-txt').value.trim();
          if (!val) return;
          const cards = normalizeIfThenCards(APP.state.ifThenCards);
          cards.push({ id: `it_${Date.now()}`, text: val, doneDates: [] });
          APP.state.ifThenCards = cards;
          await saveState();
          closeModal();
          toast('Cartão criado!');
          render();
        };
      });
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
      toast('Ligação guardada! Toca em "Sincronizar agora" para testar.');
      render();
    };
  }

  const btnPull = main.querySelector('#btn-pull-sheet');
  if (btnPull) btnPull.onclick = () => doFullSync();

  const btnRunNightly = main.querySelector('#btn-run-nightly');
  if (btnRunNightly) {
    btnRunNightly.onclick = async () => {
      btnRunNightly.disabled = true;
      btnRunNightly.textContent = 'A correr motor...';
      try {
        const res = await postGas('runNightlyNow', {}, 30000);
        if (res && res.ok) {
          toast('Motor executado com sucesso! A atualizar nota...');
          await doFullSync();
        } else {
          toast(res?.error === 'NOT_CONFIGURED' ? 'Preenche primeiro o URL /exec e o APP_TOKEN e guarda.' : `Erro no motor: ${res?.error}`);
        }
      } finally {
        btnRunNightly.disabled = false;
        btnRunNightly.textContent = '⚡ Testar Motor';
      }
    };
  }
}

async function doFullSync() {
  const flush = await flushOutbox();
  const boot = await postGas('getBootstrap');
  if (boot && boot.ok) {
    if (boot.state?.target_kcal) APP.state.targetKcal = Number(boot.state.target_kcal);
    if (boot.state?.tdee_est) APP.state.tdeeEst = Number(boot.state.tdee_est);
    if (boot.state?.queue_index !== undefined && boot.state.queue_index !== '') APP.state.queueIndex = Number(boot.state.queue_index);
    if (boot.latestCoachNote) APP.state.coachNote = boot.latestCoachNote;
    if (typeof boot.todayAutoSteps === 'number' && boot.todayAutoSteps > 0) APP.state.todayAutoSteps = boot.todayAutoSteps;
    if (Array.isArray(boot.pantryIds) && boot.pantryIds.length) APP.state.pantryIds = boot.pantryIds;
    if (Array.isArray(boot.weights) && boot.weights.length) {
      APP.state.weights = boot.weights.map((w, i) => ({ ...w, day: Math.floor(Date.parse(w.date) / 86400000) || i }));
    }
    await saveState();
    await updateSyncBadge();
    toast(`Sincronizado com o Google Sheet! (${flush.flushed || 0} enviados)`);
    render();
  } else {
    toast(boot?.error === 'NOT_CONFIGURED' ? 'Cola o URL /exec e APP_TOKEN na aba Rotina.' : `Erro de sincronização: ${boot?.error}`);
  }
}

/* ---------------- BOOTSTRAP ---------------- */
async function init() {
  const savedTheme = (() => { try { return localStorage.getItem('fl_theme'); } catch { return null; } })();
  applyTheme(savedTheme === 'dark' ? 'dark' : 'light');

  document.getElementById('header-date').textContent = new Intl.DateTimeFormat('pt-PT', {
    weekday: 'long', day: 'numeric', month: 'long'
  }).format(new Date());

  const [catalog, flavorData, recipesLib, program, portfir, savedState, syncCfg] = await Promise.all([
    fetch('./data/pt_products.json').then((r) => r.json()),
    fetch('./data/flavor_systems.json').then((r) => r.json()),
    fetch('./data/recipes_library.json').then((r) => r.json()),
    fetch('./data/program.json').then((r) => r.json()),
    fetch('./data/portfir_v7_1.json').then((r) => r.json()),
    kvGet('app_state', null),
    getSyncConfig()
  ]);

  APP.catalog = catalog;
  APP.flavorData = flavorData;
  APP.recipesLib = recipesLib;
  APP.program = program;
  APP.portfir = portfir;
  APP._syncCfg = syncCfg;

  const defaultPantry = catalog.ingredients.filter((i) => i.default_pantry).map((i) => i.id);
  APP.state = savedState
    ? {
        ...DEFAULT_STATE,
        ...savedState,
        pantryIds: savedState.pantryIds?.length ? savedState.pantryIds : defaultPantry,
        ifThenCards: normalizeIfThenCards(savedState.ifThenCards)
      }
    : { ...DEFAULT_STATE, pantryIds: defaultPantry };

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => { APP.tab = btn.dataset.tab; window.scrollTo(0, 0); render(); };
  });
  document.getElementById('btn-theme').onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  };
  document.getElementById('btn-sync').onclick = () => doFullSync();
  document.getElementById('btn-rest-sub').onclick = () => { APP.restSecondsLeft = Math.max(5, APP.restSecondsLeft - 15); };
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
