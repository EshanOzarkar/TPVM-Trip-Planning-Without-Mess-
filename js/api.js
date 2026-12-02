/* Network layer. All services are free & keyless:
   Nominatim (geocoding), Photon (typeahead), Overpass (OSM places), OSRM (road distance/time),
   Wikipedia / Wikivoyage / Commons (text, photos, page views), Open-Meteo (weather, climate, air quality). */

const API = (() => {
  /* ---------- in-memory cache: a small LRU so a long session does not grow without bound ---------- */
  const MEM_MAX = 400, mem = new Map();
  const cache = {
    has: k => mem.has(k),
    get(k) { if (!mem.has(k)) return undefined; const v = mem.get(k); mem.delete(k); mem.set(k, v); return v; },
    set(k, v) { mem.delete(k); mem.set(k, v); if (mem.size > MEM_MAX) mem.delete(mem.keys().next().value); return cache; },
  };
  /** A value cached in memory for `ms`, else undefined. */
  const memGet = (k, ms) => { const v = cache.get(k); return v && Date.now() - v.t < ms ? v.d : undefined; };
  const memSet = (k, d) => { cache.set(k, { t: Date.now(), d }); return d; };

  /** Runs at most `n` of the given async jobs at once. */
  function limiter(n) {
    let active = 0; const q = [];
    const next = () => {
      while (active < n && q.length) {
        const [fn, ok, no] = q.shift(); active++;
        Promise.resolve().then(fn).then(ok, no).finally(() => { active--; next(); });
      }
    };
    return fn => new Promise((ok, no) => { q.push([fn, ok, no]); next(); });
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- fetch with retry: network errors, timeouts and "busy" answers get a couple more tries ---------- */
  const RETRY_STATUS = new Set([429, 502, 503, 504]);
  async function fetchJSON(url, { method = 'GET', body, headers, timeout = 25000, retries = 2 } = {}) {
    for (let attempt = 0; ; attempt++) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      let wait = 0;
      try {
        const r = await fetch(url, { method, body, headers, signal: ctl.signal });
        if (!r.ok) {
          const e = new Error('HTTP ' + r.status); e.status = r.status;
          // some services explain a refusal in a JSON body (OSRM: 400 {"code":"NoRoute"}): keep it for the caller
          if (r.status >= 400 && r.status < 500) { try { e.body = await r.json(); } catch { /* no JSON body */ } }
          const ra = r.headers.get('Retry-After');
          if (ra) { const s = Number(ra); wait = Math.min(8000, Math.max(0, isNaN(s) ? Date.parse(ra) - Date.now() : s * 1000) || 0); }
          throw e;
        }
        return await r.json();
      } catch (err) {
        clearTimeout(t);
        let e = err;
        if (ctl.signal.aborted) { e = new Error('Timed out'); e.timeout = true; }
        // other 4xx are our own mistake and a malformed body will not improve: fail at once
        const retryable = e.timeout || (e.status ? RETRY_STATUS.has(e.status) : !(e instanceof SyntaxError));
        if (!retryable || attempt >= retries) throw e;
        await sleep(wait || 1000 * 2 ** attempt + Math.random() * 500);
      } finally { clearTimeout(t); }
    }
  }

  /* Wikimedia asks clients to identify themselves and not to hammer the API. Api-User-Agent passes their
     CORS preflight on api.php (checked); the REST pageviews API rejects the preflight, so it goes without. */
  const wmLimit = limiter(4);
  const WM_HEAD = { 'Api-User-Agent': 'TPVM-travel-planner/1.0 (static web app)' };
  const wm = (url, opts = {}) => wmLimit(() => fetchJSON(url, { ...opts, headers: { ...WM_HEAD, ...(opts.headers || {}) } }));

  /* ---------- persistent cache (24h by default, per-entry TTL allowed) ---------- */
  const LS = 'wf.c.', DAY = 864e5, LS_CAP = 2.5e6;   // chars; leaves room for the app's own tpvm.v1 state
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  let lsIdx = null;   // storage key -> [written at, size]
  function lsIndex() {
    if (lsIdx) return lsIdx;
    lsIdx = new Map();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(LS)) continue;
        const s = localStorage.getItem(k) || '';
        lsIdx.set(k, [+(/^\{"t":(\d+)/.exec(s)?.[1] || 0), k.length + s.length]);
      }
    } catch { /* storage unavailable */ }
    return lsIdx;
  }
  function lsDrop(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } lsIndex().delete(k); }
  /** Evicts the oldest cache entries until `need` more chars fit under the cap. */
  function lsMakeRoom(need) {
    const idx = lsIndex();
    let total = 0; for (const [, v] of idx) total += v[1];
    if (total + need <= LS_CAP) return;
    for (const [k, [, size]] of [...idx].sort((a, b) => a[1][0] - b[1][0])) { lsDrop(k); total -= size; if (total + need <= LS_CAP) break; }
  }
  function lsGet(k) {
    try {
      const v = JSON.parse(localStorage.getItem(LS + hash(k)));
      if (v && v.k === k && Date.now() - v.t < (v.e || DAY)) return v.d;   // the full key guards against hash collisions
    } catch { /* none */ }
    return null;
  }
  function lsSet(k, d, ttl) {
    let s;
    try { s = JSON.stringify({ t: Date.now(), k, d, ...(ttl ? { e: ttl } : {}) }); } catch { return; }
    const id = LS + hash(k), size = id.length + s.length, idx = lsIndex();
    if (size > LS_CAP / 4) return;   // one huge answer must not push out everything else
    idx.delete(id);
    lsMakeRoom(size);
    for (;;) {
      try { localStorage.setItem(id, s); idx.set(id, [Date.now(), size]); return; }
      catch {   // quota: drop the oldest cache entry and try again, until nothing of ours is left
        let old = null;
        for (const [key, v] of idx) if (!old || v[0] < old[1]) old = [key, v[0]];
        if (!old) return;
        lsDrop(old[0]);
      }
    }
  }

  const rad = d => d * Math.PI / 180;
  const hav = (a, b) => {
    const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(x));
  };
  const uniqLabel = (r, i, arr) => arr.findIndex(z => z.label === r.label) === i;
  const labelOf = (...parts) => parts.filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(', ');

  /* Nominatim allows ~1 request/second. */
  let nomLast = 0;
  async function nomGate() {
    const wait = nomLast + 1100 - Date.now();
    nomLast = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  }

  /* ---------- Geocoding ---------- */
  const nomRow = x => {
    const a = x.address || {};
    const city = a.city || a.town || a.village || a.municipality || a.county || x.name;
    const name = x.name || city;
    // importance (0-1, from Wikipedia links and size): "Greater London" 0.89 against London, Ontario 0.61
    return { name, city, state: a.state || '', country: a.country || '', cc: (a.country_code || '').toUpperCase(), lat: +x.lat, lon: +x.lon, label: labelOf(name, a.state, a.country),
      ...(Number.isFinite(+x.importance) ? { importance: +x.importance } : {}) };
  };
  async function nominatim(q, settlement) {
    await nomGate();
    const j = await fetchJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=en${settlement ? '&featuretype=settlement' : ''}&q=${encodeURIComponent(q)}`, { retries: 1 });
    return j.map(nomRow);
  }

  /** Several towns of exactly the typed name (Rampur in five states): the pack already puts the one its travel guide is
      about first; without a guide, the one whose Wikipedia article is read most, then the bigger town. Waits at most `ms`. */
  async function sameNameOrder(rows, ms = 2500) {
    const exact = rows.filter(r => r.exact);
    if (exact.length < 2 || exact[0].guide) return rows;
    let views = null;
    const titles = exact.map(r => r.wikiTitle).filter(Boolean);
    if (titles.length) {
      try { views = await Promise.race([pageviews(titles), sleep(ms).then(() => null)]); } catch { views = null; }
    }
    const v = r => (views && r.wikiTitle && views[r.wikiTitle] != null ? views[r.wikiTitle] : -1);
    const sorted = exact.map((r, i) => [r, i]).sort((a, b) => (v(b[0]) - v(a[0])) || ((b[0].pop || 0) - (a[0].pop || 0)) || a[1] - b[1]).map(x => x[0]);
    return [...sorted, ...rows.filter(r => !r.exact)];
  }

  /** `settlement: true` asks for a city, town or village, so "Ratnagiri" is the town and not the district around it. */
  async function geocode(q, { settlement = false, fast = false } = {}) {
    const key = (settlement ? 'gs:' : fast ? 'gf:' : 'g:') + q.toLowerCase();
    if (cache.has(key)) return cache.get(key);
    let local = [];
    if (typeof PACK !== 'undefined') {   // the local India gazetteer answers instantly and never confuses a town with its district
      try { local = await PACK.searchTowns(q, 6); } catch { /* use the online service */ }
    }
    // an exact name (or, while typing, plenty of real matches) answers from the pack. A sound-alike guess
    // ("Coorg" -> Churu) does not: the online service is asked, and the guess is used only if it has nothing.
    if (local.length && local[0].exact && !fast) local = await sameNameOrder(local);
    if (local.length && (local[0].exact || (fast && local.length >= 3 && !local[0].fuzzy))) { cache.set(key, local); return local; }
    let online;
    try { online = await nominatim(q, settlement); }
    catch (e) { if (local.length) return local; throw e; }   // not cached: try online again next time
    const qq = q.split(',')[0].trim().toLowerCase();
    const strong = o => o.name.toLowerCase().startsWith(qq);
    const sure = local.filter(r => !r.fuzzy), guess = local.filter(r => r.fuzzy);
    const merged = [
      ...online.filter(o => strong(o) && o.cc === 'IN'), ...sure, ...online.filter(o => strong(o) && o.cc !== 'IN'),
      ...online.filter(o => !strong(o) && o.cc === 'IN'), ...guess, ...online.filter(o => !strong(o) && o.cc !== 'IN'),
    ].filter(uniqLabel).slice(0, 6);
    cache.set(key, merged);
    return merged;
  }

  /* ---------- Typeahead (Photon; Nominatim's policy forbids autocomplete) ---------- */
  const PHOTON_PLACE = new Set(['city', 'town', 'village', 'hamlet', 'suburb', 'locality', 'island', 'archipelago', 'state', 'region', 'province', 'county', 'district', 'municipality', 'country', 'borough', 'quarter']);
  const PHOTON_ADMIN = new Set(['city', 'county', 'district', 'state', 'country']);
  /** Rows shaped like geocode(): local towns first, then Photon places, India first. Never calls Nominatim. */
  async function suggest(q) {
    const s = String(q || '').trim();
    if (s.length < 2) return [];
    const key = 'sg:' + s.toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const qq = s.split(',')[0].trim().toLowerCase();
    let local = [];
    if (typeof PACK !== 'undefined') {
      // exact and prefix hits (an alias prefix, "bomb" -> Mumbai, has the text nowhere in the name); no mid-word or sound-alike guesses
      try { local = (await PACK.searchTowns(s, 6)).filter(r => !r.fuzzy && (r.exact || r.name.toLowerCase().startsWith(qq) || !r.name.toLowerCase().includes(qq))); } catch { /* online only */ }
    }
    let online = null;
    try {
      const j = await fetchJSON(`https://photon.komoot.io/api/?q=${encodeURIComponent(s)}&limit=10&lang=en&lat=22&lon=79`, { timeout: 6000, retries: 0 });
      online = (j.features || []).filter(f => {
        const p = f.properties || {};
        return p.name && f.geometry?.coordinates && (p.osm_key === 'place' ? PHOTON_PLACE.has(p.osm_value) : p.osm_key === 'boundary' && p.osm_value === 'administrative' && PHOTON_ADMIN.has(p.type));
      }).map(f => {
        const p = f.properties, [lon, lat] = f.geometry.coordinates;
        return { name: p.name, city: p.city || p.name, state: p.state || '', country: p.country || '', cc: (p.countrycode || '').toUpperCase(), lat, lon, label: labelOf(p.name, p.state, p.country) };
      });
    } catch { /* the pack alone */ }
    // whole-name hits first ("goa" is the state, not Goalpara), then local prefixes, then the rest, India first
    const on = online || [], same = o => o.name.toLowerCase() === qq;
    const out = [...local.filter(r => r.exact), ...on.filter(o => same(o) && o.cc === 'IN'), ...local.filter(r => !r.exact).slice(0, 4),
      ...on.filter(o => !same(o) && o.cc === 'IN'), ...on.filter(o => same(o) && o.cc !== 'IN'), ...on.filter(o => !same(o) && o.cc !== 'IN'), ...local.slice(4)]
      .filter(uniqLabel).slice(0, 8);
    if (online) cache.set(key, out);
    return out;
  }

  /* ---------- Overpass (serialised: public servers allow ~2 slots) ---------- */
  /* Probed Dec 2026: overpass-api.de is the reference but often "at capacity"; mail.ru answered fastest;
     private.coffee and kumi are well-known but did not answer from India at the time. */
  const OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  const opDown = new Map();   // circuit breaker per mirror: skip a failing one for a few minutes
  let chain = Promise.resolve();

  async function runOverpass(ql) {
    if (cache.has(ql)) return cache.get(ql);
    const hit = lsGet(ql);
    if (hit) { cache.set(ql, hit); return hit; }
    const qt = +(/\[timeout:(\d+)\]/.exec(ql)?.[1] || 25);
    const deadline = Date.now() + (qt + 25) * 1000;   // the whole hunt across mirrors
    let lastErr, tried = 0;
    for (const ep of OVERPASS) {
      if (Date.now() < (opDown.get(ep) || 0)) continue;
      const left = deadline - Date.now();
      if (tried && left < 5000) break;
      tried++;
      try {
        // GET: the main server answers POST from browsers with 406 on some networks
        const j = await fetchJSON(`${ep}?data=${encodeURIComponent(ql)}`, { timeout: Math.min((qt + 5) * 1000, Math.max(5000, left)), retries: 0 });
        if (j.remark && /timed out|out of memory|runtime error/i.test(j.remark) && !(j.elements || []).length) { lastErr = new Error('query too heavy'); continue; }
        cache.set(ql, j.elements || []);
        lsSet(ql, j.elements || []);
        return j.elements || [];
      } catch (e) {
        lastErr = e;
        if (e.status >= 400 && e.status < 429) throw new Error('Overpass rejected the query (' + e.message + ').');   // fails on every mirror
        if (!e.timeout) opDown.set(ep, Date.now() + 3 * 60 * 1000);   // our own time limit on a heavy query is not the mirror's fault
      }
    }
    if (!tried) throw new Error('Overpass recently unreachable');
    throw new Error('Overpass servers are busy (' + (lastErr?.message || 'timeout') + ').');
  }

  /** Backup source: Nominatim category search inside a bounding box, shaped like Overpass elements. */
  const NOM_CATS = new Set(['tourism', 'historic', 'amenity', 'shop', 'leisure', 'railway', 'aeroway']);
  async function nominatimPlaces(terms, lat, lon, r) {
    const dLat = r / 111000, dLon = r / (111000 * Math.cos(lat * Math.PI / 180));
    const vb = `${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}`;
    const seen = new Set(), out = [];
    for (const term of terms) {
      const key = `n:${term}:${lat.toFixed(3)},${lon.toFixed(3)},${r}`;
      let rows = cache.get(key) || lsGet(key);
      if (!rows) {
        await nomGate();
        rows = await fetchJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&bounded=1&limit=40&accept-language=en&viewbox=${vb}&q=${encodeURIComponent(term)}`, { retries: 1 });
        lsSet(key, rows);
      }
      cache.set(key, rows);
      for (const x of rows) {
        const id = x.osm_type + x.osm_id;
        if (seen.has(id) || !NOM_CATS.has(x.category) || !x.name) continue;
        seen.add(id);
        out.push({ type: x.osm_type, id: x.osm_id, lat: +x.lat, lon: +x.lon, tags: { ...(x.extratags || {}), name: x.name, [x.category]: x.type } });
      }
    }
    return out;
  }

  function overpass(ql) {
    const p = chain.then(() => runOverpass(ql));
    chain = p.catch(() => {});
    return p;
  }

  function groupsQL(groups, lat, lon, r) {
    const a = `(around:${r},${lat},${lon})`;
    let q = '[out:json][timeout:30];';
    groups.forEach((g, i) => {
      q += `(${g.f.map(f => `nwr${f}${a};`).join('')})->.g${i};.g${i} out center tags qt ${g.limit};`;
    });
    return q;
  }

  const places = (groups, lat, lon, r) => overpass(groupsQL(groups, lat, lon, r));

  const airports = async (lat, lon, r) => {
    if (typeof PACK !== 'undefined') { try { return (await PACK.places('transit', lat, lon, r / 1000, p => p.t && p.t.aeroway && p.t.iata)).filter(e => e.tags.aeroway && e.tags.iata); } catch { /* not in the pack */ } }
    return airportsOnline(lat, lon, r);
  };
  const airportsOnline = (lat, lon, r) => overpass(
    `[out:json][timeout:30];nwr["aeroway"="aerodrome"]["iata"]["name"](around:${r},${lat},${lon});out center tags qt 20;`);

  const stations = async (lat, lon, r) => {
    if (typeof PACK !== 'undefined') {
      try { return (await PACK.places('transit', lat, lon, r / 1000)).filter(e => (e.tags.railway === 'station' && !/^(subway|light_rail)$/.test(e.tags.station || '')) || e.tags.amenity === 'bus_station'); } catch { /* not in the pack */ }
    }
    return stationsOnline(lat, lon, r);
  };
  const stationsOnline = (lat, lon, r) => overpass(
    `[out:json][timeout:30];(nwr["railway"="station"]["station"!~"^(subway|light_rail)$"]["name"](around:${r},${lat},${lon});nwr["amenity"="bus_station"]["name"](around:${r},${lat},${lon}););out center tags qt 60;`);

  /** Named bus stops near a point. The local data pack only holds the big stations, so this asks Overpass (best effort). */
  const busStops = (lat, lon, r) => overpass(
    `[out:json][timeout:20];node["highway"="bus_stop"]["name"](around:${r},${lat},${lon});out tags qt 60;`);

  /* ---------- Live search ---------- */
  /** Everything Overpass finds within `radius` metres of a route (a list of [lat, lon] points). */
  const alongOverpass = (filter, pts, radius) => overpass(
    `[out:json][timeout:40];nwr${filter}(around:${radius},${pts.map(p => p[0].toFixed(4) + ',' + p[1].toFixed(4)).join(',')});out center tags qt 400;`);

  /** Nominatim search for `term` inside a square of half-width `km` around a point (backup for along-route search). */
  async function nominatimBox(term, lat, lon, km) {
    const key = `nb:${term}:${lat.toFixed(2)},${lon.toFixed(2)},${km}`;
    let rows = cache.get(key) || lsGet(key);
    if (!rows) {
      const dLat = km / 111, dLon = km / (111 * Math.cos(lat * Math.PI / 180));
      await nomGate();
      rows = await fetchJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&bounded=1&limit=30&accept-language=en&viewbox=${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}&q=${encodeURIComponent(term)}`, { retries: 1 });
      lsSet(key, rows);
    }
    cache.set(key, rows);
    return rows.filter(x => x.name && NOM_CATS.has(x.category))
      .map(x => ({ type: x.osm_type, id: x.osm_id, lat: +x.lat, lon: +x.lon, tags: { ...(x.extratags || {}), name: x.name, [x.category]: x.type } }));
  }

  /** Nominatim free-text search biased to a box around (lat, lon); widens if few local hits. */
  async function searchPlaces(term, lat, lon, km = 40) {
    const key = `s:${term.toLowerCase()}:${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (cache.has(key)) return cache.get(key);
    const dLat = km / 111, dLon = km / (111 * Math.cos(lat * Math.PI / 180));
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&addressdetails=1&limit=30&accept-language=en&viewbox=${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}&q=${encodeURIComponent(term)}`;
    await nomGate();
    let rows = await fetchJSON(url + '&bounded=1', { retries: 1 });
    let wide = false;
    if (rows.length < 3) {
      await nomGate();
      const more = await fetchJSON(url + '&bounded=0', { retries: 1 });
      const seen = new Set(rows.map(r => r.osm_type + r.osm_id));
      rows = rows.concat(more.filter(r => !seen.has(r.osm_type + r.osm_id)));
      wide = true;
    }
    const out = { rows, wide };
    cache.set(key, out);
    return out;
  }

  /** Full-text search on a Wikimedia site ('wikivoyage' | 'wikipedia'). */
  async function wikiSearch(site, term, limit = 5) {
    const key = `ws:${site}:${term.toLowerCase()}`;
    if (cache.has(key)) return cache.get(key);
    const j = await wm(`https://en.${site}.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(term)}&srlimit=${limit}&format=json&origin=*`);
    const out = (j.query?.search || []).map(r => ({
      title: r.title, snippet: r.snippet,
      url: `https://en.${site}.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
    }));
    cache.set(key, out);
    return out;
  }

  /* ---------- OSRM ---------- */
  /* The public demo server first, the FOSSGIS server (routing.openstreetmap.de) as a fallback; walking is FOSSGIS only. */
  const OSRM_CAR = ['https://router.project-osrm.org', 'https://routing.openstreetmap.de/routed-car'];
  const OSRM_FOOT = ['https://routing.openstreetmap.de/routed-foot'];
  const osrmLimit = limiter(2);
  const ll = p => `${(+p.lon).toFixed(5)},${(+p.lat).toFixed(5)}`;
  const llKey = p => `${(+p.lon).toFixed(4)},${(+p.lat).toFixed(4)}`;
  /* OSRM times assume free-flowing roads (Kalyan to Pandharpur comes out at about 80 km/h on average). Real drives
     are slower: traffic, towns, ghats, trucks. The app sets a factor for the region (about 1.5 for India). */
  let roadFactor = 1;
  const setRoadFactor = f => { roadFactor = f > 0 ? f : 1; };

  /* "No road connects these points" (islands: Port Blair from Chennai, Lakshadweep) is an answer, not an outage:
     an error whose message is OSRM's code, never retried and never sent to the mirror. Tell them apart with isNoRoute. */
  const NO_ROUTE = new Set(['NoRoute', 'NoSegment']);
  const noRoute = code => { const e = new Error(code); e.noRoute = true; return e; };
  const isNoRoute = err => !!err && (err.noRoute === true || NO_ROUTE.has(err.message));
  /** The raw OSRM answer for a path, from the first server that has one; cached (the road factor is applied by the caller). */
  async function osrmGet(bases, path, key) {
    const hit = cache.get(key);
    if (hit && hit.noRoute) throw noRoute(hit.noRoute);
    if (hit) return hit;
    let lastErr;
    for (const base of bases) {
      let j;
      try { j = await osrmLimit(() => fetchJSON(base + path, { timeout: 15000, retries: 1 })); }
      catch (e) {
        const code = e.body?.code;
        if (NO_ROUTE.has(code)) { cache.set(key, { noRoute: code }); throw noRoute(code); }
        lastErr = e; continue;
      }
      if (j.code === 'Ok') { cache.set(key, j); return j; }
      if (NO_ROUTE.has(j.code)) { cache.set(key, { noRoute: j.code }); throw noRoute(j.code); }
      lastErr = new Error(j.code || 'Routing failed');
    }
    throw lastErr || new Error('Routing failed');
  }
  /* OSRM snaps every point to the nearest road, however far: Port Blair "routes" to a road in Myanmar, 500 km off.
     An end that had to move more than this far has no road. */
  const SNAP_MAX_M = 30000;

  /** Road distance/duration from src to each dest (max 99 dests). */
  async function osrmTable(src, dests) {
    const pts = [src, ...dests];
    const idx = dests.map((_, i) => i + 1).join(';');
    const j = await osrmGet(OSRM_CAR, `/table/v1/driving/${pts.map(ll).join(';')}?sources=0&destinations=${idx}&annotations=duration,distance`, 'ot:' + pts.map(llKey).join(';'));
    return j.durations[0].map((d, i) => ({
      dur: d == null ? null : d / 60 * roadFactor,
      dist: j.distances[0][i] == null ? null : j.distances[0][i] / 1000,
    }));
  }

  /** profile 'driving' (default; times scaled by the region's road factor) or 'foot' (walking, unscaled). */
  async function osrmRoute(pts, geometry = true, profile = 'driving') {
    const foot = profile === 'foot', f = foot ? 1 : roadFactor;
    const j = await osrmGet(foot ? OSRM_FOOT : OSRM_CAR, `/route/v1/driving/${pts.map(ll).join(';')}?overview=${geometry ? 'full' : 'false'}&geometries=geojson`,
      `or:${foot ? 'f' : 'd'}:${geometry ? 1 : 0}:${pts.map(llKey).join(';')}`);
    if (!j.routes?.length) throw noRoute('NoRoute');
    if ((j.waypoints || []).some(w => w.distance > SNAP_MAX_M)) throw noRoute('NoSegment');
    const r = j.routes[0];
    return {
      dist: r.distance / 1000, dur: r.duration / 60 * f,
      coords: geometry ? r.geometry.coordinates.map(([x, y]) => [y, x]) : [],
      legs: r.legs.map(l => ({ dist: l.distance / 1000, dur: l.duration / 60 * f })),
    };
  }

  /** Straight-line guess at a drive, for when routing fails: 1.35 x the air distance at 28 km/h (the app's own rule). */
  const estCell = (a, b) => { const dist = hav(a, b) * 1.35; return [dist / 28 * 60, dist]; };

  /** Full N x N road matrix for up to 25 { lat, lon } points: dur in minutes (road factor applied), dist in km.
      Missing cells are estimated; if routing fails entirely every cell is, and the result has `estimated: true`. */
  async function osrmMatrix(points) {
    const n = points.length;
    let j = null;
    if (n > 1 && n <= 25) {
      try { j = await osrmGet(OSRM_CAR, `/table/v1/driving/${points.map(ll).join(';')}?annotations=duration,distance`, 'om:' + points.map(llKey).join(';')); } catch { /* estimate */ }
    }
    const dur = [], dist = [], none = [];
    for (let i = 0; i < n; i++) {
      dur.push([]); dist.push([]); none.push([]);
      for (let k = 0; k < n; k++) {
        none[i].push(false);
        if (i === k) { dur[i].push(0); dist[i].push(0); continue; }
        const d = j?.durations?.[i]?.[k], m = j?.distances?.[i]?.[k];
        if (d == null || m == null) { const [ed, em] = estCell(points[i], points[k]); dur[i].push(ed); dist[i].push(em); if (j) none[i][k] = true; }
        else { dur[i].push(d / 60 * roadFactor); dist[i].push(m / 1000); }
      }
    }
    if (!j || n < 2) return n < 2 ? { dur, dist } : { dur, dist, estimated: true };
    // `snap`: metres each point had to move to reach a road (a summit or a lake on a trek is far from one);
    // `none[i][k]`: the router found no road between the two (the cell holds a straight-line estimate)
    const snap = (j.sources || []).map(s => (s && Number.isFinite(s.distance) ? s.distance : null));
    return { dur, dist, none, ...(snap.length === n ? { snap } : {}) };
  }

  /** A rough road leg when the router is down: 1.3 x the air distance at 45 km/h, as a straight line. */
  function roadEstimate(a, b) {
    const dist = hav(a, b) * 1.3, dur = dist / 45 * 60;
    return { dist, dur, coords: [[+a.lat, +a.lon], [+b.lat, +b.lon]], legs: [{ dist, dur }], estimated: true };
  }

  /* ---------- the real centre of a town ---------- */
  /** Nominatim often returns the middle of an administrative area, which can sit several km from the town
      itself (Pandharpur: about 5 km). The Wikipedia article for a settlement carries its proper centre. */
  const SETTLEMENT = /\b(town|city|village|municipal|municipality|locality|suburb|metropolis|hill station|census|settlement|urban|pilgrimage|capital|taluka|tehsil)\b/i;
  async function townCentre(place) {
    const key = `tc:${place.name}:${place.state}:${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    for (const title of [...new Set([place.name, place.state ? `${place.name}, ${place.state}` : null].filter(Boolean))]) {
      try {
        const j = await wm(`https://en.wikipedia.org/w/api.php?action=query&prop=coordinates|description&redirects=1&format=json&origin=*&titles=${encodeURIComponent(title)}`, { timeout: 8000, retries: 1 });
        const pg = Object.values(j.query?.pages || {})[0], c = pg?.coordinates?.[0];
        if (!c || !SETTLEMENT.test(pg.description || '')) continue;
        const dLat = (c.lat - place.lat) * 111, dLon = (c.lon - place.lon) * 111 * Math.cos(place.lat * Math.PI / 180);
        if (Math.hypot(dLat, dLon) <= 40) { out = { lat: c.lat, lon: c.lon, wikiTitle: pg.title }; break; }
      } catch { /* keep the original point */ }
    }
    cache.set(key, out);
    return out;
  }

  /* ---------- photos of places (Wikipedia article images, then Wikimedia Commons photos taken nearby) ---------- */
  const IMG_SKIP = /\b(map|logo|flag|plan|diagram|coat|emblem|seal|icon|poster|stamp|signature|locator|chart|screenshot|banner|signboard|timetable)\b/i;
  const IMG_GENERIC = new Set(['temple', 'mandir', 'fort', 'beach', 'palace', 'museum', 'garden', 'park', 'lake', 'dam', 'shri', 'shree', 'sri', 'the', 'and', 'mahal', 'ghat', 'math', 'devi', 'mata']);
  const nameTokens = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2);
  const WP = 'https://en.wikipedia.org/w/api.php?format=json&origin=*&';
  const thumbOf = pg => pg?.thumbnail?.source && !IMG_SKIP.test(decodeURIComponent(pg.thumbnail.source.split('/').pop() || '')) ? pg.thumbnail.source : null;

  /** { url, page, credit } for a place, or null. `hint` is the town name, which sharpens the search. */
  async function placeImage(p, hint = '') {
    const key = `pi:${p.key}:${p.name}`;
    if (cache.has(key)) return cache.get(key);
    const px = 420, o = { timeout: 9000, retries: 1 };
    let out = null;
    try {
      const m = /^see:wp(\d+)$/.exec(p.key || '');
      if (m) {   // the place is itself a Wikipedia article
        const j = await wm(`${WP}action=query&prop=pageimages&piprop=thumbnail&pithumbsize=${px}&pageids=${m[1]}`, o);
        const pg = Object.values(j.query?.pages || {})[0], u = thumbOf(pg);
        if (u) out = { url: u, page: `https://en.wikipedia.org/wiki/${encodeURIComponent(pg.title.replace(/ /g, '_'))}`, credit: 'Wikipedia' };
      }
      if (!out) {   // an article about this place, found by name
        const j = await wm(`${WP}action=query&generator=search&gsrsearch=${encodeURIComponent(`${p.name} ${hint}`.trim())}&gsrlimit=5&prop=pageimages|coordinates&piprop=thumbnail&pithumbsize=${px}&pilimit=5&colimit=5`, o);
        const want = nameTokens(p.name).filter(w => !IMG_GENERIC.has(w));
        const pages = Object.values(j.query?.pages || {}).sort((a, b) => (a.index || 9) - (b.index || 9));
        for (const pg of pages) {
          const u = thumbOf(pg); if (!u) continue;
          const have = nameTokens(pg.title), c = pg.coordinates?.[0];
          const near = c && Math.hypot((c.lat - p.lat) * 111, (c.lon - p.lon) * 111 * Math.cos(p.lat * Math.PI / 180)) <= 12;
          const same = want.length ? want.some(w => have.some(h => h === w || (w.length > 4 && (h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5)))))) : false;
          if (same && (near || !c)) { out = { url: u, page: `https://en.wikipedia.org/wiki/${encodeURIComponent(pg.title.replace(/ /g, '_'))}`, credit: 'Wikipedia' }; break; }
        }
      }
      if (!out) {   // a photo taken within a few hundred metres, from Wikimedia Commons
        const g = await wm(`https://commons.wikimedia.org/w/api.php?format=json&origin=*&action=query&list=geosearch&gscoord=${p.lat}|${p.lon}&gsradius=120&gsnamespace=6&gslimit=12`, o);
        const titles = (g.query?.geosearch || []).map(x => x.title).filter(t => /\.jpe?g$/i.test(t) && !IMG_SKIP.test(t)).slice(0, 4);
        if (titles.length) {
          const j = await wm(`https://commons.wikimedia.org/w/api.php?format=json&origin=*&action=query&prop=imageinfo&iiprop=url&iiurlwidth=${px}&titles=${encodeURIComponent(titles.join('|'))}`, o);
          const pg = Object.values(j.query?.pages || {}).find(x => x.imageinfo?.[0]?.thumburl);
          if (pg) out = { url: pg.imageinfo[0].thumburl, page: pg.imageinfo[0].descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(pg.title.replace(/ /g, '_'))}`, credit: 'Wikimedia Commons' };
        }
      }
    } catch { /* no photo this time */ }
    cache.set(key, out);
    return out;
  }

  /* ---------- notable places around a point (Wikipedia / Wikivoyage geosearch) ---------- */
  async function wikiNearby(lat, lon, r = 10000, site = 'wikipedia') {
    const key = `wn:${site}:${lat.toFixed(3)},${lon.toFixed(3)},${r}`;
    if (cache.has(key)) return cache.get(key);
    const j = await wm(`https://en.${site}.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=${Math.min(10000, r)}&ggslimit=40&prop=coordinates|description&colimit=40&format=json&origin=*`, { timeout: 12000 });
    const out = Object.values(j.query?.pages || {}).map(p => ({
      id: p.pageid, title: p.title, desc: p.description || '', lat: p.coordinates?.[0]?.lat, lon: p.coordinates?.[0]?.lon,
      url: `https://en.${site}.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
    })).filter(p => p.lat != null);
    cache.set(key, out);
    return out;
  }

  /** Places that a town's Wikipedia article links to (its tourism section: forts, temples, beaches, nearby villages),
      with coordinates and short descriptions. Covers sights further out than a radius search finds. */
  async function wikiLinked(title) {
    const key = `wl:${title}`;
    if (cache.has(key)) return cache.get(key);
    const j = await wm(`${WP}action=query&generator=links&titles=${encodeURIComponent(title)}&gplnamespace=0&gpllimit=500&prop=coordinates|description&colimit=500`, { timeout: 15000 });
    const out = Object.values(j.query?.pages || {}).map(p => ({
      id: p.pageid, title: p.title, desc: p.description || '', lat: p.coordinates?.[0]?.lat, lon: p.coordinates?.[0]?.lon,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
    })).filter(p => p.lat != null);
    cache.set(key, out);
    return out;
  }

  /** The first sentences of articles, keyed by page id. */
  async function wikiExtracts(ids, site = 'wikipedia') {
    const out = {}, chunks = [];
    for (let i = 0; i < ids.length; i += 20) chunks.push(ids.slice(i, i + 20));
    await Promise.all(chunks.map(async chunk => {
      try {
        const j = await wm(`https://en.${site}.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exsentences=2&exlimit=20&pageids=${chunk.join('|')}&format=json&origin=*`, { timeout: 12000 });
        Object.values(j.query?.pages || {}).forEach(p => { if (p.extract) out[p.pageid] = p.extract.replace(/\s+/g, ' ').trim(); });
      } catch { /* no blurbs for this chunk */ }
    }));
    return out;
  }

  /** Average monthly views of en.wikipedia articles: { title: views }, keyed by the titles asked for.
      A popularity signal for ranking sights. One api.php call per 50 titles (prop=pageviews, last 60 days), which
      follows redirects, so "Amer Fort" counts the views of "Amber Fort"; the per-article REST API (last 12 months)
      is the fallback. A title with no article counts 0; titles that fail are simply left out. Cached 30 days.
      Batches of 10 titles (what one call answers before it asks to continue). */
  const pvLimit = limiter(3);   // the per-article REST fallback: one call per title, so gently
  /* `project`: 'en.wikipedia' (default) or 'en.wikivoyage' (checked: both answer prop=pageviews and the REST API).
     Wikivoyage views say where travellers plan to go, not how big a town is. */
  const pvKey = (project, title) => (project === 'en.wikipedia' ? 'pv:' : `pv:${project}:`) + title;
  async function pageviewsREST(titles, out, project = 'en.wikipedia') {
    const now = new Date();
    const ym = d => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}01`;
    const from = ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1))), to = ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
    await Promise.all(titles.map(async title => {
      try {
        const j = await pvLimit(() => fetchJSON(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${project}/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/monthly/${from}/${to}`, { timeout: 6000, retries: 0 }));
        const items = j.items || [];
        if (!items.length) return;
        out[title] = Math.round(items.reduce((s, x) => s + (x.views || 0), 0) / items.length);
        lsSet(pvKey(project, title), out[title], 30 * DAY);
      } catch { /* left out */ }
    }));
  }
  /** One batch of titles through api.php: { asked title: monthly views } (redirects and normalisation mapped back). */
  async function pageviewsBatch(titles, project = 'en.wikipedia', onPart = null) {
    const out = {}, sums = new Map(), seen = new Map();
    let cont = {}, guard = 0;
    do {
      const extra = Object.entries(cont).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
      // a plain GET (no Api-User-Agent header): no CORS preflight, and its own lane so photos and extracts never queue it
      let j;
      try { j = await pvApiLimit(() => fetchJSON(`https://${project}.org/w/api.php?format=json&origin=*&action=query&prop=pageviews&pvipdays=60&redirects=1&formatversion=2&titles=${encodeURIComponent(titles.join('|'))}${extra}`, { timeout: 10000, retries: 1 })); }
      catch (e) { if (sums.size) break; throw e; }   // a later step failed: keep what the earlier ones answered
      const q = j.query || {}, alias = new Map();
      (q.normalized || []).forEach(x => alias.set(x.from, x.to));
      (q.redirects || []).forEach(x => alias.set(x.from, x.to));
      titles.forEach(t => { let c = t, n = 0; while (alias.has(c) && n++ < 3) c = alias.get(c); if (!seen.has(t) || c !== t) seen.set(t, c); });
      (q.pages || []).forEach(p => {
        if (p.missing || p.invalid) { sums.set(p.title, sums.get(p.title) ?? 0); return; }
        if (!p.pageviews) return;   // not in this batch's answer yet (continuation)
        const vals = Object.values(p.pageviews);
        sums.set(p.title, vals.reduce((s, x) => s + (x || 0), 0) / Math.max(1, vals.length) * 30);
      });
      cont = j.continue && j.continue.pvipcontinue ? j.continue : null;
      if (cont && onPart) {   // what this call answered is usable now; the rest follows
        const part = {};
        titles.forEach(t => { const v = sums.get(seen.get(t) || t); if (v != null) part[t] = Math.round(v); });
        try { onPart(part); } catch { /* the caller's problem */ }
      }
    } while (cont && ++guard < 12);
    titles.forEach(t => { const v = sums.get(seen.get(t) || t); if (v != null) out[t] = Math.round(v); });
    return out;
  }
  /* Measured from Node (Dec 2026): a call takes up to 50 titles (warm: all 50 in one 1 s call), but views the server has
     not computed lately come back ~5-10 per call with `pvipcontinue` for the rest (50 cold titles: 5 calls, 2.6 s).
     Bursts of parallel calls draw HTTP 429 from Wikimedia, so: batches of 50, two at a time, the earliest titles first
     (callers list the titles that matter most first), and each continuation step reports what it already has. */
  const pvApiLimit = limiter(2), PV_CHUNK = 50;
  /** `onProgress(out)` (optional) is called with everything known so far after each batch. */
  async function pageviews(titles, project = 'en.wikipedia', onProgress = null) {
    const out = {}, todo = [];
    for (const title of new Set((titles || []).filter(Boolean))) {
      const hit = lsGet(pvKey(project, title));
      if (hit != null) out[title] = hit; else todo.push(title);
    }
    const chunks = [];
    for (let i = 0; i < todo.length; i += PV_CHUNK) chunks.push(todo.slice(i, i + PV_CHUNK));
    if (onProgress) try { onProgress(out); } catch { /* the caller's problem */ }
    await Promise.all(chunks.map(async chunk => {
      let got = null;
      const part = onProgress ? p => { Object.assign(out, p); try { onProgress(out); } catch { /* the caller's problem */ } } : null;
      let limited = false;
      try { got = await pageviewsBatch(chunk, project, part); } catch (e) { limited = e?.status === 429; }
      // the per-article fallback is one call per title: only for the batch's first (most important) titles, and never
      // after "too many requests" (HTTP 429): Wikimedia limits both APIs per address, so more calls only dig deeper
      if (!got && !limited) await pageviewsREST(chunk.slice(0, 15), out, project);
      else if (got) Object.entries(got).forEach(([t, v]) => { out[t] = v; lsSet(pvKey(project, t), v, 30 * DAY); });
      if (onProgress) try { onProgress(out); } catch { /* the caller's problem */ }
    }));
    return out;
  }

  /* ---------- Wikivoyage ---------- */
  async function guide(title) {
    const key = 'w:' + title;
    if (cache.has(key)) return cache.get(key);
    if (typeof PACK !== 'undefined') {
      try { const g = await PACK.guide(title); if (g) { const out = { intro: g.intro, sections: g.sections, url: g.url, listings: g.listings, local: true }; cache.set(key, out); return out; } } catch { /* use the online guide */ }
    }
    const j = await wm(`https://en.wikivoyage.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=${encodeURIComponent(title)}`);
    const page = Object.values(j.query?.pages || {})[0];
    let out = null;
    if (page && page.missing === undefined && page.extract) {
      const text = page.extract;
      const re = /^==\s*([^=].*?)\s*==\s*$/gm;
      const marks = [];
      let m;
      while ((m = re.exec(text))) marks.push({ title: m[1], start: m.index, end: re.lastIndex });
      out = { intro: text.slice(0, marks[0]?.start ?? 600).trim(), sections: {} };
      marks.forEach((mk, i) => {
        out.sections[mk.title.toLowerCase()] = text.slice(mk.end, marks[i + 1]?.start ?? text.length).trim();
      });
      out.url = 'https://en.wikivoyage.org/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_'));
    }
    cache.set(key, out);
    return out;
  }

  /* ---------- Weather ---------- */
  const HOUR = 36e5;
  /** 16-day forecast rows: { date, code, max, min, rain (% chance), sunrise, sunset (local ISO) }. Cached 1 h. */
  async function weather(lat, lon) {
    const key = `wx:${(+lat).toFixed(3)},${(+lon).toFixed(3)}`;
    const hit = memGet(key, HOUR);
    if (hit) return hit;
    const j = await fetchJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=16`);
    const d = j.daily;
    return memSet(key, d.time.map((t, i) => ({
      date: t, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], rain: d.precipitation_probability_max[i],
      sunrise: d.sunrise?.[i] || null, sunset: d.sunset?.[i] || null,
    })));
  }

  /** Monthly climate normals from the last 3 full calendar years of daily history (Open-Meteo archive):
      [{ month: 1..12, tmax, tmin (deg C means), rainMm (mean monthly total), rainDays (mean days with >= 2.5 mm) }]. Cached 30 days. */
  async function climate(lat, lon) {
    const la = (+lat).toFixed(2), lo = (+lon).toFixed(2), key = `cl:${la},${lo}`;
    const hit = cache.get(key) || lsGet(key);
    if (hit) { cache.set(key, hit); return hit; }
    const y = new Date().getUTCFullYear(), years = 3;
    const j = await fetchJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${la}&longitude=${lo}&start_date=${y - years}-01-01&end_date=${y - 1}-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`, { timeout: 20000 });
    const d = j.daily, acc = Array.from({ length: 12 }, () => ({ mx: 0, nx: 0, mn: 0, nn: 0, rain: 0, wet: 0 }));
    d.time.forEach((t, i) => {
      const a = acc[+t.slice(5, 7) - 1], x = d.temperature_2m_max[i], n = d.temperature_2m_min[i], p = d.precipitation_sum[i];
      if (x != null) { a.mx += x; a.nx++; }
      if (n != null) { a.mn += n; a.nn++; }
      if (p != null) { a.rain += p; if (p >= 2.5) a.wet++; }
    });
    const r1 = v => Math.round(v * 10) / 10;
    const out = acc.map((a, m) => ({
      month: m + 1, tmax: a.nx ? r1(a.mx / a.nx) : null, tmin: a.nn ? r1(a.mn / a.nn) : null,
      rainMm: Math.round(a.rain / years), rainDays: r1(a.wet / years),
    }));
    cache.set(key, out);
    lsSet(key, out, 30 * DAY);
    return out;
  }

  /** Current US AQI and PM2.5 (Open-Meteo air quality): { aqi, pm25, time } or null. Cached 1 h. */
  async function airQuality(lat, lon) {
    const key = `aq:${(+lat).toFixed(2)},${(+lon).toFixed(2)}`;
    const hit = memGet(key, HOUR);
    if (hit !== undefined) return hit;
    const j = await fetchJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5&timezone=auto`, { timeout: 10000 });
    const c = j.current;
    return memSet(key, c && c.us_aqi != null ? { aqi: c.us_aqi, pm25: c.pm2_5, time: c.time } : null);
  }

  return { geocode, suggest, places, nominatimPlaces, searchPlaces, alongOverpass, nominatimBox, wikiSearch, airports, stations, busStops,
    osrmTable, osrmRoute, osrmMatrix, roadEstimate, isNoRoute, setRoadFactor, townCentre, placeImage, wikiNearby, wikiLinked, wikiExtracts, pageviews,
    guide, weather, climate, airQuality };
})();
