/* TPVM share: the trip as a compact link (#t=…), a strict reader for links and saved trips, and file exports
   (calendar .ics, GPX, KML). Pure functions with no app state: js/app.js passes the trip in. Loaded before app.js.

   Link payload (v1), short keys to keep a 3-day trip well under 2,000 characters:
     { v: 1, f: place, t: place, s: start, e: end, p: travellers, r: tier, m: mode, y: stay, b: custom base, i: interests, c: pace,
       d: [[stop, …] per day] }   place = { n, c, s, k, l, a, o, w, x }   stop = [name, lat, lon, key, cat, sub, dwell, hours, blurb, url, web, user (1: added by hand)]
   A link (or a saved trip) is untrusted input: unpack() keeps only fields of the expected type, range and length. */
const TPVMShare = (() => {
  'use strict';
  const MODES = ['flight', 'train', 'bus', 'cab', 'self'], TIERS = [0.6, 1, 2], PACES = ['relaxed', 'balanced', 'packed'];
  const CATS = ['see', 'stay', 'food', 'shop', 'transit'];
  const MAX_IN = 24000, MAX_JSON = 300000;   // longest link we read, largest JSON we inflate it to

  /* ---------- strict readers ---------- */
  const CTRL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
  const str = (x, max) => typeof x === 'string' && x.length <= max ? x.replace(CTRL, ' ').trim() : '';
  const num = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : null;
  const isoDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(new Date(x + 'T00:00:00')) ? x : '';
  const key = x => { const s = typeof x === 'number' && Number.isFinite(x) ? String(x) : x; return typeof s === 'string' && /^[^\s<>"'`\\]{1,100}$/.test(s) ? s : ''; };
  const httpUrl = u => { if (typeof u !== 'string' || u.length > 600 || !/^https?:\/\//i.test(u)) return ''; try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  const r5 = n => Math.round(n * 1e5) / 1e5;
  const addDays = (d0, n) => { const d = new Date(d0 + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  function readPlace(o) {
    if (!o || typeof o !== 'object') return null;
    const name = str(o.n, 150), lat = num(o.a, -90, 90), lon = num(o.o, -180, 180);
    if (!name || lat == null || lon == null) return null;
    const p = { name, city: str(o.c, 150) || name, state: str(o.s, 80), cc: /^[A-Z]{2}$/.test(o.k) ? o.k : '', label: str(o.l, 300) || name, lat, lon };
    const w = str(o.w, 200); if (w) p.wikiTitle = w;
    if (o.x === 1) p.local = true;
    return p;
  }

  /* ---------- the trip in, the trip out ---------- */
  /** The trip as a compact object. `rich` (saved trips) also keeps descriptions and links, which a link leaves out. */
  function pack({ trip, plan, base, mode, stayPick, ctx }, rich) {
    const P = p => ({ n: p.name, c: p.city && p.city !== p.name ? p.city : undefined, s: p.state || undefined, k: p.cc || undefined,
      l: p.label && p.label !== p.name ? p.label : undefined, a: r5(p.lat), o: r5(p.lon), w: p.wikiTitle || undefined, x: p.local ? 1 : undefined });
    const d = [];
    for (let day = 1; day <= plan.days; day++) {
      d.push(plan.items.filter(i => i.day === day).map(i => {
        const p = i.place, s = [p.name, r5(p.lat), r5(p.lon), String(i.key), p.cat || 'see', p.sub || ''];
        const dwell = i.dwell ?? p.dwell, hours = i.hours || p.tags?.opening_hours || '';
        // a stop the traveller added by hand ends with a 1, so a later re-plan keeps it
        const extra = rich ? [p.blurb || '', p.url || '', p.tags?.website || ''] : i.user ? ['', '', ''] : [];
        const tail = [dwell || 0, hours, ...extra, ...(i.user ? [1] : [])];
        while (tail.length && !tail[tail.length - 1]) tail.pop();   // no trailing empty fields
        return s.concat(tail);
      }));
    }
    const o = { v: 1, f: P(trip.from), t: P(trip.to), s: trip.start, e: trip.end, p: trip.travelers, r: trip.tier, d };
    if (mode) o.m = mode;
    if (stayPick) o.y = { b: Math.round(stayPick.base), n: stayPick.name, k: stayPick.key || undefined, h: stayPick.perBed ? 1 : undefined };
    if (base?.custom) o.b = { n: base.name, a: r5(base.lat), o: r5(base.lon) };
    if (ctx?.interests?.length) o.i = ctx.interests;
    if (ctx?.pace && ctx.pace !== 'balanced') o.c = ctx.pace;
    return o;
  }

  /** A packed trip back into the app's shapes, or null. Anything of the wrong type, range or length is dropped. */
  function unpack(o) {
    if (!o || typeof o !== 'object' || o.v !== 1 || !Array.isArray(o.d)) return null;
    const from = readPlace(o.f), to = readPlace(o.t);
    if (!from || !to || !o.d.length || o.d.length > 30) return null;
    const days = o.d.length;
    let start = isoDate(o.s), end = isoDate(o.e);
    if (start && (!end || end <= start)) end = addDays(start, Math.max(1, days - 1));
    const items = [], seen = new Set();
    o.d.forEach((list, di) => {
      if (!Array.isArray(list)) return;
      list.slice(0, 40).forEach(s => {
        if (!Array.isArray(s) || items.length >= 200) return;
        const name = str(s[0], 150), lat = num(s[1], -90, 90), lon = num(s[2], -180, 180), k = key(s[3]);
        if (!name || lat == null || lon == null || !k || seen.has(k)) return;
        seen.add(k);
        const sub = typeof s[5] === 'string' && /^[\w -]{0,40}$/.test(s[5]) ? s[5] : '';
        const place = { key: k, cat: CATS.includes(s[4]) ? s[4] : 'see', name, lat, lon, sub: sub || 'attraction', tags: {} };
        const dwell = num(s[6], 5, 720); if (dwell) place.dwell = dwell;
        const hours = str(s[7], 200); if (hours) place.tags.opening_hours = hours;
        const blurb = str(s[8], 800); if (blurb) place.blurb = blurb;
        const url = httpUrl(s[9]); if (url) place.url = url;
        const web = httpUrl(s[10]); if (web) place.tags.website = web;
        const item = { key: k, day: di + 1, place };   // the day timeline reads the time there and the hours from the item
        if (dwell) item.dwell = dwell;
        if (hours) item.hours = hours;
        if (s[11] === 1) item.user = true;
        items.push(item);
      });
    });
    const trip = { from, to, start, end, travelers: Math.round(num(o.p, 1, 20) || 2), tier: TIERS.includes(o.r) ? o.r : 1 };
    let stayPick = null;
    if (o.y && typeof o.y === 'object') {
      const b = num(o.y.b, 1, 1e7), n = str(o.y.n, 150);
      if (b && n) stayPick = { base: b, name: n, perBed: o.y.h === 1, ...(key(o.y.k) ? { key: key(o.y.k) } : {}) };
    }
    let base = null;
    if (o.b && typeof o.b === 'object') {
      const n = str(o.b.n, 150), lat = num(o.b.a, -90, 90), lon = num(o.b.o, -180, 180);
      if (n && lat != null && lon != null) base = { name: n, lat, lon, custom: true };
    }
    const interests = Array.isArray(o.i) ? o.i.filter(x => typeof x === 'string' && /^[a-z]{2,20}$/.test(x)).slice(0, 10) : [];
    return { trip, plan: { days, items, active: 1 }, base, mode: MODES.includes(o.m) ? o.m : null, stayPick, ctx: { interests, pace: PACES.includes(o.c) ? o.c : 'balanced' } };
  }

  /* ---------- the link: JSON → deflate-raw → base64url ('z…'), or plain base64url JSON ('j…') where compression is missing ---------- */
  const b64u = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
  async function readAll(stream, max) {
    const rd = stream.getReader(), parts = []; let n = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      n += value.length;
      if (n > max) { rd.cancel().catch(() => {}); throw new Error('too large'); }   // a small link must not inflate into megabytes
      parts.push(value);
    }
    const out = new Uint8Array(n); let at = 0;
    parts.forEach(p => { out.set(p, at); at += p.length; });
    return out;
  }
  async function encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream === 'function') {
      try { return 'z' + b64u(await readAll(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')), MAX_JSON)); } catch { /* deflate-raw unsupported: plain below */ }
    }
    return 'j' + b64u(bytes);
  }
  /** The parsed object from a link fragment, or null. */
  async function decode(s) {
    try {
      if (typeof s !== 'string' || s.length < 2 || s.length > MAX_IN || !/^[zj][A-Za-z0-9_-]+$/.test(s)) return null;
      let bytes = unb64u(s.slice(1));
      if (s[0] === 'z') {
        if (typeof DecompressionStream !== 'function') return null;
        bytes = await readAll(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')), MAX_JSON);
      } else if (bytes.length > MAX_JSON) return null;
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch { return null; }
  }

  /* ---------- exports ---------- */
  /* doc = { id, title, start, end, base: { name, lat, lon } | null,
             days: [{ n, date, title, start (minutes) | null, line: [[lat, lon], …] | null, stops: [{ name, lat, lon, kind, desc, dwell, at, legMin }] }] } */
  const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
  const xml = s => String(s ?? '').replace(XML_BAD, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const icsText = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(CTRL, m => (m === '\n' ? m : ' ')).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  /** iCalendar lines are folded at 75 octets (UTF-8), never inside a character. */
  function fold(line) {
    const enc = new TextEncoder(), out = []; let cur = '', n = 0;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
      cur += ch; n += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  const ymd = d => d.replace(/-/g, '');
  const pad = n => String(n).padStart(2, '0');
  /** Minutes after midnight on `date` as a floating local time (no zone: it reads the same wherever the calendar is). */
  const localStamp = (date, min) => { const day = Math.floor(min / 1440), m = ((min % 1440) + 1440) % 1440; return `${ymd(addDays(date, day))}T${pad(Math.floor(m / 60))}${pad(m % 60)}00`; };
  const utcStamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

  /** The schedule of a day: the stop's own time when it has one (the app passes the day timeline's), else one after another
      from the day's start (09:00 when none is given) with the drive between. */
  function schedule(day) {
    let clock = Number.isFinite(day.start) ? day.start : 9 * 60;
    return day.stops.map((s, i) => {
      if (i > 0 && Number.isFinite(s.legMin)) clock += Math.round(s.legMin);
      const at = Math.round(Number.isFinite(s.at) ? s.at : clock), dur = Math.round(s.dwell > 0 ? s.dwell : 60);   // whole minutes in the file
      clock = at + dur;
      return { ...s, at, dur };
    });
  }

  function ics(doc) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TPVM//Trip planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(doc.title)];
    const stamp = utcStamp(), uid = s => `${doc.id}-${s}@tpvm`;
    if (doc.start && doc.end) {
      L.push('BEGIN:VEVENT', 'UID:' + uid('trip'), 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd(doc.start), 'DTEND;VALUE=DATE:' + ymd(addDays(doc.end, 1)),
        'SUMMARY:' + icsText(doc.title), 'DESCRIPTION:' + icsText(doc.days.map(d => `Day ${d.n}: ${d.stops.map(s => s.name).join(', ') || 'free'}`).join('\n')), 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    doc.days.forEach(d => schedule(d).forEach((s, i) => {
      L.push('BEGIN:VEVENT', 'UID:' + uid(`d${d.n}-s${i + 1}`), 'DTSTAMP:' + stamp, 'DTSTART:' + localStamp(d.date, s.at), 'DTEND:' + localStamp(d.date, s.at + s.dur),
        'SUMMARY:' + icsText(s.name), 'LOCATION:' + icsText(s.name), `GEO:${s.lat.toFixed(6)};${s.lon.toFixed(6)}`,
        'DESCRIPTION:' + icsText([`Day ${d.n}${d.title ? ' · ' + d.title : ''}`, s.kind, s.desc, `https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lon}#map=17/${s.lat}/${s.lon}`].filter(Boolean).join('\n')), 'END:VEVENT');
    }));
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  const ll = (lat, lon) => `lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"`;
  /** Long road geometry is thinned to at most `max` points (ends kept). */
  const thin = (pts, max = 1500) => { if (pts.length <= max) return pts; const k = Math.ceil(pts.length / max), out = pts.filter((_, i) => i % k === 0); out.push(pts[pts.length - 1]); return out; };

  function gpx(doc) {
    const wpt = (p, desc) => `  <wpt ${ll(p.lat, p.lon)}><name>${xml(p.name)}</name>${desc ? `<desc>${xml(desc)}</desc>` : ''}</wpt>`;
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx version="1.1" creator="TPVM" xmlns="http://www.topografix.com/GPX/1/1">',
      `  <metadata><name>${xml(doc.title)}</name><time>${new Date().toISOString()}</time></metadata>`];
    if (doc.base) out.push(wpt(doc.base, 'Your base'));
    doc.days.forEach(d => d.stops.forEach(s => out.push(wpt(s, [`Day ${d.n}`, s.kind, s.desc].filter(Boolean).join(' · ')))));
    doc.days.forEach(d => {
      if (!d.stops.length) return;
      const pts = [...(doc.base ? [doc.base] : []), ...d.stops, ...(doc.base ? [doc.base] : [])];
      out.push(`  <rte><name>${xml(`Day ${d.n}${d.title ? ' · ' + d.title : ''}`)}</name>`, ...pts.map(p => `    <rtept ${ll(p.lat, p.lon)}><name>${xml(p.name)}</name></rtept>`), '  </rte>');
    });
    out.push('</gpx>');
    return out.join('\n') + '\n';
  }

  function kml(doc) {
    const c = (lat, lon) => `${lon.toFixed(6)},${lat.toFixed(6)},0`;
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', '<Document>', `  <name>${xml(doc.title)}</name>`];
    if (doc.base) out.push(`  <Placemark><name>${xml(doc.base.name)}</name><description>Your base</description><Point><coordinates>${c(doc.base.lat, doc.base.lon)}</coordinates></Point></Placemark>`);
    doc.days.forEach(d => {
      out.push('  <Folder>', `    <name>${xml(`Day ${d.n}${d.title ? ' · ' + d.title : ''}`)}</name>`);
      // the stop's name already carries its number in the trip ("3. Amber Fort"), as on the map
      d.stops.forEach(s => out.push(`    <Placemark><name>${xml(s.name)}</name><description>${xml([s.kind, s.desc].filter(Boolean).join(' · '))}</description><Point><coordinates>${c(s.lat, s.lon)}</coordinates></Point></Placemark>`));
      const line = d.line?.length > 1 ? thin(d.line) : d.stops.length ? [...(doc.base ? [[doc.base.lat, doc.base.lon]] : []), ...d.stops.map(s => [s.lat, s.lon]), ...(doc.base ? [[doc.base.lat, doc.base.lon]] : [])] : [];
      if (line.length > 1) out.push(`    <Placemark><name>${xml(`Day ${d.n} route`)}</name><LineString><tessellate>1</tessellate><coordinates>${line.map(p => c(p[0], p[1])).join(' ')}</coordinates></LineString></Placemark>`);
      out.push('  </Folder>');
    });
    out.push('</Document>', '</kml>');
    return out.join('\n') + '\n';
  }

  /** Save text as a file through a temporary Blob link. */
  function download(name, mime, text) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const slug = s => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/→/g, ' to ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'trip';

  return { pack, unpack, encode, decode, ics, gpx, kml, download, slug, httpUrl, addDays };
})();
