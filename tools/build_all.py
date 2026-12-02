"""Build the whole India data pack. Run from the project root after tools/download.sh:

    python tools/build_all.py            # everything except holidays and the Wikipedia step
    python tools/build_all.py pack       # only the final merge (fast, about a minute)
    python tools/build_all.py osm voyage # chosen steps
    python tools/build_all.py holidays   # optional: js/holidays.js (needs: pip install holidays)

Steps, in the default order:
  osm        about 2.5 min    sights, stays, food, shops, stations, towns
  services   about 0.5 min    fuel, ATM, hospital, pharmacy, toilets, EV, repair (osm_services.jsonl)
  voyage     about 1 min      Wikivoyage guides (HTML entities decoded, === sub-headings === kept)
  wikipedia  about an hour    throttled and resumable; NOT in the default list (reuses data/work/wiki_*.jsonl): ask for it by name
  pack       about 1 min      merge and write the pack (cells with svc, towns, guides, manifest)
  regions    seconds          regions.json from the Wikivoyage hierarchy and the pack (run after pack)
  check      seconds          validate the pack (tools/check_pack.py)
  holidays   seconds          optional, not in the default list: js/holidays.js

PACK_OUT=<folder> builds the pack somewhere else (data/pack by default) so it can be checked before it replaces the old one.
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
STEPS = {'osm': 'build_osm.py', 'services': 'build_services.py', 'voyage': 'build_wikivoyage.py', 'wikipedia': 'build_wikipedia.py',
         'pack': 'build_pack.py', 'regions': 'build_regions.py', 'check': 'check_pack.py', 'holidays': 'build_holidays.py'}
OPTIONAL = {'wikipedia', 'holidays'}      # only when asked for by name

if __name__ == '__main__':
    chosen = sys.argv[1:] or [s for s in STEPS if s not in OPTIONAL]
    for name in chosen:
        if name not in STEPS:
            raise SystemExit('unknown step %r (steps: %s)' % (name, ', '.join(STEPS)))
        t0 = time.time()
        print('\n=== %s ===' % name, flush=True)
        r = subprocess.run([sys.executable, os.path.join(HERE, STEPS[name])], env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})
        if r.returncode:
            raise SystemExit('step %s failed' % name)
        print('=== %s done in %.0fs ===' % (name, time.time() - t0), flush=True)
