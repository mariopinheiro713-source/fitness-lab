const CACHE_NAME = 'fitness-lab-v4-7-1';
const APP_SHELL = [
  './',
  './index.html',
  './css/index.css?v=4.7',
  './js/engine.js?v=4.7.1',
  './js/db.js',
  './js/api.js?v=4.7',
  './js/app.js?v=4.7.1',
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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        APP_SHELL.map((url) =>
          fetch(new Request(url, { cache: 'no-cache' }))
            .then((resp) => (resp && resp.ok ? cache.put(url, resp) : null))
            .catch(() => null)
        )
      ))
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
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return resp;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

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
