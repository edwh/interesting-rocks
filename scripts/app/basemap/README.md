# Overview basemap

`gb-ni-z9-20261208.pmtiles` is the built-in map the app draws behind the pins when there is no connection: Great
Britain and Northern Ireland, zoom 0 to 9, vector tiles, 6,005,057 bytes. It is committed to git because Protomaps keeps
its daily builds for only about a week. The app build copies it to `mobile/public/basemap/overview.pmtiles`.

| | |
|---|---|
| Source | The Protomaps daily build of 8 December 2026 (`https://build.protomaps.com/20261208.pmtiles`), basemap version 4.15.2 |
| OpenStreetMap data of | 2026-12-08T04:00:00Z (the build's replication time, recorded in the file's own metadata) |
| Extract | `pmtiles extract ... --region=gbni.geojson --maxzoom=9`: Great Britain and a box over Northern Ireland, bounding box -8.3, 49.9, 1.8, 60.9 |
| Slimmed | the `landuse` and `pois` layers removed from every tile by `slim.py`; left: `boundaries`, `buildings`, `earth`, `landcover`, `places`, `roads`, `water` |
| Format | PMTiles v3, MVT tiles, gzip tile and directory compression, 354 tile entries |
| SHA-256 | `5cac4e3427d31929a019e349f8cbc4b086d262df24d3c0193796dca15f156abf` |

## Licence and attribution

The data is OpenStreetMap data, available under the Open Database Licence 1.0, with Natural Earth in the Protomaps
description. The Protomaps documents say the basemap is distributed as an Open Database Licence Produced Work that needs
OpenStreetMap attribution (https://docs.protomaps.com/basemaps/downloads, read 8 December 2026).

- On the map, always visible: `© OpenStreetMap contributors`, linking to https://www.openstreetmap.org/copyright
  (the file's own attribution is `© OpenStreetMap`).
- In About: "Overview map: © OpenStreetMap contributors (Open Database Licence 1.0), prepared with a Protomaps basemap
  build of 8 December 2026."

The code in this folder is MIT licensed like the rest of the repository; that licence does not cover the map data.

## Files

| File | What it is |
|---|---|
| `gb-ni-z9-20261208.pmtiles` | the map |
| `basemap.json` | the pin: build, size, hash, zoom range, bounding box, dropped and remaining layers |
| `check.mjs` | no dependencies; fails when the file's size or hash differ from the pin, the magic is not `PMTiles`, the version is not 3, the tile type is not MVT, the zoom range is not 0 to 9, or the size is outside 5 to 7 MB. Run by `make data-check` and by `basemap.test.mjs` |
| `slim.py` | strips named layers from every tile (needs Python and the `pmtiles` package) |
| `gbni.geojson` | the region polygon |
| `build-basemap.sh` | makes the file again from a Protomaps build date (needs the go-pmtiles command line); CI never runs it |

## Making it again

```
scripts/app/basemap/build-basemap.sh 20270105
```

Then update `basemap.json` (size, hash, build, replication time, version, `file`), rename the committed file, run
`node scripts/app/basemap/check.mjs`, and change the build date in the About text (`core/src/credits`).

The app reads the whole file once into memory and checks the same header rules before it draws (data.md section 12.3).
If the file cannot be read the map shows its plain background with the pins on it.
