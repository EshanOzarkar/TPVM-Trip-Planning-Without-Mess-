"""Step 1b: read the India OpenStreetMap extract and keep services for "on the way" search.

Fuel, ATMs and banks, hospitals and clinics, pharmacies, toilets, EV charging, car repair and tyre shops,
highway rest areas and service areas. Unnamed ones are kept too (a petrol pump needs no name), with a generic label.

Output (data/work/osm_services.jsonl): one JSON object per service: {k, la, lo, n, t, g?, s}
  key, lat, lon, name, tags, g=1 when the name is a generic label, s = score
Score: +1 real name, +1 brand, +0.5 opening_hours (build_pack.py merges this into each cell under "svc").

A separate pass from build_osm.py so the places file is untouched. About 3 minutes on the India extract.
Relations are skipped.
"""
import json
import os
import time

import osmium
from osmium.filter import IdFilter, TagFilter
from osmium.osm import NODE, WAY

from common import RAW, SVC, SVC_TAGS, WORK, english_name, in_box, log

PBF = os.environ.get('PBF') or os.path.join(RAW, 'india-latest.osm.pbf')
PAIRS = [(k, v) for k, vals in SVC.items() for v in vals]
GENERIC = {'fuel': 'Petrol pump', 'atm': 'ATM', 'bank': 'Bank', 'hospital': 'Hospital', 'clinic': 'Clinic', 'pharmacy': 'Pharmacy',
           'toilets': 'Toilets', 'charging_station': 'EV charging', 'car_repair': 'Car repair', 'tyres': 'Tyre shop',
           'rest_area': 'Rest area', 'services': 'Highway services'}


def kind_of(tags):
    for k, vals in SVC.items():
        v = tags.get(k)
        if v in vals:
            return v
    return None


def label(tags, kind):
    """(name, is_generic): the English name, else brand or operator, else a generic label."""
    name = english_name(tags)
    if name:
        return name, False
    for k in ('brand', 'operator'):
        v = tags.get(k)
        if v and any(c.isascii() and c.isalpha() for c in v):
            return v.strip()[:80], True    # a brand is not a place name: counted as generic for the score
    return GENERIC[kind], True


def small(tags):
    out = {}
    for k in SVC_TAGS:
        v = tags.get(k)
        if v:
            out[k] = v if len(v) < 160 else v[:160]
    return out


def score(tags, generic_name):
    s = 0.0 if generic_name else 1.0
    if tags.get('brand'):
        s += 1.0
    if tags.get('opening_hours'):
        s += 0.5
    return s


def main():
    t0 = time.time()
    if not os.path.exists(PBF):
        raise SystemExit('Missing %s (run tools/download.sh)' % PBF)
    log('pass 1/3: ways ...')
    ways, need = {}, set()
    for o in osmium.FileProcessor(PBF, WAY).with_filter(TagFilter(*PAIRS)):
        refs = [r.ref for r in o.nodes]
        if not refs:
            continue
        tags = {t.k: t.v for t in o.tags}
        if not kind_of(tags):
            continue
        pick = {refs[0], refs[len(refs) // 2], refs[-1]}
        ways[o.id] = (tags, list(pick))
        need |= pick
    log('  %d ways, %d node ids needed (%.0fs)' % (len(ways), len(need), time.time() - t0))

    log('pass 2/3: node locations ...')
    loc = {}
    for o in osmium.FileProcessor(PBF, NODE).with_filter(IdFilter(need)):
        loc[o.id] = (o.lat, o.lon)
    log('  %d locations (%.0fs)' % (len(loc), time.time() - t0))

    log('pass 3/3: tagged nodes ...')
    cnt = {}
    with open(os.path.join(WORK, 'osm_services.jsonl'), 'w', encoding='utf-8') as fp:
        def emit(kind_id, lat, lon, tags):
            if not in_box(lat, lon):
                return
            kind = kind_of(tags)
            if not kind:
                return
            name, gen = label(tags, kind)
            row = {'k': kind_id, 'la': round(lat, 5), 'lo': round(lon, 5), 'n': name, 't': small(tags), 's': score(tags, gen)}
            if gen:
                row['g'] = 1
            fp.write(json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n')
            cnt[kind] = cnt.get(kind, 0) + 1

        for o in osmium.FileProcessor(PBF, NODE).with_filter(TagFilter(*PAIRS)):
            if o.location.valid():
                emit('n' + str(o.id), o.lat, o.lon, {t.k: t.v for t in o.tags})
        for wid, (tags, refs) in ways.items():
            pts = [loc[r] for r in refs if r in loc]
            if pts:
                emit('w' + str(wid), sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), tags)
    log('done in %.0fs: %d services %s' % (time.time() - t0, sum(cnt.values()), cnt))


if __name__ == '__main__':
    main()
