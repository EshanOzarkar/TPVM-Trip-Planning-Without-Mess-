// TPVM tests: plain Node 22, no dependencies.  Run: node tests/run.mjs
// Loads js/config.js, js/planner.js and js/assistant.js into one vm context (as the browser would) with small stubs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const fails = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function ok(cond, name, info = '') { if (cond) pass++; else { fail++; fails.push(`${name}${info ? '  -> ' + info : ''}`); } }
function eq(got, want, name) { ok(same(got, want), name, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }

/* ---------- a browser-ish context ---------- */
const el = () => new Proxy({ style: {}, dataset: {}, addEventListener() {}, appendChild() {}, querySelector: () => el(), insertAdjacentHTML() {}, closest: () => null }, {
  get: (t, k) => (k in t ? t[k] : (k === 'firstChild' ? el() : undefined)), set: (t, k, v) => { t[k] = v; return true; },
});
const hav = (a, b) => { const R = 6371, r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const ctx = {
  console, setTimeout, clearTimeout, URL, Promise, Date, Math, JSON,
  document: { querySelector: () => el(), addEventListener() {}, getElementById: () => el(), createElement: () => el() },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  matchMedia: () => ({ matches: false }), navigator: {}, API: {},
};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/config.js', 'js/planner.js']) vm.runInContext(readFileSync(join(root, f), 'utf8'), ctx, { filename: f });
const topicFor = term => { const t = term.trim().toLowerCase(); const ST = vm.runInContext('SEARCH_TOPICS', ctx); return ST.find(x => x.label.toLowerCase() === t || x.terms.includes(t)) || ST.find(x => x.terms.some(w => w.length > 3 && t.includes(w))); };
ctx.TPVM = { S: { trip: null, plan: { items: [], days: 3, active: 1 }, routes: {}, places: {}, loading: {} }, ico: () => '', esc: s => String(s), fmtKm: x => x + ' km', fmtMin: x => x + ' min', range: () => '', money: () => '', hav, rerender() {}, topicFor };
vm.runInContext(readFileSync(join(root, 'js/assistant.js'), 'utf8'), ctx, { filename: 'js/assistant.js' });
const A = ctx.TPVMAssistant._test;
const P = vm.runInContext('PLANNER', ctx);
const TODAY = new Date(2026, 11, 2);   // Wednesday 2 Dec 2026
const parse = t => A.parse(t, TODAY);
const S = ctx.TPVM.S;
const withTrip = fn => { S.trip = { from: { name: 'Delhi' }, to: { name: 'Jaipur', city: 'Jaipur' } }; try { return fn(); } finally { S.trip = null; } };
const kind = t => { const p = parse(t); return A.classify(t, p); };

/* ---------- parser: routes ---------- */
const route = (t, from, to, extra = {}) => {
  const p = parse(t);
  eq({ from: p.from, to: p.to }, { from, to }, `route: ${t}`);
  for (const [k, v] of Object.entries(extra)) eq(p[k], v, `${k}: ${t}`);
};
route('3 days in Jaipur from Delhi, for 2', 'Delhi', 'Jaipur', { nights: 2, travelers: 2 });
route('3 days in Jaipur from Delhi for 2 people, visit Amber Fort and Hawa Mahal', 'Delhi', 'Jaipur', { travelers: 2, places: ['Amber Fort', 'Hawa Mahal'] });
route('Plan a trip from Pune to Goa', 'Pune', 'Goa');
route('Jaipur to Udaipur', 'Jaipur', 'Udaipur');
route('5 nights in Goa from Mumbai', 'Mumbai', 'Goa', { nights: 5 });
route('4 nights Manali from Delhi', 'Delhi', 'Manali', { nights: 4 });
route('a week in Kerala from Bengaluru', 'Bengaluru', 'Kerala', { nights: 6 });
route('Udaipur from Ahmedabad', 'Ahmedabad', 'Udaipur');
route('Kerala for a week from Bengaluru', 'Bengaluru', 'Kerala', { nights: 6 });
route('Manali in December from Delhi', 'Delhi', 'Manali', { start: '2026-12-05' });
route('weekend in Lonavala from Pune', 'Pune', 'Lonavala', { nights: 1 });
route('Delhi-Manali 6 days', 'Delhi', 'Manali', { nights: 5, via: [] });
route('Delhi - Manali', 'Delhi', 'Manali');
route('Delhi → Agra → Jaipur', 'Delhi', 'Agra', { via: ['Jaipur'] });
route('Delhi to Agra to Jaipur, 5 days', 'Delhi', 'Agra', { via: ['Jaipur'], nights: 4 });
route('Mumbai to Pune and Lonavala', 'Mumbai', 'Pune', { via: ['Lonavala'] });
route('trip to Nice from Paris', 'Paris', 'Nice');
route('trip to The Nilgiris', null, 'Nilgiris');
route("I'd like to visit Udaipur, starting from Pune", 'Pune', 'Udaipur');
route('Jaipur jaana hai 3 din', null, 'Jaipur', { nights: 2 });
route('Delhi se Jaipur 3 din', 'Delhi', 'Jaipur', { nights: 2 });
route('Goa 4 raat, 2 log', null, null, { nights: 4, travelers: 2 });
route('Visit 13 places', null, null, { places: [] });
route('how to reach Ooty', null, null);
const it1 = parse('Day 1: Charminar, Golconda Fort. Day 2: Ramoji Film City');
eq(it1.groups, [{ day: 1, places: ['Charminar', 'Golconda Fort'] }, { day: 2, places: ['Ramoji Film City'] }], 'pasted itinerary groups');

/* ---------- parser: dates ---------- */
const date = (t, start, nights) => { const p = parse(t); eq(p.start, start, `date: ${t}`); if (nights !== undefined) eq(p.nights, nights, `nights from dates: ${t}`); };
date('Jaipur on 12 Dec', '2026-12-12');
date('Jaipur from 2027-01-20', '2027-01-20');
date('next weekend in Lonavala', '2026-12-12', 1);
date('this weekend in Lonavala', '2026-12-05');
date('Goa next Friday', '2026-12-04');
date('Goa this Saturday', '2026-12-05');
date('Manali in December', '2026-12-05');
date('Manali this December', '2026-12-05');
date('Ooty in March', '2027-03-06');
date('Goa on 12/12', '2026-12-12');
date('Goa on 12-12-2026', '2026-12-12');
date('Goa 5/1', '2027-01-05');
date('Jaipur 12th to 15th Dec', '2026-12-12', 3);
date('Jaipur 12–15 Dec', '2026-12-12', 3);
date('Goa 25 Dec to 28 Dec', '2026-12-25', 3);
date('Goa 30 Dec to 2 Jan', '2026-12-30', 3);
date('Goa Dec 12-15', '2026-12-12', 3);
date('Goa for Christmas', '2026-12-24');
date('Goa for New Year', '2026-12-30');
date('Goa tomorrow', '2026-12-03');
date('Goa 1 Nov', '2027-11-01');
date('3 days in Jaipur', null);
date('Delhi to Agra 2-3 days', null);
eq(A.parseDate('Goa 12 Dec', TODAY), '2026-12-12', 'parseDate takes today');

/* ---------- parser: head count, style, numbers ---------- */
const nums = (t, k, v) => eq(parse(t)[k], v, `${k}: ${t}`);
nums('Goa for 2 adults and 2 kids', 'travelers', 4);
nums('me and 3 friends to Goa', 'travelers', 4);
nums('family of 5 to Ooty', 'travelers', 5);
nums('two of us to Ooty', 'travelers', 2);
nums('Ooty with my wife', 'travelers', 2);
nums('Ooty with my wife and 2 kids', 'travelers', 4);
nums('solo trip to Leh', 'travelers', 1);
nums('Goa with 3 friends', 'travelers', 4);
nums('Goa for four people', 'travelers', 4);
nums('Goa for 3 days', 'travelers', undefined);
nums('Goa for three nights', 'nights', 3);
nums('Goa for 45 nights', 'nights', 30);
nums('luxury trip, budget 2 lakh', 'tier', 2);
nums('Goa, budget is 50000, premium stays', 'tier', 2);
nums('budget trip to Goa', 'tier', 0.6);
nums('cheap trip to Goa', 'tier', 0.6);
nums('backpacking in Himachal', 'tier', 0.6);
nums('shoestring Goa trip', 'tier', 0.6);
nums('5-star Udaipur', 'tier', 2);
nums('mid-range hotels in Goa', 'tier', 1);
nums('relaxed 3 days in Jaipur', 'pace', 'relaxed');
nums('slow trip to Goa', 'pace', 'relaxed');
nums('packed 2 days in Delhi', 'pace', 'packed');
nums('hectic Delhi trip', 'pace', 'packed');
nums('Delhi with lots to see', 'pace', 'packed');
nums('Jaipur, love forts and temples', 'interests', ['heritage', 'spiritual']);
nums('Goa for beaches and nature', 'interests', ['nature', 'beaches']);
nums('Ranthambore for wildlife', 'interests', ['nature']);
nums('Delhi heritage and museums', 'interests', ['heritage', 'museums']);
nums('Rishikesh spiritual trip', 'interests', ['spiritual']);
nums('visit Amber Fort', 'interests', []);

/* ---------- classify ---------- */
withTrip(() => {
  for (const [t, id] of [['petrol pumps', 'fuel'], ['pharmacy', 'pharmacy'], ['atm', 'atm'], ['hospital near the hotel', 'medical'], ['dhaba', 'food'], ['Pharmacy near the hotel', 'pharmacy'], ['any atm nearby?', 'atm']]) {
    const p = parse(t), k = A.classify(t, p);
    eq([k, p.topic || A.bareTopic(t)?.id, p.to], ['nearby', id, null], `bare topic with a trip: ${t}`);
  }
  eq(kind('Petrol pumps on the way'), 'along', 'along');
  eq(kind('how much will it cost?'), 'cost', 'cost');
  eq(kind('add Jantar Mantar to day 2'), 'add', 'add');
  eq(kind('optimise the order'), 'optimise', 'optimise');
  eq(kind('Same trip, premium style'), 'retune', 'retune style');
  eq(kind('Same trip for 4 travellers'), 'retune', 'retune travellers');
  eq(kind('Add a day'), 'retune', 'retune add a day');
  eq(kind('make it relaxed'), 'retune', 'retune pace');
  eq(kind('Suggest more sights'), 'suggest', 'suggest');
  eq(kind('how do I get around Ooty?'), 'question', 'question');
  ok(kind('Visit 13 places') !== 'plan', 'Visit 13 places is not a destination');
  eq(kind('Udaipur'), 'plan', 'a bare city still plans');
  eq(kind('Bankura'), 'plan', 'a city containing a topic word still plans');
});
eq(kind('3 days in Jaipur from Delhi'), 'plan', 'plan');
eq(kind('best time to visit Jaipur?'), 'question', 'question without a trip');
eq(kind('hello'), 'help', 'help');

/* ---------- questions about another place ---------- */
eq(A.questionPlace('how do I get around Ooty?'), 'Ooty', 'question place: around Ooty');
eq(A.questionPlace('best time to visit Jaipur?'), 'Jaipur', 'question place: visit Jaipur');
eq(A.questionPlace('is it safe in Goa at night?'), 'Goa', 'question place: in Goa at night');
eq(A.questionPlace('things to do in The Nilgiris'), 'Nilgiris', 'question place: The Nilgiris');
eq(A.questionPlace('how do I get around?'), null, 'question place: none');
eq(A.questionPlace('what to eat for dinner?'), null, 'question place: generic word');

/* ---------- AI grounding ---------- */
eq(A.groundTier(2, 'plan Goa trip'), false, 'AI tier needs a word in the text');
eq(A.groundTier(2, 'luxury Goa trip'), true, 'AI tier: luxury');
eq(A.groundTier(0.6, 'cheap Goa trip'), true, 'AI tier: cheap');
eq(A.validFutureDate('2026-12-20', TODAY), true, 'AI date valid');
eq(A.validFutureDate('2026-02-30', TODAY), false, 'AI date impossible');
eq(A.validFutureDate('2025-12-20', TODAY), false, 'AI date in the past');

/* ---------- day budgets ---------- */
eq(A.dayBudgets(3, 'balanced', 0), [420, 420, 420], 'budgets: balanced');
eq(A.dayBudgets(3, 'relaxed', 0), [300, 300, 300], 'budgets: relaxed');
eq(A.dayBudgets(3, 'packed', 300), [150, 540, 324], 'budgets: 5 h drive');
eq(A.dayBudgets(3, 'balanced', 500), [0, 420, 150], 'budgets: 8 h+ drive (a short morning before the drive home)');
eq(A.dayBudgets(4, 'balanced', 300), [150, 420, 420, 252], 'budgets: 5 h drive, 4 days');
eq(A.dayBudgets(3, 'balanced', 120), [300, 420, 420], 'budgets: 2 h drive');

/* ---------- PLANNER.openState ---------- */
const WED = '2026-12-02', MON = '2026-12-07', SAT = '2026-12-05', SUN = '2026-12-06';
const os = (h, d) => P.openState(h, d);
eq(os('24/7', WED).intervals, [[0, 1440]], 'hours: 24/7');
eq(os('Mo-Su 09:00-17:00', WED).intervals, [[540, 1020]], 'hours: Mo-Su');
eq(os('09:00-17:00', SUN).intervals, [[540, 1020]], 'hours: no days');
eq(os('Mo-Fr 10:00-18:00; Sa 10:00-14:00', SAT).intervals, [[600, 840]], 'hours: Saturday rule');
eq(os('Mo-Fr 10:00-18:00; Sa 10:00-14:00', SUN).closed, true, 'hours: Sunday not mentioned = closed');
eq(os('Tu-Su 09:30-17:30; Mo off', MON).closed, true, 'hours: Mo off');
eq(os('Tu-Su 09:30-17:30; Mo off', MON).text, 'Closed on Mondays', 'hours: closed text');
eq(os('Tu-Su 09:30-17:30; Mo off', WED).text, 'Open 9:30 am – 5:30 pm', 'hours: open text');
eq(os('Mo off', MON).closed, true, 'hours: only Mo off');
eq(os('Mo,We,Fr 10:00-16:00', WED).intervals, [[600, 960]], 'hours: day list');
eq(os('Mo,We,Fr 10:00-16:00', '2026-12-03').closed, true, 'hours: day list, Thursday');
eq(os('09:00-13:00,14:00-18:00', WED).intervals, [[540, 780], [840, 1080]], 'hours: two ranges');
eq(os('sunrise-sunset', WED).intervals, [[360, 1110]], 'hours: sunrise-sunset');
eq(os('Mo-Su 09:00-17:00; PH off', WED).intervals, [[540, 1020]], 'hours: PH off ignored');
eq(os('Mo-Sa 18:00-02:00', WED).intervals, [[1080, 1560]], 'hours: past midnight');
for (const bad of ['', 'by appointment', 'Mo-Fr', 'Jan-Mar 09:00-17:00', '09:00-17:00 "call first"']) eq(os(bad, WED).known, false, `hours unreadable: ${JSON.stringify(bad)}`);
// the free-text forms the pack carries (counted over data/pack/cells: "9AM-5PM", "Daily 9AM-5PM", "9:00 AM - 6:00 PM", "(closed Mon)" ...)
const hrs = (h, d, want) => eq(os(h, d).intervals, want, `free-text hours: ${h}`);
hrs('9AM-5PM', WED, [[540, 1020]]);
hrs('9AM-5:30PM', WED, [[540, 1050]]);
hrs('8AM-6PM', WED, [[480, 1080]]);
hrs('10 am to 5 pm', WED, [[600, 1020]]);
hrs('9:00 AM - 6:00 PM', WED, [[540, 1080]]);
hrs('9:30AM–5:30PM', WED, [[570, 1050]]);
hrs('Daily 9AM-6PM', SUN, [[540, 1080]]);
hrs('9AM–5PM daily', SUN, [[540, 1020]]);
hrs('Mo-Fr 9am-5pm', WED, [[540, 1020]]);
hrs('9-5PM', WED, [[540, 1020]]);
hrs('2-5PM', WED, [[840, 1020]]);
hrs('10-12PM', WED, [[600, 720]]);
hrs('12-4PM', WED, [[720, 960]]);
hrs('9AM-1PM, 2PM-6PM', WED, [[540, 780], [840, 1080]]);
hrs('Tue-Sat 10:30AM-5PM; Sun 11AM-4:30PM', SUN, [[660, 990]]);
hrs('Tue-Sun 10AM-5PM', WED, [[600, 1020]]);
hrs('Mon–Fri 10AM–6PM', WED, [[600, 1080]]);
hrs('Sat-Thu 10AM-5PM', SAT, [[600, 1020]]);
hrs('mo-su 09:00-17:00', WED, [[540, 1020]]);
hrs('PH,Mo-Su 09:00-17:00', WED, [[540, 1020]]);
hrs('9AM-5PM (closed Mon)', WED, [[540, 1020]]);
for (const h of ['Always open', 'always Open', '24 hours', 'Open 24 hours', '24 hours daily', '24hrs', 'Open 24 hours, even during holidays']) eq(os(h, WED).text, 'Open 24 hours', `free-text hours: ${h}`);
for (const h of ['Dawn to dusk', 'Sunrise - sunset', 'Sunrise to Sunset']) hrs(h, WED, [[360, 1110]]);
eq(os('Tue-Sun 10AM-5PM', MON).closed, true, 'free-text hours: Tue-Sun is closed on Monday');
eq(os('9AM-5PM (closed Mon)', MON).text, 'Closed on Mondays', 'free-text hours: (closed Mon)');
eq(os('10AM-5PM (closed Sat, Sun)', SAT).closed, true, 'free-text hours: (closed Sat, Sun)');
eq(os('Closed on Monday', MON).closed, true, 'free-text hours: only "Closed on Monday", on a Monday');
eq(os('Closed on Monday', WED).known, false, 'free-text hours: only "Closed on Monday", other days unknown');
eq(os('closed Mon', MON).closed, true, 'free-text hours: "closed Mon"');
for (const bad of ['9AM-5PM (closed S)', '2 hours', '1 hr', '09:00', 'Mon-Sat 9-5:30PM, 10:00-5PM, Sun closed', 'Open till late', 'Mo-Su']) eq(os(bad, WED).known, false, `free-text hours unreadable: ${JSON.stringify(bad)}`);
eq(P.normaliseHours('Daily 9:00 AM - 6:00 PM'), '09:00-18:00', 'normaliseHours: daily, spaced');
eq(P.normaliseHours('Mo-Fr 10:00-18:00; Sa 10:00-14:00'), 'Mo-Fr 10:00-18:00; Sa 10:00-14:00', 'normaliseHours: OSM syntax unchanged');

/* ---------- PLANNER.visitMinutes ---------- */
const vm2 = (p, want) => eq(P.visitMinutes(p), want, `visit minutes: ${p.name || JSON.stringify(p.tags)}`);
vm2({ name: 'Amber Fort', tags: { tourism: 'attraction', historic: 'castle' } }, 120);
vm2({ name: 'Amber Fort', tags: {}, sub: 'attraction' }, 120);
vm2({ name: 'City Palace', tags: { tourism: 'museum' } }, 90);
vm2({ name: 'Hawa Mahal', tags: {} }, 75);
// the name refines generic tags (the pack maps Amber Fort as a viewpoint and Hawa Mahal as a monument)
eq(P.visitMinutes({ name: 'Amber Fort', tags: { tourism: 'viewpoint' } }), 120, 'visit minutes: a fort mapped as a viewpoint');
eq(P.visitMinutes({ name: 'Hawa Mahal', tags: { tourism: 'attraction', historic: 'monument' } }), 75, 'visit minutes: a mahal mapped as a monument');
eq(P.visitMinutes({ name: 'Jaigarh Fort', tags: { historic: 'monument' }, sub: 'monument' }), 120, 'visit minutes: fort name over monument kind');
eq(P.visitMinutes({ name: 'Victoria Memorial', tags: { tourism: 'museum' } }), 90, 'visit minutes: a precise tag (museum) still lengthens a memorial');
eq(P.visitMinutes({ name: 'Sajjangarh Biological Park', tags: { tourism: 'zoo' } }), 180, 'visit minutes: zoo tag over a park name');
eq(P.visitMinutes({ name: 'Calangute Beach', tags: { historic: 'monument' } }), 90, 'visit minutes: beach name');
eq(P.visitMinutes({ name: 'Moti Dungri', tags: { amenity: 'place_of_worship' }, sub: 'place_of_worship' }), 40, 'visit minutes: temple by tag when the name says nothing');
vm2({ name: 'Albert Hall Museum', tags: {} }, 90);
vm2({ name: 'Nahargarh Biological Park', tags: { tourism: 'zoo' } }, 180);
vm2({ name: 'Birla Mandir', tags: { amenity: 'place_of_worship' }, sub: 'place_of_worship' }, 40);
vm2({ name: 'Sunset Point', tags: { tourism: 'viewpoint' } }, 30);
vm2({ name: 'Baga Beach', tags: { natural: 'beach' } }, 90);
vm2({ name: 'Dudhsagar Falls', tags: { waterway: 'waterfall' } }, 60);
vm2({ name: 'Sisodia Rani Garden', tags: { leisure: 'garden' } }, 45);
vm2({ name: 'Johari Bazaar', tags: {} }, 60);
vm2({ name: 'Neota Dam', tags: {} }, 40);
vm2({ name: 'Gandhi Smriti', tags: { historic: 'memorial' } }, 30);
vm2({ name: 'Elephanta Caves', tags: {} }, 75);
vm2({ name: 'Ranthambore National Park', tags: {} }, 180);
vm2({ name: 'Chittorgarh', tags: {} }, 120);
vm2({ name: 'Something', tags: {} }, 50);

/* ---------- PLANNER.orderStops ---------- */
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const randomMatrix = (n, asym = 0) => {
  const pts = Array.from({ length: n + 1 }, () => [rnd() * 60, rnd() * 60]);
  return pts.map((a, i) => pts.map((b, j) => (i === j ? 0 : Math.hypot(a[0] - b[0], a[1] - b[1]) * (1 + asym * rnd()))));
};
const nn = (M, loop) => { const left = Array.from({ length: M.length - 1 }, (_, i) => i + 1), out = []; let cur = 0; while (left.length) { let bi = 0; left.forEach((x, k) => { if (M[cur][x] < M[cur][left[bi]]) bi = k; }); cur = left.splice(bi, 1)[0]; out.push(cur); } return out; };
const perms = a => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])));
let worse = 0, valid = true;
for (let t = 0; t < 60; t++) {
  const n = 3 + Math.floor(rnd() * 20), M = randomMatrix(n, t % 2 ? 0.3 : 0), loop = t % 3 !== 0;
  const o = P.orderStops(M, { loop });
  if (o.length !== n || new Set(o).size !== n || o.some(x => x < 1 || x > n)) valid = false;
  if (P.tourMinutes(M, o, loop) > P.tourMinutes(M, nn(M, loop), loop) + 1e-9) worse++;
}
ok(valid, 'orderStops returns each stop once');
eq(worse, 0, 'orderStops never worse than nearest neighbour (60 random matrices)');
for (const n of [4, 5, 7, 8]) {
  const M = randomMatrix(n);
  const best = Math.min(...perms(Array.from({ length: n }, (_, i) => i + 1)).map(p => P.tourMinutes(M, p, true)));
  const got = P.tourMinutes(M, P.orderStops(M), true);
  ok(n <= 6 ? Math.abs(got - best) < 1e-9 : got <= best * 1.05 + 1e-9, `orderStops optimal on ${n} stops`, `${got} vs ${best}`);
}
{
  // a line: base at 0, stops at 1..4 km; the loop goes out and back
  const xs = [0, 3, 1, 4, 2], M = xs.map(a => xs.map(b => Math.abs(a - b)));
  eq(P.tourMinutes(M, P.orderStops(M), true), 8, 'orderStops on a line (loop)');
  eq(P.orderStops(M, { loop: false }), [2, 4, 1, 3], 'orderStops on a line (one way)');
  eq(P.orderStops(M, { fixedFirst: true })[0], 1, 'orderStops fixedFirst');
  eq(P.orderStops([[0]]), [], 'orderStops: no stops');
  eq(P.orderStops(M), P.orderStops(M), 'orderStops deterministic');
}

