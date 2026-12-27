// Campsites rarely have signal: keep the whole app on the phone. The deploy stamps a new name per build.
const CACHE = 'tentscan-__BUILD__';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
  ...['app', 'ar', 'demo', 'level', 'locate', 'locate-worker', 'map', 'orient', 'parse', 'score', 'solve', 'terrain', 'units', 'worker'].map((f) => `js/${f}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('tentscan-') && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
