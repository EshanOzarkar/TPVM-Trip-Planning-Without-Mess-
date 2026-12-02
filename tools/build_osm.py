"""Step 1: read the India OpenStreetMap extract and keep the places the app needs.

Output (in data/work/):
  osm_places.jsonl       one JSON object per place: {k, cat, la, lo, n, t}  (key, category, lat, lon, name, tags)
  osm_settlements.jsonl  cities, towns and larger villages: {k, la, lo, n, t}

Services (fuel, ATM, hospital ...) are NOT read here: see build_services.py (osm_services.jsonl).
Takes about 2.5 minutes on the India extract.
Ways (buildings, parks, forts) are placed at the average of up to three of their nodes. Relations are skipped:
very large areas are covered by Wikipedia and Wikivoyage instead.
"""
import json
import os
import time

import osmium
from osmium.filter import IdFilter, TagFilter
from osmium.osm import NODE, WAY

from common import CATS, KEEP_TAGS, ORDER, PLACES, RAW, WORK, english_name, in_box, log

PBF = os.environ.get('PBF') or os.path.join(RAW, 'india-latest.osm.pbf')


def pairs(spec):
    return [(k, v) for k, vals in spec.items() for v in vals]


ALL_PAIRS = []
for spec in CATS.values():
    ALL_PAIRS += pairs(spec)
ALL_PAIRS += pairs(PLACES)


def category(tags):
    for cat in ORDER:
        for k, vals in CATS[cat].items():
            if tags.get(k) in vals:
                return cat
    return None


def small_tags(tags):
    out = {}
    for k in KEEP_TAGS:
        v = tags.get(k)
        if v:
            out[k] = v if len(v) < 200 else v[:200]
    return out


def settlement(tags):
    v = tags.get('place')
    if v not in ('city', 'town', 'village', 'suburb'):
        return False
    if v in ('city', 'town', 'suburb'):   # suburbs matter in big metros (Kalyan, Dombivli, Powai)
        return True
    # villages only when they are known: a real population, or a Wikipedia / Wikidata link
    try:
        pop = int(str(tags.get('population', '0')).replace(',', ''))
    except ValueError:
        pop = 0
    return pop >= 2000 or bool(tags.get('wikidata') or tags.get('wikipedia'))


def main():
    t0 = time.time()
    if not os.path.exists(PBF):
        raise SystemExit('Missing %s (run tools/download.sh)' % PBF)

    # ---- pass 1: ways
    log('pass 1/3: ways ...')
    ways = {}          # id -> (tags, [node ids])
    need = set()
    n = 0
    for o in osmium.FileProcessor(PBF, WAY).with_filter(TagFilter(*ALL_PAIRS)):
        n += 1
        tags = {t.k: t.v for t in o.tags}
        name = english_name(tags)
        if not name:
            continue
        refs = [r.ref for r in o.nodes]
        if not refs:
            continue
        pick = {refs[0], refs[len(refs) // 2], refs[-1]}
        ways[o.id] = (tags, name, list(pick))
        need |= pick
    log('  %d candidate ways, %d kept, %d node ids needed (%.0fs)' % (n, len(ways), len(need), time.time() - t0))

    # ---- pass 2: locations of the nodes those ways use
    log('pass 2/3: node locations ...')
    loc = {}
    for o in osmium.FileProcessor(PBF, NODE).with_filter(IdFilter(need)):
        loc[o.id] = (o.lat, o.lon)
    log('  %d locations (%.0fs)' % (len(loc), time.time() - t0))

    # ---- pass 3: tagged nodes
    log('pass 3/3: tagged nodes ...')
    cnt = {c: 0 for c in CATS}
    cnt['settlements'] = 0
    with open(os.path.join(WORK, 'osm_places.jsonl'), 'w', encoding='utf-8') as fp, \
            open(os.path.join(WORK, 'osm_settlements.jsonl'), 'w', encoding='utf-8') as fs:

        def emit(kind, oid, lat, lon, tags, name):
            if not in_box(lat, lon):
                return
            if tags.get('place') and settlement(tags):
                fs.write(json.dumps({'k': kind + str(oid), 'la': round(lat, 5), 'lo': round(lon, 5), 'n': name,
                                     't': {**small_tags(tags), **{x: tags[x] for x in ('place', 'population', 'is_in:state', 'addr:state', 'addr:district', 'old_name') if x in tags}}},
                                    ensure_ascii=False, separators=(',', ':')) + '\n')
                cnt['settlements'] += 1
                return
            cat = category(tags)
            if not cat:
                return
            fp.write(json.dumps({'k': kind + str(oid), 'cat': cat, 'la': round(lat, 5), 'lo': round(lon, 5), 'n': name, 't': small_tags(tags)},
                                ensure_ascii=False, separators=(',', ':')) + '\n')
            cnt[cat] += 1

        for o in osmium.FileProcessor(PBF, NODE).with_filter(TagFilter(*ALL_PAIRS)):
            tags = {t.k: t.v for t in o.tags}
            name = english_name(tags)
            if name and o.location.valid():
                emit('n', o.id, o.lat, o.lon, tags, name)
        for wid, (tags, name, refs) in ways.items():
            pts = [loc[r] for r in refs if r in loc]
            if pts:
                emit('w', wid, sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), tags, name)
    log('done in %.0fs: %s' % (time.time() - t0, cnt))


if __name__ == '__main__':
    main()