/* ---------- PLANNER.splitDays ---------- */
const dayCost = (M, dw, g) => P.dayCost(M, dw, g);
{
  // 15 stops in three areas, 3 equal days
  seed = 99;
  const areas = [[10, 10], [-12, 8], [3, -14]];
  const pts = [[0, 0], ...Array.from({ length: 15 }, (_, i) => { const a = areas[i % 3]; return [a[0] + rnd() * 4, a[1] + rnd() * 4]; })];
  const M = pts.map(a => pts.map(b => Math.hypot(a[0] - b[0], a[1] - b[1]) * 2));   // minutes
  const dwell = Array.from({ length: 15 }, (_, i) => [40, 60, 50, 70, 45][i % 5]);
  const items = dwell.map((_, i) => i);
  const g = P.splitDays(items, { days: 3, budgets: [420, 420, 420], matrix: M, dwell });
  eq(g.flat().sort((a, b) => a - b), items, 'splitDays: every stop placed once');
  ok(g.every(d => d.length), 'splitDays: no empty day');
  ok(g.every((d, i) => dayCost(M, dwell, d) <= 420), 'splitDays: budgets respected', JSON.stringify(g.map(d => Math.round(dayCost(M, dwell, d)))));
  ok(Math.max(...g.map(d => d.length)) - Math.min(...g.map(d => d.length)) <= 3, 'splitDays: balanced counts', JSON.stringify(g));
  ok(g.every(d => new Set(d.map(i => i % 3)).size === 1), 'splitDays: one area per day', JSON.stringify(g));
  eq(P.splitDays(items, { days: 3, budgets: [420, 420, 420], matrix: M, dwell }), g, 'splitDays: deterministic');
  // an arrival day with little time, a day with none
  const g2 = P.splitDays(items.slice(0, 6), { days: 3, budgets: [150, 420, 0], matrix: M, dwell });
  eq(g2[2], [], 'splitDays: no stops on a 0-minute day');
  ok(g2[0].length >= 1 && g2[0].length < g2[1].length && dayCost(M, dwell, g2[0]) <= 150 && dayCost(M, dwell, g2[1]) <= 420, 'splitDays: small arrival day stays small', JSON.stringify(g2.map(d => [d, Math.round(dayCost(M, dwell, d))])));
  // pinned stops stay; free stops join the closest day
  const fixed = Array(15).fill(null); fixed[0] = 0; fixed[1] = 1;   // stop 0 is area 0, stop 1 is area 1
  const g3 = P.splitDays(items.slice(0, 6), { days: 2, budgets: [420, 420], matrix: M, dwell, fixed });
  ok(g3[0].includes(0) && g3[1].includes(1), 'splitDays: pinned stops stay', JSON.stringify(g3));
  ok(g3[0].includes(3) && g3[1].includes(4), 'splitDays: free stops go to the closest day', JSON.stringify(g3));
  eq(P.splitDays([], { days: 2, budgets: [420, 420], matrix: [[0]], dwell: [] }), [[], []], 'splitDays: nothing to split');
}
{
  // many random cases: no empty day when there are enough stops, deterministic
  let emptyDay = 0, nondet = 0;
  seed = 7;
  for (let t = 0; t < 25; t++) {
    const n = 4 + Math.floor(rnd() * 14), days = 2 + Math.floor(rnd() * 3), M = randomMatrix(n);
    const dwell = Array.from({ length: n }, () => 30 + Math.floor(rnd() * 90)), items = dwell.map((_, i) => i);
    const opts = { days, budgets: Array(days).fill(420), matrix: M, dwell };
    const g = P.splitDays(items, opts);
    if (n >= days && g.some(d => !d.length)) emptyDay++;
    if (!same(g, P.splitDays(items, opts))) nondet++;
  }
  eq([emptyDay, nondet], [0, 0], 'splitDays: random cases have no empty day and are deterministic');
}

