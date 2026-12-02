# TPVM – Trip Planning Without Mess

An omni-channel travel planner: flights, trains, buses, cabs, stays, local rides, food and shopping on one map, with distance, time and all-in price estimates.

Static web app: no build step, no accounts, no API keys, nothing paid.

## Run

Serve the folder with any static file server, for example:

```bash
python -m http.server 5174
```

Then open http://localhost:5174.

## What it does

One question starts everything: *Where to next?* Say it in plain words ("3 days in Jaipur from Delhi, for 2") on the full-screen start page or in the assistant box at the bottom of the panel. There is no sign-in and no form to fill first. Once there is a trip, the panel has three modes:

| Mode | Content |
| --- | --- |
| **Your trip** | The trip, one page at a time, with a **rail of steps** beside it: Overview, Getting there, Stay, Day 1 … Day N, Eat, Tips, Cost. Every choice you make (a way of travelling, a stay, a pace, a swapped stop) flows into the others and into a running total. See below |
| **Explore** | **Sights, Eat, Stay, Shop, Rides** on the map with photos, descriptions, road distance and drive/walk time from your base, plus live search of places near your destination (OpenStreetMap, Wikivoyage, Wikipedia and one-click web search). Tap **Add to plan** on anything |
| **On the road** | **On the way:** petrol pumps, food, cafes, ATMs, hospitals, pharmacies, EV charging, toilets, car repair and sights along your road route, in driving order, plus free-text search such as "dhaba". **Stations:** nearby airports and railway stations |

The trip pill in the top bar shows the route, dates, travellers and style; click it to edit them, or to open one of **Your trips** (the last 12 are kept in this browser, newest first). **New trip** starts over and keeps the current one in that list.

**Share** offers:

- **Copy link**: the whole trip packed into the address (`#t=…`, compressed), so whoever opens it sees the same plan. Nothing is uploaded: the link *is* the trip. A link is read strictly (only fields of the right type and size), and opening one adds it to Your trips.
- **Copy as text**, **Print / save as PDF** (every page of the trip, one after another, laid out for paper).
- **Calendar (.ics)** with one event per stop at the day timeline's times, **GPX** for GPS apps and **KML** for Google Earth or My Maps (stops and each day's route).

Removing a stop, moving it, putting a day in order, removing a day or changing the trip's style shows an **Undo** for 8 seconds; it puts back the whole trip as it was (style, travellers, dates, way of travelling, stay, base and plan). Every stop has **Move to…** another day. A stop you add yourself is kept when the days are re-planned.

**Same names, no roads, no railways.** When two places share a name (Manali in Himachal Pradesh and in Tamil Nadu, London in England and in Ontario), the assistant plans for the better-known one (the one a travel guide points at, then Wikipedia page views) and offers the other as a one-tap switch. A whole state or region such as Goa, Kerala or Coorg gets a question instead: "Where would you like to base yourself?", with up to eight places to tap. A name matched only by a loose spelling is never used silently: the assistant asks "Did you mean…?" first. A sentence that names a new destination starts a fresh trip (two weeks from today, comfort style, 2 travellers, plus whatever it says); only the starting point carries over when none is given. When no road joins the two ends (Chennai to Port Blair), only the flight is offered, with a note to check ferries; a road guessed while the routing service is down is never used across countries or over 1,500 km. The train is offered only when a railway station lies within 60 km of both ends (not to Leh or Port Blair), and a railhead 25–60 km out is named on the card ("Nearest station: Kalka, 47 km from Shimla").

**Offline:** once loaded over `https` or `localhost`, a service worker (`sw.js`) keeps the app itself and the parts of the data pack you have used, so a saved trip still opens without a connection (map tiles, routing and live searches still need the network). A small chip says when you are offline. The app's own files are always revalidated with the server, and every pack file carries the pack's build stamp in its address (`?b=…`), so a rebuilt pack is picked up without clearing the browser cache.

Every place type has its own icon and colour on the map and in the lists. Hovering a stop in the trip lights up its pin on the map.

