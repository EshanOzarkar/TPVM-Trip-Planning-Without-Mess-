/* TPVM – application logic: state, map, views, live search, itinerary. */
(() => {
'use strict';

/* ============================== helpers ============================== */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pretty = s => s ? String(s).replace(/[_;]/g, ' ').replace(/^./, c => c.toUpperCase()) : '';
const rad = d => d * Math.PI / 180;
const hav = (a, b) => {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};
const fmtKm = n => n == null || isNaN(n) ? '–' : n < 1 ? Math.round(n * 1000) + ' m' : (n < 10 ? n.toFixed(1) : Math.round(n)) + ' km';
const fmtMin = m => {
  if (m == null || isNaN(m)) return '–';
  m = Math.round(m);
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const addDaysIso = (d0, n) => { const d = new Date(d0 + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const safeUrl = u => {
  if (!u) return '';
  try { const x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; }
};
/** Only an absolute http(s) link may reach an href or src: place data and shared links are untrusted. */
const httpUrl = u => { if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return ''; try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const q = encodeURIComponent;
const tierName = t => ['budget', 'comfort', 'premium'][[.6, 1, 2].indexOf(t)] || 'comfort';
let toastTimer, toastAct = null;
/** A short message at the foot of the screen. `action` adds one button (Undo) and keeps the message up for 8 seconds. */
function toast(msg, { action, onAction, ms } = {}) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="toast-act">${esc(action)}</button>` : ''}`;
  toastAct = action ? onAction : null;
  t.classList.toggle('act', !!action); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.classList.remove('show', 'act'); toastAct = null; }, ms || (action ? 8000 : 2800));
}
/** Tell screen readers about a page change (the map banner itself is not a live region: it changes with every data arrival). */
const announce = text => { const a = $('#announce'); if (!a) return; a.textContent = ''; setTimeout(() => { a.textContent = text; }, 40); };

/* ============================== icons (inline SVG, 24px grid) ============================== */
const IC = {
  compass: '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.8 5.41a2 2 0 0 1-1.27 1.27L7.76 16.24l1.8-5.41a2 2 0 0 1 1.27-1.27z"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  bed: '<path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l1.5-4M15 21l-1.5-4"/><circle cx="9" cy="14" r=".8"/><circle cx="15" cy="14" r=".8"/>',
  bus: '<rect x="4" y="3" width="16" height="14" rx="2.5"/><path d="M4 10h16M7 21v-4M17 21v-4"/><circle cx="8" cy="13.5" r=".8"/><circle cx="16" cy="13.5" r=".8"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  wallet: '<path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><path d="M16 14h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  up: '<path d="m5 12 7-7 7 7M12 19V5"/>',
  down: '<path d="m19 12-7 7-7-7M12 5v14"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
  link: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  printer: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>',
  wand: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17l.7 1.8 1.8.7-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7z"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10z"/><path d="M2 21c0-3 1.9-5.4 5.1-6.8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  fuel: '<path d="M3 22h12M4 9h10M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2 2 2 0 0 0 2-2V9.8a2 2 0 0 0-.6-1.4L18 5"/>',
  coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7z"/><path d="m8.5 8.5 7 7"/>',
  cross: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/>',
  banknote: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  landmark: '<path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2 3 7h18z"/>',
  temple: '<path d="M12 2v3M5 21V11l7-5 7 5v10M3 21h18M9 21v-6h6v6"/>',
  tree: '<circle cx="12" cy="9" r="6"/><path d="M12 15v7M9 22h6"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  fort: '<path d="M3 22V8l3 2V5h3v3h6V5h3v5l3-2v14zM10 22v-5a2 2 0 0 1 4 0v5"/>',
  waves: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>',
  burger: '<path d="M4 11a8 7 0 0 1 16 0z"/><path d="M3 15h18M5 15v1a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-1"/>',
  icecream: '<path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11"/><path d="M17 7A5 5 0 0 0 7 7"/><path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4"/>',
  cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1M2 21h20M7 8v3M12 8v3M17 8v3M7 4h.01M12 4h.01M17 4h.01"/>',
  wine: '<path d="M8 22h8M12 15v7M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5z"/>',
  shirt: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9z"/><path d="M11 3 8 9l4 13 4-13-3-6M2 9h20"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  parking: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  bike: '<circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  toilet: '<circle cx="12" cy="5" r="2"/><path d="M9 22v-7H7l2-7h6l2 7h-2v7M12 22v-7"/>',
};
const ico = (n, c = '') => `<svg class="ic ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;
const CAT_ICON = { see: 'pin', stay: 'bed', food: 'utensils', shop: 'bag', transit: 'train' };

/* Every kind of place gets its own icon and colour (keyed by the OSM tag value). */
const SUB_ICON = {
  fuel: ['fuel', '#dc2626'], charging_station: ['zap', '#16a34a'], atm: ['banknote', '#0f766e'], bank: ['landmark', '#475569'],
  pharmacy: ['pill', '#16a34a'], hospital: ['cross', '#dc2626'], clinic: ['cross', '#ef4444'], doctors: ['cross', '#ef4444'], dentist: ['cross', '#ef4444'],
  cafe: ['coffee', '#92400e'], restaurant: ['utensils', '#ea580c'], fast_food: ['burger', '#f59e0b'], food_court: ['utensils', '#ea580c'],
  ice_cream: ['icecream', '#ec4899'], bar: ['wine', '#7c3aed'], pub: ['wine', '#7c3aed'],
  bakery: ['cake', '#db2777'], confectionery: ['cake', '#db2777'], pastry: ['cake', '#db2777'],
  hotel: ['bed', '#7c3aed'], hostel: ['bed', '#8b5cf6'], motel: ['bed', '#6d28d9'], guest_house: ['home', '#a855f7'], chalet: ['home', '#a855f7'],
  apartment: ['building', '#6d28d9'], resort: ['sun', '#d946ef'],
  mall: ['bag', '#db2777'], department_store: ['bag', '#db2777'], marketplace: ['cart', '#e11d48'], supermarket: ['cart', '#e11d48'],
  clothes: ['shirt', '#be185d'], boutique: ['shirt', '#be185d'], fabric: ['shirt', '#be185d'], jewelry: ['gem', '#c026d3'], books: ['book', '#0369a1'],
  gift: ['gift', '#f43f5e'], souvenir: ['gift', '#f43f5e'], handicraft: ['gift', '#f43f5e'], craft: ['gift', '#f43f5e'], antiques: ['gem', '#a21caf'], art: ['gift', '#f43f5e'],
  attraction: ['camera', '#0284c7'], museum: ['landmark', '#0369a1'], gallery: ['landmark', '#0369a1'], theme_park: ['camera', '#0ea5e9'], zoo: ['camera', '#0ea5e9'], aquarium: ['waves', '#0ea5e9'],
  fort: ['fort', '#b45309'], castle: ['fort', '#b45309'], palace: ['fort', '#b45309'], monument: ['landmark', '#a16207'], memorial: ['landmark', '#a16207'],
  archaeological_site: ['fort', '#92400e'], ruins: ['fort', '#92400e'], viewpoint: ['mountain', '#0891b2'], beach: ['waves', '#0ea5e9'],
  park: ['tree', '#16a34a'], garden: ['tree', '#15803d'], nature_reserve: ['tree', '#15803d'], place_of_worship: ['temple', '#d97706'],
  car_rental: ['key', '#059669'], motorcycle_rental: ['bike', '#059669'], bicycle_rental: ['bike', '#059669'], boat_rental: ['waves', '#059669'], rental: ['key', '#059669'],
  airport: ['plane', '#475569'], railway_station: ['train', '#475569'], metro_station: ['train', '#2563eb'], bus_station: ['bus', '#475569'], bus_stop: ['bus', '#475569'],
  parking: ['parking', '#64748b'], police: ['shield', '#1d4ed8'], post_office: ['mail', '#b91c1c'], toilets: ['toilet', '#0d9488'], car_repair: ['wrench', '#78716c'],
};
/** What a sight is, in words ("Fort", "Temple"): js/planner.js reads the name first (Amber Fort is mapped as a viewpoint);
    other places, or without the planner, the map tag. */
const kindLabel = p => {
  if (p && (!p.cat || p.cat === 'see') && typeof PLANNER !== 'undefined' && PLANNER.kindOf) {
    try { const k = PLANNER.kindOf(p); if (k?.label) return k.label; } catch { /* the tag below */ }
  }
  return pretty(p?.sub);
};
const placeIcon = p => {
  const hit = SUB_ICON[String(p.sub || '').toLowerCase().replace(/\s+/g, '_')];
  return hit ? { ic: hit[0], color: hit[1] } : { ic: CAT_ICON[p.cat] || 'pin', color: CATEGORIES[p.cat]?.color || '#0d9488' };
};

/* ============================== state ============================== */
const GROUPS = [
  { id: 'plan', ico: 'book', label: 'Your trip', views: ['plan'] },
  { id: 'explore', ico: 'pin', label: 'Explore', views: ['see', 'eat', 'stay', 'shop', 'move'] },
  { id: 'road', ico: 'route', label: 'On the road', views: ['along', 'reach'] },
];
const VIEW_LABEL = { see: ['pin', 'Sights'], eat: ['utensils', 'Eat'], stay: ['bed', 'Stay'], shop: ['bag', 'Shop'], move: ['car', 'Rides'], along: ['route', 'On the way'], reach: ['plane', 'Stations'] };
const groupOf = tab => GROUPS.find(g => g.views.includes(tab));
const lastLeaf = {};
const resolveTab = id => {
  const g = GROUPS.find(x => x.id === id);
  return g ? (g.views.includes(lastLeaf[g.id]) ? lastLeaf[g.id] : g.views[0]) : id;
};
const segControl = () => {
  const g = groupOf(S.tab);
  if (!g || g.views.length < 2) return '';
  return `<div class="seg">${g.views.map(v => `<button class="${S.tab === v ? 'on' : ''}" data-act="tab" data-tab="${v}">${ico(VIEW_LABEL[v][0], 'xs')}${VIEW_LABEL[v][1]}</button>`).join('')}</div>`;
};
const TAB_CATS = { stay: ['stay'], eat: ['food'], shop: ['shop'], see: ['see'], move: ['transit'] };
const freshSearch = () => ({ q: '', seq: 0, loading: false, done: false, places: [], voy: [], wp: [], wide: false, errP: false, prev: 'overview' });
const freshAlong = () => ({ topic: '', q: '', seq: 0, loading: false, progress: '', places: [], note: '', limit: 30, done: false });

const S = {
  trip: null, region: REGIONS.DEFAULT, base: null, tab: 'overview',
  places: {}, loading: {}, errors: {}, notes: {}, radius: {}, filters: {}, limit: {},
  layers: new Set(), plan: { days: 3, items: [], active: 1 }, routes: {},
  reach: null, guide: null, weather: null, token: 0, mode: null, search: freshSearch(), along: freshAlong(),
  bookCtx: null,    // what the Trip Book needs from the planner: { days, nights, missing, sparse, interests, pace }
  stayPick: null,   // the stay the traveller chose in the trip brief: { base: nightly price before tax, name }
  story: { step: 'all', playing: false },   // which part of the trip the map is telling: 'all', 'getting', or 'day:N'
  tripId: null,     // this trip's slot in the saved trips (tpvm.trips)
};
const filt = cat => S.filters[cat] || (S.filters[cat] = { chip: '', q: '', sort: cat === 'see' ? 'notable' : 'dist' });

const money = n => {
  const v = n >= 1000 ? Math.round(n / 50) * 50 : n >= 100 ? Math.round(n / 5) * 5 : Math.round(n);
  return S.region.cur + v.toLocaleString(S.region.locale);
};
const range = (lo, hi) => `${money(lo)}–${money(hi).replace(S.region.cur, '')}`;

function nights() {
  const T = S.trip; if (!T) return 3;
  const a = new Date(T.start), b = new Date(T.end);
  const n = Math.round((b - a) / 864e5);
  return isFinite(n) && n >= 1 ? Math.min(n, 30) : 3;
}
function dayLabel(d) {
  const s = new Date(S.trip?.start + 'T00:00:00');
  if (isNaN(s)) return '';
  s.setDate(s.getDate() + d - 1);
  return s.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
/** The plan has exactly one day per trip day (nights + 1). byDates: the traveller changed the dates, so the plan follows
    them and the stops of days past the new end move onto the last day (never dropped). Otherwise a plan that grew (the
    planner added a day) moves the check-out date with it. */
function syncDays(byDates) {
  if (!S.trip) return;
  const P = S.plan, want = nights() + 1;
  if (P.days > want && byDates) {
    let moved = 0;
    P.items.forEach(i => { if (i.day > want) { i.day = want; moved++; } });
    for (let d = want + 1; d <= P.days; d++) delete S.routes[d];
    P.days = want;
    if (moved) toast(`${moved} stop${moved > 1 ? 's' : ''} moved to Day ${want}, the new last day`);
  } else if (P.days > want && S.trip.start) {
    S.trip.end = addDaysIso(S.trip.start, P.days - 1); $('#endDate').value = S.trip.end;
  } else if (P.days < want) P.days = want;
  P.active = Math.min(Math.max(1, P.active || 1), P.days);
}

/* ============================== map (MapLibre GL + OpenFreeMap vector tiles) ============================== */
let map;
const MAP_STYLES = [
  { id: 'liberty', label: 'Detailed', url: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'positron', label: 'Light', url: 'https://tiles.openfreemap.org/styles/positron' },
  { id: 'bright', label: 'Bright', url: 'https://tiles.openfreemap.org/styles/bright' },
];
const FAR_ZOOM = 9.5;
/** Collapse the stops into one marker when zoomed far out, except while a single day is being shown. */
const syncFar = () => $('#map').classList.toggle('far', !!map && map.getZoom() < FAR_ZOOM && storyFocus() <= 0);
let styleIdx = 1;   // the lighter map by default: numbered pins and routes stand out best on it
try { const i = MAP_STYLES.findIndex(s => s.id === localStorage.getItem('tpvm.style')); if (i >= 0) styleIdx = i; } catch { /* ignore */ }
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const groups = {};     // marker groups: name -> [maplibregl.Marker]
const groupSig = {};   // what each group currently shows, so unchanged groups are not rebuilt
const markers = {};    // place key -> { lat, lon, popup }
let curPopup = null;
const emptyFC = () => ({ type: 'FeatureCollection', features: [] });
const lineData = { journey: emptyFC(), plan: emptyFC() };

const pinHtml = (inner, color = '#0d9488', size = 30, cls = '') => `<div class="pin ${cls}" style="--c:${color};width:${size}px;height:${size}px">${inner}</div>`;
const lineFeature = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords.map(c => [c[1], c[0]]) } });

function addMarker(group, { lat, lon, html, z = 1, popup, onClick, key, interactive = true, offset }) {
  const el = document.createElement('div');
  el.className = 'mk'; el.innerHTML = html; el.style.zIndex = z;
  if (!interactive) el.style.pointerEvents = 'none';
  const m = new maplibregl.Marker({ element: el, anchor: 'center', offset }).setLngLat([lon, lat]).addTo(map);
  if (interactive && (popup || onClick)) el.addEventListener('click', ev => { ev.stopPropagation(); if (popup) showPopup(lon, lat, popup()); onClick?.(); });
  (groups[group] ||= []).push(m);
  if (key) markers[key] = { lat, lon, popup, el };
  return m;
}
function clearGroup(g) { (groups[g] || []).forEach(m => m.remove()); groups[g] = []; groupSig[g] = ''; }
/** Rebuild a group only when what it shows has changed. */
function syncGroup(g, sig, build) {
  if (groupSig[g] === sig) return;
  clearGroup(g); groupSig[g] = sig; build();
}
function showPopup(lon, lat, html, offset = 18) {
  curPopup?.remove();
  curPopup = new maplibregl.Popup({ offset, maxWidth: '300px' }).setLngLat([lon, lat]).setHTML(html).addTo(map);
}
const closePopup = () => { curPopup?.remove(); curPopup = null; };

function initMap() {
  map = new maplibregl.Map({
    container: 'map', style: MAP_STYLES[styleIdx].url, center: [79, 22.5], zoom: 3.6,
    attributionControl: false, maxPitch: 70, dragRotate: true,
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }));
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.on('style.load', setupLayers);
  map.on('error', e => console.warn('map:', e.error?.message || e));
  // zoomed far out, a day's stops would pile up on one spot: show a single "N stops" marker instead
  map.on('zoom', syncFar);
  let moveTimer;
  map.on('moveend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(placeLabels, 90); });   // name tags are re-fitted once the view settles
  new ResizeObserver(() => map.resize()).observe($('#map'));   // the panel changes width between the start page and a trip
  // the journey animation only runs while it can be seen: not in a background tab, not with the map scrolled away
  document.addEventListener('visibilitychange', resumeTravel);
  if ('IntersectionObserver' in window) new IntersectionObserver(es => { mapSeen = es[es.length - 1].isIntersecting; resumeTravel(); }).observe($('#map'));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', e => { if (e.matches) stopTravel(); else { jSig = ''; refreshMarkers(); } });
  $('#styleName').textContent = MAP_STYLES[styleIdx].label;
  $('#btnStyle').addEventListener('click', () => {
    styleIdx = (styleIdx + 1) % MAP_STYLES.length;
    try { localStorage.setItem('tpvm.style', MAP_STYLES[styleIdx].id); } catch { /* ignore */ }
    $('#styleName').textContent = MAP_STYLES[styleIdx].label;
    map.setStyle(MAP_STYLES[styleIdx].url, { diff: false });   // full reload, so style.load re-creates our route layers
  });
  let tilted = false;
  $('#btn3d').addEventListener('click', () => {
    tilted = !tilted;
    $('#btn3d').classList.toggle('on', tilted);
    map.easeTo({ pitch: tilted ? 58 : 0, bearing: tilted ? -18 : 0, zoom: tilted ? Math.max(map.getZoom(), 14.2) : map.getZoom(), duration: reduceMotion() ? 0 : 1000 });
  });
}

/** (Re)create our line sources and layers; runs for every style, including after a style switch. */
function setupLayers() {
  if (map.getSource('journey')) return;
  const first = map.getStyle().layers.find(l => l.type === 'symbol')?.id;   // keep lines under the labels
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const road = ['==', ['get', 'kind'], 'road'];
  map.addSource('journey', { type: 'geojson', data: lineData.journey });
  map.addLayer({ id: 'journey-glow', type: 'line', source: 'journey', filter: road, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['+', ['get', 'w'], 12], 'line-opacity': .22, 'line-blur': 7 } }, first);
  map.addLayer({ id: 'journey-casing', type: 'line', source: 'journey', filter: road, layout: round, paint: { 'line-color': '#ffffff', 'line-width': ['+', ['get', 'w'], 4], 'line-opacity': .95 } }, first);
  map.addLayer({ id: 'journey-road', type: 'line', source: 'journey', filter: road, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'] } }, first);
  map.addLayer({ id: 'journey-air', type: 'line', source: 'journey', filter: ['!=', ['get', 'kind'], 'road'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'], 'line-dasharray': [0.1, 2.4] } }, first);
  map.addSource('plan', { type: 'geojson', data: lineData.plan });
  const dim = ['==', ['get', 'dim'], 1];   // days that are not the one being shown fade back
  map.addLayer({ id: 'plan-casing', type: 'line', source: 'plan', layout: round, paint: { 'line-color': '#ffffff', 'line-width': ['case', dim, 5, 10], 'line-opacity': ['case', dim, .4, .95] } }, first);
  map.addLayer({ id: 'plan-main', type: 'line', source: 'plan', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', dim, 3, 6.5], 'line-opacity': ['case', dim, .45, 1] } }, first);
  // small white arrowheads along each day's line, so the direction of travel reads at a glance
  if (!map.hasImage('tpvm-arrow')) map.addImage('tpvm-arrow', arrowImage(), { pixelRatio: 2 });
  map.addLayer({ id: 'plan-arrows', type: 'symbol', source: 'plan', filter: ['!=', ['get', 'dim'], 1],
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 58, 'icon-image': 'tpvm-arrow', 'icon-size': .9, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' } });
}
function arrowImage() {
  const s = 36, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.strokeStyle = 'rgba(15,23,42,.45)'; x.lineWidth = 2; x.lineJoin = 'round';
  x.beginPath(); x.moveTo(10, 7); x.lineTo(28, 18); x.lineTo(10, 29); x.lineTo(15, 18); x.closePath(); x.fill(); x.stroke();
  return x.getImageData(0, 0, s, s);
}
function setLineData(id, features) {
  lineData[id] = { type: 'FeatureCollection', features };
  try { map.getSource(id)?.setData(lineData[id]); } catch { /* style still loading; setupLayers will pick the data up */ }
}

/** Fit the map to [[lat, lon], ...]. */
function fitPts(pts, { pad = { top: 60, bottom: 40, left: 40, right: 40 }, maxZoom = 15 } = {}) {
  if (!pts.length || !map) return;
  let w = 180, s = 90, e = -180, n = -90;
  for (const [la, lo] of pts) { w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la); }
  const duration = reduceMotion() ? 0 : 900;
  if (w === e && s === n) map.flyTo({ center: [w, s], zoom: Math.min(maxZoom, 13), duration });
  else map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom, duration });
}

function refreshMarkers() {
  if (!map) return;
  const active = TAB_CATS[S.tab] || [];
  LAYER_ORDER.forEach(cat => {
    if (!S.layers.has(cat)) { clearGroup(cat); return; }
    // the map shows the best 80 of the list on screen (the list itself has them all), so pins never bury the map
    const list = active.includes(cat) ? visible(cat).slice(0, 80) : (S.places[cat] || []).slice().sort((a, b) => a.dist - b.dist).slice(0, 80);
    syncGroup(cat, list.map(p => p.key).join(','), () => list.forEach(p => {
      const pi = placeIcon(p);
      addMarker(cat, { lat: p.lat, lon: p.lon, html: pinHtml(ico(pi.ic), pi.color, 26), key: p.key, popup: () => popupHtml(p), onClick: () => flashCard(p.key) });
    }));
  });
  if (S.base && S.trip) {
    syncGroup('base', `${S.base.lat},${S.base.lon},${S.base.custom}`, () => addMarker('base', {
      lat: S.base.lat, lon: S.base.lon, html: pinHtml(ico('home'), '#0f172a', 36, 'base'), z: 800,
      popup: () => `<div class="pp"><h4>${ico('home')} Your base</h4><div class="small muted">${esc(S.base.name)}<br>All distances &amp; times are measured from here.</div>
        ${S.base.custom ? '<div class="pc-actions"><button class="btn sm" data-act="reset-base">Reset to city centre</button></div>' : ''}</div>`,
    }));
  } else clearGroup('base');
  drawJourney();
  drawSearch();
  drawAlong();
  drawPlan();
  drawPagePins();
  renderStory();
}

/** On the Stay and Eat pages: numbered pins for the places listed on that page, matching the numbers in the panel. */
function drawPagePins() {
  const step = storyVisible() ? S.story.step : '';
  const list = (step === 'stay' || step === 'eat' || step === 'getting') && typeof Brief !== 'undefined' ? Brief.pins(step) : [];
  syncGroup('page', step + ':' + list.map(p => p.key).join(','), () => list.forEach((p, i) => addMarker('page', {
    lat: p.lat, lon: p.lon, z: 1000 + (50 - i), key: p.key, popup: () => p.popup || popupHtml(findPlace(p.key) || p.place),
    html: `<div class="np" style="--c:${p.color}" data-n="${i + 1}"><b>${i + 1}</b><span class="nl"><em>${esc(p.name)}</em></span></div>`,
  })));
  placeLabels();
}

/* ---------- the journey: origin -> destination ---------- */
function greatCircle(a, b, n = 64) {
  const p1 = rad(a.lat), l1 = rad(a.lon), p2 = rad(b.lat), l2 = rad(b.lon);
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2));
  if (d < 1e-6) return [[a.lat, a.lon], [b.lat, b.lon]];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    pts.push([Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, Math.atan2(y, x) * 180 / Math.PI]);
  }
  return pts;
}
const bearing = (a, b) => {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return Math.atan2(y, x) * 180 / Math.PI;
};

/* A small marker that travels the journey: a plane along the arc, a glowing dot along the road. */
let travel = null, mapSeen = true;
function stopTravel() { if (travel) { cancelAnimationFrame(travel.raf); travel.marker.remove(); travel = null; } }
const travelRuns = () => !document.hidden && mapSeen;
function resumeTravel() { if (travel && !travel.raf && travelRuns()) travel.raf = requestAnimationFrame(travel.tick); }
function startTravel(pts, kind) {
  stopTravel();
  if (pts.length < 2 || reduceMotion()) return;
  const step = Math.max(1, Math.floor(pts.length / 500)), path = pts.filter((_, i) => i % step === 0);
  path.push(pts[pts.length - 1]);
  const el = document.createElement('div');
  el.className = 'traveler ' + kind;
  el.innerHTML = kind === 'air' ? ico('plane') : '<i></i>';
  const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([path[0][1], path[0][0]]).addTo(map);
  const dur = kind === 'air' ? 5200 : 9000, rest = 1100;
  let t0 = null;
  const me = { marker, raf: 0, tick: null };
  const tick = ts => {
    if (!travelRuns()) { me.raf = 0; return; }   // paused; resumeTravel() picks it up again
    t0 ??= ts;
    const f = ((ts - t0) % (dur + rest)) / dur, t = Math.min(1, f), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const idx = e * (path.length - 1), i = Math.floor(idx), j = Math.min(i + 1, path.length - 1), fr = idx - i;
    marker.setLngLat([path[i][1] + (path[j][1] - path[i][1]) * fr, path[i][0] + (path[j][0] - path[i][0]) * fr]);
    if (kind === 'air' && i !== j) el.firstChild.style.transform = `rotate(${bearing(path[i], path[j]) - 45}deg)`;
    el.style.opacity = f > 1 ? 0 : 1;
    me.raf = requestAnimationFrame(tick);
  };
  me.tick = tick; travel = me;
  if (travelRuns()) me.raf = requestAnimationFrame(tick);
}

/** The best way to go for this trip: the lowest price plus the value of the travellers' time, with a short reason. */
function recommendMode(modes) {
  if (!S.trip || !modes.length) return null;
  const vot = (S.region.cur === '₹' ? 1 : 0.012) * ({ 0.6: 150, 1: 300, 2: 700 }[S.trip.tier] || 300);
  let best = null;
  modes.forEach(m => {
    m.total = (m.lo + m.hi) / 2 * (m.roundTrip ? 1 : 2);
    m.score = m.total + m.time / 60 * 2 * S.trip.travelers * vot;
    if (!best || m.score < best.score) best = m;
  });
  best.why = best.cheapest && best.fastest ? 'cheapest and quickest' : best.fastest ? 'the quickest' : best.cheapest ? 'the lowest cost' : `the best balance of price and time for a ${tierName(S.trip.tier)} trip`;
  return best;
}
/** The way of travelling the map, cost and ledger use: the traveller's choice while it is still on offer, else the
    recommendation. S.mode only ever holds an explicit choice (or null): nothing sets it during a render. */
function activeMode(modes = calcModes()) {
  return (S.mode && modes.find(m => m.id === S.mode)) || recommendMode(modes);
}
const selMode = () => activeMode()?.id || (S.reach?.road ? 'cab' : 'flight');
const journeyKind = () => (selMode() === 'flight' || !S.reach?.coords?.length) ? 'air' : 'road';
const onJourneyTab = () => S.tab === 'overview' || S.tab === 'reach' || S.tab === 'along';
/** The trip is open on its step-by-step pages: the map follows whichever page is showing. */
const storyVisible = () => !!(S.trip && S.tab === 'plan');
/** The pages of a trip, in order. 'all' is the overview, 'getting' is getting there, 'day:N' is a day. */
const PAGE_STEPS = ['all', 'getting', 'stay', 'eat', 'know', 'cost'];
const storyFocus = () => {   // 0: everything, -1: only the journey, -2: around the destination (stays, food), N: only day N
  if (!storyVisible()) return 0;
  const s = S.story.step;
  return s === 'getting' ? -1 : s === 'stay' || s === 'eat' ? -2 : s.startsWith('day:') ? +s.slice(4) : 0;
};
const onJourneyView = () => onJourneyTab() || (storyVisible() && (storyFocus() === 0 || storyFocus() === -1));
let jSig = '';

/* The journey line is drawn on every tab so it never disappears: in full detail (labels, airports, stations)
   on the journey tabs, as a thinner line with small end pins everywhere else. */
function drawJourney() {
  // a page about one day, or about stays and food, is local: the long journey line would only add clutter there
  const local = storyVisible() && (storyFocus() > 0 || storyFocus() === -2);
  if (!S.trip || local) { clearGroup('journey'); setLineData('journey', []); stopTravel(); jSig = ''; return; }
  const full = onJourneyView();
  const { from, to } = S.trip, rc = S.reach, kind = journeyKind(), air = hav(from, to);
  const fromN = from.city || from.name, toN = to.city || to.name;
  const timeAir = air / S.region.flight.speed * 60 + S.region.flight.overhead;
  const text = kind === 'road' && rc?.road ? `${fmtKm(rc.road)} · ${fmtMin(rc.roadTime)} by road` : `${fmtKm(air)} · ~${fmtMin(timeAir)} by air`;
  const sig = [full ? S.tab : 'thin', from.lat, to.lat, kind, rc?.coords?.length || 0, rc?.airports.from.length, rc?.airports.to.length, rc?.stations.length].join('|');
  if (sig === jSig) return;
  jSig = sig;
  clearGroup('journey');

  const arc = greatCircle(from, to), showArc = air >= 150, w = full ? 1 : .7;
  const feats = [];
  if (showArc) feats.push(lineFeature(arc, { kind: 'air', color: '#6366f1', w: (kind === 'air' ? 4.5 : 3) * w, o: kind === 'air' ? .95 : .45 }));
  if (rc?.coords?.length) feats.push(lineFeature(rc.coords, { kind: 'road', color: kind === 'road' ? '#0d9488' : '#94a3b8', w: (kind === 'road' ? 5.5 : 4) * w, o: kind === 'road' ? 1 : .8 }));
  else if (!showArc) feats.push(lineFeature([[from.lat, from.lon], [to.lat, to.lon]], { kind: 'straight', color: '#0d9488', w: 4 * w, o: 1 }));
  setLineData('journey', feats);

  const mkPop = html => () => html;
  if (full) {
    const mid = kind === 'road' && rc?.coords?.length ? rc.coords[Math.floor(rc.coords.length / 2)] : arc[Math.floor(arc.length / 2)];
    addMarker('journey', { lat: mid[0], lon: mid[1], html: `<div class="routelabel">${text}</div>`, z: 400, interactive: false });
    const end = (p, letter, color, label) => addMarker('journey', { lat: p.lat, lon: p.lon, html: `<div class="endpin" style="--c:${color}"><i>${letter}</i>${esc(label)}</div>`, z: 900, popup: mkPop(`<b>${esc(p.label)}</b>`) });
    end(from, 'A', '#0d9488', fromN); end(to, 'B', '#e11d48', toN);
    startTravel(kind === 'road' && rc?.coords?.length ? rc.coords : arc, kind === 'road' && rc?.coords?.length ? 'road' : 'air');
  } else {
    stopTravel();
    const dot = (p, letter, color) => addMarker('journey', { lat: p.lat, lon: p.lon, html: pinHtml(letter, color, 22), z: 300, popup: mkPop(`<b>${esc(p.label)}</b>`) });
    dot(from, 'A', '#0d9488'); dot(to, 'B', '#e11d48');
  }
  if (S.tab === 'reach') {
    (rc?.airports.from || []).concat(rc?.airports.to || []).forEach(a =>
      addMarker('journey', { lat: a.lat, lon: a.lon, html: pinHtml(ico('plane'), '#475569', 26), popup: mkPop(`<b>${esc(a.name)}</b>${a.iata ? ` (${esc(a.iata)})` : ''}<br><span class="small muted">${fmtKm(a.d)} from city centre</span>`) }));
    (rc?.stations || []).forEach(a =>
      addMarker('journey', { lat: a.lat, lon: a.lon, html: pinHtml(ico(a.sub === 'bus station' ? 'bus' : 'train'), '#475569', 26), popup: mkPop(`<b>${esc(a.name)}</b><br><span class="small muted">${esc(pretty(a.sub))} · ${fmtKm(a.d)} from centre</span>`) }));
  }
}

function fitJourney() {
  if (!S.trip || !map) return;
  const { from, to } = S.trip, rc = S.reach;
  const pts = journeyKind() === 'road' && rc?.coords?.length ? rc.coords : [[from.lat, from.lon], [to.lat, to.lon]];
  fitPts(pts.concat([[from.lat, from.lon], [to.lat, to.lon]]), { pad: { top: storyVisible() ? bannerGap() : 90, bottom: 70, left: 60, right: 60 }, maxZoom: 11 });
}
/** Space the banner at the top of the map needs, so nothing we fit to ever hides under it. */
const bannerGap = () => ($('#story').hidden ? 80 : $('#story').offsetHeight + 36);

/** The itinerary on the map: each day in its own colour with arrows and named, numbered stops. While the story bar
    is showing, the chosen day stays bold and the other days fade back (focus = N), or all of them fade while the
    journey is shown (focus = -1). */
function drawPlan() {
  // On the overview every day is drawn. On a day's page only that day is. On pages about getting there, stays or food
  // no day is. While exploring, the itinerary stays on the map but small and quiet.
  const exploring = S.tab !== 'plan', focus = exploring ? 0 : storyFocus(), feats = [], pins = [];
  for (let d = 1; d <= S.plan.days; d++) {
    if (!exploring && focus !== 0 && focus !== d) continue;
    const color = DAY_COLORS[(d - 1) % DAY_COLORS.length], dim = exploring ? 1 : 0;
    const items = S.plan.items.filter(i => i.day === d), r = S.routes[d];
    if (r?.coords?.length) feats.push(lineFeature(r.coords, { color, dim }));
    items.forEach((it, idx) => pins.push({ it, idx, color, d, dim }));
  }
  setLineData('plan', feats);
  const num = stopNumbers(), sig = pins.map(x => `${x.it.key}:${x.d}:${x.idx}:${x.dim}`).join(',');
  syncGroup('plan', sig, () => {
    pins.forEach(({ it, color, d, dim }) => {
      const p = it.place, n = num[it.key];
      // a clean numbered pin; its name tag is placed afterwards, only where it fits (see placeLabels)
      addMarker('plan', {
        lat: p.lat, lon: p.lon, z: dim ? 450 : 520 + (100 - n), key: it.key, popup: () => popupHtml(findPlace(it.key) || p),
        html: `<div class="np ${dim ? 'dim' : ''}" style="--c:${color}" data-n="${n}"><b>${n}</b>${dim ? '' : `<span class="nl"><em>${esc(p.name)}</em></span>`}</div>`,
      });
    });
    if (pins.length) {   // shown instead of the pins when the map is zoomed out: one marker with a dot per day
      const n = pins.length, lat = pins.reduce((s, x) => s + x.it.place.lat, 0) / n, lon = pins.reduce((s, x) => s + x.it.place.lon, 0) / n;
      const toN = S.trip ? (S.trip.to.city || S.trip.to.name) : '', days = [...new Set(pins.map(x => x.d))];
      addMarker('plan', { lat, lon, z: 460, offset: [0, 40], html: `<div class="pclu"><span class="pdots">${days.map(d => `<i style="background:${DAY_COLORS[(d - 1) % DAY_COLORS.length]}"></i>`).join('')}</span><span>${n} place${n > 1 ? 's' : ''} in ${esc(toN)}</span></div>`, onClick: () => storyGo(`day:${days[0]}`) });
    }
  });
  drawLegs(!exploring && focus > 0 ? focus : 0);
  placeLabels();
}

/** On a day's map, a small badge on every stretch of the route says how far it is and how long it takes:
    base → 1, 1 → 2 … and back. A leg's place on the road is found from its length along the route. */
function drawLegs(d) {
  const r = d ? S.routes[d] : null, items = d ? S.plan.items.filter(i => i.day === d) : [];
  const ready = !!(r && !r.pending && r.coords?.length && r.legs?.length && items.length);
  syncGroup('legs', ready ? `${d}:${r.sig}` : '', () => {
    if (!ready) return;
    const cum = [0];
    for (let k = 1; k < r.coords.length; k++) cum.push(cum[k - 1] + hav({ lat: r.coords[k - 1][0], lon: r.coords[k - 1][1] }, { lat: r.coords[k][0], lon: r.coords[k][1] }));
    const scale = (r.dist || cum[cum.length - 1]) / (cum[cum.length - 1] || 1);   // route kilometres per geometry kilometre
    const at = km => { const t = km / scale; let i = 0; while (i < cum.length - 1 && cum[i] < t) i++; return r.coords[i]; };
    const color = DAY_COLORS[(d - 1) % DAY_COLORS.length];
    let acc = 0;
    r.legs.slice(0, items.length + 1).forEach((leg, i) => {
      const cands = [.5, .4, .6, .3, .7].map(f => { const c = at(acc + leg.dist * f); return [c[1], c[0]]; });
      acc += leg.dist;
      const back = i === items.length;
      const m = addMarker('legs', { lat: cands[0][1], lon: cands[0][0], z: 480, interactive: false,
        html: `<div class="lgb ${back ? 'back' : ''}" style="--c:${color}" title="${i === 0 ? 'From your base' : back ? 'Back to your base' : `Stop ${i} to stop ${i + 1}`}"><b>${back ? '↩ ' : ''}${fmtKm(leg.dist)}</b><span>${fmtMin(leg.dur)}</span></div>` });
      m._cands = cands;
    });
  });
}

/** Name tags for the numbered pins, placed so that none covers another tag or a pin: right, left, above, then below.
    A tag with no free spot stays hidden (its stop is still numbered, listed in the banner and in the panel). */
let lblRaf = 0;
function placeLabels() { if (!lblRaf) lblRaf = requestAnimationFrame(() => { lblRaf = 0; placeLabelsNow(); }); }   // at most once a frame
function placeLabelsNow() {
  if (!map || $('#map').classList.contains('far')) return;
  const nodes = [...document.querySelectorAll('#map .np:not(.dim)')];
  if (!nodes.length) return;
  const mks = [...(groups.plan || []), ...(groups.page || [])], legs = groups.legs || [];
  const items = nodes.map(el => {
    const m = mks.find(mk => mk.getElement().contains(el)), ll = m?.getLngLat();
    return ll && { el, pt: map.project(ll), lbl: el.querySelector('.nl'), n: +el.dataset.n };
  }).filter(Boolean).sort((a, b) => a.n - b.n);
  // 1) writes: reset every tag and badge; 2) every layout read in one go; 3) placement maths; 4) writes again
  const legEls = legs.map(m => { const el = m.getElement().firstElementChild; el.style.display = ''; return el; });
  items.forEach(i => { if (i.lbl) i.lbl.className = 'nl'; });
  const box = $('#map').getBoundingClientRect(), top = bannerGap() - 20;
  const legWH = legEls.map(el => [el.offsetWidth, el.offsetHeight]);
  items.forEach(i => { if (i.lbl) { i.w = i.lbl.offsetWidth; i.h = i.lbl.offsetHeight; } });
  const R = 17, G = 6, boxes = items.map(i => ({ x: i.pt.x - R, y: i.pt.y - R, w: 2 * R, h: 2 * R }));   // every pin is an obstacle
  const hit = (a, b) => a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
  const placed = [];
  // distance badges first: each takes the first spot along its stretch of road that is clear of pins and other badges
  const legAt = legs.map((m, k) => {
    const [w, h] = legWH[k];
    for (const c of m._cands || []) {
      const pt = map.project(c), r = { x: pt.x - w / 2, y: pt.y - h / 2, w, h };
      if (r.x < 4 || r.y < top || r.x + w > box.width - 4 || r.y + h > box.height - 4) continue;
      if (boxes.some(o => hit(r, o)) || placed.some(o => hit(r, o))) continue;
      placed.push(r); return c;
    }
    return null;   // no clear spot at this zoom: the banner and the page still give the distance
  });
  items.forEach(i => {
    if (!i.lbl) return;
    const w = i.w, h = i.h;
    const spots = {
      r: { x: i.pt.x + R + G, y: i.pt.y - h / 2 }, l: { x: i.pt.x - R - G - w, y: i.pt.y - h / 2 },
      t: { x: i.pt.x - w / 2, y: i.pt.y - R - G - h }, b: { x: i.pt.x - w / 2, y: i.pt.y + R + G },
    };
    for (const k of ['r', 'l', 't', 'b']) {
      const s = spots[k], r = { x: s.x, y: s.y, w, h };
      if (r.x < 8 || r.y < top || r.x + w > box.width - 8 || r.y + h > box.height - 8) continue;   // off the map or under the banner
      if (placed.some(o => hit(r, o)) || boxes.some(o => hit(r, o) && !(Math.abs(o.x + R - i.pt.x) < 1 && Math.abs(o.y + R - i.pt.y) < 1))) continue;
      i.side = k; placed.push(r); return;
    }
  });
  legs.forEach((m, k) => { if (legAt[k]) m.setLngLat(legAt[k]); else legEls[k].style.display = 'none'; });
  items.forEach(i => { if (i.side) i.lbl.classList.add('on', 'p-' + i.side); });
}

/* ---------- the story: Getting there, then each day, told on the map ---------- */
let storyTimer;
function stopStoryPlay() { S.story.playing = false; clearTimeout(storyTimer); }
const daysWithStops = () => Array.from({ length: S.plan.days }, (_, i) => i + 1).filter(d => S.plan.items.some(i => i.day === d));

/** Open a page of the trip (overview, getting there, stay, a day, eat, tips, cost): the panel and the map change together. */
function storyGo(step, { keepPlay = false } = {}) {
  if (!keepPlay) stopStoryPlay();
  S.story.step = step; jSig = '';
  closePopup();
  if (S.tab !== 'plan') setTab('plan', true);
  syncFar(); renderContent(); refreshMarkers();
  const c = $('#content');
  if (getComputedStyle(c).overflowY === 'visible') window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' }); else c.scrollTop = 0;
  storyFit(step);
  announce(stepTitle(step));
  save();
}
const STEP_TITLE = { all: 'Overview', getting: 'Getting there', stay: 'Where to stay', eat: 'What to eat', know: 'Good to know', cost: 'Estimated cost' };
const stepTitle = s => STEP_TITLE[s] || (s.startsWith('day:') ? `Day ${s.slice(4)}, ${dayLabel(+s.slice(4))}` : '');
function storyFit(step) {
  if (!S.trip || !map) return;
  const pad = { top: bannerGap(), bottom: 70, left: 70, right: 70 };
  if (step.startsWith('day:')) {
    const d = +step.slice(4), pts = S.plan.items.filter(i => i.day === d).map(i => [i.place.lat, i.place.lon]);
    if (S.base) pts.push([S.base.lat, S.base.lon]);
    fitPts(pts, { pad, maxZoom: 14.5 });
  } else if (step === 'stay' || step === 'eat') {
    const pts = (typeof Brief !== 'undefined' ? Brief.pins(step) : []).map(p => [p.lat, p.lon]);
    if (S.base) pts.push([S.base.lat, S.base.lon]);
    fitPts(pts, { pad, maxZoom: 14.5 });
  } else fitJourney();
}
function storyPlay() {
  if (S.story.playing) { stopStoryPlay(); renderStory(); return; }
  const steps = ['getting', ...daysWithStops().map(d => `day:${d}`), 'all'];
  let i = 0; S.story.playing = true;
  const next = () => {
    if (!S.story.playing) return;
    if (i >= steps.length) { stopStoryPlay(); renderStory(); return; }
    storyGo(steps[i++], { keepPlay: true });
    storyTimer = setTimeout(next, 6500);
  };
  next();
}

/** The banner across the top of the map says, in words, what the page on show covers (written in js/brief.js). */
function renderStory() {
  const el = $('#story'); if (!el) return;
  if (!storyVisible() || typeof Brief === 'undefined') { el.hidden = true; return; }
  if (S.story.step.startsWith('day:') && +S.story.step.slice(4) > S.plan.days) S.story.step = 'all';
  el.hidden = false;
  const html = Brief.banner(S.story.step, S.story.playing);
  if (el._html !== html) keepFocus(el, () => { el.innerHTML = el._html = html; });   // rebuild only when something changed
}

/** The rail beside the panel: the whole trip as steps, the one on show marked. */
function renderRail() {
  const el = $('#rail'); if (!el) return;
  const html = S.trip && typeof Brief !== 'undefined' ? Brief.rail(S.story.step) : '';
  if (el._html !== html) keepFocus(el, () => { el.innerHTML = el._html = html; });
}

/* ---------- keeping keyboard focus across a re-render ---------- */
const FOCUS_ATTRS = ['data-act', 'data-cb', 'data-share', 'data-f', 'data-cat', 'data-key', 'data-step', 'data-id', 'data-day', 'data-tab', 'data-k', 'data-v', 'data-q', 'name'];
/** A selector that finds "the same" control after its HTML is rebuilt: its id, else its data attributes. */
function focusSel(el) {
  if (!el || el === document.body) return '';
  if (el.id) return '#' + CSS.escape(el.id);
  const parts = FOCUS_ATTRS.filter(a => el.hasAttribute(a)).map(a => `[${a}="${CSS.escape(el.getAttribute(a))}"]`);
  return parts.length ? el.tagName.toLowerCase() + parts.join('') : '';
}
/** Rewrite `el` with `write()`, then put focus (and a text field's caret) back on the matching control. */
function keepFocus(el, write) {
  const ae = document.activeElement, inside = !!ae && ae !== el && el.contains(ae);
  const sel = inside ? focusSel(ae) : '';
  let caret = null;
  try { if (inside && typeof ae.selectionStart === 'number') caret = [ae.selectionStart, ae.selectionEnd]; } catch { /* not a text field */ }
  write();
  if (!sel || (document.activeElement && document.activeElement !== document.body)) return;
  const n = el.querySelector(sel); if (!n) return;
  n.focus({ preventScroll: true });
  if (caret) try { n.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
}

/* ---------- numbering and photos for the stops ---------- */
/** One running number across the whole trip (1, 2, 3 … never repeating per day), so every stop has its own label. */
function stopNumbers() {
  const m = {}; let n = 0;
  for (let d = 1; d <= S.plan.days; d++) S.plan.items.filter(i => i.day === d).forEach(i => { m[i.key] = ++n; });
  return m;
}
const thumbHtml = p => { const pi = placeIcon(p), src = httpUrl(p.img); return src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph" style="background:${pi.color}">${ico(pi.ic)}</span>`; };

/** Look up a photo for every stop that has none (Wikipedia / Wikimedia Commons), a few at a time. */
const imgTried = new Set();
let imgTimer;
let imgJobs = Promise.resolve();
const ensureImages = () => (imgJobs = Promise.all([imgJobs, runImages()]));   // resolves when every lookup started so far is done
async function runImages() {
  if (!S.trip) return;
  const token = S.token, hint = S.trip.to.city || S.trip.to.name, todo = S.plan.items.filter(i => !i.place.img && !imgTried.has(i.key));
  todo.forEach(i => imgTried.add(i.key));
  let k = 0;
  const refresh = () => { if (token !== S.token) return; clearTimeout(imgTimer); imgTimer = setTimeout(() => { drawPlan(); renderStory(); if (S.tab === 'plan') renderContent(); save(); }, 200); };
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (k < todo.length) {
      const it = todo[k++];
      const r = await API.placeImage(it.place, hint).catch(() => null);
      if (r) { it.place.img = r.url; it.place.imgPage = r.page; it.place.imgCredit = r.credit; refresh(); }
    }
  }));
}