/* ---------- PLANNER.schedule ---------- */
{
  const s = P.schedule([1, 2, 3], { startMin: 540, legs: [30, 20, 15], dwell: [120, 60, 40], date: MON,
    hours: [P.openState('Mo-Su 09:00-17:00', MON), 'Tu-Su 09:30-17:30; Mo off', null] });
  eq(s[0], { arrive: 570, depart: 690, wait: 0, warn: '', lunchBefore: false }, 'schedule: first stop');
  eq(s[1].warn, 'Closed on Mondays', 'schedule: closed day warning');
  eq([s[1].arrive, s[2].arrive, s[2].lunchBefore], [710, 830, true], 'schedule: lunch the first time the clock passes 1 pm');
  const early = P.schedule([1], { startMin: 480, legs: [10], dwell: [60], hours: [P.openState('10:00-18:00', MON)] });
  eq([early[0].wait, early[0].warn], [110, 'Opens at 10 am'], 'schedule: arrives before opening');
  const late = P.schedule([1], { startMin: 1080, legs: [30], dwell: [60], hours: [P.openState('10:00-18:00', MON)] });
  ok(/Closed by 6 pm/.test(late[0].warn), 'schedule: arrives after closing', late[0].warn);
  const tight = P.schedule([1], { startMin: 960, legs: [10], dwell: [90], hours: [P.openState('10:00-17:00', MON)] });
  ok(/Closes at 5 pm/.test(tight[0].warn), 'schedule: closes during the visit', tight[0].warn);
  const unknown = P.schedule([1], { legs: [10], dwell: [60], hours: [P.openState('by appointment', MON)] });
  eq(unknown[0].warn, '', 'schedule: unknown hours are not flagged');
  const lunch = P.schedule([1, 2], { startMin: 720, legs: [30, 30], dwell: [60, 60] });
  eq([lunch[0].arrive, lunch[1].arrive, lunch[1].lunchBefore], [750, 885, true], 'schedule: one 45-min lunch gap');
}

