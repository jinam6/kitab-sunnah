const SHELL = 'kitab-shell-v1';
const DB_CACHE = 'kitab-db-v1';
const SHELL_FILES = [
  './', './index.html', './styles.css', './app.js', './manifest.webmanifest',
  './vendor/index.mjs', './vendor/sqlite3-bundler-friendly-CKJF5XEn.mjs',
  './vendor/sqlite3-worker1-promiser.mjs', './vendor/sqlite3-worker1.mjs',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'cache-db') return;
  e.waitUntil((async () => {
    const cache = await caches.open(DB_CACHE);
    if (await cache.match('kitab.sqlite.gz')) return;
    const res = await fetch('kitab.sqlite.gz');
    if (res.ok) await cache.put('kitab.sqlite.gz', res);
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (url.pathname.endsWith('kitab.sqlite.gz')) {
    e.respondWith((async () => {
      const cache = await caches.open(DB_CACHE);
      const hit = await cache.match('kitab.sqlite.gz');
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put('kitab.sqlite.gz', res.clone());
      return res;
    })());
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      return hit || Response.error();
    }
  })());
});