function drawSearch() {
  if (S.tab !== 'search') { clearGroup('search'); return; }
  const list = S.search.places;
  syncGroup('search', list.map(p => p.key).join(','), () => list.forEach(p => {
    const pi = placeIcon(p);
    addMarker('search', { lat: p.lat, lon: p.lon, html: pinHtml(ico(pi.ic), pi.color, 28), key: p.key, popup: () => popupHtml(p), onClick: () => flashCard(p.key) });
  }));
}

function drawAlong() {
  if (S.tab !== 'along') { clearGroup('along'); return; }
  const list = S.along.places;
  syncGroup('along', list.map(p => p.key).join(','), () => list.forEach(p => {
    const pi = placeIcon(p);
    addMarker('along', { lat: p.lat, lon: p.lon, html: pinHtml(ico(pi.ic), pi.color, 28), key: p.key, popup: () => popupHtml(p), onClick: () => flashCard(p.key) });
  }));
}

function fitCat(cat) {
  const pts = visible(cat).slice(0, 60).map(p => [p.lat, p.lon]);
  if (S.base) pts.push([S.base.lat, S.base.lon]);
  if (pts.length > 1) fitPts(pts, { pad: { top: 60, bottom: 40, left: 40, right: 40 }, maxZoom: 15 });
  else if (S.base) map.flyTo({ center: [S.base.lon, S.base.lat], zoom: 13, duration: reduceMotion() ? 0 : 900 });
}

