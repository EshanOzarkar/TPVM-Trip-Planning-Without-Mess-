"""Step 5: write regions.json into the pack: states and regions (Goa, Kerala, Ladakh, Kodagu, Kutch ...) with their best
places, so the app can answer "Goa" or "Kerala" with a short list instead of a meaningless centroid or a wrong town.

Run after build_pack.py (reads towns.json, manifest.json and the cells of the pack, and data/work/voyage_pages.json):
    python tools/build_regions.py

  regions.json  { "<lowercase key>": { name, kind: state|region|district, lat, lon,
                                       places: [ {n, la, lo, st, d?, s}, ... up to 12 ] } }

How: every Wikivoyage page that is the parent of other pages is a region; every destination guide under it (at any depth,
the guide's path[] names its parents) is a candidate place. Candidates are ranked by a blend of: having a guide (strong),
guide length and number of listings (a proxy for how much there is to say), the best "see" scores around it in the pack
cells (within 10 km), and population (weak). Aliases (coorg, orissa, andaman ...) point at the same entry. A key that is
also a city of more than 100,000 people is dropped unless the region is a state ("Goa" the state wins, "Udaipur" stays a city).
"""
import json
import math
import os
import re
import time
from collections import defaultdict

from build_pack import blurb, hav_km
from common import PACK, WORK, jload, jdump, log

MAX_PLACES = int(os.environ.get('REGION_PLACES', 12))   # REGION_PLACES=40 to look further down a ranking
# Wikivoyage page title -> the state name used in towns.json ("st")
STATE_TITLES = {
    'Andhra Pradesh': 'Andhra Pradesh', 'Arunachal Pradesh': 'Arunachal Pradesh', 'Assam': 'Assam', 'Bihar': 'Bihar',
    'Chhattisgarh': 'Chhattisgarh', 'Goa': 'Goa', 'Gujarat': 'Gujarat', 'Haryana': 'Haryana',
    'Himachal Pradesh': 'Himachal Pradesh', 'Jharkhand': 'Jharkhand', 'Karnataka': 'Karnataka', 'Kerala': 'Kerala',
    'Madhya Pradesh': 'Madhya Pradesh', 'Maharashtra': 'Maharashtra', 'Manipur': 'Manipur', 'Meghalaya': 'Meghalaya',
    'Mizoram': 'Mizoram', 'Nagaland': 'Nagaland', 'Odisha': 'Odisha', 'Punjab (India)': 'Punjab', 'Rajasthan': 'Rajasthan',
    'Sikkim': 'Sikkim', 'Tamil Nadu': 'Tamil Nadu', 'Telangana': 'Telangana', 'Tripura': 'Tripura',
    'Uttar Pradesh': 'Uttar Pradesh', 'Uttarakhand': 'Uttarakhand', 'West Bengal': 'West Bengal',
    'Jammu and Kashmir': 'Jammu and Kashmir', 'Ladakh': 'Ladakh', 'Andaman and Nicobar Islands': 'Andaman and Nicobar',
    'Lakshadweep': 'Lakshadweep', 'Pondicherry (union territory)': 'Puducherry',
    'Dadra and Nagar Haveli and Daman and Diu': 'Dadra and Nagar Haveli and Daman and Diu',
}
DISPLAY = {'Punjab (India)': 'Punjab', 'Pondicherry (union territory)': 'Puducherry'}
# big macro-regions and pages that are cities with districts: not offered as regions
SKIP_REGIONS = {'India', 'Western India', 'Southern India', 'Eastern India', 'North-Eastern India', 'Himalayan North',
                'Central India', 'Plains (India)', 'Delhi', 'New Delhi'}
