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
} from './engine.js?v=4.9.4';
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
} from './api.js?v=4.9.4';

const APP_VERSION = '4.9.4';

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

const DEFAULT_STAPLE_PREFS = {
  tarde: { paoQty: 1, fiambreSlices: 1, queijoSlices: 1 },
  manha: { yogurts: 1, cookiePacks: 1 }
};

const STAPLE_PAO_STEPS = [0.5, 1, 1.5];
const STAPLE_COOKIE_STEPS = [0, 0.5, 1, 1.5, 2];

function fmtQtyPt(n) {
  return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
}

function snapToAllowed(val, allowed, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  let best = allowed[0];
  let bestDiff = Math.abs(n - best);
  for (const a of allowed) {
    const diff = Math.abs(n - a);
    if (diff < bestDiff) { best = a; bestDiff = diff; }
  }
  return best;
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeStaplePrefs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const t = src.tarde && typeof src.tarde === 'object' ? src.tarde : {};
  const m = src.manha && typeof src.manha === 'object' ? src.manha : {};
  const manhaYog = clampInt(m.yogurts, 0, 2, DEFAULT_STAPLE_PREFS.manha.yogurts);
  const manhaCookies = snapToAllowed(m.cookiePacks, STAPLE_COOKIE_STEPS, DEFAULT_STAPLE_PREFS.manha.cookiePacks);
  const bothZero = manhaYog === 0 && manhaCookies === 0;
  return {
    tarde: {
      paoQty: snapToAllowed(t.paoQty, STAPLE_PAO_STEPS, DEFAULT_STAPLE_PREFS.tarde.paoQty),
      fiambreSlices: clampInt(t.fiambreSlices, 0, 6, DEFAULT_STAPLE_PREFS.tarde.fiambreSlices),
      queijoSlices: clampInt(t.queijoSlices, 0, 4, DEFAULT_STAPLE_PREFS.tarde.queijoSlices)
    },
    manha: {
      yogurts: bothZero ? DEFAULT_STAPLE_PREFS.manha.yogurts : manhaYog,
      cookiePacks: bothZero ? DEFAULT_STAPLE_PREFS.manha.cookiePacks : manhaCookies
    }
  };
}

function computeTardeStaple(tardePrefs) {
  const paoQty = snapToAllowed(tardePrefs?.paoQty, STAPLE_PAO_STEPS, DEFAULT_STAPLE_PREFS.tarde.paoQty);
  const fiambreSlices = clampInt(tardePrefs?.fiambreSlices, 0, 6, DEFAULT_STAPLE_PREFS.tarde.fiambreSlices);
  const queijoSlices = clampInt(tardePrefs?.queijoSlices, 0, 4, DEFAULT_STAPLE_PREFS.tarde.queijoSlices);

  // Exact unit values from data/pt_products.json:
  // 1 pão mistura (70 g): 185.5 kcal, 6.02P, 36.4C, 1.26G, 2.94 fib
  // 1 fatia fiambre peru (15 g): 15.3 kcal, 2.78P, 0.27C, 0.33G
  // 1 fatia queijo flamengo light (20 g): 49.6 kcal, 6.00P, 0.10C, 2.80G
  const kcal = Math.round(paoQty * 185.5 + fiambreSlices * 15.3 + queijoSlices * 49.6);
  const p = Math.round(paoQty * 6.02 + fiambreSlices * 2.78 + queijoSlices * 6.00);
  const c = Math.round(paoQty * 36.4 + fiambreSlices * 0.27 + queijoSlices * 0.10);
  const f = Math.round(paoQty * 1.26 + fiambreSlices * 0.33 + queijoSlices * 2.80);
  const fiberG = Math.round(paoQty * 2.94 * 10) / 10;

  const paoG = Math.round(paoQty * 70);
  const parts = [`${fmtQtyPt(paoQty)} pão de mistura (${paoG} g)`];
  if (fiambreSlices > 0) parts.push(`${fiambreSlices} ${fiambreSlices === 1 ? 'fatia' : 'fatias'} fiambre peru`);
  if (queijoSlices > 0) parts.push(`${queijoSlices} ${queijoSlices === 1 ? 'fatia' : 'fatias'} queijo light`);

  let title = 'Pão de mistura simples';
  if (fiambreSlices > 0 && queijoSlices > 0) title = 'Pão de mistura com fiambre e queijo light';
  else if (fiambreSlices > 0) title = 'Pão de mistura com fiambre de peru';
  else if (queijoSlices > 0) title = 'Pão de mistura com queijo light';

  return {
    id: 'stp_tarde',
    slot: 'Lanche da tarde',
    title,
    sub: parts.join(' + '),
    kcal,
    p,
    c,
    f,
    fiberG,
    swappable: true,
    editableMeal: true,
    kitchenCat: 'lanche_pre_treino',
    adjustableKey: 'tarde'
  };
}

function computeManhaStaple(manhaPrefs, { allowZero = false } = {}) {
  let yogurts = clampInt(manhaPrefs?.yogurts, 0, 2, DEFAULT_STAPLE_PREFS.manha.yogurts);
  let cookiePacks = snapToAllowed(manhaPrefs?.cookiePacks, STAPLE_COOKIE_STEPS, DEFAULT_STAPLE_PREFS.manha.cookiePacks);
  if (!allowZero && yogurts === 0 && cookiePacks === 0) {
    yogurts = DEFAULT_STAPLE_PREFS.manha.yogurts;
    cookiePacks = DEFAULT_STAPLE_PREFS.manha.cookiePacks;
  }

  // 1 Iogurte +Proteínas (120 g): 82 kcal, 12P, 6C, 1G
  // 1 pac 4 bolachas aveia (~44 g): 190 kcal, 3P, 27C, 8G
  // Default 1+1 = 272 kcal · 15P · 33HC · 9G
  const kcal = Math.round(yogurts * 82 + cookiePacks * 190);
  const p = Math.round(yogurts * 12 + cookiePacks * 3);
  const c = Math.round(yogurts * 6 + cookiePacks * 27);
  const f = Math.round(yogurts * 1 + cookiePacks * 8);

  const subParts = [];
  if (yogurts === 1) subParts.push('120 g +Proteínas');
  else if (yogurts > 1) subParts.push(`${yogurts}× Iogurte +Proteínas (${yogurts * 120} g)`);
  if (cookiePacks > 0) {
    const cookiesN = Math.round(cookiePacks * 4);
    const cookiesG = Math.round(cookiePacks * 44);
    subParts.push(`${fmtQtyPt(cookiePacks)} ${cookiePacks === 1 ? 'pacote' : 'pacotes'} (${cookiesN} bolachas ~${cookiesG} g)`);
  }

  const titleParts = [];
  if (yogurts > 0) titleParts.push(yogurts === 1 ? 'Iogurte +Proteínas' : `${yogurts}× Iogurte +Proteínas`);
  if (cookiePacks > 0) titleParts.push(`${fmtQtyPt(cookiePacks)} ${cookiePacks === 1 ? 'pacote' : 'pacotes'} bolachas de aveia`);

  return {
    id: 'stp_manha',
    slot: 'Meio da manhã',
    title: titleParts.length ? titleParts.join(' + ') : 'Sem lanche da manhã',
    sub: subParts.length ? subParts.join(' + ') : 'Escolhe pelo menos 1 item',
    kcal,
    p,
    c,
    f,
    fiberG: Math.round(cookiePacks * 3.5 * 10) / 10,
    editableMeal: true,
    kitchenCat: 'lanche_pre_treino',
    adjustableKey: 'manha'
  };
}

function buildDailyStaples(afternoonMode = 'pao', staplePrefs = APP?.state?.staplePrefs) {
  const prefs = normalizeStaplePrefs(staplePrefs);
  const afternoon = afternoonMode === 'iogurte'
    ? {
        id: 'stp_tarde',
        slot: 'Lanche da tarde',
        title: 'Fruta + Skyr / Iogurte Grego Ligeiro',
        sub: '1 fruta da época + 150 g Skyr ou Grego Ligeiro',
        kcal: 175,
        p: 13,
        c: 24,
        f: 2,
        fiberG: 3,
        swappable: true,
        editableMeal: true,
        kitchenCat: 'lanche_pre_treino',
        adjustableKey: null
      }
    : computeTardeStaple(prefs.tarde);

  return {
    breakfast: {
      id: 'stp_batido',
      slot: 'Pequeno-almoço',
      title: 'Batido matinal',
      sub: '30 g Whey + 1 banana + 36 g aveia + 250 ml água natural',
      kcal: 335,
      p: 30,
      c: 46,
      f: 4,
      fiberG: 6,
      editableMeal: true,
      kitchenCat: 'pequeno_almoco',
      adjustableKey: null
    },
    midMorning: computeManhaStaple(prefs.manha),
    afternoon,
    night: {
      id: 'stp_creatina',
      slot: 'Noite',
      title: 'Creatina 5 g + Água ≥1,5 L (Stanley)',
      sub: '5 g num copo de água à noite',
      kcal: 0,
      p: 0,
      c: 0,
      f: 0,
      editableMeal: false,
      kitchenCat: null,
      adjustableKey: null
    }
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
  staplePrefs: {
    tarde: { paoQty: 1, fiambreSlices: 1, queijoSlices: 1 },
    manha: { yogurts: 1, cookiePacks: 1 }
  },
  todayAutoSteps: null,
  favoriteQuoteIds: [],
  coachNote: '',
  pantryIds: [],
  customIngredients: [],
  mealsByDate: {},
  mealHistory: [],
  favoriteMeals: [],
  waterMlByDate: {},
  waistByDate: {},
  weights: [{ date: '2026-12-01', day: Math.floor(Date.parse('2026-12-01') / 86400000), kg: 69.0, bfPct: null, waistCm: null }],
  exerciseHistory: {},
  extraSetsByDate: {},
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
  restEndAt: null,
  draftSaveTimer: null,
  demoIntervalId: null,
  scannerStop: null,
  modalOnCancel: null,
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

function updateHeaderDate() {
  const el = document.getElementById('header-date');
  if (!el) return;
  el.textContent = new Intl.DateTimeFormat('pt-PT', {
    weekday: 'long', day: 'numeric', month: 'long'
  }).format(new Date());
}

function normSearchText(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function slotForRecipeCategory(cat) {
  if (cat === 'pequeno_almoco') return 'Pequeno-almoço';
  if (cat === 'lanche_pre_treino') return 'Lanche';
  if (cat === 'sobremesa_fit') return 'Sobremesa';
  return 'Jantar';
}

function computeSleepHours(bedtime, waketime) {
  if (!bedtime || !waketime || !String(bedtime).includes(':') || !String(waketime).includes(':')) return null;
  const [bh, bm] = String(bedtime).split(':').map(Number);
  const [wh, wm] = String(waketime).split(':').map(Number);
  if (![bh, bm, wh, wm].every(Number.isFinite)) return null;
  let mins = (wh * 60 + wm) - (bh * 60 + bm);
  if (mins <= 0) mins += 1440;
  return Number((mins / 60).toFixed(2));
}

function pruneDatedMap(obj, keepDays = 30) {
  if (!obj || typeof obj !== 'object') return {};
  const cutoff = shiftIsoDate(TODAY_ISO(), -keepDays);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const datePart = String(k).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(datePart) && datePart < cutoff) continue;
    out[k] = v;
  }
  return out;
}

function pruneOldDatedState() {
  if (!APP.state) return;
  APP.state.workoutDrafts = pruneDatedMap(APP.state.workoutDrafts, 30);
  APP.state.extraSetsByDate = pruneDatedMap(APP.state.extraSetsByDate, 30);
  APP.state.workoutSwapsByDate = pruneDatedMap(APP.state.workoutSwapsByDate, 30);
  APP.state.waterMlByDate = pruneDatedMap(APP.state.waterMlByDate, 30);
  APP.state.waistByDate = pruneDatedMap(APP.state.waistByDate, 90);
}

function scheduleDraftSave() {
  clearTimeout(APP.draftSaveTimer);
  APP.draftSaveTimer = setTimeout(() => {
    saveState().catch(() => {});
  }, 350);
}

function serializeWeightForSync(w) {
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const muscle = numOrNull(w.muscleKg ?? w.muscleMassKg);
  const bone = numOrNull(w.boneKg ?? w.boneMassKg);
  const bmr = numOrNull(w.bmrScale ?? w.bmrKcal);
  const subq = numOrNull(w.subcutFatPct ?? w.subqFatPct);
  return {
    date: w.date || TODAY_ISO(),
    kg: numOrNull(w.kg),
    bfPct: numOrNull(w.bfPct),
    waistCm: numOrNull(w.waistCm),
    waistOnly: Boolean(w.waistOnly),
    source: w.source || 'pwa',
    bmi: numOrNull(w.bmi),
    muscleKg: muscle,
    muscleMassKg: muscle,
    skeletalMusclePct: numOrNull(w.skeletalMusclePct),
    visceralFat: numOrNull(w.visceralFat),
    waterPct: numOrNull(w.waterPct),
    ffmKg: numOrNull(w.ffmKg),
    bmrScale: bmr,
    bmrKcal: bmr,
    metabolicAge: numOrNull(w.metabolicAge),
    boneKg: bone,
    boneMassKg: bone,
    proteinPct: numOrNull(w.proteinPct),
    subcutFatPct: subq,
    subqFatPct: subq
  };
}

function normalizeIncomingWeight(w) {
  if (!w || !w.date) return null;
  const numOrNull = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    date: String(w.date).slice(0, 10),
    kg: numOrNull(w.kg),
    bfPct: numOrNull(w.bfPct),
    waistCm: numOrNull(w.waistCm),
    waistOnly: Boolean(w.waistOnly),
    source: w.source || 'sheet',
    client_uuid: w.client_uuid || w.clientUuid || '',
    bmi: numOrNull(w.bmi),
    muscleKg: numOrNull(w.muscleKg ?? w.muscleMassKg),
    skeletalMusclePct: numOrNull(w.skeletalMusclePct),
    visceralFat: numOrNull(w.visceralFat),
    waterPct: numOrNull(w.waterPct),
    ffmKg: numOrNull(w.ffmKg),
    bmrScale: numOrNull(w.bmrScale ?? w.bmrKcal),
    metabolicAge: numOrNull(w.metabolicAge),
    boneKg: numOrNull(w.boneKg ?? w.boneMassKg),
    proteinPct: numOrNull(w.proteinPct),
    subcutFatPct: numOrNull(w.subcutFatPct ?? w.subqFatPct)
  };
}

