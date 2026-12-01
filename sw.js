/* PRESSINE — cache offline con rete prioritaria per i dati aggiornati. */
const CACHE = 'pressine-v1';
const CORE = [
  './',
  './index.html',
  './assets/css/style.css',
  './assets/js/app.js',
  './manifest.webmanifest',
  './assets/icons/pressine.svg',
  './assets/illustrations/dispatch.svg',
  './assets/illustrations/territories.svg',
  './assets/illustrations/gaza.svg',
  './assets/illustrations/olive-groves.svg',
  './assets/illustrations/documents.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()).catch(() => {}),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) return;

  if (url.pathname.includes('/data/') || url.pathname.includes('/assets/i18n/')) {
    const cacheKey = new Request(url.origin + url.pathname, { method: 'GET' });
    event.respondWith(
      fetch(request, { cache: 'no-store' }).then((response) => {
        if (response.ok) caches.open(CACHE).then((cache) => cache.put(cacheKey, response.clone())).catch(() => {});
        return response;
      }).catch(() => caches.match(cacheKey).then((hit) => hit || caches.match('./index.html'))),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => hit || fetch(request).then((response) => {
      if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone())).catch(() => {});
      return response;
    }).catch(() => caches.match('./index.html'))),
  );
});
