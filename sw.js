/* TPVM offline shell.
   - The app's own page, scripts and styles: network first, revalidated with the server every time (cache: 'no-cache'),
     so a new version always wins even when the server sends no cache headers; the cached copy is used offline.
   - The local India data pack (data/pack/**): every file but the manifest carries the pack's build stamp (?b=…, js/pack.js),
     so it is cache first, keyed by the full URL, in a runtime cache capped at ~60 MB / 600 files (oldest out first).
     A rebuilt pack has a new manifest and a new stamp: the cached pack files are dropped, and a file stored under a new
     stamp evicts its copies under older ones. A pack file without a stamp is treated like the app's own files.
   - MapLibre and the web fonts: stale-while-revalidate.
   - Everything else (APIs, map tiles, other origins) is never cached here.
   Bump VERSION with the ?v= number in index.html: old caches are deleted on activate. */
const VERSION = 'tpvm-86';
const SHELL = VERSION + '-shell', PACK = VERSION + '-pack', CDN = VERSION + '-cdn';
const PACK_MAX_FILES = 600, PACK_MAX_BYTES = 60 * 1024 * 1024;
const PACK_INDEX = new URL('./__tpvm-pack-index', self.location).href;
const V = '?v=86';
const PRECACHE = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png',
  ...['styles', 'brief', 'ui2', 'atlas'].map(n => `./css/${n}.css${V}`),
  ...['config', 'dishes', 'pack', 'api', 'share', 'planner', 'holidays', 'app', 'brief', 'assistant'].map(n => `./js/${n}.js${V}`)];

/** A plain GET of the same URL that revalidates with the server (a navigation request cannot be re-made as one). */
const fresh = url => fetch(new Request(url, { cache: 'no-cache', credentials: 'same-origin' }));

self.addEventListener('install', e => {
  // one file at a time and failures ignored: a missing optional script must not stop the install
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(PRECACHE.map(u => fresh(new URL(u, self.location).href)
    .then(res => (res.ok ? c.put(u, res) : null)).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('tpvm-') && !k.startsWith(VERSION + '-')).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const CDN_OK = url => (url.hostname === 'unpkg.com' && url.pathname.startsWith('/maplibre-gl@')) || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith('/data/pack/manifest.json')) { e.respondWith(packManifest(req)); return; }
    if (url.pathname.includes('/data/pack/')) { e.respondWith(url.searchParams.has('b') ? packFirst(req) : networkFirst(req)); return; }
    if (req.mode === 'navigate' || url.pathname.endsWith('/') || /\.(html|js|css|webmanifest|svg|png|json)$/.test(url.pathname)) { e.respondWith(networkFirst(req)); return; }
    return;
  }
  if (CDN_OK(url)) e.respondWith(staleWhileRevalidate(req, e));
  // anything else: straight to the network, never cached
});

async function networkFirst(req) {
  const c = await caches.open(SHELL), nav = req.mode === 'navigate';
  try {
    let res = await fresh(req.url);
    // a navigation must not be answered with a redirected response (Safari refuses it): hand over a clean copy
    if (nav && res.redirected) res = new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
    if (res.ok) c.put(req.url, res.clone()).catch(() => {});
    return res;
  } catch {
    const hit = await c.match(req.url) || (nav ? (await c.match('./index.html') || await c.match('./')) : null);
    return hit || Response.error();
  }
}

/* The pack's manifest says which build the pack is: always revalidated, and a different build empties the pack cache. */
async function packManifest(req) {
  const c = await caches.open(SHELL);
  try {
    const res = await fresh(req.url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text(), old = await c.match(req.url);
    if (old && (await old.text()) !== text) await caches.delete(PACK);
    const headers = { 'content-type': res.headers.get('content-type') || 'application/json' };
    await c.put(req.url, new Response(text, { headers }));
    return new Response(text, { headers });
  } catch {
    return (await c.match(req.url)) || Response.error();
  }
}

let packChain = Promise.resolve();
async function packFirst(req) {
  const c = await caches.open(PACK), hit = await c.match(req.url);   // the full URL, build stamp included
  if (hit) return hit;
  const res = await fetch(req.url);
  if (res.ok) { const copy = res.clone(); packChain = packChain.then(() => remember(req.url, copy)).catch(() => {}); }
  return res;
}
const noQuery = u => u.split('?')[0];
/** Store one pack file and keep the cache inside its limits; the index (url, bytes; oldest first) lives in the cache too.
    Copies of the same file under another build stamp are dropped. */
async function remember(url, res) {
  const c = await caches.open(PACK), buf = await res.arrayBuffer();
  await c.put(url, new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers }));
  const ir = await c.match(PACK_INDEX);
  let idx = ir ? await ir.json().catch(() => []) : [];
  if (!Array.isArray(idx)) idx = [];
  const path = noQuery(url), stale = idx.filter(x => x[0] !== url && noQuery(x[0]) === path);
  for (const [u] of stale) await c.delete(u);
  idx = idx.filter(x => noQuery(x[0]) !== path);
  idx.push([url, buf.byteLength]);
  let total = idx.reduce((s, x) => s + (x[1] || 0), 0);
  while (idx.length > PACK_MAX_FILES || total > PACK_MAX_BYTES) {
    const [u, b] = idx.shift();
    total -= b || 0;
    await c.delete(u);
  }
  await c.put(PACK_INDEX, new Response(JSON.stringify(idx), { headers: { 'content-type': 'application/json' } }));
}

async function staleWhileRevalidate(req, e) {
  const c = await caches.open(CDN), hit = await c.match(req);
  const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()).catch(() => {}); return res; }).catch(() => null);
  if (hit) { e.waitUntil(net); return hit; }
  return (await net) || Response.error();
}