function focusPlace(key) {
  const p = findPlace(key); if (!p) return;
  map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 15), duration: reduceMotion() ? 0 : 800 });
  showPopup(p.lon, p.lat, (markers[key]?.popup || (() => popupHtml(p)))());
}
function flashCard(key) {
  const el = document.querySelector(`.pcard[data-key="${CSS.escape(String(key))}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
}

/* ============================== places data ============================== */
function subtype(cat, t) {
  if (cat === 'transit') {
    if (t.aeroway) return 'airport';
    if (t.station === 'subway') return 'metro station';
    if (t.amenity === 'bus_station') return 'bus station';
    return 'railway station';
  }
  if (t.amenity === 'place_of_worship') return 'place_of_worship';
  return t.tourism || t.historic || t.amenity || t.shop || t.leisure || t.natural || (t.waterway === 'dam' ? 'dam' : '') || 'place';
}

function normalize(cat, e) {
  const t = e.tags || {};
  const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  const name = t['name:en'] || t.name;
  if (lat == null || lon == null || !name) return null;
  const p = { key: e.key || `${cat}:${e.type[0]}${e.id}`, cat, name, lat, lon, tags: t, sub: subtype(cat, t) };
  p.chips = [cat === 'see' ? kindLabel(p) : pretty(p.sub)];
  if (cat === 'food' && t.cuisine) t.cuisine.split(';').slice(0, 3).forEach(c => p.chips.push(pretty(c.trim())));
  p.chips = [...new Set(p.chips)];
  p.score = e.score || 0;   // from the local pack: how well known the place is (Wikipedia, Wikivoyage, tags)
  p.notable = !!(t.wikidata || t.wikipedia) || p.score >= 4;
  if (e.blurb) p.blurb = e.blurb;
  if (e.img) { p.img = e.img; p.imgCredit = 'Wikipedia'; if (e.wiki) p.imgPage = 'https://en.wikipedia.org/wiki/' + encodeURIComponent(e.wiki.replace(/ /g, '_')); }
  if (e.voyage) p.voyage = e.voyage;
  seedDist(p);
  return p;
}

function seedDist(p) {
  p.air = hav(S.base, p);
  p.dist = p.air * 1.35;
  p.dur = p.dist / 28 * 60;
  p.approx = true;
}

const catSeq = {};   // per category: only the newest load (say, after a radius change) may write its results
async function loadCat(cat, force) {
  if (!S.trip || (!force && (S.loading[cat] || S.places[cat]))) return;
  const token = S.token, seq = catSeq[cat] = (catSeq[cat] || 0) + 1, stale = () => token !== S.token || seq !== catSeq[cat];
  S.loading[cat] = true; S.errors[cat] = null; uiUpdate(cat);
  try {
    const C = CATEGORIES[cat], c = S.trip.to, r = S.radius[cat] ?? C.radius;
    let els;
    S.notes[cat] = '';
    const LIMIT = { see: 400, stay: 300, food: 300, shop: 250, transit: 200 };
    try {
      if (typeof PACK === 'undefined') throw new Error('no local pack');
      els = (await PACK.places(cat, c.lat, c.lon, r / 1000)).sort((a, b) => b.score - a.score).slice(0, LIMIT[cat] || 300);   // from the local pack
    } catch {
      try { els = await API.places(C.groups, c.lat, c.lon, r); }
      catch (e) {
      if (stale()) return;
      S.notes[cat] = 'The main map-data server is busy, so this list comes from a backup source and may be shorter.';
      uiUpdate(cat);
      els = await API.nominatimPlaces(FALLBACK_TERMS[cat], c.lat, c.lon, r);
      }
    }
    if (stale()) return;
    const seen = new Set();
    S.places[cat] = els.map(e => normalize(cat, e)).filter(p => p && !seen.has(p.key) && seen.add(p.key));
    if (!S.places[cat].length) S.errors[cat] = 'Nothing found in this radius – try a larger one.';
  } catch (e) {
    if (stale()) return;
    S.errors[cat] = e.message;
  }
  S.loading[cat] = false;
  uiUpdate(cat);
  if (S.places[cat]?.length) {
    if ((TAB_CATS[S.tab] || []).includes(cat)) fitCat(cat);
    enrich(cat);
  }
}

const bKey = () => S.base ? S.base.lat + ',' + S.base.lon : '';
async function enrichList(list, done) {
  const token = S.token, key = bKey();
  const sorted = list.slice().sort((a, b) => a.air - b.air).slice(0, 180);
  for (let i = 0; i < sorted.length; i += 90) {
    const chunk = sorted.slice(i, i + 90);
    try {
      const res = await API.osrmTable(S.base, chunk);
      if (token !== S.token || key !== bKey()) return;
      chunk.forEach((p, j) => { const r = res[j]; if (r && r.dist != null) { p.dist = r.dist; p.dur = r.dur; p.approx = false; } });
    } catch { return; }
    done();
  }
}
const enrich = cat => enrichList(S.places[cat] || [], () => uiUpdate(cat));

function visible(cat) {
  const F = filt(cat);
  let list = (S.places[cat] || []).slice();
  if (F.chip) list = list.filter(p => p.chips.includes(F.chip));
  if (F.q) { const s = F.q.toLowerCase(); list = list.filter(p => p.name.toLowerCase().includes(s)); }
  const by = {
    dist: (a, b) => a.dist - b.dist,
    name: (a, b) => a.name.localeCompare(b.name),
    notable: (a, b) => ((b.score || 0) - (a.score || 0)) || (b.notable - a.notable) || (a.dist - b.dist),
  };
  return list.sort(by[F.sort] || by.dist);
}

function findPlace(key) {
  const cat = key.split(':')[0];
  return (S.places[cat] || []).find(p => p.key === key) || S.plan.items.find(i => i.key === key)?.place;
}

/* ---------- pricing: pre-tax base -> all-in price with itemised taxes & fees ---------- */
const DISCLAIMER = 'Approximate planning prices: typical market rates with taxes and fees added using the rules in force when this was written (India: GST slabs, airport fees, tolls and so on). Real prices vary with date, demand, class and provider, and levies change. Always confirm on the booking site before you pay.';

function stayPrice(base) {
  const X = S.region.tax.stay, lines = [];
  const slab = X.slabs.find(s => base <= s[0]);
  if (slab[1] > 0) lines.push({ label: slab[2], amt: base * slab[1] });
  if (X.fee) lines.push({ label: X.feeLabel, amt: base * X.fee });
  const tax = lines.reduce((s, l) => s + l.amt, 0);
  return { base, lines, tax, total: base + tax };
}

/** Price of ONE unit (person, car, night…). ctx: { cls, km, interstate }. */
function priceOf(kind, base, ctx = {}) {
  if (kind === 'stay') return stayPrice(base);
  let rules = S.region.tax[kind] || [];
  if (!Array.isArray(rules)) rules = rules[ctx.cls] || rules.ac || [];
  const lines = []; let total = base;
  for (const r of rules) {
    if (r.if === 'interstate' && !ctx.interstate) continue;
    if (r.if === 'ac' && (ctx.cls || 'ac') !== 'ac') continue;   // e.g. bus GST: AC coaches only, so the non-AC (low) fare carries none
    const amt = r.pct ? total * r.pct : r.perKm ? r.perKm * (ctx.km || 0) : (r.flat || 0);
    if (amt > 0.5) { lines.push({ label: r.label, amt }); total += amt; }
  }
  return { base, lines, tax: total - base, total };
}

const breakdownHtml = (pr, unit) => `<details class="small"><summary>See taxes, fees &amp; tolls</summary><div class="bd">
  <div class="row between"><span>Typical base price (${esc(unit)})</span><span>${money(pr.base)}</span></div>
  ${pr.lines.map(l => `<div class="row between"><span>+ ${esc(l.label)}</span><span>${money(l.amt)}</span></div>`).join('')}
  <div class="row between bd-t"><b>All-in</b><b>${money(pr.total)}</b></div>
  <div class="muted">Taxes, fees${pr.lines.some(l => /toll|fuel/i.test(l.label)) ? ', fuel &amp; tolls' : ''} ≈ ${Math.round(pr.tax / pr.total * 100)}% of the total</div></div></details>`;


/* ============================== trip planning ============================== */
function regionFor(trip) { return trip.to.cc === 'IN' ? REGIONS.IN : REGIONS.DEFAULT; }

function activateTrip(restore) {
  const T = S.trip;
  S.region = regionFor(T);
  API.setRoadFactor(S.region.roadFactor || 1);
  S.token++;
  S.mode = null; S.search = freshSearch(); S.along = freshAlong(); jSig = '';
  stopStoryPlay(); S.story.step = restore && S.story.step ? S.story.step : 'all';
  $('#gsearch').value = ''; $('#gclear').hidden = true;
  // everything fetched belongs to the trip it was fetched for (restore: the plan, base and choices are kept)
  S.places = {}; S.loading = {}; S.errors = {}; S.notes = {}; S.filters = {}; S.limit = {}; S.radius = {};
  S.reach = null; S.guide = null; S.weather = null; S.routes = {};
  if (!restore) {
    S.stayPick = null; S.bookCtx = null;
    S.plan = { days: nights() + 1, items: [], active: 1 };
    S.base = { name: `${T.to.name} centre`, lat: T.to.lat, lon: T.to.lon, custom: false };
  }
  S.base ||= { name: `${T.to.name} centre`, lat: T.to.lat, lon: T.to.lon, custom: false };
  S.plan.items.forEach(i => { if (i.place.dist == null) seedDist(i.place); });
  syncDays(false);
  S.layers = new Set();
  map.flyTo({ center: [T.to.lon, T.to.lat], zoom: 10, duration: reduceMotion() ? 0 : 1200 });
  setTab(restore && S.tab !== 'search' ? S.tab : 'plan', true);
  loadCat('see'); loadCat('stay'); loadCat('food');
  loadReach();
  loadGuide();
  loadWeather();
  S.plan.items.length && Array.from({ length: S.plan.days }, (_, i) => ensureRoute(i + 1)); ensureImages();
  save();
}

/** OSRM's "no road joins these two" (an island, overseas, an end far from any road), as opposed to a failed request. */
const noRoadErr = e => (typeof API.isNoRoute === 'function' ? API.isNoRoute(e) : /NoRoute|NoSegment/i.test(e?.message || ''));
/** A guessed road only makes sense for a drive that could exist: same country, and not across a continent. */
const roadPlausible = (a, b) => hav(a, b) <= 1500 && !(a.cc && b.cc && a.cc !== b.cc);

/** When the routing service does not answer, the road options stay on offer with an estimate (marked approx.). */
async function roadGuess(a, b) {
  if (typeof API.roadEstimate === 'function') {
    try { const g = await API.roadEstimate(a, b); if (g && Number.isFinite(g.dist) && Number.isFinite(g.dur)) return g; } catch { /* the simple estimate below */ }
  }
  const dist = hav(a, b) * 1.3;
  return { dist, dur: dist / 45 * 60, estimated: true };
}

async function loadReach() {
  const token = S.token, { from, to } = S.trip;
  // railTo / railFrom: the nearest railway station within 60 km of each end. undefined while looking, null when there is
  // none (no train is offered), false when the lookup failed (the train stays on offer), else { name, d }.
  const R = S.reach = { air: hav(from, to), road: null, roadTime: null, coords: null, airports: { from: [], to: [] }, stations: [], loading: true, railTo: undefined, railFrom: undefined };
  uiUpdate('reach');
  try {
    const r = await API.osrmRoute([from, to], true);
    if (token === S.token) { R.road = r.dist; R.roadTime = r.dur; R.coords = r.coords; }
  } catch (e) {
    // "NoRoute"/"NoSegment" is the router's answer that no road joins the two (islands, overseas): flights only, and no
    // estimate. Anything else is a failed request, and an estimate keeps the road options on offer, but only for a drive
    // that could exist. The estimate's straight line is not drawn as a road, and searching along the way stays off.
    if (token === S.token && noRoadErr(e)) R.noRoad = true;
    else if (token === S.token && roadPlausible(from, to)) { const g = await roadGuess(from, to); if (token === S.token) { R.road = g.dist; R.roadTime = g.dur; R.estimated = true; } }
  }
  if (token !== S.token) return;
  if (onJourneyView()) { uiUpdate('reach'); fitJourney(); }
  const ap = (c, r) => API.airports(c.lat, c.lon, r)
    .catch(() => API.nominatimPlaces(['airport'], c.lat, c.lon, r).then(l => l.filter(e => /airport|airfield|aerodrome/i.test(e.tags.name))))
    .then(els => els.map(e => ({
      name: e.tags['name:en'] || e.tags.name, iata: e.tags.iata || '', lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
    })).filter(a => a.lat != null).map(a => ({ ...a, d: hav(c, a) })).sort((a, b) => a.d - b.d).slice(0, 3)).catch(() => []);
  R.transitLoading = true;
  const redraw = () => { uiUpdate('reach'); if (S.tab === 'plan' && S.story.step === 'getting') { renderContent(); refreshMarkers(); } };
  // airports start now, in parallel; they join the page when found
  const wide = c => ap(c, 100000).then(l => l.length ? l : ap(c, 250000));   // a town with no airport nearby still gets its nearest ones
  Promise.all([wide(from), wide(to)]).then(([a1, a2]) => { if (token !== S.token) return; R.airports = { from: a1, to: a2 }; R.loading = false; redraw(); });
  // the stations come first and fast (local data pack); bus stops need the network, so they join the list when they arrive
  const t = await nearTransit(to);
  if (token !== S.token) return;
  R.near = { ...t, stops: [] }; R.stations = [...t.rail, ...t.bus].sort((a, b) => a.d - b.d);
  redraw();
  R.nearFrom = await nearTransit(from);
  if (token !== S.token) return;
  R.transitLoading = false;
  redraw();
  nearBusStops(to, t).then(stops => { if (token === S.token) { R.near.stops = stops; R.stopsDone = true; redraw(); } });
  // the train is offered only with a railway station within reach of both ends (Leh and Port Blair have none)
  const [rt, rf] = await Promise.all([nearestRail(to, t.rail), nearestRail(from, R.nearFrom.rail)]);
  if (token !== S.token) return;
  R.railTo = rt; R.railFrom = rf;
  redraw();
}

const RAIL_KM = 60;
/** The nearest railway station within 60 km: { name, d }, null when there is none, false when the lookup failed. */
async function nearestRail(c, near) {
  if (near?.length) return { name: near[0].name, d: near[0].d };
  try {
    const els = await API.stations(c.lat, c.lon, RAIL_KM * 1000);
    const best = (els || []).filter(e => e.tags?.railway === 'station' && (e.tags['name:en'] || e.tags.name))
      .map(e => ({ name: e.tags['name:en'] || e.tags.name, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon })).filter(a => a.lat != null)
      .map(a => ({ name: a.name, d: hav(c, a) })).sort((a, b) => a.d - b.d)[0];
    return best && best.d <= RAIL_KM ? best : null;
  } catch { return false; }   // not in the pack and Overpass down: unknown, so the train stays on offer
}

/** The nearest railway stations, bus stations and (optionally) named bus stops around a place, nearest first. */
async function nearTransit(c) {
  const sub = e => e.tags.railway === 'station' ? 'railway station' : e.tags.highway === 'bus_stop' ? 'bus stop' : 'bus station';
  const shape = els => {
    const seen = new Set(), out = [];
    els.map(e => ({ name: e.tags['name:en'] || e.tags.name, sub: sub(e), lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, code: e.tags.ref || e.tags['railway:ref'] || '', tags: e.tags }))
      .filter(a => a.name && a.lat != null && !/work ?shop|garage|parking|godown|yard/i.test(a.name)).map(a => ({ ...a, d: hav(c, a) })).sort((a, b) => a.d - b.d)
      .forEach(a => { const k = a.sub + ':' + a.name.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(a); } });   // OSM often maps one station twice
    return out;
  };
  let list = [];
  try {
    list = shape(await API.stations(c.lat, c.lon, 12000)
      .catch(() => API.nominatimPlaces(['railway station', 'bus station'], c.lat, c.lon, 12000)));
  } catch { /* optional */ }
  return { rail: list.filter(a => a.sub === 'railway station').slice(0, 4), bus: list.filter(a => a.sub === 'bus station').slice(0, 4), shape };
}

/** Named bus stops in the centre (the data pack only holds stations, so this asks Overpass; best effort). */
async function nearBusStops(c, t) {
  try {
    const have = new Set([...t.rail, ...t.bus].map(a => a.name.toLowerCase()));
    return t.shape(await API.busStops(c.lat, c.lon, 2500)).filter(a => !have.has(a.name.toLowerCase())).slice(0, 4);
  } catch { return []; }   // Overpass is often busy: the stations above still stand
}

async function loadGuide() {
  const token = S.token, to = S.trip.to;
  const names = [...new Set([to.city, to.name, to.label.split(',')[0]].filter(Boolean))];
  for (const n of names) {
    try { const g = await API.guide(n); if (g) { if (token === S.token) { S.guide = g; uiUpdate('overview'); } return; } } catch { break; }
  }
  if (token === S.token) { S.guide = false; uiUpdate('overview'); }
}

async function loadWeather() {
  const token = S.token, to = S.trip.to;
  try { const w = await API.weather(to.lat, to.lon); if (token === S.token) { S.weather = w; uiUpdate('overview'); } }
  catch { if (token === S.token) { S.weather = false; uiUpdate('overview'); } }
}

function setBase(p, custom = true) {
  S.base = { name: p.name, lat: p.lat, lon: p.lon, custom };
  S.routes = {};
  Object.values(S.places).forEach(list => (list || []).forEach(seedDist));
  Object.keys(S.places).forEach(c => S.places[c]?.length && enrich(c));
  Array.from({ length: S.plan.days }, (_, i) => ensureRoute(i + 1));
  refreshMarkers(); renderContent(); save();
  toast(custom ? `Base set to ${p.name}` : 'Base reset to city centre');
}

/* ============================== cost model ============================== */
function calcModes() {
  const T = S.trip, R = S.region, rc = S.reach;
  if (!T || !rc) return [];
  const pax = T.travelers, air = rc.air, road = rc.road, domestic = T.from.cc === T.to.cc;
  const interstate = !!(T.from.state && T.to.state && T.from.state !== T.to.state);
  const out = [];
  /* lo/hi are pre-tax base prices per unit; each end is taxed separately, the breakdown uses the midpoint. */
  const add = ({ id, ico, name, time, kind, lo, hi, units, ctx = {}, unit, per, note, roundTrip }) => {
    const c = k => ({ ...ctx, ...(ctx[k] || {}) });
    const pl = priceOf(kind, lo, c('lo')), ph = priceOf(kind, hi, c('hi')), pm = priceOf(kind, (lo + hi) / 2, c('mid'));
    out.push({
      id, ico, name, time, roundTrip, unit, note, breakdown: pm,
      lo: pl.total * units, hi: ph.total * units, taxMid: pm.tax * units,
      per: per(pl.total * units, ph.total * units), perUnit: range(pl.total, ph.total),
    });
  };
  const perPerson = (a, b) => `${range(a / pax, b / pax)} per person, all-in`;
  if (air >= R.flight.minKm) {
    const f = R.flight, one = f.base + f.perKm * air;
    add({ id: 'flight', ico: 'plane', name: 'Flight', time: air / f.speed * 60 + f.overhead, kind: 'flight', lo: one * f.lo, hi: one * f.hi, units: pax,
      unit: 'per person, one-way', per: perPerson,
      note: `Door-to-door includes ~${f.overhead / 60} h for airport transfers, check-in & security. Fares swing a lot with booking date.` });
  }
  if (road && domestic && !rc.noRoad && (!rc.estimated || roadPlausible(T.from, T.to))) {
    const { train: tr, bus, cab, selfDrive: sd } = R;
    const approx = rc.estimated ? ' The road distance is approximate: the routing service did not answer.' : '';
    // a railway station within 60 km of both ends; while that is still being looked up the train waits (no flashing)
    const rail = rc.railTo !== undefined && rc.railFrom !== undefined && rc.railTo !== null && rc.railFrom !== null;
    if (rail && road >= tr.minKm && road <= tr.maxKm) {
      add({ id: 'train', ico: 'train', name: 'Train', time: road / tr.speed * 60 + 45, kind: 'train', lo: tr.base + tr.lo * road, hi: tr.base + tr.hi * road, units: pax,
        ctx: { lo: { cls: 'sl' }, hi: { cls: 'ac' }, mid: { cls: 'ac' } }, unit: 'per person, Sleeper to AC', per: perPerson,
        note: 'Low end is a basic sleeper-type class, high end a premium AC class. Check station-to-hotel transfer time. The map shows the road corridor, not the rail line.' + approx });
    }
    if (road >= bus.minKm && road <= bus.maxKm) {
      add({ id: 'bus', ico: 'bus', name: 'Bus', time: road / bus.speed * 60 + 20, kind: 'bus', lo: bus.base + bus.lo * road, hi: bus.base + bus.hi * road, units: pax,
        ctx: { lo: { cls: 'nonac' }, hi: { cls: 'ac' }, mid: { cls: 'ac' } }, unit: 'per person, non-AC to AC', per: perPerson, note: 'Sleeper & AC coaches run overnight on many routes.' + approx });
    }
    const cars = Math.ceil(pax / cab.seats), cost = Math.max(cab.min, cab.perKm * road);
    // same driving time the map shows, plus a 20-minute break for every 4 hours at the wheel
    const driveMin = rc.roadTime ? rc.roadTime + Math.floor(rc.roadTime / 240) * 20 : road / cab.speed * 60;
    add({ id: 'cab', ico: 'car', name: 'Cab (one-way drop)', time: driveMin + 10, kind: 'cab', lo: cost * .9, hi: cost * 1.35, units: cars,
      ctx: { km: road, interstate }, unit: 'per car', per: (a, b) => `${range(a, b)} for ${cars} car${cars > 1 ? 's' : ''}, all-in`,
      note: `Door-to-door and flexible stops. Tolls${interstate ? ' and an inter-state permit' : ''} are included; parking and night charges may be extra.${approx}` });
    if (road <= sd.maxKm) {
      const days = nights() + 1;
      add({ id: 'self', ico: 'key', name: 'Self-drive (round trip)', time: driveMin, kind: 'rental', lo: sd.perDay * days * .85, hi: sd.perDay * days * 1.4, units: cars, roundTrip: true,
        ctx: { km: road }, unit: `per car, ${days} days`, per: (a, b) => `${range(a, b)} for the whole trip, all-in`,
        note: `Rental for ${days} days plus GST, fuel and tolls both ways; you keep the car at the destination. A refundable deposit is usually held on top.${approx}` });
    }
  }
  const fast = Math.min(...out.filter(m => m.id !== 'self').map(m => m.time));
  const cheap = Math.min(...out.map(m => m.lo / (m.id === 'self' ? 2 : 1)));
  out.forEach(m => { m.fastest = m.time === fast; m.cheapest = m.lo / (m.id === 'self' ? 2 : 1) === cheap; });
  return out;
}

function calcBudget() {
  const T = S.trip, R = S.region, pax = T.travelers, tier = T.tier, n = nights(), days = n + 1;
  const cheapest = activeMode();   // the mode the traveller picked, else the recommended one (the same one the map shows)
  const rooms = Math.ceil(pax / 2);
  const row = (k, ic, kind, lo, hi, sub, mult = 1) => ({
    k, ic, sub, lo: priceOf(kind, lo).total * mult, hi: priceOf(kind, hi).total * mult, tax: priceOf(kind, (lo + hi) / 2).tax * mult,
  });
  const trips = cheapest ? (cheapest.roundTrip ? 1 : 2) : 0;
  const rows = [
    { k: 'Getting there & back', ic: 'plane', sub: cheapest?.name, lo: (cheapest?.lo || 0) * trips, hi: (cheapest?.hi || 0) * trips, tax: (cheapest?.taxMid || 0) * trips },
    S.stayPick
      ? row('Stay', 'bed', 'stay', S.stayPick.base * .9, S.stayPick.base * 1.2, `${S.stayPick.name}: ${S.stayPick.perBed ? pax + ' bed' + (pax > 1 ? 's' : '') : rooms + ' room' + (rooms > 1 ? 's' : '')} × ${n} night${n > 1 ? 's' : ''}`, n * (S.stayPick.perBed ? pax : rooms))
      : row('Stay', 'bed', 'stay', R.stay.hotel * tier * .7, R.stay.hotel * tier * 1.4, `${rooms} room${rooms > 1 ? 's' : ''} × ${n} night${n > 1 ? 's' : ''}, incl. room taxes`, n * rooms),
    row('Food', 'utensils', 'food', R.food * tier * pax * days * .8, R.food * tier * pax * days * 1.25, 'incl. GST & service charge'),
    row('Local transport', 'car', 'ride', R.local * Math.ceil(pax / 3) * days * .8 * tier, R.local * Math.ceil(pax / 3) * days * 1.4 * tier, 'cabs & autos, incl. tax'),
    row('Sights & shopping', 'bag', 'act', R.act * pax * days * tier * .7, R.act * pax * days * tier * 1.5, 'entry fees incl. tax'),
  ];
  const lo = rows.reduce((s, r) => s + r.lo, 0), hi = rows.reduce((s, r) => s + r.hi, 0), tax = rows.reduce((s, r) => s + r.tax, 0);
  return { rows, lo, hi, tax };
}

/* ============================== views ============================== */
function uiUpdate(cat) {
  renderLayerBar();
  if (S.tab === 'plan' || S.tab === 'reach') { if (cat === 'reach' || cat === 'overview' || cat === 'stay' || cat === 'food' || S.tab === 'plan') renderContent(); }
  (TAB_CATS[S.tab] || []).forEach(refreshList);
  refreshMarkers();
}

function renderTabs() {
  const cur = groupOf(S.tab)?.id, focusId = GROUPS.some(g => g.id === cur) ? cur : GROUPS[0].id;   // one tab is always reachable with Tab
  $('#tabs').innerHTML = GROUPS.map(g =>
    `<button class="tab ${cur === g.id ? 'on' : ''}" id="tab-${g.id}" role="tab" aria-selected="${cur === g.id}" aria-controls="content" tabindex="${g.id === focusId ? 0 : -1}" data-act="tab" data-tab="${g.id}">${ico(g.ico)}<span>${g.label}</span></button>`).join('');
  if (cur) $('#content').setAttribute('aria-labelledby', 'tab-' + cur); else $('#content').removeAttribute('aria-labelledby');
}

function renderLayerBar() {
  $('#layerbar').innerHTML = LAYER_ORDER.map(cat => {
    const C = CATEGORIES[cat], n = S.places[cat]?.length;
    return `<button class="lchip ${S.layers.has(cat) ? 'on' : ''}" data-act="layer" data-cat="${cat}">${ico(CAT_ICON[cat], 'xs')}${C.label}${S.loading[cat] ? ' <small>…</small>' : n != null ? ` <small>${n}</small>` : ''}</button>`;
  }).join('');
}

let enterTimer;
function setTab(tab, silent) {
  if (tab === 'overview') tab = 'plan';   // the old overview is now the Trip Book
  S.tab = tab;
  $('.panel').dataset.mode = groupOf(tab)?.id || (tab === 'search' ? 'explore' : 'plan');
  jSig = '';
  const g = groupOf(tab); if (g) lastLeaf[g.id] = tab;
  $('#content').classList.add('enter'); clearTimeout(enterTimer); enterTimer = setTimeout(() => $('#content').classList.remove('enter'), 600);
  renderTabs();
  const cats = TAB_CATS[tab] || [];
  S.layers = new Set(cats);
  cats.forEach(c => S.places[c] ? fitCat(c) : loadCat(c));
  renderLayerBar(); renderContent(); refreshMarkers();
  if (onJourneyTab() && S.trip) fitJourney();
  if (tab === 'plan') {
    for (let d = 1; d <= S.plan.days; d++) ensureRoute(d);
    if (storyVisible()) storyFit(S.story.step);
  } else stopStoryPlay();
  $('#content').scrollTop = 0;
  if (!silent) save();
}

/* Every change asks for a render; the page is rebuilt at most once a frame, however many answers arrive in between.
   Scroll position and the focused control survive the rebuild. */
let renderRaf = 0;
function renderContent() { if (!renderRaf) renderRaf = requestAnimationFrame(renderNow); }
function renderNow() {
  cancelAnimationFrame(renderRaf); renderRaf = 0;
  const V = { search: viewSearch, reach: viewReach, along: viewAlong, stay: () => viewCat('stay'), move: viewMove, eat: () => viewCat('food'), shop: () => viewCat('shop'), see: () => viewCat('see'), plan: viewBook };
  const c = $('#content'), st = c.scrollTop;
  keepFocus(c, () => {
    c.innerHTML = S.trip ? segControl() + (V[S.tab] || viewBook)() : viewHome();
    renderPill(); renderRail(); renderStory();
    $('.panel').dataset.home = S.trip ? '0' : '1';
    c.scrollTop = st;
    (TAB_CATS[S.tab] || []).forEach(refreshList);
  });
}

const fineprint = () => `<details class="fine"><summary>${ico('info', 'xs')} Prices are estimates · data credits</summary><p>${DISCLAIMER}</p><p>Places: © OpenStreetMap contributors (ODbL). Descriptions: Wikipedia and Wikivoyage (CC BY-SA 4.0). Photos: Wikimedia Commons, each under its own licence (open a photo for its source page).${typeof PACK !== 'undefined' && PACK.has() ? ` Local India data pack built ${esc(PACK.manifest().built)}.` : ''}</p></details>`;
const skeleton = n => Array.from({ length: n }, () => '<div class="skel-card"><i></i><div><b></b><b></b></div></div>').join('');
const needTrip = () => `<div class="empty">${ico('compass')}<p><b>Plan a trip first</b></p><p>Tell the assistant where you are going, or open the trip pill at the top.</p></div>`;
const spinner = t => `<div class="muted"><span class="spinner"></span>${t}</div>`;
const sec = (ic, title, extra = '') => `<h3>${ico(ic, 'xs')}${title}${extra}</h3>`;
const linkBtns = (arr, cls = 'btn sm') => arr.map(([n, u]) => `<a class="${cls}" target="_blank" rel="noopener" href="${esc(u)}">${esc(n)} ${ico('link', 'xs')}</a>`).join('');

function excerpt(text, max = 1400) {
  if (!text) return '';
  let t = text.replace(/^=+\s*(.*?)\s*=+$/gm, '$1:').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > max) t = t.slice(0, max).replace(/\s\S*$/, '') + '…';
  return esc(t);
}
function guideBlock(title, keys, max) {
  if (S.guide === null) return `<div class="box">${spinner('Loading local guide…')}</div>`;
  if (!S.guide) return '';
  const k = keys.find(k => S.guide.sections[k]);
  if (!k) return '';
  return `<details class="box"><summary>${title}</summary><div class="excerpt">${excerpt(S.guide.sections[k], max)}</div>
    <div class="small muted">Source: <a href="${esc(S.guide.url)}" target="_blank" rel="noopener">Wikivoyage</a> (CC BY-SA)</div></details>`;
}

/* ---------- the Trip Book and the home screen (see js/brief.js) ---------- */
const viewBook = () => (typeof Brief !== 'undefined' ? Brief.book() : '');
const viewHome = () => (typeof Brief !== 'undefined' ? Brief.home() : '');

/** The trip summary in the top bar; it opens the trip details form. */
function renderPill() {
  const pill = $('#tripPill'); if (!pill) return;
  const T = S.trip;
  pill.innerHTML = T
    ? `<span class="tp-route">${esc(T.from.city || T.from.name)} <i>→</i> ${esc(T.to.city || T.to.name)}</span><span class="tp-meta">${esc(dayLabel(1))} · ${nights()}n · ${T.travelers} · ${tierName(T.tier)}</span>`
    : `<span class="tp-route">Plan a trip</span>`;
  pill.setAttribute('aria-label', T ? `Trip details: ${tripTitle(T)}, ${nights()} nights, ${T.travelers} travellers` : 'Plan a trip');
  $('#btnShare').hidden = $('#btnNew').hidden = !T;
  if (!T) closeShareMenu();
}

/* ---------- get there ---------- */
function viewReach() {
  if (!S.trip) return needTrip();
  const T = S.trip, rc = S.reach, R = S.region;
  if (!rc) return spinner('Loading…');
  const modes = calcModes(), sel = selMode();
  const date = T.start || '';
  const ap = rc.airports, fi = ap.from[0]?.iata, ti = ap.to[0]?.iata;
  const fromN = T.from.city || T.from.name, toN = T.to.city || T.to.name;
  const gf = `https://www.google.com/travel/flights?q=${q(`Flights from ${fromN} to ${toN} on ${date}`)}`;
  const sky = fi && ti ? `https://www.skyscanner.net/transport/flights/${fi.toLowerCase()}/${ti.toLowerCase()}/${date.slice(2).replace(/-/g, '')}/?adults=${T.travelers}` : '';
  const kayak = fi && ti ? `https://www.kayak.com/flights/${fi}-${ti}/${date}/${T.travelers}adults` : '';
  const r2r = `https://www.rome2rio.com/map/${q(fromN)}/${q(toN)}`;
  const gmaps = m => `https://www.google.com/maps/dir/?api=1&origin=${q(fromN)}&destination=${q(toN)}&travelmode=${m}`;
  const links = {
    flight: [['Google Flights', gf], ...(sky ? [['Skyscanner', sky]] : []), ...(kayak ? [['Kayak', kayak]] : []), ...R.links.flightExtra],
    train: [...R.links.train, ['Google Maps transit', gmaps('transit')]],
    bus: [...R.links.bus, ['Google Maps transit', gmaps('transit')]],
    cab: [...R.links.cab, ['Google Maps', gmaps('driving')]],
    self: [...R.links.rent, ['Google Maps', gmaps('driving')]],
  };
  const card = m => `<div class="box mode ${m.id === sel ? 'sel' : ''}" data-act="mode" data-id="${m.id}" role="button" tabindex="0" aria-pressed="${m.id === sel}" title="Click to show this journey on the map"><div class="mi">${ico(m.ico)}</div><div>
    <div class="row between"><h4>${m.name}</h4><span class="small"><b>${fmtMin(m.time)}</b></span></div>
    <div class="price">${m.per}</div>
    <div class="row" style="margin:5px 0">${m.fastest ? `<span class="tag good">${ico('clock', 'xs')}Fastest</span>` : ''}${m.cheapest ? `<span class="tag good">${ico('wallet', 'xs')}Cheapest</span>` : ''}${m.roundTrip ? '' : `<span class="tag">Group total ${range(m.lo, m.hi)} one-way</span>`}<span class="tag good">all taxes &amp; fees included</span></div>
    <div class="small muted">${m.note}</div>
    ${breakdownHtml(m.breakdown, m.unit)}
    <div class="link-row">${linkBtns(links[m.id] || [])}</div></div></div>`;
  const apList = (arr, label) => arr.length ? `<div class="small"><b>${esc(label)}</b></div>${arr.map(a => `<div class="row between small" style="padding:3px 0"><span>${ico('plane', 'xs')} ${esc(a.name)} ${a.iata ? `<span class="tag">${esc(a.iata)}</span>` : ''}</span><span class="muted">${fmtKm(a.d)} from centre</span></div>`).join('')}` : '';
  return `
  <div class="hero"><div class="hero-route"><div><small>From</small><b>${esc(fromN)}</b></div><div class="hero-line">${ico('plane')}</div><div style="text-align:right"><small>To</small><b>${esc(toN)}</b></div></div>
    <div class="hero-meta">${fmtKm(rc.air)} straight-line${rc.road ? ` · ${rc.estimated ? '≈ ' : ''}${fmtKm(rc.road)} by road (${fmtMin(rc.roadTime)} driving${rc.estimated ? ', approx.' : ''})` : ' · no road connection found'} · ${T.travelers} traveller${T.travelers > 1 ? 's' : ''}${date ? ' · ' + esc(dayLabel(1)) : ''}</div></div>
  ${rc.loading && !modes.length ? spinner('Comparing options…') : ''}
  ${modes.length ? '<p class="small muted" style="margin:0 0 8px">Tap an option to see its journey on the map.</p>' : ''}
  ${modes.map(card).join('') || (rc.loading ? '' : '<div class="box">For this distance, check the multi-modal planner below.</div>')}
  <div class="link-row" style="margin-top:0"><a class="btn" target="_blank" rel="noopener" href="${r2r}">${ico('globe', 'xs')} All options on Rome2Rio ${ico('link', 'xs')}</a></div>
  ${sec('plane', 'Airports &amp; stations')}
  <div class="box">
    ${rc.loading && !ap.from.length ? spinner('Finding airports…') : ''}
    ${apList(ap.from, `Near ${fromN}`)}${apList(ap.to, `Near ${toN}`)}
    ${!rc.loading && !ap.from.length && !ap.to.length ? '<div class="small muted">No commercial airports found within 100 km of either city.</div>' : ''}
    ${rc.stations.length ? `<div class="small" style="margin-top:8px"><b>Stations near ${esc(toN)}</b></div>${rc.stations.map(a => `<div class="row between small" style="padding:3px 0"><span>${ico(a.sub === 'bus station' ? 'bus' : 'train', 'xs')} ${esc(a.name)}${a.code ? ` <span class="tag">${esc(a.code)}</span>` : ''}</span><span class="muted">${fmtKm(a.d)}</span></div>`).join('')}` : ''}
  </div>
  ${fineprint()}`;
}

/* ---------- category tabs (stay / eat / shop / see) ---------- */
const SORTS = {
  stay: [['dist', 'Nearest'], ['name', 'A–Z']],
  food: [['dist', 'Nearest'], ['name', 'A–Z']],
  shop: [['dist', 'Nearest'], ['name', 'A–Z']],
  see: [['notable', 'Top sights'], ['dist', 'Nearest'], ['name', 'A–Z']],
  transit: [['dist', 'Nearest'], ['name', 'A–Z']],
};
const RADII = [1, 2, 3, 5, 8, 12, 20, 30];

function toolbar(cat) {
  const F = filt(cat), r = (S.radius[cat] ?? CATEGORIES[cat].radius) / 1000;
  const radii = [...new Set([...RADII, r])].sort((a, b) => a - b);
  return `<div class="toolbar">
    <input type="search" placeholder="Filter ${CATEGORIES[cat].label.toLowerCase()}…" value="${esc(F.q)}" data-f="q" data-cat="${cat}">
    <select data-f="sort" data-cat="${cat}" title="Sort">${SORTS[cat].map(([v, l]) => `<option value="${v}" ${F.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select data-f="radius" data-cat="${cat}" title="Search radius around city centre">${radii.map(v => `<option value="${v}" ${v === r ? 'selected' : ''}>${v} km</option>`).join('')}</select>
  </div><div id="pchips-${cat}"></div>`;
}

function viewCat(cat) {
  if (!S.trip) return needTrip();
  const T = S.trip, city = T.to.city || T.to.name;
  let intro = '';
  if (cat === 'stay') {
    const d = { ci: T.start, co: T.end }, n = nights();
    const air = `https://www.airbnb.com/s/${q(city)}/homes?checkin=${d.ci}&checkout=${d.co}&adults=${T.travelers}`;
    const bk = `https://www.booking.com/searchresults.html?ss=${q(city)}&checkin=${d.ci}&checkout=${d.co}&group_adults=${T.travelers}&no_rooms=${Math.ceil(T.travelers / 2)}`;
    const ag = `https://www.agoda.com/search?textToSearch=${q(city)}&checkIn=${d.ci}&checkOut=${d.co}&adults=${T.travelers}`;
    const gh = `https://www.google.com/travel/search?q=${q('hotels in ' + city)}`;
    const R = S.region, style = ['budget', 'comfort', 'premium'][[.6, 1, 2].indexOf(T.tier)] || 'comfort';
    const kinds = [['hostel', 'Hostel / dorm bed'], ['guest_house', 'Guest house / homestay'], ['apartment', 'Apartment'], ['hotel', 'Hotel'], ['resort', 'Resort']];
    const rates = kinds.map(([k, l]) => `<div class="rate"><span>${l}</span><b>${range(priceOf('stay', R.stay[k] * T.tier * .8).total, priceOf('stay', R.stay[k] * T.tier * 1.3).total)}</b></div>`).join('');
    intro = `<div class="box"><h4>Typical nightly rates in ${esc(city)}</h4>
      <div class="small muted">Per room, ${style} style, all taxes and fees included. OpenStreetMap has no prices, so these are estimates for each kind of stay, not quotes for the places listed below.</div>
      <div class="rates">${rates}</div>
      <div class="small muted" style="margin-top:12px">Check real prices and availability for ${n} night${n > 1 ? 's' : ''}, ${T.travelers} guest${T.travelers > 1 ? 's' : ''} (dates pre-filled):</div>
      <div class="link-row" style="margin-top:6px">${linkBtns([['Airbnb', air], ['Booking.com', bk], ['Agoda', ag], ['Google Hotels', gh], ...S.region.links.stayExtra], 'btn sm solid')}</div>
      ${fineprint()}</div>`;
  } else if (cat === 'food') intro = guideBlock('What to eat here', ['eat'], 1100);
  else if (cat === 'shop') intro = guideBlock('What to buy here', ['buy'], 1100);
  else if (cat === 'see') intro = guideBlock('Highlights', ['see'], 1100);
  return `${intro}${toolbar(cat)}<div id="plist-${cat}"></div>`;
}

function refreshList(cat) {
  const list = $('#plist-' + cat); if (!list) return;
  const chipsEl = $('#pchips-' + cat);
  const F = filt(cat), C = CATEGORIES[cat];
  if (S.loading[cat]) { list.innerHTML = skeleton(3); if (chipsEl) chipsEl.innerHTML = ''; return; }
  if (S.errors[cat] && !S.places[cat]?.length) {
    list.innerHTML = `<div class="err">${esc(S.errors[cat])}</div><button class="btn sm" data-act="retry" data-cat="${cat}">${ico('refresh', 'xs')} Retry</button>`;
    if (chipsEl) chipsEl.innerHTML = ''; return;
  }
  const all = S.places[cat] || [];
  if (chipsEl) {
    const counts = {};
    all.forEach(p => p.chips.forEach(c => counts[c] = (counts[c] || 0) + 1));
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
    chipsEl.innerHTML = top.length ? `<div class="chips scroll"><button class="chip ${F.chip ? '' : 'on'}" data-act="chip" data-cat="${cat}" data-v="">All ${all.length}</button>${top.map(([c, n]) => `<button class="chip ${F.chip === c ? 'on' : ''}" data-act="chip" data-cat="${cat}" data-v="${esc(c)}">${esc(c)} ${n}</button>`).join('')}</div>` : '';
  }
  const items = visible(cat), lim = S.limit[cat] || 20;
  list.innerHTML = (S.notes[cat] ? `<p class="note">${esc(S.notes[cat])}</p>` : '')
    + (items.length ? `<div class="small muted" style="margin:2px 0 7px">${items.length} result${items.length > 1 ? 's' : ''} · distance &amp; drive time from <b>${esc(S.base.name)}</b></div>` : '')
    + items.slice(0, lim).map(cardHtml).join('')
    + (items.length > lim ? `<button class="btn" data-act="more" data-cat="${cat}">Show ${Math.min(20, items.length - lim)} more</button>` : '')
    + (!items.length ? '<div class="empty">No matches. Try clearing filters or widening the radius.</div>' : '');
}

function distBlock(p) {
  if (p.along != null) {
    const atEnd = S.reach.road - p.along < 0.5;
    const head = p.along < 0.5 ? 'At the start' : atEnd ? 'At the end' : `${fmtKm(p.along)}`;
    return `<div class="pc-dist"><b>${head}</b>${p.along < 0.5 || atEnd ? `near ${esc(p.along < 0.5 ? (S.trip.from.city || S.trip.from.name) : (S.trip.to.city || S.trip.to.name))}` : `from ${esc(S.trip.from.city || S.trip.from.name)}`}<br>${fmtKm(p.off)} off route</div>`;
  }
  const walk = p.dist <= 2.5 ? ` · walk ${fmtMin(p.dist / 4.8 * 60)}` : '';
  return `<div class="pc-dist"><b>${p.approx ? '≈ ' : ''}${fmtKm(p.dist)}</b>${ico('car', 'xs')} ${p.approx ? '≈ ' : ''}${fmtMin(p.dur)}${walk}</div>`;
}

function detailTags(p) {
  const t = p.tags, out = [];
  const stars = parseFloat(t.stars);
  if (stars) out.push(`<span class="tag warn">${'★'.repeat(Math.min(5, Math.round(stars)))}</span>`);
  if (p.notable && p.cat === 'see') out.push(`<span class="tag good">${ico('star', 'xs')}Notable</span>`);
  if (p.cat === 'food' && ['yes', 'only'].includes(t['diet:vegetarian'])) out.push(`<span class="tag good">${ico('leaf', 'xs')}Veg-friendly</span>`);
  if (t.cuisine && p.cat === 'food') out.push(`<span class="tag">${esc(t.cuisine.split(';').slice(0, 2).map(pretty).join(', '))}</span>`);
  if (t.opening_hours) out.push(`<span class="tag" title="${esc(t.opening_hours)}">${ico('clock', 'xs')}${esc(t.opening_hours.length > 30 ? t.opening_hours.slice(0, 28) + '…' : t.opening_hours)}</span>`);
  if (['wlan', 'yes', 'wifi'].includes(t.internet_access)) out.push('<span class="tag">Wi-Fi</span>');
  if (t.fee === 'no') out.push('<span class="tag good">Free entry</span>');
  if (t.iata) out.push(`<span class="tag">${esc(t.iata)}</span>`);
  return out.slice(0, 4).join('');
}

function actionsHtml(p, popup) {
  const t = p.tags || {}, city = S.trip.to.city || S.trip.to.name;
  const inPlan = S.plan.items.some(i => i.key === p.key);
  const web = safeUrl(t.website || t['contact:website']);
  const tel = (t.phone || t['contact:phone'] || '').replace(/[^+\d]/g, '');
  const ib = (href, icon, title) => `<a class="ibtn" target="_blank" rel="noopener" href="${esc(href)}" title="${title}" aria-label="${title}">${ico(icon)}</a>`;
  const mapBtn = popup ? '' : `<button class="ibtn" data-act="focus" data-key="${esc(p.key)}" title="Show on map" aria-label="Show on map">${ico('pin')}</button>`;
  const extras = `${web ? ib(web, 'link', 'Website') : ''}${tel ? `<a class="ibtn" href="tel:${esc(tel)}" title="Call" aria-label="Call">${ico('phone')}</a>` : ''}`;
  if (p.along != null) {   // a stop on the way: offer the route via this place instead of itinerary actions
    const { from, to } = S.trip;
    const via = `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}&waypoints=${p.lat},${p.lon}&travelmode=driving`;
    return `<a class="btn sm solid" target="_blank" rel="noopener" href="${via}">${ico('route', 'xs')}Route via here</a>${mapBtn}
      ${ib(`https://www.google.com/maps/search/?api=1&query=${q(p.name + ' ' + p.lat + ',' + p.lon)}`, 'star', 'Reviews on Google Maps')}${extras}`;
  }
  const dir = `https://www.google.com/maps/dir/?api=1&origin=${S.base.lat},${S.base.lon}&destination=${p.lat},${p.lon}&travelmode=driving`;
  const rev = `https://www.google.com/maps/search/?api=1&query=${q(p.name + ' ' + city)}`;
  const px = `https://www.google.com/travel/search?q=${q(p.name + ' ' + city)}`;
  return `<button class="btn sm solid" data-act="plan-add" data-key="${esc(p.key)}">${ico(inPlan ? 'check' : 'plus', 'xs')}${inPlan ? 'In plan' : 'Add to plan'}</button>${mapBtn}
    ${p.cat === 'stay' ? `<button class="ibtn" data-act="set-base" data-key="${esc(p.key)}" title="Measure distances from here" aria-label="Use as base">${ico('home')}</button>` : ''}
    ${ib(dir, 'nav', 'Directions')}
    ${['food', 'shop', 'see'].includes(p.cat) ? ib(rev, 'star', 'Reviews on Google Maps') : p.cat === 'stay' ? ib(px, 'wallet', 'Compare prices on Google Hotels') : ''}${extras}`;
}

function cardHtml(p) {
  const pi = placeIcon(p), t = p.tags;
  const addr = p.addr || [t['addr:street'], t['addr:suburb'] || t['addr:city']].filter(Boolean).join(', ');
  const img = httpUrl(p.img);
  return `<article class="pcard" data-key="${esc(p.key)}">
    <div class="pc-top"><div class="pc-ico" style="--c:${pi.color}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ico(pi.ic)}</div>
      <div class="pc-main"><h4>${esc(p.name)}</h4><div class="pc-sub">${esc(kindLabel(p))}${addr ? ' · ' + esc(addr) : ''}</div></div>${distBlock(p)}</div>
    ${p.blurb ? `<div class="pc-blurb">${esc(p.blurb)}</div>` : ''}
    ${detailTags(p) ? `<div class="pc-meta">${detailTags(p)}</div>` : ''}
    <div class="pc-actions">${actionsHtml(p, false)}</div></article>`;
}

function popupHtml(p) {
  const img = httpUrl(p.img), page = httpUrl(p.imgPage) || img, url = httpUrl(p.url);
  return `<div class="pp">${img ? `<a href="${esc(page)}" target="_blank" rel="noopener" title="Photo: ${esc(p.imgCredit || 'Wikimedia')}"><img class="ppimg" src="${esc(img)}" alt="${esc(p.name)}" referrerpolicy="no-referrer"></a>` : ''}<h4>${esc(p.name)}</h4>
    <div class="small muted">${esc(kindLabel(p))} · ${p.along != null ? `${fmtKm(p.along)} from start · ${fmtKm(p.off)} off route` : `${p.approx ? '≈ ' : ''}${fmtKm(p.dist)} · ${p.approx ? '≈ ' : ''}${fmtMin(p.dur)} by car`}</div>
    ${p.blurb ? `<p class="small" style="margin:6px 0 0">${esc(p.blurb)}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">Read more</a>` : ''}</p>` : ''}
    <div class="pc-meta">${detailTags(p)}</div><div class="pc-actions">${actionsHtml(p, true)}</div></div>`;
}

/* ---------- live search ---------- */
/** Map everyday words ("petrol pump", "dhaba", "chemist") to the OSM topic they mean. */
function topicFor(term) {
  const t = term.trim().toLowerCase();
  return SEARCH_TOPICS.find(x => x.label.toLowerCase() === t || x.terms.includes(t))
    || SEARCH_TOPICS.find(x => x.terms.some(w => w.length > 3 && t.includes(w)));
}
const quickChips = () => `<div class="chips">${SEARCH_TOPICS.map(t => `<button class="chip" data-act="qsearch" data-q="${esc(t.label)}">${ico(t.ic, 'xs')}${esc(t.label)}</button>`).join('')}</div>`;

function guessCat(x) {
  const c = x.category, t = x.type;
  if (c === 'tourism' && ['hotel', 'guest_house', 'hostel', 'motel', 'apartment', 'resort', 'chalet'].includes(t)) return 'stay';
  if (c === 'amenity' && ['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream', 'bar', 'pub'].includes(t)) return 'food';
  if (c === 'shop' || (c === 'amenity' && t === 'marketplace')) return 'shop';
  if (c === 'railway' || c === 'aeroway' || t === 'bus_station') return 'transit';
  return 'see';
}

function searchRow(x) {
  const cat = guessCat(x);
  // a place with no name in OpenStreetMap would otherwise show the street it is on as if that were its name
  const tags = { ...(x.extratags || {}), name: x.name || `${pretty(x.type)} near ${x.display_name.split(',')[0]}` };
  tags[x.category] = x.type;
  const p = normalize(cat, { type: x.osm_type, id: x.osm_id, lat: +x.lat, lon: +x.lon, tags });
  if (!p) return null;
  p.key = `srch:${x.osm_type[0]}${x.osm_id}`;
  p.sub = x.type;
  p.addr = x.display_name.split(',').slice(1, 4).join(',').trim();
  return p;
}

const snip = h => esc(new DOMParser().parseFromString(String(h).replace(/<span class="searchmatch">/g, '[[').replace(/<\/span>/g, ']]'), 'text/html').body.textContent)
  .replace(/\[\[/g, '<span class="searchmatch">').replace(/\]\]/g, '</span>');

async function runSearch(term) {
  const X = S.search, seq = ++X.seq;
  if (!S.trip) { renderContent(); return; }
  X.loading = true; X.done = false; renderContent();
  const to = S.trip.to, city = to.city || to.name;
  const safe = f => { try { return Promise.resolve(f()); } catch (e) { return Promise.reject(e); } };
  const topic = topicFor(term), phrase = topic?.nom || term;   // "petrol pump" -> "petrol station", which OSM understands
  // a topic the local pack holds (fuel, ATMs, pharmacies …) is answered from it around the base; else the live search
  const near = async () => {
    const pk = topic && PACK_TOPIC[topic.id], at = S.base || to;
    if (!pk || !(await packOk()) || !inPack(at)) return null;
    for (const km of [5, 15]) {
      try {
        const els = await PACK.places(pk.cat, at.lat, at.lon, km, x => pk.test(x.t || {}));
        if (els.length >= 5 || (km === 15 && els.length)) return { pack: packBest(els, 200) };
      } catch { return null; }
    }
    return null;
  };
  const [pl, voy, wp] = await Promise.allSettled([
    safe(() => near().then(r => r || API.searchPlaces(phrase, to.lat, to.lon, 40))),
    safe(() => API.wikiSearch('wikivoyage', `${term} ${city}`, 5)),
    safe(() => API.wikiSearch('wikipedia', `${term} ${city}`, 4)),
  ]);
  if (seq !== X.seq) return;
  const seen = new Set();
  // keep results near the destination only (the widened search can return matches from across the world)
  const fromPack = e => {
    const t = e.tags || {}, k = ['amenity', 'tourism', 'historic', 'shop', 'leisure'].find(x => t[x]);
    const p = normalize(guessCat({ category: k, type: t[k] }), e);
    if (p) p.key = `srch:${e.id}`;   // found again through S.places.srch (Add to plan, Show on map)
    return p;
  };
  X.places = pl.status !== 'fulfilled' ? []
    : pl.value.pack ? pl.value.pack.map(fromPack).filter(p => p && !seen.has(p.key) && seen.add(p.key)).sort((a, b) => a.air - b.air).slice(0, 40)
    : pl.value.rows.map(searchRow).filter(p => p && hav(to, p) <= 120 && !seen.has(p.key) && seen.add(p.key)).sort((a, b) => a.air - b.air);
  X.wide = pl.status === 'fulfilled' && !!pl.value.wide && X.places.some(p => hav(to, p) > 40);
  X.errP = pl.status === 'rejected';
  X.voy = voy.status === 'fulfilled' ? voy.value : [];
  X.wp = wp.status === 'fulfilled' ? wp.value : [];
  S.places.srch = X.places;
  X.loading = false; X.done = true;
  if (S.tab === 'search') {
    renderContent(); refreshMarkers();
    if (X.places.length) {
      const pts = X.places.slice(0, 30).map(p => [p.lat, p.lon]).concat([[S.base.lat, S.base.lon]]);
      fitPts(pts, { pad: { top: 60, bottom: 40, left: 40, right: 40 }, maxZoom: 15 });
    }
    enrichList(X.places, () => { if (S.tab === 'search' && seq === X.seq) { renderContent(); } });
  }
}

function viewSearch() {
  if (!S.trip) return needTrip();
  const X = S.search, city = S.trip.to.city || S.trip.to.name;
  const quick = quickChips();
  if (!X.q) {
    return `<div class="hero"><h2>Search ${esc(city)} live</h2><p>Type in the box above. Results come straight from OpenStreetMap, Wikivoyage and Wikipedia as you type, and you can open the same search on Google, Bing and more.</p></div>
      ${sec('search', 'Quick searches')}${quick}
      <p class="note">Free live sources only. A full web search engine can't be queried from a browser without a paid key, so the buttons open one in a new tab.</p>`;
  }
  const webq = `${X.q} ${city}`;
  const web = [['Google', `https://www.google.com/search?q=${q(webq)}`], ['Bing', `https://www.bing.com/search?q=${q(webq)}`], ['DuckDuckGo', `https://duckduckgo.com/?q=${q(webq)}`],
    ['Google Maps', `https://www.google.com/maps/search/?api=1&query=${q(webq)}`], ['Tripadvisor', `https://www.tripadvisor.com/Search?q=${q(webq)}`], ['Reddit', `https://www.reddit.com/search/?q=${q(webq)}`]];
  const res = (list, src) => list.map(r => `<a class="res" href="${esc(r.url)}" target="_blank" rel="noopener"><b>${esc(r.title)}</b><p>${snip(r.snippet)}…</p><span>${src} ${ico('link', 'xs')}</span></a>`).join('');
  let h = `<div class="row between" style="margin-bottom:4px"><div class="small muted"><span class="live-dot"></span>Live results for <b>${esc(X.q)}</b> near ${esc(city)}</div></div>${quick}`;
  if (X.loading) return h + `<div class="box">${spinner('Searching OpenStreetMap, Wikivoyage and Wikipedia…')}</div>`;
  h += sec('pin', 'On the map', `<em>${X.places.length}</em>`);
  h += X.errP ? '<div class="err">Place search is unavailable right now. Please try again in a moment.</div>' : '';
  h += X.places.length ? (X.wide ? '<p class="note" style="margin-bottom:8px">Few matches in the city itself, so results from the wider area (up to 120 km) are included.</p>' : '') + X.places.slice(0, 12).map(cardHtml).join('')
    : (X.errP ? '' : '<div class="box muted">No places matched. Try a simpler word like "cafe" or a place name.</div>');
  if (X.voy.length) h += sec('globe', 'Travel guides', `<em>${X.voy.length}</em>`) + res(X.voy, 'Wikivoyage');
  if (X.wp.length) h += sec('info', 'Background', `<em>${X.wp.length}</em>`) + res(X.wp, 'Wikipedia');
  h += sec('search', 'Search the web') + `<div class="link-row" style="margin-top:0">${linkBtns(web)}</div>`;
  if (S.reach?.coords?.length) h += `<div class="box" style="margin-top:12px"><div class="row between"><div><b>On your way?</b><div class="small muted">Look for “${esc(X.q)}” along the road from ${esc(S.trip.from.city || S.trip.from.name)} to ${esc(city)}.</div></div><button class="btn sm solid" data-act="along-from-search">${ico('route', 'xs')}Search the route</button></div></div>`;
  return h;
}

