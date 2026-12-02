/* TPVM planner: pure day-planning maths. No DOM, no network, deterministic, so it can be tested in Node.
   - visitMinutes: how long people usually spend at a kind of place; kindOf: what the place is ({ id, label })
   - openState: reads the common OSM opening_hours forms (never guesses: unknown stays unknown)
   - orderStops / tourMinutes: visiting order on a road-time matrix (nearest neighbour, then 2-opt and Or-opt)
   - splitDays: time-budgeted day groups (k-medoids on the matrix, then balancing, with an optional stop cap per day)
   - schedule: clock times for one day, with a lunch gap and opening-hours warnings
   - popularityScore: a rank bonus from Wikipedia page views */
const PLANNER = (() => {
'use strict';

/* ---------- time at a stop ---------- */
/* Kinds of place, first match wins (specific before broad): [id, label, pattern, minutes, flag]. Flag `true`: a tag
   states the kind precisely (zoo, museum, national park), so it may lengthen a visit the name suggests; 'name': the
   name settles it ("Mini Zoo" is an hour, though tagged a zoo). */
const FORT_RE = /\b(fort|castle|fortress|killa|qila|citadel)\b|^\w+garh$|\b\w+garh (fort|palace)\b/;
const KINDS = [
  ['zoo', 'Zoo', /\bmini[_ ]zoo\b/, 60, 'name'],
  ['memorial', 'Memorial', /\b(jail|prison)\b/, 90],
  ['zoo', 'Zoo', /\b(zoo|theme[_ ]park|amusement|water[_ ]?park|safari park|aquarium)\b/, 180, true],
  ['wildlife', 'Wildlife', /\b(national[_ ]park|wildlife|sanctuary|tiger reserve|nature[_ ]reserve|bird sanctuary)\b/, 180, true],
  ['beach', 'Beach', /\b(beach)\b/, 90],   // before forts: "Fort Kochi Beach" is a beach
  ['fort', 'Fort', FORT_RE, 120],
  ['museum', 'Museum', /\b(museum|gallery|planetarium|science cent(?:er|re))\b/, 90, true],
  ['monument', 'Tomb', /\b(tomb|mausoleum|maqbara)\b/, 45, true],   // the Taj Mahal is a tomb, whatever its name says
  ['palace', 'Palace', /\b(palace|mahal|haveli)\b/, 75],
  ['cave', 'Cave', /\b(cave|caves|cave_entrance)\b/, 75],
  ['monument', 'Monument', /\b(archaeological[_ ]site|archaeological|ruins|excavation)\b/, 75],
  ['waterfall', 'Waterfall', /\b(waterfall|falls)\b/, 60],
  ['market', 'Market', /\b(market|marketplace|bazaar|bazar|mall|shopping|shop)\b/, 60],
  ['monastery', 'Monastery', /\b(monastery|gompa|gonpa)\b/, 45],
  ['monastery', 'Stupa', /\b(stupa|chorten)\b/, 30],
  ['viewpoint', 'Lighthouse', /\b(lighthouse|light house)\b/, 40],
  ['church', 'Church', /\b(church|cathedral|basilica|chapel|convent|synagogue)\b/, 40],
  ['mosque', 'Mosque', /\b(mosque|masjid|dargah)\b/, 40],
  ['temple', 'Temple', /\b(place_of_worship|temple|mandir|gurudwara|gurdwara|shrine|ashram|math)\b/, 40],
  ['island', 'Island', /\b(island|islet|dweep)\b/, 240],
  ['garden', 'Garden', /\b(garden|gardens|park|bagh|botanical)\b/, 45],
  ['lake', 'Lake', /\b(lake|tso|talab|sarovar|lagoon)\b/, 45],
  ['dam', 'Dam', /\b(dam|reservoir|barrage|tank)\b/, 40],
  ['memorial', 'Memorial', /\b(memorial|samadhi|smarak|war cemetery)\b/, 30],
  // a named tower people go up (Eiffel Tower, CN Tower): the queue and the deck take time; a clock tower is a glance
  ['viewpoint', 'Tower', /\b(?<!(?:clock|water|bell|radio|transmission|cell|mobile|signal|power|cooling) )tower\b|\bobservation deck\b|\bsky ?deck\b/, 90],
  ['monument', 'Monument', /\b(monument|tomb|statue|minar|tower|gate|darwaza|stepwell|vav|baori|baoli)\b/, 30],
  ['viewpoint', 'Viewpoint', /\b(viewpoint|view point|sunset point|sunrise point|lookout|peak|pass)\b|^\S+(?: \S+)? la$/, 30],
];
const TAG_KEYS = ['tourism', 'historic', 'amenity', 'leisure', 'natural', 'waterway', 'boundary', 'shop', 'man_made', 'protect_class', 'place'];
const kindHit = s => (s ? KINDS.find(k => k[2].test(s) || k[2].test(s.replace(/ /g, '_'))) : null);
const lowName = s => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/\s+\d{3,5}\s*m$/, '').trim();
const placeOf = x => (x && x.place && !x.name ? x.place : x);   // a plan item or the place itself
/** The name, tag and kind matches for a place: the name says most ("Amber Fort" is a fort even when mapped as a viewpoint). */
function kindParts(x) {
  const place = placeOf(x) || {}, t = place.tags || {};
  const tagText = TAG_KEYS.map(k => t[k]).filter(v => v && v !== 'yes' && v !== 'attraction').map(lowName).join(' ');
  return {
    byName: kindHit(lowName(place.name)), byTag: kindHit(tagText),
    byKind: kindHit(lowName([place.sub, place.kind, place.cat === 'shop' ? 'shop' : ''].filter(Boolean).join(' '))), t,
  };
}
/** Suggested minutes at a stop. The name refines generic tags ("Hawa Mahal" is a palace though tagged a monument);
    a precise tag (zoo, museum, national park) still wins when it means a longer visit. Then the tags, then the kind. */
function visitMinutes(place) {
  if (!place) return 50;
  const { byName, byTag, byKind } = kindParts(place);
  if (byName) return byTag && byTag[4] === true && byName[4] !== 'name' ? Math.max(byName[3], byTag[3]) : byName[3];
  if (byTag) return byTag[3];
  return byKind ? byKind[3] : 50;
}
/** What a place is, for day titles and stop labels: { id, label }, name first ("Amber Fort" is a Fort though OSM maps
    it as a viewpoint). A place of worship takes its religion from the tags. Accepts a place or a plan item. */
function kindOf(x) {
  const { byName, byTag, byKind, t } = kindParts(x);
  // a tag that states the kind precisely (tomb, museum, zoo) wins over the name; a generic one (viewpoint) does not
  const hit = (byName && byTag && byTag[4] === true && byName[4] !== 'name' ? byTag : null) || byName || byTag || byKind;
  if (!hit) return { id: 'attraction', label: 'Attraction' };
  if (hit[0] === 'temple' && !byName) {
    const r = String(t.religion || '').toLowerCase();
    if (r === 'christian') return { id: 'church', label: 'Church' };
    if (r === 'muslim') return { id: 'mosque', label: 'Mosque' };
    if (r === 'buddhist') return { id: 'monastery', label: 'Monastery' };
  }
  return { id: hit[0], label: hit[1] };
}

/* ---------- opening hours ---------- */
const WD = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const WD_NAME = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hm = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); if (!m || +m[1] > 24 || +m[2] > 59) return null; return +m[1] * 60 + +m[2]; };
const clock = min => {
  min = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(min / 60), m = min % 60, ap = h < 12 ? 'am' : 'pm', h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
};
/** Weekday 0 = Monday, from a Date or an ISO "YYYY-MM-DD" (read as a local date). */
function weekday(date) {
  let d = date;
  if (typeof date === 'string') { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date); if (!m) return null; d = new Date(+m[1], +m[2] - 1, +m[3]); }
  if (!(d instanceof Date) || isNaN(d)) return null;
  return (d.getDay() + 6) % 7;
}
function parseDays(sel) {   // "Mo-Fr", "Mo,We,Fr", "Sa-Mo" -> set of weekday numbers, or null when unreadable
  const out = new Set();
  for (const part of sel.split(',')) {
    const m = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(part.trim());
    if (!m) return null;
    const a = WD.indexOf(m[1]), b = m[2] ? WD.indexOf(m[2]) : a;
    for (let i = a; ; i = (i + 1) % 7) { out.add(i); if (i === b) break; }
  }
  return out;
}
function parseTimes(s) {   // "09:00-13:00,14:00-18:00" | "sunrise-sunset" -> [[start, end]] or null
  const out = [];
  for (const r of s.split(',')) {
    const x = r.trim().toLowerCase();
    if (x === 'sunrise-sunset') { out.push([360, 1110]); continue; }   // daylight, as 06:00-18:30
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\+?$/.exec(x);
    if (!m) return null;
    const a = hm(m[1]); let b = hm(m[2]);
    if (a == null || b == null) return null;
    if (b <= a) b += 1440;   // past midnight
    out.push([a, b]);
  }
  // overlapping ranges ("9-5:30, 10-5") mean two schedules were written together: not readable
  const sorted = out.slice().sort((x, y) => x[0] - y[0]);
  if (sorted.some((x, i) => i && x[0] < sorted[i - 1][1])) return null;
  return out.length ? out : null;
}
/* Free-text hours as people type them into the map ("9AM-5PM", "10 am to 5 pm", "Daily 9:00 AM - 6:00 PM",
   "Always open", "Dawn to dusk", "Tue-Sun 10AM-5PM", "9AM-5PM (closed Mon)") rewritten in OSM syntax.
   Anything that still does not read cleanly is left for openState to call unknown. */