function mapTodayWorkingSlots(list, todayStr) {
  const bySlot = new Map();
  const indexBySlot = new Map();
  const unslotted = [];
  (list || []).forEach((s, i) => {
    if (!s || s.date !== todayStr || s.isWarmup) return;
    const n = Number(s.setNum);
    if (Number.isInteger(n) && n >= 1 && !bySlot.has(n)) {
      bySlot.set(n, s);
      indexBySlot.set(n, i);
    } else {
      unslotted.push({ s, i });
    }
  });
  let cursor = 1;
  for (const item of unslotted) {
    while (bySlot.has(cursor)) cursor++;
    bySlot.set(cursor, item.s);
    indexBySlot.set(cursor, item.i);
    cursor++;
  }
  const maxSlot = bySlot.size ? Math.max(...bySlot.keys()) : 0;
  return { bySlot, indexBySlot, maxSlot, count: bySlot.size };
}

function getLastPrevSessionWorkingSets(list, todayStr) {
  const prior = (list || []).filter((s) => {
    if (!s || s.isWarmup || !(Number(s.reps) > 0)) return false;
    const d = s.date ? String(s.date).slice(0, 10) : '';
    return Boolean(d) && d < todayStr;
  });
  if (!prior.length) return { bySlot: new Map(), ordered: [], date: null };
  let lastDate = '';
  for (const s of prior) {
    const d = String(s.date).slice(0, 10);
    if (d > lastDate) lastDate = d;
  }
  const lastSets = prior.filter((s) => String(s.date).slice(0, 10) === lastDate);
  const bySlot = new Map();
  const unslotted = [];
  for (const s of lastSets) {
    const n = Number(s.setNum);
    if (Number.isInteger(n) && n >= 1) {
      bySlot.set(n, s); // keep latest record if stale duplicates exist for the same setNum
    } else {
      unslotted.push(s);
    }
  }
  let cursor = 1;
  for (const s of unslotted) {
    while (bySlot.has(cursor)) cursor++;
    bySlot.set(cursor, s);
    cursor++;
  }
  const ordered = [...bySlot.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => s);
  return { bySlot, ordered, date: lastDate };
}

function inferStapleRefId(slot, title) {
  const sNorm = normSearchText(slot).trim();
  const tNorm = normSearchText(title).trim();
  const allStaples = [
    ...Object.values(buildDailyStaples('pao', APP?.state?.staplePrefs)),
    ...Object.values(buildDailyStaples('iogurte', APP?.state?.staplePrefs))
  ];
  for (const stp of allStaples) {
    if (normSearchText(stp.slot).trim() === sNorm && normSearchText(stp.title).trim() === tNorm) {
      return stp.id;
    }
  }
  if (sNorm === 'pequeno-almoco' && tNorm.includes('batido')) return 'stp_batido';
  if (sNorm === 'meio da manha' && (tNorm.includes('+proteinas') || tNorm.includes('bolachas'))) return 'stp_manha';
  if (sNorm === 'lanche da tarde' && (tNorm.includes('pao de mistura') || tNorm.includes('fruta + skyr') || tNorm.includes('iogurte grego ligeiro'))) return 'stp_tarde';
  if (sNorm === 'noite' && tNorm.includes('creatina')) return 'stp_creatina';
  return '';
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
  const staples = buildDailyStaples(st.afternoonSnack, st.staplePrefs);
  const fixedKcal = (staples.breakfast?.kcal || 0) + (staples.midMorning?.kcal || 0) + (staples.afternoon?.kcal || 0);
  return {
    targetKcal: Math.max(420, Math.round((st.targetKcal - fixedKcal) / 2)),
    targetProt: 42,
    maxFat: 20
  };
}

async function saveState() {
  await kvSet('app_state', APP.state);
}

async function queueAndTrySync(type, payload, opts = {}) {
  const item = await enqueueOutbox(type, payload);
  updateSyncBadge().catch(() => {});
  requestBackgroundSync();
  const cfg = await getSyncConfig();
  const canSync = Boolean(cfg.webAppUrl && cfg.appToken && validateGasUrl(cfg.webAppUrl).ok && navigator.onLine);
  if (opts.nonBlocking) {
    if (canSync) {
      flushOutbox().then(() => updateSyncBadge()).catch(() => {});
    }
    return { ok: true, queued: true, client_uuid: item.client_uuid };
  }
  if (canSync) {
    const res = await flushOutbox();
    await updateSyncBadge();
    return { ...res, client_uuid: item.client_uuid };
  }
  return { ok: true, offlineQueued: true, client_uuid: item.client_uuid };
}

function syncExtraState() {
  if (!APP.state) return;
  const waterMlByDate = pruneDatedMap(APP.state.waterMlByDate || {}, 30);
  const workoutSwapsByDate = pruneDatedMap(APP.state.workoutSwapsByDate || {}, 30);
  const waistByDate = pruneDatedMap(APP.state.waistByDate || {}, 30);
  const favoriteMeals = Array.isArray(APP.state.favoriteMeals) ? APP.state.favoriteMeals.slice(0, 40) : [];
  const staplePrefs = normalizeStaplePrefs(APP.state.staplePrefs);
  return queueAndTrySync('state_sync', {
    waterMlByDate,
    favoriteMeals,
    workoutSwapsByDate,
    waistByDate,
    staplePrefs
  }, { nonBlocking: true });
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

/* ---------------- Rest Timer (Wall-Clock + Audio Chime + Vibration) ---------------- */
function unlockAudioCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!APP.audioCtx) APP.audioCtx = new AC();
    if (APP.audioCtx.state === 'suspended') APP.audioCtx.resume().catch(() => {});
    return APP.audioCtx;
  } catch { return null; }
}