let gTimer;
function onGSearch(v, immediate) {
  v = v.trim();
  $('#gclear').hidden = !v;
  S.search.q = v;
  clearTimeout(gTimer);
  if (!v) { S.search.seq++; if (S.tab === 'search') setTab(S.search.prev || 'overview'); return; }
  if (S.tab !== 'search') { S.search.prev = S.tab; setTab('search'); }
  if (!S.trip) { toast('Plan a trip first so I know where to search'); return; }
  gTimer = setTimeout(() => runSearch(v), immediate ? 0 : 450);
}

/* ---------- search along the journey ---------- */
const ALONG_KM = 3;   // how far off the road we look (Overpass); the backup source uses overlapping boxes

/* Search topics the local India pack can answer (js/pack.js): which category holds them, and the tag test that picks
   them out. Services (fuel, ATMs, hospitals …) are the pack's `svc` category; food, stays and sights its own ones. */
const isV = (v, re) => typeof v === 'string' && re.test(v);
const PACK_TOPIC = {
  fuel: { cat: 'svc', test: t => t.amenity === 'fuel' },
  atm: { cat: 'svc', test: t => isV(t.amenity, /^(atm|bank)$/) },
  medical: { cat: 'svc', test: t => isV(t.amenity, /^(hospital|clinic)$/) },
  pharmacy: { cat: 'svc', test: t => t.amenity === 'pharmacy' },
  ev: { cat: 'svc', test: t => t.amenity === 'charging_station' },
  toilet: { cat: 'svc', test: t => t.amenity === 'toilets' },
  repair: { cat: 'svc', test: t => isV(t.shop, /^(car_repair|tyres)$/) },
  food: { cat: 'food', test: t => isV(t.amenity, /^(restaurant|fast_food|food_court)$/) },
  cafe: { cat: 'food', test: t => t.amenity === 'cafe' },
  hotel: { cat: 'stay', test: t => isV(t.tourism, /^(hotel|motel|guest_house|hostel)$/) },
  sight: { cat: 'see', test: () => true },
};
/** Pack places come with how well known they are: keep the best few hundred, so a long route stays quick to list. */
const packBest = (els, n) => els.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, n);
const packOk = async () => typeof PACK !== 'undefined' && await PACK.ready().catch(() => false);
const inPack = p => p.cc === 'IN' || PACK.covers(p.lat, p.lon);