# merged regions: name -> Wikivoyage pages whose descendants are pooled
MERGED = {'Konkan': ['South Konkan']}   # North Konkan is the Mumbai-Thane metro area: not what "Konkan" means to a traveller
# talukas and the like that are pages in the hierarchy but not places a traveller would name
NOT_PLACES = {'Bardez', 'Salcete', 'Canacona', 'Mormugao', 'Tiswadi', 'Sanguem', 'Virudhunagar', 'Nadia', 'Birbhum', 'Garhwal', 'Kumaon', 'Kashmir Valley', 'Malabar', 'Cauvery Basin', 'Chola Nadu', 'Kongu Nadu', 'Pandya Nadu', 'Doaba', 'Majha',
              'Braj', 'Awadh', 'Rayalaseema', 'Marathwada', 'Vidarbha', 'Saurashtra', 'Shekhawati', 'Mithila', 'Magadha', 'Purvanchal',
              'Rohilkhand', 'Karavali', 'Rarh', 'Santhal Parganas', 'Diamond Triangle', 'Imphal Valley', 'Barak Valley', 'Nilgiris'}
DIRECTION = re.compile(r'^(?:North|South|East|West|Central|Northern|Southern|Eastern|Western|Upper|Lower|Northeastern|Northwestern|Southeastern|Southwestern)\b', re.I)
TOURISM = re.compile(r'beach|backwater|hill station|resort|wildlife|sanctuary|national park|waterfall|trek|tourist|tourism|honeymoon|island|cliff|plantation|houseboat|surf|diving|adventure|tiger|safari|glacier|scenic|picturesque|snow|\bspa\b|ayurved|retreat|lake|monaster|heritage|pilgrim|hills?\b|mountain', re.I)
ADMIN = re.compile(r'\((?:district|division)\)$|\b(?:District|Division)$', re.I)
ALIASES = {
    'coorg': 'kodagu', 'andaman': 'andaman and nicobar islands', 'andamans': 'andaman and nicobar islands',
    'andaman islands': 'andaman and nicobar islands', 'andaman and nicobar': 'andaman and nicobar islands',
    'andaman & nicobar': 'andaman and nicobar islands', 'a&n islands': 'andaman and nicobar islands',
    'pondicherry': 'puducherry', 'orissa': 'odisha', 'uttaranchal': 'uttarakhand', 'himachal': 'himachal pradesh',
    'kashmir': 'jammu and kashmir', 'j&k': 'jammu and kashmir', 'j & k': 'jammu and kashmir', 'mp': 'madhya pradesh',
    'hp': 'himachal pradesh', 'ap': 'andhra pradesh', 'tamilnadu': 'tamil nadu', 'bengal': 'west bengal',
    'andhra': 'andhra pradesh', 'kutch': 'kutch', 'kachchh': 'kutch', 'dadra and nagar haveli': 'dadra and nagar haveli and daman and diu',
    'daman and diu': 'dadra and nagar haveli and daman and diu', 'north east india': 'north-eastern india',
}


def clean_title(t):
    """'Chamba (Himachal Pradesh)' -> 'Chamba'; 'Long Island (Andaman and Nicobar Islands)' -> 'Long Island'."""
    return re.sub(r'\s*\([^)]*\)\s*$', '', t).strip()


