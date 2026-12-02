"""Shared settings for the India data pack build. Run the scripts from the project root:

    python tools/build_osm.py          # OpenStreetMap extract (sights, stays, food, shops, stations, towns)
    python tools/build_services.py     # OpenStreetMap services: fuel, ATM, hospital, pharmacy, toilets, EV, repair (about 3 min)
    python tools/build_wikivoyage.py   # travel-guide listings
    python tools/build_wikipedia.py    # Wikipedia articles inside India (coordinates, blurbs, photos)
    python tools/build_pack.py         # merge and write the pack (cells, towns, guides, manifest)
    python tools/build_regions.py      # regions.json (states and regions with their best places), needs the pack
    python tools/build_holidays.py     # js/holidays.js from the python 'holidays' package (optional)
    python tools/check_pack.py         # validate a pack

or all of them: python tools/build_all.py

Environment: PACK_OUT writes/reads the pack in another folder (default data/pack), so a new build can be
checked before it replaces the old one.
"""
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RAW = os.path.join(ROOT, 'data', 'raw')
WORK = os.path.join(ROOT, 'data', 'work')
PACK = os.path.abspath(os.environ.get('PACK_OUT') or os.path.join(ROOT, 'data', 'pack'))
for d in (RAW, WORK, PACK):
    os.makedirs(d, exist_ok=True)

CELL = 0.25   # degrees per cell file (about 27 km)
UA = 'TPVM-pack-builder/1.0 (https://github.com/EshanOzarkar/TPVM-Trip-Planning-Without-Mess-; one-off local build of a travel-planner data pack)'

# a rough box around India, used to discard everything else quickly
INDIA_BOX = (6.0, 68.0, 37.5, 98.0)   # south, west, north, east


def in_box(lat, lon):
    return INDIA_BOX[0] <= lat <= INDIA_BOX[2] and INDIA_BOX[1] <= lon <= INDIA_BOX[3]


def cell_key(lat, lon):
    return '%d_%d' % (int(lat // CELL), int(lon // CELL))


def jdump(path, obj):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))


def jload(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def log(*a):
    print(*a, flush=True)


# ---------------------------------------------------------------- OSM categories
# (key, value) pairs we keep, and the app category each belongs to.
SEE = {
    'tourism': {'attraction', 'museum', 'viewpoint', 'gallery', 'theme_park', 'zoo', 'aquarium', 'artwork'},
    'historic': {'monument', 'castle', 'fort', 'palace', 'memorial', 'archaeological_site', 'ruins', 'tomb',
                 'city_gate', 'battlefield', 'building', 'manor', 'wayside_shrine', 'temple', 'church', 'mosque'},
    'leisure': {'park', 'garden', 'nature_reserve'},
    'amenity': {'place_of_worship'},
    'natural': {'beach', 'waterfall', 'peak', 'cave_entrance', 'hot_spring', 'bay'},
    'waterway': {'dam', 'waterfall'},
    'man_made': {'lighthouse'},
}
STAY = {'tourism': {'hotel', 'guest_house', 'hostel', 'apartment', 'motel', 'resort', 'chalet', 'camp_site'}}
FOOD = {'amenity': {'restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream'},
        'shop': {'bakery', 'confectionery', 'pastry'}}
SHOP = {'shop': {'mall', 'department_store', 'souvenir', 'handicraft', 'craft', 'gift', 'jewelry', 'clothes', 'fabric',
                 'boutique', 'antiques', 'art', 'books', 'variety_store'},
        'amenity': {'marketplace'}}
TRANSIT = {'aeroway': {'aerodrome'}, 'railway': {'station'}, 'amenity': {'bus_station'}}
# services for "on the way" search: collected by build_services.py (a separate, cheaper pass), not by build_osm.py
SVC = {'amenity': {'fuel', 'atm', 'bank', 'hospital', 'clinic', 'pharmacy', 'toilets', 'charging_station'},
       'shop': {'car_repair', 'tyres'},
       'highway': {'rest_area', 'services'}}
PLACES = {'place': {'city', 'town', 'village', 'suburb'}}

CATS = {'see': SEE, 'stay': STAY, 'food': FOOD, 'shop': SHOP, 'transit': TRANSIT}   # categories of the main pass
ORDER = ['transit', 'stay', 'food', 'shop', 'see']   # a place that fits several categories goes in the first

# tags kept on each place (the app reads these)
KEEP_TAGS = ['name', 'name:en', 'alt_name', 'tourism', 'historic', 'amenity', 'shop', 'leisure', 'natural', 'waterway',
             'man_made', 'aeroway', 'railway', 'station', 'iata', 'cuisine', 'website', 'contact:website', 'phone',
             'contact:phone', 'opening_hours', 'stars', 'wikidata', 'wikipedia', 'religion', 'denomination',
             'heritage', 'fee', 'diet:vegetarian', 'ele', 'internet_access']
# tags kept on a service (fuel, ATM, hospital ...)
SVC_TAGS = ['name', 'name:en', 'brand', 'operator', 'amenity', 'shop', 'highway', 'opening_hours', 'phone', 'contact:phone',
            'fuel:cng', 'fuel:diesel', 'emergency', 'fee', 'access']

LATIN = re.compile(r"[A-Za-z]")


def english_name(tags):
    """The English-readable name of a place, or None (names written only in another script are skipped)."""
    for k in ('name:en', 'name', 'int_name'):
        v = tags.get(k)
        if v and LATIN.search(v):
            return v.strip()
    return None