/* ---------- PLANNER.popularityScore ---------- */
eq(P.popularityScore(0), 0, 'popularity: none');
eq(P.popularityScore(250), 0, 'popularity: below 300');
ok(Math.abs(P.popularityScore(2000) - 1) < 0.4, 'popularity: 2k ~ +1', P.popularityScore(2000));
ok(Math.abs(P.popularityScore(60000) - 3.5) < 0.3, 'popularity: 60k ~ +3.5', P.popularityScore(60000));
eq(P.popularityScore(1e7), 4, 'popularity: capped at 4');
{ let mono = true, prev = -1; for (let v = 0; v < 2e6; v = v * 1.3 + 50) { const s = P.popularityScore(v); if (s < prev) mono = false; prev = s; } ok(mono, 'popularity: monotonic'); }
ok(9 + P.popularityScore(800) < 8 + P.popularityScore(40000), 'popularity: a famous fort beats a little-known dam');

/* ---------- choosing sights for the days (straight-line matrix: the API stub has no osrmMatrix) ---------- */
{
  const base = { lat: 26.9124, lon: 75.7873 };   // Jaipur
  const place = (name, lat, lon, extra = {}) => ({ key: 'see:' + name, name, lat, lon, tags: {}, sub: 'attraction', ...extra });
  const cands = [
    place('Amber Fort', 26.9855, 75.8513), place('Hawa Mahal', 26.9239, 75.8267), place('City Palace', 26.9258, 75.8237),
    place('Jantar Mantar', 26.9248, 75.8246), place('Abhaneri Stepwell', 27.0074, 76.6069), place('Jal Mahal', 26.9535, 75.8463),
    place('Nahargarh Fort', 26.9373, 75.8155), place('Albert Hall Museum', 26.9117, 75.8195), place('Galta Ji', 26.9165, 75.8582),
    place('Bhangarh Fort', 27.0967, 76.2861), place('Sambhar Lake', 26.9690, 75.1800), place('Birla Mandir', 26.8921, 75.8155, { tags: { amenity: 'place_of_worship' } }),
  ].map((p, i) => ({ p, rank: 20 - i }));
  const run = async () => {
    const budgets = A.dayBudgets(3, 'balanced', 0);
    const days = await A.chooseSights(cands, base, budgets, 'balanced', []);
    const names = days.flat().map(x => x.p.name);
    ok(days.length === 3 && days.every(d => d.length), 'chooseSights: three non-empty days', JSON.stringify(days.map(d => d.map(x => x.p.name))));
    ok(names.includes('Amber Fort') && names.includes('Jal Mahal'), 'chooseSights: keeps the top-ranked sights', JSON.stringify(names));
    ok(!names.includes('Abhaneri Stepwell') || names.length >= 8, 'chooseSights: a 90 km sight only when the days have room');
    ok(days.flat().every(x => x.dwell > 0), 'chooseSights: every stop has a dwell time');
    const relaxed = (await A.chooseSights(cands, base, A.dayBudgets(3, 'relaxed', 0), 'relaxed', [])).flat().length;
    const packed = (await A.chooseSights(cands, base, A.dayBudgets(3, 'packed', 0), 'packed', [])).flat().length;
    ok(relaxed < packed, 'chooseSights: relaxed keeps fewer sights than packed', `${relaxed} vs ${packed}`);
    const longDrive = await A.chooseSights(cands, base, A.dayBudgets(3, 'balanced', 500), 'balanced', []);
    eq(longDrive[0].length, 0, 'chooseSights: no sights on a day used up by an 8 h drive');
    const town = place('Ajmer town', 26.4499, 74.6399); town._dwell = 150;
    ok((await A.chooseSights(cands, base, budgets, 'balanced', [town])).flat().some(x => x.p === town), 'chooseSights: must-keep towns stay');
    eq(A.wikiTitleOf({ tags: { wikipedia: 'en:Amber Fort' } }), 'Amber Fort', 'wiki title from the wikipedia tag');
    eq(A.wikiTitleOf({ tags: {}, url: 'https://en.wikipedia.org/wiki/Jal_Mahal' }), 'Jal Mahal', 'wiki title from the url');
    eq(await A.pageViews([{ p: { wiki: 'Amber Fort' } }]), {}, 'pageViews: no API, no views, no wait');
    // fixed days stay and keep their order; free stops go to the closest day
    const M = [[0, 10, 10, 60, 62], [10, 0, 5, 60, 60], [10, 5, 0, 60, 60], [60, 60, 60, 0, 4], [62, 60, 60, 4, 0]];
    const g = A.arrangeDays(M, [60, 60, 60, 60], [420, 420], [2, 1, null, null]);
    ok(g[1].includes(0) && g[0].includes(1), 'arrangeDays: pinned days stay', JSON.stringify(g));
  };
  await run();
}

/* ---------- popularity-led ranking ---------- */
{
  const R = o => P.sightRank(o);
  ok(R({ views: 11000, score: 8, km: 11 }) > R({ views: 300, score: 9, km: 20 }), 'sightRank: a famous fort beats a better-documented reservoir');
  ok(R({ views: 5000, score: 3 }) > R({ views: 1200, score: 10 }), 'sightRank: views lead, the pack score is not popularity');
  ok(R({ views: 2000, score: 9 }) > R({ views: 2000, score: 6 }), 'sightRank: pack score breaks ties');
  ok(R({ score: 9 }) > R({ score: 6 }) && R({ score: 6 }) > R({ score: 2 }), 'sightRank: no views, the pack score orders');
  ok(R({ views: 8, score: 5 }) < R({ score: 5 }), 'sightRank: almost no readers (a draft article) sinks below an unknown');
  ok(R({ views: 3000, km: 35 }) < R({ views: 3000, km: 5 }), 'sightRank: far costs');
  eq(R({ views: 3000, km: 3 }), R({ views: 3000, km: 8 }), 'sightRank: no distance cost inside 8 km');
  ok(R({ views: 1000, liked: true }) > R({ views: 4000, liked: false }), 'sightRank: an interest the traveller named moves a sight up');
  eq(R({ views: 1000, liked: null }), R({ views: 1000 }), 'sightRank: no interests, no change');

  const to = { name: 'Jaipur', city: 'Jaipur', lat: 26.9155, lon: 75.819 };
  const pl = (name, lat, lon, extra = {}) => ({ key: 'see:' + name, name, lat, lon, tags: {}, sub: 'attraction', ...extra });
  const { cands, add } = A.candidateList(to);
  add(pl('Neota Dam', 26.75, 75.85, { wiki: 'Neota Dam', sub: 'dam' }), null, 9, 'pack');
  add(pl('Hawa Mahal', 26.9239, 75.8267, { wiki: 'Hawa Mahal' }), null, 10, 'pack');
  add(pl('Amber Fort', 26.9855, 75.8513, { wiki: 'Amber Fort' }), null, 8, 'pack');
  add(pl('Jal Mahal', 26.9535, 75.8463, { wiki: 'Jal Mahal' }), null, 7, 'pack');
  add(pl('World Trade Park, Jaipur', 26.85, 75.80, { wiki: 'World Trade Park, Jaipur', blurb: 'World Trade Park is a shopping mall in Malviya Nagar.' }), null, 6, 'pack');
  add(pl('Sheesh Mahal', 26.9859, 75.8507), null, 5, 'pack');
  add(pl('Panna Meena ka Kund', 26.9878, 75.8569), null, 7, 'pack');
  eq(add(pl('Jaipur City Palace', 26.9258, 75.8237), null, 3, 'pack') && add(pl('City Palace', 26.9259, 75.8238), null, 3, 'pack'), false, 'candidates: "Jaipur City Palace" and "City Palace" are one place');
  eq(add(pl('Hawa Mahal', 26.9240, 75.8268), null, 2, 'osm'), false, 'candidates: the same place from a second source is not added');
  await A.rankSights(cands, to, [], { 'Neota Dam': 168, 'Hawa Mahal': 14874, 'Amber Fort': 11274, 'Jal Mahal': 7558, 'World Trade Park, Jaipur': 2650 });
  const order = cands.map(c => c.p.name);
  eq(order.slice(0, 3), ['Hawa Mahal', 'Amber Fort', 'Jal Mahal'], 'rankSights: the famous three lead');
  ok(order.indexOf('Neota Dam') > order.indexOf('Panna Meena ka Kund'), 'rankSights: a little-read dam falls below a known sight with no article', JSON.stringify(order));
  ok(order.indexOf('World Trade Park, Jaipur') === order.length - 1, 'rankSights: a shopping mall is not a sight', JSON.stringify(order));
  ok(cands.every(c => Number.isFinite(c.rank) && 'views' in c && 'km' in c), 'rankSights: every candidate carries its rank parts');
  {
    const g = A.candidateList({ name: 'Dona Paula', city: 'Dona Paula', lat: 15.458, lon: 73.804 });
    g.add(pl('Fort Aguada', 15.492, 73.773, { wiki: 'Fort Aguada', sub: 'fort' }), null, 9, 'pack');
    g.add(pl('Sinquerim Fort', 15.495, 73.776, { wiki: 'Aguada Fort', sub: 'fort' }), null, 3, 'pack');
    g.add(pl('Dona paula', 15.455, 73.805, { wiki: 'Dona Paula', sub: 'artwork', tags: { tourism: 'artwork' } }), null, 5, 'pack');
    await A.rankSights(g.cands, { name: 'Dona Paula', city: 'Dona Paula', state: 'Goa', lat: 15.458, lon: 73.804 }, [], { 'Fort Aguada': 2035, 'Aguada Fort': 2035, 'Dona Paula': 18881 });
    ok(g.cands.find(c => c.p.name === 'Sinquerim Fort').drop && !g.cands.find(c => c.p.name === 'Fort Aguada').drop, 'rankSights: two entries reaching one article are one place');
    eq(g.cands.find(c => c.p.name === 'Dona paula').views, null, 'rankSights: a stop linked to the town\'s own article does not take its readers');
  }
  {
    const ag = A.candidateList({ name: 'Agra', lat: 27.175, lon: 78.01 });
    ag.add({ key: 'see:wp83265927', name: 'Tomb of Sirhindi Begum', lat: 27.1765, lon: 78.0436, tags: {}, sub: 'fort', notable: true, wiki: 'Tomb of Sirhindi Begum' }, null, 5, 'pack');
    ok(ag.add(pl('Taj Mahal', 27.175, 78.04208, { wiki: 'Taj Mahal', notable: true, tags: { historic: 'tomb' } }), null, 7, 'pack'), 'candidates: two articles 200 m apart are two places (the Taj Mahal stays)');
  }
  // no page views at all (offline): the pack order stands
  const off = A.candidateList(to);
  off.add(pl('A', 26.92, 75.82), null, 9, 'pack'); off.add(pl('B', 26.93, 75.83), null, 5, 'pack'); off.add(pl('C', 26.94, 75.84), null, 7, 'pack');
  await A.rankSights(off.cands, to, [], {});
  eq(off.cands.map(c => c.p.name), ['A', 'C', 'B'], 'rankSights: without views the pack score orders');
  // a small pilgrimage town: few articles, little traffic; nothing is dropped by the popularity step
  const pp = A.candidateList({ name: 'Pandharpur', lat: 17.6792, lon: 75.3311 });
  ['Vitthal Rukmini Mandir', 'Pundalik Temple', 'ISKCON Pandharpur', 'Gajanan Maharaj Mandir'].forEach((n, i) => pp.add(pl(n, 17.678 + i * 0.004, 75.33, { sub: 'place_of_worship', wiki: i ? null : 'Vithoba Temple, Pandharpur' }), null, 6 - i, 'pack'));
  await A.rankSights(pp.cands, { lat: 17.6792, lon: 75.3311 }, [], { 'Vithoba Temple, Pandharpur': 2100 });
  eq([pp.cands.length, pp.cands[0].p.name], [4, 'Vitthal Rukmini Mandir'], 'rankSights: a small town keeps every sight, its best known first');
  // interests
  const it = A.candidateList(to);
  it.add(pl('Birla Mandir', 26.892, 75.815, { sub: 'place_of_worship', wiki: 'Birla Mandir, Jaipur' }), null, 4, 'pack');
  it.add(pl('Nahargarh Fort', 26.937, 75.815, { sub: 'fort', wiki: 'Nahargarh Fort' }), null, 8, 'pack');
  await A.rankSights(it.cands, to, ['spiritual'], { 'Birla Mandir, Jaipur': 1840, 'Nahargarh Fort': 3041 });
  eq(it.cands[0].p.name, 'Birla Mandir', 'rankSights: "temples" lifts a temple over a fort');

  eq(A.displayName({ tags: { name: 'Lake Palace', 'name:en': 'Lake Palace' }, name0: 'Jal Mahal', wiki: 'Jal Mahal' }), 'Jal Mahal', 'displayName: the name the article uses, not a translated label');
  eq(A.displayName({ tags: { name: 'Albert Hall', 'name:en': 'Albert Hall' }, name0: 'एल्बर्ट हॉल', wiki: 'Albert Hall Museum' }), null, 'displayName: a name in another script is not used');
  eq(A.displayName({ tags: { name: 'Hawa Mahal' }, wiki: 'Hawa Mahal' }), null, 'displayName: nothing to change');
}