def main():
    t0 = time.time()
    voy = jload(os.path.join(WORK, 'voyage_pages.json'))
    towns = jload(os.path.join(PACK, 'towns.json'))
    manifest = jload(os.path.join(PACK, 'manifest.json'))
    mg = manifest['guides']        # slug -> {t, a, o}: the guide centre
    by_title = {g['title']: g for g in voy}
    parents = {p for g in voy for p in g['path']}
    log('%d guides, %d parent pages (%.0fs)' % (len(voy), len(parents), time.time() - t0))

    # ---- 'see' scores by 0.1 degree grid, from the cells
    grid = defaultdict(list)
    cdir = os.path.join(PACK, 'cells')
    for f in os.listdir(cdir):
        for p in jload(os.path.join(cdir, f)).get('see', ()):
            if p['s'] >= 2.0:
                grid[(int(p['a'] * 10), int(p['o'] * 10))].append((p['a'], p['o'], p['s']))
    log('  see grid: %d buckets (%.0fs)' % (len(grid), time.time() - t0))

    def see_sum(la, lo, km=10, top=6):
        r = int(km / 11) + 1
        cy, cx = int(la * 10), int(lo * 10)
        sc = [s for y in range(cy - r, cy + r + 1) for x in range(cx - r, cx + r + 1) for a, o, s in grid.get((y, x), ()) if hav_km(la, lo, a, o) <= km]
        sc.sort(reverse=True)
        return sum(sc[:top])

    # ---- gazetteer lookups
    town_by_name = defaultdict(list)
    for r in towns:
        town_by_name[r['n'].lower()].append(r)
        for a in r.get('a', []):
            town_by_name[a.lower()].append(r)
    big_city = {r['n'].lower() for r in towns if r.get('p', 0) > 100000 and r.get('k') in ('city', 'town')}

    def town_for(name, la, lo, st):
        c = town_by_name.get(name.lower(), [])
        if not c:
            return None
        best = min(c, key=lambda r: hav_km(la, lo, r['la'], r['lo']) + (0 if not st or r['st'] == st else 200))
        return best if hav_km(la, lo, best['la'], best['lo']) < 30 else None

    def state_of_path(path, la, lo):
        for t in reversed(path):
            if t in STATE_TITLES:
                return STATE_TITLES[t]
        near = min(towns[:6000], key=lambda r: hav_km(la, lo, r['la'], r['lo']))
        return near['st']

    # ---- one record per candidate place (guides: sub-pages "Kochi/Ernakulam" fold into "Kochi")
    cand = {}
    for g in voy:
        title = g['title']
        base = title.split('/')[0]
        ctr = mg.get(g['slug'])
        la = ctr['a'] if ctr else None
        lo = ctr['o'] if ctr else None
        text = sum(len(v) for v in g['sections'].values()) + len(g['intro'])
        n_list = len(g['listings'])
        n_see = sum(1 for l in g['listings'] if l['type'] in ('see', 'do'))
        c = cand.get(base)
        if c is None:
            c = cand[base] = {'title': base, 'path': g['path'], 'la': None, 'lo': None, 'text': 0, 'list': 0, 'see': 0, 'sleep': 0, 'intro': '', 'own': base in by_title}
        c['text'] += text; c['list'] += n_list; c['see'] += n_see
        c['sleep'] += sum(1 for l in g['listings'] if l['type'] == 'sleep')
        if title == base or c['la'] is None:
            if la is not None:
                c['la'], c['lo'] = la, lo
            if title == base:
                c['path'] = g['path']
                c['intro'] = g['intro']
        if not c['intro']:
            c['intro'] = g['intro']

    ndesc = defaultdict(int)
    for g in voy:
        for t in set(g['path']):
            ndesc[t] += 1

    def children_centre(title):
        cs = [(mg[g['slug']]['a'], mg[g['slug']]['o']) for g in voy if title in g['path'] and mg.get(g['slug'], {}).get('a') is not None]
        if not cs:
            return None, None
        la = sorted(c[0] for c in cs); lo = sorted(c[1] for c in cs)
        return la[len(la) // 2], lo[len(lo) // 2]

    def is_place(c):
        t = c['title']
        if t in NOT_PLACES or ADMIN.search(t) or t in SKIP_REGIONS or t in STATE_TITLES:
            return False
        if t in parents:      # a page that has children: a city with districts (Kochi), or a district-sized region (Wayanad, Kodagu)
            if DIRECTION.match(t) or (c['list'] < 4 and c['text'] < 5000):
                return False
            if c['la'] is None:
                c['la'], c['lo'] = children_centre(t)
        return c['la'] is not None

    def tourism(c):
        """How many different tourism words the place's own description uses (beach, hill station, backwaters ...), up to 5."""
        txt = ((c['intro'] or '') + ' ' + ((c['town'] or {}).get('d') or '')).lower()
        return min(5, len({m.group(0) for m in TOURISM.finditer(txt)}))

    def score_of(c):
        return (1.0 * tourism(c) + (2.0 if c['guide'] else 0.0) + (3.0 if c.get('area') else 0.0) + 0.5 * math.log1p(c['see']) + 0.2 * math.log1p(c['list']) + 0.5 * math.log1p(c['sleep'])
                + 0.8 * math.log1p(c['text'] / 1000.0)
                + 1.3 * math.log1p(c['seesum']) + (0.6 if c['town'] and c['town'].get('w') else 0) + 0.3 * math.log10(c['pop'] + 10))

    for c in cand.values():
        c['guide'] = True
        if not is_place(c):
            c['skip'] = True
            continue
        c['name'] = clean_title(c['title'])
        c['st'] = state_of_path(c['path'], c['la'], c['lo'])
        c['town'] = town_for(c['name'], c['la'], c['lo'], c['st'])
        c['pop'] = c['town'].get('p', 0) if c['town'] else 0
        if c['title'] in parents and c['pop'] < 100000 and ndesc[c['title']] > 10:
            c['skip'] = True      # a big region page (Kashmir Valley, Malabar), not a place
            continue
        c['area'] = c['title'] in parents and c['pop'] < 100000     # a district-sized destination page (Wayanad, Kodagu)
        c['seesum'] = see_sum(c['la'], c['lo'])
        c['score'] = score_of(c)
    places = [c for c in cand.values() if not c.get('skip')]
    # gazetteer towns and villages that have a Wikipedia article but no guide (Varkala, Kovalam, Kumarakom ...)
    have = defaultdict(list)
    for c in places:
        have[c['name'].lower()].append(c)
    n_guide = len(places)
    for r in towns:
        if not (r.get('w') or r.get('p', 0) >= 15000) or r['n'].lower() in SKIP_REGIONS:
            continue
        if any(hav_km(r['la'], r['lo'], c['la'], c['lo']) < 6 for c in have.get(r['n'].lower(), ())):
            continue
        c = {'title': r['n'], 'name': r['n'], 'path': [], 'la': r['la'], 'lo': r['lo'], 'st': r['st'], 'text': 0, 'list': 0, 'see': 0, 'sleep': 0,
             'intro': '', 'guide': False, 'town': r, 'pop': r.get('p', 0)}
        c['seesum'] = see_sum(r['la'], r['lo'], 8)
        if c['seesum'] < 6:
            continue
        c['weak'] = tourism(c) < 1      # used only to fill a short list
        c['score'] = score_of(c)
        have[r['n'].lower()].append(c)
        places.append(c)
    log('  %d candidate places: %d guides + %d gazetteer towns (%.0fs)' % (len(places), n_guide, len(places) - n_guide, time.time() - t0))

    # ---- regions
    def descendants(titles, kind):
        under = [c for c in places if c['guide'] and any(t in c['path'] for t in titles) and c['title'] not in titles]
        if kind == 'state':
            states = {STATE_TITLES[t] for t in titles if t in STATE_TITLES}
            return under + [c for c in places if not c['guide'] and c['st'] in states]
        # a region: gazetteer towns near its guides, in the same state
        if not under:
            return under
        la, lo = centre(under)
        dist = sorted(hav_km(la, lo, c['la'], c['lo']) for c in under)
        radius = dist[int(len(dist) * 0.8)] + 8       # a typical reach, so one far-off guide does not pull in the next district
        radius = min(radius, 28)
        sts = {c['st'] for c in under}
        return under + [c for c in places if not c['guide'] and c['st'] in sts and hav_km(la, lo, c['la'], c['lo']) <= radius]

    def blurb_of(c):
        if c['town'] and c['town'].get('d'):
            return blurb(c['town']['d'], 140)
        return blurb(c['intro'], 140) if c['intro'] else ''

    area_titles = {c['title'] for c in places if c.get('area')}

    def pick(cs, kind, titles):
        out, chosen = [], []
        ranked = sorted(cs, key=lambda c: -c['score'])
        ranked = [c for c in ranked if not c.get('weak')] + [c for c in ranked if c.get('weak')]
        for c in ranked:
            if c.get('weak') and len(out) >= 8:
                break
            if out and not c.get('weak') and c['score'] < 0.45 * out[0]['_s']:
                break          # the rest is a long tail (Andaman: Tee Top, Laxmi Nagar)
            if c['pop'] > 150000 and any(o['pop'] > 2 * c['pop'] and hav_km(c['la'], c['lo'], o['la'], o['lo']) < 30 for o in chosen):
                continue       # Thane and Navi Mumbai are Mumbai, to a traveller
            if c['guide'] and any(t in area_titles and t not in titles for t in c['path']):
                continue      # Madikeri is shown through "Kodagu", Kalpetta through "Wayanad"
            if kind != 'state' and c['pop'] > 250000:      # a region's highlights are not its big cities
                continue
            if any(hav_km(c['la'], c['lo'], o['la'], o['lo']) < (2.5 if c['guide'] and o['guide'] else 6) for o in chosen):
                continue
            chosen.append(c)
            row = {'n': c['name'], 'la': round(c['la'], 4), 'lo': round(c['lo'], 4), 'st': c['st']}
            d = blurb_of(c)
            if d: row['d'] = d
            row['s'] = round(c['score'], 1)
            row['_s'] = c['score']
            out.append(row)
            if len(out) >= MAX_PLACES:
                break
        for r in out:
            r.pop('_s')
        return out

    def centre(cs):
        la = sorted(c['la'] for c in cs); lo = sorted(c['lo'] for c in cs)
        return round(la[len(la) // 2], 4), round(lo[len(lo) // 2], 4)

    regions, wanted = {}, []
    for title in sorted(parents):
        if title in SKIP_REGIONS:
            continue
        name = DISPLAY.get(title, clean_title(title))
        kind = 'state' if title in STATE_TITLES else ('district' if ADMIN.search(title) else 'region')
        if ADMIN.search(title):
            name = re.sub(r'\s+(?:District|Division)$', '', name, flags=re.I)
        wanted.append((name, kind, [title]))
    for name, titles in MERGED.items():
        wanted.append((name, 'region', titles))
    ambiguous = defaultdict(int)
    for name, _, _ in wanted:
        ambiguous[name.lower()] += 1
    for name, kind, titles in wanted:
        cs = descendants(titles, kind)
        if len(cs) < 2:
            continue
        key = name.lower()
        if ambiguous[key] > 1:                     # Malwa (Madhya Pradesh) and Malwa (Punjab)
            key = titles[0].lower()
            if key == name.lower():
                continue
        if kind != 'state' and key in big_city:    # "Udaipur" stays a city
            continue
        if key in regions:
            continue
        if os.environ.get('REGION_DEBUG') == key:
            for c in sorted(cs, key=lambda c: -c['score'])[:25]:
                log('   %-28s %5.1f  guide=%d tour=%d list=%d see=%d text=%dk seesum=%.0f pop=%d' % (c['name'], c['score'], c['guide'], tourism(c), c['list'], c['see'], c['text'] // 1000, c['seesum'], c['pop']))
        la, lo = centre(cs)
        regions[key] = {'name': name, 'kind': kind, 'lat': la, 'lon': lo, 'places': pick(cs, kind, titles)}
    for a, target in ALIASES.items():
        if target in regions and a not in regions and (a not in big_city or regions[target]['kind'] == 'state'):
            regions[a] = regions[target]
    # an alias entry must stay a real object in the JSON (the app reads it as is), so no extra marker is added
    jdump(os.path.join(PACK, 'regions.json'), regions)

    mpath = os.path.join(PACK, 'manifest.json')
    manifest['regions'] = True
    manifest['counts']['regions'] = len({id(v) for v in regions.values()})
    jdump(mpath, manifest)
    log('wrote regions.json: %d keys, %d regions (%.0fs)' % (len(regions), manifest['counts']['regions'], time.time() - t0))


if __name__ == '__main__':
    main()
