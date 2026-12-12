const CACHE_NAME = 'fitness-lab-v4-9-4';
const APP_SHELL = [
  './',
  './index.html',
  './css/index.css?v=4.9.4',
  './js/engine.js?v=4.9.4',
  './js/db.js',
  './js/api.js?v=4.9.4',
  './js/app.js?v=4.9.4',
  './data/pt_products.json',
  './data/flavor_systems.json',
  './data/recipes_library.json',
  './data/program.json',
  './data/portfir_v7_1.json',
  './assets/recipes/pasta.jpg',
  './assets/recipes/wrap.jpg',
  './assets/recipes/burger.jpg',
  './assets/recipes/peixe.jpg',
  './assets/recipes/wok.jpg',
  './assets/recipes/bowl.jpg',
  './assets/recipes/frango_batata.jpg',
  './assets/recipes/frango_arroz.jpg',
  './assets/recipes/carne_prato.jpg',
  './assets/recipes/bowl_salgado.jpg',
  './assets/recipes/omelete.jpg',
  './assets/recipes/tosta.jpg',
  './assets/recipes/pizza_fit.jpg',
  './assets/recipes/almondegas.jpg',
  './assets/recipes/ramen_estufado.jpg',
  './assets/recipes/panquecas.jpg',
  './assets/recipes/brownie_choco.jpg',
  './assets/recipes/sobremesa_cremosa.jpg',
  './manifest.webmanifest?v=6',
  './icons/icon-192.png?v=6',
  './icons/icon-512.png?v=6',
  './icons/icon-maskable-512.png?v=6'
];

const EXERCISE_MEDIA_IDS = [
  'Ab_Crunch_Machine',
  'Barbell_Hip_Thrust',
  'Butterfly',
  'Cable_Crossover',
  'Cable_Hammer_Curls_-_Rope_Attachment',
  'Cable_One_Arm_Tricep_Extension',
  'Cable_Rope_Overhead_Triceps_Extension',
  'Cable_Rope_Rear-Delt_Rows',
  'Cable_Seated_Lateral_Raise',
  'Calf_Press_On_The_Leg_Press_Machine',
  'Close-Grip_Front_Lat_Pulldown',
  'Concentration_Curls',
  'Face_Pull',
  'Hack_Squat',
  'Hyperextensions_Back_Extensions',
  'Incline_Dumbbell_Press',
  'Leg_Extensions',
  'Leg_Press',
  'Leverage_Chest_Press',
  'Leverage_Incline_Chest_Press',
  'Leverage_Iso_Row',
  'Leverage_Shoulder_Press',
  'Lying_Leg_Curls',
  'Machine_Preacher_Curls',
  'Narrow_Stance_Leg_Press',
  'One_Arm_Lat_Pulldown',
  'Pallof_Press_With_Rotation',
  'Reverse_Machine_Flyes',
  'Seated_Cable_Rows',
  'Seated_Dumbbell_Curl',
  'Seated_Leg_Curl',
  'Seated_One-arm_Cable_Pulley_Rows',
  'Seated_Side_Lateral_Raise',
  'Side_Lateral_Raise',
  'Standing_Biceps_Cable_Curl',
  'Standing_Calf_Raises',
  'Stiff-Legged_Dumbbell_Deadlift',
  'Thigh_Abductor',
  'Thigh_Adductor',
  'Triceps_Pushdown_-_Rope_Attachment',
  'Wide-Grip_Lat_Pulldown'
];

const EXERCISE_IMAGES = EXERCISE_MEDIA_IDS.flatMap((id) => [
  `./assets/exercises/${id}/0.jpg`,
  `./assets/exercises/${id}/1.jpg`
]);

async function precacheInBatches(cache, urls, batchSize = 10, strict = false) {
  for (let i = 0; i < urls.length; i += batchSize) {
    const chunk = urls.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      chunk.map(async (url) => {
        const resp = await fetch(new Request(url, { cache: 'no-cache' }));
        if (!resp || !resp.ok) throw new Error(`HTTP_${resp?.status || 'ERR'}:${url}`);
        await cache.put(url, resp);
      })
    );
    if (strict) {
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await precacheInBatches(cache, APP_SHELL, 12, true);
        await precacheInBatches(cache, EXERCISE_IMAGES, 10, false);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  const isCodeOrData = /\.(html|js|css|json|webmanifest)$/i.test(url.pathname) || url.pathname.endsWith('/');
  if (isCodeOrData) {
    event.respondWith(
      fetch(req.url, { cache: 'no-cache' })
        .then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => cached || new Response('', { status: 503, statusText: 'Offline' })))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return resp;
        })
        .catch(() => new Response('', { status: 503, statusText: 'Offline' }));
    })
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'flush-queue') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'TRIGGER_FLUSH' }));
      })
    );
  }
});
