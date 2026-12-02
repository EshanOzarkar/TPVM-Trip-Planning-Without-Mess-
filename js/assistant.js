/* TPVM assistant: understands a trip request (or a pasted itinerary), then builds it with the portal's own
   data: geocoding, road routing, places, the Indian price/tax model and Wikivoyage.

   - Instant mode (default): a rules-based parser tuned for Indian trips. No download, works everywhere.
   - Optional on-device AI: a small open model (Qwen2.5, Apache-2.0) run in the browser with WebLLM helps with
     messier wording and summarises Wikivoyage answers. It only *understands*; distances, times and costs always
     come from the portal's engine, never from the model. */
(() => {
'use strict';
const T = window.TPVM;
if (!T) return;
const { S, ico, esc, fmtKm, fmtMin, range, money, hav } = T;
const $ = (s, el = document) => el.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 30000, step = 350) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch { /* keep waiting */ } await sleep(step); }
  return false;
}

/* ============================== language: Indian travel phrasing ============================== */
const ALIAS = {
  bangalore: 'Bengaluru', bombay: 'Mumbai', calcutta: 'Kolkata', madras: 'Chennai', cochin: 'Kochi', trivandrum: 'Thiruvananthapuram',
  pondicherry: 'Puducherry', pondy: 'Puducherry', banaras: 'Varanasi', benares: 'Varanasi', kashi: 'Varanasi', gurgaon: 'Gurugram',
  poona: 'Pune', dilli: 'Delhi', simla: 'Shimla', mysore: 'Mysuru', mangalore: 'Mangaluru', baroda: 'Vadodara', allahabad: 'Prayagraj',
  vizag: 'Visakhapatnam', ncr: 'Delhi', 'leh ladakh': 'Leh', 'new delhi': 'New Delhi', hampi: 'Hampi', 'pink city': 'Jaipur',
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const STOPWORDS = new Set(['i', 'we', 'how', 'what', 'when', 'where', 'why', 'who', 'plan', 'trip', 'want', 'go', 'going', 'travel', 'get', 'can', 'should', 'is', 'are', 'the', 'a', 'an', 'my', 'our', 'please', 'help', 'me', 'show', 'tell', 'do', 'does', 'best', 'any', 'add', 'remove', 'delete', 'find', 'search', 'day', 'days', 'night', 'nights', 'reach', 'visit', 'see', 'ok', 'okay', 'yes', 'no', 'thanks', 'thank', 'cool', 'great', 'nice', 'good', 'bye', 'sure', 'hmm',
  'for', 'from', 'with', 'to', 'in', 'at', 'on', 'by', 'of', 'and']);
// words that can never start a place name, even in a clear route ("trip to Nice", "trip to The Nilgiris" are fine)
const HARD_NOT = new Set(['i', 'we', 'you', 'me', 'my', 'our', 'how', 'what', 'when', 'where', 'why', 'who', 'which', 'is', 'are', 'can', 'should', 'do', 'does', 'please', 'help', 'show', 'tell', 'add', 'remove', 'delete', 'find', 'search', 'day', 'days', 'night', 'nights', 'plan', 'want', 'go', 'get', 'visit', 'see', 'reach', 'trip', 'travel', 'going', 'for', 'from', 'with', 'to', 'in', 'at', 'on', 'by', 'of', 'and', 'ok', 'okay', 'yes', 'no', 'thanks', 'a', 'an', 'some', 'this', 'next', 'that', 'it', 'there', 'here', 'save', 'spend']);
const NOT_PLACES = new Set(['food', 'street food', 'local food', 'shopping', 'sightseeing', 'temples', 'museums', 'forts', 'markets', 'beaches', 'nightlife', 'culture', 'heritage', 'adventure', 'sights', 'places', 'things', 'it', 'there', 'everything', 'city', 'the city', 'and', 'more', 'etc', 'budget', 'luxury', 'relaxing',
  'nature', 'wildlife', 'spiritual', 'pilgrimage', 'history', 'palaces', 'monuments', 'waterfalls', 'hills', 'galleries', 'architecture']);
const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, '').trim();
const cityLike = s => { s = clean(s); const w = s.split(' '); return !!s && w.length <= 3 && !/[\d,;:!?]/.test(s) && !STOPWORDS.has(w[0].toLowerCase()) && s.length > 1; };
/** Looser than cityLike, for places in a clear route pattern: a leading "The" or a word like "Nice" is fine. */
const routeLike = s => {
  s = clean(s);
  if (!s || s.length < 2 || /[\d,;:!?]/.test(s)) return false;
  let w = s.split(' ');
  if (w[0].toLowerCase() === 'the' && w.length > 1) w = w.slice(1);
  return w.length <= 3 && !HARD_NOT.has(w[0].toLowerCase()) && !NOT_PLACES.has(w.join(' ').toLowerCase());
};
const tidyCity = s => clean(s).replace(/\b(city|trip|tour|holiday|vacation|visit|please)\b$/i, '').replace(/^(the)\s+/i, '').trim();
const END = '(?=\\s+(?:(?:for|on|with|in|by|via|from|visit|see|seeing|staying|budget|luxury|cheap|premium|comfort|that|where|tell|what|which|please|suggest|show|give|recommend|can|could|how|my|we|so|but|also|because|then|let|need|want|i|am|im|i\'m|this|next|during|starting|leaving|jaana|jana|se)\\b|and\\s+(?:see|visit|cover)|\\d)|[,.;!?\\n]|$)';
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const numWords = s => String(s).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, w => NUM_WORDS[w.toLowerCase()]);
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

/** "Delhi-Manali", "Delhi → Agra → Jaipur", "Delhi to Agra to Jaipur", "Mumbai to Pune and Lonavala", "Delhi se Jaipur":
    the places in order, or null. Two places joined by a plain "to" are left to the other patterns. */
