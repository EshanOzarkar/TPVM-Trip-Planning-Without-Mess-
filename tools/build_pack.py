"""Step 4: merge OpenStreetMap, Wikipedia and Wikivoyage into the pack the app reads (data/pack/).

  data/pack/manifest.json     what is in the pack: cells, guides, counts, sources, build date
  data/pack/cells/<y>_<x>.json  places for one 0.25 degree cell: {see, stay, food, shop, transit, svc: [place, ...]}
                              (svc = fuel, ATM, hospital, pharmacy, toilets, EV, repair; from build_services.py)
  data/pack/regions.json      states and regions with their best places (written by build_regions.py, after this step)
  data/pack/towns.json        cities, towns, suburbs and known villages (the local gazetteer)
  data/pack/guides/<slug>.json  one Wikivoyage destination guide each (text and listings)

A place: {i key, n name, a lat, o lon, s score, t tags, d blurb?, m photo?, w wikipedia title?}
"""
import json
import math
import os
import re
import shutil
import time
import zlib
from collections import defaultdict

from shapely.geometry import Point, shape
from shapely.strtree import STRtree

from common import CELL, PACK, RAW, WORK, cell_key, jdump, jload, log

CAPS = {'see': 2500, 'stay': 600, 'food': 800, 'shop': 500, 'transit': 400, 'svc': 1500}
SVC_PRIO = {'hospital': 0, 'fuel': 0, 'charging_station': 1, 'pharmacy': 1, 'rest_area': 1, 'services': 1, 'clinic': 2,
            'car_repair': 2, 'tyres': 2, 'toilets': 2, 'bank': 3, 'atm': 3}   # lower is kept first when a cell is over its cap
GENERIC = {'shri', 'shree', 'sri', 'the', 'of', 'and', 'temple', 'mandir', 'mandira', 'fort', 'garh', 'gad', 'killa', 'beach', 'park',
           'garden', 'gardens', 'museum', 'palace', 'mahal', 'devi', 'dev', 'ji', 'old', 'new', 'near', 'view', 'point', 'masjid', 'mosque',
           'church', 'math', 'ashram', 'lake', 'dam', 'hill', 'caves', 'cave', 'mata', 'maharaj', 'sthan', 'devasthan', 'complex'}


def toks(s):
    return [w for w in re.sub(r'[^a-z0-9 ]', ' ', s.lower()).split() if len(w) > 1]


def sig(s):
    t = toks(s)
    g = [w for w in t if w not in GENERIC]
    return set(g) if g else set(t)


def close(a, b):
    if a == b:
        return True
    if min(len(a), len(b)) < 5 or abs(len(a) - len(b)) > 1:
        return False
    i = j = e = 0
    while i < len(a) and j < len(b):
        if a[i] == b[j]:
            i += 1; j += 1; continue
        e += 1
        if e > 1:
            return False
        if len(a) > len(b): i += 1
        elif len(a) < len(b): j += 1
        else: i += 1; j += 1
    return e + (len(a) - i) + (len(b) - j) <= 1


KINDS = {'temple': {'temple', 'mandir', 'mandira', 'devasthan', 'math', 'ashram', 'samadhi', 'gurudwara', 'gurdwara'}, 'fort': {'fort', 'garh', 'gad', 'killa', 'fortress'},
         'palace': {'palace', 'mahal', 'wada'}, 'beach': {'beach'}, 'museum': {'museum'}, 'lake': {'lake', 'dam', 'reservoir'}, 'park': {'park', 'garden', 'gardens', 'udyan', 'bagh'},
         'mosque': {'masjid', 'mosque', 'dargah'}, 'church': {'church', 'cathedral'}, 'point': {'point', 'viewpoint'}}


def kind_of(name):
    w = set(toks(name))
    return next((k for k, v in KINDS.items() if w & v), None)


def similar(a, b):
    """True if two place names probably mean the same place (same distinctive words, and not a fort versus a temple)."""
    A, B = sig(a), sig(b)
    if not A or not B:
        return False
    ka, kb = kind_of(a), kind_of(b)
    if ka and kb and ka != kb:
        return False
    exact = len(A & B)
    fuzzy = sum(1 for x in A if any(close(x, y) for y in B))
    small = min(len(A), len(B))
    big = max(len(A), len(B))
    return (exact >= 1 and exact / big >= 0.6) or (fuzzy >= 1 and fuzzy / big >= 0.6 and len(A) == len(B))


