#!/usr/bin/env bash
# Downloads the raw open data the pack is built from (resumable). Run from the project root.
set -e
cd "$(dirname "$0")/.."
mkdir -p data/raw
get() { echo "== $2"; curl -L --fail -C - -o "data/raw/$2" "$1"; }
get https://download.geofabrik.de/asia/india-latest.osm.pbf india-latest.osm.pbf
get https://dumps.wikimedia.org/enwikivoyage/latest/enwikivoyage-latest-pages-articles.xml.bz2 enwikivoyage-latest-pages-articles.xml.bz2
get https://dumps.wikimedia.org/enwiki/latest/enwiki-latest-geo_tags.sql.gz enwiki-latest-geo_tags.sql.gz
get https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson ne_admin1.geojson
echo done
