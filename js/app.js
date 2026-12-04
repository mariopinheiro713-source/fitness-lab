import {
  initialTargetsFromRenpho,
  computeGapAwareEWMA,
  generateAppetizingRecipes,
  searchCuratedRecipes,
  computeRecipeMacrosWithFlavor,
  validateAiRecipe,
  suggestWeeklyShopping,
  getNextWorkoutSession,
  computeEpleyE1rm,
  computeWorkoutOverview,
  normalizeExerciseHistory,
  parseRenphoCsv,
  mergeWeightHistory,
  analyzeBodyComposition,
  computeEliteCoach,
  computeWeeklyReview
} from './engine.js?v=4.8';
import { kvGet, kvSet, enqueueOutbox, getOutbox } from './db.js';
import {
  getSyncConfig,
  validateGasUrl,
  postGas,
  generateRecipeWithGeminiDirect,
  generateLiveCoachWithGeminiDirect,
  flushOutbox,
  requestBackgroundSync,
  lookupOpenFoodFactsEan
} from './api.js?v=4.7';

const APP_VERSION = '4.8';

const TODAY_ISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

function getIsoWeekKey(dateObj = new Date()) {
  const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

const QUEUE_SHORT_LABELS = ['Upper A', 'Lower A', 'Upper B', 'Lower B'];

const QUOTES = [
  { id: 'q01', text: 'Tens poder sobre a tua mente, não sobre os acontecimentos externos. Percebe isto e encontrarás força.', author: 'Marco Aurélio', role: 'Imperador Romano & Filósofo Estóico' },
  { id: 'q02', text: 'Não é porque as coisas são difíceis que não ousamos, é porque não ousamos que elas são difíceis.', author: 'Séneca', role: 'Filósofo Estóico' },
  { id: 'q03', text: 'Primeiro diz a ti mesmo o que queres ser, depois faz o que tens de fazer.', author: 'Epiteto', role: 'Filósofo Grego' },
  { id: 'q04', text: 'Somos o que fazemos repetidamente. A excelência, portanto, não é um ato, mas um hábito.', author: 'Aristóteles', role: 'Filósofo Grego' },
  { id: 'q05', text: 'Faz o que puderes, com o que tens, onde estás.', author: 'Theodore Roosevelt', role: '26.º Presidente dos EUA' },
  { id: 'q06', text: 'Não conto os abdominais. Só começo a contar quando começa a doer, porque são esses que realmente contam.', author: 'Muhammad Ali', role: 'Tricampeão Mundial de Boxe' },
  { id: 'q07', text: 'Talento sem trabalho duro não é nada.', author: 'Cristiano Ronaldo', role: '5× Bola de Ouro' },
  { id: 'q08', text: 'A resistência que enfrentas no ginásio e a resistência que enfrentas na vida só podem construir um caráter mais forte.', author: 'Arnold Schwarzenegger', role: '7× Mr. Olympia' },
  { id: 'q09', text: 'Não rezes por uma vida fácil, reza pela força de suportar uma difícil.', author: 'Bruce Lee', role: 'Artista Marcial & Filósofo' },
  { id: 'q10', text: 'Parece sempre impossível até estar feito.', author: 'Nelson Mandela', role: 'Nobel da Paz' },
  { id: 'q11', text: 'O sucesso não é definitivo, o fracasso não é fatal. O que conta é a coragem de continuar.', author: 'Winston Churchill', role: 'Estadista Britânico' },
  { id: 'q12', text: 'Hoje vence o teu eu de ontem, amanhã vencerás obstáculos ainda maiores.', author: 'Miyamoto Musashi', role: 'Estrategista & Samurai' },
  { id: 'q13', text: 'No meio da dificuldade encontra-se a oportunidade.', author: 'Albert Einstein', role: 'Físico Teórico' },
  { id: 'q14', text: 'Entre o estímulo e a resposta existe um espaço. Nesse espaço reside o nosso poder de escolher a resposta e o nosso crescimento.', author: 'Viktor Frankl', role: 'Neurologista & Psiquiatra' },
  { id: 'q15', text: 'A felicidade da tua vida depende da qualidade dos teus pensamentos.', author: 'Marco Aurélio', role: 'Imperador Romano & Filósofo Estóico' },
  { id: 'q16', text: 'Sofremos mais frequentemente na imaginação do que na realidade.', author: 'Séneca', role: 'Filósofo Estóico' },
  { id: 'q17', text: 'A sorte é o que acontece quando a preparação encontra a oportunidade.', author: 'Séneca', role: 'Filósofo Estóico' },
  { id: 'q18', text: 'Não expliques a tua filosofia. Incorpora-a.', author: 'Epiteto', role: 'Filósofo Grego' },
  { id: 'q19', text: 'A primeira e maior vitória é conquistar-se a si mesmo.', author: 'Platão', role: 'Filósofo Grego' },
  { id: 'q20', text: 'É uma vergonha um homem envelhecer sem ver a beleza e a força de que o seu corpo é capaz.', author: 'Sócrates', role: 'Filósofo Grego' },
  { id: 'q21', text: 'Uma jornada de mil milhas começa com um único passo.', author: 'Lao Tzu', role: 'Filósofo Chinês' },
  { id: 'q22', text: 'Não importa quão devagar vás, desde que não pares.', author: 'Confúcio', role: 'Filósofo Chinês' },
  { id: 'q23', text: 'Na vida nada há a temer, apenas a compreender. Agora é o momento de compreender mais, para temer menos.', author: 'Marie Curie', role: 'Duas Vezes Prémio Nobel' },
  { id: 'q24', text: 'Há muito tempo que me apercebi de que as pessoas de sucesso raramente se sentam à espera que as coisas aconteçam. Elas saem e fazem acontecer.', author: 'Leonardo da Vinci', role: 'Polímata Renascentista' },
  { id: 'q25', text: 'Pedras no caminho? Guardo todas, um dia vou construir um castelo.', author: 'Fernando Pessoa', role: 'Poeta Português' },
  { id: 'q26', text: 'Para ser grande, sê inteiro. Nada teu exagera ou exclui.', author: 'Fernando Pessoa', role: 'Poeta Português' },
  { id: 'q27', text: 'O que custa é dar o primeiro passo, depois o caminho faz-se caminhando.', author: 'Miguel Torga', role: 'Escritor & Médico Português' },
  { id: 'q28', text: 'Mudam-se os tempos, mudam-se as vontades.', author: 'Luís de Camões', role: 'Poeta Português' },
  { id: 'q29', text: 'A disciplina é escolher entre o que queres agora e o que mais queres na vida.', author: 'Abraham Lincoln', role: '16.º Presidente dos EUA' },
  { id: 'q30', text: 'Energia e persistência conquistam todas as coisas.', author: 'Benjamin Franklin', role: 'Cientista & Estadista' },
  { id: 'q31', text: 'Ninguém pode fazer-te sentir inferior sem o teu consentimento.', author: 'Eleanor Roosevelt', role: 'Diplomata & Ativista' },
  { id: 'q32', text: 'Quer acredites que consegues, quer acredites que não consegues, tens razão.', author: 'Henry Ford', role: 'Industrial & Inventor' },
  { id: 'q33', text: 'O génio é um por cento inspiração e noventa e nove por cento transpiração.', author: 'Thomas Edison', role: 'Inventor' },
  { id: 'q34', text: 'O segredo de avançar é começar.', author: 'Mark Twain', role: 'Escritor Americano' },
  { id: 'q35', text: 'Quem tem um porquê para viver consegue suportar quase qualquer como.', author: 'Friedrich Nietzsche', role: 'Filósofo Alemão' },
  { id: 'q36', text: 'Mesmo a noite mais escura terminará e o sol nascerá.', author: 'Victor Hugo', role: 'Escritor Francês' },
  { id: 'q37', text: 'Saber não é suficiente, devemos aplicar. Querer não é suficiente, devemos fazer.', author: 'Johann Wolfgang von Goethe', role: 'Escritor & Polímata Alemão' },
  { id: 'q38', text: 'A ação é a chave fundamental para todo o sucesso.', author: 'Pablo Picasso', role: 'Pintor & Escultor' },
  { id: 'q39', text: 'Grandes coisas são feitas por uma série de pequenas coisas reunidas.', author: 'Vincent van Gogh', role: 'Pintor Holandês' },
  { id: 'q40', text: 'Se não consegues voar, corre. Se não consegues correr, anda. Se não consegues andar, rasteja, mas continua sempre em frente.', author: 'Martin Luther King Jr.', role: 'Líder dos Direitos Civis' },
  { id: 'q41', text: 'A força não vem da capacidade física, vem de uma vontade indomável.', author: 'Mahatma Gandhi', role: 'Líder Indiano' },
  { id: 'q42', text: 'Falhei mais de nove mil lançamentos na minha carreira. Falhei uma e outra vez na minha vida, e é por isso que tive sucesso.', author: 'Michael Jordan', role: '6× Campeão NBA' },
  { id: 'q43', text: 'Os momentos mais importantes acontecem quando decides não desistir nos dias em que ninguém está a ver.', author: 'Kobe Bryant', role: '5× Campeão NBA' },
  { id: 'q44', text: 'Começa onde estás, usa o que tens, faz o que podes.', author: 'Arthur Ashe', role: 'Campeão de Wimbledon' },
  { id: 'q45', text: 'A caminhada é o melhor remédio para o ser humano.', author: 'Hipócrates', role: 'Pai da Medicina' },
  { id: 'q46', text: 'A única constante na vida é a mudança.', author: 'Heráclito', role: 'Filósofo Grego' },
  { id: 'q47', text: 'Conhece-te a ti mesmo e vencerás todas as batalhas.', author: 'Sun Tzu', role: 'General & Estrategista' },
  { id: 'q48', text: 'O que está atrás de nós e o que está à nossa frente são pequenas coisas comparadas com o que está dentro de nós.', author: 'Ralph Waldo Emerson', role: 'Filósofo & Ensaísta' }
];

const DEFAULT_IF_THEN = [
  { id: 'it_1', text: 'Se às 18h15 estiver cansado ou sem vontade, visto a roupa na mesma e faço o modo Express (~32 min) em vez de faltar.', doneDates: [] },
  { id: 'it_2', text: 'Se acabar o almoço no trabalho, dou uma volta de 10–15 min a pé antes de voltar ao ecrã.', doneDates: [] },
  { id: 'it_3', text: 'Se derem 23h15, baixo a luz e ponho o telemóvel a carregar fora da cama.', doneDates: [] }
];

const SUGGESTED_IF_THEN = [
  'Se me apetecer doce à noite, faço o Bolo de Caneca Proteico (90 s) ou a Mousse de Skyr em vez de atacar bolachas.',
  'Se chegar tarde a casa sem paciência para cozinhar, faço o Wrap Kebab ou a Tosta Mista Proteica em 6 minutos.',
  'Se tiver uma chamada/reunião longa no trabalho, levanto-me e caminho pela sala para somar +800 passos sem esforço.',
  'Se me pesar de manhã e o número subir 0,8 kg, olho só para a linha verde da Tendência Real e sigo o plano normalmente.',
  'Se fizer jantar hoje, cozinho logo o dobro das gramas e deixo a marmita de amanhã pronta antes de me sentar no sofá.',
  'Se beber água ao acordar, encho logo a garrafa Stanley de 1,5 L para garantir a hidratação do dia.',
  'Se falhar 1 treino ou 1 refeição, aplico a regra de ouro: nunca falhar dois dias seguidos.'
];

function buildDailyStaples(afternoonMode = 'pao') {
  const afternoon = afternoonMode === 'iogurte'
    ? { id: 'stp_tarde', slot: 'Lanche da tarde', title: 'Fruta + Skyr / Iogurte Grego Ligeiro', sub: '1 fruta da época + 150 g Skyr ou Grego Ligeiro', kcal: 175, p: 13, c: 24, f: 2, swappable: true }
    : { id: 'stp_tarde', slot: 'Lanche da tarde', title: 'Pão de mistura com fiambre e queijo light', sub: '1 pão de mistura (70 g) + 4 fatias fiambre + 2 fatias queijo flamengo light', kcal: 345, p: 31, c: 37, f: 7, swappable: true };

  return {
    breakfast: { id: 'stp_batido', slot: 'Pequeno-almoço', title: 'Batido matinal', sub: '30 g Whey + 1 banana + 36 g aveia + 250 ml água natural', kcal: 335, p: 30, c: 46, f: 4 },
    midMorning: { id: 'stp_manha', slot: 'Meio da manhã', title: 'Iogurte +Proteínas + 1 pacote bolachas de aveia', sub: '120 g +Proteínas + 1 pacote (4 bolachas ~44 g)', kcal: 272, p: 15, c: 33, f: 9 },
    afternoon,
    night: { id: 'stp_creatina', slot: 'Noite', title: 'Creatina 5 g + Água ≥1,5 L (Stanley)', sub: '5 g num copo de água à noite', kcal: 0, p: 0, c: 0, f: 0 }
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
  lastScarDiscomfort: 0,
  previewPhase2: false,
  tiredMode: false,
  afternoonSnack: 'pao',
  todayAutoSteps: null,
  favoriteQuoteIds: [],
  coachNote: '',
  pantryIds: [],
  customIngredients: [],
  mealsByDate: {},
  mealHistory: [],
  favoriteMeals: [],
  waterMlByDate: {},
  weights: [{ date: '2026-12-01', day: Math.floor(Date.parse('2026-12-01') / 86400000), kg: 69.0, bfPct: null, waistCm: null }],
  exerciseHistory: {},
  extraSetsByDate: {},
  warmupSetsByDate: {},
  workoutSwapsByDate: {},
  workoutDrafts: {},
  weeklyWorkoutLog: [],
  workoutSessionsCompleted: 0,
  checkins: [],
  ifThenCards: DEFAULT_IF_THEN
};

const APP = {
  tab: 'hoje',
  selectedDate: null,
  kitchenSub: 'receitas',
  workoutSub: 'sessao',
  workoutPreviewIdx: null,
  recipeMode: 'sugerir',
  recipeCategory: 'todas',
  quickOnly: false,
  recipeSearch: '',
  recipePageLimit: 36,
  pantrySearch: '',
  selectedIngs: [],
  recipeOffset: 0,
  smartChefOffset: 0,
  quoteIndex: Math.floor(Math.random() * QUOTES.length),
  ifThenSuggestIdx: 0,
  aiCoachBriefing: null,
  aiCoachSig: null,
  lastCoachSnapshot: null,
  lastCoachSig: null,
  catalog: null,
  flavorData: null,
  recipesLib: null,
  program: null,
  portfir: null,
  state: null,
  restTimerId: null,
  restSecondsLeft: 0,
  demoIntervalId: null,
  scannerStop: null,
  audioCtx: null
};

function getActiveDateIso() {
  return APP.selectedDate || TODAY_ISO();
}

function shiftIsoDate(iso, deltaDays) {
  const [y, m, d] = String(iso || TODAY_ISO()).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatDateChipPt(iso) {
  const today = TODAY_ISO();
  if (iso === today) return 'Hoje';
  if (iso === shiftIsoDate(today, -1)) return 'Ontem';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d));
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3200);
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

function computeIngredientMacros(ing, grams, weightMode = 'cooked') {
  const g = Math.max(0, Number(grams) || 0);
  const yMap = ing.yield_by_method || {};
  const yieldFactor = yMap[ing.default_method] || Object.values(yMap)[0] || 1.0;
  // pt_products.json stores kcal/p/c/f per 100g raw/dry; convert cooked grams -> raw equivalent via PortFIR yield factor
  const rawEqG = weightMode === 'cooked' && yieldFactor > 0 ? (g / yieldFactor) : g;
  const factor = rawEqG / 100;
  return {
    kcal: Math.round((ing.kcal || 0) * factor),
    p: Math.round((ing.p || 0) * factor),
    c: Math.round((ing.c || 0) * factor),
    f: Math.round((ing.f || 0) * factor),
    rawEqG: Math.round(rawEqG),
    yieldFactor
  };
}

function getMealsForDate(dateStr = getActiveDateIso()) {
  return APP.state.mealsByDate[dateStr] || [];
}

function getTodayMeals() {
  return getMealsForDate(getActiveDateIso());
}

function sumMacrosForDate(dateStr = getActiveDateIso()) {
  return getMealsForDate(dateStr).reduce(
    (acc, m) => ({
      kcal: acc.kcal + (Number(m.kcal) || 0),
      p: acc.p + (Number(m.p ?? m.proteinG) || 0),
      c: acc.c + (Number(m.c ?? m.carbsG) || 0),
      f: acc.f + (Number(m.f ?? m.fatG) || 0)
    }),
    { kcal: 0, p: 0, c: 0, f: 0 }
  );
}

function sumTodayMacros() {
  return sumMacrosForDate(getActiveDateIso());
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
  if (cfg.webAppUrl && cfg.appToken && validateGasUrl(cfg.webAppUrl).ok && navigator.onLine) {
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
  if (!validateGasUrl(cfg.webAppUrl).ok) {
    dot.classList.add('pending');
    label.textContent = 'URL inválido';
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

/* ---------------- Rest Timer (Audio Chime + Vibration) ---------------- */
function unlockAudioCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!APP.audioCtx) APP.audioCtx = new AC();
    if (APP.audioCtx.state === 'suspended') APP.audioCtx.resume();
    return APP.audioCtx;
  } catch { return null; }
}

function playRestDoneChime() {
  try {
    const ctx = unlockAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 880, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.2);
    });
  } catch {}
}

function startRestTimer(seconds) {
  stopRestTimer();
  unlockAudioCtx();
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
      playRestDoneChime();
      toast('⏱️ Descanso terminado — pronto para a próxima série!');
      if (navigator.vibrate) navigator.vibrate([180, 90, 180, 90, 260]);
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
  if (typeof APP.scannerStop === 'function') {
    try { APP.scannerStop(); } catch {}
    APP.scannerStop = null;
  }
  document.getElementById('modal-backdrop').classList.add('hidden');
}