async function playRestDoneChime() {
  try {
    const ctx = unlockAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime + 0.02;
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

function updateRestDisplay() {
  if (!APP.restEndAt) return;
  const rem = Math.max(0, Math.ceil((APP.restEndAt - Date.now()) / 1000));
  APP.restSecondsLeft = rem;
  const cd = document.getElementById('rest-countdown');
  if (cd) {
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    cd.textContent = `${mm}:${ss}`;
  }
  if (rem <= 0) {
    stopRestTimer();
    playRestDoneChime();
    toast('⏱️ Descanso terminado — pronto para a próxima série!');
    if (navigator.vibrate) navigator.vibrate([180, 90, 180, 90, 260]);
  }
}

function startRestTimer(seconds) {
  stopRestTimer();
  unlockAudioCtx();
  const dur = Math.max(5, Number(seconds) || 90);
  APP.restEndAt = Date.now() + dur * 1000;
  APP.restSecondsLeft = dur;
  const bar = document.getElementById('rest-timer-bar');
  if (bar) bar.classList.remove('hidden');
  updateRestDisplay();
  APP.restTimerId = setInterval(updateRestDisplay, 500);
}

function stopRestTimer() {
  clearInterval(APP.restTimerId);
  APP.restTimerId = null;
  APP.restEndAt = null;
  APP.restSecondsLeft = 0;
  const bar = document.getElementById('rest-timer-bar');
  if (bar) bar.classList.add('hidden');
}

/* ---------------- Modal ---------------- */
function openModal(html, onMount, onCancel = null) {
  closeModal(false);
  const backdrop = document.getElementById('modal-backdrop');
  const content = document.getElementById('modal-content');
  content.innerHTML = html;
  APP.modalOnCancel = typeof onCancel === 'function' ? onCancel : null;
  backdrop.classList.remove('hidden');
  if (onMount) onMount(content);
}

function closeModal(triggerCancel = false) {
  clearInterval(APP.demoIntervalId);
  APP.demoIntervalId = null;
  if (typeof APP.scannerStop === 'function') {
    try { APP.scannerStop(); } catch {}
    APP.scannerStop = null;
  }
  const cancelCb = APP.modalOnCancel;
  APP.modalOnCancel = null;
  document.getElementById('modal-backdrop').classList.add('hidden');
  if (triggerCancel === true && typeof cancelCb === 'function') {
    cancelCb();
  }
}

/* ---------------- IN-APP AI / SMART RECIPE GENERATOR (NEVER LEAVES APP!) ---------------- */
async function generateRecipeInsideApp(btnEl) {
  const catalog = getMergedCatalog();
  const byId = Object.fromEntries(catalog.ingredients.map((i) => [i.id, i]));
  const selectedIds = APP.recipeMode === 'escolher' && APP.selectedIngs.length ? APP.selectedIngs : [];
  const poolIds = selectedIds.length ? selectedIds : APP.state.pantryIds;
  const poolItems = poolIds.map((id) => byId[id]).filter((i) => i && !i.contains_liquid_milk && i.role !== 'prepared');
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

    // Path 2: Direct Gemini API inside app using user's optional free local key (validated deterministically!)
    if (cfg.localGeminiKey && navigator.onLine) {
      const direct = await generateRecipeWithGeminiDirect(cfg.localGeminiKey, poolItems, APP.flavorData.flavor_systems, mainTarget);
      if (direct && direct.ok && direct.data) {
        const validated = validateAiRecipe(direct.data, APP.state.pantryIds, catalog, APP.flavorData, mainTarget);
        if (validated.ok) {
          validated.recipe.style_tag = `Gemini IA (${direct.model})`;
          toast(`✨ Receita validada pela Gemini (${direct.model})!`);
          openRecipeModal(validated.recipe);
          return;
        }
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
      const hint = !cfg.localGeminiKey && !(cfg.appToken && validateGasUrl(cfg.webAppUrl).ok)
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
  const staples = buildDailyStaples(st.afternoonSnack, st.staplePrefs);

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
    priorityTitle: aiLive.priorityTitle || aiLive.priority_title || baseCoach.priorityTitle,
    whyItMatters: aiLive.whyItMatters || aiLive.why_it_matters || baseCoach.whyItMatters,
    nextStepText: aiLive.nextStepText || aiLive.next_step || baseCoach.nextStepText
  } : baseCoach;
  const hasGasConfigured = Boolean(APP._syncCfg?.appToken && validateGasUrl(APP._syncCfg?.webAppUrl).ok);
  const canLiveAi = isToday && Boolean(APP._syncCfg?.localGeminiKey || hasGasConfigured);

  const curatedMains = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, { category: 'jantar_almoco', limit: 25 });
  const featured = curatedMains.length ? curatedMains[APP.recipeOffset % curatedMains.length] : null;
  APP._featuredHoje = featured;

  const lunchIdx = dayMeals.findIndex((x) => x.slot === 'Almoço');
  const dinnerIdx = dayMeals.findIndex((x) => x.slot === 'Jantar' || x.slot === 'Refeição principal');
  const lunchLogged = lunchIdx >= 0 ? dayMeals[lunchIdx] : null;
  const dinnerLogged = dinnerIdx >= 0 ? dayMeals[dinnerIdx] : null;

  const renderStapleRow = (s) => {
    if (!s.editableMeal) {
      const done = loggedIds.has(s.id);
      return `
        <div class="check-row ${done ? 'done' : ''}" data-staple-row="${s.id}">
          <div style="min-width:0;flex:1">
            <span class="slot-pill">${esc(s.slot)}</span>
            <div class="row-title">${esc(s.title)}</div>
            <div class="row-sub">${esc(s.sub)} ${s.kcal ? `· <strong>${s.kcal} kcal</strong> · ${s.p}g P` : ''}</div>
          </div>
          <button class="btn ${done ? 'btn-outline' : 'btn-primary'} btn-sm" data-staple="${s.id}" type="button" title="${done ? 'Desmarcar' : 'Registar'}">${done ? '✓ Feito' : '✓ Comi'}</button>
        </div>
      `;
    }

    const slotNorm = normSearchText(s.slot).trim();
    let loggedIdx = dayMeals.findIndex((x) => x.refId === s.id);
    if (loggedIdx < 0) {
      loggedIdx = dayMeals.findIndex((x) => normSearchText(x.slot).trim() === slotNorm);
    }
    const loggedMeal = loggedIdx >= 0 ? dayMeals[loggedIdx] : null;
    const done = Boolean(loggedMeal);
    const isCustomLogged = Boolean(loggedMeal && loggedMeal.refId !== s.id);

    const mKcal = done ? (loggedMeal.kcal ?? 0) : s.kcal;
    const mP = done ? (loggedMeal.p ?? loggedMeal.proteinG ?? 0) : s.p;
    const mC = done ? (loggedMeal.c ?? loggedMeal.carbsG ?? 0) : s.c;
    const mF = done ? (loggedMeal.f ?? loggedMeal.fatG ?? 0) : s.f;
    const subHtml = isCustomLogged
      ? `<strong>${mKcal} kcal</strong> · ${mP}g P · ${mC}g HC · ${mF}g G`
      : `${esc(s.sub)} · <strong>${mKcal} kcal</strong> · ${mP}g P · ${mC}g HC · ${mF}g G`;

    return `
      <div class="check-row ${done ? 'done' : ''}" data-staple-row="${s.id}" style="flex-direction:column;align-items:stretch;gap:8px">
        <div style="min-width:0">
          <span class="slot-pill">${esc(s.slot)}</span>
          <div class="row-title">${done ? esc(loggedMeal.title) : esc(s.title)}</div>
          <div class="row-sub tabular">${subHtml}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${done
            ? `<button class="btn btn-outline btn-xs" data-del-meal="${loggedIdx}" type="button" title="Desmarcar ${esc(s.slot)}">✕ Desmarcar</button>`
            : `<button class="btn btn-primary btn-xs" data-staple="${s.id}" type="button" title="Registar ${esc(s.slot)}">✓ Comi</button>`}
          ${s.adjustableKey ? `<button class="btn btn-outline btn-xs" data-adjust-staple="${esc(s.adjustableKey)}" type="button" title="Ajustar porção padrão">⚙ Ajustar</button>` : ''}
          <button class="btn btn-secondary btn-xs" data-manual-meal="${esc(s.slot)}" type="button">✎ Manual</button>
          <button class="btn btn-outline btn-xs" data-goto-kitchen="${esc(s.kitchenCat || 'todas')}" type="button">Receitas</button>
          ${s.swappable ? `<button class="btn btn-outline btn-xs" id="btn-swap-afternoon" type="button">⇄ Trocar para ${st.afternoonSnack === 'iogurte' ? 'Pão de mistura' : 'Iogurte + Fruta'}</button>` : ''}
        </div>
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
          <img src="./${esc(featured.image)}" alt="${esc(featured.title)}" loading="lazy" />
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
          <img src="./${esc(r.image)}" alt="${esc(r.title)}" loading="lazy" />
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

function renderKitchenRecipesResultsHtml(catalog) {
  const st = APP.state;
  const mainTarget = getMainMealTarget();
  let list = [];
  let unlockSuggestions = [];
  const qNorm = normSearchText(APP.recipeSearch.trim());

  if (APP.recipeCategory === 'dinamicas') {
    const gen = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, {
      selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
      history: st.mealHistory,
      targets: mainTarget,
      batch2x: true,
      quickOnly: APP.quickOnly,
      limit: 18
    });
    list = qNorm.length >= 2
      ? gen.recipes.filter((r) => normSearchText(`${r.title} ${r.tagline} ${r.protein?.name || ''} ${r.carb?.name || ''}`).includes(qNorm))
      : gen.recipes;
    unlockSuggestions = gen.unlockSuggestions;
  } else {
    const curated = searchCuratedRecipes(APP.recipesLib, st.pantryIds, APP.flavorData, {
      selectedIds: APP.recipeMode === 'escolher' ? APP.selectedIngs : [],
      category: APP.recipeCategory,
      quickOnly: APP.quickOnly,
      query: APP.recipeSearch,
      limit: 250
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
      const dynFiltered = qNorm.length >= 2
        ? dyn.recipes.filter((r) => normSearchText(`${r.title} ${r.protein?.name || ''} ${r.carb?.name || ''}`).includes(qNorm))
        : dyn.recipes;
      list = [...curated, ...dynFiltered];
    } else {
      list = curated;
    }
    const dynUnlock = generateAppetizingRecipes(st.pantryIds, catalog, APP.flavorData, { limit: 1 });
    unlockSuggestions = dynUnlock.unlockSuggestions;
  }

  APP._lastRecipes = list;
  const visibleList = qNorm.length >= 2 ? list : list.slice(0, APP.recipePageLimit);

  return `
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
            <button class="chip" data-quick-pantry="${esc(u.id)}" type="button">+ ${esc(u.name.split('(')[0].trim())} (${esc(u.store)})</button>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `;
}

function renderPantryGroupsHtml(catalog) {
  const st = APP.state;
  const q = normSearchText(APP.pantrySearch.trim());
  const groups = ['Proteínas', 'Hidratos, Pão & Leguminosas', 'Laticínios & Queijos', 'Fruta, Snacks & Despensa'];
  const pantryPool = catalog.ingredients.filter((i) => i.role !== 'prepared');
  const filtered = pantryPool.filter((i) => !q || normSearchText(i.name).includes(q) || normSearchText(i.store).includes(q) || normSearchText(i.category).includes(q));
  if (!filtered.length) {
    return `<p class="muted" style="font-size:13px">Sem ingredientes na despensa para "${esc(APP.pantrySearch)}".</p>`;
  }
  return groups.map((grp) => {
    const items = filtered.filter((i) => {
      const cat = i.category === 'Hidratos & Pão' ? 'Hidratos, Pão & Leguminosas' : (i.category || 'Fruta, Snacks & Despensa');
      return cat === grp;
    });
    if (!items.length) return '';
    return `
      <div style="margin-bottom:14px">
        <h3 style="font-size:13.5px;color:var(--primary-ink);margin-bottom:7px">${esc(grp)} (${items.length})</h3>
        <div class="chip-wrap">
          ${items.map((ing) => `
            <button class="chip ${st.pantryIds.includes(ing.id) ? 'selected' : ''}" data-toggle-pantry="${esc(ing.id)}" type="button">
              ${st.pantryIds.includes(ing.id) ? '✓ ' : ''}${esc(ing.name.split('(')[0].trim())}
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function renderCozinha() {
  const catalog = getMergedCatalog();
  const st = APP.state;
  const activeDate = getActiveDateIso();
  const isPastDate = activeDate !== TODAY_ISO();
  const pantryPool = catalog.ingredients.filter((i) => i.role !== 'prepared');
  const preparedCount = catalog.ingredients.length - pantryPool.length;
  const inPantryCount = pantryPool.filter((i) => st.pantryIds.includes(i.id)).length;

  let body = '';
  if (APP.kitchenSub === 'receitas') {
    const pantryPickable = catalog.ingredients.filter((i) => st.pantryIds.includes(i.id) && i.role !== 'fat_spray');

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
              <button class="chip ${APP.selectedIngs.includes(ing.id) ? 'selected' : ''}" data-pick-ing="${esc(ing.id)}" type="button">${esc(ing.name.split('(')[0].trim())}</button>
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

      <div id="recipe-results-container" style="display:flex;flex-direction:column;gap:14px">
        ${renderKitchenRecipesResultsHtml(catalog)}
      </div>
    `;
  } else if (APP.kitchenSub === 'despensa') {
    body = `
      <div class="card">
        <div class="section-head">
          <h2>Despensa Portuguesa (${pantryPool.length} base)</h2>
          <span class="tag">${inPantryCount} em casa</span>
        </div>
        <p class="muted" style="margin-bottom:10px">Mercadona, Continente, Lidl, Pingo Doce, Auchan e padaria${preparedCount ? ` (+${preparedCount} pratos prontos no Prato Manual)` : ''}. Toca para marcar o que tens em casa:</p>
        <input id="pantry-search" class="input" type="search" placeholder="Filtrar ingrediente ou supermercado (ex: Mercadona, arroz, queijo, bacalhau)..." value="${esc(APP.pantrySearch)}" style="margin-bottom:12px" />

        <div id="pantry-groups-container">
          ${renderPantryGroupsHtml(catalog)}
        </div>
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
                  <button class="btn ${it.inPantry ? 'btn-outline' : 'btn-secondary'} btn-sm" data-toggle-pantry="${esc(it.id)}" type="button">${it.inPantry ? 'Em casa' : '+ Comprei'}</button>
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
    ${isPastDate ? `
      <div class="active-date-banner">
        <span>📅 A registar refeições em <strong>${esc(formatDateChipPt(activeDate))}</strong> (${esc(activeDate)})</span>
        <button id="btn-kitchen-back-today" class="btn btn-primary btn-xs" type="button">Voltar a Hoje</button>
      </div>
    ` : ''}
    <div class="subtabs">
      <button class="subtab-btn ${APP.kitchenSub === 'receitas' ? 'active' : ''}" data-ksub="receitas" type="button">Receitas (${APP.recipesLib.recipes.length})</button>
      <button class="subtab-btn ${APP.kitchenSub === 'despensa' ? 'active' : ''}" data-ksub="despensa" type="button">Despensa (${pantryPool.length})</button>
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
    todayDateStr: todayKey,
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
  const weekInProgressSet = new Set();
  // Auto-backfill from exerciseHistory ONLY for workouts logged on strictly earlier days (date < today) in this ISO week.
  // Sets logged TODAY without clicking "Concluir Treino" are shown as "Em curso" instead of completed (✓).
  for (const sets of Object.values(normHist)) {
    for (const s of sets || []) {
      if (!s?.date || !s.sessionKey || s.isWarmup || !(Number(s.reps) > 0)) continue;
      const sDate = String(s.date).slice(0, 10);
      const dObj = new Date(`${sDate}T12:00:00`);
      if (Number.isNaN(dObj.getTime()) || getIsoWeekKey(dObj) !== curWeek) continue;
      if (sDate < todayStr) {
        weekDoneSet.add(s.sessionKey);
      } else if (sDate === todayStr && !weekDoneSet.has(s.sessionKey)) {
        weekInProgressSet.add(s.sessionKey);
      }
    }
  }
  const orderKeys = APP.program.queue_order;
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
          const isInProgress = !isDone && weekInProgressSet.has(key);
          const isRealNext = idx === realQueueIdx;
          const isViewing = idx === displayQueueIdx;
          const cls = [
            'week-pill',
            isDone ? 'done' : '',
            isInProgress ? 'in-progress' : '',
            isRealNext && !isPeeking ? 'current' : '',
            isPeeking && isViewing ? 'viewing' : (isRealNext && isPeeking ? 'current' : '')
          ].filter(Boolean).join(' ');
          const ico = isDone ? '✓' : (isInProgress ? '●' : (isRealNext ? '▶' : '○'));
          const pillTitle = isInProgress
            ? `${QUEUE_SHORT_LABELS[idx]} em curso hoje — clica em Concluir Treino no fim`
            : `Pré-ver ${QUEUE_SHORT_LABELS[idx]} sem alterar a fila`;
          return `
            <button class="${cls}" data-peek-day="${idx}" type="button" title="${esc(pillTitle)}">
              <span class="wp-ico">${ico}</span>
              <span>${QUEUE_SHORT_LABELS[idx]}</span>
              ${isInProgress ? '<span class="wp-sub">Em curso</span>' : ''}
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
          const { bySlot, maxSlot, count: todayWorkingCount } = mapTodayWorkingSlots(allHist, todayStr);
          const prevSession = getLastPrevSessionWorkingSets(allHist, todayStr);
          const prevWorking = prevSession.ordered;
          const extraCount = (st.extraSetsByDate || {})[`${todayStr}:${ex.id}`] || 0;
          const totalRows = Math.max(ex.sets + extraCount, maxSlot);
          const isDoneToday = todayWorkingCount >= ex.sets;
          const baseWorkKg = ex.progression.workingBaseKg || ex.progression.nextKg || (prevWorking.length ? prevWorking[prevWorking.length - 1].kg : '');
          const bestLabel = fmtBestSet(ex);
          const hasSwapBtn = Boolean((ex.swapOptions && ex.swapOptions.length) || ex.isSwapped || swapsToday[ex.slotId]);
          const nextLineRaw = ex.progression.nextSessionText || ex.progression.suggestion || '';
          const nextLine = nextLineRaw ? nextLineRaw.charAt(0).toUpperCase() + nextLineRaw.slice(1) : '';

          return `
            <article class="exercise-card" data-ex-card="${esc(ex.id)}">
              <div class="ex-header">
                <button class="ex-thumb-wrap" data-demo-ex="${idx}" type="button" title="Ver demonstração animada">
                  <img class="ex-thumb" src="./${esc(ex.images[0])}" alt="${esc(ex.name_pt)}" loading="lazy" />
                  <span class="ex-play-badge">▶ Ver</span>
                </button>
                <div style="flex:1;min-width:0">
                  ${ex.role_pt ? `<span class="role-pill">${esc(ex.role_pt)}</span>` : ''}
                  <h3 style="font-size:15.5px">${ex.superset ? `<span class="tag tag-accent" style="margin-right:4px">${esc(ex.superset)}</span>` : ''}${esc(ex.name_pt)}</h3>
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
                  ✅ Exercício concluído hoje (${todayWorkingCount}/${ex.sets} séries)
                  ${nextLine ? `<div style="font-weight:500;font-size:12.5px;margin-top:3px">${esc(nextLine)}</div>` : ''}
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
                  const slotNum = sIdx + 1;
                  const logged = bySlot.get(slotNum);
                  const prevRef = prevSession.bySlot.get(slotNum) || prevWorking[sIdx] || prevWorking[prevWorking.length - 1];
                  const draftKey = `${todayStr}:${ex.id}:${sIdx}`;
                  const draft = (st.workoutDrafts || {})[draftKey];
                  let fallbackKg = prevRef?.kg ?? (ex.progression.rampDetected ? '' : baseWorkKg);
                  if (!logged) {
                    let prevTodayKg = null;
                    for (let p = slotNum - 1; p >= 1; p--) {
                      const prevToday = bySlot.get(p);
                      if (prevToday && Number(prevToday.kg) > 0) {
                        prevTodayKg = Number(prevToday.kg);
                        break;
                      }
                    }
                    if (prevTodayKg !== null && (fallbackKg === '' || fallbackKg === undefined || Number(fallbackKg) < prevTodayKg)) {
                      fallbackKg = prevTodayKg;
                    }
                  }
                  const kgVal = logged ? logged.kg : (draft?.kg !== undefined && draft.kg !== '' ? draft.kg : (ex.bodyweight && (fallbackKg === '' || fallbackKg === undefined || Number(fallbackKg) === 0) ? '' : fallbackKg));
                  const repVal = logged ? logged.reps : (draft?.reps !== undefined ? draft.reps : '');
                  const kgPlaceholder = ex.bodyweight ? 'PC / kg' : (fallbackKg ? String(fallbackKg) : 'kg');
                  const canDeleteRow = Boolean(logged) || sIdx >= ex.sets;
                  return `
                    <div class="set-row ${logged ? 'set-done' : ''}">
                      <span class="set-num tabular">S${slotNum}</span>
                      <input class="input input-sm tabular" type="number" step="0.5" min="0" placeholder="${esc(kgPlaceholder)}" id="kg-${esc(ex.id)}-${sIdx}" data-draft-key="${esc(draftKey)}" data-draft-field="kg" value="${kgVal !== '' && kgVal !== undefined ? kgVal : ''}" />
                      <input class="input input-sm tabular" type="number" step="1" min="1" placeholder="${ex.rep_min}-${ex.rep_max}" id="reps-${esc(ex.id)}-${sIdx}" data-draft-key="${esc(draftKey)}" data-draft-field="reps" value="${repVal}" />
                      <div class="set-actions">
                        <button class="set-check-btn" data-log-set="${idx}" data-set-idx="${sIdx}" type="button" title="Registar série ${slotNum}">${logged ? '✓' : '○'}</button>
                        ${canDeleteRow ? `<button class="set-del-btn" data-del-set="${idx}" data-set-idx="${sIdx}" type="button" title="${logged ? 'Desmarcar série' : 'Remover série extra'}">✕</button>` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>

              <div class="ex-footer-bar">
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button class="btn btn-outline btn-xs" data-add-set="${esc(ex.id)}" type="button">+ Série</button>
                  ${hasSwapBtn ? `<button class="btn btn-outline btn-xs" data-swap-ex="${idx}" type="button">${(ex.isSwapped || swapsToday[ex.slotId]) ? '⇄ Trocar / Repor' : '⇄ Trocar'}</button>` : ''}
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
        <button class="btn btn-primary btn-full" id="btn-finish-workout" type="button">${isPeeking ? `✓ Concluir ${esc(session.title)} e Avançar Fila` : '✓ Concluir Treino e Avançar Fila'}</button>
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
    const waistEntries = Object.entries(st.waistByDate || {})
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 45 && v <= 180)
      .sort(([a], [b]) => a.localeCompare(b));
    const latestWeightWaistRow = [...(st.weights || [])]
      .filter((w) => typeof w.waistCm === 'number' && Number.isFinite(w.waistCm))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
      .pop();
    const latestStandaloneWaist = waistEntries.length ? { date: waistEntries[waistEntries.length - 1][0], cm: waistEntries[waistEntries.length - 1][1] } : null;
    const effectiveWaistCm = (latestStandaloneWaist && (!latestWeightWaistRow || latestStandaloneWaist.date >= latestWeightWaistRow.date))
      ? latestStandaloneWaist.cm
      : bc.metrics.waist.latest;
    const effectiveWaistDate = (latestStandaloneWaist && (!latestWeightWaistRow || latestStandaloneWaist.date >= latestWeightWaistRow.date))
      ? latestStandaloneWaist.date
      : (latestWeightWaistRow?.date || null);

    if (effectiveWaistCm !== null && effectiveWaistCm !== undefined) {
      const effWhtr = Number((effectiveWaistCm / 165).toFixed(3));
      const effRfm = Number((64 - 20 * (165 / effectiveWaistCm)).toFixed(1));
      const effZone = effWhtr < 0.50
        ? { label: 'Saudável', tone: 'good' }
        : effWhtr < 0.60
          ? { label: 'Atenção', tone: 'warn' }
          : { label: 'Elevado', tone: 'bad' };
      tiles.push({
        label: 'Cintura & WHtR',
        val: `${effectiveWaistCm} cm`,
        sub: [
          `WHtR ${effWhtr.toFixed(2)}`,
          `RFM ${effRfm}%`,
          fmtDelta(bc.metrics.waist.delta, ' cm')
        ].filter(Boolean).join(' · '),
        zone: bc.zones.whtr || effZone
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
    bc._effectiveWaistCm = effectiveWaistCm;
    bc._effectiveWaistDate = effectiveWaistDate;
  }

  const standaloneWaistFallback = (() => {
    const entries = Object.entries(st.waistByDate || {})
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 45 && v <= 180)
      .sort(([a], [b]) => a.localeCompare(b));
    return entries.length ? { date: entries[entries.length - 1][0], cm: entries[entries.length - 1][1] } : null;
  })();
  const displayLatestWaist = bc?._effectiveWaistCm ?? standaloneWaistFallback?.cm ?? null;
  const displayLatestWaistDate = bc?._effectiveWaistDate ?? standaloneWaistFallback?.date ?? null;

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
          <span class="bc-sub">${(wk.latestWaistCm ?? displayLatestWaist) ? `Cintura ${wk.latestWaistCm ?? displayLatestWaist} cm` : 'Sem cintura ainda'}</span>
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
          <input id="in-waist" class="input tabular" type="number" step="0.5" placeholder="Ex: 84" value="${displayLatestWaist ?? ''}" />
        </div>
        <div class="field">
          <button id="btn-log-waist-only" class="btn btn-primary btn-full" type="button">Guardar cintura</button>
        </div>
      </div>
      ${displayLatestWaist !== null && displayLatestWaistDate ? `<p class="muted" style="margin-top:6px;font-size:12px">Última medição: <strong class="tabular">${displayLatestWaist} cm</strong> em ${esc(displayLatestWaistDate)}</p>` : ''}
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
    ${recipe.image ? `<img class="modal-photo" src="./${esc(recipe.image)}" alt="${esc(recipe.title)}" />` : ''}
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
    el.querySelector('#modal-close').onclick = () => closeModal(false);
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
        slot: slotForRecipeCategory(recipe.category),
        title: `${recipe.title}${sauceTag}`,
        kcal: liveMacros.kcal,
        p: liveMacros.p,
        c: liveMacros.c,
        f: liveMacros.f,
        proteinId: recipe.protein?.id || recipe.ingredient_ids?.[0],
        carbId: recipe.carb?.id || recipe.ingredient_ids?.[1],
        flavorId: activeFlavor?.id || 'NONE'
      });
      closeModal(false);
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
      <img id="demo-img" src="./${esc(ex.images[0])}" alt="${esc(ex.name_pt)}" />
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
    el.querySelector('#modal-close').onclick = () => closeModal(false);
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
  const activeSwapId = APP.state.workoutSwapsByDate?.[todayKey]?.[ex.slotId];
  const hasActiveSwap = Boolean(ex.isSwapped || activeSwapId);
  const otherSessionIds = new Set(
    (APP._currentSession?.exercises || [])
      .filter((e) => e.slotId !== ex.slotId)
      .map((e) => e.id)
  );
  const eligibleOptions = (ex.swapOptions || []).filter((opt) => opt.id === ex.id || !otherSessionIds.has(opt.id));
  const origName = ex.originalNamePt || APP.program?.exercises?.[ex.slotId]?.name_pt || ex.name_pt;

  openModal(`
    <div class="section-head" style="margin-bottom:0">
      <div>
        <h2>Trocar Exercício (Hoje)</h2>
        <span class="muted" style="font-size:12px">Máquina ocupada? Alternativas seguras para a tua fase atual.</span>
      </div>
      <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
    </div>
    ${hasActiveSwap ? `
      <button class="btn btn-secondary btn-full" id="btn-revert-swap" type="button">
        ↩ Repor original: ${esc(origName)}
      </button>
    ` : ''}
    <div class="check-list">
      ${eligibleOptions.length ? eligibleOptions.map((opt) => {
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
      }).join('') : `<p class="muted" style="font-size:13px">Sem alternativas adicionais livres nesta sessão (as restantes já fazem parte do treino de hoje).</p>`}
    </div>
  `, (el) => {
    el.querySelector('#modal-close').onclick = () => closeModal(false);
    const rev = el.querySelector('#btn-revert-swap');
    if (rev) {
      rev.onclick = async () => {
        if (APP.state.workoutSwapsByDate?.[todayKey]) {
          delete APP.state.workoutSwapsByDate[todayKey][ex.slotId];
          if (!Object.keys(APP.state.workoutSwapsByDate[todayKey]).length) {
            delete APP.state.workoutSwapsByDate[todayKey];
          }
        }
        await saveState();
        syncExtraState();
        closeModal(false);
        toast(`↩ Reposto: ${origName}`);
        render();
      };
    }
    el.querySelectorAll('[data-pick-swap]').forEach((b) => {
      b.onclick = async () => {
        const targetId = b.dataset.pickSwap;
        if (otherSessionIds.has(targetId)) {
          toast('Esse exercício já está nesta sessão.');
          return;
        }
        if (!APP.state.workoutSwapsByDate) APP.state.workoutSwapsByDate = {};
        if (!APP.state.workoutSwapsByDate[todayKey]) APP.state.workoutSwapsByDate[todayKey] = {};
        if (targetId === ex.slotId) {
          delete APP.state.workoutSwapsByDate[todayKey][ex.slotId];
        } else {
          APP.state.workoutSwapsByDate[todayKey][ex.slotId] = targetId;
        }
        await saveState();
        syncExtraState();
        closeModal(false);
        toast(`⇄ Trocado hoje para ${APP.program.exercises[targetId]?.name_pt || targetId}`);
        render();
      };
    });
  });
}

function openBarcodeScannerModal(onBarcodeFound, onCancel = null) {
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
    el.querySelector('#modal-close').onclick = () => closeModal(true);
    const goManual = () => {
      const code = (el.querySelector('#scan-manual-ean')?.value || '').replace(/[^0-9]/g, '');
      if (code.length < 8) { toast('Código inválido (mínimo 8 dígitos).'); return; }
      closeModal(false);
      onBarcodeFound(code);
    };
    el.querySelector('#scan-manual-go').onclick = goManual;
    el.querySelector('#scan-manual-ean').onkeydown = (e) => { if (e.key === 'Enter') goManual(); };

    if (!hasNativeDetector || !navigator.mediaDevices?.getUserMedia) return;
    const video = el.querySelector('#scan-video');
    const status = el.querySelector('#scan-status');
    let active = true;
    let stream = null;
    let loopTimer = null;
    const stopCam = () => {
      active = false;
      clearTimeout(loopTimer);
      loopTimer = null;
      if (stream) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        stream = null;
      }
      if (video) {
        try { video.srcObject = null; } catch {}
      }
    };
    APP.scannerStop = stopCam;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!active) { stopCam(); return; }
      video.srcObject = stream;
      await video.play();
      if (status) status.textContent = 'Aponta para o código de barras...';
      const wantedFormats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
      let detectorOpts = { formats: wantedFormats };
      if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
        const supported = await window.BarcodeDetector.getSupportedFormats().catch(() => wantedFormats);
        const usable = wantedFormats.filter((f) => supported.includes(f));
        detectorOpts = usable.length ? { formats: usable } : undefined;
      }
      const detector = detectorOpts ? new window.BarcodeDetector(detectorOpts) : new window.BarcodeDetector();
      const loop = async () => {
        if (!active) return;
        try {
          if (video.readyState >= 2) {
            const hits = await detector.detect(video);
            if (hits && hits.length && hits[0].rawValue) {
              const code = String(hits[0].rawValue).replace(/[^0-9]/g, '');
              if (code.length >= 8) {
                stopCam();
                APP.scannerStop = null;
                if (navigator.vibrate) navigator.vibrate(80);
                closeModal(false);
                onBarcodeFound(code);
                return;
              }
            }
          }
        } catch {}
        if (active) loopTimer = setTimeout(loop, 250);
      };
      loopTimer = setTimeout(loop, 250);
    } catch {
      stopCam();
      APP.scannerStop = null;
      if (status) status.textContent = 'Câmara indisponível ou sem permissão — escreve o código EAN abaixo.';
    }
  }, onCancel);
}