/** Cumulative km along the route geometry, scaled so the total matches the routed distance. */
function routeIndex() {
  const R = S.reach; if (!R?.coords?.length) return null;
  if (R._cum) return R._cum;
  const c = R.coords, cum = [0];
  for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + hav({ lat: c[i - 1][0], lon: c[i - 1][1] }, { lat: c[i][0], lon: c[i][1] }));
  const k = R.road / (cum[cum.length - 1] || 1);
  R._cum = cum.map(v => v * k);
  return R._cum;
}

/** Where a place sits relative to the route: km from the start and km off the road. */
function locateOnRoute(p) {
  const c = S.reach.coords, cum = routeIndex(), cl = Math.cos(rad(p.lat));
  let bi = 0, bd = Infinity;
  for (let i = 0; i < c.length; i += 2) {
    const dy = c[i][0] - p.lat, dx = (c[i][1] - p.lon) * cl, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; bi = i; }
  }
  return { along: cum[bi], off: hav({ lat: c[bi][0], lon: c[bi][1] }, p) };
}

/** Points roughly every `stepKm` along the route. */
function routeSamples(stepKm) {
  const c = S.reach.coords, cum = routeIndex(), out = [];
  let next = 0;
  for (let i = 0; i < c.length; i++) if (cum[i] >= next) { out.push(c[i]); next += stepKm; }
  out.push(c[c.length - 1]);
  return out;
}