/* ---------------- IN-APP AI / SMART RECIPE GENERATOR (NEVER LEAVES APP!) ---------------- */
async function generateRecipeInsideApp(btnEl) {
  const catalog = getMergedCatalog();
  const byId = Object.fromEntries(catalog.ingredients.map((i) => [i.id, i]));
  const selectedIds = APP.recipeMode === 'escolher' && APP.selectedIngs.length ? APP.selectedIngs : [];
  const poolIds = selectedIds.length ? selectedIds : APP.state.pantryIds;
  const poolNames = poolIds.slice(0, 14).map((id) => byId[id]?.name?.split('(')[0]?.trim()).filter(Boolean);
  const mainTarget = getMainMealTarget();
  const cfg = await getSyncConfig();

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '✨ A criar receita na app...';
  }

  try {
    // Path 1: Apps Script Web App (/exec) with Gemini API Key on server
    if (cfg.webAppUrl && cfg.appToken && validateGasUrl(cfg.webAppUrl).ok && navigator.onLine) {
      const resp = await postGas('generateAiRecipe', { pantryIds: poolIds, targets: mainTarget }, 22000);
      if (resp && resp.ok && resp.aiDraft) {
        const validated = validateAiRecipe(resp.aiDraft, APP.state.pantryIds, catalog, APP.flavorData, mainTarget);
        if (validated.ok) {
          toast(`✨ Receita gerada via Gemini (${resp.model || 'Apps Script'})!`);
          openRecipeModal(validated.recipe);
          return;
        }
      }
    }

    // Path 2: Direct Gemini API inside app using user's optional free local key
    if (cfg.localGeminiKey && navigator.onLine) {
      const direct = await generateRecipeWithGeminiDirect(cfg.localGeminiKey, poolNames, mainTarget);
      if (direct && direct.ok && direct.data) {
        const d = direct.data;
        const built = {
          id: `AI_DIR_${Date.now()}`,
          source: 'gemini_direct',
          image: 'assets/recipes/wok.jpg',
          style_tag: `Gemini IA (${direct.model})`,
          title: d.title,
          tagline: d.tagline,
          prep_min: Number(d.prep_min) || 15,
          portions_summary: d.portions_summary,
          batch_2x_safe: true,
          macros: { kcal: Number(d.kcal) || 520, p: Number(d.p) || 42, c: Number(d.c) || 52, f: Number(d.f) || 14 },
          ingredients_list_pt: d.ingredients_list_pt || [],
          flavor: d.sauce_name ? {
            id: 'AI_SAUCE',
            name: d.sauce_name,
            kcal_per_serving: 25, p: 1, c: 3, f: 1,
            ingredients_pt: d.sauce_ingredients_pt || '',
            prep_steps_pt: d.sauce_steps_pt || []
          } : null,
          compatibleFlavors: [
            ...(d.sauce_name ? [{
              id: 'AI_SAUCE', name: d.sauce_name, kcal_per_serving: 25, p: 1, c: 3, f: 1,
              ingredients_pt: d.sauce_ingredients_pt || '', prep_steps_pt: d.sauce_steps_pt || []
            }] : []),
            ...APP.flavorData.flavor_systems.slice(0, 4).map((f) => ({
              id: f.id, name: f.name, profile: f.profile, kcal_per_serving: f.kcal_per_serving,
              p: f.p || 0, c: f.c || 0, f: f.f || 0, ingredients_pt: f.ingredients_pt, prep_steps_pt: f.prep_steps_pt || []
            }))
          ],
          steps_pt: d.steps_pt || [],
          reheat_tip: d.reheat_tip || 'Marmita de amanhã: aquece a 65% de potência com 1 c. sopa de água.'
        };
        toast('✨ Receita criada pela Gemini dentro da app!');
        openRecipeModal(built);
        return;
      }
    }

    // Path 3: Instant In-App Smart Chef Combinator (100% offline-capable, zero errors, always generates a fresh custom recipe!)
    const gen = generateAppetizingRecipes(APP.state.pantryIds, catalog, APP.flavorData, {
      selectedIds,
      history: APP.state.mealHistory,
      targets: mainTarget,
      batch2x: true,
      quickOnly: APP.quickOnly,
      limit: 16
    });
    if (gen.recipes.length) {
      const pick = gen.recipes[APP.smartChefOffset % gen.recipes.length];
      APP.smartChefOffset++;
      const hint = !cfg.localGeminiKey && !validateGasUrl(cfg.webAppUrl).ok
        ? 'Criada pelo Chef Inteligente offline (para IA Gemini, liga o URL /exec ou chave API em Rotina).'
        : 'Receita personalizada pronta!';
      toast(hint);
      openRecipeModal(pick);
    } else {
      toast('Seleciona pelo menos 1 proteína e 1 hidrato na Despensa para gerar combinações.');
    }
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = '✨ Gerar Receita Personalizada (IA)';
    }
  }
}

