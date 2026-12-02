/* The start page and the trip, one page at a time.

   Start page  one question ("Where to next?"), examples, and ideas pulled from the local India data.
   The trip     a rail of steps beside the panel, and one focused page for each step. The map follows the page:
                 Overview        the whole trip on one screen: how you get there, where you stay, what each day covers
                 Getting there   every way to travel, with a recommendation; tap one to choose it
                 Where to stay   budget, comfort and premium picks with pros, cons and review links; "Use as my base"
                 Day 1 … Day N   what the day covers in words, then each stop in order with clock times, opening hours
                                 and the travel between them; holidays on that date; a note when the day runs late
                 What to eat     dishes to try and where to eat near your base
                 Good to know    weather for your dates, best months to visit, air quality, the guide's tips, emergency numbers
                 Cost            all-in estimate that follows every choice above
   A slim ledger keeps the running total in view. Choices feed back into the plan: the map shows the chosen way of
   travelling, the cost uses it, and "Use as my base" re-measures every distance from the chosen stay. */
const Brief = (() => {
  const T = window.TPVM;
  const { S, ico, esc, fmtKm, fmtMin, range, money, hav } = T;
  const enc = encodeURIComponent;
  const TIERS = [['budget', .6], ['comfort', 1], ['premium', 2]];
  const INTERESTS = [['heritage', 'Heritage'], ['spiritual', 'Spiritual'], ['nature', 'Nature'], ['beaches', 'Beaches'], ['museums', 'Museums']];
  const PACES = [['relaxed', 'Relaxed'], ['balanced', 'Balanced'], ['packed', 'Packed']];

  const styleName = t => (TIERS.find(x => x[1] === t) || TIERS[1])[0];
  const kindName = s => String(s || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
  const hhmm = min => { const m = Math.max(0, Math.round(min)); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const cityOf = p => p.city || p.name;
  // the day count always comes from the plan (kept equal to the trip's dates), never from when the plan was first built
  const ctx = () => ({ missing: [], sparse: false, interests: [], pace: 'balanced', ...(S.bookCtx || {}), days: S.plan.days, nights: T.nights() });
  const colorOf = d => DAY_COLORS[(d - 1) % DAY_COLORS.length];
  const dayItems = d => S.plan.items.filter(i => i.day === d);
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* ================================================================== start page */
  const IDEAS = ['Jaipur', 'Udaipur', 'Varanasi', 'Rishikesh', 'Hampi', 'Munnar', 'Darjeeling', 'Pandharpur', 'Ratnagiri', 'Amritsar', 'Jaisalmer', 'Mysuru'];
  let ideas = null, ideasLoading = false;
  async function loadIdeas() {
    if (ideas || ideasLoading) return;
    ideasLoading = true;
    try {
      if (typeof PACK === 'undefined' || !(await PACK.ready())) { ideas = []; return; }
      const rows = await Promise.all(IDEAS.map(n => PACK.searchTowns(n, 3).then(r => r.find(x => x.exact && x.state) || null).catch(() => null)));
      ideas = rows.filter(Boolean).sort((a, b) => (b.img ? 1 : 0) - (a.img ? 1 : 0)).slice(0, 8);
    } finally { ideasLoading = false; if (!S.trip) T.rerender(); }
  }

  function home() {
    loadIdeas();
    const cards = ideas === null
      ? Array.from({ length: 8 }, () => '<div class="idea skel"></div>').join('')
      : ideas.map(r => { const img = T.httpUrl(r.img); return `<button type="button" class="idea" data-cb="ask" data-q="3 days in ${esc(r.name)}">
          <span class="idea-ph">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>
          <span class="idea-tx"><b>${esc(r.name)}</b><small>${esc(r.state)}</small></span></button>`; }).join('');
    const mine = T.savedTrips();
    return `<div class="home">
      <section class="hm-hero">
        <p class="eyebrow">Trip planning, without the mess</p>
        <h1>Where to next?</h1>
        <p class="lede">Say it the way you would to a friend. We work out how to get there, where to stay, what to see each day, what to eat and what it all costs, and lay it out on one map.</p>
        <form class="hm-form" data-ask>
          <input name="q" placeholder="3 days in Jaipur from Delhi, for 2" autocomplete="off" aria-label="Describe your trip">
          <button type="submit">Plan it ${ico('send', 'xs')}</button>
        </form>
        <div class="hm-ex">
          <button type="button" data-cb="ask" data-q="Mumbai to Ratnagiri, 3 days, budget">Mumbai to Ratnagiri, 3 days, budget</button>
          <button type="button" data-cb="ask" data-q="Kalyan to Pandharpur, 2 nights">Kalyan to Pandharpur, 2 nights</button>
          <button type="button" data-cb="ask" data-q="Delhi to Jaipur, 3 days for 2">Delhi to Jaipur, 3 days for 2</button>
        </div>
      </section>
      <section class="hm-ideas"><h6>Or start from an idea</h6><div class="ideas">${cards}</div></section>
      ${mine ? `<section class="hm-trips"><h6>Your trips</h6>${mine}</section>` : ''}
      <section class="hm-how">
        <div><i>1</i><b>Tell us</b><span>Places, days, who is going, your budget. Misspellings are fine.</span></div>
        <div><i>2</i><b>See it day by day</b><span>Every day says which places it covers, in order, with the travel between them.</span></div>
        <div><i>3</i><b>Shape it</b><span>Set the pace and interests, swap stops, pick your stay. The cost follows.</span></div>
      </section>
      <p class="hm-fine">Honest by design: every price is labelled an estimate, places come from OpenStreetMap, Wikipedia and Wikivoyage, and nothing needs an account.</p>
    </div>`;
  }

  /* ================================================================== getting there */
  const MODE_TEXT = {
    flight: ['Fastest over long distances', 'Airport transfers, check-in and fares that swing with the booking date'],
    train: ['Cheap and comfortable, and an overnight train saves a hotel night', 'Fixed timetable: book early on IRCTC; allow for the station-to-hotel ride'],
    bus: ['Cheapest, with frequent departures', 'Slowest option; comfort varies by operator'],
    cab: ['Door to door, stop where you like, and the fare is shared by up to four', 'Costly per person when travelling alone; long hours at the wheel'],
    self: ['Freedom to reach sights outside the city', 'Fuel, tolls and parking, a long drive each way, and the car to return'],
  };
  const MODE_LINKS = { flight: 'flightExtra', train: 'train', bus: 'bus', cab: 'cab', self: 'rent' };

  /** The mode with the lowest "price plus the value of your time", with a short reason (js/app.js). */
  const recommend = modes => T.recommendMode(modes);

  /* ---- where you arrive: the nearest railway stations, bus stations and bus stops ---- */
  const TCOLOR = { 'railway station': '#4f46e5', 'bus station': '#0d9488', 'bus stop': '#0891b2', airport: '#475569' };
  const stKey = a => `st:${a.sub}:${a.name}`;
  /** Getting from a station or airport to the centre, in plain terms: an auto-rickshaw ride for a station, a cab for an airport. */
  function rideBits(km, sub) {
    const road = km * 1.35;
    if (sub === 'airport') { const [b, k] = S.region.ride.cab; return `about ${fmtMin(Math.max(10, road / 38 * 60))} by cab, ${money(T.priceOf('ride', b + k * road).total)}`; }
    const [b, k] = S.region.ride.auto;
    return `about ${fmtMin(Math.max(4, road / 22 * 60))} by auto, ${money(T.priceOf('ride', b + k * road).total)}`;
  }
  const dirLink = (a, from) => `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${a.lat},${a.lon}`;
  /** The nearest airports (from the trip data) shaped like the stations, for either end of the trip. */
  const airportsAt = which => (S.reach?.airports?.[which] || []).map(a => ({ ...a, sub: 'airport', code: a.iata || '' }));
  /** The places listed on the Getting there page, in the order they are numbered on the map. */
  function transitPins() {
    const n = S.reach?.near; if (!n) return [];
    return [...n.rail, ...n.bus, ...airportsAt('to'), ...n.stops].map(a => {
      const km = hav(S.base, a);
      return { key: stKey(a), lat: a.lat, lon: a.lon, name: a.name, color: TCOLOR[a.sub], a, km,
        popup: `<div class="pp"><h4>${esc(a.name)}${a.code ? ` <span class="tag">${esc(a.code)}</span>` : ''}</h4><div class="small muted">${esc(kindName(a.sub))} · ${fmtKm(km)} from ${S.base.custom ? 'your base' : 'the centre'}</div>
          <div class="pc-actions"><a class="btn sm solid" target="_blank" rel="noopener" href="${esc(dirLink(a, S.base))}">${ico('nav', 'xs')}Directions</a></div></div>` };
    });
  }
  function arrivalBlock() {
    const rc = S.reach, toN = cityOf(S.trip.to);
    if (!rc) return '';
    const near = rc.near, gq = t => `https://www.google.com/maps/search/?api=1&query=${enc(t + ' near ' + toN)}`;
    if (!near) return `<section class="arr"><h6>Arriving in ${esc(toN)}</h6><p class="bf-note"><span class="spinner"></span>Finding the nearest stations and bus stops…</p></section>`;
    const pins = transitPins(), idx = new Map(pins.map((p, i) => [p.key, i + 1]));
    const from = S.base.custom ? 'your base' : 'the centre';
    const row = a => {
      const p = pins[idx.get(stKey(a)) - 1];
      return `<li class="st" data-hl="${esc(p.key)}" data-act="focus-transit" data-key="${esc(p.key)}" role="button" tabindex="0" title="Show on the map"><i class="stn" style="--c:${p.color}">${idx.get(p.key)}</i>
        <div><b>${esc(a.name)}</b>${a.code ? ` <span class="tag">${esc(a.code)}</span>` : ''}<small>${fmtKm(p.km)} from ${from} · ${rideBits(p.km, a.sub)}</small></div>
        <a class="ibt" target="_blank" rel="noopener" href="${esc(dirLink(a, S.base))}" title="Directions from ${from}" aria-label="Directions to ${esc(a.name)}">${ico('nav', 'xs')}</a></li>`;
    };
    const group = (ic, title, arr, empty) => `<div class="arr-grp"><h6>${ico(ic, 'xs')} ${title}</h6>${arr.length ? `<ul class="stl">${arr.map(row).join('')}</ul>` : `<p class="bf-note">${empty}</p>`}</div>`;
    const origin = rc.nearFrom, fromN = cityOf(S.trip.from);
    const oRow = a => `<li><b>${esc(a.name)}</b>${a.code ? ` <span class="tag">${esc(a.code)}</span>` : ''} <small>${fmtKm(a.d)} from the centre</small></li>`;
    return `<section class="arr"><header><h6>Arriving in ${esc(toN)}</h6>
        <p class="pg-sub">The nearest stations, airports and stops to ${from}, numbered as on the map. ${pins.length ? '<button type="button" class="cb-link" data-act="zoom-pins">Show them on the map</button>' : ''}</p></header>
      ${group('train', 'Railway stations', near.rail, `No railway station is mapped within 12 km. <a href="${gq('railway station')}" target="_blank" rel="noopener">Search on Google Maps</a>, or check the nearest railhead on IRCTC.`)}
      ${group('bus', 'Bus stations', near.bus, `No bus station is mapped within 12 km. <a href="${gq('bus stand')}" target="_blank" rel="noopener">Search on Google Maps</a>.`)}
      ${group('plane', 'Nearest airports', airportsAt('to'), rc.loading ? '<span class="spinner"></span>Looking for airports…' : `No commercial airport was found within 250 km. <a href="${gq('airport')}" target="_blank" rel="noopener">Search on Google Maps</a>.`)}
      ${group('pin', 'Bus stops in the centre', near.stops, !rc.stopsDone ? '<span class="spinner"></span>Looking for bus stops in the centre…' : `No named bus stops came back just now (the free map servers are sometimes busy). <a href="${gq('bus stop')}" target="_blank" rel="noopener">Find bus stops on Google Maps</a>.`)}
      ${origin && (origin.rail.length || origin.bus.length || airportsAt('from').length) ? `<details class="bf-more"><summary>Where you start: ${esc(fromN)}</summary>
        ${airportsAt('from').length ? `<h6>Nearest airports</h6><ul class="stl plain">${airportsAt('from').map(oRow).join('')}</ul>` : ''}
        ${origin.rail.length ? `<h6>Railway stations</h6><ul class="stl plain">${origin.rail.slice(0, 3).map(oRow).join('')}</ul>` : ''}
        ${origin.bus.length ? `<h6>Bus stations</h6><ul class="stl plain">${origin.bus.slice(0, 3).map(oRow).join('')}</ul>` : ''}</details>` : (rc.transitLoading ? '<p class="bf-note"><span class="spinner"></span>Looking at ' + esc(fromN) + '…</p>' : '')}
      <p class="bf-note">From OpenStreetMap. Which trains and buses run between ${esc(fromN)} and ${esc(toN)}, and from which stop, is on IRCTC, RedBus and the operators: this list only says where they are and how far each is from ${from}. Auto fares are estimates.</p></section>`;
  }

  function modeCards(modes, rec, selected) {
    const links = S.region.links || {};
    return modes.map(m => {
      const [pro, con] = MODE_TEXT[m.id] || ['', ''];
      const arr = m.id === 'train' ? S.reach?.near?.rail[0] : m.id === 'bus' ? S.reach?.near?.bus[0] : null;
      // a railhead 25–60 km out (Kalka for Shimla) is said on the card: the last stretch is by road
      const far = (r, place) => r && r.d >= 25 ? `<div class="opt-links">${ico('train', 'xs')} Nearest station: <b>${esc(r.name)}</b>, ${fmtKm(r.d)} from ${esc(place)} — then a cab or bus</div>` : '';
      const railNote = m.id === 'train' ? far(S.reach?.railFrom, cityOf(S.trip.from)) + far(S.reach?.railTo, cityOf(S.trip.to)) : '';
      const l = (links[MODE_LINKS[m.id]] || []).slice(0, 2).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ');
      return `<div class="opt ${selected === m.id ? 'sel' : ''}" data-cb="mode" data-id="${m.id}" role="button" tabindex="0" aria-pressed="${selected === m.id}">
        <div class="opt-top"><span class="opt-ic">${ico(m.ico)}</span>
          <div class="opt-name"><b>${esc(m.name)}</b>
            <span class="pills">${rec && m.id === rec.id ? '<i class="pill rec">Recommended</i>' : ''}${m.cheapest ? '<i class="pill">Cheapest</i>' : ''}${m.fastest ? '<i class="pill">Fastest</i>' : ''}</span></div>
          <div class="opt-time"><b>${fmtMin(m.time)}</b><small>one way</small></div></div>
        <div class="opt-price">${m.per} <i class="est">estimate</i></div>
        <ul class="pc"><li class="pro">${esc(pro)}</li><li class="pc-con con">${esc(con)}</li></ul>
        ${railNote}
        ${arr ? `<div class="opt-links">${ico(m.id === 'train' ? 'train' : 'bus', 'xs')} Nearest ${m.id === 'train' ? 'station' : 'bus station'}: <b>${esc(arr.name)}</b>, ${fmtKm(arr.d)} from the centre</div>` : ''}
        ${m.id === 'flight' && (airportsAt('to')[0] || airportsAt('from')[0]) ? `<div class="opt-links">${ico('plane', 'xs')} ${airportsAt('from')[0] ? `Fly from <b>${esc(airportsAt('from')[0].name)}</b>${airportsAt('from')[0].code ? ' (' + esc(airportsAt('from')[0].code) + ')' : ''}` : ''}${airportsAt('from')[0] && airportsAt('to')[0] ? ' · ' : ''}${airportsAt('to')[0] ? `into <b>${esc(airportsAt('to')[0].name)}</b>${airportsAt('to')[0].code ? ' (' + esc(airportsAt('to')[0].code) + ')' : ''}, ${fmtKm(airportsAt('to')[0].d)} from the centre` : ''}</div>` : ''}
        ${l ? `<div class="opt-links">Check fares: ${l}</div>` : ''}
        <span class="opt-sel">${selected === m.id ? 'Chosen' : 'Choose this'}</span></div>`;
    }).join('');
  }

  /* ================================================================== where to stay */
  const STAR_X = { 1: .5, 2: .65, 3: 1, 4: 1.9, 5: 3.4 };
  const stars = p => { const n = parseInt(String(p.tags.stars || '').charAt(0), 10); return n >= 1 && n <= 5 ? n : 0; };
  const tierOfStay = p => { const k = p.tags.tourism, st = stars(p); if (['hostel', 'guest_house', 'motel', 'camp_site'].includes(k) || (st && st <= 2)) return 0; if (k === 'resort' || st >= 4) return 2; return 1; };
  const nightlyBase = p => { const k = p.tags.tourism, st = stars(p); return (S.region.stay[k] || S.region.stay.hotel) * (st && k === 'hotel' ? STAR_X[st] : 1); };

  function nearestStation(p) {
    let best = null;
    (S.reach?.stations || []).forEach(s => { const d = hav(p, s); if (!best || d < best.d) best = { d, name: s.name, sub: s.sub }; });
    return best;
  }

  /* Picks and "distance to the centre" are measured from the destination's own centre, not from the base: choosing a
     stay moves the base to it, and the list must not reshuffle under the traveller's finger. */
  const centre = () => S.trip.to;
  function prosCons(p) {
    const pros = [], cons = [], t = p.tags, st = stars(p), air = hav(centre(), p), sta = nearestStation(p), k = t.tourism;
    const km = fmtKm(air).replace(/\.0 km$/, ' km');
    if (air <= 0.7) pros.push('In the centre');
    else if (air <= 2.5) pros.push(`Close to the centre (${km})`);
    else if (air <= 6) pros.push(`A short ride from the centre (${km})`);
    else cons.push(`Out of the centre (${km})`);
    if (sta && sta.d <= 1.6) pros.push(`${fmtKm(sta.d)} from ${sta.name} ${sta.sub === 'bus station' ? 'bus station' : 'station'}`);
    if (st) pros.push(`${st}-star in the map data`);
    if (t.internet_access && !/^no$/.test(t.internet_access)) pros.push('Wi-Fi listed');
    if (t.website || t['contact:website']) pros.push('Has a website to book direct');
    if (k === 'resort') pros.push('Resort-style stay, usually with grounds and meals');
    if (k === 'hostel') pros.push('Cheapest per head, easy to meet other travellers');
    if (!t.website && !t['contact:website'] && !t.phone && !t['contact:phone']) cons.push('No website or phone in the map data: confirm it exists and check recent reviews');
    if (!st && k === 'hotel') cons.push('Star rating not listed');
    if (k === 'hostel') cons.push('Dorm beds are common; ask for a private room');
    if (k === 'guest_house' || k === 'motel') cons.push('Basic amenities: confirm AC, hot water and parking');
    if (k === 'resort') cons.push('Premium price, and often further out');
    return { pros: pros.slice(0, 3), cons: cons.slice(0, 2) };
  }

  /** Budget, comfort and premium picks; once shown for a trip they stay put until the trip, its style or the stay data changes. */
  let stayMemo = { sig: '', list: null, picks: [] };
  function pickStays() {
    const c = centre(), list = S.places.stay || null, sig = `${c.lat},${c.lon}|${S.trip.tier}|${list ? list.length : -1}`;
    if (stayMemo.sig === sig && stayMemo.list === list) return stayMemo.picks;
    const best = [null, null, null];
    (list || []).filter(p => hav(c, p) <= 9).forEach(p => {
      const ti = tierOfStay(p), sc = p.score - hav(c, p) * 0.35 + (p.tags.website ? 0.3 : 0);
      if (!best[ti] || sc > best[ti].sc) best[ti] = { p, sc };
    });
    const picks = best.map((b, i) => b && { tier: i, p: b.p });
    stayMemo = { sig, list, picks };
    return picks;
  }
  const isChosen = p => !!S.stayPick && (S.stayPick.key ? S.stayPick.key === p.key : S.stayPick.name === p.name);

  function stayCards(picks) {
    const city = cityOf(S.trip.to), T0 = S.trip;
    return picks.filter(Boolean).map(({ tier, p }, n) => {
      const base = nightlyBase(p), lo = T.priceOf('stay', base * .85).total, hi = T.priceOf('stay', base * 1.25).total;
      const { pros, cons } = prosCons(p), chosen = isChosen(p);
      const qn = enc(`${p.name} ${city}`);
      return `<div class="opt stay ${chosen ? 'sel' : ''}" data-key="${esc(p.key)}" data-hl="${esc(p.key)}">
        <div class="opt-top"><span class="opt-ic num" style="--c:${T.placeIcon(p).color}">${n + 1}</span>
          <div class="opt-name"><b>${esc(p.name)}</b><span class="pills"><i class="pill ${tier === 1 ? 'rec' : ''}">${TIERS[tier][0]}</i><i class="pill">${esc(kindName(p.tags.tourism))}${stars(p) ? ' · ' + stars(p) + '★' : ''}</i></span></div>
          <div class="opt-time"><b>${range(lo, hi)}</b><small>per ${p.tags.tourism === 'hostel' ? 'bed' : 'room'}, night</small></div></div>
        <ul class="pc">${pros.map(x => `<li class="pro">${esc(x)}</li>`).join('')}${cons.map(x => `<li class="con">${esc(x)}</li>`).join('')}</ul>
        <div class="opt-links">Reviews: <a href="https://www.google.com/maps/search/?api=1&query=${qn}" target="_blank" rel="noopener">Google Maps</a> · <a href="https://www.tripadvisor.in/Search?q=${qn}" target="_blank" rel="noopener">Tripadvisor</a> · <a href="https://www.booking.com/searchresults.html?ss=${qn}&checkin=${T0.start}&checkout=${T0.end}" target="_blank" rel="noopener">Booking.com</a></div>
        <button type="button" class="opt-sel" data-cb="stay" data-key="${esc(p.key)}" aria-pressed="${chosen}">${chosen ? 'Your base' : 'Use as my base'}</button></div>`;
    }).join('');
  }

  function ratesBlock() {
    const R = S.region.stay, row = (label, base) => `<div><span>${label}</span><b>${range(T.priceOf('stay', base * .85).total, T.priceOf('stay', base * 1.25).total)}</b></div>`;
    return `<h6>Typical nightly rates, per room with taxes</h6><div class="cb-rows">${row('Guest house or homestay', R.guest_house)}${row('3-star hotel', R.hotel)}${row('4-star hotel', R.hotel * STAR_X[4])}${row('Resort', R.resort)}</div>
      <p class="bf-note">Few stays are mapped here, so these are estimates for each kind of stay, not quotes.</p>`;
  }

  /* ================================================================== the days */
  const VISIT = { fort: 90, castle: 90, palace: 90, museum: 90, attraction: 60, viewpoint: 45, beach: 60, place_of_worship: 45, park: 50, garden: 50, monument: 40, zoo: 120, theme_park: 180 };
  const addDaysIso = (isoDate, n) => { const d = new Date(isoDate + 'T00:00:00'); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const WXI = c => c === 0 ? '☀️' : c <= 2 ? '🌤️' : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 67 ? '🌧️' : c <= 82 ? '🌦️' : '⛈️';
  function dayWeather(d) {
    const day = S.weather && S.weather.find(w => w.date === addDaysIso(S.trip.start, d - 1));
    return day && Number.isFinite(day.max) && Number.isFinite(day.min) && !(day.max === 0 && day.min === 0) ? { icon: WXI(day.code), text: `${Math.round(day.max)}°/${Math.round(day.min)}° · ${day.rain ?? 0}% rain`, wet: (day.rain ?? 0) >= 60 } : null;
  }

  /** What a day is about, in a few words: the kinds of places it covers ("Forts, palaces & temples"). */
  const THEME = { fort: 'Forts', castle: 'Forts', palace: 'Palaces', museum: 'Museums', gallery: 'Museums', place_of_worship: 'Temples', park: 'Parks', garden: 'Gardens', nature_reserve: 'Nature', viewpoint: 'Viewpoints', beach: 'Beaches', monument: 'Monuments', memorial: 'Monuments', archaeological_site: 'Ruins', ruins: 'Ruins', zoo: 'Wildlife', aquarium: 'Wildlife', theme_park: 'Family fun', attraction: 'Sights' };
  /* js/planner.js names a sight's kind from its name first (Amber Fort is a fort, though the map tags it a viewpoint) */
  const KIND_THEME = { fort: 'Forts', palace: 'Palaces', museum: 'Museums', temple: 'Temples', church: 'Churches', mosque: 'Mosques', monastery: 'Monasteries',
    beach: 'Beaches', waterfall: 'Waterfalls', lake: 'Lakes', dam: 'Dams', garden: 'Gardens', viewpoint: 'Viewpoints', market: 'Markets', wildlife: 'Wildlife',
    zoo: 'Wildlife', monument: 'Monuments', memorial: 'Monuments', cave: 'Caves', island: 'Islands', attraction: 'Sights' };
  const themeOf = p => {
    if (PL()?.kindOf) { try { const k = PL().kindOf(p); if (k?.id) return KIND_THEME[k.id] || (k.label ? k.label + 's' : null); } catch { /* the tag below */ } }
    return THEME[String(p.sub || '').toLowerCase().replace(/\s+/g, '_')];
  };
  const kindOfPlace = p => (T.kindLabel ? T.kindLabel(p) : kindName(p.sub));
  function dayTheme(items) {
    const count = new Map();
    items.forEach(it => { const t = themeOf(it.place); if (t) count.set(t, (count.get(t) || 0) + 1); });
    if (count.size > 1) count.delete('Sights');
    const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
    if (!top.length) return items.length ? 'Sightseeing' : 'An open day';
    const s = top.length < 2 ? top[0] : top.slice(0, -1).join(', ') + ' & ' + top[top.length - 1].toLowerCase();
    return s;
  }
  const driveTo = () => { const rc = S.reach, ap = rc?.estimated; return { min: rc?.road ? rc.roadTime : 0, text: rc?.road ? `${ap ? '≈ ' : ''}${fmtKm(rc.road)} · ${fmtMin(rc.roadTime)} by road${ap ? ' (approx.)' : ''}` : `${fmtKm(rc?.air)} by air` }; };

  /* ---- the day's clock (js/planner.js): arrival and departure at each stop, lunch, opening hours, the day's end ---- */
  const PL = () => (typeof PLANNER !== 'undefined' ? PLANNER : null);
  const clock = min => (PL() ? PL().clock(Math.round(min)) : hhmm(min));
  const dayIso = d => (S.trip.start ? addDaysIso(S.trip.start, d - 1) : null);
  const hoursOf = it => it.hours || it.place.tags?.opening_hours || '';
  const dwellOf = it => it.dwell || it.place.dwell || (PL() ? PL().visitMinutes(it.place) : VISIT[String(it.place.sub || '').toLowerCase()] || 60);
  const WALK_KM = 1.2;
  /** A leg as shown and as timed: under 1.2 km by road it is a walk at 4.5 km/h (no extra routing call). */
  // noRoad: no road joins the two (a stop across the water); the time is a rough guess for a ferry or a flight
  const legOf = l => (l && Number.isFinite(l.dist) ? (l.noRoad ? { dist: l.dist, min: l.dur, walk: false, noRoad: true } : l.dist < WALK_KM ? { dist: l.dist, min: Math.max(1, l.dist / 4.5 * 60), walk: true } : { dist: l.dist, min: l.dur, walk: false }) : null);
  const legText = g => g.noRoad ? `<b>${fmtKm(g.dist)}</b> · no road: by ferry or air` : `<b>${fmtKm(g.dist)}</b> · ${fmtMin(g.min)} ${g.walk ? 'walk' : 'by road'}`;
  const estLeg = (a, b) => { const km = hav(a, b) * 1.35; return km < WALK_KM ? km / 4.5 * 60 : km / 28 * 60; };
  const isoMin = s => { const m = /T(\d{2}):(\d{2})/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
  /** Sunrise and sunset (minutes) for a date the 16-day forecast covers, else null. */
  function daylight(date) {
    const w = date && Array.isArray(S.weather) ? S.weather.find(x => x.date === date) : null;
    const rise = isoMin(w?.sunrise), set = isoMin(w?.sunset);
    return rise != null && set != null ? { rise, set } : null;
  }
  /** Day 1 with a journey: when you set off and arrive, and when sightseeing can start (check-in and a breather first). */
  function arrivalPlan() {
    const m = T.activeMode(), dr = driveTo(), jm = m ? m.time : dr.min ? dr.min + Math.floor(dr.min / 240) * 20 : 0;
    if (!jm) return null;
    const road = !m || m.id === 'cab' || m.id === 'self', leave = jm >= 180 ? 7 * 60 : 8 * 60, arrive = leave + jm;
    return { leave, arrive, start: Math.max(9 * 60, arrive + 45), text: road ? dr.text : `${m.name.replace(/ \(.*/, '')}, about ${fmtMin(m.time)} door to door` };
  }
  /** Clock times for one day: PLANNER.schedule over the day's legs (road, or a walk when short) and the time at each stop.
      Before the road legs arrive the legs are estimated, so the times settle once routing answers. Null without stops. */
  function daySchedule(d) {
    const items = dayItems(d), P = PL();
    if (!items.length || !P || !S.base || !S.trip) return null;
    const r = S.routes[d], ready = !!(r && !r.pending && Array.isArray(r.legs)), pts = [S.base, ...items.map(i => i.place), S.base];
    const legMin = pts.slice(1).map((p, i) => { const g = ready ? legOf(r.legs[i]) : null; return g ? g.min : estLeg(pts[i], p); });
    const dwell = items.map(dwellOf), date = dayIso(d), arr = d === 1 ? arrivalPlan() : null, startMin = arr ? arr.start : 9 * 60;
    let rows;
    try { rows = P.schedule(items.map((_, i) => i), { startMin, legs: legMin, dwell, date, hours: items.map(hoursOf) }); } catch { return null; }
    const end = rows[rows.length - 1].depart + legMin[items.length], dl = daylight(date), budget = S.bookCtx?.budgets?.[d - 1];
    const busy = end - startMin - (rows.some(x => x.lunchBefore) ? 45 : 0) - rows.reduce((s, x) => s + x.wait, 0);
    return { rows, startMin, end, date, ready, sunset: dl?.set ?? null, late: !!dl && end > dl.set + 30,
      over: budget > 0 && busy > budget + 30 ? busy - budget : 0, warns: rows.filter(x => x.warn).length };
  }
  /** "Opens at 9:30 am — you arrive at 8:45 am", with one tap to a day it is open (or the Move to… menu). */
  function warnChip(it, s, others) {
    let text = s.warn;
    if (/^Opens at/.test(text) || /^Closed by/.test(text)) text += ` — you arrive at ${clock(s.arrive)}`;
    else if (/^Closes at/.test(text)) text += ` — you would leave at ${clock(s.depart)}`;
    let act = '';
    if (others.length) {
      const hrs = hoursOf(it), fit = /^Closed on/.test(s.warn) ? others.find(k => { const o = PL().openState(hrs, dayIso(k)); return o.known && !o.closed; }) : null;
      act = fit ? `<button type="button" class="mini" data-act="plan-move" data-key="${esc(it.key)}" data-day="${fit}">Move to Day ${fit}</button>`
        : `<button type="button" class="mini" data-act="open-move" data-key="${esc(it.key)}">Move to another day</button>`;
    }
    return `<p class="dp-warn">${ico('info', 'xs')}<span>${esc(text)}</span>${act}</p>`;
  }
  const feeText = it => { const f = String(it.fee || it.place.tags?.fee || '').trim(); return !f ? '' : /^no$/i.test(f) ? 'Free entry' : /^yes$/i.test(f) ? 'Entry fee' : 'Entry ' + (f.length > 40 ? f.slice(0, 38) + '…' : f); };
  /** The end of the day, said plainly when it runs past dark or past the pace's time budget. */
  function dayEndNote(sc) {
    if (!sc || !(sc.late || sc.over)) return '';
    const pace = (S.bookCtx?.pace || 'balanced'), end = clock(sc.end), sun = sc.sunset != null ? clock(sc.sunset) : '';
    const t = sc.late && sc.over ? `This day runs to ${end}; sunset is ${sun}, and it is about ${fmtMin(sc.over)} longer than a ${pace} day. Move a stop to another day, or start earlier.`
      : sc.late ? `This day runs to ${end}; sunset is ${sun}. Start earlier or move a stop if you would rather be back before dark.`
      : `This day runs to ${end}, about ${fmtMin(sc.over)} longer than a ${pace} day. Move a stop to another day, or change the pace on the Overview.`;
    return `<p class="dp-warn day">${ico('clock', 'xs')}<span>${esc(t)}</span></p>`;
  }

  /* ---- holidays and festivals (js/holidays.js, built from python-holidays): national ones plus the destination state's ---- */
  const holName = h => String(h.n || '').replace(/;\s*/g, ' / ');
  const holDate = iso => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  /** Holidays from the day before the trip to the day after; nothing outside the years the file covers, or outside India. */
  function tripHolidays() {
    try {
      if (typeof HOLIDAYS === 'undefined' || !HOLIDAYS || !S.trip?.start || typeof REGIONS === 'undefined' || S.region !== REGIONS.IN) return [];
      const lo = addDaysIso(S.trip.start, -1), hi = addDaysIso(dayIso(S.plan.days) || S.trip.start, 1);
      const st = String(S.trip.to.state || '').toLowerCase(), sk = st && Object.keys(HOLIDAYS.states || {}).find(k => k.toLowerCase() === st);
      const seen = new Set();
      return [...(HOLIDAYS.national || []), ...(sk ? HOLIDAYS.states[sk] : [])]
        .filter(h => h && typeof h.d === 'string' && h.d >= lo && h.d <= hi && !seen.has(h.d + h.n) && seen.add(h.d + h.n))
        .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    } catch { return []; }
  }
  function holidayBlock() {
    const hs = tripHolidays(); if (!hs.length) return '';
    const first = dayIso(1), last = dayIso(S.plan.days);
    const where = h => (h.d < first ? 'is the day before your trip' : h.d > last ? 'is the day after your trip' : 'falls in your trip');
    return `<h6 class="ov-h">Holidays and festivals</h6><div class="ov-hol"><ul>${hs.slice(0, 6).map(h => `<li>${ico('calendar', 'xs')}<span><b>${esc(holName(h))}</b> (${esc(holDate(h.d))}${h.e ? ', date estimated' : ''}) ${where(h)}</span></li>`).join('')}</ul>
      <p class="bf-note">Expect crowds and higher prices around the big festivals; some sights, offices and shops close. Public and optional holidays${S.trip.to.state ? ' for India and ' + esc(S.trip.to.state) : ''}.</p></div>`;
  }

  /** Day 1 starts with the journey when the road is long; the last day ends with the way back. */
  function dayTitle(d) {
    const items = dayItems(d), theme = dayTheme(items), travel = longJourney();
    return d === 1 && travel ? (items.length ? `Arrive, then ${theme.toLowerCase()}` : 'Travel day') : theme;
  }
  /** The journey there takes half a day or more (by the chosen way of travelling, else by road). */
  function longJourney() { const m = T.activeMode(); return (m ? m.time : driveTo().min) >= 240; }
  /** A day in a few words for the rail and the banner: "3 places", or "travel day" / "free day" when it has none. */
  const daySub = d => { const n = dayItems(d).length; return n ? plural(n, 'place') : d === 1 && longJourney() ? 'travel day' : 'free day'; };

  /** One day as a page: what it covers in words, then the stops in order with clock times and the travel between them. */
  function dayPage(d) {
    const items = dayItems(d), r = S.routes[d], color = colorOf(d), wx = dayWeather(d), n = S.plan.days;
    const fromN = cityOf(S.trip.from), toN = cityOf(S.trip.to), num = T.stopNumbers(), dr = driveTo(), roadMin = dr.min;
    const ready = !!(r && !r.pending), sc = daySchedule(d), arr = d === 1 ? arrivalPlan() : null, dl = daylight(dayIso(d));
    const others = Array.from({ length: n }, (_, k) => k + 1).filter(k => k !== d);
    const arrival = arr ? `<div class="dp-note"><span class="dp-lic">${ico('car', 'xs')}</span><div><b>First, travel to ${esc(toN)}</b><small>${esc(fromN)} → ${esc(toN)} · ${esc(arr.text)}. Leave about ${clock(arr.leave)}, arrive about ${clock(arr.arrive)}${items.length ? `; the day's places start at ${clock(arr.start)}` : ''}.</small></div></div>` : '';
    const back = d === n && n > 1 && roadMin ? `<div class="dp-note"><span class="dp-lic">${ico('car', 'xs')}</span><div><b>Then head back</b><small>${esc(toN)} → ${esc(fromN)} · ${dr.text}. Start early: it takes most of a day.</small></div></div>` : '';
    /* the distance between two spots, written out on the line that joins them */
    const leg = (l, text) => { const g = legOf(l); return `<div class="dp-leg"><span class="dp-lline"></span><div>${g ? legText(g) : 'Working out the drive…'} <em>${text}</em></div></div>`; };
    const lateAt = sc?.sunset != null ? sc.sunset : 18.5 * 60;
    const rows = items.map((it, i) => {
      const l = ready ? r.legs?.[i] : null, p = it.place, mins = dwellOf(it), s = sc?.rows[i];
      const hrs = hoursOf(it), os = hrs && sc?.date ? PL().openState(hrs, sc.date) : null;
      const meta = [os?.known && !os.closed ? `${ico('clock', 'xs')} ${esc(os.text)}` : '', feeText(it) ? `<span class="dp-fee">${esc(feeText(it))}</span>` : ''].filter(Boolean).join(' ');
      const lunch = s?.lunchBefore ? `<div class="dp-lunch"><span class="dp-lline"></span><div>${ico('utensils', 'xs')} Lunch break · ${clock(s.arrive - 45)} – ${clock(s.arrive)}</div></div>` : '';
      const dw = `<span class="dp-dw">about ${fmtMin(mins)} here<span class="dp-dwb"><button type="button" class="ibt sm" data-act="dwell" data-key="${esc(it.key)}" data-v="-15" title="15 minutes less" aria-label="15 minutes less at ${esc(p.name)}" ${mins <= 15 ? 'disabled' : ''}>−</button><button type="button" class="ibt sm" data-act="dwell" data-key="${esc(it.key)}" data-v="15" title="15 minutes more" aria-label="15 minutes more at ${esc(p.name)}">+</button></span></span>`;
      return `${leg(l, i === 0 ? 'from your base' : `from stop ${num[items[i - 1].key]}`)}${lunch}<article class="dp-stop" data-hl="${esc(it.key)}">
        <span class="dp-n">${num[it.key]}</span>
        <div class="dp-card">
          <div class="dp-body">
            <h3>${esc(p.name)}</h3>
            <div class="dp-kind">${s ? `<span class="tm ${s.depart > lateAt ? 'late' : ''}">${clock(s.arrive + s.wait)} – ${clock(s.depart)}</span> ` : ''}${esc(kindOfPlace(p))} · ${dw}</div>
            ${meta ? `<div class="dp-hrs">${meta}</div>` : ''}
            ${s?.warn ? warnChip(it, s, others) : ''}
            ${p.blurb ? `<p class="dp-blurb">${esc(p.blurb)}</p>` : ''}
            <div class="dp-acts"><button type="button" class="mini" data-act="focus" data-key="${esc(it.key)}">${ico('pin', 'xs')} Show on map</button>
              <button type="button" class="ibt" data-act="plan-up" data-key="${esc(it.key)}" title="Move earlier" aria-label="Move earlier" ${i === 0 ? 'disabled' : ''}>${ico('up', 'xs')}</button>
              <button type="button" class="ibt" data-act="plan-down" data-key="${esc(it.key)}" title="Move later" aria-label="Move later" ${i === items.length - 1 ? 'disabled' : ''}>${ico('down', 'xs')}</button>
              <button type="button" class="ibt" data-act="plan-remove" data-key="${esc(it.key)}" title="Remove from the plan" aria-label="Remove ${esc(p.name)} from the plan">${ico('x', 'xs')}</button>
              ${others.length ? `<details class="mv"><summary class="mini" title="Move to another day">Move to…</summary><div class="mv-list" role="group" aria-label="Move ${esc(p.name)} to">${others.map(k => `<button type="button" data-act="plan-move" data-key="${esc(it.key)}" data-day="${k}"><i style="background:${colorOf(k)}"></i>Day ${k}</button>`).join('')}</div></details>` : ''}</div>
          </div>
          <div class="dp-ph">${T.thumbHtml(p)}</div>
        </div></article>`;
    }).join('');
    const tail = ready && r.legs?.[items.length] ? leg(r.legs[items.length], 'back to your base') : '';
    const names = items.map(it => `<b>${esc(it.place.name)}</b>`);
    const visit = items.reduce((s, it) => s + dwellOf(it), 0);
    const facts = sc ? `${ready ? fmtKm(r.dist) + ' of travel in all; ' : ''}out from ${clock(sc.startMin)} to about ${clock(sc.end)}.` : ready ? `${fmtKm(r.dist)} of driving in all, about ${fmtMin(visit + r.dur)} out and about.` : '';
    const lead = items.length
      ? `${plural(items.length, 'place')}: ${list(names)}.${facts ? ` <span class="dp-facts">${facts}</span>` : ''}`
      : (d === 1 && arrival ? 'The day goes to getting there. Add a place if you arrive with energy to spare.' : 'Nothing planned yet. Add a place you would like to see, or keep it free.');
    const hols = tripHolidays().filter(h => h.d === dayIso(d)).map(h => `<p class="dp-hol">${ico('calendar', 'xs')}<span><b>${esc(holName(h))}</b>${h.e ? ' (date estimated)' : ''}: a holiday here. Expect crowds and higher prices; some places close.</span></p>`).join('');
    const start = items.length ? `<div class="dp-start"><span class="dp-n base">${ico('home', 'xs')}</span><b>Start at your base${sc ? ' · ' + clock(sc.startMin) : ''}</b></div>` : '';
    const end = sc ? `<div class="dp-start dp-endrow"><span class="dp-n base">${ico('home', 'xs')}</span><b>Back at your base about ${clock(sc.end)}</b></div>` : '';
    return `<article class="dpage" style="--c:${color}">
      <header class="dp-head">
        <div class="dp-top"><span class="dp-badge">Day ${d}</span><span class="dp-date">${esc(T.dayLabel(d))}</span>${wx ? `<span class="wx-chip ${wx.wet ? 'wet' : ''}" title="Forecast">${wx.icon} ${wx.text}</span>` : ''}${dl ? `<span class="wx-chip" title="Sunrise and sunset">${ico('sun', 'xs')} ${clock(dl.rise)} – ${clock(dl.set)}</span>` : ''}</div>
        <h2>${esc(dayTitle(d))}</h2>
        <p class="dp-lead">${lead}</p>
        ${hols}
      </header>
      ${wx?.wet ? '<div class="bf-warn">Rain likely: keep a covered or indoor stop in mind, and check road conditions on ghat sections.</div>' : ''}
      ${arrival}
      ${rows ? `<div class="dp-list">${start}${rows}${tail}${end}</div>` : ''}
      ${dayEndNote(sc)}
      ${back}
      <div class="dp-tools"><button type="button" class="dp-add" data-act="addstop" data-day="${d}">${ico('plus', 'xs')} Add a place to Day ${d}</button>
        ${items.length > 1 ? `<button type="button" class="mini" data-act="plan-opt" data-day="${d}" title="Re-order for the shortest drive, back to your base">${ico('wand', 'xs')} Best order</button>` : ''}
        ${items.length ? `<a class="mini" href="${T.gmapsRoute(items)}" target="_blank" rel="noopener">${ico('nav', 'xs')} Open in Google Maps</a>` : ''}
        ${n > 2 ? `<button type="button" class="mini quiet" data-act="day-remove" data-day="${d}" title="Remove Day ${d} and its places; the trip ends a day earlier">${ico('trash', 'xs')} Remove this day</button>` : ''}</div>
    </article>`;
  }

  function vibeBar(c) {
    return `<div class="vibe"><div class="vibe-row"><span>Pace</span><div class="seg-mini">${PACES.map(([k, l]) => `<button type="button" class="${c.pace === k ? 'on' : ''}" data-cb="vibe" data-k="pace" data-v="${k}">${l}</button>`).join('')}</div></div>
      <div class="vibe-row"><span>Into</span><div class="chips-mini">${INTERESTS.map(([k, l]) => `<button type="button" class="${(c.interests || []).includes(k) ? 'on' : ''}" data-cb="vibe" data-k="interest" data-v="${k}">${l}</button>`).join('')}</div></div></div>`;
  }

  /* ================================================================== what to eat */
  const FOOD_ALIAS = { aurangabad: 'chhatrapati sambhajinagar', bombay: 'mumbai', poona: 'pune', bangalore: 'bengaluru', mysore: 'mysuru', cochin: 'kochi', calcutta: 'kolkata', benares: 'varanasi', kashi: 'varanasi' };
  function dishes(to) {
    const names = [to.city, to.name, to.wikiTitle].filter(Boolean).map(s => String(s).toLowerCase().trim());
    let city = null;
    for (const n of names) { const k = FOOD_ALIAS[n] || n; if (DISHES.cities[k]) { city = { k, list: DISHES.cities[k] }; break; } }
    return { city, state: DISHES.states[String(to.state || '').toLowerCase()] };
  }

  const CHAIN = /(pizza|domino|mcdonald|kfc|burger king|subway|starbucks|coffee day|barista|baskin|dunkin|haldiram|wow! ?momo|costa|chaayos)/i;
  const LOCAL = /(indian|regional|maharashtrian|mughlai|biryani|thali|south_indian|north_indian|gujarati|rajasthani|punjabi|bengali|seafood|local)/i;
  /** The places to eat near the base, best documented and most local first. */
  function eatPlaces() {
    const rank = p => p.score + (LOCAL.test(p.tags.cuisine || '') ? .6 : 0) - (CHAIN.test(p.name) ? 2.5 : 0) - (p.air || 0) * .1;
    return (S.places.food || []).filter(p => hav(S.base, p) <= 4).sort((a, b) => rank(b) - rank(a)).slice(0, 6);
  }

  function foodBlock(to) {
    const { city, state } = dishes(to), toN = cityOf(to);
    const voy = (S.guide?.listings || []).filter(l => l.type === 'eat' && l.content).slice(0, 4);
    const chips = l => l.map(([n, d]) => `<li><b>${esc(n)}</b><small>${esc(d)}</small></li>`).join('');
    let h = '';
    if (city || state) {
      h += `<h6>What to try${city ? ' in ' + esc(toN) : ' in ' + esc(to.state || 'the region')}</h6><ul class="dish">${chips(city ? city.list : state.slice(0, 5))}</ul>`;
      if (city && state) h += `<details class="bf-more"><summary>More from ${esc(to.state)}</summary><ul class="dish">${chips(state.slice(0, 5))}</ul></details>`;
      h += '<p class="bf-note">A general guide to the regional cuisine, not a restaurant list. Ask for the local speciality and see what is on the thali.</p>';
    }
    if (voy.length) h += `<h6>Recommended by travel writers (Wikivoyage)</h6><ul class="dish">${voy.map(l => `<li><b>${esc(l.name)}</b><small>${esc(l.content.length > 150 ? l.content.slice(0, 147).replace(/\s\S*$/, '') + '…' : l.content)}</small></li>`).join('')}</ul>`;
    const places = eatPlaces();
    h += `<h6>Where to eat near ${esc(S.base.name.replace(/ centre$/, ''))}</h6>`;
    if (places.length) {
      h += `<ul class="eat">${places.map((p, i) => {
        const cuisine = String(p.tags.cuisine || '').split(';').slice(0, 3).map(c => kindName(c.trim())).filter(Boolean).join(', ');
        const veg = /^(yes|only)$/.test(p.tags['diet:vegetarian'] || '') ? ' · vegetarian friendly' : '';
        return `<li data-hl="${esc(p.key)}"><i class="en">${i + 1}</i><div><b>${esc(p.name)}</b><small>${esc(kindName(p.sub))}${cuisine ? ' · ' + esc(cuisine) : ''}${veg}</small></div><span>${p.approx ? '≈ ' : ''}${fmtKm(p.dist)}</span>
          <a href="https://www.google.com/maps/search/?api=1&query=${enc(p.name + ' ' + toN)}" target="_blank" rel="noopener" title="Reviews and photos on Google Maps" aria-label="Reviews and photos on Google Maps">${ico('link', 'xs')}</a></li>`;
      }).join('')}</ul><p class="bf-note">Sorted by how well documented each place is. Prices and ratings are not in free map data: open a place on Google Maps for reviews.</p>`;
    } else if (S.loading.food) h += '<p class="bf-note">Looking for places to eat…</p>';
    else h += `<p class="bf-note">Few restaurants are mapped here. <a href="https://www.google.com/maps/search/?api=1&query=${enc('restaurants in ' + toN)}" target="_blank" rel="noopener">Search restaurants on Google Maps</a>.</p>`;
    return h;
  }

  /* ================================================================== good to know */
  function knowBlock() {
    const toN = cityOf(S.trip.to);
    let h = '';
    if (S.weather === null) h += '<p class="bf-note">Checking the forecast…</p>';
    else if (S.weather) {
      let days = S.weather.filter(d => d.date >= S.trip.start && d.date <= S.trip.end), cap = 'Forecast for your dates';
      if (!days.length) { days = S.weather.slice(0, 7); cap = 'Your dates are beyond the 16-day forecast: showing the next 7 days'; }
      h += `<h6>Weather</h6><div class="wx">${days.map(d => `<div>${new Date(d.date + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}<b>${WXI(d.code)}</b>${Math.round(d.max)}°/${Math.round(d.min)}°<br>${d.rain ?? 0}% rain</div>`).join('')}</div><p class="bf-note">${cap}. Source: Open-Meteo.</p>`;
    }
    const K = loadKnow();
    h += climateBlock(K.climate, toN) + airBlock(K.aq, toN);
    const g = S.guide;
    if (g) {
      const text = g.sections.understand || g.intro || '';
      const short = text.replace(/^=+.*=+$/gm, '').replace(/\s+/g, ' ').trim();
      if (short) h += `<h6>About ${esc(toN)}</h6><p class="bf-about">${esc(short.length > 520 ? short.slice(0, 520).replace(/\s\S*$/, '') + '…' : short)}</p><p class="bf-note">From <a href="${esc(g.url)}" target="_blank" rel="noopener">Wikivoyage</a> (CC BY-SA 4.0).</p>`;
    }
    h += `<h6>Good habits</h6><ul class="tips">${(S.region.tips || []).slice(0, 4).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
    const sos = Array.isArray(S.region.emergency) ? S.region.emergency.filter(x => Array.isArray(x) && x[0]) : [];
    if (sos.length) h += `<h6>Emergency numbers</h6><ul class="sos">${sos.map(([num, label]) => `<li><a href="tel:${esc(String(num).replace(/[^\d+]/g, ''))}">${ico('phone', 'xs')}${esc(num)}</a><span>${esc(label)}</span></li>`).join('')}</ul>`;
    return h;
  }

  /* ---- best months and air quality: fetched the first time the Tips page shows, kept on S for this destination ---- */
  function loadKnow() {
    const to = S.trip.to, key = `${to.lat},${to.lon}`;
    if (S.know?.key === key) return S.know;
    const K = S.know = { key, climate: null, aq: null };
    const done = () => { if (S.know === K && S.trip && S.tab === 'plan' && S.story.step === 'know') T.rerender(); };
    const api = typeof API !== 'undefined' ? API : {};
    if (typeof api.climate === 'function') api.climate(to.lat, to.lon).then(c => { K.climate = Array.isArray(c) && c.length === 12 && c.some(m => m && Number.isFinite(m.tmax)) ? c : false; }, () => { K.climate = false; }).then(done);
    else K.climate = false;
    if (typeof api.airQuality === 'function') api.airQuality(to.lat, to.lon).then(a => { K.aq = a && Number.isFinite(a.aqi) ? a : false; }, () => { K.aq = false; }).then(done);
    else K.aq = false;
    return K;
  }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  /** How pleasant a month usually is, from its mean high and its rain days (>= 2.5 mm). Tuned so Jaipur reads Oct–Mar good,
      May–Jun very hot and Jul–Aug rainy, and hill stations read their summer as good. */
  function comfort(m) {
    const x = m?.tmax, r = m?.rainDays ?? 0;
    if (!Number.isFinite(x)) return { k: 'na', w: 'No data' };
    if (x >= 38) return { k: 'poor', w: 'Very hot' };
    if (r >= 14) return { k: 'poor', w: 'Very wet' };
    if (x < 5) return { k: 'poor', w: 'Very cold' };
    if (r >= 8) return { k: 'wet', w: 'Rainy' };
    if (x >= 15 && x <= 35 && r <= 6) return { k: 'good', w: 'Good' };
    return { k: 'fair', w: x > 35 ? 'Hot' : x < 15 ? 'Cold' : 'Fair' };
  }
  /** Runs of months, wrapping over the new year: [Oct, Nov, Dec, Jan] -> "Oct–Jan". */
  function monthRuns(ok) {
    if (ok.every(Boolean)) return ['all year round'];
    const out = [];
    for (let i = 0; i < 12; i++) if (ok[i] && !ok[(i + 11) % 12]) { let j = i; while (ok[(j + 1) % 12] && (j + 1) % 12 !== i) j = (j + 1) % 12; out.push(i === j ? MON[i] : `${MON[i]}–${MON[j]}`); }
    return out;
  }
  function climateLine(C, mi, toN) {
    const c = C[mi], r = comfort(c), M = MONTH[mi];
    if (r.k === 'na') return '';
    const rd = Math.round(c.rainDays || 0), temp = c.tmax < 15 ? 'cool' : c.tmax <= 27 ? 'mild' : c.tmax <= 33 ? 'warm' : 'hot';
    const rain = (c.rainDays || 0) < 1 ? 'almost no rain' : rd <= 3 ? `little rain (about ${plural(rd, 'wet day')})` : `rain on about ${rd} days`;
    const what = `${temp} days around ${Math.round(c.tmax)}°, ${rain}`;
    if (r.k === 'good') return `${M} is one of the best months for ${toN}: ${what}.`;
    const runs = monthRuns(C.map(x => comfort(x).k === 'good'));
    const lead = r.k === 'fair' ? `${M} is a fair month for ${toN}` : r.k === 'wet' ? `${M} is a rainy month in ${toN}` : `${M} is a hard month for ${toN} (${r.w.toLowerCase()})`;
    return `${lead}: ${what}.${runs.length ? ` The most comfortable months are ${list(runs)}.` : ''}`;
  }
  function climateBlock(C, toN) {
    if (C === null) return '<h6>Best time to visit</h6><p class="bf-note"><span class="spinner"></span>Looking up the typical weather by month…</p>';
    if (!C) return '';
    const mi = S.trip.start ? +S.trip.start.slice(5, 7) - 1 : -1, line = mi >= 0 ? climateLine(C, mi, toN) : '';
    const cells = C.map((m, i) => {
      const r = comfort(m), on = i === mi, rd = Math.round(m.rainDays || 0);
      return `<li class="cl-${r.k}${on ? ' on' : ''}"${on ? ' aria-current="true"' : ''}><b>${MON[i]}${on ? ' <i>your trip</i>' : ''}</b><span>${Number.isFinite(m.tmax) ? `${Math.round(m.tmax)}°/${Math.round(m.tmin)}°` : '–'}</span><small>${plural(rd, 'rain day')}</small><em>${r.w}</em></li>`;
    }).join('');
    return `<h6>Best time to visit</h6>${line ? `<p class="clim-lead">${esc(line)}</p>` : ''}<ol class="clim" aria-label="Typical weather by month: high and low in °C, rain days, and how comfortable it is">${cells}</ol>
      <p class="bf-note">Typical weather, last 3 years (Open-Meteo). Highs and lows are averages; a rain day has at least 2.5 mm.</p>`;
  }
  const AQI = [[50, 'good'], [100, 'moderate'], [150, 'unhealthy for sensitive groups'], [200, 'unhealthy'], [300, 'very unhealthy'], [Infinity, 'hazardous']];
  function airBlock(a, toN) {
    if (!a) return '';
    const v = Math.round(a.aqi), i = AQI.findIndex(x => v <= x[0]);
    return `<h6>Air quality</h6><p class="aq aq-${i}">Air quality now: <b>${v}</b> (${AQI[i][1]})${Number.isFinite(a.pm25) ? ` · PM2.5 ${Math.round(a.pm25)} µg/m³` : ''}</p>
      ${v >= 151 ? '<p class="bf-warn">The air is unhealthy at the moment: keep hard outdoor exercise short, and anyone with asthma or a heart condition should carry their medicine. An N95 mask helps on busy roads.</p>' : ''}
      <p class="bf-note">US AQI in ${esc(toN)} right now (Open-Meteo). It can be quite different on your dates, especially between seasons.</p>`;
  }

  /* ================================================================== cost and the ledger */
  function costBlock() {
    const b = T.calcBudget(), pax = S.trip.travelers;
    return `<div class="cb-rows">${b.rows.map(r => `<div><span>${esc(r.k)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span><b>${range(r.lo, r.hi)}</b></div>`).join('')}
      <div class="cb-tot"><span>Total, all taxes included</span><b>${range(b.lo, b.hi)}</b></div></div>
      <p class="bf-note"><i class="est">estimate</i> About ${range(b.lo / pax, b.hi / pax)} per person. Around ${money(b.tax)} of it is taxes, fees, fuel and tolls. Confirm on the booking sites before you pay.</p>`;
  }

  function ledger() {
    const b = T.calcBudget(), n = S.plan.items.length;
    return `<button type="button" class="bk-ledger" data-act="story-go" data-step="cost"><span><b>${range(b.lo, b.hi)}</b><small>est. for ${S.trip.travelers} · ${S.plan.days} days · ${n} place${n === 1 ? '' : 's'}</small></span><span class="go">See the cost ${ico('down', 'xs')}</span></button>`;
  }

  function glance() {
    const m = T.activeMode(), rc = S.reach, b = T.calcBudget();
    const dist = rc?.road ? (rc.estimated ? '≈ ' : '') + fmtKm(rc.road) : rc ? fmtKm(rc.air) : '…';
    return `<div><b>${dist}</b><span>${rc?.road ? (rc.estimated ? 'by road, approx.' : 'by road') : 'in the air'}</span></div>
      <div><b>${m ? fmtMin(m.time) : '–'}</b><span>${m ? esc(m.name.replace(/ \(.*/, '').toLowerCase()) : 'travel'}</span></div>
      <div><b>${S.plan.items.length}</b><span>places, ${S.plan.days} days</span></div>
      <div><b>${money(b.lo)}–${money(b.hi).replace(S.region.cur, '')}</b><span>est. total</span></div>`;
  }

  /* ================================================================== the steps: order, names, rail, page footer */
  const stepOrder = () => ['all', 'getting', 'stay', ...Array.from({ length: S.plan.days }, (_, i) => 'day:' + (i + 1)), 'eat', 'know', 'cost'];
  const NAMES = { all: 'Overview', getting: 'Getting there', stay: 'Where to stay', eat: 'What to eat', know: 'Good to know', cost: 'Cost' };
  const stepName = s => NAMES[s] || 'Day ' + s.slice(4);

  /** The whole trip as steps, in the order a traveller decides things; the one on show is marked. */
  function rail(cur) {
    const m = T.activeMode(), b = T.calcBudget();
    const item = (step, dot, label, sub) => `<button type="button" class="rl ${cur === step ? 'on' : ''}" data-act="story-go" data-step="${step}" ${cur === step ? 'aria-current="step"' : ''}>${dot}<b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
    const sym = (ic, c) => `<span class="rl-dot" style="--c:${c || 'var(--brand)'}">${ico(ic)}</span>`;
    let h = item('all', sym('compass', '#171923'), 'Overview', '');
    h += item('getting', sym(m?.ico || 'route'), 'Getting there', m ? esc(fmtMin(m.time)) : '');
    h += item('stay', sym('bed', '#7c3aed'), 'Stay', S.stayPick ? 'chosen' : 'pick a base');
    for (let d = 1; d <= S.plan.days; d++) h += item('day:' + d, `<span class="rl-dot rl-day" style="--c:${colorOf(d)}">${d}</span>`, 'Day ' + d, esc(daySub(d)));
    h += item('eat', sym('utensils', '#ea580c'), 'Eat', '');
    h += item('know', sym('sun', '#d97706'), 'Tips', 'weather');
    h += item('cost', sym('wallet', '#0f766e'), 'Cost', esc('from ' + money(b.lo)));
    return h;
  }

  /** Back and next at the foot of every page, so the trip can be read straight through. */
  function pageNav(step) {
    const order = stepOrder(), i = order.indexOf(step), prev = order[i - 1], next = order[i + 1];
    const btn = (s, dir) => s ? `<button type="button" class="pn ${dir}" data-act="story-go" data-step="${s}"><small>${dir === 'prev' ? 'Back' : 'Next'}</small><b>${dir === 'prev' ? '← ' : ''}${esc(stepName(s))}${dir === 'next' ? ' →' : ''}</b></button>` : '<span></span>';
    return `<nav class="pnav" aria-label="Previous and next step">${btn(prev, 'prev')}${btn(next, 'next')}</nav>`;
  }

  /** The banner across the top of the map: what the page on show covers, in words, with its places in order. */
  function banner(step, playing) {
    const fromN = cityOf(S.trip.from), toN = cityOf(S.trip.to), dr = driveTo();
    const play = `<button type="button" class="mb-play ${playing ? 'on' : ''}" data-act="story-play">${playing ? 'Stop tour' : '▶ Tour the trip'}</button>`;
    const head = (small, title, side, color) => `<div class="mb-head"><div class="mb-title">${color ? `<span class="mb-dot" style="background:${color}"></span>` : ''}<div><small>${small}</small><b>${title}</b></div></div><div class="mb-side">${side ? `<span>${side}</span>` : ''}${play}</div></div>`;
    const dayChips = () => `<div class="mb-chips">${Array.from({ length: S.plan.days }, (_, i) => i + 1).map(d => `<button type="button" class="mb-day" data-act="story-go" data-step="day:${d}"><i style="background:${colorOf(d)}"></i>Day ${d}<small>${esc(daySub(d))}</small></button>`).join('')}</div>`;
    const placeChips = (arr, color) => `<div class="mb-chips">${arr.map((p, i) => `<button type="button" class="mb-stop" data-act="focus" data-key="${esc(p.key)}"><i style="background:${color || p.color}">${i + 1}</i>${esc(p.name)}</button>`).join('<span class="mb-arrow">→</span>')}</div>`;
    if (step.startsWith('day:')) {
      const d = +step.slice(4), items = dayItems(d), r = S.routes[d], num = T.stopNumbers();
      const stops = items.map(it => ({ key: it.key, name: it.place.name, n: num[it.key] }));
      // Start → 693 m → ① first stop → 4.2 km → ② second stop … → Back: the distance between every pair, in the order of the route
      const leg = i => { const g = legOf(r && !r.pending ? r.legs?.[i] : null); return `<span class="mb-leg">${g ? g.noRoad ? `<b>${fmtKm(g.dist)}</b> no road` : `<b>${fmtKm(g.dist)}</b> ${fmtMin(g.min)}${g.walk ? ' walk' : ''}` : '…'}</span>`; };
      const home = t => `<span class="mb-start">${ico('home', 'xs')} ${t}</span>`;
      const chips = stops.length
        ? `<div class="mb-chips">${home('Start')}${stops.map((s, i) => `${leg(i)}<button type="button" class="mb-stop" data-act="focus" data-key="${esc(s.key)}"><i style="background:${colorOf(d)}">${s.n}</i>${esc(s.name)}</button>`).join('')}${leg(stops.length)}${home('Back')}</div>`
        : `<div class="mb-chips"><span class="mb-none">${d === 1 && longJourney() ? 'A travel day: the journey there takes most of it.' : 'A free day: add a place from the panel.'}</span></div>`;
      return head(`Day ${d} · ${esc(T.dayLabel(d))}`, esc(dayTitle(d)), r && !r.pending && items.length ? `${fmtKm(r.dist)} · ${fmtMin(r.dur)} driving` : '', colorOf(d)) + chips;
    }
    if (step === 'getting') {
      const all = transitPins(), near = S.reach?.near;
      const top = near ? [...near.rail.slice(0, 1), ...near.bus.slice(0, 1), ...airportsAt("to").slice(0, 1), ...near.rail.slice(1, 2)].map(a => all.find(p => p.key === stKey(a))).filter(Boolean) : [];
      const chips = top.length
        ? `<div class="mb-chips"><span class="mb-none">Nearest in ${esc(toN)}:</span>${top.map(p => `<button type="button" class="mb-stop" data-act="focus-transit" data-key="${esc(p.key)}"><i style="background:${p.color}">${all.indexOf(p) + 1}</i>${esc(p.name)} <small>${fmtKm(p.km)}</small></button>`).join('')}</div>`
        : `<div class="mb-chips"><span class="mb-none">${S.reach?.transitLoading ? 'Finding the nearest stations and bus stops…' : 'Pick a way to travel in the panel: the map and the cost follow your choice.'}</span></div>`;
      return head('Getting there', `${esc(fromN)} → ${esc(toN)}`, dr.text) + chips;
    }
    if (step === 'stay' || step === 'eat') {
      const pins = pinsFor(step);
      return head(step === 'stay' ? 'Where to stay' : 'Where to eat', step === 'stay' ? `Stays around ${esc(S.base.name.replace(/ centre$/, ''))}` : `Eating near ${esc(S.base.name.replace(/ centre$/, ''))}`, pins.length ? plural(pins.length, 'place') : '')
        + (pins.length ? placeChips(pins) : `<div class="mb-chips"><span class="mb-none">${S.loading[step === 'stay' ? 'stay' : 'food'] ? 'Looking for places…' : 'Few places are mapped here.'}</span></div>`);
    }
    const n = S.plan.items.length;
    return head(step === 'all' ? 'Your trip' : stepName(step), `${esc(fromN)} → ${esc(toN)}`, `${dr.text}${n ? ` · ${plural(n, 'place')} in ${plural(S.plan.days, 'day')}` : ''}`) + dayChips();
  }

  /** The places a Stay or Eat page lists, as numbered pins on the map. */
  function pinsFor(step) {
    if (!S.trip) return [];
    if (step === 'getting') return transitPins();
    if (step === 'stay') return pickStays().filter(Boolean).map(({ p }) => ({ key: p.key, lat: p.lat, lon: p.lon, name: p.name, color: T.placeIcon(p).color, place: p }));
    if (step === 'eat') return eatPlaces().map(p => ({ key: p.key, lat: p.lat, lon: p.lon, name: p.name, color: '#ea580c', place: p }));
    return [];
  }

  /* ================================================================== the pages */
  const section = (title, sub, body) => `<section class="pg"><header class="pg-h"><h2>${title}</h2>${sub ? `<p class="pg-sub">${sub}</p>` : ''}</header>${body}</section>`;

  function overviewPage(c, rec) {
    const trip = S.trip, from = trip.from, to = trip.to, fromN = cityOf(from), toN = cityOf(to);
    const note = [from, to].filter(p => p.fuzzy).map(p => `I read “${esc(p.typed)}” as <b>${esc(p.name)}</b>.`).join(' ');
    const tierBtns = TIERS.map(([nm, v]) => `<button type="button" class="${trip.tier === v ? 'on' : ''}" data-cb="q" data-q="Same trip, ${nm} style">${nm}</button>`).join('');
    const m = T.activeMode(), picks = pickStays().filter(Boolean), b = T.calcBudget();
    const num = T.stopNumbers();
    const card = (step, ic, title, body, color) => `<button type="button" class="ov-card" data-act="story-go" data-step="${step}"><span class="ov-ic" style="--c:${color || 'var(--brand)'}">${ic}</span><span class="ov-tx"><b>${title}</b><span>${body}</span></span><span class="ov-go">${ico('down', 'xs')}</span></button>`;
    const dayCards = Array.from({ length: c.days }, (_, i) => i + 1).map(d => {
      const items = dayItems(d), color = colorOf(d);
      const covers = items.length
        ? `<span class="ov-places">${items.map(it => `<span class="ov-pl"><i style="background:${color}">${num[it.key]}</i>${esc(it.place.name)}</span>`).join('')}</span>`
        : `<span class="ov-none">${d === 1 && longJourney() ? 'A travel day: the journey there takes most of it' : 'A free day: nothing planned yet'}</span>`;
      // one line of times, only when the day has something to flag (opening hours, past dark, past the pace)
      const sc = items.length ? daySchedule(d) : null, flag = sc && (sc.warns || sc.late || sc.over);
      const sum = flag ? `<span class="ov-sum">${ico('clock', 'xs')} ${clock(sc.startMin)} – ${clock(sc.end)}${sc.warns ? ' · ' + plural(sc.warns, 'warning') : ''}${sc.late ? ' · ends after dark' : sc.over ? ' · a long day' : ''}</span>` : '';
      return `<button type="button" class="ov-day" style="--c:${color}" data-act="story-go" data-step="day:${d}"><span class="ov-dh"><b>Day ${d}</b><em>${esc(T.dayLabel(d))}</em><span class="ov-go">${ico('down', 'xs')}</span></span><span class="ov-dt">${esc(dayTitle(d))}</span>${covers}${sum}</button>`;
    }).join('');
    const { city } = dishes(to);
    const dish = city ? city.list.slice(0, 2).map(x => x[0]).join(', ') : 'Local dishes and where to eat';
    const wx = S.weather && S.weather.find(w => w.date === trip.start);
    return `<div class="ov">
      <header class="ov-cover">
        <p class="eyebrow">${esc(T.dayLabel(1))} – ${esc(T.dayLabel(c.days))} · ${plural(trip.travelers, 'traveller')} · ${styleName(trip.tier)}</p>
        <h1>${esc(fromN)} <i>→</i> ${esc(toN)}</h1>
        ${note ? `<p class="bf-note">${note}</p>` : ''}
        <div class="bk-glance" data-bf="glance">${glance()}</div>
      </header>
      <h6 class="ov-h">Getting ready</h6>
      <div class="ov-cards">
        ${card('getting', ico(m?.ico || 'route'), 'Getting there', m ? `${esc(m.name)} · ${fmtMin(m.time)} · ${m.per}` : 'See the options', 'var(--brand)')}
        ${card('stay', ico('bed'), 'Where to stay', S.stayPick ? `Your base: ${esc(S.stayPick.name)}` : picks.length ? `${plural(picks.length, 'pick')} near ${esc(S.base.name.replace(/ centre$/, ''))}` : 'See stays and typical rates', '#7c3aed')}
      </div>
      <h6 class="ov-h">Your days, and the places each one covers</h6>
      <div class="ov-days">${dayCards}</div>
      ${holidayBlock()}
      <h6 class="ov-h">Good to have</h6>
      <div class="ov-cards">
        ${card('eat', ico('utensils'), 'What to eat', esc(dish), '#ea580c')}
        ${card('know', ico('sun'), 'Good to know', wx ? `${WXI(wx.code)} ${Math.round(wx.max)}°/${Math.round(wx.min)}° when you arrive, plus local tips` : 'Weather and local tips', '#d97706')}
        ${card('cost', ico('wallet'), 'Estimated cost', `${range(b.lo, b.hi)} for ${plural(trip.travelers, 'traveller')}`, '#0f766e')}
      </div>
      <h6 class="ov-h">Make it yours</h6>
      <div class="bf-tune"><div class="seg-mini">${tierBtns}</div>
        <button type="button" class="mini" data-cb="q" data-q="Same trip for ${trip.travelers + 1} travellers">+1 traveller</button>
        <button type="button" class="mini" data-cb="q" data-q="Add a day">+1 day</button>
        <button type="button" class="mini" data-cb="edit">${ico('wand', 'xs')} Edit trip</button></div>
      ${vibeBar(c)}
      ${c.sparse ? `<p class="bf-note">Only a few notable sights are mapped around ${esc(toN)}. Say “add …” in the box below to include a place you know.</p>` : ''}
      ${(c.missing || []).length ? `<p class="cb-warn">Couldn't find: ${c.missing.map(esc).join(', ')}.</p>` : ''}
    </div>`;
  }

  function gettingPage(rec) {
    const modes = T.calcModes(), sel = T.activeMode(modes)?.id, rc = S.reach;
    // no road joins the two ends (an island): say it plainly, and offer only the flight
    const sea = rc?.noRoad ? `<p class="bf-warn">No road connects ${esc(cityOf(S.trip.from))} and ${esc(cityOf(S.trip.to))}. Fly, or check ferry services.</p>` : '';
    return section('Getting there',
      modes.length ? `${rec ? `We would go by <b>${esc(rec.name.toLowerCase())}</b>: ${esc(rec.why)}. ` : ''}Tap an option to see it on the map and use it in the cost.` : rc?.noRoad ? 'There is no road or rail link to compare.' : 'No road or rail option found for this pair.',
      `${sea}<div class="opts" data-bf="modes">${modeCards(modes, rec, sel)}</div>
      <p class="bf-note">Road times allow for Indian traffic, towns and ghats. Fares are estimates by distance and class, not live prices. <button type="button" class="cb-link" data-act="tab" data-tab="reach">Airports and stations</button></p>
      ${arrivalBlock()}`);
  }

  function stayPage(toN) {
    const picks = pickStays(), stays = stayCards(picks), T0 = S.trip;
    return section('Where to stay',
      stays ? 'Three picks from map data, numbered as on the map. Tap <b>Use as my base</b> and every distance in the plan is measured from it.' : (S.loading.stay ? 'Looking for stays…' : `Few stays are mapped in ${esc(toN)}.`),
      `${stays ? `<div class="opts" data-bf="stays">${stays}</div><p class="bf-note">Reviews are not stored here: the links open each place on Google Maps, Tripadvisor and Booking.com. Prices are typical rates for that kind of stay, with taxes.</p>` : ''}
      ${picks.filter(Boolean).length < 3 && !S.loading.stay ? ratesBlock() : ''}
      <div class="opt-links wide">Search with your dates: ${T.stayLinks().map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</div>`);
  }

  /* ================================================================== the trip */
  function book() {
    const step = S.story.step || 'all', c = ctx(), planned = !!S.bookCtx, toN = cityOf(S.trip.to);
    const rec = recommend(T.calcModes());   // shown as "Recommended"; S.mode stays the traveller's own choice (or none)
    let page;
    if (step.startsWith('day:')) page = dayPage(Math.min(S.plan.days, Math.max(1, +step.slice(4))));
    else if (step === 'getting') page = gettingPage(rec);
    else if (step === 'stay') page = stayPage(toN);
    else if (step === 'eat') page = section('What to eat', 'Dishes worth trying, and places to eat near your base, numbered as on the map.', `<div data-bf="food">${foodBlock(S.trip.to)}</div>`);
    else if (step === 'know') page = section('Good to know', 'The weather for your dates, the best months to come, the air right now, and a few habits that make a trip smoother.', `<div data-bf="know">${knowBlock()}</div>`);
    else if (step === 'cost') page = section('Estimated cost', 'Everything you chose, with taxes, fees, fuel and tolls included.', `<div data-bf="cost">${costBlock()}</div>
      <div class="cb-btns"><button type="button" data-act="plan-copy">${ico('copy', 'xs')}Copy the plan</button><button type="button" data-act="plan-print">${ico('printer', 'xs')}Print</button><button type="button" data-cb="story">${ico('route', 'xs')}Tour the trip on the map</button></div>
      <p class="cb-credit">Places: © OpenStreetMap contributors. Descriptions: Wikipedia and Wikivoyage (CC BY-SA 4.0). Photos: Wikimedia Commons, each under its own licence. Prices are estimates, not quotes.</p>`);
    else page = overviewPage(c, rec);
    return `<div class="book" data-page="${esc(step)}">
      ${!planned ? '<p class="bf-building"><span class="spinner"></span>Building your plan… the pages fill in as the data arrives.</p>' : ''}
      ${page}
      ${pageNav(step)}
      <div class="bk-ledger-wrap" data-bf="ledger">${step === 'cost' ? '' : ledger()}</div>
    </div>`;
  }

  /* ================================================================== choices inside the trip */
  /** Refresh the parts that depend on the choices made, without redrawing (and scrolling) the page. */
  function refresh() {
    const b = document.querySelector('.book'); if (!b) return;
    const set = (k, html) => { const n = b.querySelector(`[data-bf="${k}"]`); if (n) n.innerHTML = html; };
    set('glance', glance()); set('cost', costBlock()); set('ledger', b.dataset.page === 'cost' ? '' : ledger());
    T.renderRail(); T.renderStory();
  }

  function pickMode(el) {
    const id = el.dataset.id;
    T.selectMode(id);
    document.querySelectorAll('.book [data-cb="mode"]').forEach(c => { const on = c.dataset.id === id; c.classList.toggle('sel', on); c.setAttribute('aria-pressed', String(on)); c.querySelector('.opt-sel').textContent = on ? 'Chosen' : 'Choose this'; });
    T.fitJourney();
    refresh();
  }

  function pickStay(el) {
    const key = el.dataset.key, hit = pickStays().filter(Boolean).find(x => x.p.key === key); if (!hit) return;
    const p = hit.p;
    T.setStay(nightlyBase(p), p.name, p.tags.tourism === 'hostel', p.key);
    T.setBase(p);   // re-measures every distance and route from the stay, and redraws the page
  }

  /** Older links ask for a section by id: open the page that holds it. */
  const SECTION_PAGE = { 'bf-1': 'getting', 'bf-2': 'stay', 'bf-3': 'all', 'bf-4': 'eat', 'bf-5': 'know', 'bf-6': 'cost' };
  const goto = id => T.storyGo(SECTION_PAGE[id] || id);

  /* ================================================================== the whole trip, for paper */
  /** Every page of the trip one after another, plain and printable (built on demand before printing; see app.js). */
  function printHtml() {
    const t = S.trip, fromN = cityOf(t.from), toN = cityOf(t.to), m = T.activeMode(), b = T.calcBudget(), num = T.stopNumbers(), n = S.plan.days;
    const h = [];
    h.push(`<header class="pr-head"><p class="eyebrow">TPVM trip plan</p><h1>${esc(fromN)} → ${esc(toN)}</h1>
      <p>${esc(T.dayLabel(1))} – ${esc(T.dayLabel(n))} · ${plural(n, 'day')} · ${plural(t.travelers, 'traveller')} · ${styleName(t.tier)} style</p></header>`);
    h.push(`<section class="pr-sec"><h2>Getting there</h2><p><b>${m ? esc(m.name) : 'Travel'}</b>${m ? ` · ${fmtMin(m.time)} one way · ${esc(m.per)}` : ''}</p>
      <p>${esc(fromN)} → ${esc(toN)}: ${esc(driveTo().text)}.</p>${m?.note ? `<p class="pr-note">${esc(m.note)}</p>` : ''}</section>`);
    const picks = pickStays().filter(Boolean);
    h.push(`<section class="pr-sec"><h2>Where to stay</h2>${S.stayPick ? `<p>Your base: <b>${esc(S.stayPick.name)}</b>, about ${range(T.priceOf('stay', S.stayPick.base * .9).total, T.priceOf('stay', S.stayPick.base * 1.2).total)} a night with taxes.</p>` : ''}
      ${picks.length ? `<ul>${picks.map(({ tier, p }) => `<li><b>${esc(p.name)}</b> (${TIERS[tier][0]}, ${esc(kindName(p.tags.tourism))}): ${range(T.priceOf('stay', nightlyBase(p) * .85).total, T.priceOf('stay', nightlyBase(p) * 1.25).total)} a night</li>`).join('')}</ul>` : ''}
      <p>Distances are measured from ${esc(S.base.name)}.</p></section>`);
    for (let d = 1; d <= n; d++) {
      const items = dayItems(d), r = S.routes[d], ready = !!(r && !r.pending), sc = daySchedule(d);
      const rows = items.map((it, i) => {
        const g = legOf(ready ? r.legs?.[i] : null), p = it.place, mins = dwellOf(it), s = sc?.rows[i];
        return `<li><b>${num[it.key]}. ${esc(p.name)}</b> <span class="pr-k">${s ? `${clock(s.arrive + s.wait)} – ${clock(s.depart)} · ` : ''}${esc(kindOfPlace(p))} · about ${fmtMin(mins)} here${g ? ` · ${fmtKm(g.dist)}, ${fmtMin(g.min)} ${g.walk ? 'on foot ' : ''}from ${i ? 'the previous stop' : 'your base'}` : ''}${s?.warn ? ` · ${esc(s.warn)}` : ''}</span>${p.blurb ? `<br><span class="pr-b">${esc(p.blurb)}</span>` : ''}</li>`;
      }).join('');
      const back = ready && r.legs?.[items.length] ? `<p class="pr-note">Back to your base: ${fmtKm(r.legs[items.length].dist)}, ${fmtMin(r.legs[items.length].dur)}.${r.dist ? ` Driving in all: ${fmtKm(r.dist)}, ${fmtMin(r.dur)}.` : ''}</p>` : '';
      h.push(`<section class="pr-day"><h2>Day ${d} · ${esc(T.dayLabel(d))} · ${esc(dayTitle(d))}</h2>
        ${d === 1 && driveTo().min ? `<p class="pr-note">Travel ${esc(fromN)} → ${esc(toN)}: ${esc(driveTo().text)}.</p>` : ''}
        ${rows ? `<ol>${rows}</ol>${back}` : '<p>Nothing planned: a free day.</p>'}
        ${d === n && n > 1 && driveTo().min ? `<p class="pr-note">Then head back to ${esc(fromN)}: ${esc(driveTo().text)}.</p>` : ''}</section>`);
    }
    h.push(`<section class="pr-sec"><h2>What to eat</h2>${foodBlock(t.to)}</section>`);
    h.push(`<section class="pr-sec"><h2>Good to know</h2>${knowBlock()}</section>`);
    h.push(`<section class="pr-sec"><h2>Estimated cost</h2><table class="pr-cost"><tbody>${b.rows.map(r => `<tr><td>${esc(r.k)}${r.sub ? `<br><small>${esc(r.sub)}</small>` : ''}</td><td>${range(r.lo, r.hi)}</td></tr>`).join('')}
      <tr class="pr-tot"><td>Total, all taxes included</td><td>${range(b.lo, b.hi)}</td></tr></tbody></table>
      <p>About ${range(b.lo / t.travelers, b.hi / t.travelers)} per person; around ${money(b.tax)} of it is taxes, fees, fuel and tolls.</p>
      <p class="pr-note">${esc(T.DISCLAIMER)}</p>
      <p class="pr-note">Places: © OpenStreetMap contributors (ODbL). Descriptions: Wikipedia and Wikivoyage (CC BY-SA 4.0). Photos: Wikimedia Commons. Weather: Open-Meteo. Printed ${esc(new Date().toLocaleDateString())}.</p></section>`);
    return h.join('');
  }

  return { book, home, refresh, pickMode, pickStay, goto, rail, banner, pins: pinsFor, dayTitle, printHtml, daySchedule, INTERESTS, PACES };
})();
