#!/usr/bin/env bash
# Makes the offline map from nothing: fetches OpenStreetMap's data and a Protomaps daily build, and runs build-offline.py.
# About half an hour with 10 processors, 8 GB of memory and 12 GB of disk. Nothing is fetched twice: delete WORK/src to start again.
#
#   scripts/app/basemap/build-offline.sh YYYYMMDD PLACES.db WORK [OUT]
#
# YYYYMMDD  a Protomaps daily build (they are kept for about a week)
# PLACES.db the places database of the release: buildings and landmarks are kept near its places only
# OUT       where the pieces go; the app's own folder unless given
# Needs osmium, the go-pmtiles program (PMTILES, or pmtiles on the path) and Python (PYTHON) with the packages that
# build-offline.py names.
set -euo pipefail
DATE="${1:?usage: build-offline.sh YYYYMMDD PLACES.db WORK [OUT]}"; PLACES="${2:?the places database}"; WORK="${3:?a work folder}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; OUT="${4:-$HERE/../../../mobile/public/offline-map}"
PMTILES="${PMTILES:-pmtiles}"; PYTHON="${PYTHON:-python3}"; JOBS="${JOBS:-10}"
SRC="$WORK/src"; mkdir -p "$SRC" "$WORK/out"

get() { [ -s "$SRC/$1" ] || { curl -fsSL --retry 5 -o "$SRC/$1.part" "$2" && mv "$SRC/$1.part" "$SRC/$1"; }; }
# OpenStreetMap France's copies of the extracts, made daily; Geofabrik's are the same data but may be very slow.
get uk.osm.pbf https://download.openstreetmap.fr/extracts/europe/united_kingdom-latest.osm.pbf &
get ireland.osm.pbf https://download.openstreetmap.fr/extracts/europe/ireland-latest.osm.pbf &
get man.osm.pbf https://download.geofabrik.de/europe/isle-of-man-latest.osm.pbf &
( [ -s "$SRC/region.geojson" ] || "$PYTHON" "$HERE/build-offline.py" region --places "$PLACES" --out "$SRC/region.geojson"
  [ -s "$SRC/z14.pmtiles" ] || { "$PMTILES" extract "https://build.protomaps.com/$DATE.pmtiles" "$SRC/z14.part.pmtiles" --region="$SRC/region.geojson" --maxzoom=14 && mv "$SRC/z14.part.pmtiles" "$SRC/z14.pmtiles"; } ) &
for job in $(jobs -p); do wait "$job"; done

LINES="w/barrier=wall,fence,hedge,retaining_wall,city_wall w/natural=cliff n/barrier=gate,stile,kissing_gate,cattle_grid,swing_gate,lift_gate,entrance n/highway=stile"
NEAR="wr/building n/amenity n/historic n/tourism n/man_made n/natural=stone,rock,peak,cave_entrance,spring"
CONF="$WORK/export.json"
echo '{"attributes":{},"linear_tags":["barrier","natural"],"area_tags":["building"],"include_tags":["building","barrier","highway","natural","name","amenity","tourism","historic","man_made"]}' > "$CONF"
sieve() {  # <name> <filters...>
  local name="$1"; shift
  [ -s "$WORK/$name.osm.pbf" ] && return
  for c in uk ireland man; do osmium tags-filter "$SRC/$c.osm.pbf" "$@" -o "$WORK/$name-$c.osm.pbf" --overwrite --no-progress & done; wait
  osmium merge "$WORK/$name"-{uk,ireland,man}.osm.pbf -o "$WORK/$name.part.osm.pbf" --overwrite --no-progress
  mv "$WORK/$name.part.osm.pbf" "$WORK/$name.osm.pbf"; rm -f "$WORK/$name"-{uk,ireland,man}.osm.pbf
}
# shellcheck disable=SC2086
sieve lines $LINES & sieve near $NEAR & wait
[ -s "$WORK/out/base.pmtiles" ] || "$PYTHON" "$HERE/build-offline.py" base --tiles "$SRC/z14.pmtiles" --out "$WORK/out/base.pmtiles" --jobs "$JOBS"
osmium export "$WORK/lines.osm.pbf" -c "$CONF" -f geojsonseq -x print_record_separator=false -o "$WORK/lines.seq" --overwrite --no-progress
osmium export "$WORK/near.osm.pbf" -c "$CONF" -f geojsonseq -x print_record_separator=false --no-progress |
  "$PYTHON" "$HERE/build-offline.py" detail --osm-lines "$WORK/lines.seq" --osm-near - --places "$PLACES" --region "$SRC/region.geojson" --out "$WORK/out/detail.pmtiles" --jobs "$JOBS"
rm -f "$WORK/lines.seq"
"$PYTHON" "$HERE/build-offline.py" split --base "$WORK/out/base.pmtiles" --detail "$WORK/out/detail.pmtiles" --out "$OUT" --version "$DATE"
