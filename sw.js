const CACHE_NAME = 'fitness-lab-v2';
const APP_SHELL = [
  './',
  './index.html',
  './css/index.css',
  './js/engine.js',
  './js/db.js',
  './js/api.js',
  './js/app.js',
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
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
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

  // Network-first for HTML/JS/CSS/JSON so v2 updates propagate fast, fallback to cache offline
  const isCodeOrData = /\.(html|js|css|json)$/i.test(url.pathname) || url.pathname.endsWith('/');
  if (isCodeOrData) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for offline exercise & recipe images
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return resp;
      });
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