function getRecentManualMeals(limit = 12) {
  const stapleIds = new Set(['stp_batido', 'stp_manha', 'stp_tarde', 'stp_creatina']);
  const seen = new Set();
  const recent = [];
  const todayIso = TODAY_ISO();
  const cutoffIso = shiftIsoDate(todayIso, -14);
  const dates = Object.keys(APP.state.mealsByDate || {})
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= cutoffIso && d <= todayIso && Array.isArray(APP.state.mealsByDate[d]) && APP.state.mealsByDate[d].length > 0)
    .sort()
    .reverse();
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
  const normSearch = normSearchText;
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
      syncExtraState();
    }
  };

  const buildIngMatchesHtml = () => {
    const q = normSearch(searchQ.trim());
    let matches = [];
    if (!q) {
      matches = catalog.ingredients.filter((ing) =>
        ing.default_pantry || ing.role === 'prepared' || ['Proteínas', 'Hidratos, Pão & Leguminosas', 'Laticínios & Queijos'].includes(ing.category)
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
    return matches.length ? matches.map((ing) => {
      const isSel = selectedIng && selectedIng.id === ing.id;
      const sample = computeIngredientMacros(ing, 100, ing.isPortfir ? 'raw' : weightMode);
      return `
        <button class="ing-pick-btn ${isSel ? 'selected' : ''}" data-pick-ing="${esc(ing.id)}" type="button">
          <span style="font-weight:600">${esc(ing.name)}${ing.isPortfir ? ' <span class="muted" style="font-size:10.5px;font-weight:500">(INSA)</span>' : ''}</span>
          <span class="muted tabular" style="font-size:11.5px;white-space:nowrap">${sample.kcal} kcal · ${sample.p}g P /100g</span>
        </button>
      `;
    }).join('') : `<p class="muted" style="font-size:12.5px;padding:6px">Sem resultados para "${esc(searchQ)}". Usa <strong>📷 EAN</strong> ou o separador <strong>⚡ Rótulo</strong> acima.</p>`;
  };

  const renderInner = (el) => {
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
          ${['Pequeno-almoço', 'Meio da manhã', 'Almoço', 'Lanche da tarde', 'Jantar', 'Lanche', 'Ceia', 'Sobremesa', 'Outro'].map((s) => `<option value="${s}" ${slotVal === s ? 'selected' : ''}>${s}</option>`).join('')}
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
          <div id="cm-ing-results" class="ing-results">
            ${buildIngMatchesHtml()}
          </div>

          ${selectedIng ? `
            <div class="card-subtle" style="display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:13.5px">${esc(selectedIng.name)}</strong>
                <span id="cm-ing-macros" class="tag tabular">${previewMacros.kcal} kcal · ${previewMacros.p}g P · ${previewMacros.c}g HC · ${previewMacros.f}g G</span>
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
              <input id="cm-q-kcal" class="input tabular" type="number" min="1" step="10" placeholder="Ex: 580" />
            </div>
            <div class="field">
              <label for="cm-q-p">Proteína (g)</label>
              <input id="cm-q-p" class="input tabular" type="number" min="0" step="1" placeholder="Ex: 32" />
            </div>
            <div class="field">
              <label for="cm-q-c">Hidratos (g, opcional)</label>
              <input id="cm-q-c" class="input tabular" type="number" min="0" step="1" placeholder="Ex: 60" />
            </div>
            <div class="field">
              <label for="cm-q-f">Gordura (g, opcional)</label>
              <input id="cm-q-f" class="input tabular" type="number" min="0" step="1" placeholder="Ex: 18" />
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

    el.querySelector('#modal-close').onclick = () => closeModal(false);
    el.querySelector('#cm-slot').onchange = (e) => { slotVal = e.target.value; };
    el.querySelector('#cm-tab-ing').onclick = () => { mode = 'ingredients'; renderInner(el); };
    el.querySelector('#cm-tab-favs').onclick = () => { mode = 'favs'; renderInner(el); };
    el.querySelector('#cm-tab-quick').onclick = () => { mode = 'quick'; renderInner(el); };

    if (mode === 'ingredients') {
      const bindPickButtons = () => {
        el.querySelectorAll('#cm-ing-results [data-pick-ing]').forEach((b) => {
          b.onclick = () => {
            selectedIng = allLookup.get(b.dataset.pickIng) || selectedIng;
            gramsInput = selectedIng.id.includes('AZEITE') ? 10 : 150;
            renderInner(el);
          };
        });
      };
      bindPickButtons();

      const searchEl = el.querySelector('#cm-search');
      searchEl.oninput = (e) => {
        searchQ = e.target.value;
        const box = el.querySelector('#cm-ing-results');
        if (box) {
          box.innerHTML = buildIngMatchesHtml();
          bindPickButtons();
        }
      };

      const reopenPreservingPlate = () => openModal('', (mEl) => renderInner(mEl));
      const scanBtn = el.querySelector('#cm-scan-ean');
      if (scanBtn) {
        scanBtn.onclick = () => {
          openBarcodeScannerModal(async (ean) => {
            toast(`A consultar código ${ean}...`);
            try {
              const res = await lookupOpenFoodFactsEan(ean);
              if (!res.ok) {
                toast(res.error || 'Produto não encontrado no Open Food Facts.');
                reopenPreservingPlate();
                return;
              }
              const p = res.product;
              const newId = `ING_EAN_${p.ean}`;
              const existing = APP.state.customIngredients.find((x) => x.id === newId);
              const prodObj = existing || {
                id: newId, name: p.name, role: 'prepared',
                category: 'Pratos & Congelados PT', store: 'EAN',
                kcal: p.kcal, p: p.p, c: p.c, f: p.f, fiber: 0,
                yield_by_method: { ready: 1.0 }, default_method: 'ready',
                reheat_moisture_score: 0.85, contains_liquid_milk: false, liking: 'ok', bounds_raw_g: [100, 220]
              };
              if (!existing) {
                APP.state.customIngredients.push(prodObj);
                catalog.ingredients.push(prodObj);
                await saveState();
              }
              allLookup.set(newId, prodObj);
              selectedIng = prodObj;
              gramsInput = 100;
              searchQ = p.name.split('(')[0].trim();
              toast(p.macroWarning
                ? `✓ ${p.name} (${p.kcal} kcal/100g) — ⚠️ ${p.macroWarning}`
                : `✓ Encontrado: ${p.name} (${p.kcal} kcal/100g)`);
              reopenPreservingPlate();
            } catch {
              toast('Sem ligação para consultar código EAN.');
              reopenPreservingPlate();
            }
          }, reopenPreservingPlate);
        };
      }
      el.querySelector('#cm-wm-cooked').onclick = () => { weightMode = 'cooked'; renderInner(el); };
      el.querySelector('#cm-wm-raw').onclick = () => { weightMode = 'raw'; renderInner(el); };

      const gEl = el.querySelector('#cm-grams');
      if (gEl) {
        gEl.oninput = (e) => {
          gramsInput = Math.max(0, Number(e.target.value) || 0);
          const tagEl = el.querySelector('#cm-ing-macros');
          if (tagEl && selectedIng) {
            const live = computeIngredientMacros(selectedIng, gramsInput, selectedIng.isPortfir ? 'raw' : weightMode);
            tagEl.textContent = `${live.kcal} kcal · ${live.p}g P · ${live.c}g HC · ${live.f}g G`;
          }
        };
      }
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
          closeModal(false);
        };
      }
    } else if (mode === 'favs') {
      el.querySelectorAll('[data-log-fav]').forEach((b) => {
        b.onclick = async () => {
          const f = favList[Number(b.dataset.logFav)];
          if (!f) return;
          await logMeal({ refId: `fav_${Date.now()}`, slot: slotVal, title: f.title, kcal: f.kcal, p: f.p, c: f.c, f: f.f }, targetDate);
          closeModal(false);
        };
      });
      el.querySelectorAll('[data-del-fav]').forEach((b) => {
        b.onclick = async () => {
          APP.state.favoriteMeals.splice(Number(b.dataset.delFav), 1);
          await saveState();
          syncExtraState();
          renderInner(el);
        };
      });
      el.querySelectorAll('[data-log-recent]').forEach((b) => {
        b.onclick = async () => {
          const r = recentList[Number(b.dataset.logRecent)];
          if (!r) return;
          await logMeal({ refId: `rec_${Date.now()}`, slot: slotVal, title: r.title, kcal: r.kcal, p: r.p, c: r.c, f: r.f }, targetDate);
          closeModal(false);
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
        const rawKcal = Number(el.querySelector('#cm-q-kcal').value);
        const rawP = el.querySelector('#cm-q-p').value === '' ? 0 : Number(el.querySelector('#cm-q-p').value);
        const rawC = el.querySelector('#cm-q-c').value === '' ? 0 : Number(el.querySelector('#cm-q-c').value);
        const rawF = el.querySelector('#cm-q-f').value === '' ? 0 : Number(el.querySelector('#cm-q-f').value);
        if (!title || !Number.isFinite(rawKcal) || rawKcal <= 0) {
          toast('Indica o nome da refeição e as calorias (> 0).');
          return;
        }
        if (!Number.isFinite(rawP) || !Number.isFinite(rawC) || !Number.isFinite(rawF) || rawP < 0 || rawC < 0 || rawF < 0) {
          toast('Proteína, hidratos e gordura não podem ser negativos.');
          return;
        }
        const kcal = Math.round(rawKcal);
        const p = Math.round(rawP);
        const c = Math.round(rawC);
        const f = Math.round(rawF);
        if (saveAsFav) await addFavoriteMeal({ title, kcal, p, c, f });
        await logMeal({ refId: `quick_${Date.now()}`, slot: slotVal, title, kcal, p, c, f }, targetDate);
        closeModal(false);
      };
    }
  };

  openModal('', (el) => renderInner(el));
}

function openStapleAdjustModal(key, activeDate = getActiveDateIso()) {
  if (key !== 'tarde' && key !== 'manha') return;
  const currentPrefs = normalizeStaplePrefs(APP.state.staplePrefs);
  const draft = { ...currentPrefs[key] };
  const stapleId = key === 'tarde' ? 'stp_tarde' : 'stp_manha';
  const modalTitle = key === 'tarde' ? 'Ajustar Lanche da Tarde' : 'Ajustar Meio da Manhã';

  const renderInner = (el) => {
    const preview = key === 'tarde'
      ? computeTardeStaple(draft)
      : computeManhaStaple(draft, { allowZero: true });
    const isZeroInvalid = key === 'manha' && draft.yogurts === 0 && draft.cookiePacks === 0;
    const dayList = APP.state.mealsByDate[activeDate] || [];
    const hasLoggedToday = dayList.some((m) => m.refId === stapleId);

    const stepRow = ({ id, title, sub, valLabel, canDec, canInc }) => `
      <div class="staple-stepper-row">
        <div class="staple-stepper-info">
          <div class="staple-stepper-title">${esc(title)}</div>
          <div class="staple-stepper-sub">${esc(sub)}</div>
        </div>
        <div class="staple-stepper-ctrl">
          <button class="staple-step-btn" data-step-dec="${esc(id)}" type="button" aria-label="Diminuir ${esc(title)}" ${canDec ? '' : 'disabled'}>−</button>
          <span class="staple-step-val tabular" data-step-val="${esc(id)}">${esc(valLabel)}</span>
          <button class="staple-step-btn" data-step-inc="${esc(id)}" type="button" aria-label="Aumentar ${esc(title)}" ${canInc ? '' : 'disabled'}>+</button>
        </div>
      </div>
    `;

    const rowsHtml = key === 'tarde'
      ? [
          stepRow({
            id: 'paoQty',
            title: 'Pão de mistura',
            sub: `${Math.round(draft.paoQty * 70)} g (70 g / un.)`,
            valLabel: fmtQtyPt(draft.paoQty),
            canDec: draft.paoQty > STAPLE_PAO_STEPS[0],
            canInc: draft.paoQty < STAPLE_PAO_STEPS[STAPLE_PAO_STEPS.length - 1]
          }),
          stepRow({
            id: 'fiambreSlices',
            title: 'Fiambre de peru',
            sub: `${draft.fiambreSlices * 15} g (15 g / fatia)`,
            valLabel: `${draft.fiambreSlices}`,
            canDec: draft.fiambreSlices > 0,
            canInc: draft.fiambreSlices < 6
          }),
          stepRow({
            id: 'queijoSlices',
            title: 'Queijo flamengo light',
            sub: `${draft.queijoSlices * 20} g (20 g / fatia)`,
            valLabel: `${draft.queijoSlices}`,
            canDec: draft.queijoSlices > 0,
            canInc: draft.queijoSlices < 4
          })
        ].join('')
      : [
          stepRow({
            id: 'yogurts',
            title: 'Iogurte +Proteínas',
            sub: `${draft.yogurts * 120} g (120 g / un.)`,
            valLabel: `${draft.yogurts}`,
            canDec: draft.yogurts > 0,
            canInc: draft.yogurts < 2
          }),
          stepRow({
            id: 'cookiePacks',
            title: 'Bolachas de aveia',
            sub: `${Math.round(draft.cookiePacks * 4)} bolachas (~${Math.round(draft.cookiePacks * 44)} g)`,
            valLabel: fmtQtyPt(draft.cookiePacks),
            canDec: draft.cookiePacks > STAPLE_COOKIE_STEPS[0],
            canInc: draft.cookiePacks < STAPLE_COOKIE_STEPS[STAPLE_COOKIE_STEPS.length - 1]
          })
        ].join('');

    el.innerHTML = `
      <div class="section-head" style="margin-bottom:0">
        <div>
          <h2>${esc(modalTitle)}</h2>
          <span class="muted" style="font-size:12px">Define a tua porção habitual · recalcula o resto do dia</span>
        </div>
        <button class="btn btn-outline btn-sm" id="modal-close" type="button">Fechar</button>
      </div>

      <div class="staple-preview-card" id="staple-live-preview">
        <div class="staple-preview-desc">${esc(preview.sub)}</div>
        <div class="staple-preview-macros tabular">
          <span class="tag">${preview.kcal} kcal</span>
          <span class="tag tag-accent">${preview.p}g P</span>
          <span class="tag tag-sky">${preview.c}g HC</span>
          <span class="muted" style="font-size:12.5px;font-weight:700">${preview.f}g G</span>
        </div>
      </div>

      <div class="staple-stepper-list">
        ${rowsHtml}
      </div>

      ${isZeroInvalid ? `<div class="card-warn" style="font-size:12.5px">Escolhe pelo menos 1 item (ou usa <strong>✎ Manual</strong> para outra refeição).</div>` : ''}

      <button class="btn btn-primary btn-full" id="btn-save-staple-pref" type="button" ${isZeroInvalid ? 'disabled' : ''}>
        ✓ Guardar padrão${hasLoggedToday ? ' e atualizar hoje' : ''}
      </button>
    `;

    el.querySelector('#modal-close').onclick = () => closeModal(false);

    const stepDiscrete = (arr, cur, dir) => {
      const idx = arr.indexOf(cur);
      const base = idx >= 0 ? idx : 0;
      const next = Math.max(0, Math.min(arr.length - 1, base + dir));
      return arr[next];
    };

    const applyDelta = (field, dir) => {
      if (field === 'paoQty') draft.paoQty = stepDiscrete(STAPLE_PAO_STEPS, draft.paoQty, dir);
      else if (field === 'fiambreSlices') draft.fiambreSlices = Math.max(0, Math.min(6, draft.fiambreSlices + dir));
      else if (field === 'queijoSlices') draft.queijoSlices = Math.max(0, Math.min(4, draft.queijoSlices + dir));
      else if (field === 'yogurts') draft.yogurts = Math.max(0, Math.min(2, draft.yogurts + dir));
      else if (field === 'cookiePacks') draft.cookiePacks = stepDiscrete(STAPLE_COOKIE_STEPS, draft.cookiePacks, dir);
      renderInner(el);
    };

    el.querySelectorAll('[data-step-dec]').forEach((b) => {
      b.onclick = () => applyDelta(b.dataset.stepDec, -1);
    });
    el.querySelectorAll('[data-step-inc]').forEach((b) => {
      b.onclick = () => applyDelta(b.dataset.stepInc, 1);
    });

    const saveBtn = el.querySelector('#btn-save-staple-pref');
    if (saveBtn) {
      saveBtn.onclick = async () => {
        if (isZeroInvalid) return;
        const nextPrefs = normalizeStaplePrefs({
          ...APP.state.staplePrefs,
          [key]: { ...draft }
        });
        APP.state.staplePrefs = nextPrefs;

        const updatedStaples = buildDailyStaples(APP.state.afternoonSnack, APP.state.staplePrefs);
        const updatedStaple = key === 'tarde' ? updatedStaples.afternoon : updatedStaples.midMorning;

        const list = APP.state.mealsByDate[activeDate] || [];
        const existingIdx = list.findIndex((m) => m.refId === stapleId);
        if (existingIdx >= 0 && updatedStaple) {
          const prev = list[existingIdx];
          queueAndTrySync('meal_delete', {
            date: activeDate,
            client_uuid: prev.client_uuid || '',
            slot: prev.slot || '',
            name: prev.title || '',
            title: prev.title || ''
          }, { nonBlocking: true });
          const syncRes = await queueAndTrySync('meal', {
            date: activeDate,
            slot: updatedStaple.slot,
            title: updatedStaple.title,
            kcal: updatedStaple.kcal,
            p: updatedStaple.p,
            c: updatedStaple.c,
            f: updatedStaple.f,
            fiberG: updatedStaple.fiberG || 0,
            refId: updatedStaple.id,
            ref_id: updatedStaple.id
          }, { nonBlocking: true });
          list[existingIdx] = {
            ...prev,
            slot: updatedStaple.slot,
            title: updatedStaple.title,
            kcal: updatedStaple.kcal,
            p: updatedStaple.p,
            c: updatedStaple.c,
            f: updatedStaple.f,
            proteinG: updatedStaple.p,
            carbsG: updatedStaple.c,
            fatG: updatedStaple.f,
            fiberG: updatedStaple.fiberG || 0,
            client_uuid: syncRes.client_uuid || prev.client_uuid || '',
            ts: new Date().toISOString()
          };
        }

        await saveState();
        syncExtraState();
        closeModal(false);
        toast(`✓ Padrão guardado: ${updatedStaple.kcal} kcal · ${updatedStaple.p}g P${existingIdx >= 0 ? ' (hoje atualizado)' : ''}`);
        render();
      };
    }
  };

  openModal('', (el) => renderInner(el));
}

async function logMeal(meal, targetDate = getActiveDateIso()) {
  const d = targetDate || TODAY_ISO();
  if (!APP.state.mealsByDate[d]) APP.state.mealsByDate[d] = [];
  const syncRes = await queueAndTrySync('meal', {
    date: d,
    slot: meal.slot,
    title: meal.title,
    kcal: meal.kcal,
    p: meal.p,
    c: meal.c,
    f: meal.f,
    fiberG: meal.fiberG || 0,
    refId: meal.refId || '',
    ref_id: meal.refId || ''
  }, { nonBlocking: true });
  APP.state.mealsByDate[d].push({
    ...meal,
    client_uuid: syncRes.client_uuid || '',
    ts: new Date().toISOString()
  });
  if (meal.proteinId) {
    APP.state.mealHistory.unshift({ daysAgo: 1, proteinId: meal.proteinId, flavorId: meal.flavorId, carbId: meal.carbId });
    APP.state.mealHistory = APP.state.mealHistory.slice(0, 15);
  }
  await saveState();
  toast(`✓ Registado (${formatDateChipPt(d)}): ${meal.title} (${meal.kcal} kcal)`);
  render();
}

async function removeMealAt(dateStr, idx) {
  const list = APP.state.mealsByDate[dateStr];
  if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
  const [removed] = list.splice(idx, 1);
  if (!list.length) delete APP.state.mealsByDate[dateStr];
  await saveState();
  queueAndTrySync('meal_delete', {
    date: dateStr,
    client_uuid: removed.client_uuid || '',
    slot: removed.slot || '',
    name: removed.title || '',
    title: removed.title || ''
  }, { nonBlocking: true });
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
        }
        if ((!res || !res.ok || !res.briefing) && cfg.appToken && validateGasUrl(cfg.webAppUrl).ok) {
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
      syncExtraState();
      render();
    };
  });

  // HOJE staple toggle (tap ✓ Comi to add, tap ✓ Feito to undo)
  const staples = buildDailyStaples(APP.state.afternoonSnack, APP.state.staplePrefs);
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
        await logMeal({ refId: s.id, slot: s.slot, title: s.title, kcal: s.kcal, p: s.p, c: s.c, f: s.f, fiberG: s.fiberG || 0 }, activeDate);
      }
    };
  });

  main.querySelectorAll('[data-adjust-staple]').forEach((btn) => {
    btn.onclick = () => openStapleAdjustModal(btn.dataset.adjustStaple, activeDate);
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
        el.querySelector('#modal-close').onclick = () => closeModal(false);
        el.querySelectorAll('[data-emg]').forEach((b) => {
          b.onclick = async () => {
            const e = APP.flavorData.zero_effort_emergency[Number(b.dataset.emg)];
            await logMeal({ refId: e.id, slot: 'Emergência proteica', title: e.name, kcal: e.kcal, p: e.p, c: e.c, f: e.f });
            closeModal(false);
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
        el.querySelector('#modal-close').onclick = () => closeModal(false);
        el.querySelectorAll('[data-free]').forEach((b) => {
          b.onclick = async () => {
            const [kcal, p, c, f] = b.dataset.free.split(',').map(Number);
            await logMeal({ refId: `free_${Date.now()}`, slot: 'Refeição livre', title: `Refeição livre (${kcal} kcal)`, kcal, p, c, f });
            closeModal(false);
          };
        });
      });
    };
  }

  // COZINHA events
  const btnKitchenBackToday = main.querySelector('#btn-kitchen-back-today');
  if (btnKitchenBackToday) btnKitchenBackToday.onclick = () => { APP.selectedDate = null; render(); };

  main.querySelectorAll('[data-ksub]').forEach((b) => { b.onclick = () => { APP.kitchenSub = b.dataset.ksub; render(); }; });
  main.querySelectorAll('[data-rmode]').forEach((b) => { b.onclick = () => { APP.recipeMode = b.dataset.rmode; APP.recipePageLimit = 36; render(); }; });
  main.querySelectorAll('[data-rcat]').forEach((b) => { b.onclick = () => { APP.recipeCategory = b.dataset.rcat; APP.recipePageLimit = 36; render(); }; });

  const btnQuick = main.querySelector('#btn-toggle-quick');
  if (btnQuick) btnQuick.onclick = () => { APP.quickOnly = !APP.quickOnly; APP.recipePageLimit = 36; render(); };

  const bindPantryToggleButtons = (root) => {
    root.querySelectorAll('[data-toggle-pantry],[data-quick-pantry]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.togglePantry || b.dataset.quickPantry;
        const set = new Set(APP.state.pantryIds);
        if (set.has(id)) set.delete(id); else set.add(id);
        APP.state.pantryIds = [...set];
        await saveState();
        queueAndTrySync('pantry_update', { pantryIds: APP.state.pantryIds }, { nonBlocking: true });
        toast('Despensa atualizada!');
        render();
      };
    });
  };

  const bindRecipeResultEvents = (root) => {
    const btnShowMore = root.querySelector('#btn-show-more-recipes');
    if (btnShowMore) btnShowMore.onclick = () => { APP.recipePageLimit += 40; render(); };

    root.querySelectorAll('[data-log-recipe]').forEach((b) => {
      b.onclick = () => {
        const r = APP._lastRecipes?.[Number(b.dataset.logRecipe)];
        if (r) {
          logMeal({
            refId: r.id,
            slot: slotForRecipeCategory(r.category),
            title: r.title,
            kcal: r.macros.kcal,
            p: r.macros.p,
            c: r.macros.c,
            f: r.macros.f,
            proteinId: r.protein?.id,
            carbId: r.carb?.id,
            flavorId: r.flavor?.id
          });
        }
      };
    });
    root.querySelectorAll('[data-view-recipe]').forEach((b) => {
      b.onclick = () => {
        const r = APP._lastRecipes?.[Number(b.dataset.viewRecipe)];
        if (r) openRecipeModal(r);
      };
    });
    bindPantryToggleButtons(root);
  };

  const recSearch = main.querySelector('#recipe-search');
  if (recSearch) {
    recSearch.oninput = (e) => {
      APP.recipeSearch = e.target.value;
      const box = main.querySelector('#recipe-results-container');
      if (box) {
        box.innerHTML = renderKitchenRecipesResultsHtml(getMergedCatalog());
        bindRecipeResultEvents(box);
      }
    };
  }

  const pantrySearch = main.querySelector('#pantry-search');
  if (pantrySearch) {
    pantrySearch.oninput = (e) => {
      APP.pantrySearch = e.target.value;
      const box = main.querySelector('#pantry-groups-container');
      if (box) {
        box.innerHTML = renderPantryGroupsHtml(getMergedCatalog());
        bindPantryToggleButtons(box);
      }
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

  bindRecipeResultEvents(main);

  const btnAiRec = main.querySelector('#btn-ai-recipe');
  if (btnAiRec) btnAiRec.onclick = () => generateRecipeInsideApp(btnAiRec);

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
          const targetRole = p.p >= 14 ? 'protein' : 'carb';
          const targetCategory = p.p >= 14 ? 'Proteínas' : 'Hidratos, Pão & Leguminosas';
          const existing = APP.state.customIngredients.find((x) => x.id === newId);
          if (existing) {
            if (existing.role === 'prepared' || existing.category === 'Pratos & Congelados PT' || existing.category === 'Hidratos & Pão') {
              existing.role = targetRole;
              existing.category = targetCategory;
            }
          } else {
            APP.state.customIngredients.push({
              id: newId, name: p.name, role: targetRole,
              category: targetCategory, store: 'EAN',
              kcal: p.kcal, p: p.p, c: p.c, f: p.f, fiber: 0,
              yield_by_method: { ready: 1.0 }, default_method: 'ready',
              reheat_moisture_score: 0.85, contains_liquid_milk: false, liking: 'love', bounds_raw_g: [100, 220]
            });
          }
          if (!APP.state.pantryIds.includes(newId)) APP.state.pantryIds.push(newId);
          await saveState();
          queueAndTrySync('pantry_update', { pantryIds: APP.state.pantryIds }, { nonBlocking: true });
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
      scheduleDraftSave();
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
      const slotNum = sIdx + 1;
      const todayStr = TODAY_ISO();
      const sessKey = APP._currentSession?.sessionKey || '';
      APP.state.exerciseHistory = normalizeExerciseHistory(APP.state.exerciseHistory);
      const list = APP.state.exerciseHistory[ex.id] || [];
      const { indexBySlot } = mapTodayWorkingSlots(list, todayStr);
      const targetIdx = indexBySlot.get(slotNum);
      if (targetIdx !== undefined) {
        const [removed] = list.splice(targetIdx, 1);
        await saveState();
        queueAndTrySync('workout_set_delete', {
          date: todayStr,
          sessionKey: removed.sessionKey || sessKey,
          session_key: removed.sessionKey || sessKey,
          exerciseId: ex.id,
          exercise_id: ex.id,
          setNum: removed.setNum || slotNum,
          set_num: removed.setNum || slotNum,
          client_uuid: removed.client_uuid || ''
        }, { nonBlocking: true });
        toast(`Série S${slotNum} desmarcada.`);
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
      const slotNum = sIdx + 1;
      const kgEl = main.querySelector(`#kg-${CSS.escape(ex.id)}-${sIdx}`) || document.getElementById(`kg-${ex.id}-${sIdx}`);
      const repsEl = main.querySelector(`#reps-${CSS.escape(ex.id)}-${sIdx}`) || document.getElementById(`reps-${ex.id}-${sIdx}`);
      const rawKgStr = String(kgEl?.value ?? '').trim();
      const rawRepsStr = String(repsEl?.value ?? '').trim();
      const kg = rawKgStr === '' ? 0 : Number(rawKgStr);
      const reps = rawRepsStr === '' ? ex.rep_min : Number(rawRepsStr);

      if (!Number.isFinite(reps) || reps <= 0) {
        toast('Introduz um número válido de repetições (> 0).');
        return;
      }
      if (!Number.isFinite(kg) || kg < 0) {
        toast('A carga não pode ser negativa.');
        return;
      }
      if (!ex.bodyweight && kg <= 0) {
        toast('Introduz a carga em kg (> 0) para este exercício.');
        return;
      }

      // Unlock AudioContext IMMEDIATELY inside synchronous user gesture (critical for iOS/mobile)
      unlockAudioCtx();

      const todayStr = TODAY_ISO();
      const sessKey = APP._currentSession?.sessionKey || '';

      // Normalize legacy history on write so everything stays clean
      APP.state.exerciseHistory = normalizeExerciseHistory(APP.state.exerciseHistory);
      if (!APP.state.exerciseHistory[ex.id]) APP.state.exerciseHistory[ex.id] = [];
      const list = APP.state.exerciseHistory[ex.id];
      const prevWorking = list.filter((s) => !s.isWarmup && Number(s.reps) > 0);
      const prevBest = prevWorking.length ? Math.max(...prevWorking.map((s) => computeEpleyE1rm(s.kg, s.reps))) : 0;
      const newE1rm = computeEpleyE1rm(kg, reps);

      const { indexBySlot } = mapTodayWorkingSlots(list, todayStr);
      const existingIdx = indexBySlot.get(slotNum);
      const entry = {
        kg,
        reps,
        date: todayStr,
        setNum: slotNum,
        sessionKey: sessKey,
        isWarmup: false,
        client_uuid: existingIdx !== undefined ? (list[existingIdx].client_uuid || '') : ''
      };
      if (existingIdx !== undefined) {
        list[existingIdx] = entry;
      } else {
        list.push(entry);
      }
      APP.state.exerciseHistory[ex.id] = list.slice(-100);
      if (APP.state.workoutDrafts) delete APP.state.workoutDrafts[`${todayStr}:${ex.id}:${sIdx}`];

      const todayCountAfter = mapTodayWorkingSlots(APP.state.exerciseHistory[ex.id], todayStr).count;
      const extraCount = (APP.state.extraSetsByDate || {})[`${todayStr}:${ex.id}`] || 0;
      const targetSetsToday = ex.sets + extraCount;
      const setLabel = ex.bodyweight && kg === 0 ? `Peso Corporal × ${reps}` : (ex.bodyweight && kg > 0 ? `PC +${kg} kg × ${reps}` : `${kg} kg × ${reps}`);
      const prTxt = prevBest > 0 && newE1rm > prevBest ? ` · 🏆 Novo recorde (${setLabel})!` : '';

      // Start/stop rest timer IMMEDIATELY before any async IDB/network work
      if (todayCountAfter >= targetSetsToday) {
        stopRestTimer();
        toast(`✅ Exercício concluído hoje (${todayCountAfter}/${targetSetsToday})!${prTxt}`);
      } else {
        startRestTimer(ex.rest_s);
        toast(`Série S${slotNum} guardada: ${setLabel}${prTxt}`);
      }
      render();

      const syncRes = await queueAndTrySync('workout_set', {
        date: todayStr,
        sessionKey: sessKey,
        session_key: sessKey,
        exerciseId: ex.id,
        exercise_id: ex.id,
        setNum: slotNum,
        set_num: slotNum,
        kg, reps, rir: ex.rir, scarDiscomfort: 0
      }, { nonBlocking: true });
      if (syncRes.client_uuid) entry.client_uuid = syncRes.client_uuid;
      await saveState();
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
      queueAndTrySync('queue_advance', { nextQueueIndex: APP.state.queueIndex, date: TODAY_ISO(), scarDiscomfort: disc }, { nonBlocking: true });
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
      const waistMap = APP.state.waistByDate || {};
      const enrichedIncoming = incomingAll.map((r) => ({
        ...r,
        waistCm: r.waistCm ?? (typeof waistMap[r.date] === 'number' ? waistMap[r.date] : null)
      }));
      const res = mergeWeightHistory(APP.state.weights, enrichedIncoming);
      APP.state.weights = res.merged;
      const init = recalibrateFromWeights();
      await saveState();
      await queueAndTrySync('renpho_bulk_sync', {
        rows: enrichedIncoming.map(serializeWeightForSync),
        csvTexts: texts,
        csvText: texts.join('\n')
      }, { nonBlocking: true });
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
      const removed = APP.state.weights.find((w) => w.date === d);
      APP.state.weights = APP.state.weights.filter((w) => w.date !== d);
      if (APP.state.weights.length) recalibrateFromWeights();
      await saveState();
      queueAndTrySync('weight_delete', {
        date: d,
        client_uuid: removed?.client_uuid || ''
      }, { nonBlocking: true });
      toast(`Pesagem de ${d} removida.`);
      render();
    };
  });

  const btnLogWaist = main.querySelector('#btn-log-waist-only');
  if (btnLogWaist) {
    btnLogWaist.onclick = async () => {
      const waistCm = parseFloat(main.querySelector('#in-waist').value);
      if (!waistCm || waistCm < 45 || waistCm > 180) { toast('Introduz uma medida de cintura válida (cm).'); return; }
      const roundedWaist = Number(waistCm.toFixed(1));
      const d = TODAY_ISO();
      const todayExisting = APP.state.weights.find((w) => w.date === d);
      if (todayExisting) {
        todayExisting.waistCm = roundedWaist;
        if (APP.state.waistByDate) APP.state.waistByDate[d] = roundedWaist;
        await saveState();
        const syncRes = await queueAndTrySync('weight', serializeWeightForSync(todayExisting), { nonBlocking: true });
        if (syncRes.client_uuid) {
          todayExisting.client_uuid = syncRes.client_uuid;
          await saveState();
        }
      } else {
        if (!APP.state.waistByDate) APP.state.waistByDate = {};
        APP.state.waistByDate[d] = roundedWaist;
        await saveState();
        queueAndTrySync('weight', {
          date: d,
          kg: null,
          waistCm: roundedWaist,
          waistOnly: true,
          source: 'pwa'
        }, { nonBlocking: true });
        syncExtraState();
      }
      toast(`✓ Cintura guardada: ${roundedWaist} cm (WHtR ${(roundedWaist / 165).toFixed(2)})`);
      render();
    };
  }

  const btnLogW = main.querySelector('#btn-log-weight');
  if (btnLogW) {
    btnLogW.onclick = async () => {
      const kg = parseFloat(main.querySelector('#in-weight').value);
      const bfPct = parseFloat(main.querySelector('#in-bf').value) || null;
      const d = TODAY_ISO();
      const rawWaist = parseFloat(main.querySelector('#in-waist').value);
      const waistCm = Number.isFinite(rawWaist) && rawWaist >= 45 && rawWaist <= 180
        ? Number(rawWaist.toFixed(1))
        : (typeof APP.state.waistByDate?.[d] === 'number' ? APP.state.waistByDate[d] : null);
      if (!kg || kg < 35 || kg > 220) { toast('Introduz um peso válido.'); return; }
      const [y, m, dd] = d.split('-').map(Number);
      const row = { date: d, day: Math.floor(Date.UTC(y, m - 1, dd) / 86400000), kg, bfPct, waistCm, source: 'pwa' };
      const res = mergeWeightHistory(APP.state.weights, [row]);
      APP.state.weights = res.merged;
      recalibrateFromWeights();
      const mergedToday = APP.state.weights.find((w) => w.date === d) || row;
      const syncRes = await queueAndTrySync('weight', serializeWeightForSync(mergedToday), { nonBlocking: true });
      if (syncRes.client_uuid) mergedToday.client_uuid = syncRes.client_uuid;
      await saveState();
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
      const sleepHours = computeSleepHours(bedtime, waketime);
      const steps = Number(main.querySelector('#ck-steps').value) || 0;
      const mood = Number(main.querySelector('#ck-mood').value) || 3;
      const caffeineCutoffOk = main.querySelector('#ck-caffeine').checked;
      const d = TODAY_ISO();
      const payload = { date: d, bedtime, waketime, sleepHours, steps, mood, caffeineCutoffOk };
      if (!Array.isArray(APP.state.checkins)) APP.state.checkins = [];
      const existingIdx = APP.state.checkins.findIndex((c) => c.date === d);
      if (existingIdx >= 0) APP.state.checkins[existingIdx] = payload;
      else APP.state.checkins.push(payload);
      APP.state.checkins = APP.state.checkins.slice(-90);
      await saveState();
      queueAndTrySync('checkin', payload, { nonBlocking: true });
      toast(`Check-in guardado!${sleepHours ? ` (${sleepHours}h sono)` : ''}`);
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
    const t = boot.targets || {};
    const bs = boot.state || {};
    const numPos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
    const nextKcal = numPos(t.targetKcal ?? bs.target_kcal);
    const nextTdee = numPos(t.tdeeEst ?? bs.tdee_est);
    const nextP = numPos(t.proteinG ?? bs.protein_g);
    const nextF = numPos(t.fatG ?? bs.fat_g);
    const nextC = numPos(t.carbsG ?? bs.carbs_g);
    const nextFfm = numPos(t.ffmKg ?? bs.ffm_kg);
    const nextBlend = t.blendRule || bs.blend_rule || '';

    if (nextKcal) APP.state.targetKcal = nextKcal;
    if (nextTdee) APP.state.tdeeEst = nextTdee;
    if (nextP) APP.state.proteinG = nextP;
    if (nextF) APP.state.fatG = nextF;
    if (nextC) APP.state.carbsG = nextC;
    if (nextFfm) APP.state.ffmKg = nextFfm;
    if (nextBlend) APP.state.blendRule = String(nextBlend);
    if (bs.queue_index !== undefined && bs.queue_index !== '') APP.state.queueIndex = Number(bs.queue_index);
    if (boot.scarOverride !== undefined) APP.state.scarOverride = String(boot.scarOverride || '');
    else if (bs.scar_phase_override !== undefined) APP.state.scarOverride = String(bs.scar_phase_override || '');

    if (boot.latestCoachNote) APP.state.coachNote = boot.latestCoachNote;
    if (typeof boot.todayAutoSteps === 'number' && boot.todayAutoSteps > 0) APP.state.todayAutoSteps = boot.todayAutoSteps;

    // Safe 2-way pantry merge: never wipe local v4.8/v4.9 ingredients unknown to an older Sheet/Code.gs
    if (Array.isArray(boot.pantryIds)) {
      if (Array.isArray(boot.pantryKnownIds) && boot.pantryKnownIds.length) {
        const knownSet = new Set(boot.pantryKnownIds.map(String));
        const localUnknown = (APP.state.pantryIds || []).filter((id) => !knownSet.has(String(id)));
        APP.state.pantryIds = [...new Set([...boot.pantryIds.map(String), ...localUnknown])];
      } else if (boot.pantryIds.length) {
        APP.state.pantryIds = [...new Set([...(APP.state.pantryIds || []), ...boot.pantryIds.map(String)])];
      }
    }

    if (Array.isArray(boot.weights) && boot.weights.length) {
      const normalized = boot.weights.map(normalizeIncomingWeight).filter(Boolean);
      const realWeights = [];
      for (const w of normalized) {
        if (w.waistOnly || w.kg === null || w.kg < 35) {
          if (w.waistCm !== null && w.waistCm >= 45 && w.waistCm <= 180) {
            if (!APP.state.waistByDate) APP.state.waistByDate = {};
            APP.state.waistByDate[w.date] = w.waistCm;
          }
        } else {
          realWeights.push(w);
        }
      }
      if (realWeights.length) {
        APP.state.weights = mergeWeightHistory(APP.state.weights, realWeights).merged;
      }
    }

    // Restore & merge workout sets from Google Sheet Treinos tab (lossless across devices/updates!)
    if (boot.exerciseHistory && typeof boot.exerciseHistory === 'object') {
      const localNorm = normalizeExerciseHistory(APP.state.exerciseHistory);
      const remoteNorm = normalizeExerciseHistory(boot.exerciseHistory);
      for (const [exId, sets] of Object.entries(remoteNorm)) {
        const cur = localNorm[exId] ? [...localNorm[exId]] : [];
        const seenSlot = new Set(cur.map((s) => (s.setNum ? `${s.date}|${s.setNum}` : `${s.date}|0|${s.kg}|${s.reps}`)));
        for (const rs of sets || []) {
          const slotSig = rs.setNum ? `${rs.date}|${rs.setNum}` : `${rs.date}|0|${rs.kg}|${rs.reps}`;
          if (!seenSlot.has(slotSig)) {
            cur.push(rs);
            seenSlot.add(slotSig);
          }
        }
        cur.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.setNum || 0) - (b.setNum || 0));
        localNorm[exId] = cur.slice(-100);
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
        const inferredRefId = String(rm.refId || rm.ref_id || '').trim() || inferStapleRefId(rm.slot, rm.title);
        const rmUuid = String(rm.client_uuid || rm.clientUuid || '').trim();
        const existing = APP.state.mealsByDate[rm.date].find((m) =>
          (rmUuid && m.client_uuid && m.client_uuid === rmUuid) ||
          (inferredRefId && inferredRefId.startsWith('stp_') && m.refId === inferredRefId) ||
          (m.title === rm.title && Math.abs((m.kcal || 0) - (rm.kcal || 0)) <= 2)
        );
        if (existing) {
          if (!existing.refId && inferredRefId) existing.refId = inferredRefId;
          if (!existing.client_uuid && rmUuid) existing.client_uuid = rmUuid;
        } else {
          APP.state.mealsByDate[rm.date].push({
            id: `sheet_${rm.date}_${APP.state.mealsByDate[rm.date].length}`,
            refId: inferredRefId,
            client_uuid: rmUuid,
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

    if (Array.isArray(boot.checkins) && boot.checkins.length) {
      const byDate = new Map();
      for (const c of APP.state.checkins || []) {
        if (c && c.date) byDate.set(c.date, c);
      }
      for (const rc of boot.checkins) {
        if (!rc || !rc.date) continue;
        const sleepH = (typeof rc.sleepHours === 'number' && Number.isFinite(rc.sleepHours))
          ? rc.sleepHours
          : computeSleepHours(rc.bedtime, rc.waketime);
        if (!byDate.has(rc.date)) {
          byDate.set(rc.date, {
            date: String(rc.date).slice(0, 10),
            bedtime: rc.bedtime || '',
            waketime: rc.waketime || '',
            sleepHours: sleepH,
            steps: Number(rc.steps) || 0,
            mood: Number(rc.mood) || 3,
            caffeineCutoffOk: rc.caffeineCutoffOk !== false
          });
        }
      }
      APP.state.checkins = [...byDate.values()]
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .slice(-90);
    }

    if (boot.extraState && typeof boot.extraState === 'object') {
      const ex = boot.extraState;
      if (ex.waterMlByDate && typeof ex.waterMlByDate === 'object') {
        if (!APP.state.waterMlByDate) APP.state.waterMlByDate = {};
        for (const [d, ml] of Object.entries(ex.waterMlByDate)) {
          const val = Number(ml);
          if (Number.isFinite(val) && val > 0 && !(APP.state.waterMlByDate[d] > 0)) {
            APP.state.waterMlByDate[d] = Math.min(6000, val);
          }
        }
      }
      if (Array.isArray(ex.favoriteMeals) && ex.favoriteMeals.length) {
        if (!Array.isArray(APP.state.favoriteMeals)) APP.state.favoriteMeals = [];
        const seenFav = new Set(APP.state.favoriteMeals.map((f) => `${String(f.title || '').toLowerCase()}|${f.kcal}`));
        for (const rf of ex.favoriteMeals) {
          if (!rf || !rf.title) continue;
          const sig = `${String(rf.title).toLowerCase()}|${rf.kcal}`;
          if (!seenFav.has(sig)) {
            APP.state.favoriteMeals.push(rf);
            seenFav.add(sig);
          }
        }
        APP.state.favoriteMeals = APP.state.favoriteMeals.slice(0, 40);
      }
      if (ex.workoutSwapsByDate && typeof ex.workoutSwapsByDate === 'object') {
        if (!APP.state.workoutSwapsByDate) APP.state.workoutSwapsByDate = {};
        for (const [d, map] of Object.entries(ex.workoutSwapsByDate)) {
          if (map && typeof map === 'object' && !APP.state.workoutSwapsByDate[d]) {
            APP.state.workoutSwapsByDate[d] = map;
          }
        }
      }
      if (ex.waistByDate && typeof ex.waistByDate === 'object') {
        if (!APP.state.waistByDate) APP.state.waistByDate = {};
        for (const [d, cm] of Object.entries(ex.waistByDate)) {
          const val = Number(cm);
          if (Number.isFinite(val) && val >= 45 && val <= 180 && APP.state.waistByDate[d] === undefined) {
            APP.state.waistByDate[d] = val;
          }
        }
      }
      if (ex.staplePrefs && typeof ex.staplePrefs === 'object') {
        const curPrefs = normalizeStaplePrefs(APP.state.staplePrefs);
        APP.state.staplePrefs = normalizeStaplePrefs({
          tarde: { ...curPrefs.tarde, ...(ex.staplePrefs.tarde && typeof ex.staplePrefs.tarde === 'object' ? ex.staplePrefs.tarde : {}) },
          manha: { ...curPrefs.manha, ...(ex.staplePrefs.manha && typeof ex.staplePrefs.manha === 'object' ? ex.staplePrefs.manha : {}) }
        });
      }
    }

    pruneOldDatedState();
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

  updateHeaderDate();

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
        staplePrefs: normalizeStaplePrefs(savedState.staplePrefs),
        exerciseHistory: normalizeExerciseHistory(savedState.exerciseHistory),
        pantryIds: savedState.pantryIds?.length ? savedState.pantryIds : defaultPantry,
        ifThenCards: normalizeIfThenCards(savedState.ifThenCards)
      }
    : { ...DEFAULT_STATE, staplePrefs: normalizeStaplePrefs(DEFAULT_STAPLE_PREFS), pantryIds: defaultPantry };
  pruneOldDatedState();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => { APP.tab = btn.dataset.tab; window.scrollTo(0, 0); render(); };
  });
  document.getElementById('btn-theme').onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  };
  document.getElementById('btn-sync').onclick = () => doFullSync();
  document.getElementById('btn-rest-sub').onclick = () => {
    if (!APP.restEndAt) return;
    APP.restEndAt = Math.max(Date.now() + 5000, APP.restEndAt - 15000);
    updateRestDisplay();
  };
  document.getElementById('btn-rest-add').onclick = () => {
    if (!APP.restEndAt) return;
    APP.restEndAt += 15000;
    updateRestDisplay();
  };
  document.getElementById('btn-rest-stop').onclick = stopRestTimer;
  document.getElementById('modal-backdrop').onclick = (e) => { if (e.target.id === 'modal-backdrop') closeModal(true); };

  let swReg = null;
  window.addEventListener('online', async () => { await flushOutbox(); await updateSyncBadge(); swReg?.update?.().catch(() => {}); });
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden) {
      updateHeaderDate();
      if (APP.restEndAt) updateRestDisplay();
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