const simplifyRoute = max => {
  const c = S.reach.coords, step = Math.max(1, Math.ceil(c.length / max)), out = [];
  for (let i = 0; i < c.length; i += step) out.push(c[i]);
  out.push(c[c.length - 1]);
  return out;
};

function alongPlace(e) {
  const t = e.tags || {};
  const key = ['amenity', 'tourism', 'historic', 'shop', 'leisure', 'railway', 'aeroway'].find(k => t[k]);
  const p = normalize(guessCat({ category: key, type: t[key] }), e);
  if (!p) return null;
  p.key = `route:${e.type[0]}${e.id}`;
  Object.assign(p, locateOnRoute(p));
  return p;
}

async function runAlong({ topic = '', q: text = '' }) {
  const X = S.along, seq = ++X.seq;
  if (!S.trip || !S.reach?.coords?.length) { renderContent(); return; }
  Object.assign(X, { topic, q: text, loading: true, places: [], note: '', done: false, failed: false, limit: 30, progress: 'Starting…' });
  // a busy map server can hang for minutes: every live request gets a deadline
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
  S.places.route = X.places;
  renderContent(); refreshMarkers();
  const T = SEARCH_TOPICS.find(t => t.id === topic);
  const seen = new Set();
  const add = els => {
    for (const e of els) {
      const p = alongPlace(e);
      if (!p || p.off > 4 || seen.has(p.key)) continue;
      seen.add(p.key); X.places.push(p);
    }
    X.places.sort((a, b) => a.along - b.along);
  };
  const paint = () => { if (S.tab === 'along' && seq === X.seq) { renderContent(); refreshMarkers(); } };
  let done = false;
  const pk = PACK_TOPIC[topic];
  if (pk && await packOk() && inPack(S.trip.from) && inPack(S.trip.to)) {
    // the local pack first: no network, and the whole route at once (it throws when it lacks the category)
    try {
      X.progress = 'Searching the local map data along the route…'; paint();
      const step = Math.max(1, S.reach.road / 200), pts = routeSamples(step);
      const els = (await PACK.aroundRoute(pk.cat, pts, ALONG_KM + step / 2)).filter(e => pk.test(e.tags || {}));
      if (seq !== X.seq) return;
      add(packBest(els, pk.cat === 'svc' ? 800 : 400));
      done = true;
    } catch { /* not in the local pack: the live sources below */ }
  }
  if (seq !== X.seq) return;
  if (T?.ql && !done) {
    try {
      X.progress = 'Searching the whole route…'; paint();
      add(await within(API.alongOverpass(T.ql, simplifyRoute(40), ALONG_KM * 1000), 25000));
      done = true;
    } catch { /* fall back to the backup source below */ }
  }
  if (seq !== X.seq) return;
  if (!done) {
    X.note = 'The main map-data server is busy, so I searched in steps along the route with a backup source. Coverage can be thinner.';
    const step = Math.max(25, Math.min(60, S.reach.road / 9)), pts = routeSamples(step), half = step / 2 + 3;
    const term = T?.nom || text;
    let ok = 0, miss = 0;
    for (let i = 0; i < pts.length; i++) {
      X.progress = `Searching along the route… ${i + 1} of ${pts.length}`; paint();
      try { add(await within(API.nominatimBox(term, pts[i][0], pts[i][1], half), 15000)); ok++; } catch { miss++; /* skip this stretch */ }
      if (seq !== X.seq) return;
      if (!ok && miss >= 2) break;   // the backup is down too: say so rather than keep trying stretch after stretch
    }
    if (!ok) { X.failed = true; X.note = ''; }
  }
  S.places.route = X.places;
  X.loading = false; X.done = true; X.progress = '';
  paint();
}

function viewAlong() {
  if (!S.trip) return needTrip();
  const R = S.reach, X = S.along, T = S.trip;
  const fromN = T.from.city || T.from.name, toN = T.to.city || T.to.name;
  if (!R) return spinner('Loading the route…');
  if (!R.coords?.length) return `<div class="empty">${ico('route')}<p><b>No road route found</b></p><p>Searching along the way needs a road between ${esc(fromN)} and ${esc(toN)}. Use the live search for each end instead.</p></div>`;
  const label = SEARCH_TOPICS.find(t => t.id === X.topic)?.label || X.q;
  let h = `<div class="hero"><div class="hero-route"><div><small>From</small><b>${esc(fromN)}</b></div><div class="hero-line">${ico('car')}</div><div style="text-align:right"><small>To</small><b>${esc(toN)}</b></div></div>
    <div class="hero-meta">Find fuel, food, ATMs, hospitals and more within a few km of your ${fmtKm(R.road)} road route.</div></div>
    <div class="chips">${SEARCH_TOPICS.map(t => `<button class="chip ${X.topic === t.id ? 'on' : ''}" data-act="along-topic" data-id="${t.id}">${ico(t.ic, 'xs')}${esc(t.label)}</button>`).join('')}</div>
    <form id="alongForm" class="toolbar"><input type="search" name="q" placeholder="Or search the route: dhaba, temple, tyre shop…" value="${esc(X.topic ? '' : X.q)}"><button class="btn solid sm" type="submit">${ico('search', 'xs')}Search</button></form>`;
  if (!label) return h + `<p class="note">Pick a topic or type something. Results are listed in driving order, with how far each is from ${esc(fromN)} and how far it sits off the road. Data: OpenStreetMap.</p>`;
  if (X.loading) h += `<div class="box">${spinner(esc(X.progress || 'Searching…'))}${X.places.length ? ` <span class="small muted">${X.places.length} found so far</span>` : ''}</div>`;
  if (X.note) h += `<p class="note">${esc(X.note)}</p>`;
  if (X.done && X.failed && !X.places.length) return h + `<div class="box"><div class="err">Couldn't reach the map service.</div><button class="btn sm" data-act="along-retry">${ico('refresh', 'xs')} Try again</button></div>`;
  if (X.done && !X.places.length) h += `<div class="box muted">Nothing found for “${esc(label)}” within a few km of the route. Try another topic or a simpler word.</div>`;
  if (X.places.length) {
    h += sec('route', `${esc(label)} on the way`, `<em>${X.places.length}</em>`) + `<div class="small muted" style="margin:-2px 0 8px">In driving order from ${esc(fromN)}. Tap a pin or card for details.</div>`;
    h += X.places.slice(0, X.limit).map(cardHtml).join('');
    if (X.places.length > X.limit) h += `<button class="btn" data-act="along-more">Show ${Math.min(30, X.places.length - X.limit)} more</button>`;
  }
  return h;
}

/* ---------- get around ---------- */
function viewMove() {
  if (!S.trip) return needTrip();
  const R = S.region, d = nights() + 1;
  const fares = [['Cab / taxi', R.ride.cab], ['Auto / tuk-tuk', R.ride.auto], ['Bike taxi', R.ride.bike]];
  return `
  ${sec('car', 'Ride-hailing – typical fares')}
  <div class="box">
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr class="muted small"><td></td><td>3 km</td><td>8 km</td><td>20 km</td></tr>
      ${fares.map(([n, [b, k]]) => `<tr style="border-top:1px solid var(--line)"><td style="padding:7px 0">${n}</td>${[3, 8, 20].map(km => `<td><b>${money(priceOf('ride', b + k * km).total)}</b></td>`).join('')}</tr>`).join('')}
    </table>
    <div class="link-row">${linkBtns(R.links.ride)}</div>
    <p class="small muted" style="margin:10px 0 0">Includes ${esc(R.tax.ride.map(r => r.label).join(', '))}. Excludes surge pricing and tolls; apps available vary by city.</p>
  </div>
  ${sec('key', 'Rent a vehicle – daily rates')}
  <div class="box">
    ${R.rentDay.map(([, n, [lo, hi]]) => { const a = priceOf('rentday', lo).total, b = priceOf('rentday', hi).total; return `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="row between"><span>${n}</span><b>${range(a, b)}/day</b></div><div class="small muted" style="text-align:right">${d} days ≈ ${range(a * d, b * d)}</div></div>`; }).join('')}
    <p class="small muted" style="margin:8px 0 0">Includes ${esc(R.tax.rentday.map(r => r.label).join(', '))}. Fuel, tolls and a refundable deposit are extra.</p>
    <div class="link-row">${linkBtns(R.links.rent, 'btn sm solid')}</div>
    <p class="small muted" style="margin:8px 0 0">You usually need a valid driving licence (and an IDP abroad), ID and a deposit.</p>
  </div>
  ${sec('train', 'Airports, stations &amp; metro')}
  ${toolbar('transit')}<div id="plist-transit"></div>
  ${fineprint()}`;
}

const gmapsRoute = items => 'https://www.google.com/maps/dir/' + [S.base, ...items.map(i => i.place), S.base].map(p => `${p.lat},${p.lon}`).join('/');

async function ensureRoute(day) {
  const items = S.plan.items.filter(i => i.day === day);
  if (!items.length) { delete S.routes[day]; return; }
  const pts = [S.base, ...items.map(i => i.place), S.base];
  const sig = pts.map(p => p.lat.toFixed(5) + p.lon.toFixed(5)).join('|');
  if (S.routes[day]?.sig === sig) return;
  S.routes[day] = { sig, pending: true };
  const token = S.token;
  let res;
  try { res = { sig, ...(await API.osrmRoute(pts, true)) }; }
  catch (e) {
    if (noRoadErr(e)) res = { sig, ...(await legByLeg(pts)) };   // a stop across the water: route the legs one by one
    else {
      const legs = pts.slice(1).map((p, i) => { const dist = hav(pts[i], p) * 1.35; return { dist, dur: dist / 28 * 60 }; });
      res = { sig, fail: true, legs, coords: pts.map(p => [p.lat, p.lon]), dist: legs.reduce((s, l) => s + l.dist, 0), dur: legs.reduce((s, l) => s + l.dur, 0) };
    }
  }
  if (token !== S.token || S.routes[day]?.sig !== sig) return;
  S.routes[day] = res;
  drawPlan();
  if (S.tab === 'plan') renderContent();
}
/** A day the router cannot drive as a whole (a stop on an island): each leg on its own. A leg with no road is marked
    noRoad (a ferry or a flight, timed roughly) and never given a road estimate; a leg the service failed on is estimated. */
async function legByLeg(pts) {
  const legs = [], coords = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    try {
      const r = await API.osrmRoute([a, b], true);
      legs.push({ dist: r.dist, dur: r.dur }); coords.push(...r.coords);
    } catch (e) {
      const sea = noRoadErr(e), air = hav(a, b), dist = sea ? air : air * 1.35;
      legs.push(sea ? { dist, dur: dist / 20 * 60 + 30, noRoad: true } : { dist, dur: dist / 28 * 60 });
      coords.push([a.lat, a.lon], [b.lat, b.lon]);
    }
  }
  return { legs, coords, noRoad: legs.some(l => l.noRoad), dist: legs.reduce((s, l) => s + l.dist, 0), dur: legs.reduce((s, l) => s + l.dur, 0) };
}
function replan() {
  syncDays(false);
  drawPlan(); save(); ensureImages();
  for (let d = 1; d <= S.plan.days; d++) ensureRoute(d);
  if (S.tab === 'plan') renderContent();
  renderListsIfVisible();
}
const renderListsIfVisible = () => (TAB_CATS[S.tab] || []).forEach(refreshList);

function planText() {
  const T = S.trip, P = S.plan;
  let t = `TPVM trip: ${T.from.name} → ${T.to.name} (${T.start} to ${T.end}, ${T.travelers} traveller${T.travelers > 1 ? 's' : ''})\nBase: ${S.base.name}\n`;
  for (let d = 1; d <= P.days; d++) {
    const items = P.items.filter(i => i.day === d), r = S.routes[d];
    t += `\nDay ${d} – ${dayLabel(d)}\n`;
    if (!items.length) t += '  (free day)\n';
    items.forEach((it, i) => { const l = r?.legs?.[i]; t += `  ${i + 1}. ${it.place.name} (${kindLabel(it.place)})${l ? ` – ${fmtKm(l.dist)}, ${l.dist < 1.2 ? fmtMin(Math.max(1, l.dist / 4.5 * 60)) + ' walk' : fmtMin(l.dur)} from previous` : ''}\n`; });
  }
  return t;
}

/* ============================== persistence ============================== */
/* tpvm.v1     the trip on screen, in full (photos, descriptions), so a reload is exact
   tpvm.trips  up to 12 saved trips: { id, title, start, end, days, stops, savedAt, data } where data is the compact
               payload of a share link plus descriptions (js/share.js). The trip on screen keeps its own slot.
   tpvm.link   the last #t= link this tab wrote, so a reload of our own link is not mistaken for someone else's */
