#!/usr/bin/env bash
# Makes the overview basemap again from a Protomaps daily build: extracts Great Britain and Northern Ireland to zoom 9,
# then strips the land-use and points-of-interest layers with slim.py.
#
#   scripts/app/basemap/build-basemap.sh 20261208 [OUTFILE]
#
# Needs the go-pmtiles command line (https://github.com/protomaps/go-pmtiles, installed as `pmtiles`, or set PMTILES)
# and Python 3 with the `pmtiles` package. Protomaps keeps its daily builds for about a week, so this is run by hand
# when the map is to be refreshed and the result is committed; neither the app build nor CI runs it. After it, update
# basemap.json with the printed size and hash and the build's metadata, and run `node scripts/app/basemap/check.mjs`.
set -euo pipefail

DATE="${1:?usage: build-basemap.sh YYYYMMDD [OUTFILE]}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${2:-$HERE/gb-ni-z9-$DATE.pmtiles}"
PMTILES="${PMTILES:-pmtiles}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

"$PMTILES" extract "https://build.protomaps.com/$DATE.pmtiles" "$WORK/extract.pmtiles" --region="$HERE/gbni.geojson" --maxzoom=9
python3 "$HERE/slim.py" "$WORK/extract.pmtiles" "$OUT" landuse,pois

echo "wrote $OUT"
ls -l "$OUT"
sha256sum "$OUT"