/* ---------- chooseSights fills the days ---------- */
{
  const base = { lat: 10.087, lon: 77.06 };
  const pl = (name, lat, lon, sub = 'attraction', rank = 5) => ({ p: { key: 'see:' + name, name, lat, lon, tags: {}, sub }, rank });
  // eight 40-minute stops close to town and one 3-hour park: two packed days hold them all
  const cands = Array.from({ length: 8 }, (_, i) => pl('Temple ' + i, 10.087 + (i % 4) * 0.01, 77.06 + Math.floor(i / 4) * 0.01, 'place_of_worship', 10 - i * 0.2))
    .concat([pl('Big National Park', 10.16, 77.02, 'park', 9.9)]);
  const days = await A.chooseSights(cands, base, [540, 540], 'packed', []);
  eq(days.flat().length, 9, 'chooseSights: two packed days hold eight short stops and a long park', JSON.stringify(days.map(d => d.map(x => x.p.name))));
  ok(days.flat().some(x => x.p.name === 'Big National Park' && x.dwell === 180), 'chooseSights: the park keeps its full visit time');
  // balanced: at most four stops a day (these temples are a km apart, so no fifth)
  const bal = await A.chooseSights(cands, base, [420, 420], 'balanced', []);
  ok(bal.every(d => d.length <= 4) && bal.flat().length === 8, 'chooseSights: balanced days hold at most four stops', JSON.stringify(bal.map(d => d.map(x => x.p.name))));
  ok(bal.flat().some(x => x.p.name === 'Temple 0') && bal.flat().some(x => x.p.name === 'Temple 1'), 'chooseSights: the cap keeps the better-known stops');
  const rel = await A.chooseSights(cands, base, [300, 300], 'relaxed', []);
  ok(rel.every(d => d.length <= 3), 'chooseSights: relaxed days hold at most three stops', JSON.stringify(rel.map(d => d.length)));
  // five short stops within 300 m (Old Goa's churches): one more than the cap fits on their day
  const cluster = Array.from({ length: 5 }, (_, i) => pl('Church ' + i, 10.087 + i * 0.0006, 77.06, 'place_of_worship', 9 - i * 0.1));
  const one = await A.chooseSights(cluster, base, [420], 'balanced', []);
  eq(one[0].length, 5, 'chooseSights: a fifth stop when two short stops stand side by side');
  // fillers: a little-known stop is not added just because there is time left; the day stays light
  const filler = [pl('Famous Fort', 10.09, 77.06, 'fort', 11), pl('Big Museum', 10.095, 77.065, 'museum', 9.5), pl('Minor Shrine', 10.091, 77.061, 'place_of_worship', 4.2), pl('Tiny Memorial', 10.092, 77.062, 'memorial', 4)];
  const fd = await A.chooseSights(filler, base, [420], 'balanced', []);
  eq(fd[0].map(x => x.p.name).sort(), ['Big Museum', 'Famous Fort'], 'chooseSights: fillers below 35% of the best sight stay out');
  // a stop the traveller added stays on its day through a re-plan, and keeps its mark
  const mine = { p: { key: 'see:mine', name: 'Jaigarh Fort', lat: 10.1, lon: 77.07, tags: {}, sub: 'fort' }, day: 2, user: true };
  const kept = await A.chooseSights(cands, base, [420, 420], 'balanced', [mine]);
  ok(kept[1].some(x => x.p.key === 'see:mine' && x.user), 'chooseSights: a user stop keeps its day', JSON.stringify(kept.map(d => d.map(x => x.p.name))));
  // islands and summits: the matrix says how they are reached
  const savedApi = ctx.API;
  const isl = [pl('Famous Fort', 10.09, 77.06, 'fort', 11), pl('Ross Island', 10.1, 77.08, 'attraction', 10), pl('Village Island', 10.12, 77.1, 'attraction', 9),
    pl('Stok La Pass', 10.13, 77.03, 'attraction', 10.5), pl('Far Beach', 10.4, 77.4, 'beach', 10.4)];
  isl[1].views = 9000; isl[2].views = 5000; isl[3].views = 3000; isl[4].views = 9000;
  ctx.API = { osrmMatrix: async pts => {
    const n = pts.length, dur = pts.map((a, i) => pts.map((b, j) => (i === j ? 0 : 20))), dist = pts.map((a, i) => pts.map((b, j) => (i === j ? 0 : 5)));
    dist[0][2] = dist[2][0] = 1;   // Ross Island: the road ends at the jetty, short of the crossing
    dist[0][3] = dist[3][0] = 30;   // the village island is driven onto: the land you are on, not a boat trip
    dur[0][5] = dur[5][0] = 2000;   // across the sea
    const snap = pts.map((_, i) => (i === 4 ? 4000 : 10));   // the pass: no road within 4 km
    return { dur, dist, none: pts.map(() => pts.map(() => false)), snap };
  } };
  const id = await A.chooseSights(isl, base, [420, 420], 'balanced', []);
  const names = id.flat().map(x => x.p.name);
  ok(names.includes('Ross Island') && id.flat().find(x => x.p.name === 'Ross Island').dwell === 240 && id.flat().find(x => x.p.name === 'Ross Island').note === 'By boat', 'chooseSights: a popular island is a half-day boat trip', JSON.stringify(id));
  ok(!names.includes('Village Island'), 'chooseSights: an island reached by road for 30 km is land, not a stop');
  ok(!names.includes('Stok La Pass'), 'chooseSights: a pass with no road near is a trek, not a stop');
  ok(!names.includes('Far Beach'), 'chooseSights: a beach across the sea is not a day stop');
  // after a 5-hour flight the arrival day is short: no half-day boat trip on it
  const arr = await A.chooseSights(isl, base, A.dayBudgets(3, 'balanced', 285), 'balanced', []);
  ok(!arr[0].some(x => x.dwell >= 180) && arr.flat().some(x => x.p.name === 'Ross Island'), 'chooseSights: the boat trip waits for a full day', JSON.stringify(arr.map(d => d.map(x => x.p.name))));
  ctx.API = savedApi;
}

