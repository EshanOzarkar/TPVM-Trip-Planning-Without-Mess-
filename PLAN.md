# TPVM improvement plan (2 Dec 2026)

Based on a full read of the code, a run of the app, and web research on open data and open-source planners.
Rule kept throughout: static site, no build step, no accounts, no API keys, nothing paid.

## What the review found

**Bugs that affect users today**
- Share button throws on every click (`app.js:1851`, `T` is not in scope).
- Long trips can get stuck on Flight: the mode is chosen during a render, before the road route arrives (`brief.js:549`).
- Choosing a stay reshuffles the stay list, because picks are measured from the chosen hotel (`brief.js:187-216`).
- Wrong towns from misspelling match: "Coorg" → Churu, "Paris" → Pahari, "Sikkim" → Hikkim (`api.js:47`).
- With a trip open, "petrol pumps" or "pharmacy" is read as a new destination (`assistant.js:152`).
- Parser misses: "5 nights in Goa from Mumbai", "Delhi-Manali 6 days", "Delhi to Agra to Jaipur", "next weekend", "in December", "2 adults and 2 kids", "luxury trip, budget 2 lakh".
- If the road route fails, train, bus, cab and self-drive all vanish (`app.js:856,956`).
- Stay GST slab is out of date ("nil up to ₹1,000"; it is 5% up to ₹7,500, 18% above). Bus GST is applied to non-AC too.
- Plan days and trip nights can disagree, so the cost page and the day list do not match.
- Races: old autocomplete answers overwrite new ones; "New trip" does not cancel in-flight loads.
- Famous places lose to obscure ones: Jaipur gets Neota Dam (score 9) ahead of Amber Fort (8) and Jal Mahal (5).

**Weak spots**
- No retry, backoff or mirrors: OSRM, Open-Meteo and Wikimedia are single points of failure; `overpass-api.de` returned 502 today.
- Day planning is nearest-neighbour on straight-line distance: no time at each stop, no day time budget, no opening hours, lopsided days.
- About 20–30 full re-renders while a trip builds; a journey animation that never stops.
- Keyboard users cannot pick a travel mode or an autocomplete suggestion; Share and New trip are hidden on phones.
- One saved trip, no link sharing, no export, no offline use.
- About 15% of the CSS and ~60 lines of JS are dead.

## Open sources to use (all verified keyless and browser-callable, or baked at build time)

| Source | Licence | How | Gives |
| --- | --- | --- | --- |
| Wikipedia pageviews REST API | CC0 | live, cached | popularity, so Amber Fort outranks Neota Dam |
| OSRM `/table` full matrix + FOSSGIS `routing.openstreetmap.de` | ODbL data | live | real road times between stops; a routing mirror |
| Open-Meteo archive API | CC BY 4.0, non-commercial free tier | live, cached 30 days | monthly normals: best months to visit |
| Open-Meteo air quality + sunrise/sunset fields | same | live | AQI and daylight on the Tips and day pages |
| python `holidays` (vacanza) | MIT | build time → `js/holidays.js` | Indian holidays and festivals during the trip |
| OSM `opening_hours` / `fee` tags (already in the pack) | ODbL | in app | "closed on Monday" warnings |
| OSM fuel, ATM, hospital, pharmacy, toilets, EV, repair | ODbL | pack rebuild | "on the way" search without Overpass |
| Wikivoyage hierarchy (already downloaded) | CC BY-SA | pack rebuild → `regions.json` | "Goa" / "Kerala" offer the top places in the state |
| Photon (komoot) | Apache-2.0 / ODbL | live | typeahead (Nominatim forbids autocomplete) |
| Overpass mirrors (kumi, private.coffee, mail.ru) | ODbL | live | fallbacks when the main server is busy |

Ideas borrowed from open-source planners (TREK, AdventureLog) and the tourist-trip-design literature (Gavalas 2014, Vansteenwegen 2011): share link, saved trips, GPX/KML/ICS export, print view, offline PWA, move stops between days, time-budgeted day clustering with 2-opt ordering.

## What gets built now

**Wave 1 (four agents in parallel, separate files)**
1. *Network and data layer* (`api.js`, `pack.js`, `config.js`): retry with backoff, mirrors, bounded caches, geocode fix, Photon typeahead, road matrix, pageviews, climate normals, air quality, sunrise/sunset, tax fixes.
2. *Assistant and planner* (`assistant.js`, new `planner.js`, `tests/`): parser fixes, popularity-aware sight ranking, time-budgeted day clustering, 2-opt ordering with the return leg, visit durations, opening-hours reader, Node tests.
3. *UI* (`app.js`, `brief.js`, CSS, `index.html`, new `sw.js`, `manifest.webmanifest`): the bug fixes above, batched rendering, keyboard and mobile access, share link, saved trips, GPX/KML/ICS export, full print view, move stop to another day, undo, offline shell, dead code removal.
4. *Data pack tools* (`tools/`): services category, Wikivoyage text fixes, `regions.json`, `holidays.js`, pack rebuild.

**Wave 2 (one agent, after wave 1)**: put the new data on screen. Day timeline with clock times and closed-day warnings, daylight, best-months chart, air quality, holidays in the trip, state-destination picker, "on the way" from the pack, README.

**Wave 3**: scenario testing in the browser and with the Node tests, then fixes.

## Left for a decision or a later round
- **Which trains run on a route.** The only current timetable is an unofficial GTFS with no licence (Neo2308/indianrailways-gtfs, data from Nov 2025); the CC0 one (datameet) is from 2016. Needs your call.
- Multi-city trips as a first-class model (now: the first destination, with later towns added as stops when close).
- Splitting `app.js` into modules, MapLibre 4 → 6, terrain, dark mode, Chrome built-in AI, Overture places, city bus/metro GTFS, currency conversion, offline map tiles.