const CUR_KEY = 'tpvm.v1', TRIPS_KEY = 'tpvm.trips', LINK_KEY = 'tpvm.link', MAX_TRIPS = 12;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const tripTitle = T => `${T.from.city || T.from.name} → ${T.to.city || T.to.name}`;
/** localStorage.setItem that survives a full store: drop the API cache (wf.c.*) and try once more. */
function store(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { /* full or blocked: make room below */ }
  try { Object.keys(localStorage).filter(k => k.startsWith('wf.c.')).forEach(k => localStorage.removeItem(k)); localStorage.setItem(key, value); return true; } catch { return false; }
}
let saveWarned = false;
const saveFailed = ok => { if (ok) saveWarned = false; else if (!saveWarned) { saveWarned = true; toast('Could not save: the browser storage is full or blocked'); } };
const shareState = () => ({ trip: S.trip, plan: S.plan, base: S.base, mode: S.mode, stayPick: S.stayPick, ctx: S.bookCtx });
function save() {
  if (!S.trip) return;
  S.tripId ||= newId();
  saveFailed(store(CUR_KEY, JSON.stringify({ id: S.tripId, trip: S.trip, base: S.base, plan: S.plan, tab: S.tab === 'search' ? S.search.prev : S.tab, ctx: S.bookCtx, mode: S.mode, stay: S.stayPick, page: S.story.step })));
  queueSync();
}

/* ---------- saved trips ---------- */
function readTrips() {
  try { const a = JSON.parse(localStorage.getItem(TRIPS_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && typeof x.id === 'string' && x.data && typeof x.title === 'string') : []; } catch { return []; }
}
const writeTrips = list => saveFailed(store(TRIPS_KEY, JSON.stringify(list.slice(0, MAX_TRIPS))));
/** Put the trip on screen into its slot, newest first; the oldest trip beyond 12 drops off. */
function upsertTrip() {
  if (!S.trip || typeof TPVMShare === 'undefined') return;
  S.tripId ||= newId();
  const T = S.trip, list = readTrips().filter(x => x.id !== S.tripId);
  list.unshift({ id: S.tripId, title: tripTitle(T), start: T.start, end: T.end, days: S.plan.days, stops: S.plan.items.length, savedAt: Date.now(), data: TPVMShare.pack(shareState(), true) });
  writeTrips(list);
}
/** The address bar always holds a link to the trip on screen (#t=…), kept up to date a moment after each change. */
let syncTimer;
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 700); }
async function syncNow() {
  clearTimeout(syncTimer);
  if (!S.trip) { if (location.hash.startsWith('#t=')) try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ } return; }
  upsertTrip();
  if (typeof TPVMShare === 'undefined') return;
  try {
    const h = '#t=' + await TPVMShare.encode(TPVMShare.pack(shareState()));
    if (!S.trip || location.hash === h) return;
    history.replaceState(null, '', h);
    store(LINK_KEY, h);
  } catch { /* the link stays as it was */ }
}
/** A saved or shared trip, already checked by TPVMShare.unpack, opened on screen. */
function openTrip(d, id) {
  if (S.trip) upsertTrip();   // the trip on screen keeps its slot
  S.token++;   // loads still running for the trip on screen stop writing
  S.trip = d.trip; S.plan = d.plan; S.stayPick = d.stayPick; S.base = d.base;
  S.bookCtx = { days: d.plan.days, nights: 0, missing: [], sparse: false, interests: d.ctx.interests, pace: d.ctx.pace };
  S.tripId = id || newId();
  const moved = freshenDates();
  fillForm();
  S.bookCtx.nights = nights();
  S.story.step = 'all'; S.tab = 'plan';
  activateTrip(true);
  S.mode = d.mode;   // activateTrip clears it
  save(); closeTripPop(); closeShareMenu();
  renderContent(); refreshMarkers();
  window.TPVMAssistant?.onTripChanged?.();   // the assistant's sheet belonged to the trip that was on screen
  return moved;
}
function openSaved(id) {
  const e = readTrips().find(x => x.id === id);
  const d = e && typeof TPVMShare !== 'undefined' ? TPVMShare.unpack(e.data) : null;
  if (!d) { toast('That saved trip could not be read'); return; }
  if (id === S.tripId) { closeTripPop(true); return; }
  const moved = openTrip(d, id);
  toast(moved ? `Opened ${e.title}. Its dates had passed, so it now starts ${dayLabel(1)}` : `Opened ${e.title}`);
}
function deleteSaved(id) {
  if (id === S.tripId) return;   // the trip on screen is not offered for deletion
  const list = readTrips(), i = list.findIndex(x => x.id === id); if (i < 0) return;
  const [gone] = list.splice(i, 1);
  writeTrips(list); renderContent(); renderTripList();
  toast(`Deleted ${gone.title}`, { action: 'Undo', onAction: () => { const l = readTrips(); l.splice(Math.min(i, l.length), 0, gone); writeTrips(l); renderContent(); renderTripList(); } });
}
const fmtDates = (a, b) => {
  const f = (d, o) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, o);
  if (!a) return '';
  return b && b !== a ? `${f(a, { day: 'numeric', month: 'short' })} – ${f(b, { day: 'numeric', month: 'short', year: 'numeric' })}` : f(a, { day: 'numeric', month: 'short', year: 'numeric' });
};
/** The saved trips as cards (start page and trip popover). `here`: the trip on screen is marked, not deletable. */
function tripCards(here) {
  const list = readTrips();
  if (!list.length) return '';
  return `<ul class="trips">${list.map(t => {
    const cur = here && t.id === S.tripId;
    return `<li class="trip-card ${cur ? 'cur' : ''}"><button type="button" class="tc-open" data-act="trip-open" data-id="${esc(t.id)}" ${cur ? 'aria-current="true"' : ''}>
      <b>${esc(t.title)}</b><small>${esc(fmtDates(t.start, t.end))}${Number.isFinite(t.days) ? ` · ${t.days} day${t.days === 1 ? '' : 's'}` : ''}${Number.isFinite(t.stops) ? ` · ${t.stops} place${t.stops === 1 ? '' : 's'}` : ''}${cur ? ' · open now' : ''}</small></button>
      ${cur ? '' : `<button type="button" class="ibt" data-act="trip-del" data-id="${esc(t.id)}" title="Delete this saved trip" aria-label="Delete ${esc(t.title)}">${ico('trash', 'xs')}</button>`}</li>`;
  }).join('')}</ul>`;
}
function renderTripList() {
  const el = $('#tripList'); if (!el) return;
  const cards = tripCards(true);
  keepFocus(el, () => { el.innerHTML = cards ? `<h6>Your trips</h6>${cards}` : ''; });
}

/* ---------- share and export ---------- */
async function copyText(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast('Copy blocked by the browser'); }
}
/** The trip as plain data for the calendar, GPX and KML files. */
function exportDoc() {
  const T = S.trip, num = stopNumbers();
  return {
    id: S.tripId || 'trip', title: tripTitle(T), start: T.start, end: T.end,
    base: S.base ? { name: S.base.custom ? S.base.name : `${T.to.city || T.to.name} (base)`, lat: S.base.lat, lon: S.base.lon } : null,
    days: Array.from({ length: S.plan.days }, (_, k) => {
      const d = k + 1, r = S.routes[d], ok = r && !r.pending, items = S.plan.items.filter(i => i.day === d);
      // the same clock times the day page shows (a late start on the arrival day, lunch, opening hours)
      let sc = null;
      try { sc = typeof Brief !== 'undefined' && Brief.daySchedule ? Brief.daySchedule(d) : null; } catch { /* plain times below */ }
      return {
        n: d, date: addDaysIso(T.start, k), title: typeof Brief !== 'undefined' ? Brief.dayTitle(d) : '', line: ok && !r.fail && r.coords?.length > 1 ? r.coords : null,
        start: sc ? sc.startMin : null,
        stops: items.map((it, i) => {
          const s = sc?.rows[i], at = s ? s.arrive + s.wait : null;
          return { name: `${num[it.key]}. ${it.place.name}`.replace(/^undefined\. /, ''), lat: it.place.lat, lon: it.place.lon, kind: kindLabel(it.place),
            desc: [it.place.blurb, s?.warn].filter(Boolean).join('\n'), dwell: s ? s.depart - at : (it.dwell ?? it.place.dwell), at: at ?? it.at ?? it.place.at, legMin: ok ? r.legs?.[i]?.dur : null };
        }),
      };
    }),
  };
}
function exportFile(kind) {
  if (!S.trip || typeof TPVMShare === 'undefined') return;
  const doc = exportDoc(), name = `${TPVMShare.slug(doc.title)}-${S.trip.start || 'trip'}`;
  if (kind === 'ics') TPVMShare.download(name + '.ics', 'text/calendar;charset=utf-8', TPVMShare.ics(doc));
  else if (kind === 'gpx') TPVMShare.download(name + '.gpx', 'application/gpx+xml', TPVMShare.gpx(doc));
  else if (kind === 'kml') TPVMShare.download(name + '.kml', 'application/vnd.google-earth.kml+xml', TPVMShare.kml(doc));
  toast(`Saved ${name}.${kind}`);
}
/** Build the print-only copy of the whole trip (js/brief.js writes it). Runs before every print, Ctrl+P included. */
function buildPrint() {
  const el = $('#printView'), on = !!S.trip && typeof Brief !== 'undefined';
  el.innerHTML = on ? Brief.printHtml() : '';
  document.body.classList.toggle('print-trip', on);
}
function printTrip() { buildPrint(); setTimeout(() => window.print(), 50); }
async function shareAction(kind) {
  closeShareMenu(true);
  if (!S.trip) return;
  if (kind === 'share' || kind === 'link') {
    await syncNow();
    const url = location.href;
    if (kind === 'share' && navigator.share) {
      try { await navigator.share({ title: `${tripTitle(S.trip)} · TPVM`, text: `Trip plan: ${tripTitle(S.trip)}, ${fmtDates(S.trip.start, S.trip.end)}`, url }); return; }
      catch (e) { if (e?.name === 'AbortError') return; }   // anything else: copy the link instead
    }
    copyText(url, 'Link copied: it opens this trip for anyone');
  } else if (kind === 'text') copyText(planText(), 'Trip copied as text');
  else if (kind === 'print') printTrip();
  else exportFile(kind);
}
let shareReturn = null;
function openShareMenu() {
  const m = $('#shareMenu'); if (!S.trip) return;
  m.querySelector('[data-share="share"]').hidden = !navigator.share;
  m.hidden = false; $('#btnShare').setAttribute('aria-expanded', 'true');
  shareReturn = document.activeElement;
  m.querySelector('button:not([hidden])')?.focus();
  syncNow();   // the link is fresh before anything is shared
}
function closeShareMenu(restore) {
  const m = $('#shareMenu'); if (!m || m.hidden) return;
  m.hidden = true; $('#btnShare').setAttribute('aria-expanded', 'false');
  if (restore) (shareReturn && document.contains(shareReturn) ? shareReturn : $('#btnShare')).focus?.();
}

/* ---------- undo ---------- */
/** Make a change and offer to take it back for 8 seconds. Everything a change can touch is restored together: the trip
    (style, travellers, dates), the chosen way of travelling, the chosen stay, the base, the pace and interests, and the plan. */
const snapCopy = x => (x == null ? x : JSON.parse(JSON.stringify(x)));
/** The state an Undo puts back. A change that finishes later (an assistant re-plan) takes this first and passes it to undoable. */
const undoSnapshot = () => ({ plan: snapCopy(S.plan), trip: snapCopy(S.trip), mode: S.mode, stayPick: snapCopy(S.stayPick), base: snapCopy(S.base), ctx: snapCopy(S.bookCtx), id: S.tripId });
function undoable(label, change, before) {
  const snap = before && before.trip ? before : undoSnapshot();
  change();
  toast(label, { action: 'Undo', onAction: () => {
    if (!S.trip || S.tripId !== snap.id || !snap.trip) return;   // a different trip is open now
    const baseMoved = !S.base || !snap.base || S.base.lat !== snap.base.lat || S.base.lon !== snap.base.lon;
    S.plan = snap.plan; S.trip = snap.trip; S.mode = snap.mode; S.stayPick = snap.stayPick; S.bookCtx = snap.ctx; S.routes = {};
    if (snap.base) S.base = snap.base;
    S.region = regionFor(S.trip); fillForm(); jSig = '';
    if (baseMoved) {   // every distance is measured from the base again
      Object.values(S.places).forEach(list => (list || []).forEach(seedDist));
      Object.keys(S.places).forEach(c => S.places[c]?.length && enrich(c));
    }
    replan(); renderPill(); refreshMarkers();
    if (S.story.step.startsWith('day:') && +S.story.step.slice(4) > S.plan.days) storyGo('all');
    toast('Undone');
  } });
}
/** Move a stop to the end of another day. */
function moveToDay(key, day) {
  const a = S.plan.items, i = a.findIndex(x => x.key === key); if (i < 0 || day < 1 || day > S.plan.days) return;
  const [it] = a.splice(i, 1); it.day = day; a.push(it);
  replan();
}
/** Remove a whole day: its stops go with it, later days move up one, and the trip ends a day earlier. */
function removeDay(d) {
  const P = S.plan; if (P.days <= 2) return;
  P.items = P.items.filter(i => i.day !== d); P.items.forEach(i => { if (i.day > d) i.day--; });
  P.days--; S.routes = {};
  S.trip.end = addDaysIso(S.trip.start, P.days - 1); $('#endDate').value = S.trip.end;
  replan(); renderPill();
  if (S.story.step.startsWith('day:')) storyGo('day:' + Math.min(d, P.days));
}

/* ============================== events ============================== */
const ACT = {
  tab: el => setTab(resolveTab(el.dataset.tab)),
  addstop: el => { S.plan.active = +el.dataset.day; save(); setTab('see'); toast(`Tap Add to plan on a place and it goes to Day ${S.plan.active}`); },
  'story-go': el => storyGo(el.dataset.step),
  'story-play': () => storyPlay(),
  mode: el => { S.mode = el.dataset.id; jSig = ''; renderContent(); refreshMarkers(); fitJourney(); save(); },
  'trip-open': el => openSaved(el.dataset.id),
  'trip-del': el => deleteSaved(el.dataset.id),
  qsearch: el => { $('#gsearch').value = el.dataset.q; onGSearch(el.dataset.q, true); },
  'along-topic': el => runAlong({ topic: el.dataset.id }),
  'along-more': () => { S.along.limit += 30; renderContent(); },
  'along-retry': () => runAlong({ topic: S.along.topic, q: S.along.q }),
  'along-from-search': () => {
    const t = topicFor(S.search.q);
    setTab('along'); runAlong(t ? { topic: t.id } : { q: S.search.q });
  },
  focus: el => focusPlace(el.dataset.key),
  // the stations and bus stops on the Getting there page: fit them all, or fly to one
  'zoom-pins': () => {
    // stations and stops in town; an airport 80 km away would zoom the map out until nothing could be read
    const pts = (typeof Brief !== 'undefined' ? Brief.pins('getting') : []).filter(p => p.km <= 25).map(p => [p.lat, p.lon]);
    if (pts.length) { if (S.base) pts.push([S.base.lat, S.base.lon]); fitPts(pts, { pad: { top: bannerGap(), bottom: 70, left: 70, right: 70 }, maxZoom: 14.5 }); }
  },
  'focus-transit': el => {
    const p = (Brief.pins('getting') || []).find(x => x.key === el.dataset.key); if (!p) return;
    map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14.5), duration: reduceMotion() ? 0 : 800 });
    showPopup(p.lon, p.lat, p.popup);
  },
  layer: el => {
    const cat = el.dataset.cat;
    if (S.layers.has(cat)) S.layers.delete(cat); else { S.layers.add(cat); S.trip && loadCat(cat); }
    renderLayerBar(); refreshMarkers();
  },
  chip: el => { const F = filt(el.dataset.cat); F.chip = el.dataset.v; S.limit[el.dataset.cat] = 20; refreshList(el.dataset.cat); refreshMarkers(); },
  more: el => { S.limit[el.dataset.cat] = (S.limit[el.dataset.cat] || 20) + 20; refreshList(el.dataset.cat); },
  retry: el => { S.places[el.dataset.cat] = null; loadCat(el.dataset.cat, true); },
  'set-base': el => { const p = findPlace(el.dataset.key); if (p) setBase(p); },
  'reset-base': () => setBase({ name: `${S.trip.to.name} centre`, lat: S.trip.to.lat, lon: S.trip.to.lon }, false),
  'plan-add': el => {
    const p = findPlace(el.dataset.key); if (!p) return;
    if (!planAddPlace(p, S.plan.active, true)) { toast('Already in your plan'); return; }
    toast(`Added to Day ${S.plan.active}`);
    closePopup(); replan();
    if (S.tab === 'search') renderContent();
  },
  'plan-remove': el => {
    const it = S.plan.items.find(i => i.key === el.dataset.key); if (!it) return;
    undoable(`Removed ${it.place.name}`, () => { S.plan.items = S.plan.items.filter(i => i !== it); replan(); });
  },
  'plan-up': el => movePlan(el.dataset.key, -1),
  'plan-down': el => movePlan(el.dataset.key, 1),
  'plan-move': el => {
    const it = S.plan.items.find(i => i.key === el.dataset.key), d = +el.dataset.day; if (!it || !d) return;
    undoable(`Moved ${it.place.name} to Day ${d}`, () => moveToDay(it.key, d));
  },
  'day-remove': el => { const d = +el.dataset.day; if (S.plan.days > 2) undoable(`Removed Day ${d}`, () => removeDay(d)); },
  'plan-opt': async el => {
    // the order is worked out first (road times), then applied in one undoable step
    const d = +el.dataset.day, tok = S.token, sig = daySig(d);
    el.disabled = true;
    const keys = await bestOrder(d);
    el.disabled = false;
    if (tok !== S.token || daySig(d) !== sig) return;   // the day changed while the router answered
    if (keys.join('|') === sig) { toast('Already in the best order'); return; }
    undoable('Stops re-ordered for the shortest drive', () => { applyOrder(d, keys); replan(); });
  },
  // a stop's time there, 15 minutes at a time (on a quarter hour), kept with the plan
  dwell: el => {
    const it = S.plan.items.find(i => i.key === el.dataset.key); if (!it) return;
    const cur = it.dwell || it.place.dwell || (typeof PLANNER !== 'undefined' ? PLANNER.visitMinutes(it.place) : 60), up = +el.dataset.v > 0;
    it.dwell = Math.max(15, Math.min(600, up ? Math.floor(cur / 15) * 15 + 15 : Math.ceil(cur / 15) * 15 - 15));
    save(); renderContent();
    announce(`About ${fmtMin(it.dwell)} at ${it.place.name}`);
  },
  // the warning chip's "Move to another day": open that stop's Move to… menu
  'open-move': el => {
    const m = el.closest('.dp-card')?.querySelector('details.mv'); if (!m) return;
    m.open = true; m.querySelector('.mv-list button')?.focus();
  },
  'plan-copy': () => copyText(planText(), 'Itinerary copied'),
  'plan-print': () => printTrip(),
};

const daySig = d => S.plan.items.filter(i => i.day === d).map(i => i.key).join('|');
/** Straight-line nearest next, from the base: the fallback order. */
function nearestOrder(items) {
  const ordered = [], left = items.slice();
  let cur = S.base;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((it, i) => { const k = hav(cur, it.place); if (k < bd) { bd = k; bi = i; } });
    const [n] = left.splice(bi, 1); ordered.push(n); cur = n.place;
  }
  return ordered;
}
/** The day's best visiting order as item keys: road times between every pair (OSRM table) and a round trip from the
    base (js/planner.js), or nearest next on straight lines when either is missing. */
async function bestOrder(d) {
  const items = S.plan.items.filter(i => i.day === d);
  if (items.length > 1 && items.length <= 24 && typeof PLANNER !== 'undefined' && typeof API.osrmMatrix === 'function') {
    try {
      const M = await API.osrmMatrix([S.base, ...items.map(i => i.place)].map(p => ({ lat: p.lat, lon: p.lon })));
      if (M?.dur?.length === items.length + 1) {
        const order = PLANNER.orderStops(M.dur, { loop: true });
        if (order.length === items.length) return order.map(k => items[k - 1].key);
      }
    } catch { /* straight lines below */ }
  }
  return nearestOrder(items).map(i => i.key);
}
function applyOrder(d, keys) {
  const items = S.plan.items.filter(i => i.day === d), by = new Map(items.map(i => [i.key, i])), ordered = keys.map(k => by.get(k)).filter(Boolean);
  if (ordered.length !== items.length) return false;
  S.plan.items = S.plan.items.filter(i => i.day !== d).concat(ordered);
  return true;
}
/** Re-order a day now (nearest next, so callers can replan straight away), then refine it with road times when the
    router answers, unless the day has changed meanwhile. */