def hav_km(la1, lo1, la2, lo2):
    dy = (la2 - la1) * 111.2
    dx = (lo2 - lo1) * 111.2 * math.cos(math.radians((la1 + la2) / 2))
    return math.hypot(dx, dy)


NON_LATIN = re.compile('[^\u0000-\u024f\u2000-\u206f\u20b9]+')   # outside Latin, general punctuation and the rupee sign


def blurb(t, n=230):
    t = re.sub(r'\([^()]*(?:\([^()]*\)[^()]*)*\)', ' ', t or '')
    t = NON_LATIN.sub(' ', t)
    t = re.sub(r'\s+([,.;:])', r'\1', re.sub(r'\s+', ' ', t)).strip()
    if len(t) > n:
        t = re.sub(r'\s\S*$', '', t[:n - 1]) + '…'
    return t


def kind_tags(title, desc):
    """OSM-style tags that describe a Wikipedia article, so the app can give it the right icon."""
    s = (title + ' ' + desc).lower()
    if re.search(r'temple|mandir|shrine|gurdwara|gurudwara|dargah|mosque|church|monastery|samadhi|math\b|ashram', s):
        return {'amenity': 'place_of_worship'}
    if re.search(r'\bfort\b|fortress|\bgad\b|garh|killa', s):
        return {'historic': 'fort'}
    if 'palace' in s or 'mahal' in s:
        return {'historic': 'palace'}
    if 'museum' in s:
        return {'tourism': 'museum'}
    if 'beach' in s:
        return {'natural': 'beach'}
    if 'waterfall' in s or 'falls' in s:
        return {'natural': 'waterfall'}
    if re.search(r'\bdam\b', s):
        return {'waterway': 'dam'}
    if re.search(r'garden|park|sanctuary|national park', s):
        return {'leisure': 'park'}
    if re.search(r'cave', s):
        return {'natural': 'cave_entrance'}
    if re.search(r'lighthouse', s):
        return {'man_made': 'lighthouse'}
    if re.search(r'viewpoint|view point', s):
        return {'tourism': 'viewpoint'}
    if re.search(r'monument|memorial|tomb|ruins|archaeological|stepwell|baoli|gate', s):
        return {'historic': 'monument'}
    return {'tourism': 'attraction'}


SIGHT = re.compile(r'temple|mandir|shrine|fort|palace|museum|ghat|garden|park|monument|tomb|church|cathedral|mosque|dargah|dam\b|lake|waterfall|cave|math\b|ashram|beach|viewpoint|sanctuary|bridge|memorial|samadhi|gurudwara|gurdwara|stepwell|archaeological|heritage|hill|pilgrimage|tower|observatory|zoo|monastery|stupa|ruins|island|wada|bagh|mahal|gate|lighthouse|attraction|landmark|mountain|peak|reservoir|falls', re.I)
NOT_SIGHT = re.compile(r'village|town in|city in|district|taluka|tehsil|constituency|railway station|station in|school|college|university|hospital|politician|actor|cricketer|company|airport|river in|highway|film|album|people|caste|tribe|municipal|panchayat|census|footballer|writer|poet|locality|suburb|neighbourhood|neighborhood|ward of|rural', re.I)