/* ---------- cold start: a slow page-view lookup is waited for while the top candidates have no numbers ---------- */
{
  const savedApi = ctx.API, W = A.PV_WAIT, saved = { ...W };
  W.cap = 150; W.hard = 2500;
  const to = { name: 'Jaipur', city: 'Jaipur', lat: 26.9155, lon: 75.819 };
  const make = () => {
    const L = A.candidateList(to);
    const pl = (name, lat, lon, wiki, base) => L.add({ key: 'see:' + name, name, lat, lon, tags: {}, sub: 'attraction', wiki }, null, base, 'pack');
    pl('Jawahar Circle', 26.84, 75.80, 'Jawahar Circle', 9.5); pl('Anokhi Museum', 26.99, 75.85, 'Anokhi Museum of Hand Printing', 9.4);
    pl('Hawa Mahal', 26.9239, 75.8267, 'Hawa Mahal', 9); pl('Amber Fort', 26.9855, 75.8513, 'Amber Fort', 8); pl('Jal Mahal', 26.9535, 75.8463, 'Jal Mahal', 7);
    return L.cands;
  };
  const V = { 'Hawa Mahal': 12379, 'Amber Fort': 10826, 'Jal Mahal': 6177, 'Jawahar Circle': 528, 'Anokhi Museum of Hand Printing': 70 };
  const calls = [];
  // the famous titles arrive after 600 ms, the obscure ones at once
  ctx.API = { pageviews: (titles, project, onProgress) => { calls.push(titles.slice()); onProgress?.({ 'Jawahar Circle': 528 });
    return new Promise(r => setTimeout(() => r(Object.fromEntries(titles.filter(t => V[t] != null).map(t => [t, V[t]]))), 600)); } };
  const t0 = Date.now();
  const c1 = await A.rankSights(make(), to, []);
  ok(Date.now() - t0 >= 550, 'cold start: the plan waits past the soft cap while the top sights have no views', `${Date.now() - t0} ms`);
  eq(c1.slice(0, 3).map(c => c.p.name), ['Hawa Mahal', 'Amber Fort', 'Jal Mahal'], 'cold start: the famous sights lead once their views arrive');
  eq(calls[0].slice(0, 3).filter(t => t !== 'Jaipur'), ['Jawahar Circle', 'Anokhi Museum of Hand Printing'].slice(0, calls[0].slice(0, 3).filter(t => t !== 'Jaipur').length), 'cold start: the lookup goes in pack-score order');
  // a lookup that never answers: the hard limit ends the wait and the pack order stands
  ctx.API = { pageviews: () => new Promise(() => {}) };
  const t1 = Date.now();
  const c2 = await A.rankSights(make(), to, []);
  ok(Date.now() - t1 >= 2400 && Date.now() - t1 < 4000, 'cold start: never waits past the hard limit', `${Date.now() - t1} ms`);
  eq(c2[0].p.name, 'Jawahar Circle', 'cold start: no answer at all, the pack order stands');
  Object.assign(W, saved); ctx.API = savedApi;
}

/* ---------- sight quality: hotels, bridges, gates, islands; beaches ---------- */
{
  const pen = (name, tags = {}, views = null) => A.sightPenalty({ p: { name, tags, sub: 'attraction' }, views });
  ok(pen('Taj Fort Aguada Resort') <= -8, 'sightPenalty: a resort is not a sight');
  ok(pen('Atal Setu') < 0 && pen('Ponte Conde de Linhares') < 0, 'sightPenalty: bridges sink');
  eq(pen('Howrah Bridge', {}, 120000), 0, 'sightPenalty: a famous bridge keeps its place');
  ok(pen('Gate of St. Paul\'s College') <= -8 && pen('Pelourinho Novo') < 0, 'sightPenalty: gates and pillories sink');
  eq(pen('India Gate', {}, 200000), 0, 'sightPenalty: India Gate stays');
  ok(pen('Chorão (island)', { place: 'island' }, 273) <= -8, 'sightPenalty: a village island few read about');
  ok(pen('Diocese of Port Blair') <= -8 && pen('Sar Pass Trek') <= -8, 'sightPenalty: a diocese and a trek are not stops');
  eq(pen('Amber Fort', { tourism: 'viewpoint' }, 11000), 0, 'sightPenalty: a real sight is untouched');
  // a beach coast: one beach per two days
  const base = { lat: 15.5, lon: 73.8 };
  const c = (name, sub, rank) => ({ p: { key: name, name, lat: 15.5 + rank * 0.001, lon: 73.8, tags: sub === 'beach' ? { natural: 'beach' } : {}, sub }, rank });
  const list = [c('Basilica', 'church', 12), c('Fort', 'fort', 11), c('Museum', 'museum', 10.5), c('Church 2', 'church', 10), c('Church 3', 'church', 9.8), c('Temple', 'temple', 9.5),
    c('Baga Beach', 'beach', 7), c('Calangute Beach', 'beach', 7.5), c('Anjuna Beach', 'beach', 6.5), c('Colva Beach', 'beach', 6)];
  const q = A.beachQuota(list, base, 4);
  ok(q.slice(0, 6).filter(x => x.p.sub === 'beach').length >= 2 && q.find(x => x.p.name === 'Calangute Beach').quota, 'beachQuota: two beaches move up for four days', JSON.stringify(q.map(x => x.p.name)));
  eq(A.beachQuota(list.slice(0, 8), base, 4).map(x => x.p.name), list.slice(0, 8).map(x => x.p.name), 'beachQuota: fewer than four beaches, no change');
}

/* ---------- nearby search results ---------- */
{
  const topic = { id: 'pharmacy', label: 'Pharmacy', terms: ['pharmacy', 'chemist', 'medical store'] };
  const r = (name, dist, lat, named = true) => ({ name, dist, lat, lon: 75.8, tags: named ? { name } : {} });
  const got = A.nearbyList([r('Pharmacy', 1.4, 26.9, false), r('Pharmacy', 1.41, 26.9003, false), r('Pharmacy', 1.45, 26.9006, false), r('Apollo Pharmacy', 2.1, 26.95),
    r('Pharmacy', 0.9, 26.88, false), r('Wellness Forever', 0.5, 26.87), r('MedPlus', 3, 26.97), r('Pharmacy', 3.2, 26.99, false), r('Jan Aushadhi', 2.5, 26.96), r('Pharmacy', 4, 27.01, false)], topic);
  eq(got.map(p => p.dist), got.map(p => p.dist).slice().sort((a, b) => a - b), 'nearby: sorted by distance');
  ok(got.length <= 6 && got.filter(p => p.name === 'Pharmacy' && Math.abs(p.lat - 26.9) < 0.002).length === 1, 'nearby: nameless rows within 100 m collapse', JSON.stringify(got));
  ok(['Wellness Forever', 'Apollo Pharmacy', 'MedPlus', 'Jan Aushadhi'].every(n => got.some(p => p.name === n)), 'nearby: named places preferred');
}

/* ---------- PLANNER.kindOf ---------- */
{
  const k = (p, id) => eq(P.kindOf(p).id, id, `kindOf: ${p.name || p.place?.name}`);
  k({ name: 'Amber Fort', tags: { tourism: 'viewpoint' } }, 'fort');
  eq(P.kindOf({ name: 'Amber Fort', tags: { tourism: 'viewpoint' } }).label, 'Fort', 'kindOf: label');
  k({ name: 'Hawa Mahal', tags: { historic: 'monument' } }, 'palace');
  k({ name: 'Basilica of Bom Jesus', tags: { tourism: 'attraction' } }, 'church');
  k({ name: 'Some Chapel Road Shrine', tags: { amenity: 'place_of_worship', religion: 'christian' } }, 'church');
  k({ name: 'St. Mary', tags: { amenity: 'place_of_worship', religion: 'christian' } }, 'church');
  k({ name: 'Thiksey Gompa', tags: {} }, 'monastery');
  k({ name: 'Baga Beach', tags: { natural: 'beach' } }, 'beach');
  k({ name: 'Fort Kochi Beach', tags: { natural: 'beach' } }, 'beach');
  k({ name: 'Cellular Jail', tags: { historic: 'monument' } }, 'memorial');
  k({ name: 'Ross Island', tags: {} }, 'island');
  k({ name: 'Jantar Mantar', tags: {} }, 'attraction');
  eq(P.kindOf({ name: 'Taj Mahal', tags: { tourism: 'attraction', historic: 'tomb' } }).label, 'Tomb', 'kindOf: the Taj Mahal is a tomb (a precise tag beats the name)');
  k({ key: 'x', day: 1, place: { name: 'Pangong Tso', tags: {} } }, 'lake');
  vm2({ name: 'Cellular Jail', tags: { historic: 'monument' } }, 90);
  vm2({ name: 'Mini Zoo', tags: { tourism: 'zoo' } }, 60);
  vm2({ name: 'Aguada Lighthouse', tags: { man_made: 'lighthouse' } }, 40);
  vm2({ name: 'Se Cathedral', tags: { amenity: 'place_of_worship' } }, 40);
  vm2({ name: 'Ross Island', tags: {} }, 240);
  vm2({ name: 'Thiksey Gompa', tags: { amenity: 'place_of_worship' } }, 45);
  vm2({ name: 'Shanti Stupa', tags: { amenity: 'place_of_worship' } }, 30);
  vm2({ name: 'Khardung La', tags: {} }, 30);
  vm2({ name: 'Eiffel Tower', tags: { tourism: 'attraction', man_made: 'tower' } }, 90);
  vm2({ name: 'Clock Tower', tags: { historic: 'monument' } }, 30);
  vm2({ name: 'Stok La Pass 4846m', tags: {} }, 30);
  vm2({ name: 'Pangong Tso', tags: { natural: 'water' } }, 45);
}

/* ---------- PLANNER.splitDays: a stop cap per day ---------- */
{
  const pts = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [1 + (i % 2) * 0.2, i * 0.1])];
  const M = pts.map(a => pts.map(b => Math.hypot(a[0] - b[0], a[1] - b[1]) * 10));
  const items = pts.slice(1).map((_, i) => i), dwell = items.map(() => 30);
  const g = P.splitDays(items, { days: 2, budgets: [420, 420], matrix: M, dwell, maxStops: 4 });
  ok(g.every(d => d.length <= 4) && g.flat().length === 8, 'splitDays: maxStops spreads a tight cluster', JSON.stringify(g));
}