function parseChain(text) {
  const head = text.replace(/^\s*(?:(?:plan|planning|a|an|my|our|road|trip|tour)\s+)*(?:from\s+)?/i, '')
    .split(/[,.;!?\n(]|\s+(?:for|with|in|on|by|via|from|visit|visiting|see|budget|luxury|cheap|premium|during|this|next|starting|leaving|jaana|jana)\b|\s+\d/i)[0];
  const seps = head.match(/\s*(?:->|→|–|—|>)\s*|\s+-\s+|(?<=[A-Za-z])-(?=[A-Za-z])|\s+(?:to|and|then|se)\s+/gi) || [];
  if (!seps.length || /^\s*and\s*$/i.test(seps[0])) return null;
  const parts = head.split(/\s*(?:->|→|–|—|>)\s*|\s+-\s+|(?<=[A-Za-z])-(?=[A-Za-z])|\s+(?:to|and|then|se)\s+/i).map(clean);
  const strong = seps.some(s => !/^\s*(?:to|and|then)\s*$/i.test(s));   // an arrow, a dash or "se"
  if (parts.length < 2 || (parts.length < 3 && !strong) || !parts.every(routeLike)) return null;
  return parts.map(tidyCity);
}

function parseRoute(text) {
  let from = null, to = null, via = [], m;
  const chain = parseChain(text);
  if (chain) { [from, to, ...via] = chain; }
  else if ((m = text.match(new RegExp('\\bfrom\\s+(.+?)\\s+to\\s+(.+?)' + END, 'i'))) && routeLike(m[1]) && routeLike(m[2])) { from = m[1]; to = m[2]; }
  else if ((m = text.match(/^\s*(?:plan\s+)?([A-Za-z][A-Za-z .'-]{1,30}?)\s*(?:->|→|–|—|\bto\b)\s*([A-Za-z][A-Za-z .'-]{1,30}?)(?=\s+(?:for|on|with|in|by|via|visit|see|budget|luxury|cheap|\d)|[,.;!?\n]|$)/i)) && routeLike(m[1]) && routeLike(m[2])) { from = m[1]; to = m[2]; }
  if (!from && !to && (m = text.match(new RegExp('\\b(?:reach|get to|go to|going to|travel to|travelling to|drive to|fly to|trip to|visit)\\s+(.+?)\\s+from\\s+(.+?)' + END, 'i'))) && routeLike(m[1]) && routeLike(m[2])) { to = m[1]; from = m[2]; }
  if (!to) {
    const N = '(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\\s*[- ]?\\s*(?:days?|nights?|weeks?|din|raat)';
    const pats = [
      [new RegExp('\\b(?:trip|travel|travelling|traveling|journey|holiday|vacation|tour|go|going|fly|drive|head|heading)\\s+to\\s+(.+?)' + END, 'i'), routeLike],
      [new RegExp('\\b' + N + '\\s+(?:in|at|around|to)\\s+(.+?)' + END, 'i'), routeLike],
      [new RegExp('\\b(?:weekend|trip|holiday|vacation|stay)\\s+(?:in|at)\\s+(.+?)' + END, 'i'), routeLike],
      [/\bplan\s+(?:a\s+|an\s+|my\s+|the\s+)?(?:\d+[- ]?days?\s+)?([A-Za-z][A-Za-z .'-]{1,25}?)\s+(?:trip|itinerary|tour)\b/i, cityLike],
      // "4 nights Manali from Delhi"
      [new RegExp('\\b\\d+\\s*[- ]?\\s*(?:days?|nights?|din|raat)\\s+(?!(?:in|at|around|to|for|from|with|of|on|by|and|trip|tour|holiday|vacation|stay|budget|luxury|trip)\\b)([A-Za-z].*?)' + END, 'i'), cityLike],
      // "Udaipur from Ahmedabad", "Kerala for a week from Bengaluru", "Manali in December from Delhi"
      [new RegExp('^\\s*(?:plan\\s+)?([A-Za-z][A-Za-z .\'-]{1,30}?)\\s+(?=from\\s|for\\s+' + N + '|in\\s+' + MON_RE + '\\b|this\\s+(?:weekend|month)\\b|next\\s+(?:weekend|week|month)\\b)', 'i'), cityLike],
      // Hinglish: "Jaipur jaana hai 3 din"
      [/^\s*([A-Za-z][A-Za-z .'-]{1,30}?)\s+(?:jaana|jana|jaane|jaenge|jayenge|ghumna|ghoomna|ghumne)\b/i, cityLike],
    ];
    for (const [re, ok] of pats) { m = text.match(re); if (m && ok(m[1])) { to = m[1]; break; } }
  }
  if (!from) { m = text.match(new RegExp('\\b(?:from|starting from|leaving from|departing from|starting in)\\s+(.+?)' + END, 'i')); if (m && routeLike(m[1])) from = m[1]; }
  from = from && tidyCity(from); to = to && tidyCity(to);
  if (from && to && from.toLowerCase() === to.toLowerCase()) from = null;
  via = via.filter(v => v && ![from, to].some(x => x && x.toLowerCase() === v.toLowerCase()));
  return { from, to, via };
}

/** Local calendar date as "YYYY-MM-DD" (no time-zone shift). */
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Start (and end, for "12–15 Dec") dates in the text. `today` is a parameter so tests are deterministic. */
function parseDateRange(text, today = new Date()) {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const mk = (y, mo, d) => { const x = new Date(y, mo, d); return x.getFullYear() === y && x.getMonth() === mo && x.getDate() === d ? x : null; };
  const future = (mo, d, yr) => { if (yr) return mk(yr, mo, d); let x = mk(t0.getFullYear(), mo, d); if (x && x < t0) x = mk(t0.getFullYear() + 1, mo, d); return x; };
  const after = (s, mo, d) => { let e = mk(s.getFullYear(), mo, d); if (e && e <= s) e = mk(s.getFullYear() + 1, mo, d); return e; };
  const plus = n => { const d = new Date(t0); d.setDate(d.getDate() + n); return d; };
  const mon = s => MONTHS.indexOf(s.slice(0, 3).toLowerCase());
  const yr4 = y => (y ? (y.length === 2 ? 2000 + +y : +y) : null);
  const res = (s, e) => ({ start: s ? isoDate(s) : null, end: s && e ? isoDate(e) : null });
  const SUF = '(?:st|nd|rd|th)?', TO = '\\s*(?:-|–|—|to|till|until)\\s*';
  let m;
  if ((m = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/))) return res(mk(+m[1], +m[2] - 1, +m[3]));
  // "12th to 15th Dec", "12–15 Dec", "25 Dec to 28 Dec"
  if ((m = text.match(new RegExp('\\b(\\d{1,2})' + SUF + '(?:\\s+' + MON_RE + ')?' + TO + '(\\d{1,2})' + SUF + '\\s+' + MON_RE + '\\b(?:,?\\s+(20\\d{2}))?', 'i')))) {
    const s = future(mon(m[2] || m[4]), +m[1], yr4(m[5]));
    if (s) return res(s, after(s, mon(m[4]), +m[3]));
  }
  // "Dec 12-15", "Dec 12 to Dec 15"
  if ((m = text.match(new RegExp('\\b' + MON_RE + '\\s+(\\d{1,2})' + SUF + TO + '(?:' + MON_RE + '\\s+)?(\\d{1,2})' + SUF + '\\b(?:,?\\s+(20\\d{2}))?', 'i')))) {
    const s = future(mon(m[1]), +m[2], yr4(m[5]));
    if (s) return res(s, after(s, mon(m[3] || m[1]), +m[4]));
  }
  // "12-12-2026", "12/12/26", "12/12" (day first, as written in India)
  if ((m = text.match(/\b(\d{1,2})([\/.-])(\d{1,2})(?:\2(\d{4}|\d{2}))?\b/)) && (m[4] || m[2] === '/')) {
    const s = future(+m[3] - 1, +m[1], yr4(m[4]));
    if (s) return res(s);
  }
  if ((m = text.match(new RegExp('\\b(\\d{1,2})' + SUF + '\\s+(?:of\\s+)?' + MON_RE + '\\b(?:,?\\s+(20\\d{2}))?', 'i')))) { const s = future(mon(m[2]), +m[1], yr4(m[3])); if (s) return res(s); }
  if ((m = text.match(new RegExp('\\b' + MON_RE + '\\s+(\\d{1,2})' + SUF + '\\b(?:,?\\s+(20\\d{2}))?', 'i')))) { const s = future(mon(m[1]), +m[2], yr4(m[3])); if (s) return res(s); }
  const t = text.toLowerCase();
  if (/\bday after tomorrow\b/.test(t)) return res(plus(2));
  if (/\btomorrow\b/.test(t)) return res(plus(1));
  if (/\btoday\b|\btonight\b/.test(t)) return res(t0);
  const dow = t0.getDay(), sat = dow === 0 ? -1 : 6 - dow;   // this week's Saturday (yesterday on a Sunday)
  if (/\bnext\s+weekend\b/.test(t)) return res(plus(sat + 7));
  if (/\b(?:this|coming)\s+weekend\b/.test(t)) return res(plus(Math.max(0, sat)));
  if ((m = t.match(/\b(?:(this|next|coming|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/))) {
    const wd = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(m[2]);
    let diff = (wd - dow + 7) % 7;
    if (m[1] === 'next' && !diff) diff = 7;
    return res(plus(diff));
  }
  if (/\bchristmas\b|\bxmas\b/.test(t)) return res(future(11, 24));
  if (/\bnew\s*year\b/.test(t)) return res(future(11, 30));
  if ((m = t.match(new RegExp('\\b(?:in|this|next|during|coming|for|around)\\s+' + MON_RE + '\\b')))) {
    const mo = mon(m[1]), firstSat = y => { const d = new Date(y, mo, 1); d.setDate(1 + (6 - d.getDay() + 7) % 7); return d; };
    let s = firstSat(t0.getFullYear() + (mo < t0.getMonth() ? 1 : 0));
    if (s < t0) { s = plus(Math.max(0, sat)); if (s.getMonth() !== mo) s = firstSat(t0.getFullYear() + 1); }
    return res(s);
  }
  return res(null);
}
const parseDate = (text, today = new Date()) => parseDateRange(text, today).start;

const splitList = s => String(s).split(/\s*(?:,|;|\band\b|&|\+|→|->|\n|•|\bthen\b)\s*/i)
  .map(x => clean(x).replace(/\s+(?:for|on|with|in|by|budget|luxury|cheap|from|to|and)\b.*$/i, '').replace(/^(?:the|a)\s+(?=[A-Z])/i, ''))
  .filter(x => x.length > 2 && x.length < 60 && !NOT_PLACES.has(x.toLowerCase()) && !/^\d+$/.test(x) && !/^(what|which|how|where|when|why|who|tell)\b/i.test(x)
    && !/^\d+\s+(?:more\s+)?(?:places?|sights?|spots?|stops?|things|attractions?|temples?|forts?|beaches|museums?|days?|nights?)\b/i.test(x));

function parsePlaces(text) {
  const groups = [], found = [];
  const chunks = text.split(/(?=\bday\s*\d+\s*[:\-–—])/i);
  let pre = text;
  if (chunks.length > 1 || /^day\s*\d+\s*[:\-–—]/i.test(text.trim())) {
    pre = '';
    for (const c of chunks) {
      const m = c.match(/^\s*day\s*(\d+)\s*[:\-–—]\s*([\s\S]*)$/i);
      if (m) { const names = splitList(m[2].split(/[.!?]\s+(?=[A-Z])/)[0]); if (names.length) groups.push({ day: +m[1], places: names }); }
      else pre += c + ' ';
    }
  }
  const verbs = /(?:\bvisit(?:ing)?|\bsee(?:ing)?|\bcover|\binclude|\bexplore|\bstops?(?: at| in)?|\bplaces?(?: like| such as| to see)?|\bmust[- ]see|\bsightseeing(?: at| in| of)?|\bcheck(?:ing)? out)\s*:?\s+([^.!?\n]+)/gi;
  let m;
  while ((m = verbs.exec(pre))) found.push(...splitList(m[1]));
  if (!found.length && !groups.length) {   // a bulleted or numbered list on its own lines
    const lines = pre.split('\n').map(l => l.trim()).filter(l => /^([-*•]|\d+[.)])\s+/.test(l));
    if (lines.length >= 2) lines.forEach(l => found.push(...splitList(l.replace(/^([-*•]|\d+[.)])\s+/, ''))));
  }
  return { groups, found: [...new Set(found)] };
}

const CHEAP_RE = /\b(cheap|cheapest|backpack\w*|economy|low[- ]cost|shoestring|frugal|sasta)\b/i;
const LUX_RE = /\b(luxury|luxurious|premium|5[- ]?star|five[- ]star|splurge|lavish|high[- ]end)\b/i;
const COMFORT_RE = /\b(comfort\w*|mid[- ]?range|standard)\b/i;
// "budget 2 lakh", "budget is 50k", "budget: ₹40,000" is an amount, not a travel style
const BUDGET_AMOUNT_RE = /\bbudget\s*(?:is|of|:|=|around|about|approx\w*|under|below|upto|up to|max(?:imum)?)?\s*(?:rs\.?|inr|₹)?\s*\d|\bbudget\s+is\b/i;
const tierOf = text => {
  if (CHEAP_RE.test(text)) return 0.6;
  if (/\bbudget\b/i.test(text) && !BUDGET_AMOUNT_RE.test(text)) return 0.6;
  if (LUX_RE.test(text)) return 2;
  if (COMFORT_RE.test(text)) return 1;
  return null;
};

function parseNumbers(raw) {
  const out = {}, text = numWords(raw);
  let m;
  if ((m = text.match(/(\d+)\s*[- ]?\s*(?:nights?|raat|raatein|raaten)\b/i))) out.nights = +m[1];
  else if ((m = text.match(/(\d+)\s*[- ]?\s*(?:days?|din)\b/i))) out.nights = Math.max(1, +m[1] - 1);
  else if (/\bweekend\b/i.test(text)) out.nights = 1;
  else if ((m = text.match(/\b(\d+|a|an)\s*weeks?\b/i))) out.nights = ((/^\d/.test(m[1]) ? +m[1] : 1) * 7) - 1;
  if (out.nights != null) out.nights = Math.max(1, Math.min(30, out.nights));
  const KID = /\b(\d+)\s*(?:adults?|kids?|children|child|infants?|babies|teens?|teenagers?|seniors?|elders?)\b/gi;
  const party = [...text.matchAll(KID)];
  const partner = /\bwith\s+(?:my\s+)?(?:wife|husband|spouse|partner|girlfriend|boyfriend|fianc[eé]e?|better half)\b/i.test(text);
  if ((m = text.match(/\b(?:me|myself|i)\s+(?:and|with|\+|&)\s+(?:my\s+)?(\d+)\s+(?:friends?|kids?|children|others|people|colleagues|buddies|mates|cousins)\b/i))) out.travelers = 1 + +m[1];
  else if (party.length) out.travelers = party.reduce((s, x) => s + +x[1], 0) + (partner && !/adult/i.test(text) ? 2 : 0);
  else if ((m = text.match(/\bwith\s+(?:my\s+)?(\d+)\s+(?:friends?|colleagues|buddies|mates|others|cousins)\b/i))) out.travelers = 1 + +m[1];
  else if ((m = text.match(/\b(\d+)\s*(?:people|persons?|pax|travell?ers?|guests|friends|members|of us|log)\b/i)) || (m = text.match(/\b(?:family|group) of (\d+)/i))) out.travelers = +m[1];
  else if ((m = text.match(/\bfor\s+(\d{1,2})\b(?!\s*[- ]?\s*(?:days?|nights?|weeks?|din|raat|hrs?|hours?|km|k\b|rs|inr|₹|lakh|lac|thousand|st|nd|rd|th|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\/|-))/i))) out.travelers = +m[1];
  else if (/\bsolo\b|\bby myself\b|\balone\b|\bakela\b/i.test(text)) out.travelers = 1;
  else if (partner || /\b(couple|honeymoon)\b/i.test(text)) out.travelers = 2;
  if (out.travelers != null) out.travelers = Math.max(1, Math.min(20, out.travelers));
  const tier = tierOf(text);
  if (tier != null) out.tier = tier;
  return out;
}

/** Pace and interests typed in words, applied like the Overview chips. */
function parseVibe(text) {
  const t = text.toLowerCase(), out = { pace: null, interests: [] };
  if (/\b(relaxed|relaxing|slow|slower|leisurely|laid[- ]back|easy[- ]going|easy pace|unhurried|chilled)\b/.test(t)) out.pace = 'relaxed';
  else if (/\b(packed|hectic|action[- ]packed|lots to see|lot to see|see everything|as much as possible|fast[- ]paced|cover maximum)\b/.test(t)) out.pace = 'packed';
  else if (/\b(balanced|moderate pace)\b/.test(t)) out.pace = 'balanced';
  [['heritage', /\b(forts|heritage|history|historic|historical|palaces|monuments|architecture)\b/],
    ['spiritual', /\b(temples|spiritual|pilgrimage|religious|mandirs|darshan)\b/],
    ['nature', /\b(nature|wildlife|safari|hills|waterfalls|trekking|outdoors|greenery)\b/],
    ['beaches', /\b(beaches|beach holiday|beach trip|seaside)\b/],
    ['museums', /\b(museums|art galleries|galleries)\b/]].forEach(([k, re]) => { if (re.test(t)) out.interests.push(k); });
  return out;
}

/** Everything the rules can read from one message. `today` only matters to tests. */
function parse(text, today = new Date()) {
  const route = parseRoute(text), { groups, found } = parsePlaces(text), nums = parseNumbers(text), dates = parseDateRange(text, today);
  const inRoute = n => n && [route.from, route.to, ...route.via].some(x => x && (x.toLowerCase() === n.toLowerCase()));
  let places = found.filter(n => !inRoute(n));
  const groupsClean = groups.map(g => ({ day: g.day, places: g.places.filter(n => !inRoute(n)) })).filter(g => g.places.length);
  let to = route.to;
  if (!to && !route.from && places.length === 1 && !groupsClean.length && text.trim().split(/\s+/).length <= 8) { to = places[0]; places = []; }
  if (!to && route.from && places.length && !groupsClean.length) to = places.shift();   // "I'd like to visit Udaipur ... starting from Pune"
  if (nums.nights == null && dates.end) nums.nights = Math.max(1, Math.min(30, Math.round((new Date(dates.end) - new Date(dates.start)) / 864e5)));
  return { ...route, to, ...nums, start: dates.start, places, groups: groupsClean, ...parseVibe(text) };
}

/** A bare search topic ("petrol pumps", "atm", "hospital near the hotel", "dhaba"), or null. */
function bareTopic(text) {
  if (typeof SEARCH_TOPICS === 'undefined') return null;
  let t = ' ' + String(text).toLowerCase().replace(/[?.!,]/g, ' ') + ' ';
  t = t.replace(/\b(?:near|close to|around|next to|by)\s+(?:the\s+|my\s+|our\s+)?(?:hotel|stay|base|room|place)\b/g, ' ');
  t = t.replace(/\b(?:near(?:est|by)?|closest|around|find|any|a|an|the|some|show|me|is|are|there|where|can|i|we|need|want|get|looking for|look for|please|here|us|good|open|now|to|for|in)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 3) return null;
  const sing = s => s.split(' ').map(w => (/ies$/.test(w) ? w.slice(0, -3) + 'y' : /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
  return SEARCH_TOPICS.find(x => x.label.toLowerCase() === t || x.terms.includes(t) || x.terms.includes(sing(t)) || x.label.toLowerCase() === sing(t)) || null;
}

/** The place a travel question is about ("how do I get around Ooty?" -> "Ooty"), or null. */
const QGENERIC = /^(town|city|the city|india|night|nights|day|days|winter|summer|monsoon|time|budget|cost|money|food|weather|season|evening|morning|afternoon|kids|family|friends|cash|car|bus|train|flight|metro|auto|taxi|cab|road|airport|station|hotel|hotels|stay|safety|women|solo|local|locals|town centre|centre|downtown)$/i;
function questionPlace(text) {
  let last = null;
  for (const m of String(text).matchAll(/\b(?:around|in|to|at|of|for|visit(?:ing)?|reach(?:ing)?|near|about)\s+/gi)) {
    const rest = text.slice(m.index + m[0].length);
    const c = rest.match(/^((?:the\s+)?[A-Za-z][\w.'-]*(?:\s+[A-Za-z][\w.'-]*){0,2}?)\s*(?=[?.!,]|$|\s+(?:in|during|from|for|with|by|on|and|at|this|next|to|is|are|if)\b)/i);
    if (c && routeLike(c[1]) && !QGENERIC.test(tidyCity(c[1])) && !bareTopic(c[1])) last = tidyCity(c[1]);
  }
  return last;
}

/** A style the AI returned is kept only if the text has a word for it. */
const groundTier = (tier, text) => (tier === 0.6 ? (CHEAP_RE.test(text) || /\bbudget\b/i.test(text)) : tier === 2 ? LUX_RE.test(text) : tier === 1 ? COMFORT_RE.test(text) : false);

/** What is left of an interest or pace phrase once its vibe words are gone: "Goa beaches" -> "Goa", "more temples" -> "". */
const VIBE_WORDS = /\b(?:forts?|heritage|history|historic|historical|palaces?|monuments?|architecture|temples?|spiritual|pilgrimage|religious|mandirs?|darshan|nature|wildlife|safari|hills|waterfalls?|trekking|outdoors|greenery|beach(?:es)?|beach holiday|beach trip|seaside|museums?|art galleries|galleries|relaxed|relaxing|slow|slower|leisurely|laid[- ]back|easy[- ]going|easy pace|unhurried|chilled|packed|hectic|action[- ]packed|fast[- ]paced|balanced|moderate pace|lots to see|lot to see|see everything|as much as possible|cover maximum)\b/gi;
const VIBE_FILLER = /\b(?:more|less|fewer|add|some|a|an|the|few|i|we|like|love|prefer|want|wanna|enjoy|into|with|and|or|for|of|in|at|around|near|please|make|it|this|trip|holiday|vacation|tour|plan|show|me|us|see|visit|focus|on|lots|lot|also|too|instead|only|mostly|kind|pace|style|bit|little|very|really|good|best|nice|great|places?|spots?|sights?|things?|to|do|suggest|recommend|find|include|skip|avoid|no|not|without|remove|drop|swap|replace|change|switch|days?|day trips?|go|going|get|can|you|my|our|time|lets|let's|let|just|than|then|now)\b/gi;
const vibeRest = text => clean(String(text).replace(/[?!.,;:]/g, ' ').replace(VIBE_WORDS, ' ').replace(VIBE_FILLER, ' '));
/** Is this the trip's own destination ("Jaipur forts" during a Jaipur trip)? */
const isTripDest = name => !!S.trip?.to && [S.trip.to.name, S.trip.to.city, typedDest].some(x => x && normName(x) === normName(name));

/** What kind of message is this? */
function classify(text, p) {
  const t = text.toLowerCase().trim();
  const hasTrip = !!S.trip;
  if (/^(hi|hello|hey|namaste|namaskar|help|what can you do|who are you)\b/.test(t)) return 'help';
  if (/\b(reset|start over|new trip|clear (?:the |my )?(?:plan|itinerary|stops))\b/.test(t)) return 'reset';
  // an interest phrase that names a place ("Goa beaches", "forts in Rajasthan") is a trip there, unless it is this trip's town
  const asks = /\?\s*$/.test(t) || /^(what|when|where|how|which|is|are|can|should|any|do|does|best|why|who|will|would|could)\b/.test(t);
  if (!asks && !p.from && !p.to && !p.groups.length && (p.pace || p.interests?.length)) {
    const rest = vibeRest(text);
    if (rest && cityLike(rest) && rest.split(' ').length <= 3 && !bareTopic(rest) && !QGENERIC.test(rest) && !NOT_PLACES.has(rest.toLowerCase())) {
      if (!(hasTrip && isTripDest(tidyCity(rest)))) { p.to = tidyCity(rest); p.places = p.places.filter(n => normName(n) !== normName(p.to)); return 'plan'; }
    }
  }
  // with a trip open, a bare topic ("petrol pumps", "pharmacy", "dhaba") is a search, never a new destination
  if (hasTrip && !p.from && !p.groups.length) { const bt = bareTopic(t); if (bt) { p.topic = bt.id; p.to = null; return 'nearby'; } }
  if (hasTrip && !p.from && !p.to && !p.groups.length && !p.places.length && (p.pace || p.interests?.length) && !/\b(cost|price|how much)\b/.test(t)) return 'retune';   // "make it relaxed", "more temples"
  const costAsk = /(cost|price|how much|total|spend)/.test(t);
  if (hasTrip && !p.from && !p.to && !p.groups.length && !costAsk && (p.tier != null || p.travelers != null || p.start != null || p.nights != null || /(add|one more|another|extra|remove|drop|one less)s? (a )?(day|night)/.test(t)) &&
      /(same trip|make it|make this|switch|change|move|add|remove|drop|premium|luxury|budget|comfort|cheaper|for [0-9]|travell?ers|people|start)/.test(t) && !/(visit|see|stop|place)/.test(t)) return 'retune';
  const isQ = /^(what|when|where|how|which|is|are|can|should|any|do|does|best)\b/.test(t) || t.endsWith('?');
  const followUp = hasTrip && /\b(cost|price|budget|how much|on the way|along|near|nearby|around|optimi[sz]e)\b/.test(t);
  if (isQ && !p.from && !p.groups.length && !/\b(plan|itinerary)\b/.test(t) && !followUp) return 'question';
  const planLike = p.from || p.groups.length || p.places.length > 1 || p.to;
  if (hasTrip && !p.from && !planLike) {
    if (/\b(on the way|along the (?:route|way|road|journey)|en ?route|on route|on my way)\b/.test(t) || (/\b(along|on the)\b/.test(t) && topicOf(t))) return 'along';
    if (/\b(cost|price|budget|expens|how much|total|spend)\b/.test(t)) return 'cost';
    if (/\b(optimi[sz]e|re-?order|best order|shortest)\b/.test(t)) return 'optimise';
    if (/^\s*add\s+/.test(t)) return 'add';
    if (/\b(suggest|recommend|fill|what else)\b/.test(t) && /\b(sights?|places|days?|more)\b/.test(t)) return 'suggest';
    if (/\b(near|nearby|around|close to|closest|find)\b/.test(t) && topicOf(t)) return 'nearby';
    if (/\b(copy|share|export)\b/.test(t)) return 'copy';
  }
  if (planLike) return 'plan';
  if (/\b(what|when|where|how|which|is|are|can|should|best|safe|tips?|worth|recommend)\b/.test(t) || t.endsWith('?')) return 'question';
  if (t.split(/\s+/).length <= 4 && /^[a-z .'-]+$/i.test(t) && cityLike(t) && !bareTopic(t)) { p.to = tidyCity(text); return 'plan'; }
  return 'other';
}

const topicOf = t => T.topicFor(t.replace(/\b(on the way|along the (?:route|way|road|journey)|en ?route|near(?:by)?|around|find|any|a|the|show|me|is there|are there|where|can i|for)\b/g, ' ').replace(/\s+/g, ' ').trim()) || T.topicFor(t);

/* ============================== chat UI ============================== */
const ui = {};
const blurbs = new Map();   // place key -> one-line description from the travel guide
const GENERIC_SIGHT = /^(Heritage Houses?|Old City|Walled City|Attracted|Other|Museums?|Temples?|Markets?)$|^[A-Za-z]+(ed|ing|ly)$/i;
let started = false, pending = null, lastPlan = null, busy = false, typedDest = '';   // typedDest: the destination as the user wrote it ("Ooty")
// pendingPick: { it, field, place } waiting for "Did you mean Pahari, Rajasthan?"; altDest: { it, place } the other town of
// the same name, offered after a plan ("Meant Manali, Tamil Nadu?")
let pendingPick = null, altDest = null;

function buildUI() {
  const dock = $('#dock');
  dock.innerHTML = `
    <section class="sheet" id="sheet" hidden aria-label="TPVM assistant">
      <header class="sheet-h">
        <div class="sheet-t"><span class="chat-logo">${ico('wand')}</span><div><b>Assistant</b><small id="chatMode">Instant mode</small></div></div>
        <div class="chat-hb"><button type="button" id="chatCfg" title="On-device AI settings" aria-label="AI settings">${ico('info')}</button><button type="button" id="chatClose" title="Hide" aria-label="Hide the assistant">${ico('down')}</button></div>
      </header>
      <div class="chat-cfg" id="chatCfgBox" hidden>
        <b>On-device AI (optional)</b>
        <p>Instant mode already understands most trip requests. Turn this on for messier wording and for answers summarised from the travel guide. A small open model (Qwen2.5, Apache-2.0) downloads once and runs <b>in your browser</b>: nothing you type is sent to a server. Needs WebGPU (recent Chrome or Edge).</p>
        <div class="row"><select id="aiSize"><option value="light">Light · Qwen2.5 0.5B (about 400 MB)</option><option value="better">Better · Qwen2.5 1.5B (about 1 GB)</option></select>
        <button type="button" class="btn sm solid" id="aiLoad">Download &amp; enable</button></div>
        <div class="aibar" id="aiBarWrap" hidden><i id="aiBar"></i></div><small id="aiMsg"></small>
      </div>
      <div class="chat-log" id="chatLog" aria-live="polite"></div>
    </section>
    <div class="chat-chips" id="chatChips"></div>
    <form class="composer" id="chatForm"><textarea id="chatText" rows="1" placeholder="Ask or change anything: add Jantar Mantar to day 2, petrol pumps on the way\u2026" aria-label="Ask the assistant"></textarea><button class="send" type="submit" aria-label="Send">${ico('send')}</button></form>`;
  Object.assign(ui, { sheet: $('#sheet'), log: $('#chatLog'), text: $('#chatText'), mode: $('#chatMode'), cfg: $('#chatCfgBox') });

  $('#chatClose').addEventListener('click', closeChat);
  $('#chatCfg').addEventListener('click', () => { ui.cfg.hidden = !ui.cfg.hidden; });
  $('#aiLoad').addEventListener('click', () => (AI.state === 'ready' ? aiDisable() : aiEnable($('#aiSize').value)));
  $('#chatForm').addEventListener('submit', e => { e.preventDefault(); send(ui.text.value); });
  ui.text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(ui.text.value); } });
  ui.text.addEventListener('input', () => { ui.text.style.height = 'auto'; ui.text.style.height = Math.min(120, ui.text.scrollHeight) + 'px'; });
  $('#chatChips').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) send(b.dataset.q); });
  document.addEventListener('click', onCbClick);   // buttons in the Trip Book and the home screen
  document.addEventListener('submit', e => { const f = e.target.closest('form[data-ask]'); if (f) { e.preventDefault(); const q = new FormData(f).get('q'); if (String(q).trim()) send(q); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ui.sheet.hidden) closeChat(); });
}

/** The assistant sheet slides up over the panel while it is working or answering, and goes away when the Trip Book is ready. */
function openChat() {
  ui.sheet.hidden = false;
  // the start page hides the dock on wide screens (its form is the assistant); data-open shows it (CSS) for a reply or a question
  const dock = $('#dock');
  if (dock) dock.dataset.open = '1';
  try { if (localStorage.getItem('tpvm.ai') && AI.state === 'off') aiEnable(localStorage.getItem('tpvm.ai')); } catch { /* ignore */ }
}
function closeChat() {
  ui.sheet.hidden = true;
  const dock = $('#dock');
  if (dock) delete dock.dataset.open;
}
/** Another trip was opened, or a new one started: the conversation and its open questions belong to the old trip. */
function onTripChanged() {
  pending = null; pendingRegion = null; pendingPick = null; altDest = null; lastPlan = null; typedDest = '';
  if (!ui.sheet) return;
  closeChat();
  ui.log.innerHTML = '';
  setChips([]);
}
const isMobile = () => matchMedia('(max-width: 900px)').matches;

const EXAMPLES = [
  'Same trip, premium style',
  'Petrol pumps on the way',
  'Add a day',
  'Suggest more sights',
];
function setChips(list) { $('#chatChips').innerHTML = list.map(q => `<button type="button" data-q="${esc(q)}">${esc(q.length > 52 ? q.slice(0, 50) + '\u2026' : q).replace(/\n/g, ' ')}</button>`).join(''); }

function say(html, cls = 'bot') {
  const el = document.createElement('div');
  el.className = 'msg ' + cls;
  el.innerHTML = `<div class="bubble">${html}</div>`;
  ui.log.appendChild(el);
  const api = {
    el,
    set(h) { el.firstChild.innerHTML = h; scroll(); return api; },
    append(h) { el.firstChild.insertAdjacentHTML('beforeend', h); scroll(); return api; },
  };
  scroll();
  return api;
}
const scroll = () => { ui.log.scrollTop = ui.log.scrollHeight; };
const working = (b, m) => b.set(`<span class="spinner"></span>${m}`);

function onCbClick(e) {
  const b = e.target.closest('[data-cb]'); if (!b) return;
  const link = e.target.closest('a');
  if (link && link !== b && b.contains(link)) return;   // "Check fares" inside a mode card opens its link without picking the mode
  const a = b.dataset.cb;
  if (a === 'plan') { T.setTab('plan'); fitPlan(); }
  else if (a === 'mode') Brief.pickMode(b);
  else if (a === 'stay') Brief.pickStay(b);
  else if (a === 'goto') Brief.goto(b.dataset.t);
  else if (a === 'story') { T.storyGo('all'); T.storyPlay(); }
  else if (a === 'journey') T.setTab('plan');
  else if (a === 'along') T.setTab('along');
  else if (a === 'search') T.setTab('search');
  else if (a === 'copy') copyPlan();
  else if (a === 'cost') send('How much will it cost?');
  else if (a === 'edit') T.openTripPop();
  else if (a === 'ask' || a === 'q') send(b.dataset.q);
  else if (a === 'vibe') retuneVibe(b.dataset.k, b.dataset.v);
}

const copyPlan = () => navigator.clipboard?.writeText(T.planText()).then(() => T.toast('Itinerary copied'), () => T.toast('Copy blocked by the browser'));

const fitPlan = (step = 'all') => T.storyGo(step);

/* ============================== understanding ============================== */
const normName = n => (ALIAS[String(n).toLowerCase().trim()] || String(n)).toLowerCase().trim();
/** A real calendar date "YYYY-MM-DD", today or later, within two years. */
function validFutureDate(s, today = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]), t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] && d >= t0 && d - t0 < 730 * 864e5;
}

/** True if `name` (or an everyday alias of it, like Bangalore for Bengaluru) really appears in what the user typed. */
function appearsIn(text, name) {
  const lower = text.toLowerCase(), n = String(name).toLowerCase();
  if (lower.includes(n)) return true;
  if (Object.entries(ALIAS).some(([k, v]) => v.toLowerCase() === n && lower.includes(k))) return true;
  return n.split(/\s+/).some(w => w.length >= 5 && lower.includes(w));
}

async function understand(text, bot) {
  const rules = parse(text);
  rules.type = classify(text, rules);
  // The rules decide whenever they recognise the message. The AI only helps with messages they cannot read,
  // and nothing it returns is used unless it really appears in what the user typed (small models invent things).
  const needsAI = rules.type === 'other' || (rules.type === 'plan' && !rules.to);
  if (AI.state !== 'ready' || !needsAI) return rules;
  working(bot, 'Reading your message with the on-device AI…');
  try {
    const ai = await aiParse(text);
    if (!ai) return rules;
    const grounded = n => n && appearsIn(text, n);
    const inText = n => n != null && new RegExp('\\b(' + n + '|' + (n + 1) + ')\\b').test(text);
    const merged = { ...rules };
    if (rules.type === 'other' && ['plan', 'cost', 'along', 'nearby', 'add', 'question'].includes(ai.intent)) merged.type = ai.intent;
    if (merged.from == null && grounded(ai.from)) merged.from = ai.from;
    if (merged.to == null && grounded(ai.to)) merged.to = ai.to;
    if (merged.nights == null && inText(ai.nights)) merged.nights = ai.nights;
    if (merged.travelers == null && ai.travelers != null && new RegExp('\\b' + ai.travelers + '\\b').test(text)) merged.travelers = ai.travelers;
    if (merged.tier == null && ai.tier != null && groundTier(ai.tier, text)) merged.tier = ai.tier;   // grounded like every other field
    if (merged.start == null && validFutureDate(ai.start)) merged.start = ai.start;
    if (!merged.places.length) merged.places = ai.places.filter(grounded);
    if (!merged.groups.length) merged.groups = ai.groups.map(g => ({ day: g.day, places: g.places.filter(grounded) })).filter(g => g.places.length);
    merged.topic = rules.topic || (SEARCH_TOPICS.some(t => t.id === ai.topic) ? ai.topic : null);
    return merged;
  } catch (e) { console.warn('AI parse failed, using rules:', e.message); return rules; }
}

/* ============================== doing things ============================== */
async function send(raw) {
  const text = String(raw || '').trim();
  if (!text || busy) return;
  ui.text.value = ''; ui.text.style.height = 'auto'; setChips([]);
  say(esc(text).replace(/\n/g, '<br>'), 'user');
  openChat();
  busy = true;
  const bot = say('<span class="spinner"></span>Thinking…');
  try { await handle(text, bot); }
  catch (e) { console.error(e); bot.set(`<p>Sorry, something went wrong: ${esc(e.message || e)}.</p><p class="cb-hint">Check your connection and try again.</p>`); }
  finally { busy = false; scroll(); }
}

async function handle(text, bot) {
  const resetting = /\b(reset|start over)\b/i.test(text);
  // answering "Did you mean Pahari, Rajasthan?": nothing is planned until the traveller says yes
  if (pendingPick && !resetting) {
    const pp = pendingPick;
    pendingPick = null;
    if (/^\s*(?:yes|yeah|yep|yup|y|ok|okay|sure|correct|right|haan|ha)\b/i.test(text)) return executePlan({ ...pp.it, [pp.field + 'Obj']: pp.place, regionChecked: pp.field === 'to' || pp.it.regionChecked }, bot);
    if (/^\s*(?:no|nope|nah|n|wrong|neither)\b[.!]?\s*$/i.test(text)) return bot.set(`<p>Which place did you mean? Adding the state or country helps, like “${esc(pp.typed)}, France” or “${esc(pp.typed)}, Kerala”.</p>`);
  }
  // "Switch to Manali, Tamil Nadu": the same trip to the other town of that name
  const sw = /^\s*(?:switch to|i meant|meant|no,? i meant)\s+(.+?)[.!?]*\s*$/i.exec(text);
  if (altDest && sw && !resetting) {
    const a = altDest, want = normName(sw[1].split(',')[0]);
    if (want === normName(a.place.name) || want === normName(a.place.city || '')) { altDest = null; return executePlan({ ...a.it, toObj: a.place, regionChecked: true }, bot); }
  }
  // answering "where would you like to base yourself?" (a state or region): the original request carries over
  if (pendingRegion && !/\b(reset|start over)\b/i.test(text)) {
    const ans = regionAnswer(text);
    pendingRegion = null;
    if (ans) {
      const { pr } = ans;
      return executePlan({ ...pr.it, to: ans.place ? ans.place.n : ans.name, toObj: ans.place ? placeFromRegion(ans.place) : null, regionChecked: true }, bot);
    }
  }
  // answering "where are you starting from?"
  if (pending && !/\b(reset|start over)\b/i.test(text)) {
    const cand = tidyCity(text.replace(/^(?:from|starting from|i(?:'m| am) (?:in|from))\s+/i, '').replace(/[.!?]+$/, ''));
    if (cityLike(cand) && text.trim().split(/\s+/).length <= 6) {
      const it = { ...pending, [pending.need === 'to' ? 'to' : 'from']: cand }; pending = null;
      return executePlan(it, bot);
    }
    pending = null;
  }
  const it = await understand(text, bot);
  switch (it.type) {
    case 'retune': return retune(it, text, bot);
    case 'help': return bot.set(helpHtml());
    case 'reset': return doReset(bot);
    case 'plan': return executePlan(it, bot);
    case 'cost': return doCost(bot);
    case 'along': return doAlong(it, text, bot);
    case 'nearby': return doNearby(it, text, bot);
    case 'add': return doAdd(text, bot);
    case 'optimise': return doOptimise(bot);
    case 'suggest': return doSuggest(bot);
    case 'copy': copyPlan(); return bot.set('<p>Itinerary copied to your clipboard.</p>');
    case 'question': return doQuestion(text, bot);
    default: return bot.set(helpHtml(true));
  }
}

const helpHtml = unsure => `<p>${unsure ? "I'm not sure what you'd like to do. " : ''}I can:</p>
  <ul class="cb-list"><li><b>Plan a trip:</b> “3 days in Jaipur from Delhi for 2 people, visit Amber Fort and Hawa Mahal”</li>
  <li><b>Use your itinerary:</b> paste it, e.g. “Day 1: Charminar, Golconda Fort / Day 2: …”</li>
  <li><b>Find things:</b> “petrol pumps on the way”, “pharmacy near the hotel”</li>
  <li><b>Estimate cost:</b> “how much will it cost?”</li><li><b>Answer travel questions:</b> “best time to visit Jaipur?”</li></ul>`;

/** The place a typed name means: { place, alt, fuzzy } or null.
    - An exact name anywhere beats a sound-alike in India ("Paris" is Paris, France, never Pahari).
    - Indian rows are preferred only while the trip starts in India (or nowhere yet): `origin` is the resolved start.
    - Several towns of that exact name: the geocoder's order decides (travel guide, then page views, then size) and the
      next one of the same name in another state comes back as `alt`, to offer as a switch.
    - Only a sound-alike guess: `fuzzy` is set; the caller asks before using it. */
async function resolvePlace(name, { origin = null } = {}) {
  const key = ALIAS[name.toLowerCase()] || name;
  const kq = key.split(',')[0].trim().toLowerCase();
  let rows = [];
  try { rows = await API.geocode(key, { settlement: true }); } catch { /* fall back to the plain search */ }
  const india = !origin || !origin.cc || origin.cc === 'IN';
  const exactName = x => String(x.name).toLowerCase() === kq || (x.local && x.exact);
  const isExact = x => !x.fuzzy && exactName(x) && (!india || x.cc === 'IN');
  if (!rows.some(isExact)) {   // no town with exactly that name ("Goa" is a state, not a town): ask the plain search too
    let plain = [];
    try { plain = await API.geocode(key); } catch { /* keep what we have */ }
    const better = list => list.some(x => !x.fuzzy && exactName(x)) || (india && list.some(x => !x.fuzzy && x.cc === 'IN'));
    if (plain.length && (better(plain) || !better(rows))) rows = plain;
  }
  const sure = rows.filter(x => !x.fuzzy);
  // abroad, the best-known place of that name wins: the map service's importance, with a small lift for the exact name
  // ("Greater London" 0.89 beats "London", Ontario 0.61 + 0.2; Paris, France beats Paris, Texas)
  const named = x => exactName(x) || String(x.name).toLowerCase().includes(kq) || String(x.city || '').toLowerCase() === kq;
  const score = x => (x.importance ?? 0) + (exactName(x) ? 0.2 : 0);
  const known = sure.filter(named).map((x, i) => [x, i]).sort((a, b) => (score(b[0]) - score(a[0])) || a[1] - b[1]).map(x => x[0]);
  const r = sure.find(isExact) || known[0] || (india && sure.find(x => x.cc === 'IN')) || sure[0];
  if (!r) {
    const guess = rows.find(x => x.fuzzy);
    return guess ? { place: null, fuzzy: guess } : null;
  }
  const out = await tidyPlace(r, name);
  // "Greater London" is the London the traveller typed: show the city's own name
  if (String(out.name).toLowerCase() !== kq && String(out.city || '').toLowerCase() === kq) { out.label = String(out.label).replace(out.name, out.city); out.name = out.city; }
  const altRow = [...sure.filter(isExact), ...known].find(x => x !== r && exactName(x) && hav(x, r) > 50 && placeLabel(x) !== placeLabel(r) && (!india || r.cc !== 'IN' || x.cc === 'IN'));
  return { place: out, alt: altRow ? { ...altRow } : null };
}
const geocodeIndia = async (name, opts) => (await resolvePlace(name, opts))?.place || null;
/** "Manali, Himachal Pradesh" */
const placeLabel = p => [p.name, p.state || p.country].filter(Boolean).join(', ');
async function tidyPlace(r, name) {
  const out = { ...r };
  // "Kalyan" should read "Kalyan", not the municipal corporation it sits in ("Kalyan-Dombivli")
  if (out.name && out.city && out.city !== out.name && out.city.toLowerCase().includes(out.name.toLowerCase())) out.city = out.name;
  // the user typed "Kalyan": show that, not the municipal corporation's name ("Kalyan-Dombivli")
  const typed = name.trim();
  if (typed.length > 2 && out.name && out.name.toLowerCase().startsWith(typed.toLowerCase()) && out.name.length > typed.length && /[-\/]/.test(out.name[typed.length])) {
    const nice = typed.toLowerCase().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    out.label = out.label.replace(out.name, nice); out.name = out.city = nice;
  }
  // use the town's own centre (from Wikipedia) when the map service returned the middle of a wider area
  if (!out.local) { try { const c = await API.townCentre(out); if (c) Object.assign(out, c); } catch { /* keep the original point */ } }
  return out;
};

/* ---------- states and regions ("Goa", "Kerala", "Coorg"): ask where to stay instead of planning to the middle ---------- */
/** The region the typed destination means, or null. A real city or town of exactly that name wins ("Mysore",
    "Thrissur", "Pondicherry"), except over a state: "Goa" is always the state. */
async function regionFor(name) {
  if (typeof PACK === 'undefined' || typeof PACK.region !== 'function') return null;
  const typed = tidyCity(String(name || ''));
  if (!typed) return null;
  let r = null;
  try { r = await PACK.region(typed); } catch { return null; }
  if (!r || !Array.isArray(r.places) || !r.places.length) return null;
  if (r.kind !== 'state') {
    let rows = [];
    try { rows = await PACK.searchTowns(typed, 4); } catch { /* no gazetteer: treat it as the region */ }
    if (rows.some(x => x.exact && !x.byAlias && /^(city|town)$/.test(x.kind || ''))) return null;
  }
  return r;
}
const oneLine = d => {
  const s = String(d || '').replace(/\s+/g, ' ').trim();
  if (!s || /may refer to/i.test(s)) return '';
  const first = s.split(/(?<=[.!?])\s+/)[0].replace(/…$/, '');
  return first.length > 96 ? first.slice(0, 93).replace(/\s\S*$/, '') + '…' : first;
};
/** The region's places for "where would you like to base yourself?": the pack's order blended with how much travellers
    read the place's English Wikivoyage guide (Wikipedia views favour big towns, not where tourists stay):
    rank = 0.6 x normalised Wikivoyage views + 0.4 x pack position. The pack's top five always stay among the first `keep`.
    Views wait at most `ms`; without them the pack's order stands. `views` (keyed by the place name) is for tests. */
async function rankRegionPlaces(reg, ms = 4000, views = null, keep = 8) {
  const places = reg.places.slice(0, 16).map((p, i) => ({ ...p, i }));
  // only places the pack has an Indian guide for: "Long Island" on Wikivoyage is New York's
  const hasGuides = typeof PACK !== 'undefined' && typeof PACK.guideTitle === 'function';
  const titleOf = p => (hasGuides ? PACK.guideTitle(p.n) : p.n);
  if (!views && typeof API !== 'undefined' && typeof API.pageviews === 'function') {
    try {
      const got = await Promise.race([API.pageviews(places.map(titleOf).filter(Boolean), 'en.wikivoyage'), sleep(ms).then(() => null)]);
      if (got) { views = {}; places.forEach(p => { const t = titleOf(p); if (t && got[t] != null) views[p.n] = got[t]; }); }
    } catch { views = null; }
  }
  if (!views || !places.some(p => views[p.n] > 0)) return places;
  const lg = v => Math.log10(1 + Math.max(0, v || 0)), top = Math.max(...places.map(p => lg(views[p.n])));
  const n = places.length;
  places.forEach(p => { p.v = views[p.n] ?? null; p.r = 0.6 * (top > 0 ? lg(p.v) / top : 0) + 0.4 * (n > 1 ? 1 - p.i / (n - 1) : 1); });
  const ranked = places.slice().sort((a, b) => (b.r - a.r) || (a.i - b.i));
  // never drop one of the pack's top five from the places shown
  const shown = ranked.slice(0, keep), rest = ranked.slice(keep);
  for (const p of places.slice(0, 5)) {
    if (shown.includes(p)) continue;
    const out = shown.map((x, k) => [x, k]).filter(([x]) => x.i >= 5).pop();
    if (!out) break;
    shown.splice(out[1], 1); shown.push(p); rest.unshift(out[0]);
  }
  shown.sort((a, b) => (b.r - a.r) || (a.i - b.i));
  return shown.concat(rest);
}
let pendingRegion = null;   // { it, places, name }: waiting for "where would you like to base yourself?"
async function askRegion(reg, it, bot) {
  working(bot, `Looking at ${esc(reg.name)}…`);
  const places = (await rankRegionPlaces(reg)).slice(0, 8);
  const typed = tidyCity(it.to), label = reg.name.toLowerCase().includes(typed.toLowerCase()) ? reg.name : typed.replace(/\b\w/g, c => c.toUpperCase());
  const what = reg.kind === 'state' ? 'state' : reg.kind === 'district' ? 'district' : 'region';
  pending = null;
  pendingRegion = { it, places, name: label };
  bot.set(`<p><b>${esc(label)}</b> is a whole ${what}. Where would you like to base yourself?</p>
    <div class="cb-places">${places.map(p => `<button type="button" class="cb-place" data-cb="ask" data-q="${esc(p.n)}"><b>${esc(p.n)}</b>${oneLine(p.d) ? `<small>${esc(oneLine(p.d))}</small>` : ''}</button>`).join('')}</div>
    <p class="cb-hint">Or type another town in ${esc(label)}.</p>`);
  setChips([]);
}
/** The traveller's answer to the region question: one of the places offered, or another town they typed. */
function regionAnswer(text) {
  const pr = pendingRegion;
  if (!pr) return null;
  const cand = tidyCity(String(text).replace(/^(?:in|at|stay in|stay at|base (?:myself |us )?in|let'?s do|go with|i'?ll take)\s+/i, '').replace(/[.!?]+$/, ''));
  const hit = pr.places.find(p => normName(p.n) === normName(cand)) || pr.places.find(p => similarNames(p.n, cand));
  if (hit) return { pr, place: hit };
  if (cityLike(cand) && text.trim().split(/\s+/).length <= 4 && !bareTopic(cand) && !/\d/.test(text)) return { pr, name: cand };
  return null;
}
const placeFromRegion = p => ({ name: p.n, city: p.n, state: p.st || '', country: 'India', cc: 'IN', lat: p.la, lon: p.lo,
  label: [p.n, p.st, 'India'].filter(Boolean).join(', '), blurb: p.d, local: true });

const GENERIC = new Set(['fort', 'temple', 'museum', 'palace', 'garden', 'gardens', 'beach', 'market', 'church', 'mandir', 'masjid', 'park', 'lake', 'bazaar', 'gate', 'tomb']);
const tokens = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['the', 'and', 'near', 'for'].includes(w));
const close = (a, b) => {   // equal, or one edit apart (for words of 4+ letters)
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};
const spellVariant = n => n.replace(/\bAashram\b/gi, 'Ashram').replace(/\bMasjid\b/gi, 'Mosque').replace(/\bVav\b/gi, 'Stepwell');
/** Find a named place near the destination. */
async function resolveStop(name, near) {
  // the local pack first: instant, and it knows the places by the names people use
  if (typeof PACK !== 'undefined' && await PACK.ready() && PACK.covers(near.lat, near.lon)) {
    try {
      const els = await PACK.places('see', near.lat, near.lon, 60);
      const hits = els.filter(e => similarNames(name, e.tags.name)).sort((a, b) => b.score - a.score);
      if (hits[0]) return T.normalizeSee(hits[0]);
    } catch { /* fall through to the online search */ }
  }
  const { rows } = await API.searchPlaces(name, near.lat, near.lon, 40);
  const want = tokens(name);
  const weight = w => (GENERIC.has(w) ? 0.35 : 1), total = want.reduce((t, w) => t + weight(w), 0) || 1;
  let best = null, bestScore = -1;
  for (const r of rows) {
    const have = tokens((r.name || '') + ' ' + (r.display_name || '').split(',').slice(0, 2).join(' '));
    const sc = want.reduce((t, w) => t + (have.some(h => close(w, h)) ? weight(w) : 0), 0) / total;
    if (sc > bestScore + 1e-9) { best = r; bestScore = sc; }
  }
  if (!best || bestScore < 0.5) return null;
  const p = T.searchRow(best);
  return p && hav(near, p) <= 150 ? p : null;
}

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

/* ---------- the guide's own list of sights ---------- */
const CONNECT = new Set(['of', 'ni', 'ki', 'ka', 'ke', 'de', 'e', 'al', 'ul', 'bin', 'la', 'le', 'du']);
const SKIP_START = /^(Important|There|Modern|Some|This|These|It|Other|Also|Many|Most|Several|See|For|If|In|At|On|You|Visit|Check|Try|Note|Entry|Tickets?|Open|Timings|Opening|Here|Another|One|Two|Three|Few|Not|Do|Be|Make|Take|Best|Good|Great|All|Along|Around|Near|Beyond|Apart|Besides|Located|Built|Famous|Popular|Known|Today|Although|While|When|Whilst|Both|Each|Every|Almost|Just|Only|Unlike|Like|Within|Outside|Inside|Nearby|Adjacent)\b/;
/** The capitalised name phrase at the start of `line`, and how many words it used. */
function capPhrase(line) {
  const toks = line.split(/\s+/), name = [];
  let used = 0;
  for (const t of toks) {
    const bare = t.replace(/[,;:.)]+$/, ''), stop = /[,;:.]$/.test(t);
    if (/^[A-Z][\w'’-]*$/.test(bare) || (CONNECT.has(bare.toLowerCase()) && name.length)) { name.push(bare); used++; if (stop) break; } else break;
  }
  while (name.length && CONNECT.has(name[name.length - 1].toLowerCase())) name.pop();
  return { name: name.join(' '), words: name.length, used, rest: toks.slice(used).join(' ') };
}
const tidyBlurb = t => { t = String(t || '').replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ' ').replace(/[^\u0000-\u024F\u2000-\u206F\u20B9]+/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/\s+/g, ' ').trim(); t = t.length > 190 ? t.slice(0, 187).replace(/\s\S*$/, '') + '…' : t; return t.replace(/^./, c => c.toUpperCase()); };
/** Named sights from a Wikivoyage "See" section: works for numbered lists (Jaipur) and for prose (Ahmedabad). */
function guideSights(g, city) {
  const text = String(g?.sections?.see || '').replace(/^=+.*=+$/gm, '');
  const cityLow = String(city || '').toLowerCase(), out = [], seen = new Set();
  for (const raw of text.split('\n')) {
    const numbered = /^\s*\d{1,2}\s+/.test(raw);
    const line = raw.replace(/^\s*(?:\d{1,2}\s+|[-*•]\s*)/, '').replace(/^(?:The|A|An)\s+/, '').trim();
    if (!/^[A-Z]/.test(line) || SKIP_START.test(line)) continue;
    const { name: nm, words, rest } = capPhrase(line);
    if (words < 1 || words > 6 || nm.length < 5 || /\d/.test(nm) || nm.toLowerCase() === cityLow || seen.has(nm.toLowerCase())) continue;
    if (words === 1 && nm.length < 7) continue;
    seen.add(nm.toLowerCase());
    const alt = (/^(?:or|aka|also known as)\s+(?:the\s+)?(.+)$/i.exec(rest) || [])[1];
    const altName = alt ? capPhrase(alt).name : '';
    const cleaned = line.replace(/\([^)]*\)/g, ' ').replace(/☏[^.]*\./g, ' ').replace(/\S+@\S+/g, ' ').replace(/\s+/g, ' ').trim();
    const afterName = cleaned.slice(cleaned.indexOf(nm) + nm.length).replace(/^[\s,.;:–—-]+/, '');
    // prose lines read well as the whole first sentence; numbered listings keep just the description after the name
    const sentence = numbered
      ? (afterName.split(/(?<=[.!?])\s+/).find(x => x.length > 25) || afterName)
      : (cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned);
    out.push({ name: nm, alts: altName && altName.toLowerCase() !== nm.toLowerCase() ? [altName] : [], blurb: tidyBlurb(sentence.trim()) });
  }
  return out;
}

/* ---------- notable places from Wikipedia (works where the travel guide has no page, like Pandharpur) ---------- */
const SIGHT_DESC = /temple|mandir|shrine|fort|palace|museum|ghat|garden|\bpark\b|monument|tomb|church|cathedral|mosque|dargah|dam\b|lake|waterfall|cave|\bmath\b|ashram|beach|viewpoint|sanctuary|bridge|memorial|samadhi|gurudwara|gurdwara|stepwell|archaeological|heritage|hill\b|pilgrimage|tower|observatory|zoo|monastery|stupa|ruins|temple complex|national park|island|wada|bagh|mahal|gate\b/i;
const NOT_SIGHT_DESC = /village|town in|city in|district|taluka|tehsil|constituency|railway station|station in|school|college|university|hospital|politician|actor|cricketer|company|airport|river in|highway|film|album|people|caste|tribe|municipal|panchayat|census|born|footballer|writer|poet|saint\b|rail/i;
const KIND = [['temple', /temple|mandir|devasthan|shrine|math\b|ashram|samadhi/i], ['fort', /\bfort\b|killa|\bgad\b|palace|wada|mahal/i], ['mosque', /mosque|masjid|dargah/i],
  ['church', /church|cathedral/i], ['museum', /museum/i], ['water', /lake|dam\b|waterfall|ghat|river/i], ['green', /garden|park|bagh|sanctuary/i]];
const kindOf = s => (KIND.find(([, re]) => re.test(s)) || [''])[0];
const NAME_GENERIC = new Set(['fortress', 'fortaleza', 'forte', 'shri', 'shree', 'sri', 'the', 'of', 'and', 'temple', 'mandir', 'mandira', 'fort', 'garh', 'gad', 'killa', 'beach', 'park', 'garden', 'gardens', 'museum', 'palace', 'mahal', 'devi', 'dev', 'ji', 'old', 'new', 'near', 'view', 'point', 'masjid', 'mosque', 'church', 'math', 'ashram', 'lake', 'dam', 'hill', 'mata', 'maharaj', 'complex']);
/** Two names that probably mean one place ("Vitthal Rukmini Temple" and "Shri Vitthal Rukmini Mandir"). */
function similarNames(a, b) {
  const sig = n => { const t = tokens(n); const g = t.filter(w => !NAME_GENERIC.has(w)); return g.length ? g : t; };
  const A = sig(a), B = sig(b);
  if (!A.length || !B.length) return false;
  const exact = A.filter(x => B.includes(x)).length, hit = A.filter(x => B.some(y => close(x, y))).length, small = Math.min(A.length, B.length);
  const big = Math.max(A.length, B.length);
  return (exact >= 1 && exact / big >= 0.6) || (hit >= 1 && hit / big >= 0.6 && A.length === B.length);
}
/** The same place listed twice (a Wikipedia article and a map entry for one temple, say). */
const sameThing = (a, b) => {
  const wa = String(a.key).startsWith('see:wp'), wb = String(b.key).startsWith('see:wp');
  if (wa === wb || hav(a, b) > 1.2) return false;
  // two different articles are two places (the Taj Mahal and the Tomb of Sirhindi Begum, 200 m apart)
  const ta = wikiTitleOf(a) || (wa ? a.name : null), tb = wikiTitleOf(b) || (wb ? b.name : null);
  if (ta && tb && wikiBase(ta) !== wikiBase(tb)) return false;
  const other = wa ? b : a, ka = kindOf(`${a.name} ${a.sub}`);
  return !!ka && ka === kindOf(`${b.name} ${b.sub}`) && !!other.notable;
};
const ringPoints = (c, km = 18) => [c, ...Array.from({ length: 6 }, (_, i) => {
  const a = i * Math.PI / 3, dLat = km * Math.cos(a) / 111, dLon = km * Math.sin(a) / (111 * Math.cos(c.lat * Math.PI / 180));
  return { lat: c.lat + dLat, lon: c.lon + dLon };
})];

/** Notable places from Wikipedia: articles within about 28 km of the town (a centre plus a ring of six searches), plus
    the places the town's own article links to (its tourism section), up to about 45 km out. */
async function wikipediaSights(to) {
  const title = to.wikiTitle || to.name;
  const [lists, linked] = await Promise.all([
    Promise.all(ringPoints(to).map(p => API.wikiNearby(p.lat, p.lon, 10000).catch(() => []))),
    // the town's article and its district's article (the district page lists the area's tourist places)
    Promise.all([API.wikiLinked(title).catch(() => []), API.wikiLinked(`${title} district`).catch(() => [])]).then(x => x.flat()),
  ]);
  const cityLow = String(to.city || to.name).toLowerCase(), seen = new Set(), picks = [], soft = [];
  const major = a => /temple|mandir|fort|palace|museum|church|cathedral|mosque|dargah|ghat|waterfall|cave|samadhi|ashram|math|monastery|stupa|stepwell|tomb|memorial|beach|lighthouse|viewpoint|sanctuary|tourist place/i.test(`${a.title} ${a.desc}`);
  for (const a of [...lists.flat(), ...linked]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const d = hav(to, a);
    if (d > 45 || a.title.toLowerCase() === cityLow || /\b(district|constituency|railway|assembly|lok sabha)\b/i.test(a.title)) continue;
    if (SIGHT_DESC.test(`${a.title} ${a.desc}`) && !NOT_SIGHT_DESC.test(a.desc)) picks.push({ ...a, d });
    else if (/village|town/i.test(a.desc) && !/census|taluka|tehsil|municipal/i.test(a.desc)) soft.push({ ...a, d });   // a village can be the attraction (Ganpatipule)
  }
  // villages and small towns count only when their own article calls them a tourist or pilgrimage place
  const sx = await API.wikiExtracts(soft.sort((x, y) => (/town/i.test(y.desc) - /town/i.test(x.desc)) || x.d - y.d).slice(0, 40).map(x => x.id)).catch(() => ({}));
  soft.forEach(a => { if (/\b(tourist|pilgrim\w*|beach|temple|mandir|fort|waterfall|resort)\b/i.test(sx[a.id] || '')) picks.push({ ...a, desc: `${a.desc}; ${/beach/i.test(sx[a.id]) ? 'beach' : /fort/i.test(sx[a.id]) ? 'fort' : /temple|mandir/i.test(sx[a.id]) ? 'temple' : 'tourist place'}` }); });
  // temples, forts, museums, beaches first; dams, bridges and hills only when close by
  const keep = picks.filter(a => major(a) || a.d <= 15);
  keep.sort((a, b) => (major(b) - major(a)) || a.d - b.d);
  const top = keep.slice(0, 18), ex = await API.wikiExtracts(top.map(x => x.id)).catch(() => ({}));
  const subOf = a => { const t = `${a.title} ${a.desc}`; return /beach/i.test(t) ? 'beach' : kindOf(t) === 'temple' ? 'place_of_worship' : /fort|palace/i.test(t) ? 'fort' : /museum/i.test(t) ? 'museum' : /garden|park/i.test(t) ? 'park' : /lighthouse|viewpoint/i.test(t) ? 'viewpoint' : 'attraction'; };
  return top.map(a => { const b = tidyBlurb(ex[a.id] || sx[a.id] || a.desc); return { wiki: a.title, p: T.makePlace({ key: `see:wp${a.id}`, name: a.title.replace(/,\s*(Maharashtra|Karnataka|Goa|Gujarat|Rajasthan|Kerala|Tamil Nadu|India).*$/i, ''), lat: a.lat, lon: a.lon, sub: subOf(a), notable: true, url: a.url, blurb: b }), blurb: b, src: 'wiki' }; });
}

/** The best-known sights around a town from the local pack (score = how many sources know the place), with a photo and
    a blurb where there is one. Far places must be better known than near ones; plain temples are capped. */
const INTEREST_TEST = {
  heritage: p => /^(fort|castle|palace|monument|memorial|archaeological_site|ruins|tomb)$/.test(p.sub) || !!p.tags.historic,
  spiritual: p => p.sub === 'place_of_worship',
  nature: p => /^(park|garden|nature_reserve|viewpoint|waterfall|peak|cave_entrance|beach|dam|hot_spring)$/.test(p.sub) || !!p.tags.natural,
  beaches: p => p.sub === 'beach' || p.tags.natural === 'beach',
  museums: p => /^(museum|gallery)$/.test(p.sub),
};
const LATIN = /^[\x20-\x7EÀ-ɏ]+$/;
const wikiBase = t => String(t || '').replace(/\s*\([^)]*\)$/, '').replace(/,.*$/, '').trim().toLowerCase();
/** The name people use: when the English label is a translation ("Lake Palace") but the plain name is the one the
    Wikipedia article carries ("Jal Mahal"), show the plain name. */
function displayName(e) {
  const t = e.tags || {}, shown = t['name:en'] || t.name, plain = e.name0 || (t['name:en'] ? t.name : null);
  if (shown && plain && shown !== plain && LATIN.test(plain) && e.wiki && wikiBase(e.wiki) === plain.toLowerCase() && wikiBase(e.wiki) !== shown.toLowerCase()) return plain;
  return null;
}
/* Not sights, however many people read about them: malls, cinemas, hotels in old palaces, stadiums. */
const NOT_A_SIGHT = /\b(shopping (?:mall|centre|center|complex)|mall\b|multiplex|movie theat(?:re|er)|cinema hall|luxury hotel|heritage hotel|(?:now|converted into|operates as|run as) (?:a |an )?(?:\w+ ){0,2}hotel|stadium|cricket ground|\boffice\b|collectorate|secretariat|police station|high court|mountain range|ecoregion|(?:moist|dry) deciduous forests|rain ?forests\b)/i;
async function packSights(to, interests = []) {
  const els = await PACK.places('see', to.lat, to.lon, 45).catch(() => []);
  const all = els.map(e => {
    const p = T.normalizeSee(e);
    if (!p) return null;
    if (e.wiki) p.wiki = e.wiki;
    const nm = displayName(e); if (nm) p.name = nm;
    return p;
  }).filter(Boolean);
  all.forEach(p => { p.d0 = hav(to, p); p.rank = p.score - Math.max(0, p.d0 - 8) * 0.06; });
  const liked = p => interests.some(k => INTEREST_TEST[k]?.(p));
  if (interests.length) all.forEach(p => { p.rank += liked(p) ? 2.2 : -0.6; });   // what the traveller said they care about moves up
  all.sort((a, b) => b.rank - a.rank);
  const good = all.filter(p => p.score >= 1.8 || (interests.length && liked(p) && p.score >= 0.3)), temple = p => p.sub === 'place_of_worship';
  const inTown = all.filter(p => p.d0 <= 6), nTemples = inTown.filter(temple).length;
  const pilgrim = good.slice(0, 6).filter(temple).length >= 3 || (nTemples >= 6 && nTemples >= inTown.length * 0.5);   // a temple town: temples are the sights
  const cap = pilgrim || interests.includes('spiritual') ? 8 : 2;
  const out = [];
  let temples = 0;
  const plain = all.filter(p => p.score < 1.8 && temple(p) && !/playground|park/i.test(p.name)).sort((a, b) => (b.score - a.score) || (a.d0 - b.d0));
  for (const p of good.concat(plain)) {
    if (temple(p) && p.score < 3.5) { if (temples >= cap) continue; temples++; }
    out.push({ p, blurb: p.blurb });
  }
  return out;
}

/** On a beach coast, the beach villages the state's travel guide lists (within 28 km) as "<Village> Beach" stops, where
    the map data has no beach of that name close by: OpenStreetMap maps Calangute and Baga beaches as long shorelines
    the pack does not carry. Only when the pack already shows a beach nearby, so inland towns get none. */
async function beachTowns(to, cands) {
  if (typeof PACK === 'undefined' || typeof PACK.region !== 'function' || !to.state) return [];
  if (!cands.some(c => isBeach(c.p) && hav(to, c.p) <= 28)) return [];
  let reg = null;
  try { reg = await PACK.region(String(to.state).toLowerCase()); } catch { return []; }
  const out = [];
  for (const pl of reg?.places || []) {
    const at = { lat: pl.la, lon: pl.lo };
    if (pl.la == null || hav(to, at) > 28 || !/\bbeach/i.test(pl.d || '')) continue;
    if (cands.some(c => isBeach(c.p) && hav(c.p, at) <= 2.5)) continue;
    const name = /\bbeach\b/i.test(pl.n) ? pl.n : `${pl.n} Beach`;
    const p = T.makePlace({ key: `see:beach:${pl.n.toLowerCase().replace(/\W+/g, '-')}`, name, lat: pl.la, lon: pl.lo, sub: 'beach', notable: true, blurb: tidyBlurb(pl.d) });
    p.tags = { ...(p.tags || {}), natural: 'beach' };
    out.push(p);
  }
  return out;
}

/** Rank the map's own "Explore" places: notable first, then real attractions, then temples, and parks last. */
function osmSights(maxKm) {
  const rank = p => {
    const t = p.tags || {};
    if (p.notable) return 0;
    if (t.tourism && t.tourism !== 'hotel') return 1;
    if (t.historic) return 1;
    if (p.sub === 'place_of_worship') return 2;
    if (/^(park|garden|nature_reserve|playground)$/.test(p.sub)) return 4;
    return 3;
  };
  return (S.places.see || []).filter(p => p.dist <= maxKm).map(p => ({ p, r: rank(p) })).sort((a, b) => a.r - b.r || a.p.dist - b.p.dist);
}

/* ---------- time-budgeted days (js/planner.js does the maths) ---------- */
const PACE_MIN = { relaxed: 300, balanced: 420, packed: 540 };   // sightseeing minutes a day: travel between stops + time at them
// stops a day: fewer, better sights rather than every minute filled (one more when two short stops stand side by side)
const MAX_PER_DAY = { relaxed: 3, balanced: 4, packed: 6 };
const FILLER_MIN = 0.35;   // a stop beyond the first of each day must reach 35% of the best sight's rank above an unknown place's
/** Minutes of sightseeing per day. A long drive uses up the arrival day; a long drive home shortens the last. */
function dayBudgets(days, pace = 'balanced', roadMin = 0) {
  const full = PACE_MIN[pace] || 420;
  return Array.from({ length: days }, (_, i) => {
    let b = full;
    if (i === 0 && roadMin) b = roadMin >= 480 ? 0 : roadMin >= 240 ? 150 : Math.max(150, full - roadMin);
    // the drive home: a morning before a 3-8 h drive, a short morning before a longer one
    if (i === days - 1 && i > 0 && roadMin >= 180) b = Math.min(b, roadMin >= 480 ? 150 : Math.round(full * 0.6));
    if (days === 1) b = Math.max(b, 150);
    return b;
  });
}
/** Door-to-door minutes of the journey the trip actually uses (TPVM.activeMode(): a 4 h 45 flight to Port Blair, where
    no road goes), else the road time. The arrival day keeps what the journey leaves of it. */
function journeyMinutes() {
  let m = null;
  try { m = typeof T.activeMode === 'function' ? T.activeMode() : null; } catch { m = null; }
  if (m && Number.isFinite(+m.time) && +m.time > 0) return +m.time;
  return S.reach?.noRoad ? 300 : S.reach?.roadTime || 0;   // no road and no mode yet: a flight takes about half a day
}
/** Road minutes/km between points, straight-line based (haversine x 1.35 at 28 km/h) when the road matrix is unavailable. */
const localMatrix = pts => {
  const dist = pts.map(a => pts.map(b => (a === b ? 0 : hav(a, b) * 1.35)));
  return { dur: dist.map(r => r.map(km => km / 28 * 60)), dist, estimated: true };
};
async function roadMatrix(pts) {
  const local = localMatrix(pts);
  if (pts.length < 2 || pts.length > 25 || typeof API === 'undefined' || typeof API.osrmMatrix !== 'function') return local;
  try {
    const r = await Promise.race([API.osrmMatrix(pts.map(p => ({ lat: p.lat, lon: p.lon }))), sleep(15000).then(() => null)]);
    if (!r?.dur || r.dur.length !== pts.length) return local;
    // an unroutable pair keeps the straight-line estimate
    const fix = (M, L) => L.map((row, i) => row.map((v, j) => (Number.isFinite(M[i]?.[j]) ? M[i][j] : v)));
    return { dur: fix(r.dur, local.dur), dist: r.dist ? fix(r.dist, local.dist) : local.dist, estimated: !!r.estimated, none: r.none || null, snap: r.snap || null };
  } catch { return local; }
}
/** English Wikipedia title for a place, if it has an article. */
const wikiTitleOf = p => {
  if (p.wiki) return p.wiki;
  const w = p.tags?.wikipedia;
  if (w && /^en:/.test(w)) return w.slice(3);
  const m = /en\.wikipedia\.org\/wiki\/([^?#]+)/.exec(p.imgPage || p.url || '');
  try { return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null; } catch { return null; }
};
/** Monthly page views for the best candidates; never holds the plan up for more than `ms`. */
async function pageViews(cands, ms = 5000, extra = []) {
  if (typeof API === 'undefined' || typeof API.pageviews !== 'function') return {};
  const titles = [...new Set(cands.slice(0, 60).map(c => wikiTitleOf(c.p)).concat(extra).filter(Boolean))];
  if (!titles.length) return {};
  return viewsFor(titles, [], ms, ms);
}
/** Page views for `titles` (most important first). Waits for the whole answer up to `cap` ms; if by then more than 30%
    of the `need` titles (the top candidates) still have no number, keeps waiting up to `hard` ms: a plan on the pack's
    order alone is a worse answer than a slower one. Whatever has arrived is used. */
const PV_WAIT = { cap: 10000, hard: 15000 };   // tests shorten these
async function viewsFor(titles, need = [], cap = PV_WAIT.cap, hard = PV_WAIT.hard) {
  if (typeof API === 'undefined' || typeof API.pageviews !== 'function') return {};
  titles = [...new Set(titles.filter(Boolean))];
  if (!titles.length) return {};
  const got = {};
  let done = false;
  const run = Promise.resolve().then(() => API.pageviews(titles, 'en.wikipedia', o => Object.assign(got, o)))
    .then(o => { Object.assign(got, o || {}); }, () => {}).finally(() => { done = true; });
  const t0 = Date.now();
  await Promise.race([run, sleep(cap)]);
  const missing = () => (need.length ? need.filter(t => got[t] == null).length / need.length : 0);
  while (!done && Date.now() - t0 < hard && missing() > 0.3) await Promise.race([run, sleep(200)]);
  return { ...got };
}
/** Sights the pack knows without a Wikipedia title: look for an article of the same name within a km or so
    (Wikipedia's own geosearch), so they get page views like the others. At most 8 lookups, about 2 s. */
async function matchWikiTitles(cands, ms = 2000) {
  if (typeof API === 'undefined' || typeof API.wikiNearby !== 'function') return 0;
  // the best-documented first: "City Palace" in Udaipur is in the map data and the guide but carries no article link
  const todo = cands.filter(c => !wikiTitleOf(c.p) && c.p.lat != null).sort((a, b) => (b.base - a.base)).slice(0, 6);
  let n = 0;
  const one = async c => {
    const rows = await API.wikiNearby(c.p.lat, c.p.lon, 1500).catch(() => []);
    const hit = rows.filter(a => hav(c.p, a) < 1.5 && similarNames(c.p.name, wikiBase(a.title)) && !NOT_SIGHT_DESC.test(a.desc || ''))
      .sort((a, b) => hav(c.p, a) - hav(c.p, b))[0];
    if (hit) { c.p.wiki = hit.title; n++; }
  };
  await Promise.race([Promise.all(todo.map(one)), sleep(ms)]);
  return n;
}
/** A list of candidate sights with the duplicate checks every source shares (same spot, same name close by, a
    Wikipedia article and a map entry for one temple). `base` is the source's own 0-10 confidence. */
function candidateList(to, capN = 130) {   // wide: popularity is not known yet, so a coast's famous sights must not be cut here
  const cands = [], city = String(to.city || to.name || '').toLowerCase();
  // "Udaipur City Palace" and "City Palace" (the town's name adds nothing), "King Thibaw Palace" and "Thibaw Palace"
  // (one name inside the other, a few steps apart), "Eravikulam National Park" twice (same name, a km apart)
  const bare = n => tokens(String(n).toLowerCase().replace(city ? new RegExp('\\b' + city.replace(/[^a-z ]/g, '') + '\\b', 'g') : /^$/, ' ')).filter(w => !NAME_GENERIC.has(w) && !/^(peak|hills|top|summit)$/.test(w));
  const same = (A, B) => A.length === B.length && A.every(w => B.includes(w));
  const twin = (a, b) => {
    const d = hav(a, b);
    if (d < 0.06 || sameThing(a, b)) return true;
    if (normName(a.name) === normName(b.name)) return d < (String(a.name).trim().includes(' ') ? 8 : 2);
    if (d >= 1.2) return false;
    if (d < 0.8 && similarNames(a.name, b.name)) return true;
    const A = bare(a.name), B = bare(b.name), [s, l] = A.length <= B.length ? [A, B] : [B, A];
    return d < (same(A, B) ? 1.2 : 0.5) && s.length >= 1 && s.every(w => l.includes(w));
  };
  const add = (p, blurb, base, src) => {
    if (p && hav(to, p) > 40 && cands.length >= 3) return false;   // keep to day-trip range of the town
    if (!p || cands.length >= capN || cands.some(f => twin(f.p, p))) return false;
    cands.push({ p, base, rank: base, src });
    if (blurb) blurbs.set(p.key, blurb);
    return true;
  };
  return { cands, add };
}
const likes = (p, interests) => interests.some(k => { try { return !!INTEREST_TEST[k]?.({ tags: {}, ...p }); } catch { return false; } });
/** Rank candidates popularity-first (PLANNER.sightRank): page views where Wikipedia has them, the source's own
    confidence as the tie-breaker and as the only signal where it does not. `views` may be passed in (tests). */
async function rankSights(cands, to, interests = [], views = null) {
  // untitled sights: guess their article ("City Palace" in Udaipur -> "City Palace, Udaipur"); the page-view lookup
  // follows redirects and gives 0 for a page that does not exist, which then counts as no answer
  const city = String(to.city || to.name || ''), guesses = new Map();
  // a proper name ("Basilica of Bom Jesus"), not a common noun that has its own article ("Clock tower", "Joggers park")
  // (three capitalised words: "Indus Valley" alone is the river's whole valley, not the viewpoint named after it)
  const proper = n => String(n).split(/\s+/).filter(w => /^[A-Z]/.test(w) && !CONNECT.has(w.toLowerCase())).length >= 3;
  const distinctive = n => (tokens(n).filter(w => !NAME_GENERIC.has(w)).length >= 2 && proper(n)) || (city && n.toLowerCase().includes(city.toLowerCase()));
  const state = String(to.state || '');
  if (!views) {
    // the order the lookup goes in: best-documented and nearest first, so if time runs out the famous sights have their
    // numbers; only the first 100 are asked about (2-3 calls of 50 titles), and only the first 40 untitled ones get guessed titles
    const prio = cands.map(c => ({ c, s: (c.base ?? 0) - Math.max(0, hav(to, c.p) - 8) * 0.06 })).sort((a, b) => b.s - a.s).map(x => x.c).slice(0, 100);
    const matching = matchWikiTitles(prio, 2500);   // geosearch for untitled sights runs alongside the first lookup
    prio.filter(c => !wikiTitleOf(c.p)).slice(0, 40).forEach(c => {
      const g = city && !c.p.name.toLowerCase().includes(city.toLowerCase()) ? [`${c.p.name}, ${city}`] : [];
      if (distinctive(c.p.name)) g.push(c.p.name);
      g.push(...beachTitles(c.p, state));
      if (g.length) guesses.set(c, [...new Set(g)]);
    });
    // a beach the map links to the village's article ("Calangute") is also asked as "Calangute Beach" and "Calangute, Goa"
    prio.filter(c => wikiTitleOf(c.p) && isBeach(c.p)).forEach(c => { const g = beachTitles(c.p, state); if (g.length) guesses.set(c, g); });
    // further down the pack's list, only full proper names are worth asking about: a famous church the map knows
    // little about ("Basilica of Bom Jesus", score 3) is found this way
    const more = cands.filter(c => !prio.includes(c) && !wikiTitleOf(c.p) && proper(c.p.name)).slice(0, 20);
    more.forEach(c => guesses.set(c, [c.p.name]));
    const titles = ownTitles(to).concat(prio.flatMap(c => [wikiTitleOf(c.p), ...(guesses.get(c) || [])]), more.map(c => c.p.name));
    const need = prio.slice(0, 15).map(c => wikiTitleOf(c.p)).filter(Boolean);
    views = await viewsFor(titles, need);
    // titles the geosearch found meanwhile: one more short lookup
    await matching;
    const asked = new Set(titles);
    const late = prio.map(c => wikiTitleOf(c.p)).filter(t => t && !asked.has(t));
    if (late.length) Object.assign(views, await viewsFor(late, late, Math.min(4000, PV_WAIT.cap), Math.min(6000, PV_WAIT.hard)));
  }
  const own = new Set(ownTitles(to).map(x => wikiBase(x)));
  // "Aluva Palace" linked to "Aluva", the town: a town's readers are not the stop's. Titles that are a town of the gazetteer
  // (and not the stop's own name) are not used for views.
  const townTitles = new Set();
  if (typeof PACK !== 'undefined' && typeof PACK.searchTowns === 'function') {
    await Promise.all(cands.map(async c => {
      const t = wikiTitleOf(c.p);
      if (!t || wikiBase(t) === wikiBase(c.p.name)) return;
      try { const r = (await PACK.searchTowns(t, 1))[0]; if (r && r.exact && !r.byAlias && wikiBase(r.name) === wikiBase(t) && !isBeach(c.p)) townTitles.add(t); } catch { /* no gazetteer */ }
    }));
  }
  // a guess that lands on the town's own article ("Pink City" redirects to Jaipur) carries the town's readers, not the stop's
  const ownViews = new Set(ownTitles(to).map(x => views[x]).filter(v => v > 0));
  cands.forEach(c => {
    const t = wikiTitleOf(c.p);
    c.views = t && views[t] != null ? views[t] : null;
    if (guesses.has(c)) { const v = Math.max(...guesses.get(c).map(g => (ownViews.has(views[g]) && !isBeach(c.p) ? 0 : views[g] || 0))); if (v > 0 && v > (c.views || 0)) c.views = v; }
    // "Dona Paula" the statue linked to "Dona Paula" the neighbourhood: the town's own readers say nothing about the stop
    if (t && (own.has(wikiBase(t)) || townTitles.has(t)) && !isBeach(c.p)) c.views = null;
    c.km = hav(to, c.p);
    c.liked = interests.length ? likes(c.p, interests) : null;
    c.rank = PLANNER.sightRank({ views: c.views, score: c.base ?? 0, km: c.km, liked: c.liked });
    // the beach of the town you stay in (Calangute Beach from Calangute) comes before the ones a drive away
    if (city && isBeach(c.p) && c.km < 3 && c.p.name.toLowerCase().includes(city.toLowerCase())) c.rank += 1;
    const pen = sightPenalty(c);
    c.rank += pen;
    c.drop = pen <= -8;
    if (NOT_A_SIGHT.test(`${c.p.name}. ${c.p.blurb || blurbs.get(c.p.key) || ''}`)) { c.rank -= 8; c.drop = true; }
    // a summit is mostly scenery (Anamudi is seen from Eravikulam); a peak with a viewpoint, temple or fort is a stop
    if ((c.p.sub === 'peak' || c.p.tags?.natural === 'peak') && !c.p.tags?.tourism && !/\b(point|view|temple|mandir|fort|top)\b/i.test(c.p.name)) c.rank -= 1.5;
  });
  cands.sort((a, b) => (b.rank - a.rank) || (b.base - a.base));
  // two map entries whose titles reach one article ("Fort Aguada" and "Aguada Fortress", 400 m apart): the same place
  cands.forEach((c, i) => {
    if (c.drop || !(c.views >= 300)) return;
    if (cands.slice(0, i).some(o => !o.drop && o.views === c.views && hav(o.p, c.p) < 2 && PLANNER.kindOf(o.p).id === PLANNER.kindOf(c.p).id)) { c.drop = true; c.rank -= 8; }
  });
  return cands;
}
const ownTitles = to => [...new Set([to.wikiTitle, to.name, to.city, to.state && `${to.name}, ${to.state}`].filter(Boolean))];
const isBeach = p => PLANNER.kindOf(p).id === 'beach' || p.tags?.natural === 'beach';
const isIsland = p => PLANNER.kindOf(p).id === 'island' || /^(island|islet)$/.test(p.tags?.place || '');
/** Article titles a beach may go by: "Calangute Beach", "Calangute", "Calangute, Goa". */
function beachTitles(p, state) {
  if (!isBeach(p)) return [];
  const bare = String(p.name).replace(/\bbeach(es)?\b/ig, '').replace(/^(small|big|little|south|north|east|west|the)\s+/i, '').replace(/\s+/g, ' ').trim();
  if (!bare || bare.length < 3) return [];
  return [`${bare} Beach`, state ? `${bare}, ${state}` : bare];
}
/* Places people do not go to as sights, or only in passing: hotels and resorts, institutions, bridges, gates, statues,
   pillories, whole villages and islands as administrative areas. Famous ones (India Gate, Howrah Bridge) keep their
   place on page views. Returns a rank change; -8 or less means "not a sight". */
const HOTEL_RE = /\b(resort|hotel)\b/i;
const NOT_PLACE_RE = /\b(diocese|archdiocese|institute|university|college|research|headquarters|cantonment|trek|hospital|clinic|railway station|terminus|bus stand)\b|^(user|draft|wikipedia|template|category):/i;
const BRIDGE_RE = /\b(bridge|setu|ponte|flyover|sea link)\b/i;
const MINOR_RE = /\b(gate|arch|statue|bust|pillory|pelourinho|cross|obelisk|fountain|clock tower)\b/i;
const ADMIN_PLACE = /^(village|town|city|hamlet|locality|suburb|neighbourhood|quarter|region|county|district|state|isolated_dwelling|municipality)$/;
function sightPenalty(c) {
  const p = c.p, t = p.tags || {}, nm = String(p.name || ''), famous = (c.views || 0) >= 20000;
  if (HOTEL_RE.test(nm) || /^(hotel|resort|guest_house|motel|hostel)$/.test(t.tourism || '')) return -10;
  if (NOT_PLACE_RE.test(nm) && (c.views || 0) < 8000) return -10;   // the Forest Research Institute in Dehradun stays
  if (isIsland(p) && c.views != null && c.views < 1000) return -10;   // a village island (Chorão, Divar), not a boat trip people take
  let d = 0;
  if ((BRIDGE_RE.test(nm) || t.man_made === 'bridge') && !famous) d -= 3;
  if ((MINOR_RE.test(nm) || /^(pillory|wayside_cross|boundary_stone)$/.test(t.historic || '') || t.tourism === 'artwork') && !famous) d -= 2;
  if ((ADMIN_PLACE.test(t.place || '') || t.boundary) && !isIsland(p) && !famous) d -= 4;
  return d;
}
const sub = (M, idx) => idx.map(r => idx.map(c => M[r][c]));   // idx are matrix indices, idx[0] = 0 (the base)
/** Group places into days and order each day. `fixed[i]` (1-based day) pins a stop; a day of only pinned stops keeps the
    traveller's order. Returns per day a list of place indices in visiting order. */
function arrangeDays(M, dwell, budgets, fixed = [], maxStops = null) {
  const n = dwell.length, days = budgets.length;
  const groups = PLANNER.splitDays(Array.from({ length: n }, (_, i) => i), { days, budgets, matrix: M, dwell, maxStops, fixed: fixed.map(d => (d ? Math.min(days, d) - 1 : null)) });
  return groups.map(g => {
    if (g.length < 2 || g.every(i => fixed[i])) return g;
    const order = PLANNER.orderStops(sub(M, [0, ...g.map(i => i + 1)]), { loop: true });
    return order.map(k => g[k - 1]);
  });
}
/** A beach coast (four or more beaches within 25 km): the best beaches move up so the days hold at least one beach per
    two days. Marked `quota`, so the filler threshold does not drop them. Returns a new order. */
function beachQuota(cands, base, days) {
  const beaches = cands.filter(c => !c.drop && isBeach(c.p) && hav(base, c.p) <= 25);
  if (beaches.length < 4) return cands;
  const need = beaches.slice(0, Math.ceil(days / 2)), rest = cands.filter(c => !need.includes(c));
  need.forEach((c, k) => { c.quota = true; const at = Math.min(cands.indexOf(c), 2 + 3 * k); rest.splice(Math.min(at, rest.length), 0, c); });
  return rest;
}
/** How a place is reached for a day out from the base (matrix index k): 'ok'; 'foot' (no road within 1 km: a summit,
    a pass or a lake on a trek); 'water' (no road at all, or a crossing far longer than the distance: across the sea). */
function accessOf(R, k, base, p) {
  const snap = R.snap?.[k];
  if (snap != null && snap > 1000) return 'foot';
  if (R.none?.[0]?.[k] || R.none?.[k]?.[0]) return 'water';
  const est = hav(base, p) * 1.35 / 28 * 60;
  return R.dur[0][k] > Math.max(120, 6 * est) ? 'water' : 'ok';
}
const ON_FOOT = /\b(peak|pass|glacier|trek|ri|kangri|summit|col|saddle|ridge)\b|^\S+(?: \S+)? la\b/i;
/** Keep the best-ranked suggested sights that fit the days' time budgets and stop caps (cands are sorted best first).
    `must`: places (or { p, day, dwell, user }) that stay whatever happens: towns on the way, stops the traveller added. */
async function chooseSights(cands, base, budgets, pace, must = []) {
  const mustItems = must.map(m => (m && m.p ? { p: m.p, must: true, day: m.day || null, dwell: m.dwell, user: !!m.user } : { p: m, must: true }));
  const pool = mustItems.concat(beachQuota(cands.filter(c => !c.drop && !mustItems.some(m => m.p.key === c.p.key || hav(m.p, c.p) < 0.08)), base, budgets.length)).slice(0, 24);   // the road matrix takes 25 points
  const R = await roadMatrix([base, ...pool.map(c => c.p)]), M = R.dur;
  const dwell = pool.map(c => c.dwell || c.p._dwell || PLANNER.visitMinutes(c.p));
  const notes = pool.map(() => '');
  // what cannot be a stop for a day out: a summit or a trek's lake with no road near, anything across the sea; an island is
  // a boat trip when people go there (Ross Island), and not when it is the land you are driving on (South Andaman)
  const skip = pool.map((c, i) => {
    if (c.must) return false;
    const k = i + 1, how = accessOf(R, k, base, c.p), island = isIsland(c.p);
    if (how === 'foot') {
      const kind = PLANNER.kindOf(c.p).id, far = (R.snap?.[k] ?? 0) > 2500;
      if (ON_FOOT.test(String(c.p.name)) || /^(peak|glacier|saddle|ridge)$/.test(c.p.tags?.natural || '') || c.p.tags?.mountain_pass === 'yes' || kind === 'viewpoint' || (kind === 'lake' && far)) return true;
    }
    // driven onto: a bridge or the land you are on (Willingdon Island, South Andaman). A boat trip's "road" ends at the
    // jetty on this side, shorter than the crossing (Ross Island: 2 km of road for 2.9 km of sea)
    const roadKm = R.dist?.[0]?.[k] ?? 0;
    if (island && how === 'ok' && (roadKm > 10 || roadKm >= 1.2 * hav(base, c.p))) return true;
    if (island || (how === 'water' && /\b(boat|cruise|ferry)\b/i.test(c.p.name))) {
      if (!(c.views >= 1000)) return true;   // only islands people read about are worth the boat (Ross Island ~1,400 a month)
      dwell[i] = 240; notes[i] = 'By boat';
      return false;
    }
    return how === 'water';
  });
  const total = budgets.reduce((s, b) => s + b, 0), active = Math.max(1, budgets.filter(b => b > 0).length);
  const capDay = budgets.map(b => (b > 0 ? MAX_PER_DAY[pace] || 4 : 0));
  const cap = Math.max(mustItems.length, Math.min(pool.length, capDay.reduce((s, x) => s + (x ? x + 1 : 0), 0)));   // the layout enforces the real caps
  // a filler must be worth a visit next to the destination's best sight (ranks above what an unknown place gets)
  const R0 = PLANNER.sightRank({ views: 0, score: 0 });
  const ranked = pool.filter((c, i) => !c.must && !skip[i] && Number.isFinite(c.rank));
  const top = ranked.length ? Math.max(...ranked.map(c => c.rank)) : null;
  const goodEnough = i => pool[i].must || pool[i].quota || top == null || !Number.isFinite(pool[i].rank) || top - R0 <= 0 || (pool[i].rank - R0) / (top - R0) >= FILLER_MIN;
  // rough day time for a set: time at each stop, a hop to it from its nearest neighbour (or the base), a way back each day
  const est = set => {
    let t = 0;
    set.forEach(i => { t += dwell[i] + Math.min(M[0][i + 1], ...set.filter(j => j !== i).map(j => M[j + 1][i + 1])); });
    set.map(i => M[i + 1][0]).sort((a, b) => a - b).slice(0, active).forEach(x => { t += x; });
    return t;
  };
  let chosen = [];
  for (let i = 0; i < pool.length && chosen.length < cap; i++) {
    if (skip[i]) continue;
    // two stops a day come in rank order whatever their rank (a small pilgrimage town keeps its temples); beyond that, a
    // filler must be good enough
    if (pool[i].must || chosen.length < active || (chosen.length < 2 * active && est(chosen.concat(i)) <= total) || (goodEnough(i) && est(chosen.concat(i)) <= total)) chosen.push(i);   // a far, famous sight is fine while the days still fit
  }
  // two short stops side by side (Old Goa's churches) count as one more stop's room
  const bonus = set => (set.some((i, a) => set.some((j, b) => b > a && dwell[i] < 45 && dwell[j] < 45 && hav(pool[i].p, pool[j].p) <= 0.4)) ? 1 : 0);
  // lay a set out in days: which day (if any) runs over its time or holds too many stops
  const layout = set => {
    const m2 = sub(M, [0, ...set.map(i => i + 1)]), dw = set.map(i => dwell[i]);
    const plan = arrangeDays(m2, dw, budgets, set.map(i => pool[i].day || null), capDay), costs = plan.map(g => PLANNER.dayCost(m2, dw, g));
    const crowded = d => plan[d].length > capDay[d] + bonus(plan[d].map(k => set[k]));
    // one long stop may stretch a full day, never a short one (no half-day boat trip after a 5-hour flight)
    const bad = plan.findIndex((g, d) => ((g.length > 1 || budgets[d] < 300) && g.length && costs[d] > budgets[d] * 1.1 + 15) || crowded(d));
    return { plan, bad, crowded: bad >= 0 && crowded(bad) };
  };
  // what a stop is worth: ranks are on a log scale of page views, so 10^(rank/2.5) is about "readers"; without ranks, by order
  const worth = i => (Number.isFinite(pool[i].rank) ? 10 ** (pool[i].rank / 2.5) : 1000 / (i + 1));
  let lay = layout(chosen);
  for (let guard = 0; guard < 24 && lay.bad >= 0 && chosen.length > (lay.crowded || budgets[lay.bad] < 300 ? 0 : active); guard++) {
    const day = lay.plan[lay.bad].map(k => chosen[k]), droppable = day.filter(i => !pool[i].must);
    if (!droppable.length) break;
    // too many stops: drop the least-known; too long: the stop that gives back the most time for what it is worth
    // (a 3-hour park far out before a famous fort next door)
    const dayMin = set => PLANNER.dayCost(sub(M, [0, ...set.map(i => i + 1)]), set.map(i => dwell[i]), set.map((_, k) => k));
    const full = dayMin(day);
    let drop = Math.max(...droppable), best = Infinity;
    droppable.forEach(i => {
      const score = lay.crowded ? worth(i) * (pool[i].quota ? 50 : 1) : worth(i) / Math.max(1e-6, full - dayMin(day.filter(j => j !== i)));
      if ((lay.crowded || full - dayMin(day.filter(j => j !== i)) > 0) && score < best - 1e-9) { best = score; drop = i; }
    });
    chosen = chosen.filter(i => i !== drop);
    lay = layout(chosen);
  }
  // from here the days are lists of pool indices, changed one stop at a time
  let days = lay.plan.map(g => g.map(k => chosen[k]));
  const daySet = set => PLANNER.dayCost(sub(M, [0, ...set.map(i => i + 1)]), set.map(i => dwell[i]), set.map((_, k) => k));
  const fits = (d, set) => set.length <= capDay[d] + bonus(set) && (set.length <= 1 && budgets[d] >= 300 || daySet(set) <= budgets[d] * 1.1 + 15);
  const ordered = set => (set.length < 2 || set.every(i => pool[i].day) ? set : PLANNER.orderStops(sub(M, [0, ...set.map(i => i + 1)]), { loop: true }).map(k => set[k - 1]));
  /** Put stop i on the day it adds the least time to, if one has room; returns the new days or null. */
  const insert = (ds, i) => {
    let best = null;
    ds.forEach((g, d) => {
      if (!capDay[d]) return;
      const set = g.concat(i);
      if (!fits(d, set)) return;
      const extra = daySet(set) - daySet(g);
      if (!best || extra < best.extra - 1e-9) best = { d, set, extra };
    });
    return best ? ds.map((g, d) => (d === best.d ? ordered(best.set) : g)) : null;
  };
  if (lay.bad < 0) {
    const inPlan = () => days.flat();
    // fill the room that is left: the next good-enough sights in rank order, each where it costs the least time
    const fill = () => {
      for (let i = 0, tries = 0; i < pool.length && inPlan().length < cap && tries < 12; i++) {
        if (skip[i] || inPlan().includes(i) || !goodEnough(i)) continue;
        tries++;
        const nd = insert(days, i);
        if (nd) days = nd;
      }
    };
    fill();
    // a better-known sight left out replaces a lesser one that got in only because it was short or close
    // (Albert Hall or Birla Mandir before Jawahar Circle, a garden on a traffic circle)
    for (let guard = 0; guard < 12; guard++) {
      const lows = inPlan().filter(i => !pool[i].must && !pool[i].quota).sort((a, b) => worth(a) - worth(b)).slice(0, 4);
      let swapped = false;
      for (let u = 0; u < pool.length && !swapped; u++) {
        if (skip[u] || inPlan().includes(u) || !goodEnough(u)) continue;
        for (const c of lows) {
          if (worth(u) <= worth(c) * 1.5) continue;
          const nd = insert(days.map(g => g.filter(x => x !== c)), u);
          if (nd) { days = nd; swapped = true; break; }
        }
      }
      if (!swapped) break;
      fill();
    }
  }
  return days.map(g => g.map(i => ({ p: pool[i].p, dwell: dwell[i], ...(notes[i] ? { note: notes[i] } : {}), ...(pool[i].user ? { user: true } : {}) })));
}
/** Plan items carry the time to spend there, and the opening hours and fee the map data has. */
function decorateItem(p, dwell, { user = false, note = '' } = {}) {
  const it = S.plan.items.find(i => i.key === p.key);
  if (!it) return;
  it.dwell = dwell || p._dwell || PLANNER.visitMinutes(p);
  if (user) it.user = true;   // the traveller added or named it: a re-plan keeps it
  note = note || p._note || '';
  if (note) { it.note = note; if (it.place) it.place.blurb = note + (it.place.blurb ? '. ' + it.place.blurb : ''); }
  const h = p.tags?.opening_hours, fee = p.tags?.fee || p.tags?.charge;
  if (h) it.hours = String(h);
  if (fee) it.fee = String(fee);
}

/** Only a sound-alike was found ("Paris" -> Pahari): ask, and plan nothing until the traveller says yes. */
function askDidYouMean(it, field, typed, place, bot) {
  pendingPick = { it, field, typed, place };
  pending = null;
  const lbl = placeLabel(place);
  bot.set(`<p>I couldn't find a place called “${esc(typed)}”. Did you mean <b>${esc(lbl)}</b>?</p>
    <div class="cb-btns"><button type="button" data-cb="ask" data-q="Yes">Yes, ${esc(lbl)}</button><button type="button" data-cb="ask" data-q="No">No</button></div>
    <p class="cb-hint">Or type the place again with its state or country, like “${esc(typed)}, France”.</p>`);
  setChips([]);
}

async function executePlan(it, bot) {
  if (!it.to) {
    pending = { ...it, need: 'to' };
    return bot.set('<p>Where would you like to go?</p>');
  }
  // a state or region ("Goa", "Kerala", "Coorg"): ask where to stay, never plan to its middle
  if (!it.toObj && !it.regionChecked) {
    const reg = await regionFor(it.to);
    if (reg) return askRegion(reg, it, bot);
  }
  let fromObj = it.fromObj || null;
  if (!it.from && !fromObj) {
    if (S.trip?.from) fromObj = S.trip.from;   // a new sentence with no origin keeps the last trip's
    else { pending = { ...it, need: 'from' }; return bot.set(`<p>Great choice, <b>${esc(it.to)}</b>. Where are you travelling from?</p><p class="cb-hint">Just type a city, for example “Delhi”.</p>`); }
  }
  // the origin first: where the trip starts decides whether Indian towns are preferred for the destination
  let from = fromObj;
  if (!from) {
    working(bot, `Finding ${esc(it.from)}…`);
    const f = await resolvePlace(it.from);
    if (f?.fuzzy) return askDidYouMean(it, 'from', it.from, f.fuzzy, bot);
    from = f?.place;
    if (!from) return bot.set(`<p>I couldn't find “${esc(it.from)}”. Could you check the spelling?</p>`);
  }
  working(bot, `Finding ${esc(it.to)}…`);
  let to = it.toObj, alt = null;
  if (!to) {
    const t = await resolvePlace(it.to, { origin: from });
    if (t?.fuzzy) return askDidYouMean({ ...it, fromObj: from }, 'to', it.to, t.fuzzy, bot);
    to = t?.place; alt = t?.alt || null;
  }
  if (!to) return bot.set(`<p>I couldn't find a place called “${esc(it.to)}”. Could you check the spelling or add the state, like “Munnar, Kerala”?</p>`);

  typedDest = it.to;
  altDest = alt ? { it: { ...it, fromObj: from }, place: alt } : null;
  const explicit = it.groups.length > 0;
  const maxDay = explicit ? Math.max(...it.groups.map(g => g.day)) : 0;
  const nights = it.nights ?? (explicit ? Math.max(1, maxDay - 1) : 2);
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  // a new trip starts from the defaults plus what the sentence says; only re-plans of this trip pass its values in
  let start = it.start;
  if (!start || start < today) start = addDays(today, 14);   // never plan a trip that starts in the past
  const pace = PACE_MIN[it.pace] ? it.pace : 'balanced', interests = it.interests || [];
  const tier = it.tier ?? 1, travelers = it.travelers ?? 2;
  const keepUser = (it.keep || []).filter(k => k && k.p);   // stops the traveller added or named, kept by a re-plan
  T.beginTrip({ from, to, start, end: addDays(start, nights), travelers, tier });

  working(bot, `Drawing the route from ${esc(from.city || from.name)} to ${esc(to.city || to.name)}…`);
  await waitFor(() => S.reach && (S.reach.coords?.length || !S.reach.loading), 25000);

  // the places the user asked for
  const wanted = [];
  it.groups.forEach(g => g.places.forEach(n => wanted.push({ name: n, day: g.day })));
  it.places.forEach(n => { if (!wanted.some(w => w.name.toLowerCase() === n.toLowerCase())) wanted.push({ name: n, day: null }); });
  // a city the user is travelling between is not a stop (small AI models often list them as places)
  const cityNames = new Set([it.from, it.to, from.name, from.city, to.name, to.city].filter(Boolean).map(normName));
  for (let i = wanted.length - 1; i >= 0; i--) if (cityNames.has(normName(wanted[i].name))) wanted.splice(i, 1);
  const found = [], missing = [], legNotes = [], towns = [];
  // more towns in a chain ("Mumbai to Pune and Lonavala"): a stop when close to the destination, otherwise a separate leg
  for (const v of it.via || []) {
    if (cityNames.has(normName(v))) continue;
    working(bot, `Finding ${esc(v)}…`);
    let vo = null;
    try { vo = await geocodeIndia(v); } catch { /* not found */ }
    if (!vo) { missing.push(v); continue; }
    const nm = vo.city || vo.name;
    if (hav(to, vo) > 150) { legNotes.push(`${nm} is a separate leg — one trip covers one destination for now. Plan it as its own trip from ${to.city || to.name} afterwards.`); continue; }
    const tp = T.makePlace({ key: `see:town:${nm.toLowerCase().replace(/\W+/g, '-')}`, name: nm, lat: vo.lat, lon: vo.lon, sub: 'attraction', notable: true });
    tp._dwell = 150;   // a whole town: a few hours
    towns.push(tp);
  }
  for (let i = 0; i < wanted.length; i++) {
    working(bot, `Locating ${esc(wanted[i].name)} (${i + 1} of ${wanted.length})…`);
    let p = null;
    try { p = await resolveStop(wanted[i].name, to); } catch { /* treated as not found */ }
    if (p && !found.some(f => hav(f.p, p) < 0.08)) found.push({ p, day: wanted[i].day, user: true });
    else if (!p) missing.push(wanted[i].name);
  }

  // the days the traveller asked for: never more (the dates and nights must match the day list)
  let days = nights + 1;
  if (explicit && it.nights == null) days = Math.max(days, maxDay);
  const base = S.base || to;
  const budgets = dayBudgets(days, pace, journeyMinutes());
  // a re-plan keeps the stops the traveller added, on their day while that day still exists
  const kept = keepUser.filter(k => !found.some(f => f.p.key === k.p.key || hav(f.p, k.p) < 0.08))
    .map(k => ({ p: k.p, day: k.day && k.day <= days ? k.day : null, dwell: k.dwell, user: true }));

  let suggested = false, sparse = false, dayLists;
  blurbs.clear();
  if (!wanted.length) {
    const want = Math.min(24, days * 6), minWanted = Math.min(14, days * 2);
    const { cands, add } = candidateList(to);
    // 0) the local India pack: places known to OpenStreetMap, Wikipedia and Wikivoyage, ranked, with photos
    if (typeof PACK !== 'undefined' && await PACK.ready() && PACK.covers(to.lat, to.lon)) {
      working(bot, `Choosing the best-known sights around ${esc(to.city || to.name)}…`);
      const fromPack = await packSights(to, interests);
      // a beach coast: the beach towns the travel guides know (the map data misses Calangute and Baga beaches); first, so
      // the candidate cap never cuts them
      (await beachTowns(to, fromPack)).forEach(p => add(p, p.blurb, 3, 'region'));
      fromPack.forEach(x => add(x.p, x.blurb, x.p.score ?? 2, 'pack'));
    }
    // 1) the travel guide's own list of sights (curated, most important first); online sources only if the pack gave too little
    if (cands.length < 3) {
      working(bot, `Reading the ${esc(to.city || to.name)} travel guide for the main sights…`);
      await waitFor(() => S.guide !== null, 15000);
      const sights = S.guide ? guideSights(S.guide, to.city || to.name).filter(x => !GENERIC_SIGHT.test(x.name)).slice(0, want + 5) : [];
      const t0 = Date.now();
      for (let i = 0; i < sights.length && cands.length < want && Date.now() - t0 < 28000; i++) {
        working(bot, `Locating ${esc(sights[i].name)} (${cands.length} of ${want} found)…`);
        let p = null;
        const tries = [...new Set([sights[i].name, ...sights[i].alts, spellVariant(sights[i].name), ...sights[i].alts.map(spellVariant)])].slice(0, 3);
        for (const t of tries) { try { p = await resolveStop(t, to); } catch { /* try the next spelling */ } if (p) break; }
        add(p, sights[i].blurb, Math.max(4, 8.5 - i * 0.25), 'guide');   // the guide lists the main sights first
      }
      // 2) notable places with a Wikipedia article around the town (covers towns that have no travel guide page)
      if (cands.length < want) {
        working(bot, `Looking up notable places around ${esc(to.city || to.name)}…`);
        const wp = await wikipediaSights(to).catch(() => []);
        wp.forEach((w, i) => { if (w.wiki) w.p.wiki = w.wiki; add(w.p, w.blurb, Math.max(3, 6 - i * 0.15), 'wiki'); });
      }
      // 3) the map's own sights: notable ones first, then attractions and temples; parks only if the days would be empty
      if (cands.length < want) {
        working(bot, `Finding more sights in ${esc(to.city || to.name)}…`);
        await waitFor(() => !S.loading.see, 40000);
        // plain temples are everywhere in India: keep a few (more in a pilgrimage town) so they don't crowd out real sights
        const temples = () => cands.filter(f => f.p.sub === 'place_of_worship').length;
        const pilgrim = cands.length > 0 && temples() >= cands.length / 2;
        const templeCap = pilgrim || interests.includes('spiritual') ? 6 : 2;
        osmSights(25).forEach(({ p, r }) => {
          if (cands.length >= want) return;
          if (r === 4 && cands.length >= days) return;
          if (r >= 2 && p.sub === 'place_of_worship' && temples() >= templeCap) return;
          add(p, null, Math.max(0.5, 4 - r - (p.dist || 0) * 0.02), 'osm');
        });
      }
    }
    // famous places first: Wikipedia page views lift Amber Fort and Jal Mahal over a little-known dam
    if (cands.length) {
      working(bot, 'Checking which sights people visit most…');
      await rankSights(cands, to, interests);
    }
    working(bot, 'Fitting the sights into your days…');
    dayLists = await chooseSights(cands, base, budgets, pace, [...towns, ...kept]);
    suggested = cands.length > 0;
    if (suggested && cands.length < minWanted) sparse = true;
  } else {
    // the traveller's own places: pinned days stay; the rest go to the closest day that has time
    towns.forEach(p => found.push({ p, day: null }));
    kept.forEach(k => found.push(k));
    working(bot, 'Measuring the roads between your places…');
    const M = (await roadMatrix([base, ...found.map(f => f.p)])).dur;
    const dwell = found.map(f => f.dwell || f.p._dwell || PLANNER.visitMinutes(f.p));
    dayLists = arrangeDays(M, dwell, budgets, found.map(f => f.day || null)).map(g => g.map(i => ({ p: found[i].p, dwell: dwell[i], user: !!found[i].user })));
  }

  S.plan.items = []; S.routes = {}; S.plan.days = days; S.plan.active = 1;
  dayLists.forEach((list, i) => list.forEach(({ p, dwell, user, note }) => { if (T.planAddPlace(p, i + 1, !!user)) decorateItem(p, dwell, { user, note }); }));
  const buckets = dayLists;
  T.replan();
  T.setTab('plan');
  const usedDays = buckets.map((b, i) => b.length ? i + 1 : 0).filter(Boolean);
  working(bot, 'Working out distances, times and costs…');
  await waitFor(() => usedDays.every(d => S.routes[d] && !S.routes[d].pending), 30000);

  working(bot, 'Finding photos of the places…');
  await Promise.race([T.ensureImages(), sleep(9000)]);   // photos still on their way appear on the map and cards as they arrive

  working(bot, 'Looking at stays and places to eat…');
  await Promise.race([Promise.all([T.loadCat('stay'), T.loadCat('food')].map(p => Promise.resolve(p).catch(() => null))), sleep(12000)]);   // a failed list must not fail the plan
  await waitFor(() => S.guide !== null && !S.reach?.loading, 6000);   // the guide's food tips and the nearest stations

  lastPlan = { from, to, days };
  S.bookCtx = { days, nights, missing, sparse, interests, pace, budgets };
  T.persist();
  // another town of the same name: say which one this is, and offer the other as one tap
  const altHtml = altDest ? `<p>Planned for <b>${esc(placeLabel(to))}</b>. Meant ${esc(placeLabel(altDest.place))}?</p>
    <div class="cb-btns"><button type="button" data-cb="ask" data-q="${esc('Switch to ' + placeLabel(altDest.place))}">Switch to ${esc(placeLabel(altDest.place))}</button></div>` : '';
  bot.set(`<p>Your trip is ready: <b>${esc(from.city || from.name)} → ${esc(to.city || to.name)}</b>, ${days} days and ${S.plan.items.length} places. Open any day to see what it covers.</p>${altHtml}${legNotes.map(n => `<p class="cb-warn">${esc(n)}</p>`).join('')}`);
  setChips(['Same trip, premium style', 'Suggest more sights', 'Petrol pumps on the way', 'Best time to visit ' + (to.city || to.name) + '?']);
  T.setTab('plan'); T.rerender();
  document.getElementById('content').scrollTop = 0;
  if (!legNotes.length && !altDest) closeChat();   // the sheet has done its job; the Trip Book takes over (unless it has something to say)
  T.storyGo('all');   // open on the overview; the traveller can start the map tour from the banner
}

/** Plan a trip from the trip-details form (the same flow as typing it). */
async function planTrip({ from, to, start, end, travelers, tier }) {
  if (busy) return;
  busy = true; openChat();
  const bot = say('<span class="spinner"></span>Planning…');
  const nights = Math.max(1, Math.min(9, Math.round((new Date(end) - new Date(start)) / 864e5) || 2));
  try { await executePlan({ from: null, to: to.city || to.name, fromObj: from, toObj: to, groups: [], places: [], nights, travelers, tier, start, type: 'plan' }, bot); }
  catch (e) { console.error(e); bot.set(`<p>Sorry, something went wrong: ${esc(e.message || e)}.</p>`); }
  finally { busy = false; }
}

/** The pace and interests chips in the Trip Book: plan the same trip again with them. */
function retuneVibe(kind, v) {
  if (!S.trip || busy) return;
  const c = S.bookCtx || {};
  let interests = (c.interests || []).slice(), pace = c.pace || 'balanced';
  if (kind === 'pace') pace = v; else interests = interests.includes(v) ? interests.filter(x => x !== v) : [...interests, v];
  busy = true; openChat();
  const bot = say('<span class="spinner"></span>Re-planning your days…');
  const trip = S.trip;
  replanUndoable('Days re-planned', () => executePlan({ ...sameTrip(trip), nights: T.nights(), travelers: trip.travelers, tier: trip.tier, start: trip.start, interests, pace }, bot))
    .catch(e => { console.error(e); bot.set(`<p>Sorry, something went wrong: ${esc(e.message || e)}.</p>`); })
    .finally(() => { busy = false; });
}
/** The open trip as a plan request, with the stops the traveller added or named (they survive a re-plan). */
const sameTrip = trip => ({ from: null, to: trip.to.city || trip.to.name, fromObj: trip.from, toObj: trip.to, groups: [], places: [], type: 'plan', regionChecked: true,
  keep: S.plan.items.filter(i => i.user && i.place).map(i => ({ p: { ...i.place, key: i.key }, day: i.day, dwell: i.dwell })) });

/** "Same trip, premium style", "for 4 travellers", "add a day". Travellers, style and dates change the trip and its
    cost, never the sights; only a change in days, pace or interests (or "re-plan") plans the days again. */
async function retune(it, text, bot) {
  if (!S.trip) return bot.set('<p>Tell me where you are going first, then I can change the plan.</p>');
  const t = text.toLowerCase(), trip = S.trip, ctx = S.bookCtx || {};
  let nights = T.nights();
  if (/(add|one more|another|extra) (a )?(day|night)/.test(t)) nights = Math.min(9, nights + 1);
  else if (/(remove|drop|one less) (a )?(day|night)/.test(t)) nights = Math.max(1, nights - 1);
  else if (it.nights != null) nights = it.nights;
  const pace = it.pace || ctx.pace || 'balanced', interests = it.interests?.length ? it.interests : ctx.interests || [];
  const replan = nights !== T.nights() || pace !== (ctx.pace || 'balanced') || !!it.interests?.length || /\bre-?plan\b/.test(t);
  const travelers = it.travelers ?? trip.travelers, tier = it.tier ?? trip.tier, start = it.start || trip.start;
  if (replan) return replanUndoable('Trip re-planned', () => executePlan({ ...sameTrip(trip), nights, travelers, tier, start, interests, pace }, bot));
  // the same days and stops: only the trip's details (and so its cost) change
  const snap = typeof T.undoSnapshot === 'function' ? T.undoSnapshot() : null;
  setTripDetails({ travelers, tier, start });
  if (typeof T.undoable === 'function') T.undoable('Trip updated', () => {}, snap || undefined);
  const said = [it.travelers != null && `${travelers} traveller${travelers > 1 ? 's' : ''}`, it.tier != null && `${T.tierName ? T.tierName(tier) : tier} style`,
    it.start && `starting ${start}`].filter(Boolean).join(', ');
  bot.set(`<p>Updated the trip${said ? ` to <b>${esc(said)}</b>` : ''}. Your days and stops stay as they are.</p>`);
  doCost(say(''));
}
/** Set travellers, style and dates through the trip form, so the app recomputes the trip without touching the plan. */
function setTripDetails({ travelers, tier, start }) {
  const n = T.nights(), set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = String(v); };
  set('travelers', travelers); set('tier', tier);
  if (start) { set('startDate', start); set('endDate', addDays(start, n)); }
  const el = document.getElementById('tier');
  if (el && typeof el.dispatchEvent === 'function' && typeof Event === 'function') el.dispatchEvent(new Event('change'));
  else if (S.trip) { Object.assign(S.trip, { travelers, tier, ...(start ? { start, end: addDays(start, n) } : {}) }); T.persist?.(); T.rerender?.(); }
}

/** Change the plan with an Undo offer when the app has one (TPVM.undoable: snapshot, change, an 8-second Undo toast). */
const undoable = (label, fn) => (typeof T.undoable === 'function' ? T.undoable(label, fn) : fn());
/** Re-plan the same trip with an Undo offer: the snapshot is taken before the (asynchronous) re-plan, so Undo
    restores the plan, the dates, the style and the travellers together. */
async function replanUndoable(label, run) {
  const snap = S.trip && typeof T.undoSnapshot === 'function' ? T.undoSnapshot() : null, id = S.tripId;
  await run();
  if (!snap || typeof T.undoable !== 'function' || !S.trip || S.tripId !== id) return;
  T.undoable(label, () => {}, snap);
}

function doReset(bot) {
  if (!S.plan.items.length) { setChips(EXAMPLES); return bot.set('<p>The itinerary is already empty. Tell me about your next trip whenever you are ready.</p>'); }
  undoable('Itinerary cleared', () => { S.plan.items = []; S.routes = {}; T.replan(); });
  bot.set('<p>Cleared the itinerary. Tell me about your next trip whenever you are ready.</p>');
  setChips(EXAMPLES);
}

function doCost(bot) {
  if (!S.trip) return bot.set('<p>Tell me where you are going first, and I will work out the cost.</p>');
  const b = T.calcBudget(), n = T.nights();
  bot.set(`<div class="cb"><div class="cb-route"><b>${esc(S.trip.from.city || S.trip.from.name)} → ${esc(S.trip.to.city || S.trip.to.name)}</b><span>${n} night${n > 1 ? 's' : ''} · ${S.trip.travelers} traveller${S.trip.travelers > 1 ? 's' : ''}</span></div>
    <div class="cb-rows">${b.rows.map(r => `<div><span>${r.k}${r.sub ? ` <span class="cb-mut">· ${esc(r.sub)}</span>` : ''}</span><b>${range(r.lo, r.hi)}</b></div>`).join('')}<div class="cb-tot"><span>Total, all taxes included</span><b>${range(b.lo, b.hi)}</b></div></div>
    <p class="cb-hint">About ${money(b.tax)} is taxes, fees, fuel and tolls. Change travellers, dates or style (budget, comfort, premium) from the trip pill at the top, or tell me, e.g. “same trip, premium style”. Estimates only.</p></div>`);
}

async function doAlong(it, text, bot) {
  if (!S.reach?.coords?.length) return bot.set('<p>I need a road route first. Tell me where you are travelling from and to.</p>');
  const topic = (it.topic && SEARCH_TOPICS.find(t => t.id === it.topic)) || topicOf(text);
  if (!topic) return bot.set('<p>What should I look for along the way? For example fuel, food, ATMs, hospitals, toilets, EV charging or car repair.</p>');
  working(bot, `Searching the whole route for ${esc(topic.label.toLowerCase())}…`);
  T.setTab('along');
  await T.runAlong({ topic: topic.id });
  const list = S.along.places.slice().sort((a, b) => a.along - b.along);
  if (!list.length) return bot.set(`<p>I couldn't find ${esc(topic.label.toLowerCase())} within a few km of the road. Try another topic.</p>`);
  const pick = list.filter((p, i) => i === 0 || p.along - list[i - 1].along > 8).slice(0, 7);
  bot.set(`<p>Found <b>${list.length}</b> ${esc(topic.label.toLowerCase())} stops along ${esc(S.trip.from.city || S.trip.from.name)} → ${esc(S.trip.to.city || S.trip.to.name)}. Spread along the road:</p>
    <ul class="cb-list">${pick.map(p => `<li><b>${esc(p.name)}</b> <span class="cb-mut">· ${p.along < .5 ? 'at the start' : fmtKm(p.along) + ' from ' + esc(S.trip.from.city || S.trip.from.name)} · ${fmtKm(p.off)} off route</span></li>`).join('')}</ul>
    <p class="cb-hint">${S.along.note ? esc(S.along.note) + ' ' : ''}All of them are pinned on the map.</p>
    <div class="cb-btns"><button type="button" data-cb="along">${ico('route', 'xs')}Open “On the way”</button></div>`);
}

/** The places to list for "pharmacy near the hotel": nearest first, rows with no name of their own ("Pharmacy") within
    100 m of another collapsed into one, named places preferred, at most `n`. */
function nearbyList(places, topic, n = 6) {
  const generic = p => {
    const nm = String(p.name || '').trim().toLowerCase(), t = p.tags || {};
    return !nm || (!t.name && !t['name:en'] && !!p.tags) || nm === String(topic?.label || '').toLowerCase() || (topic?.terms || []).includes(nm) || (topic?.terms || []).includes(nm.replace(/s$/, ''));
  };
  const d = p => (Number.isFinite(p.dist) ? p.dist : Infinity);
  const sorted = (places || []).slice().sort((a, b) => d(a) - d(b));
  const named = sorted.filter(p => !generic(p)), plain = [];
  // a nameless row within 100 m of a named one or of another nameless one is the same place mapped twice
  for (const p of sorted.filter(generic)) if (!named.concat(plain).some(k => hav(k, p) <= 0.1)) plain.push(p);
  return named.slice(0, n).concat(plain.slice(0, Math.max(0, n - named.length))).sort((a, b) => d(a) - d(b));
}

async function doNearby(it, text, bot) {
  const topic = (it.topic && SEARCH_TOPICS.find(t => t.id === it.topic)) || topicOf(text);
  if (!topic) return bot.set('<p>What should I look for? For example a pharmacy, ATM, cafe or petrol pump.</p>');
  working(bot, `Looking for ${esc(topic.label.toLowerCase())} near ${esc(S.trip.to.city || S.trip.to.name)}…`);
  T.searchUI(topic.label);
  await waitFor(() => S.search.done && S.search.q.toLowerCase() === topic.label.toLowerCase(), 50000);
  const list = nearbyList(S.search.places, topic);
  if (!list.length) return bot.set(`<p>I couldn't find ${esc(topic.label.toLowerCase())} near ${esc(S.trip.to.city || S.trip.to.name)}.</p>`);
  bot.set(`<p>Nearest <b>${esc(topic.label.toLowerCase())}</b> to ${esc(S.base.name)}:</p><ul class="cb-list">${list.map(p => `<li><b>${esc(p.name)}</b> <span class="cb-mut">· ${p.approx ? '≈ ' : ''}${fmtKm(p.dist)} · ${fmtMin(p.dur)} by car</span></li>`).join('')}</ul>
    <div class="cb-btns"><button type="button" data-cb="search">${ico('search', 'xs')}Open results</button></div>`);
}

async function doAdd(text, bot) {
  if (!S.trip) return bot.set('<p>Plan a trip first, then I can add places to it.</p>');
  const m = text.match(/^\s*add\s+(.+?)(?:\s+(?:to|on|in)\s+day\s*(\d+))?\s*$/i);
  const names = splitList(m ? m[1] : text.replace(/^\s*add\s+/i, ''));
  if (!names.length) return bot.set('<p>Which place should I add? For example “add Jantar Mantar to day 2”.</p>');
  const day = Math.min(S.plan.days, Math.max(1, +(m?.[2]) || S.plan.active || 1));
  const added = [], missing = [];
  for (const n of names) {
    working(bot, `Locating ${esc(n)}…`);
    let p = null; try { p = await resolveStop(n, S.trip.to); } catch { /* not found */ }
    if (p && T.planAddPlace(p, day, true)) { decorateItem(p, null, { user: true }); added.push(p); } else missing.push(n);
  }
  T.replan();
  await waitFor(() => S.routes[day] && !S.routes[day].pending, 20000);
  const r = S.routes[day];
  bot.set(`${added.length ? `<p>Added ${added.map(p => `<b>${esc(p.name)}</b>`).join(', ')} to <b>Day ${day}</b>.${r ? ` Day ${day} is now ${fmtKm(r.dist)} · ${fmtMin(r.dur)} of driving.` : ''}</p>` : ''}${missing.length ? `<p class="cb-warn">Couldn't find: ${missing.map(esc).join(', ')}.</p>` : ''}
    <div class="cb-btns"><button type="button" data-cb="plan">${ico('pin', 'xs')}Show itinerary</button></div>`);
}

/** Fill days that have nothing planned with the nearest notable sights that are not in the plan yet. */
async function doSuggest(bot) {
  if (!S.trip) return bot.set('<p>Tell me where you are going first.</p>');
  const all = Array.from({ length: S.plan.days }, (_, i) => i + 1), count = d => S.plan.items.filter(i => i.day === d).length;
  let open = all.filter(d => !count(d));
  // every day has something: top up the lightest day instead
  const topUp = !open.length;
  if (topUp) open = [all.slice().sort((a, b) => count(a) - count(b) || a - b)[0]];
  working(bot, 'Finding nearby sights…');
  await waitFor(() => !S.loading.see && S.places.see, 50000);
  const have = S.plan.items.map(i => i.place);
  const pool = (S.places.see || []).filter(p => p.dist <= 15 && !have.some(h => hav(h, p) < 0.1))
    .sort((a, b) => (b.notable - a.notable) || (a.dist - b.dist));
  if (!pool.length) return bot.set('<p>I could not find more sights nearby. Try “add” with a specific place name.</p>');
  const added = [];
  const per = topUp ? 2 : 3;
  undoable(topUp ? `Sights added to Day ${open[0]}` : 'Open days filled', () => {
    open.forEach((d, i) => pool.slice(i * per, i * per + per).forEach(p => { if (T.planAddPlace(p, d)) { decorateItem(p); added.push(p.name); } }));
    open.forEach(d => T.optimiseDay(d));
    T.replan();
  });
  await waitFor(() => open.every(d => !S.plan.items.some(x => x.day === d) || (S.routes[d] && !S.routes[d].pending)), 25000);
  fitPlan();
  bot.set(`<p>${topUp ? `Every day had something, so I added to the lightest one, <b>Day ${open[0]}</b>` : `Filled ${open.length === 1 ? 'Day ' + open[0] : 'the open days'}`}: ${added.map(n => `<b>${esc(n)}</b>`).join(', ')}.</p><p class="cb-hint">These are the closest notable places not in the plan yet, so check they suit you.</p>
    <div class="cb-btns"><button type="button" data-cb="plan">${ico('pin', 'xs')}Show itinerary</button><button type="button" data-cb="cost">${ico('wallet', 'xs')}Update the cost</button></div>`);
}

async function doOptimise(bot) {
  if (!S.plan.items.length) return bot.set('<p>There is nothing in the itinerary to re-order yet.</p>');
  undoable('Stops re-ordered', () => { for (let d = 1; d <= S.plan.days; d++) T.optimiseDay(d); T.replan(); });
  await waitFor(() => Array.from({ length: S.plan.days }, (_, i) => i + 1).every(d => !S.plan.items.some(x => x.day === d) || (S.routes[d] && !S.routes[d].pending)), 25000);
  const tot = Object.values(S.routes).reduce((s, r) => s + (r.dist || 0), 0);
  bot.set(`<p>Re-ordered each day for the shortest drive from your stay and back. Total driving is now about <b>${fmtKm(tot)}</b>.</p><div class="cb-btns"><button type="button" data-cb="plan">${ico('pin', 'xs')}Show itinerary</button></div>`);
}

/* ============================== travel questions (Wikivoyage, optionally summarised by the AI) ============================== */
const SECTION_KEYS = [
  [/best time|when to (?:visit|go)|weather|climate|season|monsoon|summer|winter|rain/i, ['understand', 'climate'], 'Climate|Weather|When to visit|Climate and weather|Seasons?'],
  [/\b(eat|food|restaurant|dish|veg|cuisine|breakfast|lunch|dinner|street food)\b/i, ['eat']],
  [/\b(drink|bar|nightlife|alcohol|pub)\b/i, ['drink']],
  [/\b(buy|shop|shopping|souvenir|market|bazaar|bargain)\b/i, ['buy']],
  [/get around|local transport|metro|auto|rickshaw|taxi|within the city/i, ['get around']],
  [/\b(reach|get in|how to get|flight|train|airport|station|by road)\b/i, ['get in']],
  [/\b(safe|safety|scam|danger|security)\b/i, ['stay safe']],
  [/\b(sleep|stay|hotel|hostel|where to stay|accommodation)\b/i, ['sleep']],
  [/\b(see|visit|sights|attractions|things to|do)\b/i, ['see', 'do']],
];
/** The text under one sub-heading (like "Climate") inside a guide section. */
const subsection = (text, names) => {
  const m = new RegExp('^=+\\s*(?:' + names + ')\\s*=+\\s*$', 'im').exec(text || '');
  if (!m) return '';
  const rest = text.slice(m.index + m[0].length), n = rest.search(/^=+\s*[^=\n]+\s*=+\s*$/m);
  return (n >= 0 ? rest.slice(0, n) : rest).trim();
};
const tidyGuide = (txt, max) => { let t = String(txt || '').replace(/^=+\s*(.*?)\s*=+$/gm, '$1:').replace(/\n{3,}/g, '\n\n').trim(); if (t.length > max) t = t.slice(0, max).replace(/\s\S*$/, '') + '…'; return t; };

const QSTOP = new Set(['what', 'is', 'the', 'an', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'are', 'can', 'you', 'my', 'best', 'when', 'where', 'how', 'which', 'should', 'does', 'it', 'there', 'about', 'visit', 'going', 'trip', 'travel', 'tell', 'please', 'any', 'good', 'time', 'place', 'places', 'worth', 'recommend', 'have', 'has', 'had', 'get', 'around', 'here', 'will', 'would', 'could', 'much', 'many', 'there', 'near', 'nearby']);
const SYN = [
  [/best time|when to|season|weather|climate|monsoon|rain|summer|winter/i, ['season', 'month', 'climate', 'weather', 'summer', 'winter', 'monsoon', 'rain', 'temperature', 'festival', 'snow']],
  [/\b(eat|food|restaurant|dish|veg|cuisine|breakfast|lunch|dinner)\b/i, ['eat', 'food', 'restaurant', 'cuisine', 'dish', 'vegetarian', 'thali', 'sweet', 'street']],
  [/\b(safe|safety|scam|danger|crime|women|solo)\b/i, ['safe', 'scam', 'crime', 'danger', 'police', 'harass', 'theft', 'caution', 'tout']],
  [/get around|local transport|metro|rickshaw|taxi|auto\b/i, ['auto', 'rickshaw', 'taxi', 'bus', 'metro', 'cab', 'local', 'ride']],
  [/\b(stay|hotel|hostel|sleep|accommodation)\b/i, ['hotel', 'hostel', 'stay', 'guest', 'lodge', 'budget', 'price']],
  [/\b(shop|buy|souvenir|market|bazaar)\b/i, ['buy', 'shop', 'market', 'bazaar', 'souvenir', 'handicraft']],
  [/\b(reach|get in|how to get|flight|train|airport|station)\b/i, ['flight', 'train', 'airport', 'station', 'bus', 'road', 'reach']],
];
/** The sentences in the guide that best match the question: real text, never generated. */
function bestSentences(g, question, k = 3, city = '') {
  const cityWords = new Set(tokens(city));   // the city name is in nearly every sentence, so it says nothing about relevance
  const lead = String(g.intro || '').slice(0, 260).toLowerCase();   // the guide's opening sentence names the place (Ooty, Ootacamund…)
  const q = tokens(question).filter(w => !QSTOP.has(w) && !cityWords.has(w) && !lead.includes(w));
  const extra = (SYN.find(([re]) => re.test(question)) || [null, []])[1];
  const prior = (SECTION_KEYS.find(([re]) => re.test(question)) || [null, []])[1];
  const sentences = [];
  const add = (sec, txt) => String(txt || '').replace(/^=+.*=+$/gm, ' ').split(/(?<=[.!?])\s+(?=[A-Z0-9])/).forEach(x => {
    x = x.replace(/\s+/g, ' ').trim();
    if (x.length > 25 && x.length < 420) sentences.push({ s: x, sec });
  });
  add('intro', g.intro);
  Object.entries(g.sections).forEach(([sec, txt]) => add(sec, txt));
  // words found in a large share of the sentences (usually the place name itself) say nothing about relevance
  const common = new Set(q.filter(w => sentences.filter(x => x.s.toLowerCase().includes(w)).length > Math.max(4, sentences.length * 0.2)));
  return sentences.map(x => {
    const low = x.s.toLowerCase();
    let sc = 0;
    q.forEach(w => { if (!common.has(w) && low.includes(w)) sc += 2; });
    extra.forEach(w => { if (low.includes(w)) sc += 1; });
    if (sc && prior.includes(x.sec)) sc += 0.5;
    return { ...x, sc };
  }).filter(x => x.sc >= 2).sort((a, b) => b.sc - a.sc).slice(0, k);
}

async function doQuestion(text, bot) {
  const tripCity = S.trip?.to ? (S.trip.to.city || S.trip.to.name) : null;
  const hitsHtml = hits => hits.map(h => `<p><a href="${esc(h.url)}" target="_blank" rel="noopener"><b>${esc(h.title)}</b></a><br><span class="cb-mut">${stripTags(h.snippet)}…</span></p>`).join('');
  // "how do I get around Ooty?" during a Jaipur trip is about Ooty: use the guide of the place the question names
  const asked = questionPlace(text);
  const same = asked && tripCity && [tripCity, S.trip.to.name, typedDest].some(x => x && normName(x) === normName(asked));
  let city = tripCity, g = null;
  if (asked && !same) {
    working(bot, `Reading the ${esc(asked)} travel guide…`);
    try { g = await Promise.race([API.guide(ALIAS[asked.toLowerCase()] || asked), sleep(15000).then(() => null)]); } catch { g = null; }
    if (g) city = asked;
  }
  if (!g && (!tripCity || (asked && !same))) {
    working(bot, 'Searching the travel guides…');
    const hits = await API.wikiSearch('wikivoyage', text, 3).catch(() => []);
    return bot.set(hits.length ? `<p>Here is what the travel guides say:</p>${hitsHtml(hits)}${tripCity ? '' : '<p class="cb-hint">Tell me where you are going and I can be more specific.</p>'}` : '<p>Tell me where you are going and I will look up the travel guide for it.</p>');
  }
  if (!g) {
    working(bot, `Reading the ${esc(city)} travel guide…`);
    await waitFor(() => S.guide !== null, 15000);
    g = S.guide;
  }
  if (!g) {
    const hits = await API.wikiSearch('wikivoyage', `${text} ${city}`, 3).catch(() => []);
    return bot.set(hits.length ? hitsHtml(hits) : `<p>I couldn't find a travel guide for ${esc(city)}.</p>`);
  }
  const link = `<p class="cb-hint">Source: <a href="${esc(g.url)}" target="_blank" rel="noopener">Wikivoyage</a> (CC BY-SA). I quote the guide; I don't guess.</p>`;
  const found = bestSentences(g, text, 3, city === tripCity ? `${city} ${S.trip.to.name} ${typedDest}` : `${city} ${ALIAS[city.toLowerCase()] || ''}`);
  if (!found.length) {
    const web = `https://www.google.com/search?q=${encodeURIComponent(`${text} ${city}`)}`;
    return bot.set(`<p>The ${esc(city)} travel guide doesn't say anything specific about that.</p><p class="cb-hint"><a href="${web}" target="_blank" rel="noopener">Search the web for it</a> or check a local source.</p>`);
  }
  const quote = found.map(f => f.s).join(' ');
  let summary = null;
  if (AI.state === 'ready') {
    working(bot, 'Summarising…');
    try { summary = await aiSummarise(text, found.map(f => f.s)); } catch (e) { console.warn('AI summary skipped:', e.message); }
  }
  bot.set(`${summary ? `<p>${esc(summary)}</p><p class="cb-hint">AI summary of the guide text below.</p>` : `<p>From the <b>${esc(city)}</b> travel guide:</p>`}<div class="cb-quote">${esc(quote)}</div>${link}`);
}
const stripTags = h => esc(new DOMParser().parseFromString(String(h), 'text/html').body.textContent);

/* ============================== optional on-device AI (WebLLM) ============================== */
const AI = { engine: null, state: 'off', id: '' };
const MODELS = {
  light: ['Qwen2.5-0.5B-Instruct-q4f16_1-MLC', 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC'],
  better: ['Qwen2.5-1.5B-Instruct-q4f16_1-MLC', 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC'],
};
const WEBLLM = 'https://esm.run/@mlc-ai/web-llm@0.2.89';   // checked: same Qwen2.5 model ids in its prebuilt config
const aiMsg = (m, pct) => {
  $('#aiMsg').textContent = m;
  const wrap = $('#aiBarWrap'); wrap.hidden = pct == null; if (pct != null) $('#aiBar').style.width = Math.round(pct * 100) + '%';
};
function setMode() {
  ui.mode.textContent = AI.state === 'ready' ? `On-device AI · ${AI.id.replace(/-Instruct.*/, '').replace('Qwen', 'Qwen ')}` : 'Instant mode · no download needed';
  $('#aiLoad').textContent = AI.state === 'ready' ? 'Turn off' : AI.state === 'loading' ? 'Loading…' : 'Download & enable';
  $('#aiLoad').disabled = AI.state === 'loading';
}

async function aiEnable(size) {
  if (AI.state !== 'off') return;
  AI.state = 'loading'; setMode(); ui.cfg.hidden = false;
  try {
    if (!navigator.gpu) throw new Error('This browser has no WebGPU, which the on-device AI needs. Instant mode still works. A recent Chrome or Edge on a laptop or desktop is best.');
    aiMsg('Loading the AI library…', 0);
    const webllm = await import(WEBLLM);
    const available = new Set(webllm.prebuiltAppConfig.model_list.map(m => m.model_id));
    const ids = (MODELS[size] || MODELS.light).filter(i => available.has(i));
    if (!ids.length) throw new Error('That model is not offered by this version of the AI library.');
    let lastErr;
    for (const id of ids) {
      try {
        AI.engine = await webllm.CreateMLCEngine(id, { initProgressCallback: r => aiMsg(r.text || 'Downloading the model…', r.progress ?? 0) });
        AI.id = id; AI.state = 'ready'; lastErr = null; break;
      } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    try { localStorage.setItem('tpvm.ai', size); } catch { /* ignore */ }
    aiMsg('Ready. The model is cached in your browser; it will load faster next time.', null);
    say('<p>On-device AI is on. I can now handle messier wording and summarise travel-guide answers. Everything still runs in your browser.</p>');
  } catch (e) {
    AI.state = 'off'; AI.engine = null;
    aiMsg(e.message || String(e), null);
  }
  setMode();
}
async function aiDisable() {
  try { await AI.engine?.unload(); } catch { /* ignore */ }
  AI.engine = null; AI.state = 'off'; try { localStorage.removeItem('tpvm.ai'); } catch { /* ignore */ }
  aiMsg('Turned off. Instant mode is active.', null); setMode();
}

const AI_SYSTEM = `You are the language front-end of an Indian trip planner. Convert the traveller's message into ONE JSON object and output JSON only.
Fields:
"intent": "plan" (wants a trip, itinerary or route), "cost" (asks what the current trip costs), "along" (wants fuel/food/ATM etc. on the way), "nearby" (wants something near the destination), "add" (wants to add a place), "question" (general travel question) or "other".
"from": starting city or null. "to": destination city or town or null.
"nights": integer or null (3 days = 2 nights). "travelers": integer or null. "style": "budget", "comfort", "premium" or null.
"start_date": "YYYY-MM-DD" or null.
"places": specific places or attractions to visit (never the origin or destination city).
"days": [{"day": 1, "places": ["..."]}] only if the traveller grouped places by day, else [].
"topic": for along/nearby one of fuel, food, cafe, atm, medical, pharmacy, hotel, ev, toilet, repair, sight, else null.
Use standard Indian city names (Bengaluru, Mumbai, Kolkata, Chennai, Kochi, Varanasi). Never invent places the traveller did not mention.
Example: "3 days in Jaipur from Delhi, see Amber Fort and Hawa Mahal" -> {"intent":"plan","from":"Delhi","to":"Jaipur","nights":2,"travelers":null,"style":null,"start_date":null,"places":["Amber Fort","Hawa Mahal"],"days":[],"topic":null}
Example: "any petrol pump on the way?" -> {"intent":"along","from":null,"to":null,"nights":null,"travelers":null,"style":null,"start_date":null,"places":[],"days":[],"topic":"fuel"}`;

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('AI timed out')), ms))]);
async function aiParse(text) {
  const req = { messages: [{ role: 'system', content: AI_SYSTEM }, { role: 'user', content: text }], temperature: 0, max_tokens: 380 };
  let res;
  try { res = await withTimeout(AI.engine.chat.completions.create({ ...req, response_format: { type: 'json_object' } }), 45000); }
  catch (e) { if (/timed out/.test(e.message)) throw e; res = await withTimeout(AI.engine.chat.completions.create(req), 45000); }
  const raw = res.choices?.[0]?.message?.content || '';
  const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  const str = v => (typeof v === 'string' && clean(v) && !/^(null|none|n\/a)$/i.test(clean(v)) ? clean(v) : null);
  const num = v => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : null);
  const list = a => (Array.isArray(a) ? a.map(str).filter(Boolean) : []);
  const style = str(j.style)?.toLowerCase();
  return {
    intent: str(j.intent)?.toLowerCase(), from: str(j.from), to: str(j.to), nights: num(j.nights), travelers: num(j.travelers),
    tier: style === 'budget' ? 0.6 : style === 'premium' ? 2 : style === 'comfort' ? 1 : null,
    start: /^\d{4}-\d{2}-\d{2}$/.test(str(j.start_date) || '') ? j.start_date : null,
    places: list(j.places), topic: str(j.topic)?.toLowerCase() || null,
    groups: Array.isArray(j.days) ? j.days.map(d => ({ day: num(d?.day), places: list(d?.places) })).filter(d => d.day && d.places.length) : [],
  };
}
const MONTH_RE = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi;
/** An AI answer is only shown if every number, month and mid-sentence name in it appears in the source sentences. */
function verified(answer, facts) {
  const src = facts.toLowerCase();
  const nums = answer.match(/\d[\d,.]*/g) || [], months = answer.match(MONTH_RE) || [];
  const names = (answer.replace(/(^|[.!?]\s+)[A-Z]\w*/g, '$1').match(/\b[A-Z][a-z]{3,}\b/g) || []);
  return [...nums, ...months, ...names].every(w => src.includes(w.toLowerCase().replace(/[,.]$/, '')));
}
async function aiSummarise(question, sentences) {
  const facts = sentences.map(x => '- ' + x).join('\n');
  const res = await withTimeout(AI.engine.chat.completions.create({
    messages: [
      { role: 'system', content: 'Answer the question in at most two short sentences using ONLY the facts provided. Stay as close to the wording of the facts as you can. Do not call anything "the best" unless the facts say so. Do not add any number, month, price or place name that is not in the facts, and never mention "the facts". If the facts do not answer the question, reply exactly: NONE' },
      { role: 'user', content: `Facts:\n${facts}\n\nQuestion: ${question}` },
    ],
    temperature: 0, max_tokens: 120,
  }), 45000);
  const out = clean((res.choices?.[0]?.message?.content || '').replace(/,?\s*(?:as|according to|based on)\s+(?:mentioned|stated|per|in)?\s*(?:in\s+)?the\s+(?:facts|text|context|guide)\b[^.]*/gi, ''));
  if (!out || /^none\b/i.test(out) || !verified(out, facts)) return null;
  return out;
}

/* ============================== boot ============================== */
buildUI();
setMode();
T.rerender();   // the Trip Book and home screen live in brief.js, which loads after app.js
window.TPVMAssistant = { parse, classify, ALIAS, guideSights, planTrip, onTripChanged };
// pure helpers, for tests/run.mjs
window.TPVMAssistant._test = { parse, classify, parseRoute, parseChain, parseDate, parseDateRange, parseNumbers, parseVibe, bareTopic, questionPlace, groundTier, validFutureDate, dayBudgets, splitList, routeLike, chooseSights, arrangeDays, wikiTitleOf, pageViews,
  packSights, candidateList, rankSights, matchWikiTitles, displayName, roadMatrix, regionFor, rankRegionPlaces, regionAnswer, vibeRest, handle,
  resolvePlace, beachTowns, beachQuota, viewsFor, PV_WAIT, sightPenalty, nearbyList, onTripChanged, state: () => ({ pending, pendingPick, pendingRegion, altDest }) };
})();