def score_osm(cat, t, has_wiki, name=''):
    s = 0.0
    if cat == 'see':
        s += 1.0
        if t.get('tourism') in ('attraction', 'museum', 'viewpoint', 'gallery', 'zoo', 'theme_park', 'aquarium'): s += 1.0
        if t.get('historic'): s += 1.0
        if t.get('heritage'): s += 1.0
        if t.get('natural') in ('beach', 'waterfall', 'hot_spring', 'peak', 'cave_entrance'): s += 0.8
        if t.get('man_made') == 'lighthouse': s += 1.0
        if t.get('amenity') == 'place_of_worship':
            s -= 0.7
            if re.search(r'complex|samadhi|iskcon|darshan|ghat|jyotirling|shakti|ashtavinayak|devasthan|maha', name or '', re.I): s += 0.6
            if t.get('website') or t.get('contact:website'): s += 0.3
        if t.get('leisure') in ('park', 'garden', 'nature_reserve'): s -= 0.3
    elif cat == 'stay':
        s += 0.4 + (0.3 if t.get('website') or t.get('contact:website') else 0) + (0.2 if t.get('phone') or t.get('contact:phone') else 0)
        try:
            s += 0.3 * float(str(t.get('stars', '0'))[0])
        except ValueError:
            pass
    elif cat == 'food':
        s += 0.3 + (0.4 if t.get('cuisine') else 0) + (0.3 if t.get('website') or t.get('contact:website') else 0) + (0.2 if t.get('opening_hours') else 0)
    elif cat == 'shop':
        s += 0.4 + (0.3 if t.get('website') or t.get('contact:website') else 0) + (0.3 if t.get('opening_hours') else 0)
    else:
        s += 1.0 if t.get('aeroway') else 0.5
    if t.get('wikidata') or t.get('wikipedia'):
        s += 2.0
    if has_wiki:
        s += 2.0
    return max(0.0, round(s, 1))


def load_states():
    gj = jload(os.path.join(RAW, 'ne_admin1.geojson'))
    geoms, names = [], []
    for f in gj['features']:
        p = f['properties']
        if p.get('admin') == 'India' or p.get('iso_a2') == 'IN':
            geoms.append(shape(f['geometry'])); names.append(p.get('name'))
    log('  %d Indian states and territories' % len(geoms))
    return STRtree(geoms), geoms, names


def state_of(tree, geoms, names, lat, lon):
    pt = Point(lon, lat)
    for i in tree.query(pt, predicate='intersects'):
        return names[int(i)]
    i = int(tree.nearest(pt))
    return names[i] if geoms[i].distance(pt) < 0.3 else ''