/* ---------- an interest phrase that names a place is a trip there ---------- */
withTrip(() => {
  for (const t of ['more beaches', 'add temples', 'I like forts', 'make it relaxed', 'more museums please', 'Jaipur forts', 'fewer temples']) eq(kind(t), 'retune', `retune the current trip: ${t}`);
  for (const [t, to] of [['Goa beaches', 'Goa'], ['beaches in Goa', 'Goa'], ['forts in Rajasthan', 'Rajasthan'], ['Rishikesh spiritual trip', 'Rishikesh'], ['Kerala nature', 'Kerala']]) {
    const p = parse(t); eq([A.classify(t, p), p.to], ['plan', to], `a new trip, not a retune: ${t}`);
  }
  ok(kind('which temples should I see?') !== 'plan', 'a question about temples is not a destination');
});
{ const p = parse('Goa beaches'); eq([A.classify('Goa beaches', p), p.to, p.interests], ['plan', 'Goa', ['beaches']], 'no trip open: "Goa beaches" plans Goa with beaches'); }

/* ---------- states and regions: ask where to stay ---------- */
{
  const REG = {
    goa: { name: 'Goa', kind: 'state', lat: 15.48, lon: 73.9, places: [
      { n: 'Ponda', la: 15.40, lo: 74.0, st: 'Goa', d: 'Ponda may refer to:', s: 16.7 },
      { n: 'Panaji', la: 15.49, lo: 73.83, st: 'Goa', d: 'Panaji, also known as Panjim, is the capital of the Indian state of Goa. It was previously…', s: 15.1 },
      { n: 'Calangute', la: 15.54, lo: 73.76, st: 'Goa', d: 'Calangute is a town in North Goa. It is famous for its beach.', s: 13.5 }] },
    mysore: { name: 'Mysore', kind: 'district', lat: 12.3, lon: 76.6, places: [{ n: 'Hunsur', la: 12.3, lo: 76.3, st: 'Karnataka', s: 10 }] },
    coorg: { name: 'Kodagu', kind: 'region', lat: 12.45, lon: 75.84, places: [{ n: 'Madikeri', la: 12.42, lo: 75.74, st: 'Karnataka', s: 15 }] },
  };
  const TOWNS = { mysore: [{ name: 'Mysuru', exact: true, kind: 'city' }], coorg: [{ name: 'Madikeri', exact: true, byAlias: true, kind: 'town' }] };
  ctx.PACK = { region: async t => REG[String(t).toLowerCase()] || null, searchTowns: async t => TOWNS[String(t).toLowerCase()] || [], ready: async () => false, covers: () => false };
  eq((await A.regionFor('Goa'))?.name, 'Goa', 'region: Goa is a state');
  eq(await A.regionFor('Mysore'), null, 'region: a real city of the same name wins over a district');
  eq((await A.regionFor('Coorg'))?.name, 'Kodagu', 'region: a town found only through an alias does not win');
  eq(await A.regionFor('Jaipur'), null, 'region: a city is not a region');
  // Wikivoyage views blended with the pack order (0.6 / 0.4)
  const ranked = await A.rankRegionPlaces(REG.goa, 100, { Ponda: 0, Panaji: 300, Calangute: 250 });
  eq(ranked.map(p => p.n), ['Panaji', 'Calangute', 'Ponda'], 'region: places re-ranked by Wikivoyage views and pack order');
  {
    // a port town read a lot cannot push the pack's top five out of the eight shown
    const big = { name: 'Goa', kind: 'state', places: ['Ponda', 'Panaji', 'Calangute', 'Margao', 'Dona Paula', 'Candolim', 'Old Goa', 'Agonda', 'Benaulim', 'Palolem', 'Anjuna', 'Vasco da Gama'].map((n, i) => ({ n, la: 15, lo: 74, st: 'Goa', s: 20 - i })) };
    const v = { Ponda: 1, Panaji: 300, Calangute: 4, Margao: 120, 'Dona Paula': 80, Candolim: 5, 'Old Goa': 150, Agonda: 140, Benaulim: 130, Palolem: 200, Anjuna: 160, 'Vasco da Gama': 400 };
    const shown = (await A.rankRegionPlaces(big, 100, v)).slice(0, 8).map(p => p.n);
    ok(['Ponda', 'Panaji', 'Calangute', 'Margao', 'Dona Paula'].every(n => shown.includes(n)), 'region: the pack top five always shown', JSON.stringify(shown));
    eq(shown.length, 8, 'region: eight shown');
  }
  eq((await A.rankRegionPlaces(REG.goa, 100, {})).map(p => p.n), ['Ponda', 'Panaji', 'Calangute'], 'region: no views, the pack order');

  // the flow: "Goa beaches from Mumbai for 2" asks; "Calangute" plans there with everything carried over
  const bot = () => { const b = { html: '', set(h) { b.html = h; return b; }, append(h) { b.html += h; return b; } }; return b; };
  let begun = null;
  ctx.TPVM.beginTrip = args => { begun = args; throw new Error('stop here'); };
  const savedApi = ctx.API;
  ctx.API = { geocode: async q => [{ name: 'Mumbai', city: 'Mumbai', cc: 'IN', lat: 19.07, lon: 72.87, label: 'Mumbai, Maharashtra, India', local: true }] };
  const b1 = bot();
  await A.handle('4 days in Goa from Mumbai for 2, beaches, luxury', b1);
  ok(/Goa<\/b> is a whole state\. Where would you like to base yourself\?/.test(b1.html), 'region flow: asks where to stay', b1.html.slice(0, 120));
  ok(/data-q="Calangute"/.test(b1.html) && /famous for its beach|town in North Goa/.test(b1.html), 'region flow: place chips with a blurb');
  ok(!/may refer to/.test(b1.html), 'region flow: no disambiguation text as a blurb');
  const b2 = bot();
  let err = null;
  try { await A.handle('Calangute', b2); } catch (e) { err = e; }
  eq(err?.message, 'stop here', 'region flow: the answer starts the trip');
  eq(begun && [begun.to.name, begun.from.name, begun.travelers, begun.tier], ['Calangute', 'Mumbai', 2, 2], 'region flow: destination is the chosen place; origin, travellers and style carry over');
  eq(begun && Math.round((new Date(begun.end) - new Date(begun.start)) / 864e5), 3, 'region flow: the nights carry over');
  // the same question from the start page with no origin: region first, then "where from?"
  const b3 = bot();
  await A.handle('Coorg', b3);
  ok(/Coorg<\/b> is a whole region/.test(b3.html), 'region flow: Coorg asks too (named as typed)', b3.html.slice(0, 80));
  const b4 = bot();
  await A.handle('Madikeri', b4);
  ok(/Where are you travelling from\?/.test(b4.html), 'region flow: then asks for the origin', b4.html.slice(0, 120));
  ctx.TPVM.beginTrip = undefined; ctx.API = savedApi; ctx.PACK = undefined;
  await A.handle('reset', bot());   // clears any pending question
}

/* ---------- api.js: no road vs. no service, batched page views ---------- */
{
  const calls = [];
  let respond = () => ({ status: 200, body: {} });
  const actx = {
    console, setTimeout, clearTimeout, URL, Promise, Date, Math, JSON, AbortController,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    fetch: async url => { calls.push(String(url)); const r = respond(String(url)); return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: () => null }, json: async () => r.body }; },
  };
  actx.window = actx;
  vm.createContext(actx);
  vm.runInContext(readFileSync(join(root, 'js/api.js'), 'utf8'), actx, { filename: 'js/api.js' });
  const API = vm.runInContext('API', actx);
  const a = { lat: 13.08, lon: 80.27 }, b = { lat: 11.62, lon: 92.72 };
  respond = () => ({ status: 400, body: { code: 'NoRoute', message: 'Impossible route between points' } });
  let e1 = null; try { await API.osrmRoute([a, b], false); } catch (e) { e1 = e; }
  eq([e1?.message, API.isNoRoute(e1), calls.length], ['NoRoute', true, 1], 'osrm: a 400 NoRoute is "no road", asked once, not sent to the mirror');
  calls.length = 0;
  let e1b = null; try { await API.osrmRoute([a, b], false); } catch (e) { e1b = e; }
  eq([API.isNoRoute(e1b), calls.length], [true, 0], 'osrm: the no-road answer is remembered');
  calls.length = 0;
  respond = () => ({ status: 200, body: { code: 'Ok', routes: [{ distance: 3879138, duration: 185306, legs: [{ distance: 3879138, duration: 185306 }] }], waypoints: [{ distance: 76 }, { distance: 500134 }] } });
  let e2 = null; try { await API.osrmRoute([a, { lat: 11.63, lon: 92.73 }], false); } catch (e) { e2 = e; }
  eq([e2?.message, API.isNoRoute(e2)], ['NoSegment', true], 'osrm: an end snapped 500 km to a road is "no road" (Port Blair)');
  calls.length = 0;
  respond = () => ({ status: 404, body: null });
  let e3 = null; try { await API.osrmRoute([a, { lat: 12, lon: 79 }], false); } catch (e) { e3 = e; }
  eq([API.isNoRoute(e3), calls.length], [false, 2], 'osrm: a failing service is not "no road", and the mirror is tried');
  eq(API.isNoRoute(new Error('Timed out')), false, 'isNoRoute: a timeout is not');

  calls.length = 0;
  respond = url => {
    if (!/prop=pageviews/.test(url)) return { status: 404, body: null };
    return { status: 200, body: { query: {
      redirects: [{ from: 'Amer Fort', to: 'Amber Fort' }],
      pages: [{ title: 'Amber Fort', pageviews: { '2026-11-01': 600, '2026-11-02': 400 } }, { title: 'Draft:Nothing', missing: true }, { title: 'Hawa Mahal', pageviews: { '2026-11-01': 1000, '2026-11-02': null } }],
    } } };
  };
  const pv = await API.pageviews(['Amer Fort', 'Draft:Nothing', 'Hawa Mahal']);
  eq(pv, { 'Amer Fort': 15000, 'Draft:Nothing': 0, 'Hawa Mahal': 15000 }, 'pageviews: batched, redirects followed, keyed by the asked title, per month');
  eq(calls.length, 1, 'pageviews: one call for a batch of titles');

  // Wikivoyage page views: same API on the travel guide's own site, cached apart from Wikipedia's
  calls.length = 0;
  respond = url => ({ status: 200, body: { query: { pages: [{ title: 'Calangute', pageviews: { '2026-11-01': 4, '2026-11-02': 6 } }] } } });
  const pvv = await API.pageviews(['Calangute'], 'en.wikivoyage');
  ok(/^https:\/\/en\.wikivoyage\.org\/w\/api\.php\?.*prop=pageviews/.test(calls[0] || '') && pvv.Calangute === 150, 'pageviews: the Wikivoyage project', calls[0]);

  // "too many requests": no burst of per-article calls after a refused batch
  calls.length = 0;
  respond = () => ({ status: 429, body: null });
  await API.pageviews(['Refused A', 'Refused B']);
  eq(calls.filter(u => /per-article/.test(u)).length, 0, 'pageviews: after HTTP 429 the per-article fallback is not tried');

  // several towns of one name, no travel guide: the most-read Wikipedia article wins over the bigger suburb
  calls.length = 0;
  actx.PACK = { searchTowns: async () => [
    { exact: true, name: 'Manali', state: 'Tamil Nadu', cc: 'IN', pop: 35248, wikiTitle: 'Manali, Chennai', label: 'Manali, Tamil Nadu, India', local: true },
    { exact: true, name: 'Manali', state: 'Himachal Pradesh', cc: 'IN', pop: 8000, wikiTitle: 'Manali, Himachal Pradesh', label: 'Manali, Himachal Pradesh, India', local: true }] };
  respond = url => ({ status: 200, body: { query: { pages: [{ title: 'Manali, Chennai', pageviews: { a: 100 } }, { title: 'Manali, Himachal Pradesh', pageviews: { a: 3000 } }] } } });
  const gm = await API.geocode('Manali', { settlement: true });
  eq(gm.map(r => r.state), ['Himachal Pradesh', 'Tamil Nadu'], 'geocode: same-name towns ordered by page views, not population');
  actx.PACK = undefined;
}

