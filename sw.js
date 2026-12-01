const CACHE_NAME = 'fitness-lab-v1';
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
  './data/program.json',
  './data/portfir_v7_1.json',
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
  // Network-only for all POST requests (Google Apps Script sync) & external APIs
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Allow Google Fonts / Open Food Facts to pass through with network-first
    return;
  }

  // Cache-first for local app shell, JSON data, and offline exercise images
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