def main():
    t0 = time.time()
    # ------------------------------------------------------------ load
    log('loading ...')
    osm = [json.loads(l) for l in open(os.path.join(WORK, 'osm_places.jsonl'), encoding='utf-8')]
    sett = [json.loads(l) for l in open(os.path.join(WORK, 'osm_settlements.jsonl'), encoding='utf-8')]
    wp = []
    wpf = os.path.join(WORK, 'wiki_pages.jsonl')
    if os.path.exists(wpf):
        for l in open(wpf, encoding='utf-8'):
            try:
                wp.append(json.loads(l))
            except ValueError:
                pass   # a half-written last line while the enrichment is still running
    exf = os.path.join(WORK, 'wiki_extracts.jsonl')
    if os.path.exists(exf):
        ex = {}
        for l in open(exf, encoding='utf-8'):
            try:
                d = json.loads(l); ex[d['pid']] = d['extract']
            except ValueError:
                pass
        for pg in wp:
            if pg['pid'] in ex:
                pg['extract'] = ex[pg['pid']]
    voy = jload(os.path.join(WORK, 'voyage_pages.json')) if os.path.exists(os.path.join(WORK, 'voyage_pages.json')) else []
    log('  %d OSM places, %d settlements, %d Wikipedia articles, %d guides (%.0fs)' % (len(osm), len(sett), len(wp), len(voy), time.time() - t0))
    by_qid = {p['qid']: p for p in wp if p.get('qid')}
    by_title = {p['title'].lower(): p for p in wp}

    # ------------------------------------------------------------ places
    places, seen = [], set()
    grid = defaultdict(list)    # 0.01 degree grid of 'see' places for merging

    def put(p):
        places.append(p)
        if p['cat'] == 'see':
            grid[(int(p['la'] / 0.01), int(p['lo'] / 0.01))].append(p)

    def near_see(la, lo, km):
        r = int(km / 1.1) + 1
        cy, cx = int(la / 0.01), int(lo / 0.01)
        for y in range(cy - r, cy + r + 1):
            for x in range(cx - r, cx + r + 1):
                yield from grid.get((y, x), ())

    matched_pages = set()
    for o in osm:
        key = (o['cat'], re.sub(r'\W+', '', o['n'].lower()), round(o['la'], 3), round(o['lo'], 3))
        if key in seen:
            continue
        seen.add(key)
        t = dict(o['t'])
        page = None
        q = t.get('wikidata')
        if q and q in by_qid:
            page = by_qid[q]
        elif t.get('wikipedia', '').startswith('en:'):
            page = by_title.get(t['wikipedia'][3:].lower())
        p = {'i': ('%s:%s' % (o['cat'], o['k'])), 'cat': o['cat'], 'n': o['n'], 'la': o['la'], 'lo': o['lo'], 't': t}
        if page:
            matched_pages.add(page['pid'])
            p['w'] = page['title']
            if page.get('extract'):
                p['d'] = blurb(page['extract'])
            if page.get('thumb'):
                p['m'] = page['thumb']
        p['s'] = score_osm(o['cat'], t, bool(page), o['n'])
        put(p)
    log('  merged OSM places: %d, with a Wikipedia article: %d (%.0fs)' % (len(places), len(matched_pages), time.time() - t0))

    # Wikipedia articles OpenStreetMap does not know (or knows under another name)
    added = 0
    for pg in wp:
        if pg['pid'] in matched_pages or pg.get('lat') is None:
            continue
        desc = pg.get('desc', '')
        if NOT_SIGHT.search(desc) or not SIGHT.search(pg['title'] + ' ' + desc):
            continue
        dup = None
        for q in near_see(pg['lat'], pg['lon'], 0.6):
            if similar(q['n'], pg['title']):
                dup = q; break
        if dup:
            if 'w' not in dup:
                dup['w'] = pg['title']
                if pg.get('extract'): dup['d'] = blurb(pg['extract'])
                if pg.get('thumb'): dup['m'] = pg['thumb']
                dup['t'].setdefault('wikipedia', 'en:' + pg['title'])
                if pg.get('qid'): dup['t'].setdefault('wikidata', pg['qid'])
                dup['s'] = round(dup['s'] + 3.0, 1)
            continue
        name = re.sub(r',\s*(Maharashtra|Karnataka|Goa|Gujarat|Rajasthan|Kerala|Tamil Nadu|Uttar Pradesh|Madhya Pradesh|Himachal Pradesh|Uttarakhand|West Bengal|Odisha|Bihar|Andhra Pradesh|Telangana|India)\b.*$', '', pg['title'])
        t = {'name': name, 'wikipedia': 'en:' + pg['title'], **kind_tags(pg['title'], desc)}
        if pg.get('qid'): t['wikidata'] = pg['qid']
        p = {'i': 'see:wp%d' % pg['pid'], 'cat': 'see', 'n': name, 'la': round(pg['lat'], 5), 'lo': round(pg['lon'], 5), 't': t, 'w': pg['title'],
             's': 4.0 + (1.0 if pg.get('thumb') else 0) + (1.0 if pg.get('extract') else 0)}
        if pg.get('extract'): p['d'] = blurb(pg['extract'])
        elif desc: p['d'] = blurb(desc)
        if pg.get('thumb'): p['m'] = pg['thumb']
        put(p); added += 1
    log('  added %d Wikipedia-only sights (%.0fs)' % (added, time.time() - t0))

    # ------------------------------------------------------------ services (fuel, ATM, hospital ...) from build_services.py
    svc_n = 0
    svf = os.path.join(WORK, 'osm_services.jsonl')
    if os.path.exists(svf):
        seen_svc = set()
        for l in open(svf, encoding='utf-8'):
            o = json.loads(l)
            t = o['t']
            sub = t.get('amenity') or t.get('shop') or t.get('highway') or ''
            key = (sub, round(o['la'], 4), round(o['lo'], 4))     # a node and its building outline: keep one
            if key in seen_svc:
                continue
            seen_svc.add(key)
            put({'i': 'svc:' + o['k'], 'cat': 'svc', 'n': o['n'], 'la': o['la'], 'lo': o['lo'], 't': t, 's': o['s'], '_sub': sub})
            svc_n += 1
        log('  %d services (%.0fs)' % (svc_n, time.time() - t0))
    else:
        log('  no osm_services.jsonl: run tools/build_services.py for the services category')

    # ------------------------------------------------------------ settlements (gazetteer)
    tree, geoms, snames = load_states()
    towns, by_name = [], defaultdict(list)
    rank = {'city': 0, 'town': 1, 'suburb': 2, 'village': 3}
    for s in sett:
        t = s['t']
        page = by_qid.get(t.get('wikidata', ''))
        pop = 0
        try:
            pop = int(str(t.get('population', '0')).replace(',', '').split(';')[0])
        except ValueError:
            pass
        alts = [a.strip() for k in ('alt_name', 'old_name') for a in t.get(k, '').split(';') if a.strip() and re.search('[A-Za-z]', a)]
        row = {'n': s['n'], 'la': s['la'], 'lo': s['lo'], 'k': t.get('place', 'town'), 'st': state_of(tree, geoms, snames, s['la'], s['lo'])}
        if pop: row['p'] = pop
        if alts: row['a'] = alts[:4]
        if t.get('wikidata'): row['q'] = t['wikidata']
        if page:
            row['w'] = page['title']
            m = re.search(r'in ([A-Z][A-Za-z ]+?) (?:district|District)', page.get('desc', ''))
            if m: row['di'] = m.group(1)
            if page.get('extract'): row['d'] = blurb(page['extract'])
            if page.get('thumb'): row['m'] = page['thumb']
        towns.append(row)
    towns.sort(key=lambda r: (rank.get(r['k'], 4), -r.get('p', 0)))
    log('  %d settlements (%.0fs)' % (len(towns), time.time() - t0))

    # ------------------------------------------------------------ Wikivoyage: guides and listings
    def find_town(title, path):
        want = title.lower()
        c = [r for r in towns if r['n'].lower() == want or any(a.lower() == want for a in r.get('a', []))]
        pstate = ' '.join(path).lower()
        c.sort(key=lambda r: (0 if r['st'] and r['st'].lower() in pstate else 1, rank.get(r['k'], 4), -r.get('p', 0)))
        return c[0] if c else None

    guides, added_v, matched_v = {}, 0, 0
    cat_of = {'see': 'see', 'do': 'see', 'eat': 'food', 'drink': 'food', 'buy': 'shop', 'sleep': 'stay'}
    for g in voy:
        town = find_town(g['title'], g['path'])
        pts = [(l['lat'], l['lon']) for l in g['listings'] if 'lat' in l]
        if town:
            centre = (town['la'], town['lo'])
        elif pts:
            centre = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        else:
            centre = None
        for l in g['listings']:
            if l['type'] not in ('see', 'do'):
                continue
            la, lo = l.get('lat'), l.get('lon')
            cand = None
            if la is not None:
                for q in near_see(la, lo, 0.35):
                    if similar(q['n'], l['name']): cand = q; break
            elif centre and sig(l['name']):
                best = 1e9      # no coordinates: the NEAREST similar name within 18 km of the town centre, not the first found
                for q in near_see(centre[0], centre[1], 18):
                    if sig(q['n']) and similar(q['n'], l['name']):
                        d = hav_km(centre[0], centre[1], q['la'], q['lo'])
                        if d < best and d <= 18: best, cand = d, q
            if cand:
                matched_v += 1
                cand['s'] = round(cand['s'] + 3.0, 1)
                cand['v'] = g['title']
                if not cand.get('d') and l.get('content'): cand['d'] = blurb(l['content'])
                for k in ('hours', 'price', 'url', 'phone'):
                    if l.get(k) and k not in cand['t']:
                        cand['t'][{'hours': 'opening_hours', 'price': 'fee', 'url': 'website', 'phone': 'phone'}[k]] = l[k][:160]
                if 'lat' not in l:
                    l['lat'], l['lon'] = cand['la'], cand['lo']
            elif la is not None:
                t = {'name': l['name'], **kind_tags(l['name'], l.get('content', ''))} if l['type'] == 'see' else {'name': l['name'], 'tourism': 'attraction'}
                if l.get('url'): t['website'] = l['url'][:160]
                if l.get('hours'): t['opening_hours'] = l['hours'][:160]
                if l.get('price'): t['fee'] = l['price'][:160]
                p = {'i': 'see:wv%d' % zlib.crc32((g['title'] + '|' + l['name']).encode('utf-8')), 'cat': 'see', 'n': l['name'], 'la': la, 'lo': lo, 't': t, 'v': g['title'], 's': 3.0}
                if l.get('content'): p['d'] = blurb(l['content'])
                put(p); added_v += 1
        guides[g['slug']] = {'title': g['title'], 'slug': g['slug'], 'path': g['path'], 'intro': g['intro'], 'sections': g['sections'], 'listings': g['listings'],
                             'lat': centre[0] if centre else None, 'lon': centre[1] if centre else None,
                             'url': 'https://en.wikivoyage.org/wiki/' + g['title'].replace(' ', '_')}
    log('  Wikivoyage: %d listings matched to known places, %d added (%.0fs)' % (matched_v, added_v, time.time() - t0))

    # ------------------------------------------------------------ write
    for d in ('cells', 'guides'):
        shutil.rmtree(os.path.join(PACK, d), ignore_errors=True)
        os.makedirs(os.path.join(PACK, d))
    cells = defaultdict(lambda: defaultdict(list))
    for p in places:
        cells[cell_key(p['la'], p['lo'])][p['cat']].append(p)
    index, total = {}, 0
    for key, cats in cells.items():
        out = {}
        for cat, lst in cats.items():
            if cat == 'svc':    # when a cell is over its cap, hospitals and fuel stay and ATMs go first
                lst.sort(key=lambda p: (SVC_PRIO.get(p['_sub'], 3), -p['s']))
                lst = sorted(lst[:CAPS[cat]], key=lambda p: -p['s'])
            else:
                lst.sort(key=lambda p: -p['s'])
            rows = []
            for p in lst[:CAPS[cat]]:
                r = {'i': p['i'], 'n': p['n'], 'a': p['la'], 'o': p['lo'], 's': p['s'], 't': p['t']}
                for k in ('d', 'm', 'w', 'v'):
                    if p.get(k): r[k] = p[k]
                rows.append(r)
            out[cat] = rows
            if cat != 'svc':
                total += len(rows)   # 'places' counts sights, stays, food, shops, transit; services are counted apart
        jdump(os.path.join(PACK, 'cells', key + '.json'), out)
        index[key] = {c: len(v) for c, v in out.items()}
    jdump(os.path.join(PACK, 'towns.json'), towns)
    for slug, g in guides.items():
        jdump(os.path.join(PACK, 'guides', slug + '.json'), g)
    manifest = {
        'version': 1, 'built': time.strftime('%Y-%m-%d'), 'cell': CELL, 'country': 'IN',
        'counts': {'places': total, 'cells': len(index), 'towns': len(towns), 'guides': len(guides),
                   'svc': sum(c.get('svc', 0) for c in index.values())},
        'services': bool(svc_n),
        'cells': index,
        'guides': {s: {'t': g['title'], 'a': g['lat'], 'o': g['lon']} for s, g in guides.items()},
        'sources': [
            {'name': 'OpenStreetMap contributors', 'licence': 'ODbL 1.0', 'url': 'https://www.openstreetmap.org/copyright'},
            {'name': 'Wikipedia', 'licence': 'CC BY-SA 4.0', 'url': 'https://en.wikipedia.org'},
            {'name': 'Wikivoyage', 'licence': 'CC BY-SA 4.0', 'url': 'https://en.wikivoyage.org'},
            {'name': 'Wikimedia Commons (photos)', 'licence': 'per file', 'url': 'https://commons.wikimedia.org'},
            {'name': 'Natural Earth (state boundaries)', 'licence': 'public domain', 'url': 'https://www.naturalearthdata.com'},
        ],
    }
    jdump(os.path.join(PACK, 'manifest.json'), manifest)
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(PACK) for f in fs)
    log('wrote the pack: %s (%.0f MB, %.0fs)' % (manifest['counts'], size / 1e6, time.time() - t0))


if __name__ == '__main__':
    main()