The map is a vector map you can zoom, rotate and tilt. The **3D** button tilts it to show buildings, and **Detailed / Light / Bright** switches the map style (Light is the default: routes and pins stand out best on it). A small marker travels your route (a plane along the flight arc, a dot along the road).

**What each day covers, on the map.** The map follows the page you are on. A wide **banner across the top of the map** says what the page is about; on a day it gives the day's theme ("Forts, palaces & temples"), the driving distance and time, and the whole route in order, **with the distance and time between every pair**: Start → 693 m → 1 first stop → 4.2 km → 2 second stop … → Back (click a stop to fly to it). A day's map shows **only that day**: its route, its numbered pins and a **distance badge on every stretch of the road** ("4.2 km · 12 min", with a dashed ↩ badge for the way back); the long journey line and the other days are hidden so nothing competes with it. Each day has its own colour, with arrows showing the direction of travel. Stops are **clean numbered pins** (one number across the whole trip, never repeating), and each pin's **name tag and each distance badge are placed where they fit**: right, left, above or below, and left off rather than overlapping another tag or pin (the banner and the page still list every stop). Choosing a day zooms to it and fades the other days back; zoomed far out, the stops collapse into one marker with a dot per day. **Tour the trip** in the banner runs through all of it, a few seconds per page.

## The assistant

The box at the bottom of the panel is always there. Tell it where you want to go, or paste your itinerary, and it finds the places, draws the route, works out distances and times, and fills in the trip. While it works, a sheet slides up with its progress; when the trip is ready the sheet goes away and the Overview opens. Answers to questions ("how do I get around Ooty?") stay in the sheet until you hide it.

- **Plan:** "3 days in Jaipur from Delhi for 2, visit Amber Fort and Hawa Mahal". It understands Indian names and aliases (Bangalore, Bombay, Ooty…), dates ("12 Dec"), group size, budget or luxury, and pasted itineraries such as "Day 1: Charminar, Golconda Fort. Day 2: Ramoji Film City". Nearby stops share a day, and open days can be filled with nearby sights.
- **Change:** "Same trip, premium style", "Same trip for 4 travellers", "Add a day".
- **Follow up:** "how much will it cost?", "petrol pumps on the way", "pharmacy near the hotel", "add Jantar Mantar to day 2", "optimise the order".
- **Ask:** "how do I get around Ooty?" is answered by quoting the Wikivoyage guide. If the guide doesn't cover it, the assistant says so rather than guessing.

**How it works, and what it is not.** There is no off-the-shelf open model specialised in Indian travel, and this project does not claim one. Instead:

- *Instant mode (default):* a rules-based reader tuned for Indian trip phrasing. No download, works on any device.
- *Optional on-device AI:* tick it in the chat's settings (the ⓘ button). A small open model (Qwen2.5, Apache-2.0) runs **in your browser** through [WebLLM](https://webllm.mlc.ai) (needs WebGPU: recent Chrome or Edge). Choose Light (0.5B, about 400 MB) or Better (1.5B, about 1 GB); it downloads once and is cached. Nothing you type leaves your device. It helps with messier wording and can rephrase a guide quote.
- *Safeguards:* the AI is only used when the rules can't read a message, and nothing it extracts is used unless it actually appears in what you typed. It never supplies distances, times or costs. Those always come from the portal's own data (OpenStreetMap, road routing, the Indian tax and price model). Any AI rephrasing is rejected if it contains a number, month or name that isn't in the quoted guide text.
- *Speed:* instant mode answers in seconds. The AI step took about 35 seconds on a laptop with integrated graphics.
- *Realistic days:* each day has a time budget for sightseeing (travel between stops plus time at each): about 5 h relaxed, 7 h balanced, 9 h packed. A long drive uses up the first day (about 2½ h left after 4 h on the road, none beyond 8 h) and a long way home shortens the last. Stops are grouped by real road times between them (an OSRM table), the groups are balanced to fit each day's budget, and each day is put in the shortest order that ends back at the base. Each stop gets a typical time there (a fort about 2 h, a temple about 40 min) that you can change on the day page. A day holds at most 3 stops when relaxed, 4 balanced and 6 packed, and a spare slot stays empty rather than being filled with a minor sight. After a flight the arrival day gets about half a day. An island reached by boat is planned as a half-day trip and marked "By boat"; peaks, passes and places with no road to them are left out.
- *What a change re-plans:* changing travellers, style or dates only updates the trip and its cost. Changing the number of days, the pace or the interests re-plans the sights, and stops you added yourself stay on their day.
- *Famous places first:* sights are ranked mainly by their Wikipedia page views (a few batched lookups per plan, cached for 30 days), with the number of sources that know a place as the tie-breaker, so Amber Fort and Hawa Mahal come before a little-known dam. Hotels, bridges and gates are kept out, and a beach town gets its beaches. If Wikipedia does not answer in about 15 seconds, the ranking falls back to the sources count alone.
- *Sights without a travel guide:* the assistant uses the Wikivoyage list when there is one. Otherwise (a pilgrimage town like Pandharpur has no page) it takes notable places with a Wikipedia article within about 28 km, then the map's own temples, forts and attractions, with parks only as a last resort. If few sights are mapped it says so instead of padding the days.
- *Photos:* shown only when they are the right place: the stop's own Wikipedia article image, then an article found by its name, then a Wikimedia Commons photo taken within about 120 m. Nothing is guessed, so some stops show an icon instead. Photos are hotlinked from Wikimedia (open one in a map popup for its source page).
- *Sights further out:* besides places within about 28 km, the assistant reads the links in the town's and district's Wikipedia articles (up to about 45 km), and treats a village or small town as a sight only if its own article calls it a tourist or pilgrimage place (Ganpatipule, Velneshwar). Plain temples are capped at a few, more in a pilgrimage town, so they do not crowd out forts, beaches and viewpoints.
- *India-specific* comes from the data and rules (places, GST and fee model, local words like "dhaba" and "chemist"), not from a fine-tuned model. Fine-tuning a small model on Indian travel text would be a separate project.

### Your trip, page by page

A plan is read in the order a traveller decides things, **one focused page per step**, with the map playing alongside. The rail beside the page lists the steps (on a phone it is a row of chips under the map); the page ends with **Back** and **Next** so the trip can be read straight through, and a slim bar at the end of each page gives the running total.

