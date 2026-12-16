// Обновляйте VERSION при каждой публикации, если меняете файлы приложения.
const VERSION = 'ordinator-sites-v24-drug-review';
const ASSETS = [
  './', './index.html', './styles.css?v=16', './manifest.webmanifest',
  './js/timers.js?v=17', './js/weekly-word.js', './js/dates.js', './js/charts.js', './js/pdf_store.js', './js/catalog.js', './js/clinical.js', './js/dynamics.js', './js/excel.js', './js/storage.js', './js/sync.js', './js/calculators.js?v=22', './js/drug-drafts.js?v=2', './js/app.js?v=24',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('ordinator-') && key !== VERSION).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) return;
  if (url.pathname === new URL('./api/sync', self.registration.scope).pathname) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.match('./index.html')) || Response.error()));
    return;
  }
  event.respondWith(caches.match(req).then(cached => cached || fetch(req)));
});
