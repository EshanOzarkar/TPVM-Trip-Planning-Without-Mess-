"""Step 3: Wikipedia articles for places in India: coordinates, one-line description, short extract, photo.

Two sources of articles:
  * every article with coordinates inside India that is a landmark, mountain, water body, island or forest
    (from the enwiki geo_tags dump), and
  * the English article for every Wikidata ID found on the OpenStreetMap places and towns (so that a temple that
    OpenStreetMap links to Wikidata gets its photo and blurb).

Output: data/work/wiki_pages.jsonl  {pid, title, qid, lat, lon, desc, extract, thumb}   (resumable)
Texts are Wikipedia (CC BY-SA 4.0) and photos are hotlinked from Wikimedia Commons; the app credits both.
"""
import gzip
import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from common import RAW, UA, WORK, in_box, log

GEO = os.environ.get('GEO') or os.path.join(RAW, 'enwiki-latest-geo_tags.sql.gz')
OUT = os.path.join(WORK, 'wiki_pages.jsonl')
KEEP_TYPES = {'landmark', 'mountain', 'waterbody', 'isle', 'forest', 'glacier'}
API = 'https://en.wikipedia.org/w/api.php'
WD = 'https://www.wikidata.org/w/api.php'
S = requests.Session()
S.headers['User-Agent'] = UA
lock = threading.Lock()

HEAD = re.compile(r"^\((\d+),(\d+),'(\w*)',(\d),(-?[\d.]+),(-?[\d.]+),(?:NULL|-?\d+),(NULL|'[^']*'),")
TAIL = re.compile(r",(NULL|'[A-Za-z]{2}'),(?:NULL|'[^']*'),(?:NULL|-?\d+),(?:NULL|-?\d+)\)[,;]?\s*$")


def india_shape():
    """The outline of India (Natural Earth states), to tell Indian articles from Nepalese or Bangladeshi ones."""
    from shapely.geometry import shape
    from shapely.ops import unary_union
    from shapely.prepared import prep
    gj = json.load(open(os.path.join(RAW, 'ne_admin1.geojson'), encoding='utf-8'))
    geoms = [shape(f['geometry']) for f in gj['features'] if f['properties'].get('admin') == 'India']
    return prep(unary_union(geoms).buffer(0.05))


