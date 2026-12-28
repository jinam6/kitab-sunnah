const SHELL = 'kitab-shell-v4';
const DB_CACHE = 'kitab-db-v2';
const TTS_CACHE = 'kitab-tts-v1';
const KEEP = [SHELL, DB_CACHE, TTS_CACHE];
const SHELL_FILES = [
  './', './index.html', './styles.css', './app.js', './manifest.webmanifest',
  './vendor/index.mjs', './vendor/sqlite3-bundler-friendly-CKJF5XEn.mjs',
  './vendor/sqlite3-worker1-promiser.mjs', './vendor/sqlite3-worker1.mjs',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    for (const f of SHELL_FILES) {
      const res = await fetch(new Request(f, {cache: 'reload'}));
      if (res.ok) await c.put(f, res);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const n of await caches.keys()) if (!KEEP.includes(n)) await caches.delete(n);
    await self.clients.claim();
  })());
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

  if (url.pathname.endsWith('sw.js')) return;

  if (url.pathname.includes('/tts/')) {
    e.respondWith((async () => {
      const cache = await caches.open(TTS_CACHE);
      const hit = await cache.match(e.request, {ignoreSearch: true});
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    })());
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) {
      fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); }).catch(()=>{});
      return hit;
    }
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});