function optimiseDay(d) {
  applyOrder(d, nearestOrder(S.plan.items.filter(i => i.day === d)).map(i => i.key));
  const tok = S.token, sig = daySig(d);
  bestOrder(d).then(keys => {
    if (tok !== S.token || daySig(d) !== sig || keys.join('|') === sig) return;
    applyOrder(d, keys); replan();
  }).catch(() => { /* the nearest-next order stands */ });
}

function movePlan(key, dir) {
  const it = S.plan.items.find(i => i.key === key); if (!it) return;
  const idxs = S.plan.items.map((x, i) => x.day === it.day ? i : -1).filter(i => i >= 0);
  const pos = idxs.indexOf(S.plan.items.indexOf(it)), swap = idxs[pos + dir];
  if (swap == null) return;
  const a = S.plan.items, i = idxs[pos];
  [a[i], a[swap]] = [a[swap], a[i]];
  replan();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !ACT[el.dataset.act]) return;
  // A link/button nested inside an actionable card keeps its own behaviour.
  const inner = e.target.closest('a, button, summary, input, select, label');
  if (inner && inner !== el && el.contains(inner)) return;
  e.preventDefault(); ACT[el.dataset.act](el);
});

let searchTimer;
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.f === 'q') {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { filt(el.dataset.cat).q = el.value.trim(); S.limit[el.dataset.cat] = 20; refreshList(el.dataset.cat); refreshMarkers(); }, 200);
  }
});
document.addEventListener('change', e => {
  const el = e.target, cat = el.dataset.cat;
  if (el.dataset.f === 'sort') { filt(cat).sort = el.value; refreshList(cat); }
  else if (el.dataset.f === 'radius') { S.radius[cat] = +el.value * 1000; S.places[cat] = null; loadCat(cat, true); }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'alongForm') return;
  e.preventDefault();
  const v = String(new FormData(e.target).get('q') || '').trim();
  if (!v) return;
  const t = topicFor(v);
  runAlong(t ? { topic: t.id } : { q: v });
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.toolbar input[type=search]')) e.preventDefault();
  // cards that act as buttons (travel modes, stations) work from the keyboard like real buttons
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"][data-act], [role="button"][data-cb]')) { e.preventDefault(); e.target.click(); }
});

/* ---------- trip form ---------- */
/** Place suggestions as an ARIA combobox: arrow keys, Enter, Escape, click or tap. Only the newest answer is shown. */
function setupAC(inputId, suggId) {
  const input = $(inputId), ul = $(suggId); let timer, seq = 0, cur = -1;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', ul.id);
  ul.setAttribute('role', 'listbox'); ul.setAttribute('aria-label', 'Suggestions');
  const close = () => { ul.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); cur = -1; };
  const opts = () => [...ul.querySelectorAll('li[data-i]')];
  const mark = i => {
    const lis = opts(); if (!lis.length) return;
    cur = (i + lis.length) % lis.length;
    lis.forEach((li, k) => { li.setAttribute('aria-selected', String(k === cur)); li.classList.toggle('on', k === cur); });
    input.setAttribute('aria-activedescendant', lis[cur].id);
    lis[cur].scrollIntoView({ block: 'nearest' });
  };
  const pick = i => { const r = ul._r?.[i]; if (!r) return; input._place = r; input.value = r.label; close(); };
  input.addEventListener('input', () => {
    input._place = null; clearTimeout(timer);
    const v = input.value.trim(), my = ++seq;
    if (v.length < 3) { close(); return; }
    timer = setTimeout(async () => {
      try {
        // typeahead asks Photon and the local gazetteer (Nominatim's policy forbids autocomplete); "Plan" still resolves with geocode
        const r = typeof API.suggest === 'function' ? await API.suggest(v) : await API.geocode(v, { fast: true });
        if (my !== seq) return;   // a newer keystroke is waiting for its own answer
        ul._r = r; cur = -1;
        ul.innerHTML = r.map((x, i) => `<li role="option" id="${ul.id}-o${i}" data-i="${i}" aria-selected="false">${esc(x.label)}</li>`).join('') || '<li class="muted" role="option" aria-disabled="true">No matches</li>';
        ul.classList.add('open'); input.setAttribute('aria-expanded', 'true'); input.removeAttribute('aria-activedescendant');
      } catch { /* ignore */ }
    }, 450);
  });
  input.addEventListener('keydown', e => {
    if (!ul.classList.contains('open')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(cur < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : cur + (e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); pick(cur); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }   // closes the list, not the trip popover
  });
  ul.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the field
  ul.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) pick(+li.dataset.i); });
  input.addEventListener('blur', () => setTimeout(close, 160));
}

async function resolvePlace(input) {
  if (input._place) return input._place;
  const r = await API.geocode(input.value.trim());
  return r[0] || null;
}

async function startTrip() {
  if (!datesOk()) return;
  const btn = $('#planBtn'); btn.disabled = true; btn.textContent = 'Finding…';
  try {
    const from = await resolvePlace($('#fromInput')), to = await resolvePlace($('#toInput'));
    if (!to) { toast('Could not find that destination'); return; }
    if (!from) { toast('Could not find the origin city'); return; }
    await Promise.all([from, to].map(async p => { if (p.local) return; const c = await API.townCentre(p); if (c) Object.assign(p, c); }));
    $('#fromInput').value = from.label; $('#toInput').value = to.label;
    closeTripPop(true);
    const v = formValues();
    if (window.TPVMAssistant?.planTrip) await window.TPVMAssistant.planTrip({ from, to, ...v });   // one flow for every way of starting a trip
    else beginTrip({ from, to, ...v });
  } catch (err) {
    toast('Lookup failed – check your connection and try again');
  } finally { btn.disabled = false; btn.textContent = 'Plan this trip'; }
}
let popReturn = null;
function openTripPop() {
  popReturn = document.activeElement;
  closeShareMenu();
  $('#tripPop').hidden = false; $('#tripPill').setAttribute('aria-expanded', 'true');
  renderTripList(); showFormErr('');
  setTimeout(() => $('#toInput').focus(), 30);
}
/** restore: put focus back where it was before the popover opened (Escape, a finished form). */
function closeTripPop(restore) {
  if ($('#tripPop').hidden) return;
  $('#tripPop').hidden = true; $('#tripPill').setAttribute('aria-expanded', 'false');
  if (restore) (popReturn && document.contains(popReturn) && popReturn !== document.body ? popReturn : $('#tripPill')).focus();
}
const formValues = () => ({
  start: $('#startDate').value, end: $('#endDate').value,
  travelers: Math.max(1, Math.min(20, +$('#travelers').value || 1)), tier: +$('#tier').value || 1,
});
const showFormErr = msg => { const el = $('#formErr'); if (el) { el.textContent = msg; el.hidden = !msg; } };
/** Check-out must come after check-in: said in the form (and a toast), never silently replaced. */
function datesOk() {
  const { start, end } = formValues();
  if (start && end && end <= start) { const m = 'Check-out must be after check-in.'; showFormErr(m); toast(m); return false; }
  showFormErr('');
  return true;
}

function syncForm(e) {
  if (!S.trip) return;
  // moving check-in keeps the trip's length; a check-out on or before check-in is refused and put back
  if (e?.target?.id === 'startDate' && $('#startDate').value && S.trip.start) $('#endDate').value = addDaysIso($('#startDate').value, nights());
  if (!datesOk()) { $('#endDate').value = S.trip.end; return; }
  Object.assign(S.trip, formValues());
  S.region = regionFor(S.trip);
  syncDays(true);
  for (let d = 1; d <= S.plan.days; d++) ensureRoute(d);
  drawPlan(); save(); renderContent(); renderListsIfVisible();
}

/* ============================== hooks for the assistant (js/assistant.js) ============================== */
/** Start a trip from already-resolved places (what the form's "Plan trip" does). */
function beginTrip({ from, to, start, end, travelers, tier }) {
  $('#fromInput').value = from.label; $('#fromInput')._place = from;
  $('#toInput').value = to.label; $('#toInput')._place = to;
  if (start) $('#startDate').value = start;
  if (end) $('#endDate').value = end;
  if (travelers) $('#travelers').value = travelers;
  if (tier) $('#tier').value = String(tier);
  const prev = S.trip;
  if (prev) upsertTrip();   // the trip on screen keeps its slot in Your trips
  S.trip = { from, to, ...formValues() };
  // re-planning the same journey (another style, a day more) keeps its slot; a new journey gets a new one
  const same = (a, b) => hav(a, b) < 1.5;
  if (!prev || !S.tripId || !same(prev.from, from) || !same(prev.to, to)) S.tripId = newId();
  activateTrip(false);
}
/** user: the traveller added it by hand (Add to plan), so a later re-plan keeps it. */
function planAddPlace(p, day, user) {
  if (S.plan.items.some(i => i.key === p.key)) return false;
  const t = p.tags || {}, hours = t.opening_hours, fee = t.fee || t.charge;
  const it = { key: p.key, day, place: { key: p.key, cat: p.cat, name: p.name, lat: p.lat, lon: p.lon, sub: p.sub, tags: { website: t.website, phone: t.phone, tourism: t.tourism, historic: t.historic, amenity: t.amenity, leisure: t.leisure, natural: t.natural }, dist: p.dist, dur: p.dur, approx: p.approx, blurb: p.blurb, url: p.url, img: p.img, imgPage: p.imgPage, imgCredit: p.imgCredit } };
  // the day timeline reads these: time to spend there, opening hours and entry fee from the map data
  if (typeof PLANNER !== 'undefined') it.dwell = PLANNER.visitMinutes(p);
  if (hours) it.hours = String(hours);
  if (fee) it.fee = String(fee);
  if (user) it.user = true;
  S.plan.items.push(it);
  return true;
}
/** A place that did not come from the map data (for example a Wikipedia article with coordinates). */
function makePlace({ key, name, lat, lon, sub, blurb, notable, url }) {
  const s = sub || 'attraction', p = { key, cat: 'see', name, lat, lon, tags: {}, sub: s, chips: [pretty(s)], notable: !!notable, blurb, url };
  seedDist(p);
  return p;
}
/** Booking-site searches for the trip's dates and party size. */
function stayLinks() {
  const T = S.trip, city = T.to.city || T.to.name;
  return [
    ['Booking.com', `https://www.booking.com/searchresults.html?ss=${q(city)}&checkin=${T.start}&checkout=${T.end}&group_adults=${T.travelers}&no_rooms=${Math.ceil(T.travelers / 2)}`],
    ['Agoda', `https://www.agoda.com/search?textToSearch=${q(city)}&checkIn=${T.start}&checkOut=${T.end}&adults=${T.travelers}`],
    ['Airbnb', `https://www.airbnb.com/s/${q(city)}/homes?checkin=${T.start}&checkout=${T.end}&adults=${T.travelers}`],
    ['Google Hotels', `https://www.google.com/travel/search?q=${q('hotels in ' + city)}`],
  ];
}
/** Pick a way of travelling: the map shows it and the cost follows it. */
function selectMode(id) { S.mode = id; jSig = ''; if (S.tab !== 'plan') renderContent(); refreshMarkers(); save(); }
function setStay(base, name, perBed, key) { S.stayPick = base ? { base, name, perBed: !!perBed, ...(key ? { key } : {}) } : null; }
/* hovering a card in the Trip Book lights up its pin on the map */
document.addEventListener('mouseover', e => { const n = e.target.closest?.('[data-hl]'); if (n) markers[n.dataset.hl]?.el.classList.add('hl'); });
document.addEventListener('mouseout', e => { const n = e.target.closest?.('[data-hl]'); if (n) markers[n.dataset.hl]?.el.classList.remove('hl'); });
window.TPVM = {
  rerender: () => renderContent(), persist: () => save(),
  priceOf, stayLinks, selectMode, setStay, setBase, loadCat, placeIcon, kindLabel, fitJourney, gmapsRoute, openTripPop,
  S, ico, esc, fmtKm, fmtMin, money, range, hav, nights, dayLabel, toast, DISCLAIMER,
  beginTrip, planAddPlace, makePlace, optimiseDay, setTab, replan, calcBudget, calcModes, searchRow, topicFor, runAlong, planText,
  storyGo, storyPlay, ensureImages, stopNumbers, thumbHtml, normalizeSee: e => normalize('see', e), renderRail, renderStory,
  searchUI: term => { $('#gsearch').value = term; onGSearch(term, true); },
  // seams for later work (timeline, warnings, holidays …)
  scheduleRender: renderContent, renderNow, activeMode, recommendMode, undoable, undoSnapshot, announce, httpUrl, tierName, tripTitle, addDaysIso,
  savedTrips: () => tripCards(false), exportDoc,
};

/* ============================== init ============================== */
function init() {
  initMap(); renderTabs(); renderLayerBar();
  const today = new Date(), s = new Date(today), e = new Date(today);
  s.setDate(s.getDate() + 14); e.setDate(e.getDate() + 17);
  $('#startDate').value = iso(s); $('#endDate').value = iso(e);
  $('#startDate').min = iso(today);
  setupAC('#fromInput', '#fromSugg'); setupAC('#toInput', '#toSugg');
  $('#tripForm').addEventListener('submit', ev => { ev.preventDefault(); startTrip(); });
  ['#startDate', '#endDate', '#travelers', '#tier'].forEach(id => $(id).addEventListener('change', syncForm));
  const endMin = () => { const s = $('#startDate').value; if (s) $('#endDate').min = addDaysIso(s, 1); };
  $('#startDate').addEventListener('change', endMin); endMin();
  $('#gsearch').addEventListener('input', ev => onGSearch(ev.target.value));
  $('#gsearch').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); onGSearch(ev.target.value, true); } });
  $('#gclear').addEventListener('click', () => { $('#gsearch').value = ''; onGSearch(''); $('#gsearch').focus(); });
  $('#toast').addEventListener('click', e => { if (!e.target.closest('.toast-act') || !toastAct) return; const f = toastAct; toastAct = null; $('#toast').classList.remove('show', 'act'); f(); });

  // tabs: arrow keys move between them (and open them), Home and End jump to the ends
  $('#tabs').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...$('#tabs').querySelectorAll('.tab')], i = tabs.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault();
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    setTab(resolveTab(tabs[j].dataset.tab));
    $('#tabs .tab.on')?.focus();
  });

  migrateSaved();
  const link = location.hash.startsWith('#t=') ? location.hash : '';
  let ownLink = '';
  try { ownLink = localStorage.getItem(LINK_KEY) || ''; } catch { /* ignore */ }
  if (link && link !== ownLink && typeof TPVMShare !== 'undefined') {
    // someone else's link wins over what this browser had open: read it strictly, then open it as a new saved trip
    renderContent();
    TPVMShare.decode(link.slice(3)).then(o => TPVMShare.unpack(o)).catch(() => null).then(d => {
      if (d) { const moved = openTrip(d, savedIdFor(d)); toast(moved ? 'Opened a shared trip. Its dates had passed, so they were moved ahead' : 'Opened a shared trip'); }
      else { toast('That trip link could not be read'); restoreSaved(); }
    });
  } else restoreSaved();
  renderPill();

  $('#tripPill').addEventListener('click', () => ($('#tripPop').hidden ? openTripPop() : closeTripPop(true)));
  document.addEventListener('mousedown', e => {
    if (!$('#tripPop').hidden && !e.target.closest('#tripPop, #tripPill, .sugg, #toast')) closeTripPop();
    if (!$('#shareMenu').hidden && !e.target.closest('#shareMenu, #btnShare')) closeShareMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeTripPop(true); closeShareMenu(true); } });
  // the trip popover keeps Tab inside itself while open
  $('#tripPop').addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...$('#tripPop').querySelectorAll('input, select, button, a[href], [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  $('#btnNew').addEventListener('click', newTrip);
  $('#btnShare').addEventListener('click', () => ($('#shareMenu').hidden ? openShareMenu() : closeShareMenu(true)));
  $('#shareMenu').addEventListener('click', e => { const b = e.target.closest('[data-share]'); if (b) shareAction(b.dataset.share); });
  $('#shareMenu').addEventListener('keydown', e => {
    const items = [...$('#shareMenu').querySelectorAll('button:not([hidden])')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus(); }
    else if (e.key === 'Tab') closeShareMenu();
  });
  addEventListener('beforeprint', buildPrint);

  // offline: a small chip says so; the service worker (https or localhost only) serves the saved shell and data pack
  const net = () => { $('#offlineChip').hidden = navigator.onLine !== false; };
  addEventListener('online', net); addEventListener('offline', net); net();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* runs without the offline shell */ }));
  }
}

/** Fill the trip form from the trip on screen. */
function fillForm() {
  const T = S.trip;
  $('#fromInput').value = T.from.label; $('#toInput').value = T.to.label;
  $('#fromInput')._place = T.from; $('#toInput')._place = T.to;
  if (T.start) $('#startDate').value = T.start;
  if (T.end) $('#endDate').value = T.end;
  $('#travelers').value = T.travelers; $('#tier').value = String(T.tier);
}
/** A trip whose dates have passed moves to two weeks from today, keeping its length. True when it moved. */
function freshenDates() {
  const T = S.trip, today = iso(new Date());
  if (T.start && T.start >= today) return false;
  const n = nights();
  T.start = addDaysIso(today, 14); T.end = addDaysIso(T.start, n);
  return true;
}
/** Re-open the trip this browser had on screen (tpvm.v1). */
function restoreSaved() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(CUR_KEY) || localStorage.getItem('wayfarer.v1') || 'null'); } catch { /* ignore */ }
  if (!(saved?.trip?.to && saved.trip.from)) { renderContent(); return; }
  S.trip = saved.trip; S.plan = saved.plan || S.plan; S.base = saved.base; S.bookCtx = saved.ctx || null; S.stayPick = saved.stay || null;
  S.tab = saved.tab && saved.tab !== 'search' && saved.tab !== 'overview' ? saved.tab : 'plan';
  S.tripId = typeof saved.id === 'string' ? saved.id : newId();
  const moved = freshenDates();
  fillForm();
  S.story.step = typeof saved.page === 'string' ? saved.page : 'all';
  activateTrip(true);
  if (saved.mode) { S.mode = saved.mode; save(); }   // activateTrip clears it
  if (moved) toast(`This trip's dates had passed, so it now starts ${dayLabel(1)} (same length)`);
}
/** A link to a trip that is already in Your trips (same journey, dates and stops) reuses its slot instead of adding a copy. */
function savedIdFor(d) {
  const fp = x => [x.trip.from.lat.toFixed(3), x.trip.from.lon.toFixed(3), x.trip.to.lat.toFixed(3), x.trip.to.lon.toFixed(3), x.trip.start, x.plan.items.map(i => i.day + ':' + i.key).join(',')].join('|');
  const want = fp(d);
  for (const e of readTrips()) { const u = TPVMShare.unpack(e.data); if (u && fp(u) === want) return e.id; }
  return null;
}
/** One-time move from the single saved trip (tpvm.v1) to the saved-trips list. */
function migrateSaved() {
  try {
    if (localStorage.getItem(TRIPS_KEY) || typeof TPVMShare === 'undefined') return;
    const v = JSON.parse(localStorage.getItem(CUR_KEY) || 'null');
    if (!v?.trip?.from || !v.trip.to || !v.plan) { store(TRIPS_KEY, '[]'); return; }
    const id = typeof v.id === 'string' ? v.id : newId();
    if (!v.id) { v.id = id; store(CUR_KEY, JSON.stringify(v)); }
    const data = TPVMShare.pack({ trip: v.trip, plan: v.plan, base: v.base, mode: v.mode, stayPick: v.stay, ctx: v.ctx }, true);
    store(TRIPS_KEY, JSON.stringify([{ id, title: tripTitle(v.trip), start: v.trip.start, end: v.trip.end, days: v.plan.days, stops: (v.plan.items || []).length, savedAt: Date.now(), data }]));
  } catch { /* nothing to migrate */ }
}
/** "New trip": the trip on screen stays in Your trips; the start page opens. */
function newTrip() {
  if (S.trip) upsertTrip();
  S.token++;   // loads still running for the old trip stop writing
  S.trip = null; S.tripId = null; S.plan = { days: 3, items: [], active: 1 }; S.routes = {}; S.mode = null; S.stayPick = null; S.bookCtx = null;
  S.places = {}; S.loading = {}; S.reach = null; S.guide = null; S.weather = null; S.base = null;
  stopStoryPlay(); closeShareMenu(); closeTripPop();
  try { localStorage.removeItem(CUR_KEY); } catch { /* ignore */ }
  syncNow();   // clears the #t= link
  setTab('plan', true); renderTabs(); refreshMarkers(); renderContent();
  window.TPVMAssistant?.onTripChanged?.();
  toast('Your trip is kept under Your trips');
}
init();
})();