def geo_pageids():
    ids = {}
    if not os.path.exists(GEO):
        log('  (no geo_tags dump, skipping the radius source)')
        return ids
    from shapely.geometry import Point
    india = india_shape()
    with gzip.open(GEO, 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = HEAD.match(line)
            if not m:
                continue
            _, pid, globe, primary, la, lo, typ = m.groups()
            if globe != 'earth' or primary != '1':
                continue
            la, lo = float(la), float(lo)
            if not in_box(la, lo):
                continue
            typ = typ.strip("'") if typ != 'NULL' else ''
            if typ and typ not in KEEP_TYPES:
                continue                      # towns, stations, schools ... are not sights
            t = TAIL.search(line)
            country = t.group(1).strip("'") if t and t.group(1) != 'NULL' else ''
            if country and country != 'IN':
                continue
            if not country and not india.contains(Point(lo, la)):
                continue
            ids[int(pid)] = (la, lo)
    log('  %d India articles with coordinates (landmarks and untyped)' % len(ids))
    return ids


_gate = {'next': 0.0}
GAP = 0.45   # seconds between requests, across all threads: polite to Wikimedia, which throttles bursts


def get(url, params, tries=6):
    for i in range(tries):
        with lock:   # one shared pace for every thread
            now = time.time()
            wait = max(0.0, _gate['next'] - now)
            _gate['next'] = max(now, _gate['next']) + GAP
        if wait:
            time.sleep(wait)
        try:
            r = S.get(url, params=params, timeout=40)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(float(r.headers.get('retry-after') or 8 * (i + 1)))
                continue
            r.raise_for_status()
            return r.json()
        except Exception:
            time.sleep(2 * (i + 1))
    return None


def qids_from_osm():
    q = set()
    for fn in ('osm_places.jsonl', 'osm_settlements.jsonl'):
        p = os.path.join(WORK, fn)
        if not os.path.exists(p):
            continue
        with open(p, encoding='utf-8') as f:
            for line in f:
                w = json.loads(line)['t'].get('wikidata')
                if w and re.fullmatch(r'Q\d+', w):
                    q.add(w)
    log('  %d Wikidata ids on OpenStreetMap places' % len(q))
    return sorted(q)


WD_CACHE = os.path.join(WORK, 'wd_titles.json')


def titles_for_qids(qids):
    """QID -> English Wikipedia title. Saved as it goes, so an interrupted run resumes."""
    out = json.load(open(WD_CACHE, encoding='utf-8')) if os.path.exists(WD_CACHE) else {}
    todo = [q for q in qids if q not in out]
    log('  %d ids already resolved, %d to look up' % (len(qids) - len(todo), len(todo)))

    def one(chunk):
        j = get(WD, {'action': 'wbgetentities', 'ids': '|'.join(chunk), 'props': 'sitelinks', 'sitefilter': 'enwiki', 'format': 'json'})
        if j is None:
            return None
        res = {q: '' for q in chunk}
        for qid, e in (j.get('entities') or {}).items():
            t = (e.get('sitelinks') or {}).get('enwiki', {}).get('title')
            if t:
                res[qid] = t
        return res

    chunks = [todo[i:i + 50] for i in range(0, len(todo), 50)]
    with ThreadPoolExecutor(2) as ex:
        for n, r in enumerate(ex.map(one, chunks)):
            if r:
                out.update(r)
            if n % 20 == 0:
                json.dump(out, open(WD_CACHE, 'w', encoding='utf-8'))
                log('  wikidata %d/%d' % (n, len(chunks)))
    json.dump(out, open(WD_CACHE, 'w', encoding='utf-8'))
    out = {q: t for q, t in out.items() if t}
    log('  %d of them have an English article' % len(out))
    return out


def enrich(batch, by):
    """batch: page ids or titles. Returns page dicts (description, photo, Wikidata id, coordinates), without extracts."""
    base = {'action': 'query', 'format': 'json', 'redirects': 1, by: '|'.join(str(x) for x in batch)}
    a = get(API, {**base, 'prop': 'description|pageprops|pageimages|coordinates', 'ppprop': 'wikibase_item', 'piprop': 'thumbnail', 'pithumbsize': 420,
                  'pilimit': 50, 'colimit': 50})
    out = []
    for p in ((a or {}).get('query', {}).get('pages') or {}).values():
        if 'missing' in p or p.get('pageid') is None:
            continue
        c = (p.get('coordinates') or [{}])[0]
        out.append({'pid': p['pageid'], 'title': p['title'], 'qid': (p.get('pageprops') or {}).get('wikibase_item'),
                    'lat': c.get('lat'), 'lon': c.get('lon'), 'desc': p.get('description', ''),
                    'thumb': (p.get('thumbnail') or {}).get('source', '')})
    return out


def extracts(pids):
    b = get(API, {'action': 'query', 'format': 'json', 'prop': 'extracts', 'exintro': 1, 'explaintext': 1, 'exsentences': 2, 'exlimit': 20, 'pageids': '|'.join(map(str, pids))})
    res = {}
    for p in ((b or {}).get('query', {}).get('pages') or {}).values():
        if p.get('pageid'):
            res[p['pageid']] = re.sub(r'\s+', ' ', p.get('extract', '')).strip()
    return res


NOT_SIGHT = re.compile(r'village|town in|city in|district|taluka|tehsil|constituency|railway station|station in|school|college|university|hospital|politician|actor|cricketer|company|airport|river in|highway|film|album|people|caste|tribe|municipal|panchayat|census|footballer|writer|poet|locality|suburb|neighbourhood|neighborhood|ward of|rural', re.I)
SIGHT = re.compile(r'temple|mandir|shrine|fort|palace|museum|ghat|garden|park|monument|tomb|church|cathedral|mosque|dargah|dam\b|lake|waterfall|cave|math\b|ashram|beach|viewpoint|sanctuary|bridge|memorial|samadhi|gurudwara|gurdwara|stepwell|archaeological|heritage|hill|pilgrimage|tower|observatory|zoo|monastery|stupa|ruins|island|wada|bagh|mahal|gate|lighthouse|attraction|landmark|mountain|peak|reservoir|falls', re.I)


def main():
    t0 = time.time()
    done_pid, done_title = set(), set()
    if os.path.exists(OUT):
        with open(OUT, encoding='utf-8') as f:
            for line in f:
                d = json.loads(line)
                done_pid.add(d['pid']); done_title.add(d['title'])
    log('resuming with %d articles already fetched' % len(done_pid))

    log('source 1: landmark articles from the geo dump ...')
    pids = [p for p in geo_pageids() if p not in done_pid]
    log('source 2: articles for the Wikidata ids on OpenStreetMap places ...')
    q2t = titles_for_qids([q for q in qids_from_osm()])
    titles = [t for t in set(q2t.values()) if t not in done_title]

    jobs = [('pageids', pids[i:i + 50]) for i in range(0, len(pids), 50)] + [('titles', titles[i:i + 50]) for i in range(0, len(titles), 50)]
    log('%d requests to make (%d + %d articles)' % (len(jobs), len(pids), len(titles)))
    n = 0
    with open(OUT, 'a', encoding='utf-8') as out, ThreadPoolExecutor(2) as ex:
        for res in ex.map(lambda j: enrich(j[1], j[0]), jobs):
            with lock:
                for d in res:
                    if d['pid'] in done_pid:
                        continue
                    done_pid.add(d['pid'])
                    out.write(json.dumps(d, ensure_ascii=False, separators=(',', ':')) + '\n')
                out.flush()
            n += 1
            if n % 50 == 0:
                log('  %d/%d requests, %d articles (%.0fs)' % (n, len(jobs), len(done_pid), time.time() - t0))
    log('articles done: %d (%.0fs)' % (len(done_pid), time.time() - t0))

    # ---- phase B: extracts, only for articles that will actually be used
    pages = [json.loads(l) for l in open(OUT, encoding='utf-8')]
    osm_q = set(qids_from_osm())
    want = [p['pid'] for p in pages if p.get('qid') in osm_q or (not NOT_SIGHT.search(p.get('desc', '')) and (SIGHT.search(p.get('desc', '') + ' ' + p['title']) or p.get('thumb')))]
    EX = os.path.join(WORK, 'wiki_extracts.jsonl')
    have = set()
    if os.path.exists(EX):
        for l in open(EX, encoding='utf-8'):
            try:
                have.add(json.loads(l)['pid'])
            except ValueError:
                pass
    want = [p for p in want if p not in have]
    log('extracts needed for %d of %d articles' % (len(want), len(pages)))
    chunks = [want[i:i + 20] for i in range(0, len(want), 20)]
    with open(EX, 'a', encoding='utf-8') as out, ThreadPoolExecutor(2) as ex:
        for n, res in enumerate(ex.map(extracts, chunks)):
            for pid, text in res.items():
                out.write(json.dumps({'pid': pid, 'extract': text}, ensure_ascii=False) + chr(10))
            out.flush()
            if n % 50 == 0:
                log('  extracts %d/%d requests (%.0fs)' % (n, len(chunks), time.time() - t0))
    log('done (%.0fs)' % (time.time() - t0))


if __name__ == '__main__':
    main()