/* ---------------- VIEW 1: HOJE ---------------- */
function renderHoje() {
  const activeDate = getActiveDateIso();
  const todayIso = TODAY_ISO();
  const isToday = activeDate === todayIso;
  const m = sumMacrosForDate(activeDate);
  const st = APP.state;
  const pct = (val, target) => Math.min(100, Math.round((val / Math.max(1, target)) * 100));
  const dayMeals = getMealsForDate(activeDate);
  const loggedIds = new Set(dayMeals.map((x) => x.refId));
  const staples = buildDailyStaples(st.afternoonSnack);

  const baseCoach = computeEliteCoach(st, m, activeDate, APP.program, { todayIso });
  const todayWeightObj = (st.weights || []).find((w) => w.date === activeDate);
  const coachSig = `${activeDate}|${m.kcal}|${m.p}|${todayWeightObj?.kg ?? 'none'}|${baseCoach.snapshot.week_workouts_done}`;
  APP.lastCoachSnapshot = baseCoach.snapshot;
  APP.lastCoachSig = coachSig;

  const aiLive = isToday && APP.aiCoachBriefing && APP.aiCoachSig === coachSig ? APP.aiCoachBriefing : null;
  const validTones = ['positive', 'focus', 'caution', 'recovery', 'review'];
  const coach = aiLive ? {
    ...baseCoach,
    tone: validTones.includes(aiLive.tone) ? aiLive.tone : baseCoach.tone,
    badge: aiLive.badge ? `${aiLive.badge} · IA` : `${baseCoach.badge} · IA`,
    observation: aiLive.observation || baseCoach.observation,
    priorityTitle: aiLive.priorityTitle || baseCoach.priorityTitle,
    whyItMatters: aiLive.whyItMatters || baseCoach.whyItMatters,
    nextStepText: aiLive.nextStepText || baseCoach.nextStepText
  } : baseCoach;
  const canLiveAi = isToday && Boolean(APP._syncCfg?.localGeminiKey || validateGasUrl(APP._syncCfg?.webAppUrl).ok);

  const curatedMains = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, { category: 'jantar_almoco', limit: 25 });
  const featured = curatedMains.length ? curatedMains[APP.recipeOffset % curatedMains.length] : null;
  APP._featuredHoje = featured;

  const lunchIdx = dayMeals.findIndex((x) => x.slot === 'Almoço');
  const dinnerIdx = dayMeals.findIndex((x) => x.slot === 'Jantar' || x.slot === 'Refeição principal');
  const lunchLogged = lunchIdx >= 0 ? dayMeals[lunchIdx] : null;
  const dinnerLogged = dinnerIdx >= 0 ? dayMeals[dinnerIdx] : null;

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
        <button class="btn ${done ? 'btn-outline' : 'btn-primary'} btn-sm" data-staple="${s.id}" type="button" title="${done ? 'Desmarcar' : 'Registar'}">${done ? '✓ Feito' : '✓ Comi'}</button>
      </div>
    `;
  };

  return `
    <div class="date-nav-bar">
      <button class="btn btn-outline btn-xs" id="btn-prev-day" type="button" title="Dia anterior">◀ Anterior</button>
      <div class="date-nav-center">
        <span>${esc(formatDateChipPt(activeDate))}</span>
        <input id="in-active-date" class="date-nav-input" type="date" max="${todayIso}" value="${activeDate}" aria-label="Escolher data" />
      </div>
      <div style="display:flex;gap:5px">
        ${!isToday ? `<button class="btn btn-primary btn-xs" id="btn-back-today" type="button">Hoje</button>` : ''}
        <button class="btn btn-outline btn-xs" id="btn-next-day" type="button" ${isToday ? 'disabled style="opacity:.4"' : ''}>Seguinte ▶</button>
      </div>
    </div>

    <section class="card card-hero">
      <div class="macro-hero">
        <div>
          <span class="muted">${isToday ? 'Hoje consumido' : `Consumido (${formatDateChipPt(activeDate)})`}</span>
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

    ${(() => {
      const waterMl = Number((st.waterMlByDate || {})[activeDate]) || 0;
      const waterTarget = 2000;
      const waterPct = Math.min(100, Math.round((waterMl / waterTarget) * 100));
      return `
        <section class="card water-card">
          <div class="water-head">
            <div style="display:flex;align-items:center;gap:6px">
              <strong style="font-size:13.5px">💧 Água</strong>
              <span class="tabular" style="font-size:13px;font-weight:700;color:${waterMl >= 1500 ? 'var(--primary-ink)' : 'var(--ink)'}">${(waterMl / 1000).toFixed(2).replace('.', ',')} / 2,0 L</span>
              ${waterMl >= 1500 ? `<span class="tag" style="font-size:10.5px;padding:1px 6px">Stanley ✓</span>` : ''}
            </div>
            <div style="display:flex;gap:5px">
              <button class="btn btn-outline btn-xs" data-water-delta="-250" type="button" ${waterMl <= 0 ? 'disabled style="opacity:.4"' : ''}>−250</button>
              <button class="btn btn-secondary btn-xs" data-water-delta="250" type="button">+250 ml</button>
              <button class="btn btn-primary btn-xs" data-water-delta="500" type="button">+500 ml</button>
            </div>
          </div>
          <div class="water-track"><div class="water-fill" style="width:${waterPct}%"></div></div>
        </section>
      `;
    })()}

    <section class="card coach-card ${esc(coach.tone)}">
      <div class="section-head" style="margin-bottom:0">
        <h3>Coach do Dia</h3>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">
          <span class="tag tag-sky">${esc(coach.badge)}</span>
          ${canLiveAi ? `<button id="btn-coach-ai" class="btn btn-outline btn-xs" type="button" title="Pedir leitura ao vivo à IA">✨ IA</button>` : ''}
        </div>
      </div>
      <p class="coach-obs">${esc(coach.observation)}</p>
      <p class="coach-priority">${esc(coach.priorityTitle)}</p>
      <div class="coach-why">${esc(coach.whyItMatters)}</div>
      <p class="coach-next">${esc(coach.nextStepText)}</p>
      ${coach.cta ? `
        <div class="btn-row" style="margin-top:2px">
          <button id="${coach.cta.id}" class="btn ${coach.cta.style} btn-xs" type="button">${esc(coach.cta.label)}</button>
        </div>
      ` : ''}
    </section>

    <section class="card">
      <div class="section-head">
        <h2>Plano do Dia (Atalhos)</h2>
        <button class="btn btn-primary btn-xs" data-manual-meal="Almoço" type="button">+ Prato Manual</button>
      </div>
      <div class="check-list">
        ${renderStapleRow(staples.breakfast)}
        ${renderStapleRow(staples.midMorning)}

        <div class="check-row ${lunchLogged ? 'done' : ''}" style="flex-direction:column;align-items:stretch;gap:8px">
          <div style="min-width:0">
            <span class="slot-pill">Almoço</span>
            <div class="row-title">${lunchLogged ? esc(lunchLogged.title) : (featured ? esc(featured.title) : 'Escolher almoço')}</div>
            <div class="row-sub">${lunchLogged ? `${lunchLogged.kcal} kcal · ${lunchLogged.p ?? lunchLogged.proteinG ?? 0}g P` : (featured ? `Sugestão · ${featured.macros.kcal} kcal · ${featured.macros.p}g P` : 'Escolhe receita ou introduz manualmente')}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${lunchLogged
              ? `<button class="btn btn-outline btn-xs" data-del-meal="${lunchIdx}" type="button" title="Desmarcar almoço">✕ Desmarcar</button>`
              : (featured ? `<button class="btn btn-primary btn-xs" id="btn-log-lunch-feat" type="button">✓ Comi</button>` : '')}
            <button class="btn btn-secondary btn-xs" data-manual-meal="Almoço" type="button">✎ Manual</button>
            <button class="btn btn-outline btn-xs" data-goto-kitchen="jantar_almoco" type="button">Receitas</button>
          </div>
        </div>

        ${renderStapleRow(staples.afternoon)}

        <div class="check-row ${dinnerLogged ? 'done' : ''}" style="flex-direction:column;align-items:stretch;gap:8px">
          <div style="min-width:0">
            <span class="slot-pill">Jantar</span>
            <div class="row-title">${dinnerLogged ? esc(dinnerLogged.title) : (featured ? esc(featured.title) : 'Escolher jantar')}</div>
            <div class="row-sub">${dinnerLogged ? `${dinnerLogged.kcal} kcal · ${dinnerLogged.p ?? dinnerLogged.proteinG ?? 0}g P` : (featured ? `Sugestão · ${featured.macros.kcal} kcal · ${featured.macros.p}g P` : 'Escolhe receita ou introduz manualmente')}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${dinnerLogged
              ? `<button class="btn btn-outline btn-xs" data-del-meal="${dinnerIdx}" type="button" title="Desmarcar jantar">✕ Desmarcar</button>`
              : (featured ? `<button class="btn btn-primary btn-xs" id="btn-log-dinner-feat" type="button">✓ Comi</button>` : '')}
            <button class="btn btn-secondary btn-xs" data-manual-meal="Jantar" type="button">✎ Manual</button>
            <button class="btn btn-outline btn-xs" data-goto-kitchen="jantar_almoco" type="button">Receitas</button>
          </div>
        </div>

        ${renderStapleRow(staples.night)}
      </div>
    </section>

    <section class="card">
      <div class="section-head" style="margin-bottom:8px">
        <h3>Registos de ${esc(formatDateChipPt(activeDate))} (${dayMeals.length})</h3>
        <button class="btn btn-secondary btn-xs" data-manual-meal="Outro" type="button">+ Adicionar comida</button>
      </div>
      ${dayMeals.length ? `
        <div class="check-list">
          ${dayMeals.map((item, idx) => `
            <div class="logged-item-row">
              <div style="min-width:0;flex:1">
                <span class="slot-pill">${esc(item.slot || 'Refeição')}</span>
                <div style="font-weight:700;font-size:13.5px;margin-top:2px">${esc(item.title)}</div>
                <div class="muted tabular" style="font-size:12px">${item.kcal || 0} kcal · ${item.p ?? item.proteinG ?? 0}g P · ${item.c ?? item.carbsG ?? 0}g HC · ${item.f ?? item.fatG ?? 0}g G</div>
              </div>
              <button class="btn btn-outline btn-xs" data-del-meal="${idx}" type="button" title="Remover registo">✕</button>
            </div>
          `).join('')}
        </div>
      ` : `<p class="muted" style="font-size:13px">Ainda sem refeições registadas neste dia. Usa os botões acima ou <strong>+ Adicionar comida</strong>.</p>`}
    </section>

    ${featured && isToday ? `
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
      ${r.image ? `
        <div class="recipe-hero">
          <img src="./${r.image}" alt="${esc(r.title)}" loading="lazy" />
          <div class="recipe-badges">
            <span class="pill-glass accent">${esc(r.style_tag || 'Receita Fit')}</span>
            <span class="pill-glass">⏱ ${r.prep_min} min</span>
          </div>
        </div>
      ` : ''}
      <div class="recipe-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <h3 style="font-size:16px">${esc(r.title)}</h3>
          ${!r.image ? `<span class="tag">${r.prep_min} min</span>` : ''}
        </div>
        <p class="muted">${esc(r.tagline)}</p>
        <div class="portion-line tabular">${portionHtml}</div>
        <div class="recipe-meta">
          <span class="tag">${r.macros.kcal} kcal</span>
          <span class="tag tag-accent">${r.macros.p} g P</span>
          <span>${r.macros.c}g HC · ${r.macros.f}g G</span>
          ${matchPill}
        </div>
        <div class="btn-row" style="margin-top:4px">
          <button class="btn btn-primary btn-sm" data-view-recipe="${idx}" type="button">📖 Passos &amp; Molhos</button>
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
    const q = APP.recipeSearch.trim().toLowerCase();

    if (APP.recipeCategory === 'dinamicas') {
      const gen = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
        selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
        history: st.mealHistory,
        targets: mainTarget,
        batch2x: true,
        quickOnly: APP.quickOnly,
        limit: 18
      });
      list = q.length >= 2
        ? gen.recipes.filter((r) => `${r.title} ${r.tagline} ${r.protein?.name || ''} ${r.carb?.name || ''}`.toLowerCase().includes(q))
        : gen.recipes;
      unlockSuggestions = gen.unlockSuggestions;
    } else {
      const curated = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, {
        selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
        category: APP.recipeCategory,
        quickOnly: APP.quickOnly,
        query: APP.recipeSearch,
        limit: 160
      });
      if (APP.recipeMode === 'escolher' && APP.selectedIngs.length > 0) {
        const dyn = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
          selectedIds: APP.selectedIngs,
          history: st.mealHistory,
          targets: mainTarget,
          batch2x: true,
          quickOnly: APP.quickOnly,
          limit: 6
        });
        const dynFiltered = q.length >= 2
          ? dyn.recipes.filter((r) => `${r.title} ${r.protein?.name || ''} ${r.carb?.name || ''}`.toLowerCase().includes(q))
          : dyn.recipes;
        list = [...curated, ...dynFiltered];
      } else {
        list = curated;
      }
      const dynUnlock = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, { limit: 1 });
      unlockSuggestions = dynUnlock.unlockSuggestions;
    }

    APP._lastRecipes = list;
    const visibleList = q.length >= 2 ? list : list.slice(0, APP.recipePageLimit);

    body = `
      <div class="card">
        <div class="subtabs" style="margin-bottom:10px">
          <button class="subtab-btn ${APP.recipeMode === 'sugerir' ? 'active' : ''}" data-rmode="sugerir" type="button">Explorar (${APP.recipesLib.recipes.length})</button>
          <button class="subtab-btn ${APP.recipeMode === 'escolher' ? 'active' : ''}" data-rmode="escolher" type="button">Escolher ingredientes</button>
        </div>

        <input id="recipe-search" class="input" type="search" placeholder="🔎 Escreve um ingrediente ou prato (ex: frango, bacalhau, arroz, bolo...)" value="${esc(APP.recipeSearch)}" style="margin-bottom:10px" />

        ${APP.recipeMode === 'escolher' ? `
          <div class="chip-wrap" style="margin-bottom:6px">
            ${pantryPickable.map((ing) => `
              <button class="chip ${APP.selectedIngs.includes(ing.id) ? 'selected' : ''}" data-pick-ing="${ing.id}" type="button">${esc(ing.name.split('(')[0].trim())}</button>
            `).join('')}
          </div>
          ${APP.selectedIngs.length ? `<div class="btn-row" style="margin-top:4px;margin-bottom:6px"><button class="btn btn-outline btn-xs" id="btn-clear-picks" type="button">Limpar seleção (${APP.selectedIngs.length})</button></div>` : ''}
        ` : ''}

        <div class="chip-wrap" style="margin-top:6px">
          <button class="chip ${APP.recipeCategory === 'todas' ? 'selected' : ''}" data-rcat="todas" type="button">Todas (${APP.recipesLib.recipes.length})</button>
          <button class="chip ${APP.recipeCategory === 'jantar_almoco' ? 'selected' : ''}" data-rcat="jantar_almoco" type="button">Almoço &amp; Jantar</button>
          <button class="chip ${APP.recipeCategory === 'lanche_pre_treino' ? 'selected' : ''}" data-rcat="lanche_pre_treino" type="button">Lanches</button>
          <button class="chip ${APP.recipeCategory === 'pequeno_almoco' ? 'selected' : ''}" data-rcat="pequeno_almoco" type="button">Peq-almoço</button>
          <button class="chip ${APP.recipeCategory === 'sobremesa_fit' ? 'selected' : ''}" data-rcat="sobremesa_fit" type="button">Sobremesas Fit</button>
          <button class="chip ${APP.recipeCategory === 'dinamicas' ? 'selected' : ''}" data-rcat="dinamicas" type="button">À tua medida</button>
          <button class="chip ${APP.quickOnly ? 'accent-on' : ''}" id="btn-toggle-quick" type="button">⚡ Só rápidas (≤15 min)</button>
        </div>

        <div class="btn-row" style="margin-top:11px;padding-top:11px;border-top:1px solid var(--border)">
          <button class="btn btn-sky btn-sm btn-full" id="btn-ai-recipe" type="button">✨ Gerar Receita Personalizada (IA)</button>
        </div>
      </div>

      <div class="muted" style="padding:0 4px"><strong>${list.length}</strong> receitas encontradas${visibleList.length < list.length ? ` (a mostrar ${visibleList.length})` : ''}</div>

      <div class="recipe-grid">
        ${visibleList.length ? visibleList.map((r, idx) => renderRecipeCardHtml(r, idx)).join('') : `
          <div class="card"><p class="muted">Sem receitas com esses filtros. Experimenta limpar a pesquisa ou desativar "Só rápidas".</p></div>
        `}
      </div>

      ${visibleList.length < list.length ? `
        <button class="btn btn-outline btn-full" id="btn-show-more-recipes" type="button">Ver mais receitas (${list.length - visibleList.length} restantes)</button>
      ` : ''}

      ${unlockSuggestions.length ? `
        <div class="card card-subtle">
          <h3 style="font-size:14.5px;margin-bottom:5px">Desbloqueia ainda mais pratos</h3>
          <div class="chip-wrap" style="margin-top:6px">
            ${unlockSuggestions.map((u) => `
              <button class="chip" data-quick-pantry="${u.id}" type="button">+ ${esc(u.name.split('(')[0].trim())} (${esc(u.store)})</button>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;
  } else if (APP.kitchenSub === 'despensa') {
    const normTxt = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const q = normTxt(APP.pantrySearch.trim());
    const groups = ['Proteínas', 'Hidratos & Pão', 'Laticínios & Queijos', 'Fruta, Snacks & Despensa'];
    const pantryPool = catalog.ingredients.filter((i) => i.role !== 'prepared');
    const filtered = pantryPool.filter((i) => !q || normTxt(i.name).includes(q) || normTxt(i.store).includes(q));

    body = `
      <div class="card">
        <div class="section-head">
          <h2>Despensa Portuguesa (${pantryPool.length} itens)</h2>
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
          <button id="btn-ean-scan" class="btn btn-secondary" type="button" title="Ler código de barras pela câmara">📷</button>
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
      <button class="subtab-btn ${APP.kitchenSub === 'receitas' ? 'active' : ''}" data-ksub="receitas" type="button">Receitas (${APP.recipesLib.recipes.length})</button>
      <button class="subtab-btn ${APP.kitchenSub === 'despensa' ? 'active' : ''}" data-ksub="despensa" type="button">Despensa (${catalog.ingredients.length})</button>
      <button class="subtab-btn ${APP.kitchenSub === 'compras' ? 'active' : ''}" data-ksub="compras" type="button">Compras</button>
    </div>
    ${body}
  `;
}

/* ---------------- VIEW 3: TREINO ---------------- */
function buildTonnageChartSvg(timeline) {
  if (!timeline || !timeline.length) return '';
  const W = 540, H = 150, padL = 44, padR = 14, padT = 16, padB = 26;
  const maxT = Math.max(500, ...timeline.map((s) => s.tonnage));
  const bw = Math.min(36, Math.max(12, Math.floor((W - padL - padR) / Math.max(1, timeline.length)) - 8));
  const step = (W - padL - padR) / Math.max(1, timeline.length);

  const bars = timeline.map((s, i) => {
    const h = Math.max(6, Math.round((s.tonnage / maxT) * (H - padT - padB)));
    const x = padL + i * step + (step - bw) / 2;
    const y = H - padB - h;
    return `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw}" height="${h}" rx="5" fill="var(--primary)" opacity="0.88" />
      <text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="var(--ink-muted)">${esc(s.date.slice(5))}</text>
    `;
  }).join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Volume total levantado por treino">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="var(--border)" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border)" />
      <text x="4" y="${padT + 4}" font-size="10" fill="var(--ink-muted)">${maxT} kg</text>
      <text x="4" y="${H - padB}" font-size="10" fill="var(--ink-muted)">0 kg</text>
      ${bars}
    </svg>
  `;
}

function buildSparklineSvg(sessions) {
  if (!sessions || sessions.length < 2) return '';
  const W = 240, H = 48, pad = 6;
  const vals = sessions.map((s) => s.bestE1rm);
  const minV = Math.min(...vals) * 0.96;
  const maxV = Math.max(...vals) * 1.04;
  const span = Math.max(1, maxV - minV);
  const pts = sessions.map((s, i) => {
    const x = pad + (i / (sessions.length - 1)) * (W - pad * 2);
    const y = pad + ((maxV - s.bestE1rm) / span) * (H - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:48px;display:block;margin:6px 0">
      <polyline fill="none" stroke="var(--primary)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}" />
      ${pts.map((pt) => {
        const [cx, cy] = pt.split(',');
        return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="var(--accent)" />`;
      }).join('')}
    </svg>
  `;
}

function renderTreino() {
  const st = APP.state;
  const effectiveDate = st.previewPhase2 ? '2026-12-02' : TODAY_ISO();
  const normHist = normalizeExerciseHistory(st.exerciseHistory);
  const realQueueIdx = (((Number(st.queueIndex) || 0) % 4) + 4) % 4;
  const displayQueueIdx = APP.workoutPreviewIdx !== null ? APP.workoutPreviewIdx : realQueueIdx;
  const isPeeking = displayQueueIdx !== realQueueIdx;

  const todayKey = TODAY_ISO();
  const swapsToday = (st.workoutSwapsByDate || {})[todayKey] || {};
  const session = getNextWorkoutSession(displayQueueIdx, APP.program, {
    dateStr: effectiveDate,
    scarOverride: st.scarOverride || null,
    tiredMode: st.tiredMode,
    block: st.trainingBlock,
    exerciseHistory: normHist,
    swapsToday
  });
  APP._currentSession = session;

  const subBar = `
    <div class="subtabs">
      <button class="subtab-btn ${APP.workoutSub === 'sessao' ? 'active' : ''}" data-wsub="sessao" type="button">Treino de Hoje</button>
      <button class="subtab-btn ${APP.workoutSub === 'evolucao' ? 'active' : ''}" data-wsub="evolucao" type="button">Evolução &amp; Recordes</button>
    </div>
  `;

  if (APP.workoutSub === 'evolucao') {
    const overview = computeWorkoutOverview(st.exerciseHistory, APP.program);
    const evo = overview.exercises;

    return `
      ${subBar}
      <section class="card">
        <div class="section-head">
          <h2>Evolução Geral dos Treinos</h2>
          <span class="tag">${overview.avgStrengthGainPct >= 0 ? '+' : ''}${overview.avgStrengthGainPct}% força média</span>
        </div>
        <div class="kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
          <div class="kpi-box">
            <div class="kpi-val tabular">${Math.max(st.workoutSessionsCompleted || 0, overview.totalLoggedDays)}</div>
            <div class="kpi-lbl">Dias treinados</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val tabular">${overview.maxLoadKg ? `${overview.maxLoadKg} kg` : '—'}</div>
            <div class="kpi-lbl">Carga máxima (1 série)</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val tabular">${overview.totalTonnageKg.toLocaleString('pt-PT')} kg</div>
            <div class="kpi-lbl">Carga acumulada (kg × reps)</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-val tabular">${overview.improvingCount} / ${evo.length}</div>
            <div class="kpi-lbl">Exercícios a subir ↑</div>
          </div>
        </div>

        ${overview.sessionsTimeline.length ? `
          <div style="margin-top:12px">
            <div class="muted" style="font-size:12px;font-weight:700;margin-bottom:6px">Carga acumulada por sessão (soma de kg × reps):</div>
            <div class="chart-box">${buildTonnageChartSvg(overview.sessionsTimeline)}</div>
          </div>
        ` : ''}
      </section>

      ${evo.length ? evo.map((ev) => {
        const badge = ev.trend === 'improving'
          ? `<span class="tag">↑ +${ev.deltaPct}% A evoluir</span>`
          : ev.trend === 'fatigue'
            ? `<span class="tag tag-accent">↓ ${ev.deltaPct}% Fadiga</span>`
            : ev.trend === 'stable'
              ? `<span class="tag tag-sky">→ Estável</span>`
              : `<span class="tag tag-sky">Base inicial</span>`;
        return `
          <section class="card">
            <div class="section-head" style="margin-bottom:6px">
              <div>
                <h3 style="font-size:15.5px">${ev.isPrToday ? '🏆 ' : ''}${esc(ev.name_pt)}</h3>
                <span class="muted">${esc(ev.muscle)} · ${ev.sessionsCount} ${ev.sessionsCount === 1 ? 'sessão' : 'sessões'}</span>
              </div>
              ${badge}
            </div>
            <div class="recipe-meta" style="margin-bottom:6px">
              <span class="tag tabular">Melhor: ${ev.bodyweight && ev.latest.topKg === 0 ? `PC × ${ev.latest.topReps}` : (ev.bodyweight && ev.latest.topKg > 0 ? `PC +${ev.latest.topKg} kg × ${ev.latest.topReps}` : `${ev.latest.topKg} kg × ${ev.latest.topReps}`)}</span>
              ${ev.prE1rm > 0 ? `<span title="Carga máxima estimada para 1 repetição (fórmula de Epley)">1RM est.: <strong class="tabular">${ev.prE1rm} kg</strong></span>` : ''}
              ${ev.latest.tonnage > 0 ? `<span>· Acumulado: <strong class="tabular">${ev.latest.tonnage} kg</strong></span>` : ''}
              ${ev.sessionsCount >= 2 && ev.prE1rm > 0 ? `<span>· Global: <strong class="tabular">${ev.totalGainPct >= 0 ? '+' : ''}${ev.totalGainPct}%</strong></span>` : ''}
            </div>
            ${buildSparklineSvg(ev.sessions)}
            <div class="card-subtle" style="font-size:13px">
              <strong>Próximo passo:</strong> ${esc(ev.advice_pt)}
            </div>
            ${ev.sessions.length > 1 ? `
              <div class="chip-wrap" style="margin-top:8px">
                ${ev.sessions.map((s) => `<span class="chip tabular" style="min-height:26px;font-size:11.5px;padding:3px 8px">${esc(s.date.slice(5))}: ${ev.bodyweight && s.topKg === 0 ? `PC×${s.topReps}` : `${s.topKg}×${s.topReps}`}</span>`).join('')}
              </div>
            ` : ''}
          </section>
        `;
      }).join('') : `
        <section class="card">
          <h3 style="margin-bottom:6px">Ainda sem séries registadas</h3>
          <p class="muted">Regista as tuas séries em <strong>Treino de Hoje</strong> para acompanhar aqui recordes e evolução.</p>
        </section>
      `}
    `;
  }

  const todayStr = TODAY_ISO();
  const curWeek = getIsoWeekKey();
  const weekDoneSet = new Set(
    (st.weeklyWorkoutLog || [])
      .filter((w) => w.weekKey === curWeek)
      .map((w) => w.sessionKey)
  );
  // Auto-backfill from exerciseHistory for workouts logged in this ISO week (e.g. before v4.1 or synced from Sheet)
  for (const sets of Object.values(normHist)) {
    for (const s of sets || []) {
      if (!s.date) continue;
      const dObj = new Date(`${s.date}T12:00:00`);
      if (!Number.isNaN(dObj.getTime()) && getIsoWeekKey(dObj) === curWeek && s.sessionKey) {
        weekDoneSet.add(s.sessionKey);
      }
    }
  }
  const orderKeys = APP.program.queue_order;
  for (const key of orderKeys) {
    if (weekDoneSet.has(key)) continue;
    const sessDef = APP.program.sessions?.[key];
    const exList = sessDef?.phase2_safe_exercises || sessDef?.exercises || [];
    let matchedExThisWeek = 0;
    for (const exId of exList) {
      const hasThisWeek = (normHist[exId] || []).some((s) => {
        if (!s.date) return false;
        const dObj = new Date(`${s.date}T12:00:00`);
        return !Number.isNaN(dObj.getTime()) && getIsoWeekKey(dObj) === curWeek;
      });
      if (hasThisWeek) matchedExThisWeek++;
    }
    if (matchedExThisWeek >= 2) weekDoneSet.add(key);
  }
  const weekDoneCount = weekDoneSet.size;
  const weekComplete = weekDoneCount >= 4;

  const fmtBestSet = (ex) => {
    const bs = ex.bestWorkingSet;
    if (!bs) return '';
    if (ex.bodyweight && bs.kg === 0) return `Melhor: PC × ${bs.reps}`;
    if (ex.bodyweight && bs.kg > 0) return `Melhor: PC +${bs.kg} kg × ${bs.reps}`;
    return `Melhor: ${bs.kg} kg × ${bs.reps}`;
  };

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
      <div class="section-head" style="margin-bottom:4px">
        <h3>Progresso da Semana</h3>
        <span class="tag ${weekComplete ? '' : 'tag-sky'} tabular">${weekComplete ? '🏆 Semana concluída (4/4)!' : `${weekDoneCount} / 4 treinos`}</span>
      </div>
      <div class="week-pills">
        ${orderKeys.map((key, idx) => {
          const isDone = weekDoneSet.has(key);
          const isRealNext = idx === realQueueIdx;
          const isViewing = idx === displayQueueIdx;
          const cls = [
            'week-pill',
            isDone ? 'done' : '',
            isRealNext && !isPeeking ? 'current' : '',
            isPeeking && isViewing ? 'viewing' : (isRealNext && isPeeking ? 'current' : '')
          ].filter(Boolean).join(' ');
          const ico = isDone ? '✓' : (isRealNext ? '▶' : '○');
          return `
            <button class="${cls}" data-peek-day="${idx}" type="button" title="Pré-ver ${QUEUE_SHORT_LABELS[idx]} sem alterar a fila">
              <span class="wp-ico">${ico}</span>
              <span>${QUEUE_SHORT_LABELS[idx]}</span>
            </button>
          `;
        }).join('')}
      </div>
      ${isPeeking ? `
        <div class="peek-bar">
          <span>👁️ A pré-ver <strong>${QUEUE_SHORT_LABELS[displayQueueIdx]}</strong> · Próximo real: <strong>${QUEUE_SHORT_LABELS[realQueueIdx]}</strong></span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-outline btn-xs" id="btn-set-real-day" data-set-idx="${displayQueueIdx}" type="button">📌 Definir como real</button>
            <button class="btn btn-primary btn-xs" id="btn-return-real-day" type="button">↩ Voltar ao real</button>
          </div>
        </div>
      ` : ''}
    </section>

    <section class="card">
      <div class="section-head" style="margin-bottom:6px">
        <div>
          <span class="muted">${isPeeking ? 'Pré-visualização' : 'Próximo da fila'} · ${session.exercises.length} exercícios · ${session.totalSets} séries válidas</span>
          <h2 style="margin-top:2px">${esc(session.title)}</h2>
        </div>
        ${!session.isRestDay ? `<span class="tag tabular">~${session.durationMin} min</span>` : ''}
      </div>
      ${!session.isRestDay ? `
        <div class="btn-row" style="margin-top:8px">
          <button class="btn ${st.tiredMode ? 'btn-accent' : 'btn-secondary'} btn-sm" id="btn-toggle-tired" type="button">
            ${st.tiredMode ? '⚡ Modo Express ATIVO' : '😴 Estou cansado (Express)'}
          </button>
          <button class="btn btn-outline btn-sm" id="btn-rotate-queue-preview" type="button">👁️ Pré-ver outro dia</button>
        </div>
        <div class="btn-row" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);align-items:center">
          <span class="muted" style="font-weight:600">⏱️ Descanso rápido:</span>
          <button class="btn btn-outline btn-xs" data-quick-timer="60" type="button">60s</button>
          <button class="btn btn-outline btn-xs" data-quick-timer="90" type="button">90s</button>
          <button class="btn btn-outline btn-xs" data-quick-timer="120" type="button">2 min</button>
        </div>
      ` : `<p class="muted" style="margin-top:6px">Dia de descanso da remoção dos pontos. Caminhada leve permitida.</p>`}
    </section>

    ${!session.isRestDay ? `
      <div class="recipe-grid">
        ${session.exercises.map((ex, idx) => {
          const allHist = normHist[ex.id] || [];
          const todayWarmups = allHist.filter((s) => s.date === todayStr && s.isWarmup);
          const todayWorking = allHist.filter((s) => s.date === todayStr && !s.isWarmup);
          const prevWorking = allHist.filter((s) => s.date !== todayStr && !s.isWarmup);
          const extraCount = (st.extraSetsByDate || {})[`${todayStr}:${ex.id}`] || 0;
          const warmupCount = Math.max((st.warmupSetsByDate || {})[`${todayStr}:${ex.id}`] || 0, todayWarmups.length);
          const totalRows = Math.max(ex.sets + extraCount, todayWorking.length);
          const isDoneToday = todayWorking.length >= ex.sets;
          const baseWorkKg = ex.progression.workingBaseKg || ex.progression.nextKg || (prevWorking.length ? prevWorking[prevWorking.length - 1].kg : '');
          const bestLabel = fmtBestSet(ex);
          const warmupFracs = [0.5, 0.75, 0.9, 0.9];
          const warmupRepsSug = [10, 5, 2, 2];

          return `
            <article class="exercise-card" data-ex-card="${ex.id}">
              <div class="ex-header">
                <button class="ex-thumb-wrap" data-demo-ex="${idx}" type="button" title="Ver demonstração animada">
                  <img class="ex-thumb" src="./${ex.images[0]}" alt="${esc(ex.name_pt)}" loading="lazy" />
                  <span class="ex-play-badge">▶ Ver</span>
                </button>
                <div style="flex:1;min-width:0">
                  ${ex.role_pt ? `<span class="role-pill">${esc(ex.role_pt)}</span>` : ''}
                  <h3 style="font-size:15.5px">${ex.superset ? `<span class="tag tag-accent" style="margin-right:4px">${ex.superset}</span>` : ''}${esc(ex.name_pt)}</h3>
                  <div class="ex-title-en">${esc(ex.muscle)} · ${esc(ex.name_en)}${ex.isSwapped ? ` · <strong style="color:var(--sky)">Trocado hoje</strong>` : ''}</div>
                  <div class="recipe-meta" style="margin-top:6px">
                    <span class="tag tabular">${ex.sets} × ${ex.rep_min}–${ex.rep_max}</span>
                    <span>RIR ${ex.rir}</span>
                    <span>Descanso ${ex.rest_s}s</span>
                    ${bestLabel ? `<span class="tag tag-sky tabular">${esc(bestLabel)}</span>` : ''}
                  </div>
                </div>
              </div>

              ${ex.scarNote ? `<div class="card-warn" style="padding:9px 11px;font-size:12.5px">🛡️ ${esc(ex.scarNote)}</div>` : ''}
              ${isDoneToday ? `
                <div class="prog-done">
                  ✅ Exercício concluído hoje (${todayWorking.length}/${ex.sets} séries)
                  <div style="font-weight:500;font-size:12.5px;margin-top:3px">Próximo treino: ${esc(ex.progression.suggestion)}</div>
                </div>
              ` : `
                <div class="prog-hint">🎯 ${esc(ex.progression.suggestion)}</div>
              `}

              <div class="set-table">
                <div class="set-table-head">
                  <span style="text-align:center">Série</span>
                  <span style="text-align:center">${ex.bodyweight ? '+Extra (kg)' : 'Carga (kg)'}</span>
                  <span style="text-align:center">Reps</span>
                  <span style="text-align:center">OK</span>
                </div>
                ${Array.from({ length: totalRows }, (_, sIdx) => {
                  const logged = todayWorking[sIdx];
                  const prevRef = prevWorking[sIdx] || prevWorking[prevWorking.length - 1];
                  const draftKey = `${todayStr}:${ex.id}:${sIdx}`;
                  const draft = (st.workoutDrafts || {})[draftKey];
                  const fallbackKg = prevRef?.kg ?? (ex.progression.rampDetected ? '' : baseWorkKg);
                  const kgVal = logged ? logged.kg : (draft?.kg !== undefined && draft.kg !== '' ? draft.kg : (ex.bodyweight && (fallbackKg === '' || fallbackKg === undefined || Number(fallbackKg) === 0) ? '' : fallbackKg));
                  const repVal = logged ? logged.reps : (draft?.reps !== undefined ? draft.reps : '');
                  const kgPlaceholder = ex.bodyweight ? 'PC / kg' : (fallbackKg ? String(fallbackKg) : 'kg');
                  const canDeleteRow = Boolean(logged) || sIdx >= ex.sets;
                  return `
                    <div class="set-row ${logged ? 'set-done' : ''}">
                      <span class="set-num tabular">S${sIdx + 1}</span>
                      <input class="input input-sm tabular" type="number" step="0.5" min="0" placeholder="${esc(kgPlaceholder)}" id="kg-${ex.id}-${sIdx}" data-draft-key="${esc(draftKey)}" data-draft-field="kg" value="${kgVal !== '' && kgVal !== undefined ? kgVal : ''}" />
                      <input class="input input-sm tabular" type="number" step="1" min="1" placeholder="${ex.rep_min}-${ex.rep_max}" id="reps-${ex.id}-${sIdx}" data-draft-key="${esc(draftKey)}" data-draft-field="reps" value="${repVal}" />
                      <div class="set-actions">
                        <button class="set-check-btn" data-log-set="${idx}" data-set-idx="${sIdx}" type="button" title="Registar série ${sIdx + 1}">${logged ? '✓' : '○'}</button>
                        ${canDeleteRow ? `<button class="set-del-btn" data-del-set="${idx}" data-set-idx="${sIdx}" type="button" title="${logged ? 'Desmarcar série' : 'Remover série extra'}">✕</button>` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>

              <div class="ex-footer-bar">
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button class="btn btn-outline btn-xs" data-add-set="${ex.id}" type="button">+ Série</button>
                  ${ex.swapOptions && ex.swapOptions.length ? `<button class="btn btn-outline btn-xs" data-swap-ex="${idx}" type="button">${ex.isSwapped ? '⇄ Trocar / Repor' : '⇄ Trocar'}</button>` : ''}
                </div>
                ${!isDoneToday ? `<button class="btn btn-secondary btn-xs" data-quick-timer="${ex.rest_s}" type="button">⏱️ Descanso (${ex.rest_s}s)</button>` : `<span class="tag">✓ Completo</span>`}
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

function fmtDelta(d, unit = '') {
  if (d === null || d === undefined || !Number.isFinite(d) || Math.abs(d) < 0.05) return '';
  return `${d > 0 ? '+' : ''}${d.toFixed(1)}${unit}`;
}

function renderProgresso() {
  const st = APP.state;
  const ewma = computeGapAwareEWMA(st.weights);
  const latest = ewma.length ? ewma[ewma.length - 1] : { kg: 69, trend: 69, date: '—' };
  const bc = analyzeBodyComposition(st.weights, { heightCm: 165, age: 31, sex: 'male', targetKcal: st.targetKcal });

  const hasBia = Boolean(bc && (
    bc.metrics.bf.latest !== null ||
    bc.metrics.muscle.latest !== null ||
    bc.metrics.visceral.latest !== null ||
    bc.metrics.water.latest !== null
  ));

  const rateBadge = bc?.weeklyRateKg !== null && bc?.weeklyRateKg !== undefined
    ? `${bc.weeklyRateKg > 0 ? '+' : ''}${bc.weeklyRateKg} kg/sem`
    : `${ewma.length} ${ewma.length === 1 ? 'pesagem' : 'pesagens'}`;

  const tiles = [];
  if (bc) {
    if (bc.metrics.bf.latest !== null) {
      tiles.push({
        label: '% Gordura Corporal',
        val: `${bc.metrics.bf.latest}%`,
        sub: [
          bc.fatKgLatest !== null ? `${bc.fatKgLatest} kg` : '',
          fmtDelta(bc.metrics.bf.delta, ' pp')
        ].filter(Boolean).join(' · '),
        zone: bc.zones.bf
      });
    }
    if (bc.ffmLatest !== null) {
      tiles.push({
        label: 'Massa Magra (FFM)',
        val: `${bc.ffmLatest} kg`,
        sub: [
          bc.nFfmi !== null ? `FFMI ${bc.nFfmi}` : '',
          fmtDelta(bc.metrics.ffm.delta, ' kg')
        ].filter(Boolean).join(' · '),
        zone: bc.zones.ffmi
      });
    }
    if (bc.metrics.muscle.latest !== null || bc.metrics.skel.latest !== null) {
      tiles.push({
        label: 'Massa Muscular',
        val: bc.metrics.muscle.latest !== null ? `${bc.metrics.muscle.latest} kg` : `${bc.metrics.skel.latest}%`,
        sub: [
          bc.metrics.muscle.latest !== null && bc.metrics.skel.latest !== null ? `Esquelético ${bc.metrics.skel.latest}%` : '',
          fmtDelta(bc.metrics.muscle.delta, ' kg')
        ].filter(Boolean).join(' · ')
      });
    }
    if (bc.metrics.visceral.latest !== null) {
      tiles.push({
        label: 'Gordura Visceral',
        val: `${bc.metrics.visceral.latest}`,
        sub: fmtDelta(bc.metrics.visceral.delta, ''),
        zone: bc.zones.visceral
      });
    }
    if (bc.metrics.water.latest !== null) {
      tiles.push({
        label: 'Água Corporal',
        val: `${bc.metrics.water.latest}%`,
        sub: fmtDelta(bc.metrics.water.delta, ' pp'),
        zone: bc.zones.water
      });
    }
    if (bc.metrics.subcut.latest !== null) {
      tiles.push({
        label: 'Gordura Subcutânea',
        val: `${bc.metrics.subcut.latest}%`,
        sub: fmtDelta(bc.metrics.subcut.delta, ' pp')
      });
    }
    if (bc.metrics.bone.latest !== null) {
      tiles.push({
        label: 'Massa Óssea',
        val: `${bc.metrics.bone.latest} kg`,
        sub: bc.metrics.protein.latest !== null ? `Proteína ${bc.metrics.protein.latest}%` : ''
      });
    } else if (bc.metrics.protein.latest !== null) {
      tiles.push({
        label: 'Proteína Corporal',
        val: `${bc.metrics.protein.latest}%`,
        sub: ''
      });
    }
    if (latest.bmrScale) {
      tiles.push({
        label: 'TMB (Balança)',
        val: `${latest.bmrScale} kcal`,
        sub: `IMC ${bc.bmiLatest}${latest.metabolicAge ? ` · Idade met. ${latest.metabolicAge}` : ''}`
      });
    } else if (hasBia) {
      tiles.push({
        label: 'IMC',
        val: `${bc.bmiLatest}`,
        sub: latest.metabolicAge ? `Idade met. ${latest.metabolicAge}` : ''
      });
    }
    if (bc.metrics.waist.latest !== null) {
      tiles.push({
        label: 'Cintura & WHtR',
        val: `${bc.metrics.waist.latest} cm`,
        sub: [
          bc.whtr !== null ? `WHtR ${bc.whtr.toFixed(2)}` : '',
          bc.rfmBfPct !== null ? `RFM ${bc.rfmBfPct}%` : '',
          fmtDelta(bc.metrics.waist.delta, ' cm')
        ].filter(Boolean).join(' · '),
        zone: bc.zones.whtr
      });
    }
    if (bc.lmri !== null) {
      tiles.push({
        label: 'Retenção Muscular (LMRI)',
        val: `${Math.round(bc.lmri * 100)}%`,
        sub: 'da perda em gordura',
        zone: bc.lmri >= 0.85 ? { label: 'Excelente', tone: 'good' } : bc.lmri >= 0.70 ? { label: 'Aceitável', tone: 'neutral' } : { label: 'Atenção', tone: 'warn' }
      });
    }
  }

  const nextSuggestedKcal = bc && bc.recommendedDeltaKcal
    ? Math.max(bc.eaFloorKcal, st.targetKcal + bc.recommendedDeltaKcal)
    : null;
  const recentRows = [...st.weights].sort((a, b) => (b.day || 0) - (a.day || 0)).slice(0, 15);
  const dateRange = ewma.length >= 2 ? `${ewma[0].date} → ${ewma[ewma.length - 1].date}` : (ewma[0]?.date || 'Sem registos');
  const wk = computeWeeklyReview(st, APP.program, TODAY_ISO());

  return `
    <section class="card">
      <div class="section-head" style="margin-bottom:8px">
        <h2>Balanço Semanal (7 dias)</h2>
        <span class="tag tag-sky tabular">${esc(wk.weekKey)}</span>
      </div>
      <div class="bc-grid">
        <div class="bc-tile">
          <span class="bc-label">Nutrição média (${wk.foodDays}/7 d)</span>
          <strong class="bc-val tabular">${wk.avgKcal ? `${wk.avgKcal} kcal` : '—'}</strong>
          <span class="bc-sub">${wk.avgProteinG ? `${wk.avgProteinG} g P · alvo ${wk.targetP} g` : `Alvo ${wk.targetKcal} kcal`}</span>
        </div>
        <div class="bc-tile">
          <span class="bc-label">Treinos da semana</span>
          <strong class="bc-val tabular">${wk.weekWorkoutsDone} / 4</strong>
          <span class="bc-sub">${wk.weekSets} séries${wk.weekPrsCount ? ` · 🏆 ${wk.weekPrsCount} PR` : ''}</span>
        </div>
        <div class="bc-tile">
          <span class="bc-label">Tendência EWMA</span>
          <strong class="bc-val tabular">${wk.weeklyRateKg !== null ? `${wk.weeklyRateKg > 0 ? '+' : ''}${wk.weeklyRateKg} kg/sem` : (wk.latestEwmaKg ? `${wk.latestEwmaKg.toFixed(1)} kg` : '—')}</strong>
          <span class="bc-sub">${wk.latestWaistCm ? `Cintura ${wk.latestWaistCm} cm` : 'Sem cintura ainda'}</span>
        </div>
        <div class="bc-tile">
          <span class="bc-label">Passos · Sono · Água</span>
          <strong class="bc-val tabular">${wk.avgSteps ? wk.avgSteps.toLocaleString('pt-PT') : (wk.avgWaterMl ? `${(wk.avgWaterMl / 1000).toFixed(1).replace('.', ',')} L` : '—')}</strong>
          <span class="bc-sub">${[wk.avgSleepHours ? `Sono ${wk.avgSleepHours}h` : '', wk.avgSteps && wk.avgWaterMl ? `Água ${(wk.avgWaterMl / 1000).toFixed(1).replace('.', ',')} L` : ''].filter(Boolean).join(' · ') || (wk.avgWaterMl ? 'Passos/sono em Rotina' : 'Regista em Rotina / Hoje')}</span>
        </div>
      </div>
      <div class="bc-verdict ${wk.verdictTone === 'warn' ? 'warn' : ''}" style="margin-top:10px">
        <strong style="font-size:13.5px">${esc(wk.verdictTitle)}</strong>
        <p style="font-size:12.5px;line-height:1.45">${esc(wk.verdictBody)}</p>
      </div>
    </section>

    <section class="card">
      <div class="section-head">
        <h2>Peso &amp; Tendência Real</h2>
        <span class="tag tabular" style="white-space:nowrap">${latest.trend.toFixed(1)} kg · ${esc(rateBadge)}</span>
      </div>
      <div class="chart-box">${buildWeightChartSvg(ewma.slice(-30))}</div>
      <div class="recipe-meta" style="margin-top:10px">
        <span>Última balança: <strong class="tabular">${latest.kg} kg</strong></span>
        <span>· TDEE est.: <strong class="tabular">${st.tdeeEst} kcal</strong></span>
        <span>· Meta: <strong class="tabular">${st.targetKcal} kcal</strong></span>
        <span>· Prot.: <strong class="tabular">${st.proteinG} g</strong></span>
      </div>
      <p class="muted" style="margin-top:5px">Calibração: ${esc(st.blendRule)}</p>
    </section>

    ${bc ? `
      <section class="card">
        <div class="section-head" style="margin-bottom:10px">
          <h2>Composição Corporal RENPHO</h2>
          <span class="pill-badge">${bc.recompActive ? '✨ Recomp' : `BIA ${bc.biaConfidenceLabel} (${bc.biaConfidence}/100)`}</span>
        </div>
        ${tiles.length ? `
          <div class="bc-grid">
            ${tiles.map((t) => `
              <div class="bc-tile">
                <span class="bc-label">${esc(t.label)}</span>
                <span class="bc-val tabular">${esc(t.val)}</span>
                <div class="bc-sub">
                  ${t.zone ? `<span class="bc-badge ${t.zone.tone}">${esc(t.zone.label)}</span>` : ''}
                  ${t.sub ? `<span class="tabular">${esc(t.sub)}</span>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="bc-verdict ${bc.status === 'too_fast' || bc.status === 'gaining' || bc.hydrationFlag?.level === 'warn' ? 'warn' : ''}">
          <div style="font-weight:700;font-size:13.5px">${esc(bc.headline)}</div>
          <div style="font-size:12.5px;line-height:1.45">${esc(bc.summary)}</div>
          ${bc.signals.map((s) => `<div style="font-size:12px;opacity:0.92">• ${esc(s)}</div>`).join('')}
          ${bc.recommendedDeltaKcal && nextSuggestedKcal !== st.targetKcal ? `
            <div style="margin-top:4px">
              <button id="btn-apply-bc-adjust" class="btn btn-primary btn-xs" type="button" data-next-kcal="${nextSuggestedKcal}">
                Aplicar ajuste (${bc.recommendedDeltaKcal > 0 ? '+' : ''}${bc.recommendedDeltaKcal} kcal → ${nextSuggestedKcal} kcal)
              </button>
            </div>
          ` : ''}
        </div>
      </section>
    ` : ''}

    <section class="card">
      <div class="section-head" style="margin-bottom:8px">
        <h3>Importar Histórico RENPHO (CSV)</h3>
        <span class="muted tabular" style="font-size:12px">${st.weights.length} registo${st.weights.length === 1 ? '' : 's'}</span>
      </div>
      <input type="file" id="renpho-csv-input" accept=".csv,text/csv" multiple class="input" style="padding-top:8px" />
      <p class="muted" style="margin-top:6px;font-size:12px">Acrescenta sem apagar histórico anterior · ${esc(dateRange)}</p>
      ${recentRows.length ? `
        <details style="margin-top:10px">
          <summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:var(--primary-ink)">Ver histórico recente (${recentRows.length})</summary>
          <div class="wh-wrap">
            <table class="wh-table tabular">
              <thead>
                <tr><th>Data</th><th>Peso</th><th>%MG</th><th>Músc.</th><th>Visc.</th><th>Água</th><th>Cint.</th><th></th></tr>
              </thead>
              <tbody>
                ${recentRows.map((w) => `
                  <tr>
                    <td>${esc(w.date || '—')}</td>
                    <td><strong>${w.kg}</strong></td>
                    <td>${w.bfPct !== null && w.bfPct !== undefined ? `${w.bfPct}%` : '—'}</td>
                    <td>${w.muscleKg !== null && w.muscleKg !== undefined ? `${w.muscleKg}` : '—'}</td>
                    <td>${w.visceralFat !== null && w.visceralFat !== undefined ? w.visceralFat : '—'}</td>
                    <td>${w.waterPct !== null && w.waterPct !== undefined ? `${w.waterPct}%` : '—'}</td>
                    <td>${w.waistCm !== null && w.waistCm !== undefined ? `${w.waistCm}` : '—'}</td>
                    <td><button class="btn btn-outline btn-xs" data-del-weight="${esc(w.date)}" type="button" title="Apagar">✕</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </details>
      ` : ''}
    </section>

    <section class="card">
      <div class="section-head" style="margin-bottom:8px">
        <h3>Medição de Cintura (1×/semana)</h3>
        <span class="muted" style="font-size:12px">Alvo ótimo: &lt;82,5 cm</span>
      </div>
      <div class="form-grid">
        <div class="field">
          <label for="in-waist">Cintura em jejum (cm)</label>
          <input id="in-waist" class="input tabular" type="number" step="0.5" placeholder="Ex: 84" value="${bc?.metrics?.waist?.latest ?? ''}" />
        </div>
        <div class="field">
          <button id="btn-log-waist-only" class="btn btn-primary btn-full" type="button">Guardar cintura</button>
        </div>
      </div>
      <details style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--ink-muted)">Registo manual de peso (caso estejas sem balança RENPHO)</summary>
        <div class="form-grid" style="margin-top:10px">
          <div class="field">
            <label for="in-weight">Peso (kg)</label>
            <input id="in-weight" class="input tabular" type="number" step="0.1" value="${latest.kg}" />
          </div>
          <div class="field">
            <label for="in-bf">% Gordura (opcional)</label>
            <input id="in-bf" class="input tabular" type="number" step="0.1" placeholder="Ex: 24.5" value="${latest.bfPct ?? ''}" />
          </div>
        </div>
        <button id="btn-log-weight" class="btn btn-secondary btn-full" style="margin-top:10px" type="button">Guardar peso manual</button>
      </details>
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
  const syncCfg = APP._syncCfg || { webAppUrl: '', appToken: '', localGeminiKey: '' };
  const urlCheck = syncCfg.webAppUrl ? validateGasUrl(syncCfg.webAppUrl) : { ok: true };
  const quote = QUOTES[APP.quoteIndex % QUOTES.length];
  const favIds = Array.isArray(st.favoriteQuoteIds) ? st.favoriteQuoteIds : [];
  const isStarred = favIds.includes(quote.id);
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
      <div class="form-grid">
        <div class="field">
          <label for="ck-bed">Deitei-me (ontem à noite)</label>
          <input id="ck-bed" class="input" type="time" value="${lastCheckin?.bedtime || '00:45'}" />
        </div>
        <div class="field">
          <label for="ck-wake">Acordei (hoje)</label>
          <input id="ck-wake" class="input" type="time" value="${lastCheckin?.waketime || '08:00'}" />
        </div>
        <div class="field">
          <label for="ck-steps">Passos de hoje</label>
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

      <label style="display:flex;align-items:center;gap:9px;margin-top:11px;font-size:14px;font-weight:500">
        <input type="checkbox" id="ck-caffeine" style="width:18px;height:18px;accent-color:var(--primary)" ${lastCheckin?.caffeineCutoffOk !== false ? 'checked' : ''} />
        Último café antes das 15h00
      </label>
      <div class="btn-row">
        <button id="btn-save-checkin" class="btn btn-primary btn-full" type="button">Guardar check-in de hoje</button>
      </div>
    </section>

    <section class="quote-card">
      <div class="section-head" style="margin-bottom:2px;flex-wrap:wrap">
        <span class="tag">Dose Diária de Foco</span>
        <div class="quote-actions">
          <button id="btn-star-quote" class="btn btn-outline btn-xs star-btn ${isStarred ? 'starred' : ''}" type="button" title="Guardar citação favorita">${isStarred ? '⭐ Favorita' : '☆ Guardar'}</button>
          <button id="btn-view-fav-quotes" class="btn btn-outline btn-xs" type="button">★ Favoritas (${favIds.length})</button>
          <button id="btn-next-quote" class="btn btn-outline btn-xs" type="button">🎲 Nova</button>
        </div>
      </div>
      <p class="quote-text">“${esc(quote.text)}”</p>
      <div class="quote-author">— ${esc(quote.author)} <span class="muted">· ${esc(quote.role)}</span></div>
    </section>

    <section class="card">
      <div class="section-head" style="margin-bottom:10px">
        <h3>Cartões «Se–Então»</h3>
        <div style="display:flex;gap:6px">
          <button id="btn-suggest-ifthen" class="btn btn-outline btn-xs" type="button">💡 Sugerir</button>
          <button id="btn-add-ifthen" class="btn btn-secondary btn-xs" type="button">+ Novo</button>
        </div>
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
      <h3 style="margin-bottom:8px">Ligação ao Google Sheet, IA &amp; Cicatriz</h3>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-url">URL da Aplicação Web (<code>.../exec</code>)</label>
        <input id="cfg-url" class="input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(syncCfg.webAppUrl)}" />
      </div>
      ${syncCfg.webAppUrl && !urlCheck.ok ? `
        <div class="card-warn" style="margin-bottom:10px;font-size:12.5px">
          ⚠️ ${esc(urlCheck.msg)}
        </div>
      ` : ''}
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-token">APP_TOKEN</label>
        <input id="cfg-token" class="input" type="password" placeholder="Token configurado no Apps Script" value="${esc(syncCfg.appToken)}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-gemini-key">Chave API Gemini (opcional)</label>
        <input id="cfg-gemini-key" class="input" type="password" placeholder="AIza..." value="${esc(syncCfg.localGeminiKey || '')}" />
      </div>
      <div class="field" style="margin-bottom:10px">
        <label for="cfg-scar-override">Fase da cicatriz</label>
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
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
        <span class="muted" style="font-size:12px">Fitness Lab v${APP_VERSION}</span>
        <button id="btn-force-update" class="btn btn-outline btn-xs" type="button">↻ Atualizar app</button>
      </div>
    </section>
  `;
}

/* ---------------- MODAL HELPERS ---------------- */
function openFavoriteQuotesModal() {
  const favIds = Array.isArray(APP.state.favoriteQuoteIds) ? APP.state.favoriteQuoteIds : [];
  const favs = QUOTES.filter((q) => favIds.includes(q.id));

  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <h2>⭐ Citações Favoritas (${favs.length})</h2>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    ${favs.length ? `
      <div class="check-list">
        ${favs.map((q) => `
          <div class="card-subtle" style="display:flex;flex-direction:column;gap:6px">
            <p style="font-weight:700;font-size:14.5px;line-height:1.4">“${esc(q.text)}”</p>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="muted" style="font-size:12.5px">— ${esc(q.author)} · ${esc(q.role)}</span>
              <button class="btn btn-outline btn-xs" data-unstar-quote="${esc(q.id)}" type="button">Remover ★</button>
            </div>
          </div>
        `).join('')}
      </div>
    ` : `
      <p class="muted">Ainda não guardaste citações favoritas. Toca no botão <strong>☆ Guardar</strong> em qualquer citação para a guardar aqui.</p>
    `}
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    el.querySelectorAll('[data-unstar-quote]').forEach((btn) => {
      btn.onclick = async () => {
        const qid = btn.dataset.unstarQuote;
        APP.state.favoriteQuoteIds = (APP.state.favoriteQuoteIds || []).filter((id) => id !== qid);
        await saveState();
        render();
        openFavoriteQuotesModal();
      };
    });
  });
}

function openRecipeModal(recipe) {
  const compat = Array.isArray(recipe.compatibleFlavors) && recipe.compatibleFlavors.length
    ? recipe.compatibleFlavors
    : (recipe.flavor ? [recipe.flavor] : []);
  const extras = Array.isArray(recipe.optional_extras) ? recipe.optional_extras : [];

  let activeFlavor = recipe.flavor || compat[0] || null;
  const activeExtras = new Set(extras.filter((e) => e.default_on).map((e) => e.id));
  let liveMacros = computeRecipeMacrosWithFlavor(recipe, activeFlavor, activeExtras);

  const renderMacrosHtml = (m, fl) => `
    <span class="tag tabular">${m.kcal} kcal</span>
    <span class="tag tag-accent tabular">${m.p} g Proteína</span>
    <span class="tabular">${m.c} g HC · ${m.f} g Gordura</span>
    ${compat.length ? (fl ? `<span class="tag tag-sky tabular">Molho: +${fl.kcal_per_serving || 0} kcal</span>` : `<span class="tag tag-sky">Sem molho (+0 kcal)</span>`) : ''}
  `;

  const renderSauceBox = (fl) => {
    if (!fl) {
      return `<p class="muted" style="margin-top:4px">Sem molho adicional (apenas sal, pimenta, limão ou ervas secas) — <strong>+0 kcal</strong>.</p>`;
    }
    return `
      <div style="font-size:13px;margin-top:4px"><strong>Ingredientes do molho (+${fl.kcal_per_serving || 0} kcal · ${fl.p || 0}g P · ${fl.c || 0}g HC · ${fl.f || 0}g G):</strong> ${esc(fl.ingredients_pt)}</div>
      ${Array.isArray(fl.prep_steps_pt) && fl.prep_steps_pt.length ? `
        <div style="margin-top:6px">
          <strong style="font-size:12.5px;color:var(--sky)">Passos do molho (à parte):</strong>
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
    <p class="muted">${esc(recipe.tagline)} · ⏱ ${recipe.prep_min} min${recipe.batch_2x_safe !== false ? ' · Ideal 2 doses (jantar + marmita)' : ''}</p>
    <div class="recipe-meta" id="modal-macros">${renderMacrosHtml(liveMacros, activeFlavor)}</div>

    <div>
      <strong>1. Ingredientes Base (por dose):</strong>
      ${ingListHtml}
    </div>

    ${extras.length ? `
      <div class="extras-box">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <strong style="font-size:13.5px">⚡ Ingredientes Opcionais (recalculam macros)</strong>
        </div>
        ${extras.map((ex) => {
          const checked = activeExtras.has(ex.id);
          const pPart = ex.p ? ` · +${ex.p}g P` : '';
          return `
            <label class="extra-toggle">
              <span class="extra-toggle-left">
                <input type="checkbox" data-extra-id="${esc(ex.id)}" ${checked ? 'checked' : ''} />
                <span>${esc(ex.label)}</span>
              </span>
              <span class="extra-delta tabular">+${ex.kcal} kcal${pPart}</span>
            </label>
          `;
        }).join('')}
      </div>
    ` : ''}

    ${compat.length ? `
      <div class="sauce-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>2. 🥣 Molho &amp; Tempero (separado do prato)</strong>
          <span class="tag tag-sky">${compat.length + 1} opções</span>
        </div>
        <select id="modal-flavor-sel" class="input">
          ${compat.map((fl) => `<option value="${esc(fl.id)}" ${activeFlavor && fl.id === activeFlavor.id ? 'selected' : ''}>${esc(fl.name)} (+${fl.kcal_per_serving || 0} kcal)</option>`).join('')}
          <option value="__NONE__" ${!activeFlavor ? 'selected' : ''}>Sem molho / Tempero simples (+0 kcal)</option>
        </select>
        <div id="modal-sauce-details">${renderSauceBox(activeFlavor)}</div>
      </div>
    ` : ''}

    <div>
      <strong>${compat.length ? '3.' : '2.'} 👨‍🍳 Preparação do Prato:</strong>
      <ol class="steps-list">${(recipe.steps_pt || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>

    ${recipe.reheat_tip ? `<div class="card-warn">♨️ ${esc(recipe.reheat_tip)}</div>` : ''}
    <div class="btn-row" style="margin-top:4px">
      <button class="btn btn-primary btn-full" id="modal-eat-recipe" type="button">✓ Registar (${liveMacros.kcal} kcal · ${liveMacros.p}g P)</button>
    </div>
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    const sel = el.querySelector('#modal-flavor-sel');
    const eatBtn = el.querySelector('#modal-eat-recipe');
    const macrosEl = el.querySelector('#modal-macros');
    const sauceEl = el.querySelector('#modal-sauce-details');

    const recalc = () => {
      liveMacros = computeRecipeMacrosWithFlavor(recipe, activeFlavor, activeExtras);
      macrosEl.innerHTML = renderMacrosHtml(liveMacros, activeFlavor);
      macrosEl.classList.remove('macro-flash');
      void macrosEl.offsetWidth;
      macrosEl.classList.add('macro-flash');
      if (sauceEl) sauceEl.innerHTML = renderSauceBox(activeFlavor);
      eatBtn.textContent = `✓ Registar (${liveMacros.kcal} kcal · ${liveMacros.p}g P)`;
    };

    if (sel) {
      sel.onchange = () => {
        activeFlavor = sel.value === '__NONE__' ? null : (compat.find((f) => f.id === sel.value) || null);
        recalc();
      };
    }

    el.querySelectorAll('[data-extra-id]').forEach((cb) => {
      cb.onchange = () => {
        const eid = cb.dataset.extraId;
        if (cb.checked) activeExtras.add(eid);
        else activeExtras.delete(eid);
        recalc();
      };
    });

    eatBtn.onclick = async () => {
      const sauceTag = activeFlavor ? ` (${activeFlavor.name})` : (compat.length ? ' (s/ molho)' : '');
      await logMeal({
        refId: recipe.id,
        slot: recipe.category === 'pequeno_almoco' ? 'Pequeno-almoço' : (recipe.category === 'lanche_pre_treino' || recipe.category === 'sobremesa_fit') ? 'Lanche' : 'Jantar',
        title: `${recipe.title}${sauceTag}`,
        kcal: liveMacros.kcal,
        p: liveMacros.p,
        c: liveMacros.c,
        f: liveMacros.f,
        proteinId: recipe.protein?.id || recipe.ingredient_ids?.[0],
        carbId: recipe.carb?.id || recipe.ingredient_ids?.[1],
        flavorId: activeFlavor?.id || 'NONE'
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

function openSwapExerciseModal(ex) {
  if (!ex) return;
  const todayKey = TODAY_ISO();
  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <div>
        <h2>Trocar Exercício (Hoje)</h2>
        <span class="muted" style="font-size:12px">Máquina ocupada? Alternativas seguras para a tua fase atual.</span>
      </div>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    ${ex.isSwapped ? `
      <button class="btn btn-secondary btn-full" id="btn-revert-swap" type="button">
        ↩ Repor original: ${esc(ex.originalNamePt)}
      </button>
    ` : ''}
    <div class="check-list">
      ${(ex.swapOptions || []).map((opt) => {
        const isCur = opt.id === ex.id;
        return `
          <div class="check-row ${isCur ? 'done' : ''}">
            <div style="min-width:0;flex:1">
              <div class="row-title">${esc(opt.name_pt)}</div>
              <div class="row-sub">${esc(opt.muscle)}</div>
            </div>
            <button class="btn ${isCur ? 'btn-outline' : 'btn-primary'} btn-xs" data-pick-swap="${esc(opt.id)}" type="button" ${isCur ? 'disabled' : ''}>${isCur ? 'Ativo' : 'Escolher'}</button>
          </div>
        `;
      }).join('')}
    </div>
  `, (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    const rev = el.querySelector('#btn-revert-swap');
    if (rev) {
      rev.onclick = async () => {
        if (APP.state.workoutSwapsByDate?.[todayKey]) {
          delete APP.state.workoutSwapsByDate[todayKey][ex.slotId];
        }
        await saveState();
        closeModal();
        toast(`↩ Reposto: ${ex.originalNamePt}`);
        render();
      };
    }
    el.querySelectorAll('[data-pick-swap]').forEach((b) => {
      b.onclick = async () => {
        const targetId = b.dataset.pickSwap;
        if (!APP.state.workoutSwapsByDate) APP.state.workoutSwapsByDate = {};
        if (!APP.state.workoutSwapsByDate[todayKey]) APP.state.workoutSwapsByDate[todayKey] = {};
        APP.state.workoutSwapsByDate[todayKey][ex.slotId] = targetId;
        await saveState();
        closeModal();
        toast(`⇄ Trocado hoje para ${APP.program.exercises[targetId]?.name_pt || targetId}`);
        render();
      };
    });
  });
}

function openBarcodeScannerModal(onBarcodeFound) {
  const hasNativeDetector = typeof window.BarcodeDetector === 'function';
  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <div>
        <h2>Ler Código de Barras (EAN)</h2>
        <span class="muted" style="font-size:12px">Aponta a câmara à embalagem ou escreve o código abaixo.</span>
      </div>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    <div id="scan-cam-area">
      ${hasNativeDetector ? `
        <div class="scanner-box">
          <video id="scan-video" autoplay playsinline muted></video>
          <div class="scanner-reticle"></div>
        </div>
        <p class="muted" id="scan-status" style="font-size:12px;margin-top:6px;text-align:center">A iniciar câmara traseira...</p>
      ` : `
        <p class="muted" style="font-size:12.5px">Este navegador não suporta leitura automática pela câmara — escreve os números do código de barras abaixo.</p>
      `}
    </div>
    <div style="display:flex;gap:8px;margin-top:4px">
      <input id="scan-manual-ean" class="input tabular" type="text" inputmode="numeric" placeholder="Ex: 5000116110964" />
      <button class="btn btn-primary" id="scan-manual-go" type="button">Procurar</button>
    </div>
  `, async (el) => {
    el.querySelector('#modal-close').onclick = closeModal;
    const goManual = () => {
      const code = (el.querySelector('#scan-manual-ean')?.value || '').replace(/[^0-9]/g, '');
      if (code.length < 8) { toast('Código inválido (mínimo 8 dígitos).'); return; }
      closeModal();
      onBarcodeFound(code);
    };
    el.querySelector('#scan-manual-go').onclick = goManual;
    el.querySelector('#scan-manual-ean').onkeydown = (e) => { if (e.key === 'Enter') goManual(); };

    if (!hasNativeDetector || !navigator.mediaDevices?.getUserMedia) return;
    const video = el.querySelector('#scan-video');
    const status = el.querySelector('#scan-status');
    let active = true;
    let stream = null;
    const stopCam = () => {
      active = false;
      if (stream) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        stream = null;
      }
    };
    APP.scannerStop = stopCam;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!active) { stopCam(); return; }
      video.srcObject = stream;
      await video.play();
      if (status) status.textContent = 'Aponta para o código de barras...';
      const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      const loop = async () => {
        if (!active) return;
        try {
          const hits = await detector.detect(video);
          if (hits && hits.length && hits[0].rawValue) {
            const code = String(hits[0].rawValue).replace(/[^0-9]/g, '');
            if (code.length >= 8) {
              stopCam();
              APP.scannerStop = null;
              if (navigator.vibrate) navigator.vibrate(80);
              closeModal();
              onBarcodeFound(code);
              return;
            }
          }
        } catch {}
        if (active) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    } catch {
      if (status) status.textContent = 'Câmara indisponível ou sem permissão — escreve o código EAN abaixo.';
    }
  });
}

function getRecentManualMeals(limit = 12) {
  const stapleIds = new Set(['stp_batido', 'stp_manha', 'stp_tarde', 'stp_creatina']);
  const seen = new Set();
  const recent = [];
  const dates = Object.keys(APP.state.mealsByDate || {}).sort().reverse().slice(0, 14);
  for (const d of dates) {
    const list = [...(APP.state.mealsByDate[d] || [])].reverse();
    for (const m of list) {
      if (!m || !m.title || stapleIds.has(m.refId) || (Number(m.kcal) || 0) <= 0) continue;
      const key = `${String(m.title).trim().toLowerCase()}|${Math.round(Number(m.kcal) || 0)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recent.push({
        title: m.title,
        kcal: Math.round(Number(m.kcal) || 0),
        p: Math.round(Number(m.p ?? m.proteinG) || 0),
        c: Math.round(Number(m.c ?? m.carbsG) || 0),
        f: Math.round(Number(m.f ?? m.fatG) || 0),
        lastDate: d
      });
      if (recent.length >= limit) return recent;
    }
  }
  return recent;
}

function openCustomMealModal(defaultSlot = 'Almoço', targetDate = getActiveDateIso()) {
  const catalog = getMergedCatalog();
  const normSearch = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const portfirItems = (APP.portfir?.foods || []).map((f) => ({
    id: `PF_${f.cod}`,
    name: f.name,
    category: f.cat || 'INSA PortFIR',
    store: 'INSA',
    kcal: Number(f.kcal) || 0,
    p: Number(f.p) || 0,
    c: Number(f.c) || 0,
    f: Number(f.f) || 0,
    yield_by_method: { ready: 1.0 },
    default_method: 'ready',
    isPortfir: true
  }));
  const allLookup = new Map();
  for (const ing of catalog.ingredients) allLookup.set(ing.id, ing);
  for (const pf of portfirItems) allLookup.set(pf.id, pf);

  let mode = 'ingredients'; // 'ingredients' | 'favs' | 'quick'
  let weightMode = 'cooked'; // 'cooked' | 'raw'
  let searchQ = '';
  let selectedIng = catalog.ingredients.find((i) => i.id === 'ING_PEITO_FRANGO') || catalog.ingredients[0];
  let gramsInput = 150;
  let slotVal = defaultSlot;
  let plateItems = [];
  let customTitle = '';
  let saveAsFav = false;

  const addFavoriteMeal = async (mealObj) => {
    if (!Array.isArray(APP.state.favoriteMeals)) APP.state.favoriteMeals = [];
    const exists = APP.state.favoriteMeals.some((f) => f.title.toLowerCase() === mealObj.title.toLowerCase() && f.kcal === mealObj.kcal);
    if (!exists) {
      APP.state.favoriteMeals.unshift({ id: `fav_${Date.now()}`, ...mealObj });
      APP.state.favoriteMeals = APP.state.favoriteMeals.slice(0, 40);
      await saveState();
    }
  };

  const renderInner = (el) => {
    const q = normSearch(searchQ.trim());
    let matches = [];
    if (!q) {
      matches = catalog.ingredients.filter((ing) =>
        ing.default_pantry || ing.role === 'prepared' || ['Proteínas', 'Hidratos & Pão', 'Laticínios & Queijos'].includes(ing.category)
      ).slice(0, 20);
    } else {
      const catHits = catalog.ingredients.filter((ing) =>
        normSearch(`${ing.name} ${ing.category} ${ing.store || ''}`).includes(q)
      );
      const pfHits = portfirItems.filter((pf) => normSearch(pf.name).includes(q));
      const sortFn = (a, b) => {
        const aStarts = normSearch(a.name).startsWith(q) ? 0 : 1;
        const bStarts = normSearch(b.name).startsWith(q) ? 0 : 1;
        return aStarts - bStarts;
      };
      matches = [...catHits.sort(sortFn), ...pfHits.sort(sortFn)].slice(0, 28);
    }

    const effMode = selectedIng?.isPortfir ? 'raw' : weightMode;
    const previewMacros = selectedIng ? computeIngredientMacros(selectedIng, gramsInput, effMode) : { kcal: 0, p: 0, c: 0, f: 0 };
    const plateTotal = plateItems.reduce((acc, it) => ({
      kcal: acc.kcal + it.kcal, p: acc.p + it.p, c: acc.c + it.c, f: acc.f + it.f
    }), { kcal: 0, p: 0, c: 0, f: 0 });
    const autoName = plateItems.map((it) => `${it.name} (${it.grams}g)`).join(' + ');
    const favList = Array.isArray(APP.state.favoriteMeals) ? APP.state.favoriteMeals : [];
    const recentList = getRecentManualMeals(12);

    el.innerHTML = `
      <div class="section-head" style="margin-bottom:0">
        <div>
          <h2>Registar Refeição Manual</h2>
          <span class="muted" style="font-size:12px">Data: ${esc(formatDateChipPt(targetDate))} (${esc(targetDate)}) · ${(catalog.ingredients.length + portfirItems.length).toLocaleString('pt-PT')} alimentos PT</span>
        </div>
        <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
      </div>

      <div class="field">
        <label for="cm-slot">Refeição</label>
        <select id="cm-slot" class="input">
          ${['Almoço', 'Jantar', 'Pequeno-almoço', 'Lanche', 'Outro'].map((s) => `<option value="${s}" ${slotVal === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
      </div>

      <div class="subtabs" style="margin:0">
        <button class="subtab-btn ${mode === 'ingredients' ? 'active' : ''}" id="cm-tab-ing" type="button">🍗 Alimentos</button>
        <button class="subtab-btn ${mode === 'favs' ? 'active' : ''}" id="cm-tab-favs" type="button">★ Meus Pratos</button>
        <button class="subtab-btn ${mode === 'quick' ? 'active' : ''}" id="cm-tab-quick" type="button">⚡ Rótulo</button>
      </div>

      ${mode === 'ingredients' ? `
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;gap:6px;align-items:center">
            <input id="cm-search" class="input" type="search" placeholder="Pesquisar (ex: douradinhos, almondegas, arroz, frango)..." value="${esc(searchQ)}" />
            <button class="btn btn-secondary btn-sm" id="cm-scan-ean" type="button" title="Ler código de barras pela câmara" style="white-space:nowrap">📷 EAN</button>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span class="muted" style="font-size:12px;font-weight:600">Peso introduzido:</span>
            <button class="btn ${weightMode === 'cooked' ? 'btn-primary' : 'btn-outline'} btn-xs" id="cm-wm-cooked" type="button">Cozinhado (no prato)</button>
            <button class="btn ${weightMode === 'raw' ? 'btn-primary' : 'btn-outline'} btn-xs" id="cm-wm-raw" type="button">Cru / Seco</button>
          </div>
          <div class="ing-results">
            ${matches.length ? matches.map((ing) => {
              const isSel = selectedIng && selectedIng.id === ing.id;
              const sample = computeIngredientMacros(ing, 100, ing.isPortfir ? 'raw' : weightMode);
              return `
                <button class="ing-pick-btn ${isSel ? 'selected' : ''}" data-pick-ing="${esc(ing.id)}" type="button">
                  <span style="font-weight:600">${esc(ing.name)}${ing.isPortfir ? ' <span class="muted" style="font-size:10.5px;font-weight:500">(INSA)</span>' : ''}</span>
                  <span class="muted tabular" style="font-size:11.5px;white-space:nowrap">${sample.kcal} kcal · ${sample.p}g P /100g</span>
                </button>
              `;
            }).join('') : `<p class="muted" style="font-size:12.5px;padding:6px">Sem resultados para "${esc(searchQ)}". Usa <strong>📷 EAN</strong> ou o separador <strong>⚡ Rótulo</strong> acima.</p>`}
          </div>

          ${selectedIng ? `
            <div class="card-subtle" style="display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:13.5px">${esc(selectedIng.name)}</strong>
                <span class="tag tabular">${previewMacros.kcal} kcal · ${previewMacros.p}g P · ${previewMacros.c}g HC · ${previewMacros.f}g G</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <input id="cm-grams" class="input input-sm tabular" style="width:92px" type="number" min="1" max="1500" step="5" value="${gramsInput}" />
                <span class="muted" style="font-size:12px">g</span>
                ${[10, 100, 150, 200, 250].map((g) => `<button class="btn btn-outline btn-xs" data-preset-g="${g}" type="button">${g}g</button>`).join('')}
                <button class="btn btn-primary btn-xs" id="cm-add-ing" type="button" style="margin-left:auto">+ Juntar ao prato</button>
              </div>
            </div>
          ` : ''}

          <div class="plate-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <strong style="font-size:13px">O teu prato (${plateItems.length} ${plateItems.length === 1 ? 'item' : 'itens'})</strong>
              <span class="tag tabular">${plateTotal.kcal} kcal · ${plateTotal.p}g P</span>
            </div>
            ${plateItems.length ? plateItems.map((it, idx) => `
              <div class="plate-row">
                <div style="min-width:0;flex:1">
                  <div style="font-weight:600">${esc(it.name)} <span class="muted tabular">(${it.grams}g${it.isPortfir ? '' : (it.weightMode === 'cooked' ? ' coz.' : ' cru')})</span></div>
                  <div class="muted tabular" style="font-size:11.5px">${it.kcal} kcal · ${it.p}g P · ${it.c}g HC · ${it.f}g G</div>
                </div>
                <button class="btn btn-outline btn-xs" data-rm-plate="${idx}" type="button">✕</button>
              </div>
            `).join('') : `<p class="muted" style="font-size:12.5px">Escolhe os alimentos acima (ex: douradinhos, almôndegas, arroz, frango, azeite) e toca em <strong>+ Juntar ao prato</strong>.</p>`}
          </div>

          ${plateItems.length ? `
            <div class="field">
              <label for="cm-title">Nome da refeição (opcional)</label>
              <input id="cm-title" class="input" type="text" value="${esc(customTitle || autoName)}" />
            </div>
            <label class="extra-toggle" style="padding:7px 10px">
              <span class="extra-toggle-left">
                <input type="checkbox" id="cm-save-fav" ${saveAsFav ? 'checked' : ''} />
                <span>★ Guardar nos «Meus Pratos» para repetir em 1 toque</span>
              </span>
            </label>
            <button class="btn btn-primary btn-full" id="cm-save-plate" type="button">
              ✓ Registar Prato (${plateTotal.kcal} kcal · ${plateTotal.p}g P · ${plateTotal.c}g HC · ${plateTotal.f}g G)
            </button>
          ` : ''}
        </div>
      ` : mode === 'favs' ? `
        <div style="display:flex;flex-direction:column;gap:12px">
          <div>
            <strong style="font-size:13px;display:block;margin-bottom:6px">★ Favoritos (${favList.length})</strong>
            ${favList.length ? `
              <div class="check-list">
                ${favList.map((f, idx) => `
                  <div class="logged-item-row">
                    <div style="min-width:0;flex:1">
                      <div style="font-weight:700;font-size:13.5px">${esc(f.title)}</div>
                      <div class="muted tabular" style="font-size:12px">${f.kcal} kcal · ${f.p}g P · ${f.c}g HC · ${f.f}g G</div>
                    </div>
                    <div style="display:flex;gap:5px;flex-shrink:0">
                      <button class="btn btn-primary btn-xs" data-log-fav="${idx}" type="button">✓ Registar</button>
                      <button class="btn btn-outline btn-xs" data-del-fav="${idx}" type="button" title="Remover favorito">✕</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : `<p class="muted" style="font-size:12.5px">Ainda sem favoritos. Toca na estrela <strong>☆</strong> num prato recente abaixo ou marca «Guardar nos Meus Pratos» ao registar.</p>`}
          </div>

          <div>
            <strong style="font-size:13px;display:block;margin-bottom:6px">🕒 Recentes (últimos 14 dias)</strong>
            ${recentList.length ? `
              <div class="check-list">
                ${recentList.map((r, idx) => `
                  <div class="logged-item-row">
                    <div style="min-width:0;flex:1">
                      <div style="font-weight:700;font-size:13.5px">${esc(r.title)}</div>
                      <div class="muted tabular" style="font-size:12px">${r.kcal} kcal · ${r.p}g P · ${r.c}g HC · ${r.f}g G</div>
                    </div>
                    <div style="display:flex;gap:5px;flex-shrink:0">
                      <button class="btn btn-secondary btn-xs" data-log-recent="${idx}" type="button">✓ Repetir</button>
                      <button class="btn btn-outline btn-xs" data-star-recent="${idx}" type="button" title="Guardar nos favoritos">☆</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : `<p class="muted" style="font-size:12.5px">As tuas refeições dos últimos 14 dias aparecem aqui para poderes repetir em 1 toque.</p>`}
          </div>
        </div>
      ` : `
        <div style="display:flex;flex-direction:column;gap:10px">
          <div class="field">
            <label for="cm-q-title">O que comeste?</label>
            <input id="cm-q-title" class="input" type="text" placeholder="Ex: 5 Douradinhos + arroz / Almôndegas c/ massa / Rótulo caixa" />
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="cm-q-kcal">Calorias (kcal)</label>
              <input id="cm-q-kcal" class="input tabular" type="number" step="10" placeholder="Ex: 580" />
            </div>
            <div class="field">
              <label for="cm-q-p">Proteína (g)</label>
              <input id="cm-q-p" class="input tabular" type="number" step="1" placeholder="Ex: 32" />
            </div>
            <div class="field">
              <label for="cm-q-c">Hidratos (g, opcional)</label>
              <input id="cm-q-c" class="input tabular" type="number" step="1" placeholder="Ex: 60" />
            </div>
            <div class="field">
              <label for="cm-q-f">Gordura (g, opcional)</label>
              <input id="cm-q-f" class="input tabular" type="number" step="1" placeholder="Ex: 18" />
            </div>
          </div>
          <label class="extra-toggle" style="padding:7px 10px">
            <span class="extra-toggle-left">
              <input type="checkbox" id="cm-q-fav" ${saveAsFav ? 'checked' : ''} />
              <span>★ Guardar nos «Meus Pratos» para repetir em 1 toque</span>
            </span>
          </label>
          <button class="btn btn-primary btn-full" id="cm-save-quick" type="button">✓ Registar Refeição</button>
        </div>
      `}
    `;

    el.querySelector('#modal-close').onclick = closeModal;
    el.querySelector('#cm-slot').onchange = (e) => { slotVal = e.target.value; };
    el.querySelector('#cm-tab-ing').onclick = () => { mode = 'ingredients'; renderInner(el); };
    el.querySelector('#cm-tab-favs').onclick = () => { mode = 'favs'; renderInner(el); };
    el.querySelector('#cm-tab-quick').onclick = () => { mode = 'quick'; renderInner(el); };

    if (mode === 'ingredients') {
      const searchEl = el.querySelector('#cm-search');
      searchEl.oninput = (e) => {
        searchQ = e.target.value;
        renderInner(el);
        const again = el.querySelector('#cm-search');
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
      };
      const scanBtn = el.querySelector('#cm-scan-ean');
      if (scanBtn) {
        scanBtn.onclick = () => {
          openBarcodeScannerModal(async (ean) => {
            toast(`A consultar código ${ean}...`);
            try {
              const res = await lookupOpenFoodFactsEan(ean);
              if (!res.ok) {
                toast(res.error || 'Produto não encontrado no Open Food Facts.');
                openCustomMealModal(slotVal, targetDate);
                return;
              }
              const p = res.product;
              const newId = `ING_EAN_${p.ean}`;
              const prodObj = {
                id: newId, name: p.name, role: 'prepared',
                category: 'Pratos & Congelados PT', store: 'EAN',
                kcal: p.kcal, p: p.p, c: p.c, f: p.f, fiber: 0,
                yield_by_method: { ready: 1.0 }, default_method: 'ready',
                reheat_moisture_score: 0.85, contains_liquid_milk: false, liking: 'ok', bounds_raw_g: [100, 220]
              };
              if (!APP.state.customIngredients.some((x) => x.id === newId)) {
                APP.state.customIngredients.push(prodObj);
                await saveState();
              }
              allLookup.set(newId, prodObj);
              selectedIng = prodObj;
              gramsInput = 100;
              searchQ = p.name.split('(')[0].trim();
              toast(`✓ Encontrado: ${p.name} (${p.kcal} kcal/100g)`);
              openModal('', (mEl) => renderInner(mEl));
            } catch {
              toast('Sem ligação para consultar código EAN.');
            }
          });
        };
      }
      el.querySelector('#cm-wm-cooked').onclick = () => { weightMode = 'cooked'; renderInner(el); };
      el.querySelector('#cm-wm-raw').onclick = () => { weightMode = 'raw'; renderInner(el); };
      el.querySelectorAll('[data-pick-ing]').forEach((b) => {
        b.onclick = () => {
          selectedIng = allLookup.get(b.dataset.pickIng) || selectedIng;
          gramsInput = selectedIng.id.includes('AZEITE') ? 10 : 150;
          renderInner(el);
        };
      });
      const gEl = el.querySelector('#cm-grams');
      if (gEl) gEl.oninput = (e) => { gramsInput = Number(e.target.value) || 0; };
      el.querySelectorAll('[data-preset-g]').forEach((b) => {
        b.onclick = () => { gramsInput = Number(b.dataset.presetG); renderInner(el); };
      });
      const addBtn = el.querySelector('#cm-add-ing');
      if (addBtn && selectedIng) {
        addBtn.onclick = () => {
          const g = Number(el.querySelector('#cm-grams')?.value) || gramsInput;
          if (g <= 0) { toast('Introduz uma quantidade em gramas.'); return; }
          const calc = computeIngredientMacros(selectedIng, g, selectedIng.isPortfir ? 'raw' : weightMode);
          plateItems.push({
            id: selectedIng.id,
            name: selectedIng.name,
            grams: g,
            weightMode,
            isPortfir: !!selectedIng.isPortfir,
            kcal: calc.kcal, p: calc.p, c: calc.c, f: calc.f
          });
          customTitle = '';
          renderInner(el);
        };
      }
      el.querySelectorAll('[data-rm-plate]').forEach((b) => {
        b.onclick = () => {
          plateItems.splice(Number(b.dataset.rmPlate), 1);
          customTitle = '';
          renderInner(el);
        };
      });
      const titleEl = el.querySelector('#cm-title');
      if (titleEl) titleEl.oninput = (e) => { customTitle = e.target.value; };
      const favChk = el.querySelector('#cm-save-fav');
      if (favChk) favChk.onchange = (e) => { saveAsFav = e.target.checked; };
      const saveBtn = el.querySelector('#cm-save-plate');
      if (saveBtn) {
        saveBtn.onclick = async () => {
          const finalTitle = (el.querySelector('#cm-title')?.value || autoName).trim() || 'Prato manual';
          if (saveAsFav) {
            await addFavoriteMeal({ title: finalTitle, kcal: plateTotal.kcal, p: plateTotal.p, c: plateTotal.c, f: plateTotal.f });
          }
          await logMeal({
            refId: `custom_${Date.now()}`,
            slot: slotVal,
            title: finalTitle,
            kcal: plateTotal.kcal,
            p: plateTotal.p,
            c: plateTotal.c,
            f: plateTotal.f,
            proteinId: plateItems[0]?.id
          }, targetDate);
          closeModal();
        };
      }
    } else if (mode === 'favs') {
      el.querySelectorAll('[data-log-fav]').forEach((b) => {
        b.onclick = async () => {
          const f = favList[Number(b.dataset.logFav)];
          if (!f) return;
          await logMeal({ refId: `fav_${Date.now()}`, slot: slotVal, title: f.title, kcal: f.kcal, p: f.p, c: f.c, f: f.f }, targetDate);
          closeModal();
        };
      });
      el.querySelectorAll('[data-del-fav]').forEach((b) => {
        b.onclick = async () => {
          APP.state.favoriteMeals.splice(Number(b.dataset.delFav), 1);
          await saveState();
          renderInner(el);
        };
      });
      el.querySelectorAll('[data-log-recent]').forEach((b) => {
        b.onclick = async () => {
          const r = recentList[Number(b.dataset.logRecent)];
          if (!r) return;
          await logMeal({ refId: `rec_${Date.now()}`, slot: slotVal, title: r.title, kcal: r.kcal, p: r.p, c: r.c, f: r.f }, targetDate);
          closeModal();
        };
      });
      el.querySelectorAll('[data-star-recent]').forEach((b) => {
        b.onclick = async () => {
          const r = recentList[Number(b.dataset.starRecent)];
          if (!r) return;
          await addFavoriteMeal({ title: r.title, kcal: r.kcal, p: r.p, c: r.c, f: r.f });
          toast(`★ "${r.title}" guardado nos Favoritos!`);
          renderInner(el);
        };
      });
    } else {
      const qFav = el.querySelector('#cm-q-fav');
      if (qFav) qFav.onchange = (e) => { saveAsFav = e.target.checked; };
      el.querySelector('#cm-save-quick').onclick = async () => {
        const title = (el.querySelector('#cm-q-title').value || '').trim();
        const kcal = Math.round(Number(el.querySelector('#cm-q-kcal').value) || 0);
        const p = Math.round(Number(el.querySelector('#cm-q-p').value) || 0);
        const c = Math.round(Number(el.querySelector('#cm-q-c').value) || 0);
        const f = Math.round(Number(el.querySelector('#cm-q-f').value) || 0);
        if (!title || kcal <= 0) { toast('Indica o nome da refeição e as calorias.'); return; }
        if (saveAsFav) await addFavoriteMeal({ title, kcal, p, c, f });
        await logMeal({ refId: `quick_${Date.now()}`, slot: slotVal, title, kcal, p, c, f }, targetDate);
        closeModal();
      };
    }
  };

  openModal('', (el) => renderInner(el));
}

async function logMeal(meal, targetDate = getActiveDateIso()) {
  const d = targetDate || TODAY_ISO();
  if (!APP.state.mealsByDate[d]) APP.state.mealsByDate[d] = [];
  APP.state.mealsByDate[d].push({ ...meal, ts: new Date().toISOString() });
  if (meal.proteinId) {
    APP.state.mealHistory.unshift({ daysAgo: 1, proteinId: meal.proteinId, flavorId: meal.flavorId, carbId: meal.carbId });
    APP.state.mealHistory = APP.state.mealHistory.slice(0, 15);
  }
  await saveState();
  await queueAndTrySync('meal', { date: d, slot: meal.slot, title: meal.title, kcal: meal.kcal, p: meal.p, c: meal.c, f: meal.f });
  toast(`✓ Registado (${formatDateChipPt(d)}): ${meal.title} (${meal.kcal} kcal)`);
  render();
}

async function removeMealAt(dateStr, idx) {
  const list = APP.state.mealsByDate[dateStr];
  if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
  const [removed] = list.splice(idx, 1);
  await saveState();
  toast(`Removido: ${removed.title}`);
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

  // HOJE date switcher & live coach actions
  const activeDate = getActiveDateIso();
  const btnPrevDay = main.querySelector('#btn-prev-day');
  if (btnPrevDay) btnPrevDay.onclick = () => { APP.selectedDate = shiftIsoDate(activeDate, -1); render(); };
  const btnNextDay = main.querySelector('#btn-next-day');
  if (btnNextDay) btnNextDay.onclick = () => {
    const next = shiftIsoDate(activeDate, 1);
    APP.selectedDate = next >= TODAY_ISO() ? null : next;
    render();
  };
  const btnBackToday = main.querySelector('#btn-back-today');
  if (btnBackToday) btnBackToday.onclick = () => { APP.selectedDate = null; render(); };
  const inDate = main.querySelector('#in-active-date');
  if (inDate) inDate.onchange = (e) => {
    const v = e.target.value;
    if (v) { APP.selectedDate = v >= TODAY_ISO() ? null : v; render(); }
  };

  const btnCoachToday = main.querySelector('#btn-coach-today');
  if (btnCoachToday) btnCoachToday.onclick = () => { APP.selectedDate = null; render(); };
  const btnCoachKitchen = main.querySelector('#btn-coach-kitchen');
  if (btnCoachKitchen) btnCoachKitchen.onclick = () => { APP.tab = 'cozinha'; APP.kitchenSub = 'receitas'; APP.recipeCategory = 'jantar_almoco'; window.scrollTo(0, 0); render(); };
  const btnCoachTreino = main.querySelector('#btn-coach-treino');
  if (btnCoachTreino) btnCoachTreino.onclick = () => { APP.tab = 'treino'; window.scrollTo(0, 0); render(); };
  const btnCoachExpress = main.querySelector('#btn-coach-express');
  if (btnCoachExpress) {
    btnCoachExpress.onclick = async () => {
      APP.state.tiredMode = true;
      await saveState();
      APP.tab = 'treino';
      window.scrollTo(0, 0);
      render();
    };
  }
  const btnCoachProgresso = main.querySelector('#btn-coach-progresso');
  if (btnCoachProgresso) btnCoachProgresso.onclick = () => { APP.tab = 'progresso'; window.scrollTo(0, 0); render(); };
  const btnCoachRenpho = main.querySelector('#btn-coach-renpho');
  if (btnCoachRenpho) btnCoachRenpho.onclick = () => { APP.tab = 'progresso'; window.scrollTo(0, 0); render(); };
  const btnCoachRotina = main.querySelector('#btn-coach-rotina');
  if (btnCoachRotina) btnCoachRotina.onclick = () => { APP.tab = 'rotina'; window.scrollTo(0, 0); render(); };

  const btnCoachAi = main.querySelector('#btn-coach-ai');
  if (btnCoachAi) {
    btnCoachAi.onclick = async () => {
      const cfg = await getSyncConfig();
      const snap = APP.lastCoachSnapshot;
      if (!snap) return;
      btnCoachAi.disabled = true;
      btnCoachAi.textContent = 'A ler...';
      try {
        let res = null;
        if (cfg.localGeminiKey) {
          res = await generateLiveCoachWithGeminiDirect(cfg.localGeminiKey, snap);
        } else if (validateGasUrl(cfg.webAppUrl).ok) {
          res = await postGas('generateLiveCoach', { snapshot: snap }, 25000);
        }
        if (res && res.ok && res.briefing) {
          APP.aiCoachBriefing = res.briefing;
          APP.aiCoachSig = APP.lastCoachSig;
          toast('✨ Leitura do Coach atualizada com IA!');
          render();
        } else {
          toast('IA indisponível agora — mantida a leitura determinística ao vivo.');
          btnCoachAi.disabled = false;
          btnCoachAi.textContent = '✨ IA';
        }
      } catch {
        toast('Sem resposta da IA — mantida a leitura determinística ao vivo.');
        btnCoachAi.disabled = false;
        btnCoachAi.textContent = '✨ IA';
      }
    };
  }

  main.querySelectorAll('[data-manual-meal]').forEach((b) => {
    b.onclick = () => openCustomMealModal(b.dataset.manualMeal || 'Almoço', activeDate);
  });

  main.querySelectorAll('[data-del-meal]').forEach((b) => {
    b.onclick = () => removeMealAt(activeDate, Number(b.dataset.delMeal));
  });

  main.querySelectorAll('[data-water-delta]').forEach((b) => {
    b.onclick = async () => {
      const delta = Number(b.dataset.waterDelta) || 0;
      if (!APP.state.waterMlByDate) APP.state.waterMlByDate = {};
      const cur = Number(APP.state.waterMlByDate[activeDate]) || 0;
      APP.state.waterMlByDate[activeDate] = Math.max(0, Math.min(6000, cur + delta));
      await saveState();
      render();
    };
  });

  // HOJE staple toggle (tap ✓ Comi to add, tap ✓ Feito to undo)
  const staples = buildDailyStaples(APP.state.afternoonSnack);
  const stapleList = [staples.breakfast, staples.midMorning, staples.afternoon, staples.night];

  main.querySelectorAll('[data-staple]').forEach((btn) => {
    btn.onclick = async () => {
      const s = stapleList.find((x) => x.id === btn.dataset.staple);
      if (!s) return;
      const list = APP.state.mealsByDate[activeDate] || [];
      const existingIdx = list.findIndex((m) => m.refId === s.id);
      if (existingIdx >= 0) {
        await removeMealAt(activeDate, existingIdx);
      } else {
        await logMeal({ refId: s.id, slot: s.slot, title: s.title, kcal: s.kcal, p: s.p, c: s.c, f: s.f }, activeDate);
      }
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
  main.querySelectorAll('[data-rmode]').forEach((b) => { b.onclick = () => { APP.recipeMode = b.dataset.rmode; APP.recipePageLimit = 36; render(); }; });
  main.querySelectorAll('[data-rcat]').forEach((b) => { b.onclick = () => { APP.recipeCategory = b.dataset.rcat; APP.recipePageLimit = 36; render(); }; });

  const btnShowMore = main.querySelector('#btn-show-more-recipes');
  if (btnShowMore) btnShowMore.onclick = () => { APP.recipePageLimit += 40; render(); };

  const btnQuick = main.querySelector('#btn-toggle-quick');
  if (btnQuick) btnQuick.onclick = () => { APP.quickOnly = !APP.quickOnly; APP.recipePageLimit = 36; render(); };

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

  const btnAiRec = main.querySelector('#btn-ai-recipe');
  if (btnAiRec) btnAiRec.onclick = () => generateRecipeInsideApp(btnAiRec);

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

  const btnEanScan = main.querySelector('#btn-ean-scan');
  if (btnEanScan) {
    btnEanScan.onclick = () => openBarcodeScannerModal((code) => {
      const inp = main.querySelector('#ean-input');
      if (inp) {
        inp.value = code;
        main.querySelector('#btn-ean-lookup')?.click();
      }
    });
  }

  const insaInput = main.querySelector('#insa-search');
  if (insaInput) {
    insaInput.oninput = () => {
      const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const q = norm(insaInput.value.trim());
      const box = main.querySelector('#insa-results');
      if (q.length < 2) { box.innerHTML = ''; return; }
      const hits = APP.portfir.foods.filter((f) => norm(f.name).includes(q)).slice(0, 12);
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

  // SAFE PREVIEW ONLY: never mutates APP.state.queueIndex!
  main.querySelectorAll('[data-peek-day]').forEach((b) => {
    b.onclick = () => {
      const idx = Number(b.dataset.peekDay);
      const realIdx = (((Number(APP.state.queueIndex) || 0) % 4) + 4) % 4;
      APP.workoutPreviewIdx = idx === realIdx ? null : idx;
      render();
    };
  });
  const btnReturnReal = main.querySelector('#btn-return-real-day');
  if (btnReturnReal) btnReturnReal.onclick = () => { APP.workoutPreviewIdx = null; render(); };

  const btnSetReal = main.querySelector('#btn-set-real-day');
  if (btnSetReal) {
    btnSetReal.onclick = async () => {
      const idx = Number(btnSetReal.dataset.setIdx);
      if (Number.isFinite(idx) && idx >= 0 && idx < 4) {
        APP.state.queueIndex = idx;
        APP.workoutPreviewIdx = null;
        await saveState();
        toast(`📌 Próximo treino real definido para ${QUEUE_SHORT_LABELS[idx]} (nenhum dado perdido).`);
        render();
      }
    };
  }

  main.querySelectorAll('[data-draft-key]').forEach((inp) => {
    inp.oninput = () => {
      const k = inp.dataset.draftKey;
      const f = inp.dataset.draftField;
      if (!APP.state.workoutDrafts) APP.state.workoutDrafts = {};
      if (!APP.state.workoutDrafts[k]) APP.state.workoutDrafts[k] = {};
      APP.state.workoutDrafts[k][f] = inp.value;
      saveState();
    };
  });

  const btnRotQ = main.querySelector('#btn-rotate-queue-preview');
  if (btnRotQ) {
    btnRotQ.onclick = () => {
      const realIdx = (((Number(APP.state.queueIndex) || 0) % 4) + 4) % 4;
      const cur = APP.workoutPreviewIdx !== null ? APP.workoutPreviewIdx : realIdx;
      const next = (cur + 1) % 4;
      APP.workoutPreviewIdx = next === realIdx ? null : next;
      render();
    };
  }

  main.querySelectorAll('[data-demo-ex]').forEach((b) => {
    b.onclick = () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.demoEx)];
      if (ex) openExerciseDemoModal(ex);
    };
  });

  main.querySelectorAll('[data-swap-ex]').forEach((b) => {
    b.onclick = () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.swapEx)];
      if (ex) openSwapExerciseModal(ex);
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

  main.querySelectorAll('[data-del-set]').forEach((b) => {
    b.onclick = async () => {
      const ex = APP._currentSession?.exercises[Number(b.dataset.delSet)];
      const sIdx = Number(b.dataset.setIdx);
      if (!ex) return;
      const todayStr = TODAY_ISO();
      APP.state.exerciseHistory = normalizeExerciseHistory(APP.state.exerciseHistory);
      const list = APP.state.exerciseHistory[ex.id] || [];
      const todayWorkingIndices = [];
      list.forEach((s, i) => {
        if (s.date === todayStr && !s.isWarmup) todayWorkingIndices.push(i);
      });
      if (todayWorkingIndices[sIdx] !== undefined) {
        list.splice(todayWorkingIndices[sIdx], 1);
        await saveState();
        toast(`Série S${sIdx + 1} desmarcada.`);
      } else if (sIdx >= ex.sets) {
        const key = `${todayStr}:${ex.id}`;
        if (APP.state.extraSetsByDate && APP.state.extraSetsByDate[key] > 0) {
          APP.state.extraSetsByDate[key] -= 1;
          await saveState();
          toast('Série extra removida.');
        }
      }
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
      const sessKey = APP._currentSession?.sessionKey || '';

      // Normalize legacy history on write so everything stays clean
      APP.state.exerciseHistory = normalizeExerciseHistory(APP.state.exerciseHistory);
      if (!APP.state.exerciseHistory[ex.id]) APP.state.exerciseHistory[ex.id] = [];
      const prevWorking = APP.state.exerciseHistory[ex.id].filter((s) => !s.isWarmup && Number(s.reps) > 0);
      const prevBest = prevWorking.length ? Math.max(...prevWorking.map((s) => computeEpleyE1rm(s.kg, s.reps))) : 0;
      const newE1rm = computeEpleyE1rm(kg, reps);

      const todayWorkingIndices = [];
      APP.state.exerciseHistory[ex.id].forEach((s, i) => {
        if (s.date === todayStr && !s.isWarmup) todayWorkingIndices.push(i);
      });
      const entry = { kg, reps, date: todayStr, setNum: sIdx + 1, sessionKey: sessKey, isWarmup: false };
      if (todayWorkingIndices[sIdx] !== undefined) {
        APP.state.exerciseHistory[ex.id][todayWorkingIndices[sIdx]] = entry;
      } else {
        APP.state.exerciseHistory[ex.id].push(entry);
      }
      APP.state.exerciseHistory[ex.id] = APP.state.exerciseHistory[ex.id].slice(-100);
      if (APP.state.workoutDrafts) delete APP.state.workoutDrafts[`${todayStr}:${ex.id}:${sIdx}`];
      await saveState();
      await queueAndTrySync('workout_set', {
        date: todayStr,
        sessionKey: APP._currentSession.sessionKey,
        exerciseId: ex.id,
        setNum: sIdx + 1,
        kg, reps, rir: ex.rir, scarDiscomfort: 0
      });
      const todayCountAfter = APP.state.exerciseHistory[ex.id].filter((s) => s.date === todayStr && !s.isWarmup).length;
      const extraCount = (APP.state.extraSetsByDate || {})[`${todayStr}:${ex.id}`] || 0;
      const targetSetsToday = ex.sets + extraCount;
      const setLabel = ex.bodyweight && kg === 0 ? `Peso Corporal × ${reps}` : (ex.bodyweight && kg > 0 ? `PC +${kg} kg × ${reps}` : `${kg} kg × ${reps}`);
      const prTxt = prevBest > 0 && newE1rm > prevBest ? ` · 🏆 Novo recorde (${setLabel})!` : '';

      if (todayCountAfter >= targetSetsToday) {
        stopRestTimer();
        toast(`✅ Exercício concluído hoje (${todayCountAfter}/${targetSetsToday})!${prTxt}`);
      } else {
        startRestTimer(ex.rest_s);
        toast(`Série ${sIdx + 1} guardada: ${setLabel}${prTxt}`);
      }
      render();
    };
  });

  const btnFinishW = main.querySelector('#btn-finish-workout');
  if (btnFinishW) {
    btnFinishW.onclick = async () => {
      const disc = Number(main.querySelector('#scar-discomfort-sel').value) || 0;
      const curWeek = getIsoWeekKey();
      const orderKeys = APP.program.queue_order;
      const doneKey = APP._currentSession?.sessionKey || orderKeys[APP.state.queueIndex % 4];

      if (!Array.isArray(APP.state.weeklyWorkoutLog)) APP.state.weeklyWorkoutLog = [];
      APP.state.weeklyWorkoutLog.push({ date: TODAY_ISO(), weekKey: curWeek, sessionKey: doneKey });
      APP.state.weeklyWorkoutLog = APP.state.weeklyWorkoutLog.slice(-60);

      const doneThisWeek = new Set(
        APP.state.weeklyWorkoutLog.filter((w) => w.weekKey === curWeek).map((w) => w.sessionKey)
      );

      // Advance real queue to next uncompleted workout in order, or reset cleanly to Upper A (0) when 4/4 done
      const doneIdx = Math.max(0, orderKeys.indexOf(doneKey));
      let nextIdx = (doneIdx + 1) % 4;
      if (doneThisWeek.size >= 4) {
        nextIdx = 0;
      } else {
        for (let step = 1; step <= 4; step++) {
          const cand = (doneIdx + step) % 4;
          if (!doneThisWeek.has(orderKeys[cand])) {
            nextIdx = cand;
            break;
          }
        }
      }

      APP.state.queueIndex = nextIdx;
      APP.state.lastScarDiscomfort = disc;
      APP.workoutPreviewIdx = null;
      APP.state.workoutSessionsCompleted = (APP.state.workoutSessionsCompleted || 0) + 1;
      if (APP.state.workoutSessionsCompleted > 0 && APP.state.workoutSessionsCompleted % 20 === 0) {
        APP.state.trainingBlock = APP.state.trainingBlock === 1 ? 2 : 1;
      }
      await saveState();
      await queueAndTrySync('queue_advance', { nextQueueIndex: APP.state.queueIndex, date: TODAY_ISO(), scarDiscomfort: disc });
      stopRestTimer();
      if (disc > 0) {
        toast('Treino fechado. Atenção ao desconforto na cicatriz — evita esse exercício e confirma com o médico!');
      } else if (doneThisWeek.size >= 4) {
        toast('🏆 Semana concluída (4/4 treinos)! Próximo ciclo começa no Upper A.');
      } else {
        toast(`✓ Treino concluído (${doneThisWeek.size}/4 esta semana)! Próximo: ${QUEUE_SHORT_LABELS[nextIdx]}.`);
      }
      render();
    };
  }

  // PROGRESSO events
  const recalibrateFromWeights = () => {
    if (!APP.state.weights.length) return null;
    const init = initialTargetsFromRenpho(APP.state.weights, { heightCm: 165, age: 31, sex: 'male', pal: 1.50, deficitKcal: 350 });
    APP.state.targetKcal = init.targetKcal;
    APP.state.tdeeEst = init.tdeeEst;
    APP.state.ffmKg = init.ffmKg;
    APP.state.proteinG = init.proteinG;
    APP.state.proteinLowFloorG = init.proteinLowAppetiteFloorG;
    APP.state.fatG = init.fatG;
    APP.state.carbsG = init.carbsG;
    APP.state.blendRule = init.blendRule;
    return init;
  };

  const csvInput = main.querySelector('#renpho-csv-input');
  if (csvInput) {
    csvInput.onchange = async (ev) => {
      const files = Array.from(ev.target.files || []);
      if (!files.length) return;
      const incomingAll = [];
      const texts = [];
      for (const file of files) {
        const text = await file.text();
        texts.push(text);
        const rows = parseRenphoCsv(text);
        incomingAll.push(...rows);
      }
      if (!incomingAll.length) {
        toast('Não foi possível ler medições desse CSV. Verifica se exportaste da app RENPHO Health.');
        return;
      }
      const res = mergeWeightHistory(APP.state.weights, incomingAll);
      APP.state.weights = res.merged;
      const init = recalibrateFromWeights();
      await saveState();
      const cfg = await getSyncConfig();
      if (cfg.webAppUrl && cfg.appToken && validateGasUrl(cfg.webAppUrl).ok && navigator.onLine) {
        for (const t of texts) {
          postGas('importRenphoCsv', { csvText: t }).catch(() => {});
        }
      }
      const parts = [];
      if (res.added) parts.push(`+${res.added} nova${res.added === 1 ? '' : 's'}`);
      if (res.updated) parts.push(`${res.updated} enriquecida${res.updated === 1 ? '' : 's'}`);
      if (!parts.length) parts.push(`${res.skipped} já existente${res.skipped === 1 ? '' : 's'}`);
      toast(`✓ RENPHO unido (${parts.join(', ')}) · Total: ${res.merged.length} dias · Meta: ${init?.targetKcal || APP.state.targetKcal} kcal.`);
      ev.target.value = '';
      render();
    };
  }

  const btnApplyBc = main.querySelector('#btn-apply-bc-adjust');
  if (btnApplyBc) {
    btnApplyBc.onclick = async () => {
      const nextKcal = Number(btnApplyBc.dataset.nextKcal);
      if (!Number.isFinite(nextKcal) || nextKcal < 1500) return;
      APP.state.targetKcal = nextKcal;
      APP.state.fatG = Math.max(45, Math.round((nextKcal * 0.25) / 9));
      APP.state.carbsG = Math.max(80, Math.round((nextKcal - APP.state.proteinG * 4 - APP.state.fatG * 9) / 4));
      await saveState();
      toast(`✓ Meta ajustada para ${nextKcal} kcal (${APP.state.proteinG}g P · ${APP.state.carbsG}g HC · ${APP.state.fatG}g G).`);
      render();
    };
  }

  main.querySelectorAll('[data-del-weight]').forEach((b) => {
    b.onclick = async () => {
      const d = b.dataset.delWeight;
      APP.state.weights = APP.state.weights.filter((w) => w.date !== d);
      if (APP.state.weights.length) recalibrateFromWeights();
      await saveState();
      toast(`Pesagem de ${d} removida.`);
      render();
    };
  });

  const btnLogWaist = main.querySelector('#btn-log-waist-only');
  if (btnLogWaist) {
    btnLogWaist.onclick = async () => {
      const waistCm = parseFloat(main.querySelector('#in-waist').value);
      if (!waistCm || waistCm < 45 || waistCm > 180) { toast('Introduz uma medida de cintura válida (cm).'); return; }
      const sorted = [...APP.state.weights].sort((a, b) => (a.day || 0) - (b.day || 0));
      const latestW = sorted.length ? sorted[sorted.length - 1] : { kg: 69.0 };
      const d = TODAY_ISO();
      const [y, m, dd] = d.split('-').map(Number);
      const todayExisting = APP.state.weights.find((w) => w.date === d);
      const row = {
        date: d,
        day: Math.floor(Date.UTC(y, m - 1, dd) / 86400000),
        kg: todayExisting?.kg || latestW.kg || 69.0,
        bfPct: todayExisting?.bfPct ?? null,
        waistCm: Number(waistCm.toFixed(1)),
        source: 'pwa'
      };
      APP.state.weights = mergeWeightHistory(APP.state.weights, [row]).merged;
      await saveState();
      await queueAndTrySync('weight', row);
      toast(`✓ Cintura guardada: ${waistCm} cm (WHtR ${(waistCm / 165).toFixed(2)})`);
      render();
    };
  }

  const btnLogW = main.querySelector('#btn-log-weight');
  if (btnLogW) {
    btnLogW.onclick = async () => {
      const kg = parseFloat(main.querySelector('#in-weight').value);
      const bfPct = parseFloat(main.querySelector('#in-bf').value) || null;
      const waistCm = parseFloat(main.querySelector('#in-waist').value) || null;
      if (!kg || kg < 35 || kg > 220) { toast('Introduz um peso válido.'); return; }
      const d = TODAY_ISO();
      const [y, m, dd] = d.split('-').map(Number);
      const row = { date: d, day: Math.floor(Date.UTC(y, m - 1, dd) / 86400000), kg, bfPct, waistCm, source: 'pwa' };
      const res = mergeWeightHistory(APP.state.weights, [row]);
      APP.state.weights = res.merged;
      recalibrateFromWeights();
      await saveState();
      await queueAndTrySync('weight', row);
      toast(`✓ Registo guardado (${kg} kg${waistCm ? ` · ${waistCm} cm cintura` : ''}) sem apagar histórico.`);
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
      toast('Check-in guardado!');
      render();
    };
  }

  const btnStarQuote = main.querySelector('#btn-star-quote');
  if (btnStarQuote) {
    btnStarQuote.onclick = async () => {
      const q = QUOTES[APP.quoteIndex % QUOTES.length];
      const cur = Array.isArray(APP.state.favoriteQuoteIds) ? [...APP.state.favoriteQuoteIds] : [];
      if (cur.includes(q.id)) {
        APP.state.favoriteQuoteIds = cur.filter((id) => id !== q.id);
        toast('Removida das citações favoritas.');
      } else {
        cur.push(q.id);
        APP.state.favoriteQuoteIds = cur;
        toast('⭐ Citação guardada nas Favoritas!');
      }
      await saveState();
      render();
    };
  }

  const btnViewFavQuotes = main.querySelector('#btn-view-fav-quotes');
  if (btnViewFavQuotes) {
    btnViewFavQuotes.onclick = () => openFavoriteQuotesModal();
  }

  const btnQuote = main.querySelector('#btn-next-quote');
  if (btnQuote) {
    btnQuote.onclick = () => {
      let next = Math.floor(Math.random() * QUOTES.length);
      if (next === APP.quoteIndex && QUOTES.length > 1) next = (next + 1) % QUOTES.length;
      APP.quoteIndex = next;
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

  const btnSugIfThen = main.querySelector('#btn-suggest-ifthen');
  if (btnSugIfThen) {
    btnSugIfThen.onclick = async () => {
      const cards = normalizeIfThenCards(APP.state.ifThenCards);
      const nextText = SUGGESTED_IF_THEN[APP.ifThenSuggestIdx % SUGGESTED_IF_THEN.length];
      APP.ifThenSuggestIdx++;
      if (!cards.some((c) => c.text === nextText)) {
        cards.push({ id: `it_sug_${Date.now()}`, text: nextText, doneDates: [] });
        APP.state.ifThenCards = cards;
        await saveState();
        toast('Novo cartão sugerido adicionado!');
        render();
      } else {
        toast('Já tens esse cartão ativo — toca novamente para outra sugestão.');
      }
    };
  }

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
      const localGeminiKey = main.querySelector('#cfg-gemini-key').value.trim();
      const scarOverride = main.querySelector('#cfg-scar-override').value;

      APP._syncCfg = { webAppUrl, appToken, localGeminiKey };
      await kvSet('sync_config', APP._syncCfg);
      APP.state.scarOverride = scarOverride;
      await saveState();
      await updateSyncBadge();

      if (webAppUrl && !validateGasUrl(webAppUrl).ok) {
        toast('⚠️ Atenção: colaste o link do Editor! Precisas do URL /exec da Aplicação Web.');
      } else {
        await queueAndTrySync('scar_override', { override: scarOverride });
        toast('Definições guardadas! Toca em "Sincronizar agora" para testar.');
      }
      render();
    };
  }

  const btnPull = main.querySelector('#btn-pull-sheet');
  if (btnPull) btnPull.onclick = () => doFullSync();

  const btnRunNightly = main.querySelector('#btn-run-nightly');
  if (btnRunNightly) {
    btnRunNightly.onclick = async () => {
      const cfg = await getSyncConfig();
      const check = validateGasUrl(cfg.webAppUrl);
      if (!check.ok) {
        toast(`⚠️ ${check.msg}`);
        return;
      }
      btnRunNightly.disabled = true;
      btnRunNightly.textContent = 'A correr motor...';
      try {
        const res = await postGas('runNightlyNow', {}, 30000);
        if (res && res.ok) {
          toast('✓ Motor executado com sucesso! A atualizar nota...');
          await doFullSync();
        } else {
          toast(res?.detail || `Erro no motor: ${res?.error}`);
        }
      } finally {
        btnRunNightly.disabled = false;
        btnRunNightly.textContent = '⚡ Testar Motor';
      }
    };
  }

  const btnForceUpdate = main.querySelector('#btn-force-update');
  if (btnForceUpdate) {
    btnForceUpdate.onclick = async () => {
      btnForceUpdate.disabled = true;
      btnForceUpdate.textContent = 'A atualizar...';
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch { /* ignore */ }
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    };
  }
}

async function doFullSync() {
  const cfg = await getSyncConfig();
  if (!cfg.webAppUrl || !cfg.appToken) {
    toast('Cola o URL /exec da Aplicação Web e o APP_TOKEN na aba Rotina.');
    return;
  }
  const check = validateGasUrl(cfg.webAppUrl);
  if (!check.ok) {
    toast(`⚠️ ${check.msg}`);
    return;
  }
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
      APP.state.weights = mergeWeightHistory(APP.state.weights, boot.weights.map((w) => ({ ...w, source: 'sheet' }))).merged;
    }
    // Restore & merge workout sets from Google Sheet Treinos tab (lossless across devices/updates!)
    if (boot.exerciseHistory && typeof boot.exerciseHistory === 'object') {
      const localNorm = normalizeExerciseHistory(APP.state.exerciseHistory);
      const remoteNorm = normalizeExerciseHistory(boot.exerciseHistory);
      for (const [exId, sets] of Object.entries(remoteNorm)) {
        const cur = localNorm[exId] ? [...localNorm[exId]] : [];
        const seen = new Set(cur.map((s) => `${s.date}|${s.setNum || 0}|${s.kg}|${s.reps}`));
        for (const rs of sets || []) {
          const sig = `${rs.date}|${rs.setNum || 0}|${rs.kg}|${rs.reps}`;
          if (!seen.has(sig)) {
            cur.push(rs);
            seen.add(sig);
          }
        }
        cur.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.setNum || 0) - (b.setNum || 0));
        localNorm[exId] = cur.slice(-80);
      }
      APP.state.exerciseHistory = localNorm;
    }
    if (Array.isArray(boot.weeklyWorkoutLog) && boot.weeklyWorkoutLog.length) {
      const curLog = Array.isArray(APP.state.weeklyWorkoutLog) ? [...APP.state.weeklyWorkoutLog] : [];
      const seenWk = new Set(curLog.map((w) => `${w.date}|${w.sessionKey}`));
      for (const rw of boot.weeklyWorkoutLog) {
        const sig = `${rw.date}|${rw.sessionKey}`;
        if (rw.date && rw.sessionKey && !seenWk.has(sig)) {
          curLog.push(rw);
          seenWk.add(sig);
        }
      }
      curLog.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      APP.state.weeklyWorkoutLog = curLog.slice(-60);
    }
    if (Array.isArray(boot.meals) && boot.meals.length) {
      if (!APP.state.mealsByDate) APP.state.mealsByDate = {};
      for (const rm of boot.meals) {
        if (!rm.date || !rm.title) continue;
        if (!APP.state.mealsByDate[rm.date]) APP.state.mealsByDate[rm.date] = [];
        const exists = APP.state.mealsByDate[rm.date].some((m) => m.title === rm.title && Math.abs((m.kcal || 0) - (rm.kcal || 0)) <= 2);
        if (!exists) {
          APP.state.mealsByDate[rm.date].push({
            id: `sheet_${rm.date}_${APP.state.mealsByDate[rm.date].length}`,
            slot: rm.slot || 'refeicao',
            title: rm.title,
            kcal: rm.kcal,
            p: rm.proteinG || rm.p || 0,
            c: rm.carbsG || rm.c || 0,
            f: rm.fatG || rm.f || 0,
            proteinG: rm.proteinG || rm.p || 0,
            carbsG: rm.carbsG || rm.c || 0,
            fatG: rm.fatG || rm.f || 0,
            fiberG: rm.fiberG || 0
          });
        }
      }
    }
    await saveState();
    await updateSyncBadge();
    toast(`✓ Sincronizado com o Google Sheet! (${flush.flushed || 0} enviados · histórico restaurado)`);
    render();
  } else {
    toast(boot?.detail || `Erro de sincronização: ${boot?.error}`);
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
        exerciseHistory: normalizeExerciseHistory(savedState.exerciseHistory),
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

  let swReg = null;
  window.addEventListener('online', async () => { await flushOutbox(); await updateSyncBadge(); swReg?.update?.().catch(() => {}); });
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden) {
      await flushOutbox();
      await updateSyncBadge();
      swReg?.update?.().catch(() => {});
    }
  });

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !swReloading) {
        swReloading = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg) => {
        swReg = reg;
        reg.update().catch(() => {});
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'TRIGGER_FLUSH') flushOutbox(); });
  }

  await updateSyncBadge();
  render();
}

init();