/* ---------- pack.js: the travel guide's town wins a shared name ---------- */
{
  const files = {
    'data/pack/manifest.json': { built: 'x', counts: {}, cells: {}, guides: { manali: { t: 'Manali', a: 32.24546, o: 77.18729 } } },
    'data/pack/towns.json': [{ n: 'Manali', la: 13.18106, lo: 80.26942, k: 'town', st: 'Tamil Nadu', p: 35248, w: 'Manali, Chennai' }, { n: 'Manali', la: 32.24546, lo: 77.18729, k: 'town', st: 'Himachal Pradesh', p: 8000, w: 'Manali, Himachal Pradesh' }],
  };
  const pctx = { console, URL, Promise, Math, JSON, fetch: async url => { const k = String(url).split('?')[0]; return { ok: !!files[k], status: files[k] ? 200 : 404, json: async () => files[k] }; } };
  vm.createContext(pctx);
  vm.runInContext(readFileSync(join(root, 'js/pack.js'), 'utf8'), pctx, { filename: 'js/pack.js' });
  const PK = vm.runInContext('PACK', pctx);
  const rows = await PK.searchTowns('Manali', 4);
  eq([rows[0].state, !!rows[0].guide, rows[1].state], ['Himachal Pradesh', true, 'Tamil Nadu'], 'searchTowns: the town the Manali guide is about comes first');
  eq(PK.guideTitle('Manali'), 'Manali', 'guideTitle from the manifest');
}

/* ---------- destinations: exact beats sound-alike, ask before guessing, defaults for a new trip ---------- */
{
  const bot = () => { const b = { html: '', set(h) { b.html = h; return b; }, append(h) { b.html += h; return b; } }; return b; };
  const row = (name, state, country, cc, lat, lon, extra = {}) => ({ name, city: name, state, country, cc, lat, lon, label: [name, state, country].join(', '), local: cc === 'IN', ...extra });
  const GEO = {
    london: [row('London', 'England', 'United Kingdom', 'GB', 51.5, -0.12)],
    delhi: [row('Delhi', 'Delhi', 'India', 'IN', 28.6, 77.2, { exact: true })],
    paris: [row('Paris', 'Ile-de-France', 'France', 'FR', 48.85, 2.35), row('Paris', 'Texas', 'United States', 'US', 33.66, -95.55), row('Pahari', 'Rajasthan', 'India', 'IN', 27.71, 77.08, { fuzzy: true })],
    parris: [row('Pahari', 'Rajasthan', 'India', 'IN', 27.71, 77.08, { fuzzy: true })],
    manali: [row('Manali', 'Himachal Pradesh', 'India', 'IN', 32.24, 77.18, { exact: true, guide: true }), row('Manali', 'Tamil Nadu', 'India', 'IN', 13.18, 80.26, { exact: true })],
  };
  const savedApi = ctx.API;
  ctx.API = { geocode: async q => GEO[String(q).toLowerCase()] || [], townCentre: async () => null };
  let begun = null;
  ctx.TPVM.beginTrip = args => { begun = args; throw new Error('stop here'); };
  const run = async t => { begun = null; const b = bot(); try { await A.handle(t, b); } catch (e) { if (e.message !== 'stop here') throw e; } return b; };
  const r1 = await A.resolvePlace('Paris', { origin: GEO.delhi[0] });
  eq(r1.place.country, 'France', 'resolvePlace: an exact Paris beats a sound-alike Indian town');
  const r2 = await A.resolvePlace('Manali', { origin: GEO.delhi[0] });
  eq([r2.place.state, r2.alt?.state], ['Himachal Pradesh', 'Tamil Nadu'], 'resolvePlace: the other Manali is offered');
  eq((await A.resolvePlace('Parris', {})).fuzzy?.name, 'Pahari', 'resolvePlace: only a guess comes back as a question');
  {
    const saved = ctx.API.geocode;
    ctx.API.geocode = async () => [row('London', 'Ontario', 'Canada', 'CA', 42.98, -81.24, { importance: 0.611 }), { ...row('Greater London', 'England', 'United Kingdom', 'GB', 51.5, -0.12, { importance: 0.892 }), city: 'London' }];
    const lo = await A.resolvePlace('London', {});
    eq([lo.place.name, lo.place.country, lo.alt?.state], ['London', 'United Kingdom', 'Ontario'], 'resolvePlace: the best-known London wins; Ontario is the switch');
    ctx.API.geocode = saved;
  }
  // a new sentence after a premium June trip for 4: defaults plus what it says, the origin carried over only when unsaid
  S.trip = { from: GEO.delhi[0], to: row('Leh', 'Ladakh', 'India', 'IN', 34.16, 77.58), tier: 2, travelers: 4, start: '2027-06-05', end: '2027-06-07' };
  await run('trip to Paris from London, 3 days');
  const in14 = (() => { const d = new Date(); d.setDate(d.getDate() + 14); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  eq(begun && [begun.from.name, begun.to.name, begun.to.country, begun.tier, begun.travelers, begun.start], ['London', 'Paris', 'France', 1, 2, in14], 'new trip: Paris, France, with default style, party and dates');
  await run('3 days in Manali, luxury');
  eq(begun && [begun.from.name, begun.to.state, begun.tier, begun.travelers], ['Delhi', 'Himachal Pradesh', 2, 2], 'new trip: no origin given keeps the last one; Manali in Himachal');
  eq(A.state().altDest?.place.state, 'Tamil Nadu', 'new trip: the other Manali is kept to offer as a switch');
  // did you mean?
  const b3 = await run('trip to Parris from Delhi');
  ok(/Did you mean <b>Pahari, Rajasthan<\/b>\?/.test(b3.html) && begun === null, 'did-you-mean: asks and plans nothing', b3.html.slice(0, 160));
  await run('Yes');
  eq(begun?.to.name, 'Pahari', 'did-you-mean: yes plans the suggested town');
  await run('trip to Parris from Delhi');
  A.onTripChanged();
  eq([A.state().pendingPick, A.state().altDest], [null, null], 'onTripChanged clears open questions');
  // "same trip for 4 travellers": trip details change, the stops stay
  S.trip = { from: GEO.delhi[0], to: row('Jaipur', 'Rajasthan', 'India', 'IN', 26.9, 75.8), tier: 1, travelers: 2, start: '2027-01-10', end: '2027-01-12' };
  S.plan.items = [{ key: 'a', day: 1, place: { name: 'Amber Fort' } }, { key: 'b', day: 2, place: { name: 'Hawa Mahal' } }, { key: 'c', day: 3, user: true, place: { name: 'Jaigarh Fort' } }];
  S.bookCtx = { pace: 'balanced', interests: [] };
  ctx.TPVM.nights = () => 2; ctx.TPVM.calcBudget = () => ({ rows: [], lo: 0, hi: 0, tax: 0 });
  const b5 = await run('same trip for 4 travellers');
  eq([S.trip.travelers, S.plan.items.map(i => i.key), begun], [4, ['a', 'b', 'c'], null], 'retune: travellers change without re-planning the stops');
  ok(/days and stops stay/.test(b5.html), 'retune: says the stops stay', b5.html);
  await run('same trip, premium style');
  eq([S.trip.tier, S.plan.items.length, begun], [2, 3, null], 'retune: style changes without re-planning');
  await run('same trip, add a day');
  ok(begun && Math.round((new Date(begun.end) - new Date(begun.start)) / 864e5) === 3, 'retune: a day more re-plans');
  S.trip = null; S.plan.items = []; S.bookCtx = undefined;
  ctx.TPVM.beginTrip = undefined; ctx.API = savedApi;
  A.onTripChanged();
}

/* ---------- summary ---------- */
console.log(`${pass} passed, ${fail} failed`);
if (fail) { fails.forEach(f => console.log('  FAIL ' + f)); process.exit(1); }
