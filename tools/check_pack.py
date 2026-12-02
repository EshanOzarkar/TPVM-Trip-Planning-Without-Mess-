"""Validate a built pack: python tools/check_pack.py [pack folder]   (default: PACK_OUT or data/pack)

Checks: counts per category, manifest and cell files agree, no HTML entities in guides, services along a known
highway (Mumbai - Pune), regions spot-checks, total size. Exits with status 1 if a hard check fails.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import CELL, PACK as DEFAULT_PACK, cell_key, jload  # noqa: E402

PACK = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PACK
bad = []


def check(ok, msg):
    print(('  ok   ' if ok else '  FAIL ') + msg)
    if not ok:
        bad.append(msg)


def km(la1, lo1, la2, lo2):
    dy = (la2 - la1) * 111.2
    dx = (lo2 - lo1) * 111.2 * math.cos(math.radians((la1 + la2) / 2))
    return math.hypot(dx, dy)


def main():
    print('pack:', PACK)
    man = jload(os.path.join(PACK, 'manifest.json'))

    print('\nmanifest and cells')
    files = {f[:-5] for f in os.listdir(os.path.join(PACK, 'cells'))}
    listed = set(man['cells'])
    check(files == listed, 'cells on disk (%d) match the manifest (%d); missing %d, extra %d' % (len(files), len(listed), len(listed - files), len(files - listed)))
    counts = {}
    mismatch = 0
    cells = {}
    for key in sorted(files):
        c = jload(os.path.join(PACK, 'cells', key + '.json'))
        cells[key] = c
        if {k: len(v) for k, v in c.items()} != man['cells'].get(key):
            mismatch += 1
        for cat, rows in c.items():
            counts[cat] = counts.get(cat, 0) + len(rows)
    check(mismatch == 0, 'per-cell counts equal the manifest (%d differ)' % mismatch)
    print('  items per category:', counts)
    check(counts.get('svc', 0) > 50000, 'services present (%d)' % counts.get('svc', 0))
    check(sum(v for k, v in counts.items() if k != 'svc') == man['counts']['places'], "manifest counts.places equals the cell total (services apart)")

    print('\nguides')
    gdir = os.path.join(PACK, 'guides')
    gfiles = os.listdir(gdir)
    check(len(gfiles) == man['counts']['guides'] == len(man['guides']), '%d guides, manifest agrees' % len(gfiles))
    ent = 0
    sub = 0
    for f in gfiles:
        t = open(os.path.join(gdir, f), encoding='utf-8').read()
        if '&nbsp;' in t or '&amp;' in t or '&quot;' in t or '\\u00a0' in t or '\xa0' in t:
            ent += 1
        if '\\n=== ' in t:
            sub += 1
    check(ent == 0, 'no &nbsp; / &amp; / non-breaking spaces in guides (%d affected)' % ent)
    print('  guides with === sub-headings ===: %d' % sub)

    print('\nservices along Mumbai - Pune')
    a, b = (19.07, 72.87), (18.52, 73.86)
    pts = [(a[0] + (b[0] - a[0]) * i / 60, a[1] + (b[1] - a[1]) * i / 60) for i in range(61)]
    keys = {cell_key(la, lo) for la, lo in pts}
    seen, fuel, other = set(), [], {}
    for k in keys:
        for p in cells.get(k, {}).get('svc', ()):
            if p['i'] in seen:
                continue
            seen.add(p['i'])
            if min(km(la, lo, p['a'], p['o']) for la, lo in pts) <= 3:
                sub_t = p['t'].get('amenity') or p['t'].get('shop') or p['t'].get('highway')
                other[sub_t] = other.get(sub_t, 0) + 1
                if sub_t == 'fuel':
                    fuel.append(p)
    print('  within 3 km of the straight line:', other)
    check(len(fuel) >= 10, '%d fuel stations found, e.g. %s' % (len(fuel), ', '.join(sorted({p['n'] for p in fuel})[:8])))
    check(other.get('hospital', 0) > 0 and other.get('atm', 0) > 0, 'hospitals and ATMs found too')

    print('\nregions')
    if os.path.exists(os.path.join(PACK, 'regions.json')):
        reg = jload(os.path.join(PACK, 'regions.json'))
        check(man.get('regions') is True, 'manifest has regions: true (%s regions)' % man['counts'].get('regions'))
        for k, want in (('goa', 'Panaji'), ('kerala', 'Munnar'), ('rajasthan', 'Jaipur'), ('himachal pradesh', 'Manali'), ('ladakh', 'Leh'),
                        ('sikkim', 'Gangtok'), ('kodagu', 'Madikeri'), ('coorg', 'Madikeri'), ('andaman', 'Port Blair'),
                        ('uttarakhand', 'Rishikesh'), ('meghalaya', 'Shillong'), ('kutch', 'Bhuj')):
            e = reg.get(k)
            names = [p['n'] for p in e['places']] if e else []
            check(want in names, '%s -> %s' % (k, ', '.join(names[:8]) or 'MISSING'))
        check('udaipur' not in reg and 'delhi' not in reg and 'mumbai' not in reg, 'cities (udaipur, delhi, mumbai) are not regions')
    else:
        check(False, 'regions.json missing')

    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(PACK) for f in fs)
    print('\ntotal size: %.1f MB, %d files' % (size / 1e6, sum(len(fs) for _, _, fs in os.walk(PACK))))
    print('RESULT:', 'FAILED (%d)' % len(bad) if bad else 'all checks passed')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