const DAY_WORD = [[/\bmon(?:day)?s?\b/gi, 'Mo'], [/\btue(?:s(?:day)?)?s?\b/gi, 'Tu'], [/\bwed(?:nesday)?s?\b/gi, 'We'], [/\bthu(?:r(?:s(?:day)?)?)?s?\b/gi, 'Th'],
  [/\bfri(?:day)?s?\b/gi, 'Fr'], [/\bsat(?:urday)?s?\b/gi, 'Sa'], [/\bsun(?:day)?s?\b/gi, 'Su'], [/\b(mo|tu|we|th|fr|sa|su)\b/gi, x => x[0].toUpperCase() + x[1].toLowerCase()]];
const to24 = (h, m, ap) => { h = +h; m = +(m || 0); if (h > 12 || m > 59) return null; if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
function normaliseHours(raw) {
  let s = String(raw || '').trim().replace(/[–—]/g, '-').replace(/\s+/g, ' ').replace(/;\s*$/, '');
  if (/^(?:open\s+)?(?:always\s+open|always|open\s+always|24\s*(?:hours?|hrs?|x\s*7)(?:\s+(?:daily|a day|open))?|open\s+24\s*(?:hours?|hrs?)(?:,.*)?|24\/7)$/i.test(s)) return '24/7';
  if (/^(?:open\s+)?(?:dawn|sunrise)\s*(?:-|to|till|until)\s*(?:dusk|sunset)$/i.test(s)) return 'sunrise-sunset';
  // "(closed Mon)", "closed on Mondays", "Mon closed" written as a separate OSM rule
  let off = '';
  s = s.replace(/[(,;]?\s*\bclosed\s+(?:on\s+)?((?:mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s*(?:,|and|&)\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)*)\s*\)?/gi, (_, d) => { off += (off ? ',' : '') + d.split(/\s*(?:,|and|&)\s*/).join(','); return ''; }).trim();
  s = s.replace(/^open\s+/i, '').replace(/\b(?:daily|every ?day|all days)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  s = dayCodes(s);
  // times: "9AM", "9:30 pm", "10 a.m.", "9-5PM" (the first hour shares the second's half of the day when it is smaller)
  s = s.replace(/(\d{1,2})(?:[:.](\d{2}))?\s*-\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b\.?/gi, (all, h1, m1, h2, m2, ap) => {
    const a = ap.toLowerCase(), first = a === 'p' && ((+h1 < +h2 && +h2 !== 12) || +h1 === 12) ? 'p' : 'a';
    const x = to24(h1, m1, first), y = to24(h2, m2, a);
    return x && y ? `${x}-${y}` : all;
  });
  s = s.replace(/(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b\.?/gi, (all, h, m, ap) => to24(h, m, ap.toLowerCase()) || all);
  s = s.replace(/(\d{1,2}:\d{2})\s*(?:-|to|till|until)\s*(\d{1,2}:\d{2})/gi, '$1-$2');
  s = s.replace(/\b(\d):(\d{2})\b/g, '0$1:$2');
  s = s.replace(/(?<=\d)\s*,\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su)\b)/g, '; ');   // "10:00-17:00, Su 11:00-16:30": a new rule
  s = s.replace(/\bPH\s*,\s*/g, '').replace(/\s*,\s*PH\b/g, '');
  if (off) s = (s ? s + '; ' : '') + dayCodes(off.replace(/\s+/g, '')) + ' off';
  return s.trim();
}
const dayCodes = s => DAY_WORD.reduce((x, [re, v]) => x.replace(re, v), s);
/** What the OSM opening_hours (or the common free-text forms) say about one date. Unreadable -> { known: false }. */
function openState(openingHours, date = new Date()) {
  const raw = normaliseHours(openingHours);
  if (!raw || /\|\||"|\[|\bweek\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(raw)) return { known: false };
  const wd = weekday(date);
  if (wd == null) return { known: false };
  if (/^24\/7$/.test(raw)) return { known: true, closed: false, intervals: [[0, 1440]], text: 'Open 24 hours', closedDays: [] };
  const week = Array(7).fill(undefined);   // undefined: not mentioned; [] : off; [[a,b]] : open
  let any = false;
  for (const ruleRaw of raw.split(';')) {
    const rule = ruleRaw.trim();
    if (!rule) continue;
    if (/^(PH|SH)\b/.test(rule)) continue;   // public / school holidays: ignored
    const m = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)?(?:\s*,\s*PH)?\s*(.*)$/.exec(rule);
    if (!m) return { known: false };
    const days = m[1] ? parseDays(m[1].replace(/\s+/g, '')) : new Set([0, 1, 2, 3, 4, 5, 6]);
    const rest = m[2].trim();
    if (!days || !rest) return { known: false };
    let val;
    if (/^(off|closed)$/i.test(rest)) val = [];
    else { val = parseTimes(rest); if (!val) return { known: false }; }
    days.forEach(d => { week[d] = val; });   // later rules override earlier ones, as in OSM
    any = true;
  }
  if (!any) return { known: false };
  // only closed days given ("Closed on Monday"): the other days' hours are simply not known
  if (!week.some(v => v && v.length) && week[wd] === undefined) return { known: false };
  const today = week[wd] || [];   // a day no rule mentions is closed (OSM semantics)
  const closedDays = WD.filter((_, i) => !(week[i] || []).length);
  if (!today.length) return { known: true, closed: true, intervals: [], text: `Closed on ${WD_NAME[wd]}s`, closedDays };
  const text = today.length === 1 && today[0][0] === 0 && today[0][1] >= 1440 ? 'Open 24 hours' : 'Open ' + today.map(([a, b]) => `${clock(a)} – ${clock(b)}`).join(', ');
  return { known: true, closed: false, intervals: today.map(x => x.slice()), text, closedDays };
}

/* ---------- visiting order ---------- */
function tourMinutes(matrix, order, loop = true) {
  let t = 0, cur = 0;
  for (const i of order) { t += matrix[cur][i]; cur = i; }
  if (loop && order.length) t += matrix[cur][0];
  return t;
}
function nearestNeighbour(matrix, nodes, first) {
  const left = nodes.slice(), out = [];
  let cur = 0;
  if (first != null) { left.splice(left.indexOf(first), 1); out.push(first); cur = first; }
  while (left.length) {
    let bi = 0;
    for (let k = 1; k < left.length; k++) if (matrix[cur][left[k]] < matrix[cur][left[bi]] - 1e-9) bi = k;
    cur = left.splice(bi, 1)[0]; out.push(cur);
  }
  return out;
}
/** 2-opt and Or-opt on a path from the base (index 0), until nothing improves. */
function improve(matrix, order, loop, lock = 0) {
  let best = order.slice(), bestCost = tourMinutes(matrix, best, loop), better = true, guard = 0;
  const n = best.length;
  while (better && guard++ < 200) {
    better = false;
    for (let i = lock; i < n - 1; i++) for (let j = i + 1; j < n; j++) {   // 2-opt: reverse best[i..j]
      const c = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
      const cc = tourMinutes(matrix, c, loop);
      if (cc < bestCost - 1e-9) { best = c; bestCost = cc; better = true; }
    }
    for (let len = 1; len <= 3; len++) for (let i = lock; i + len <= n; i++) {   // Or-opt: move a run of 1-3 stops
      const seg = best.slice(i, i + len), rest = best.slice(0, i).concat(best.slice(i + len));
      for (let k = lock; k <= rest.length; k++) {
        if (k === i) continue;
        const c = rest.slice(0, k).concat(seg, rest.slice(k));
        const cc = tourMinutes(matrix, c, loop);
        if (cc < bestCost - 1e-9) { best = c; bestCost = cc; better = true; }
      }
    }
  }
  return best;
}
function permute(arr) {   // all orders (small arrays only)
  if (arr.length <= 1) return [arr.slice()];
  const out = [];
  arr.forEach((x, i) => permute(arr.slice(0, i).concat(arr.slice(i + 1))).forEach(p => out.push([x, ...p])));
  return out;
}
/** Visiting order of indices 1..n for an (n+1)x(n+1) minutes matrix whose index 0 is the base. */
function orderStops(matrix, { loop = true, fixedFirst = false } = {}) {
  const n = (matrix?.length || 1) - 1;
  const nodes = Array.from({ length: Math.max(0, n) }, (_, i) => i + 1);
  if (n <= 1) return nodes;
  const first = fixedFirst ? 1 : null;
  if (n <= 6) {   // small enough to be exact
    const rest = first ? nodes.slice(1) : nodes;
    let best = null, bc = Infinity;
    for (const p of permute(rest)) { const o = first ? [first, ...p] : p, c = tourMinutes(matrix, o, loop); if (c < bc - 1e-9) { bc = c; best = o; } }
    return best;
  }
  return improve(matrix, nearestNeighbour(matrix, nodes, first), loop, first ? 1 : 0);
}

/* ---------- day groups ---------- */
const sub = (matrix, idx) => [0, ...idx.map(i => i + 1)].map(r => [0, ...idx.map(i => i + 1)].map(c => matrix[r][c]));
/** Travel + time at the stops for one day (items are indices into the item list; matrix index = item + 1). */
function dayCost(matrix, dwell, idx) {
  if (!idx.length) return 0;
  const m = sub(matrix, idx);
  const order = idx.length <= 6 ? orderStops(m) : improve(m, nearestNeighbour(m, idx.map((_, k) => k + 1)), true);
  return tourMinutes(m, order, true) + idx.reduce((s, i) => s + (dwell[i] || 0), 0);
}
/** Split items into days: geographic groups (k-medoids on the road matrix) that fit each day's time budget.
    `fixed[i]` (0-based day) pins an item to a day. Returns item indices per day. */
function splitDays(items, { days = 1, budgets, matrix, dwell = [], fixed = [], maxStops = null } = {}) {
  const m = items.length, out = Array.from({ length: days }, () => []);
  if (!m || days < 1) return out;
  const B = Array.from({ length: days }, (_, i) => budgets?.[i] ?? 420);
  const dw = Array.from({ length: m }, (_, i) => dwell[i] ?? 50);
  const D = (a, b) => (matrix[a][b] + matrix[b][a]) / 2;   // symmetric distance on matrix indices
  let active = B.map((b, i) => (b > 0 ? i : -1)).filter(i => i >= 0);
  if (!active.length) active = [B.length - 1];
  const pinned = i => fixed[i] != null && fixed[i] >= 0 && fixed[i] < days;
  const memo = new Map(), dc = idx => {   // the balancing asks for the same groups many times
    const key = idx.slice().sort((a, b) => a - b).join(',');
    if (!memo.has(key)) memo.set(key, dayCost(matrix, dw, idx));
    return memo.get(key);
  };
  const cost = d => dc(out[d]);
  const over = d => cost(d) - (B[d] > 0 ? B[d] : 0);

  const free = [];
  for (let i = 0; i < m; i++) { if (pinned(i)) out[fixed[i]].push(i); else free.push(i); }
  if (free.length && free.length < m) {
    // pinned stops exist: each free stop goes to the closest day that still has time (an empty day sits at the base)
    const near = (i, d) => (out[d].length ? Math.min(...out[d].map(j => D(i + 1, j + 1))) : D(0, i + 1));
    free.slice().sort((a, b) => (D(0, b + 1) - D(0, a + 1)) || a - b).forEach(i => {
      const cands = active.map(d => ({ d, near: near(i, d), fits: cost(d) + dw[i] + 2 * near(i, d) <= B[d] }));
      cands.sort((a, b) => (b.fits - a.fits) || (a.near - b.near) || a.d - b.d);
      out[cands[0].d].push(i);
    });
    return out.map(g => g.sort((a, b) => a - b));
  }
  if (!free.length) return out;

  // k-medoids with a farthest-first start (deterministic)
  const k = Math.min(active.length, m);
  const med = [];
  let first = 0;
  for (let i = 1; i < m; i++) if (D(0, i + 1) > D(0, first + 1) + 1e-9) first = i;
  med.push(first);
  while (med.length < k) {
    let bi = -1, bd = -1;
    for (let i = 0; i < m; i++) { if (med.includes(i)) continue; const d = Math.min(...med.map(j => D(i + 1, j + 1))); if (d > bd + 1e-9) { bd = d; bi = i; } }
    med.push(bi);
  }
  let groups = [];
  for (let it = 0; it < 30; it++) {
    groups = med.map(() => []);
    for (let i = 0; i < m; i++) { let bj = 0; med.forEach((c, j) => { if (D(i + 1, c + 1) < D(i + 1, med[bj] + 1) - 1e-9) bj = j; }); groups[bj].push(i); }
    let moved = false;
    groups.forEach((g, j) => {
      let best = med[j], bs = Infinity;
      g.forEach(c => { const s = g.reduce((t, x) => t + D(x + 1, c + 1), 0); if (s < bs - 1e-9) { bs = s; best = c; } });
      if (best !== med[j]) { med[j] = best; moved = true; }
    });
    if (!moved) break;
  }
  // smaller groups to smaller budgets (an arrival evening gets the lightest group)
  const gc = groups.map(g => dc(g));
  const gOrder = groups.map((_, j) => j).sort((a, b) => (gc[a] - gc[b]) || a - b);
  const dOrder = active.slice().sort((a, b) => (B[a] - B[b]) || a - b);
  gOrder.forEach((g, r) => { out[dOrder[r]] = groups[g].slice(); });

  // balance: move the cheapest-to-move stop out of an overfull day, to a day that keeps more of its budget
  const tryMove = (from, filter) => {
    if (out[from].length <= 1) return false;
    const base = Math.max(over(from), 0);
    let best = null;
    for (const s of out[from]) for (const to of active) {
      if (to === from || !filter(to)) continue;
      const a = out[from].filter(x => x !== s), b = out[to].concat(s);
      const ca = dc(a), cb = dc(b);
      const worst = Math.max(ca - B[from], cb - B[to], 0);
      const delta = ca + cb - cost(from) - cost(to);
      if (worst < base - 1e-9 && (!best || worst < best.worst - 1e-9 || (Math.abs(worst - best.worst) < 1e-9 && delta < best.delta - 1e-9))) best = { s, to, worst, delta };
    }
    if (!best) return false;
    out[from] = out[from].filter(x => x !== best.s); out[best.to].push(best.s);
    return true;
  };
  for (let guard = 0; guard < 120; guard++) {
    const worst = active.slice().sort((a, b) => (over(b) - over(a)) || a - b)[0];
    if (over(worst) <= 0 || !tryMove(worst, () => true)) break;
  }
  // equal budgets: stop counts should not differ wildly
  for (let guard = 0; guard < 60; guard++) {
    let moved = false;
    for (const a of active) for (const b of active) {
      if (moved || a === b || Math.abs(B[a] - B[b]) > 0.25 * Math.max(B[a], B[b]) || out[a].length - out[b].length < 3) continue;
      let best = null;
      for (const s of out[a]) {
        const na = out[a].filter(x => x !== s), nb = out[b].concat(s), cb = dc(nb);
        if (cb > Math.max(B[b], cost(a))) continue;
        const delta = dc(na) + cb - cost(a) - cost(b);
        if (!best || delta < best.delta - 1e-9) best = { s, delta };
      }
      if (best) { out[a] = out[a].filter(x => x !== best.s); out[b].push(best.s); moved = true; }
    }
    if (!moved) break;
  }
  // a cap on stops per day (`maxStops`: a number or one per day): move stops out of a crowded day while another has room and time
  if (maxStops != null) {
    const capOf = d => (Array.isArray(maxStops) ? maxStops[d] ?? Infinity : maxStops);
    for (let guard = 0; guard < 60; guard++) {
      const from = active.find(d => out[d].length > capOf(d));
      if (from == null) break;
      let best = null;
      for (const s of out[from]) for (const to of active) {
        if (to === from || out[to].length >= capOf(to)) continue;
        const cb = dc(out[to].concat(s));
        if (cb > B[to] * 1.1 + 15) continue;   // the same slack a day's time gets elsewhere
        const delta = dc(out[from].filter(x => x !== s)) + cb - cost(from) - cost(to);
        if (!best || delta < best.delta - 1e-9) best = { s, to, delta };
      }
      if (!best) break;
      out[from] = out[from].filter(x => x !== best.s); out[best.to].push(best.s);
    }
  }
  return out.map(g => g.sort((a, b) => a - b));
}

/* ---------- one day's clock ---------- */
/** Arrival and departure times for stops in visiting order. legs[i]: minutes to stop i; dwell[i]: minutes there;
    hours[i]: an openState() result (or an opening_hours string, read for `date`) or null. */
function schedule(order, { startMin = 540, legs = [], dwell = [], date = null, hours = [] } = {}) {
  let t = startMin, lunch = false;
  return order.map((_, i) => {
    t += legs[i] || 0;
    let lunchBefore = false;
    if (!lunch && t >= 780) { t += 45; lunch = true; lunchBefore = true; }   // lunch the first time the clock passes 1 pm
    const arrive = t;
    let h = hours[i];
    if (typeof h === 'string') h = openState(h, date || new Date());
    let wait = 0, warn = '';
    if (h && h.known) {
      if (h.closed) warn = h.text;
      else {
        const inside = h.intervals.find(([a, b]) => arrive >= a && arrive < b);
        const next = h.intervals.filter(([a]) => a > arrive).sort((x, y) => x[0] - y[0])[0];
        if (!inside && next) { wait = next[0] - arrive; warn = `Opens at ${clock(next[0])}`; }
        else if (!inside) warn = `Closed by ${clock(Math.max(...h.intervals.map(x => x[1])))}`;
        else if (arrive + (dwell[i] || 0) > inside[1]) warn = `Closes at ${clock(inside[1])}`;
      }
    }
    t = arrive + wait + (dwell[i] || 0);
    return { arrive, depart: t, wait, warn, lunchBefore };
  });
}

/* ---------- popularity ---------- */
/** Rank bonus from monthly Wikipedia views: 0 below ~300, about +1 at 2k, +3.5 at 60k, capped at +4. */
function popularityScore(views) {
  const v = +views;
  if (!(v > 300)) return 0;
  return Math.min(4, 1.6 * Math.log10(v / 300));
}

/** One sight's rank, popularity first. `views`: average monthly Wikipedia views (null when unknown); `score`: how
    many sources know the place (the pack's 0-10; it says a place is documented, not that people go there), used as the
    tie-breaker, and as the only signal when there are no views (then it stands in for them: 5 ~ 500 views, 9 ~ 2,500);
    `km` from the town centre; `liked` true/false when the traveller named interests (null when not). */
function sightRank({ views = null, score = 0, km = 0, liked = null } = {}) {
  const v = Number.isFinite(+views) && views != null ? Math.max(0, +views) : null;
  const pop = v != null ? Math.log10(v + 30) : 1.55 + 0.19 * Math.max(0, Math.min(10, score));
  return 2.5 * pop + 0.15 * score - Math.max(0, km - 8) * 0.07 + (liked == null ? 0 : liked ? 2.2 : -0.6);
}

return { visitMinutes, kindOf, openState, normaliseHours, orderStops, tourMinutes, splitDays, schedule, popularityScore, sightRank, clock, dayCost };
})();
if (typeof module !== 'undefined') module.exports = PLANNER;
