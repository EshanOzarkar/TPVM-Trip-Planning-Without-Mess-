/* The local India data pack (built by tools/build_pack.py from OpenStreetMap, Wikipedia and Wikivoyage).
   Everything here is optional: if data/pack/ is missing or a cell is not in it, callers fall back to the
   online services, so the app works either way.

     PACK.ready()              -> Promise<boolean>  the manifest loaded
     PACK.places(cat, lat, lon, km, filter?)   -> Promise<Overpass-shaped elements> from the cells around a point
     PACK.aroundRoute(cat, pts, km)            -> the same, near any point of a route
     PACK.searchTowns(text, n) -> Promise<geocode-shaped rows> from the local gazetteer
     PACK.guide(name)          -> Promise<guide | null>  a Wikivoyage destination guide
     PACK.region(text)         -> Promise<region | null> a state / region with its top places (regions.json)
*/
const PACK = (() => {
  const BASE = 'data/pack/';
  const CELL_DEG = 0.25;
  let manifest = null, loading = null, towns = null, townsLoading = null, regions = null;
  const cells = new Map(), guides = new Map(), catSeen = new Map(), catCounted = new Map();

  /* The manifest is always re-checked with the server; every other pack file carries the build stamp in its URL,
     so a rebuilt pack is never mixed with files the browser (or the service worker) cached from the old one. */
  let stamp = '';
  const fetchJson = async (url, opts) => { const r = await fetch(stamp && !opts ? `${url}?b=${stamp}` : url, opts); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

  function ready() {
    if (!loading) loading = fetchJson(BASE + 'manifest.json', { cache: 'no-cache' }).then(m => { manifest = m; stamp = encodeURIComponent(`${m.built || ''}-${Object.values(m.counts || {}).reduce((a, n) => a + (+n || 0), 0)}`); return true; }).catch(() => false);
    return loading;
  }
  const has = () => !!manifest;

  const rad = d => d * Math.PI / 180;
  const km = (la1, lo1, la2, lo2) => {
    const a = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  };

  /** The cell files that overlap a circle. */
  function keysAround(lat, lon, r) {
    const dLat = r / 111, dLon = r / (111 * Math.cos(rad(lat)));
    const y0 = Math.floor((lat - dLat) / CELL_DEG), y1 = Math.floor((lat + dLat) / CELL_DEG);
    const x0 = Math.floor((lon - dLon) / CELL_DEG), x1 = Math.floor((lon + dLon) / CELL_DEG);
    const out = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(y + '_' + x);
    return out;
  }

  async function cell(key) {
    if (!manifest?.cells[key]) return null;
    // a failed fetch is forgotten, so the next call tries again
    if (!cells.has(key)) cells.set(key, fetchJson(`${BASE}cells/${key}.json`).catch(() => { cells.delete(key); return null; }));
    return cells.get(key);
  }

  /** Does this pack carry the category at all? Old packs have no `svc`. Cells omit empty categories,
      so this asks the manifest (an explicit `categories` list, or the per-cell counts). */
  function hasCat(cat) {
    if (!manifest) return false;
    if (Array.isArray(manifest.categories)) return manifest.categories.includes(cat);
    if (!catSeen.has(cat)) catSeen.set(cat, Object.values(manifest.cells || {}).some(c => c && c[cat]));
    return catSeen.get(cat);
  }
  /** Only the cells that hold something of this category, when the manifest counts it per cell. */
  function usable(keys, cat) {
    if (!catCounted.has(cat)) catCounted.set(cat, Object.values(manifest.cells || {}).some(c => c && typeof c === 'object' && c[cat] > 0));
    const counted = catCounted.get(cat);
    return keys.filter(k => { const c = manifest.cells[k]; return c && (!counted || typeof c !== 'object' || c[cat] > 0); });
  }

  /** Loads cells in parallel, at most 8 at a time. */
  async function loadCells(keys) {
    const out = new Array(keys.length);
    let i = 0;
    const worker = async () => { while (i < keys.length) { const j = i++; out[j] = await cell(keys[j]); } };
    await Promise.all(Array.from({ length: Math.min(8, keys.length) }, worker));
    return out;
  }

  /** True if the pack has any data around the point (so a miss means "nothing there", not "not built"). */
  const covers = (lat, lon) => has() && keysAround(lat, lon, 1).some(k => manifest.cells[k]);

  // `name0`: the map's own name when the pack shows another one (an English label like "Lake Palace" for Jal Mahal)
  const asEl = p => ({ type: 'node', id: p.i, key: p.i, lat: p.a, lon: p.o, tags: { ...p.t, name: p.n }, score: p.s, blurb: p.d, img: p.m, wiki: p.w, voyage: p.v,
    ...(p.t?.name && p.t.name !== p.n ? { name0: p.t.name } : {}) });

  /** Places of one category within r km, shaped like Overpass elements so the app can use them unchanged.
      `filter(item)` (optional) sees the raw item ({ n, a, o, t, ... }) and keeps it when true. */
  async function places(cat, lat, lon, r, filter) {
    if (!(await ready()) || !covers(lat, lon) || !hasCat(cat)) throw new Error('not in the local pack');
    const out = [];
    for (const c of await loadCells(usable(keysAround(lat, lon, r), cat))) {
      for (const p of (c && c[cat]) || []) {
        if (km(lat, lon, p.a, p.o) > r || (filter && !filter(p))) continue;
        out.push(asEl(p));
      }
    }
    return out;
  }

  /** Places of one category near any point of a route (a list of [lat, lon]), with how far each is off the line. */
  async function aroundRoute(cat, pts, r) {
    if (!(await ready()) || !hasCat(cat)) throw new Error('not in the local pack');
    const keys = new Set();
    pts.forEach(p => keysAround(p[0], p[1], r).forEach(k => keys.add(k)));
    const out = [], seen = new Set();
    for (const c of await loadCells(usable([...keys], cat))) {
      for (const p of (c && c[cat]) || []) {
        if (seen.has(p.i)) continue;
        let best = Infinity;
        for (const q of pts) { const d = km(q[0], q[1], p.a, p.o); if (d < best) best = d; }
        if (best <= r) { seen.add(p.i); out.push(asEl(p)); }
      }
    }
    return out;
  }

  /* ---------- towns (gazetteer) ---------- */
  function loadTowns() {
    if (!townsLoading) townsLoading = ready().then(ok => ok ? fetchJson(BASE + 'towns.json') : null)
      .then(rows => { towns = rows && rows.map(r => ({ ...r, _n: r.n.toLowerCase(), _a: (r.a || []).map(a => a.toLowerCase()) })); if (!towns) townsLoading = null; return towns; })
      .catch(() => { townsLoading = null; return null; });
    return townsLoading;
  }
  /* Old and region names people type that the gazetteer's own alias field (`a`) does not carry:
     alias -> [town, state]. A hit counts as an exact match and ranks above a same-named village. */
  const ALIAS = {
    coorg: ['Madikeri', 'Karnataka'], kodagu: ['Madikeri', 'Karnataka'], benares: ['Varanasi', 'Uttar Pradesh'],
    pondy: ['Puducherry', 'Puducherry'], kodai: ['Kodaikanal', 'Tamil Nadu'], poona: ['Pune', 'Maharashtra'],
    mangalore: ['Mangaluru', 'Karnataka'], cawnpore: ['Kanpur', 'Uttar Pradesh'], alleppey: ['Alappuzha', 'Kerala'],
    trichy: ['Tiruchirappalli', 'Tamil Nadu'], simla: ['Shimla', 'Himachal Pradesh'], gurugram: ['Gurgaon', 'Haryana'],
    hubballi: ['Hubli', 'Karnataka'], 'sri vijaya puram': ['Port Blair', 'Andaman and Nicobar'],
    // already in `a` today; kept so a rebuilt pack that drops them still resolves
    pondicherry: ['Puducherry', 'Puducherry'], banaras: ['Varanasi', 'Uttar Pradesh'], kashi: ['Varanasi', 'Uttar Pradesh'],
    trivandrum: ['Thiruvananthapuram', 'Kerala'], calicut: ['Kozhikode', 'Kerala'], cochin: ['Kochi', 'Kerala'],
    baroda: ['Vadodara', 'Gujarat'], mysore: ['Mysuru', 'Karnataka'], bombay: ['Mumbai', 'Maharashtra'],
    madras: ['Chennai', 'Tamil Nadu'], calcutta: ['Kolkata', 'West Bengal'], bangalore: ['Bengaluru', 'Karnataka'],
    vizag: ['Visakhapatnam', 'Andhra Pradesh'], allahabad: ['Prayagraj', 'Uttar Pradesh'], ooty: ['Udhagamandalam', 'Tamil Nadu'],
  };
  const KIND_RANK = { city: 0, town: 1, suburb: 2, village: 3 };
  // `byAlias`: matched only through the region/old-name table above ("Coorg" -> Madikeri), not by the town's own name
  const asRow = (r, exact, byAlias) => ({ exact: !!exact, ...(byAlias ? { byAlias: true } : {}),
    name: r.n, city: r.n, state: r.st || '', district: r.di || '', country: 'India', cc: 'IN', lat: r.la, lon: r.lo,
    label: [r.n, r.st, 'India'].filter(Boolean).join(', '), wikiTitle: r.w, blurb: r.d, img: r.m, kind: r.k, pop: r.p || 0, local: true,
  });

  /** Towns whose name matches the text ("kaly", "Pandharpur", "Nashik, Maharashtra"). Best matches first. */
  async function searchTowns(text, limit = 6) {
    const t = await loadTowns();
    if (!t) return [];
    const [first, ...rest] = String(text).split(',');
    const q = first.trim().toLowerCase().replace(/\s+/g, ' '), stateQ = rest.join(' ').trim().toLowerCase();
    if (q.length < 2) return [];
    const al = ALIAS[q], alN = al && al[0].toLowerCase(), alSt = al && al[1].toLowerCase();
    // several towns share a name (Manali in Himachal and a Chennai suburb): the one the travel guide of that name is about wins
    const gd = manifest?.guides?.[slugOf(q)], byGuide = r => !!(gd && gd.a != null && km(r.la, r.lo, gd.a, gd.o) <= 25);
    const scored = [];
    for (const r of t) {
      let s = null;
      if (al && r._n === alN && (r.st || '').toLowerCase() === alSt) s = -1;
      else if (r._n === q || r._a.includes(q)) s = 0;
      else if (r._n.startsWith(q) || r._a.some(a => a.startsWith(q))) s = 1;
      else if (q.length >= 4 && r._n.includes(q)) s = 2;
      if (s === null) continue;
      if (stateQ && !(r.st || '').toLowerCase().includes(stateQ)) continue;
      const g = s <= 0 && byGuide(r);
      scored.push([s * 10 - (g ? 9 : 0) + (KIND_RANK[r.k] ?? 4) * 2 - Math.min(1.9, Math.log10((r.p || 1)) / 3), r, s, g]);
    }
    scored.sort((a, b) => a[0] - b[0]);
    const out = [], seen = new Set();
    for (const [, r, s, g] of scored) {
      const key = r._n + '|' + r.st;
      if (seen.has(key)) continue;
      seen.add(key); out.push({ ...asRow(r, s <= 0, s === -1 && r._n !== q && !r._a.includes(q)), ...(g ? { guide: true } : {}) });
      if (out.length >= limit) break;
    }
    if (!out.length && q.length >= 5) return fuzzyTowns(t, q, stateQ, limit);   // a misspelling: "chatrapati samjhaji nagar"
    return out;
  }

  /* ---------- misspellings ---------- */
  /** A sound-alike key: spelling variants of Indian names collapse together (Chhatrapati / Chatrapati, Sambhaji / Samjhaji). */
  const phon = s => String(s).toLowerCase().replace(/[^a-z]/g, '').replace(/h/g, '').replace(/w/g, 'v').replace(/z/g, 'j').replace(/y/g, 'i')
    .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ph/g, 'f').replace(/(.)\1+/g, '$1');
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        cur.push(v); if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  function fuzzyTowns(t, q, stateQ, limit) {
    // short words have many near neighbours ("Sikkim" / "Hikkim"): allow one edit and require the same first letter
    const letters = q.replace(/[^a-z]/g, ''), short = letters.length < 7;
    const kq = phon(q), max = short ? 1 : Math.min(3, Math.ceil(kq.length / 8));
    const hits = [];
    for (const r of t) {
      if (stateQ && !(r.st || '').toLowerCase().includes(stateQ)) continue;
      r._k ||= [[r._n, phon(r.n)], ...r._a.map(a => [a, phon(a)])];
      let best = max + 1;
      for (const [raw, k] of r._k) {
        if (short && raw[0] !== letters[0]) continue;
        const d = lev(kq, k, max); if (d < best) best = d;
      }
      if (best <= max) hits.push([best * 10 + (KIND_RANK[r.k] ?? 4) * 2 - Math.min(1.9, Math.log10((r.p || 1)) / 3), r]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    const out = [], seen = new Set();
    for (const [, r] of hits) {
      const key = r._n + '|' + r.st;
      if (seen.has(key)) continue;
      seen.add(key); out.push({ ...asRow(r, false), fuzzy: true, typed: q });
      if (out.length >= limit) break;
    }
    return out;
  }

  /* ---------- guides ---------- */
  const slugOf = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  async function guide(name) {
    if (!(await ready())) return null;
    const slug = slugOf(name);
    if (!manifest.guides?.[slug]) return null;
    if (!guides.has(slug)) guides.set(slug, fetchJson(`${BASE}guides/${slug}.json`).catch(() => { guides.delete(slug); return null; }));
    return guides.get(slug);
  }

  /* ---------- regions (states, union territories, tourist regions) ---------- */
  /** { name, kind, lat, lon, places: [{ n, la, lo, st, d?, s }] } for "Goa", "kerala", "Spiti"..., or null. */
  async function region(text) {
    const q = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q || !(await ready()) || manifest.regions !== true) return null;
    if (!regions) regions = fetchJson(BASE + 'regions.json').catch(() => { regions = null; return null; });
    const all = await regions;
    return (all && all[q]) || null;
  }

  /** The Wikivoyage title of the pack's guide for a place name, or null (no fetch: the manifest has it). */
  const guideTitle = name => manifest?.guides?.[slugOf(name)]?.t || null;

  return { ready, has, covers, places, aroundRoute, searchTowns, guide, guideTitle, region, manifest: () => manifest };
})();
