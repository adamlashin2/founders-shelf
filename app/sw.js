/* Founders — offline shell.
   Keeps the app itself (page, data, icons, portraits) openable with no network.
   Episode audio is NOT handled here: downloads live in IndexedDB and are played
   from blob URLs (see "offline downloads" in index.html), which works on iOS
   where media requests do not reliably go through a service worker. */
const SHELL = 'fs-shell-v1';
const CORE = ['./', 'index.html', 'episodes.json', 'portraits.json', 'manifest.json',
              'version.txt', 'assets/icon.png', 'assets/icon-192.png', 'assets/fonts/SF-Pro.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('fs-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* page, data and the build stamp: network first so deploys still land, cache
   when offline. Everything else same-origin (portraits, glyphs, fonts): cache
   first, so they cost nothing after the first load. When version.txt comes back
   with a new build, those cached assets are dropped and refetched lazily, so a
   replaced portrait still shows up after a deploy. Cross-origin (the audio CDN)
   is left alone. */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const fresh = req.mode === 'navigate' || /\.(json|txt|html)$/.test(url.pathname) || url.pathname.endsWith('/');
  e.respondWith(fresh ? networkFirst(req) : cacheFirst(req));
});

async function put(req, res) {
  if (!res || !res.ok || res.status !== 200) return;
  const c = await caches.open(SHELL);
  /* store without the ?v= / ?t= busting query so offline lookups find it */
  const u = new URL(req.url); u.search = '';
  await c.put(req.mode === 'navigate' ? 'index.html' : u.href, res);
}
async function fromCache(req) {
  const c = await caches.open(SHELL);
  if (req.mode === 'navigate') return (await c.match('index.html')) || c.match('./');
  return c.match(req, { ignoreSearch: true });
}
async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (new URL(req.url).pathname.endsWith('/version.txt')) await purgeIfNewBuild(res.clone());
    put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await fromCache(req);
    if (hit) return hit;
    throw err;
  }
}
async function cacheFirst(req) {
  const hit = await fromCache(req);
  if (hit) return hit;
  const res = await fetch(req);
  put(req, res.clone());
  return res;
}
async function purgeIfNewBuild(res) {
  if (!res.ok) return;
  const c = await caches.open(SHELL);
  const old = await c.match('version.txt', { ignoreSearch: true });
  const [a, b] = [old ? (await old.text()).trim() : '', (await res.text()).trim()];
  if (!a || a === b) return;
  for (const k of await c.keys())
    if (new URL(k.url).pathname.includes('/assets/')) await c.delete(k);
}