0. **Overview**: the whole trip on one page: how you travel, where you stay, and a card for every day naming the places it covers (with its theme and date), then food, weather and cost. Change the style, travellers, days, pace and interests here.
1. **Getting there**: every way to travel (train, bus, cab, self-drive, flight when far enough) with time, all-in cost, pros and cons, and a recommendation (lowest price plus the value of your time for your travel style). Tap one: the map shows that journey and the cost uses it. The train and bus options name the nearest station, and an **Arriving in …** block lists the nearest **railway stations**, **bus stations**, **airports** (with their codes, searched out to 250 km when none is close; a cab time and fare to the centre) and named **bus stops** to the centre (or your chosen base), numbered like the pins on the map, each with its distance, an auto ride time and fare estimate, and a directions link. A collapsed section lists the airports and stations where you start. The flight option names the airports at both ends. Stations come from the local data pack; bus stops are fetched live from OpenStreetMap when its servers answer (otherwise a Google Maps link is offered). Which trains and buses actually run on your route is left to IRCTC, RedBus and the operators.
2. **Where to stay**: up to three picks from the map data (budget, comfort, premium), numbered to match the map, with a typical nightly price, pros and cons worked out from the data (distance to the centre and station, stars, website, Wi-Fi), and review links for Google Maps, Tripadvisor and Booking.com. Reviews themselves are not stored: free data has none. **Use as my base** re-measures every distance in the plan from that stay.
3. **Day 1 … Day N**: a heading for the day's theme, a plain sentence on what it covers ("4 places: Albert Hall, Jantar Mantar, City Palace and Moti Dungri. 23 km of travel in all; out from 9 am to about 5:30 pm"), then the route as a **timeline** with clock times: a numbered dot per stop on one line, and the distance and time to the next stop written on the line between them ("26 km · 43 min by road from stop 6"; a stretch under about 1.2 km is shown as a walk). Each stop is a card with its arrival and departure ("10:15 am – 12:15 pm"), the time there (− and + change it by 15 minutes), its opening hours and entry fee when the map data has them, a description and a photo. A day starts at 9 am; on the arrival day it starts after the journey (and check-in). Lunch shows as a slim row. When the opening hours clash with the plan, the stop says so plainly ("Closed on Mondays", "Opens at 9:30 am — you arrive at 8:45 am") with one tap to move it to a day it is open. The day ends with the time you are back at your base, and a note when that is after dark (sunrise and sunset come with the forecast, so only for the next 16 days) or longer than the pace allows. A public holiday or festival on that date is named. Forecast per day (rain-likely days get a note). Move, remove or add stops, put a day in its best order (real road times, back to the base), open it in Google Maps. Opening hours are read only in their common forms; anything unusual is left unread rather than guessed.
4. **What to eat**: dishes to try (hand-written regional and city lists in `js/dishes.js`, plus Wikivoyage's eat listings) and the best-documented places to eat near your base, numbered to match the map, with national chains ranked lower.
5. **Good to know**: the weather for your dates (Open-Meteo), the **best time to visit** (a 12-month strip of typical highs, lows and rain days from the last 3 years, each month rated in words, your trip's month marked, and one plain sentence such as "December is one of the best months for Jaipur: mild days around 23°, almost no rain"), the **air quality right now** (US AQI and PM2.5, with advice when it is unhealthy), a short guide excerpt, travel habits and, for India, **emergency numbers** you can tap to call.
6. **Cost**: all-in estimate that follows your choices. Every price is marked as an estimate.

The Overview also lists **holidays and festivals** that fall in the trip (or the day either side), national ones plus the destination state's, with a note to expect crowds, higher prices and some closures; and a day card shows a one-line "9 am – 5:30 pm · 2 warnings" only when that day has something to flag.

**Pace** (relaxed, balanced, packed) and **interests** (heritage, spiritual, nature, beaches, museums) on the Overview re-plan the days: the pace sets each day's time budget (above), and an interest lifts matching places and drops the rest.

Place names are matched by sound as well as spelling, so "chatrapati samjhaji nagar" finds Chhatrapati Sambhajinagar (and "Aurangabad" still works).

### What is deliberately not included

Features that free data can't support well were removed rather than faked. In a check on Jaipur, only 7% of restaurants carried a vegetarian tag, 1% of stays a star rating and only 3 rental shops were mapped. So there is no veg-only filter, no per-hotel price or star sort, no rental-shop list and no live fares or availability. Prices are category-level estimates and booking buttons open the provider's own site.

**Which trains run on a route** also stays out: the only current open timetable for Indian Railways is unofficial and has no licence, and the openly licensed one is from 2016. The Getting there page says where the stations are and leaves timetables to IRCTC.

"Use as base" on any stay re-measures every distance from that hotel.

## Prices and taxes (estimates)

Every price shown is an **estimate**: a typical market base price plus itemised taxes and fees, so you see the full picture. Open *See taxes, fees & tolls* on a travel option for the split.

| Item | Taxes / fees modelled (India) |
| --- | --- |
| Flights | Fuel surcharge, 5% GST, airport user fee & security, booking fee |
| Train | Reservation fee, superfast surcharge, 5% GST on AC classes, IRCTC fee |
| Bus | 5% GST on AC coaches only (non-AC fares carry none), online booking fee |
| Cab | 5% GST, highway tolls, inter-state permit when the states differ |
| Self-drive / rentals | 18% GST, fuel and tolls both ways (refundable deposit not included) |
| Hotels / stays | GST by room price: 5% up to ₹7,500 a night, 18% above, plus a platform fee |
| Food | 5% GST and a typical service charge |

Outside India, broad averages are used (VAT / sales tax, airport charges, hotel occupancy tax). The rules live in `js/config.js` (`tax` per region), so they are easy to update when rates change.

These are **approximate planning prices, not quotes**. Actual prices vary by date, demand, class and provider, and tax rules change. The app shows a disclaimer next to them. Confirm on the booking site before you pay.

## Local India data pack (optional, recommended)

The app works with live services only, but those are slow and often busy (the public Overpass server kept returning errors, Nominatim allows one request a second). For India you can build a **local pack** once and the app reads it from disk instead: places, services, towns, regions, travel guides, blurbs and photo links, all in `data/pack/` (about 80 MB).

Build it (needs Python 3.11, `pip install osmium shapely requests`; about 1.9 GB of downloads):

```bash
bash tools/download.sh                 # India OpenStreetMap extract, Wikivoyage dump, Wikipedia coordinates, state boundaries
python tools/build_all.py              # osm, services, voyage, pack, regions and check (about 6 minutes)
python tools/build_all.py wikipedia    # Wikipedia enrichment (about an hour, throttled, resumable)
python tools/build_all.py pack         # later: re-merge only (about a minute)
python tools/build_all.py holidays     # regenerate js/holidays.js (needs pip install holidays)
```

What goes in, and how it is used:

| Source | Becomes | Used for |
| --- | --- | --- |
| OpenStreetMap (Geofabrik India extract) | about 200,000 sights, stays, food, shops, stations and airports in 0.25 degree cell files, plus a gazetteer of about 28,000 cities, towns and suburbs | the Explore, Stay and Travel tabs, the assistant's sights, instant town search without Nominatim, airports and stations without Overpass |
| Wikivoyage | about 1,600 Indian destination guides, and their listings matched to places | the Trip tab text, and a score boost for places travel writers recommend |
| Wikipedia | descriptions, photos and Wikidata links for notable places, merged by Wikidata id | place cards, map photos, plan blurbs, and Wikipedia-only sights OpenStreetMap lacks |

Each place gets a score (how many sources know it); the assistant uses it as the tie-breaker behind Wikipedia page views, and on its own when page views are unavailable, so a fort with a Wikipedia article and a guide listing beats the fifth plain temple. If a town or a cell is not in the pack, the app falls back to the online services automatically. `data/raw/` and `data/pack/` are git-ignored; the build scripts in `tools/` are the source of truth.

The pack also holds services for "on the way" search (fuel, ATMs, hospitals, pharmacies, toilets, EV charging, repair, rest areas) as a `svc` category in the cells, and `regions.json` (states and regions such as Goa, Kerala, Ladakh and Kodagu, each with its best places). Not in the pack: road routing (OSRM) and map tiles.

With the pack, **On the way** searches for fuel, ATMs, hospitals, pharmacies, toilets, EV charging, car repair, food, cafes, hotels and sights read the whole route from it at once, in driving order, without Overpass; "pharmacy near the hotel" reads it around your base. Anything the pack lacks falls back to the live services. A route that is only an estimate (the router did not answer) has no line to search along, so On the way stays off.

`tools/check_pack.py` checks a built pack (counts per category, manifest and cell files agree, services along the Mumbai–Pune highway, region spot checks, total size); `build_all.py` runs it at the end.

## Data sources (all free)

- [MapLibre GL JS](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) vector tiles (free, no key): smooth zoom and rotation, crisp labels, 3D buildings
- OpenStreetMap data via Overpass (places), with Nominatim as backup when Overpass is busy
- Photon (komoot) – place suggestions while you type (Nominatim's usage policy forbids autocomplete; pressing Plan still resolves the place with Nominatim or the local gazetteer)
- OSRM – road distance and time (driving), full time matrices between a day's stops, and walking routes. Its times assume free-flowing roads, so the app multiplies driving times by 1.5 for India (1.15 elsewhere): Kalyan to Pandharpur is 354 km, about 6 h 40 min rather than the raw 4 h 24 min. The factor is `roadFactor` in `js/config.js`
- Wikipedia and Wikimedia Commons – notable places around a town (geosearch and article links), short descriptions, photos, page views (for ranking sights), and the town's proper centre point (the map service sometimes returns the middle of a wider area)
- Wikivoyage – local food / shopping / sights text (CC BY-SA)
- Open-Meteo – 16-day forecast with sunrise and sunset, monthly normals from the last 3 years (archive API), and current air quality
- [python-holidays](https://github.com/vacanza/holidays) (MIT) – Indian public and optional holidays, national and by state, baked into `js/holidays.js` at build time (2026–2028; dates of lunar festivals are marked when estimated)

**When a service is busy.** Every request has a timeout and is retried with backoff on a network error, a timeout or a busy answer (429, 502–504). Routing tries the public OSRM server, then the FOSSGIS one (`routing.openstreetmap.de`); Overpass tries four servers in turn. When routing fails altogether, road options stay on offer with a straight-line estimate marked *approx.* (not across countries or beyond 1,500 km, and not when the router says no road exists). Answers are cached in memory and, for slow-changing data (climate normals, guides), in local storage, with size limits.

## Limits

- Fares and room prices are distance/category-based **estimates**. The buttons open each provider's own site, where you can see real prices. There is no booking or live availability.
- OSM coverage varies: small towns have fewer listed hotels, restaurants and rentals, and many places have no opening hours or fee mapped (then the day page simply does not show them).
- Clock times are a plan, not a promise: they use typical time at each kind of place, road times with India's traffic factor, a 45-minute lunch and a 9 am start.
- The air quality is the reading now, not a forecast for your dates. The best-months strip is a 3-year average, not a forecast.
- The public OSRM / Overpass / Photon servers are for light use. Wikipedia limits page-view lookups too: after many plans in a row from one address, sights are ranked without them for a while.
- Trips outside India work but plan slowly (half a minute or more), because nothing comes from the local pack.
- A foreign place that shares its exact name with an Indian town resolves to the Indian one ("Bali" is a town in Rajasthan); add the country to get the other.
- Sight lists are only as good as the map data: a beach or monument missing from OpenStreetMap and Wikipedia will not be suggested, and a day can mix two sides of a spread-out destination such as Goa.

## Tests

```bash
node tests/run.mjs
```

Plain Node (no packages): the trip-sentence parser, the day planner (time budgets, ordering, opening hours, schedules) and the sight ranking.

## Files

- `index.html`, `manifest.webmanifest`, `icons/`
- `sw.js` – the offline shell (app files network first and revalidated, stamped pack files cache first, nothing else cached)
- `js/config.js` – categories, search topics, regional price and tax models (India in ₹, everything else in $), emergency numbers
- `js/pack.js` – reads the local India data pack (places and services by cell, along a route, town search, guides, regions)
- `js/api.js` – network layer, retries, mirrors and caching (tries the pack first, then the online services)
- `js/share.js` – the trip as a link, a strict reader for links and saved trips, and the .ics, GPX and KML exports
- `js/planner.js` – the day-planning maths: time at a stop, opening hours, stop order, day groups, the day's clock (no DOM, tested in Node)
- `js/holidays.js` – generated list of Indian holidays and festivals
- `js/app.js` – state, map (numbered pins and name-tag placement), the Explore and Road views, itinerary, saved trips, share and undo, and the banner and rail
- `js/brief.js` – the start page, the rail, the map banner, and every page of the trip (overview, travel, stay, days with their timeline, eat, tips, cost), and the print view
- `js/dishes.js` – hand-written regional and city dish lists
- `js/assistant.js` – the chat assistant (language rules, sights, day planning, optional on-device AI)
- `css/styles.css`, `css/brief.css`, `css/ui2.css`, `css/atlas.css` – base styles, option cards, the warm theme, and the current layout (rail, day pages, banner, pins and start page live in `atlas.css`, loaded last)
- `tests/run.mjs` – the Node tests
- `tools/` – the pack build scripts: `download.sh`, `build_osm.py`, `build_services.py`, `build_wikivoyage.py`, `build_wikipedia.py`, `build_pack.py`, `build_regions.py`, `build_holidays.py`, `check_pack.py`, `build_all.py`, `common.py`
