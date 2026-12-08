# Offline map, pins and on-device database: research

Research note, 8 December 2026. Scope: a Capacitor 8 phone app (Android first) for about 120,000 places in Britain that must
work with no signal. Every external claim has a URL and the date it was read (all 8 December 2026 unless stated). Numbers
marked "measured" were produced on one 20-core Linux desktop (loaded: load average 18 to 30 during the runs, so timings are
upper-ish bounds on that machine; "4x throttle" is Chromium's CPU throttling, a rough stand-in for a mid-range phone).
Nothing here was run on a phone or an emulator: items that need a device are listed in section 8.

## 0. Decisions in one table

| # | Question | Recommendation |
|---|---|---|
| a | Online basemap | Do not make `tile.openstreetmap.org` the only or default source of a published app. Use it only as an optional high-zoom layer in v1 (identified, cached, no prefetch), and plan to replace it with PMTiles served from our own server (a 1.3 GB GB+NI file to z14, measured). OpenFreeMap is the keyless fallback if we move to MapLibre. |
| b | Offline overview map | Yes, practical: a GB+NI vector basemap to z9 with landuse and POIs removed is **6.0 MB** (z8: 2.5 MB, z10: 13.4 MB), measured. Render it with `protomaps-leaflet` on the existing Leaflet map (measured: works, roughly 100 to 250 KB read per screen). Keep MapLibre GL JS as the later option if labels/3D are wanted. |
| c | Drawing 120,000 pins | Supercluster over a compact binary points file, drawing only what is in view; never put 120,000 Leaflet markers in the DOM. Fallback: database grid clustering over an R*Tree/grid-bounded viewport query. |
| d | On-device DB | `@capacitor-community/sqlite` 8.1.1 (MIT, SQLCipher 4.17.0 = SQLite 3.53.3 on Android, R*Tree and FTS5 compiled in, measured). Open the places file read-only; keep user data in a second, writable database. Browser and tests: `@sqlite.org/sqlite-wasm` 3.54.1 main-thread in-memory (needs no COOP/COEP headers, measured). |
| e | Getting the DB onto the phone | Ship a snapshot inside the app AND update over the network. Download, verify and swap in a small native step (our local plugin), not through the JS bridge. Versioned file names make the swap atomic. |

## 1. (a) Online basemap and the OpenStreetMap tile policy

### 1.1 What the policy says (read 8 December 2026)

Source: https://operations.osmfoundation.org/policies/tiles/ . The fetched text shows no last-modified date; it says "This
policy may change at any time". Quotes are verbatim from the page.

Required:
* Attribution: "Show OpenStreetMap licence attribution clearly on the map (typically bottom-right)." and "Do not hide attribution beneath UI, behind toggles, or off-screen."
* Identification: "Send a clear, unique User-Agent string that names your app and optionally includes a contact URL or email." and "Do not use a library default User-Agent, and never impersonate another app or a browser." "Browsers are expected to send a valid Referer header. Native apps usually do not have a referer, this is ok." Also "Do not set a restrictive Referrer-Policy that prevents the Referer header being sent".
* Caching: "Honour server caching headers (Cache-Control, Expires, Etag)." "If your cache cannot read them, cache each tile for at least 7 days." "Never send Cache-Control: no-cache, Pragma: no-cache, or similar no-cache headers by default."
* HTTPS only: the plain HTTP URL is disallowed.

Forbidden:
* "Offline use is not permitted on tile.openstreetmap.org."
* "Bulk downloading is any pre-emptive fetching of tiles other than those a user is actively viewing." Not permitted: "Any 'download for offline' button or background job that fetches tiles a user is not currently viewing." and "Preloading entire towns/regions or multiple zoom stacks 'just in case'."
* "Bulk download ('scrape') tiles or offer prefetch features."
* Relying on a library default User-Agent, or a generic proxy UA.
* Heavy use: no numeric limit is published. "We may block access, without notice, if your usage degrades the service." "Availability is best-effort: there is no SLA or guarantee."

### 1.2 What that means for an installed Leaflet app in a WebView

* Allowed in principle: showing tiles for the area the user is looking at, with attribution, HTTPS, honoured cache headers (the WebView HTTP cache does this by default; do not add `no-cache` headers).
* Forbidden: any "save this area for offline" feature, pre-fetching neighbouring zoom levels beyond Leaflet's normal view buffer, and anything that reads tiles into our own store for later. So OSM raster tiles cannot be the offline answer.
* Identification is the weak point. Every Capacitor Android app is served from `https://localhost` by default (https://capacitorjs.com/docs/config, `server.androidScheme` default https and `server.hostname` default localhost), so the Referer says nothing about which app it is. The User-Agent can be given an app token: `android.appendUserAgent` is "String to append to the original user agent of Capacitor Web View for Android" (same page). The policy also says "never impersonate a browser"; a WebView user agent with a distinct app token appended is the closest an installed app can get, but it is still a browser-shaped string. This is a judgement call that I could not settle from the policy text. Contact details belong in that token (a project URL, not a personal email).
* Volume risk: policy calls out nothing numeric, so a popular app can be blocked without warning. Our current web map already uses these tiles (`js/main.js:46`), at web-site volumes.

### 1.3 Alternatives that need no API key (survey)

| Option | Key? | Terms (as read) | Offline / bulk | Attribution | Fit |
|---|---|---|---|---|---|
| Own PMTiles from a Protomaps build, self-hosted (static file, HTTP range) | none | Basemap "distributed as an Open Database License Produced Work (OpenStreetMap attribution required)"; tooling "BSD and ODbL" (https://docs.protomaps.com/basemaps/downloads, https://docs.protomaps.com/). Ours to serve, so ours to cache. | Allowed: it is our data. | OpenStreetMap, linked to openstreetmap.org/copyright | Best. Costs hosting only. |
| OpenFreeMap public instance (vector, OpenMapTiles schema) | none | https://openfreemap.org/ : "Using our public instance is completely free: there are no limits on the number of map views or requests." "There's no registration, no user database, no API keys, and no cookies." Commercial use: "Yes." Terms of service last updated 24 November 2026 (https://openfreemap.org/tos/): no SLA ("may discontinue it at any time without notice"). | Offline allowed only in small pieces: each download "at most 3,000 tiles and at most 50 MB", "at most 4 parallel requests", unique User-Agent, started by the user; larger needs contacting them (https://openfreemap.org/tos/, https://openfreemap.org/quick_start/). Too small for a country. | "OpenFreeMap © OpenMapTiles Data from OpenStreetMap"; MapLibre adds it automatically; "You do not need to display the OpenFreeMap part, but it is nice if you do." | Good keyless online basemap if we use MapLibre. Different schema from Protomaps (so `protomaps-leaflet` cannot draw it). Styles: `https://tiles.openfreemap.org/styles/liberty`, `.../bright`, `.../positron`. Leaflet integration is through `@maplibre/maplibre-gl-leaflet` (WebGL inside Leaflet). |
| Protomaps hosted API | key | Not documented on the docs site fetched; skipped. | | | Not needed. |
| CARTO basemaps | key required | "An API key is required to use CARTO basemaps"; free "for non-commercial use up to 5M tile requests a month and for commercial use up to 1M a month" (https://github.com/CartoDB/basemap-styles). Without a key tiles carry a watermark. | Not stated | "© OpenStreetMap, © CARTO" | Rejected: key. |
| MapTiler, Stadia, Thunderforest, Geoapify and similar | key / registration | Free tiers non-commercial or low volume (https://wiki.openstreetmap.org/wiki/Raster_tile_providers) | | | Rejected: keys. |
| OpenTopoMap, OSM France / HOT, CyclOSM | none | Listed as "free" with their own policies; offline and app use not stated (same wiki page) | unknown | OSM + provider | Not recommended for an app: unstated terms. |
| OSM Germany | none | "commercial and high-traffic use restricted" (same wiki page) | | | Rejected. |

Attribution wording, from the OSM Foundation guidelines (https://osmfoundation.org/wiki/Licence/Attribution_Guidelines): "Attribution must be to 'OpenStreetMap'." "© OpenStreetMap contributors" and "© OpenStreetMap" are acceptable. It must "make it clear that the data is available under the Open Database License", done by linking the text to openstreetmap.org/copyright. In an app the credit "should typically appear in a corner of the map", may collapse after five seconds or on interaction, but licence information must then stay reachable, "for example through an '(i)' button in the corner of the map or an 'About' option in a menu". Use: `&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors` and add an About row.

### 1.4 Recommendation (a)

1. v1 online basemap: keep the existing OSM raster layer **only above the bundled overview's useful zoom** (zoom 10 and up), as an optional second layer, with an appended app User-Agent token, attribution, no prefetch, and a settings switch to turn it off. Honest limitation: nothing in the policy gives us a volume guarantee.
2. Plan the replacement now: serve our own PMTiles. Measured extract sizes from today's Protomaps build (section 2.2): GB+NI to z13 is 663 MB, to z14 is 1.3 GB. A static 1.3 GB file behind HTTP range requests is a small operational burden (the app reads a few hundred KB per screen). That removes the identification and volume risks entirely and also makes the optional offline "download this area" feature legal.
3. If we later want a richer online style without hosting a planet extract: OpenFreeMap with MapLibre, accepting no SLA.

## 2. (b) Offline overview basemap

### 2.1 How it was measured

`go install github.com/protomaps/go-pmtiles@latest` into `/tmp/claude-1000/s/574912389847/scratchpad/spike/bin` worked
(binary `go-pmtiles`, 83 MB, built with Go 1.23.12). The documented download page
(https://docs.protomaps.com/basemaps/downloads) points to https://maps.protomaps.com/builds and warns "URLs may change and hotlinking to these downloads are discouraged"; it keeps "All builds for the past week" and the latest build per patch version. The file name pattern `https://build.protomaps.com/YYYYMMDD.pmtiles` is not documented on that page, but `HEAD` returned 200 for 20261206 to 20261208, and `go-pmtiles extract` read from `https://build.protomaps.com/20261208.pmtiles` by HTTP range (build metadata: Protomaps basemap version 4.15.2, OSM replication time 2026-12-08T04:00:00Z). Attribution in the metadata: "© OpenStreetMap". The full planet file is "roughly 120 gigabytes" with zoom 0 to 15 (same docs page).

Two regions: a rectangle (`--bbox=-8.7,49.8,2.0,61.0`, which includes all of Ireland and bits of France) and a rough GB+NI polygon
(`gbni.geojson` in the spike folder, `--region`). Polygon results are the numbers to plan with.

### 2.2 Results (measured, today's build)

| Max zoom | Bounding box | GB+NI polygon | GB+NI polygon, landuse + POIs removed (my script) | Without landuse, POIs, landcover |
|---|---|---|---|---|
| 6 | 1.3 MB | n/a | n/a | n/a |
| 7 | 2.6 MB | n/a | n/a | n/a |
| 8 | 7.0 MB | 5.8 MB | **2.5 MB** | 2.2 MB |
| 9 | 21.4 MB | 18.1 MB | **6.0 MB** | 5.6 MB |
| 10 | 61.5 MB | 53.5 MB | 13.4 MB | 13.0 MB |
| 11 | 152 MB (dry run) | | | |
| 12 | 352 MB (dry run) | | | |
| 13 | | 663 MB (dry run) | | |
| 14 | | 1.3 GB (dry run) | | |

Uncompressed layer shares at z8 (bytes in the MVT, the archive is gzip per tile): landuse 61.4 %, places 10.0 %, roads 9.9 %, water 7.0 %, landcover 5.4 %, earth 4.2 %, boundaries 1.7 %, pois 0.3 %. So landuse (parks, forests, farmland polygons) is most of the weight and is not needed for a context map under the pins. The removal script is `spike/bin/slim.py` (pure Python, uses the `pmtiles` and `mapbox-vector-tile` packages): it strips named layers from each tile and rewrites the archive, and the result opens with `go-pmtiles show`. Its output was drawn in the browser (below), which is the only validation it has had.

Dense areas cost more: a 0.5 x 0.3 degree box over London to z14 is 33 MB, a 25 km box in the Lake District to z14 is 6.1 MB (z15: 11 MB), Cumbria-sized (1.4 x 0.9 degrees) to z13 is 20 MB. That is the budget for optional user-started "download this area" packs (section 2.5).

Answer to "single-digit megabytes": yes. **z9, polygon, landuse and POIs removed, 6.0 MB** (z8 is 2.5 MB). Gzip does not shrink it further (tiles are already gzip). Overview text: place names and roads to about county scale. At zoom 10 and above the file has no data; the renderer over-zooms the z9 tiles (screenshot check below: major roads and rivers stay, small roads do not exist).

### 2.3 Rendering: protomaps-leaflet on Leaflet versus MapLibre GL JS in the WebView

I drew the slimmed z9 archive with `protomaps-leaflet` 5.1.0 on Leaflet 1.9.4 in headless Chromium (412 x 800 viewport), served with HTTP range. It rendered correctly at z6, z8, z9, and over-zoomed to z11 and z13: coastline, land, water, city and town labels, major roads. Per screen it read between 89 KB and 239 KB of the file (2 to 7 range requests). No glyph or sprite files are needed because labels are drawn with canvas text. Screenshots: `/tmp/claude-1000/s/574912389847/scratchpad/bench/shot-z6.png` (and z8, z9, z11over, z13over).

| | `protomaps-leaflet` 5.1.0 | MapLibre GL JS 6.21.0 (+ `pmtiles` 4.5.0 + `@protomaps/basemaps` 5.7.2) |
|---|---|---|
| Fits existing code | Yes: it is a Leaflet layer; the markers, popups, plugins stay | No: second map engine; Leaflet markers would have to move onto MapLibre layers or use `@maplibre/maplibre-gl-leaflet` 0.1.4 |
| Size shipped (measured raw / gzip) | 128 KB / 38 KB (`protomaps-leaflet.js`) plus `pmtiles` 20 KB / 8 KB | 1,125 KB / 302 KB main plus 524 KB / 150 KB worker plus CSS 72 KB / 10 KB, plus `basemaps` 39 KB / 7 KB |
| Requirements | Canvas | WebGL2 is mandatory in v6: "Code on v6 should expect a `GPUInitializationError`" without it (https://maplibre.org/maplibre-gl-js/docs/guides/v5-to-v6-migration-guide/, found by search 8 Dec 2026, page body not re-fetched); v6 ships "as ES modules only" (https://maplibre.org/maplibre-gl-js/docs/) |
| Assets | none | glyph PBFs and sprites: "a full basemap needs not only a style and a tileset, but also MapLibre fontstack and spritesheet assets"; the hosted ones can be downloaded as zips "if you need to host them yourself or offline" (https://docs.protomaps.com/basemaps/maplibre). Sizes measured from the assets repo: Noto Sans Regular 6.2 MB for all 256 ranges but only about 0.27 MB for the Latin ranges; sprites v4 0.15 MB. Fonts are under the SIL Open Font License, sprites "derived from MIT-licensed tangrams/icons" (https://github.com/protomaps/basemaps-assets). |
| Maintenance | **"in maintenance mode"**: "recommended only for legacy projects that depend heavily on Leaflet" (https://docs.protomaps.com/basemaps/leaflet, https://github.com/protomaps/protomaps-leaflet). Last npm release 18 June 2025 (`npm view`). Licence BSD-3-Clause. | Active (v6.21.0 published 4 Dec 2026), BSD-3-Clause |
| Quality | Canvas 2D, fine at overview scale; labels are good | Smoother zoom, rotation, 3D; heavier on low-end phones |

Recommendation (b): use `protomaps-leaflet` now, because the whole point of the overview is cheap context under existing Leaflet markers, and treat its maintenance-mode status as a known, small risk: pin 5.1.0, wrap it behind our own `BaseLayer` interface so that replacing it with MapLibre (same PMTiles files and the same `@protomaps/basemaps` style package) is a one-file change.

### 2.4 Two traps found while testing the plan

1. **Range requests to Capacitor's own web server look wrong.** `pmtiles` normally reads an archive with HTTP `Range` requests. In `@capacitor/android` 8.6.0, `WebViewLocalServer.handleLocalRequest` (lines 363 to 397 of `capacitor/src/main/java/com/getcapacitor/WebViewLocalServer.java`) answers a Range request with status 206 and a `Content-Range` header computed from the header text, but returns the stream from byte 0: nothing skips to the requested start (`LollipopLazyInputStream` only wraps the handler). I read the code; I did not run it on a device. Plan for it: do not give `pmtiles` a URL under the app's own origin. Use a custom `Source` that holds the whole 6 MB archive in an `ArrayBuffer` (loaded once with an ordinary `fetch` without Range) or reads slices with `Filesystem.readFile({ offset, length })` (native only, "Partial reads (since 8.1.0)", https://capacitorjs.com/docs/apis/filesystem). The in-memory way is simplest and 6 MB is small.
2. **The build is not permanent.** Protomaps keeps daily builds for a week. The overview file must be built once, committed to our release storage (not to git) with its build id, and reused; a CI job that extracts live each time would give different files and a failing test the day after the build rolls off.

### 2.5 Offline strategy (recommendation)

* Always available: the bundled z0 to z9 overview (6.0 MB) as the base layer, and the pins from the database. This is "offline with GPS".
* Online and zoom 10 or more: raster/our PMTiles layer on top (section 1.4). Offline: the over-zoomed overview shows through.
* Optional later: user-started "download this area" packs of our own PMTiles (a 25 km box to z14 is 6 MB in countryside, 33 MB in London), allowed because it is our data, from our server, never from OSM tile servers.

## 3. (c) Drawing up to 120,000 places

### 3.1 Evidence

Measured in headless Chromium, 412 x 800 viewport, 119,573 points of the real data (`pts.json`, 2.6 MB), Leaflet 1.9.4, scripts in `/tmp/claude-1000/s/574912389847/scratchpad/bench` (`b2.mjs`, `web/mc.html`):

| | Desktop | 4x CPU throttle |
|---|---|---|
| `leaflet.markercluster` 1.5.3, `chunkedLoading: true`, all 119,573 `L.marker`s: time to load all | 0.8 s | 5.9 s |
| same: JS heap afterwards | 153 MB | 152 MB |
| same: set view to London at zoom 14 (`disableClusteringAtZoom: 14` as on the web map): DOM markers on screen / time | 4,962 / 1.0 s | 4,962 / 4.6 s |
| same at zoom 16 | 961 / 2.7 s | 961 / 3.8 s |
| same at zoom 9 and 12 | about 500 DOM nodes, 73 and 77 ms | 514 and 630 ms |
| Supercluster 9.1.0, `load` of all points | 162 to 215 ms | 682 ms |
| Supercluster `getClusters` for the viewport, plus drawing the 57 to 180 results as canvas circles, per view change | 10 to 33 ms (two animation frames) | 28 to 47 ms |
| Supercluster JS heap | 49 to 59 MB | 55 MB |

(Node, no browser: `getClusters` for the whole country at zoom 8 is 0.7 ms and returns 1,218 clusters; at zoom 11 it returns 23,183 items in 7.7 ms, at zoom 14 60,868 items in 18 ms. A country-wide bbox at high zoom must never be drawn: always ask for the screen's bbox only.)

Documentation: `leaflet.markercluster` advertises "ready for hundreds of thousands of markers" and `addLayers` "about 0.4 s for 200k markers on a desktop", and says to use `chunkedLoading` "on slow devices" (https://github.com/Leaflet/Leaflet.markercluster, read 8 Dec 2026; latest npm is 2.0.0, works with Leaflet 1.9 and 2.0). That matches the measurement for loading. The cost is not loading but the number of live DOM markers when clustering is switched off: the web map's `disableClusteringAtZoom: 14` (`js/main.js:53`) shows 4,962 DOM markers over central London at zoom 14, which took 1.0 s on this desktop and 4.6 s throttled. Supercluster: "A very fast JavaScript library for geospatial point clustering for browsers and Node", `load` takes GeoJSON points, `getClusters(bbox, zoom)`, options `radius` (default 40), `maxZoom` (default 16), `minPoints`, `map`/`reduce`; "Once loaded, index is immutable" (https://github.com/mapbox/supercluster, read 8 Dec 2026; ISC).

Database side (SQLite 3.54.1 in Node, 119,573 rows, R*Tree + table; the data research note chose an integer grid cell instead of R*Tree, which is fine for this purpose):

| Query | Median |
|---|---|
| R*Tree viewport, London zoom-10 box, 8,638 rows with name | 30 ms |
| R*Tree viewport, central London zoom-13 box, 1,435 rows | 4 ms |
| R*Tree box around a point (about 1 km), 673 rows | 0.7 ms |
| All 119,573 rows, id + category + lat + lon | 243 to 363 ms |
| Grid cluster in SQL, whole country at 0.5 degree cells | 80 ms (224 cells) |
| Grid cluster in SQL, 1.5 degree viewport at 0.05 degree cells | 29 ms (816 cells) |
| FTS5 prefix `stone*`, top 30 by rank | 3.8 ms |

The bridge is the real constraint: issue 602 on the plugin repository, "native is almost 10x slower than web when selecting 15mb data" (open, with comments of multi-second queries on iOS and about 135 s for 48,000 `executeSet` inserts) attributes it to serialisation (https://github.com/capacitor-community/sqlite/issues/602, read via `gh` 8 Dec 2026). Capacitor's own docs say the same about HTTP: "parsing and transferring large amount of data from native to the web can cause issues" (https://capacitorjs.com/docs/apis/http). So pulling 120,000 rows through the plugin at every start is the one design to avoid.

### 3.2 Recommendation (c)

1. Build a compact binary points file at data-build time next to the database: per place `lat` and `lon` as 1e-5 degree integers, a 1-byte layer index and the database row number: 13 bytes per place, measured **1.55 MB raw, 0.79 MB gzip** (columnar, sorted by latitude, delta-coded latitudes; 0.97 MB gzip row-wise).
2. At start, load it (fast: it is a file, not a bridge result), build a Supercluster index in a **Web Worker** (162 to 215 ms desktop, 0.7 s throttled; in the worker it cannot block touch scrolling). Per `moveend`, ask for `getClusters(viewBounds, round(zoom))`.
3. Draw at most a few hundred items: clusters as numbered discs, singles as the layer's pin. Use Leaflet divIcons only up to a cap (say 300 items) and a canvas renderer beyond it; measured canvas drawing of 60 to 180 items was 10 to 47 ms per view change.
4. Filters (layer on/off, hide visited, access): rebuild the index from the filtered subset in the worker (debounced), or keep one index per layer and merge only at zoom 14 and above. Supercluster is immutable, so no incremental add/remove.
5. Details of a tapped place come from the database by row number; the list, search and "near me" come from the database (R*Tree or grid, 1 to 30 ms).
6. Replace `leaflet.markercluster` entirely in the app. Keep it in the web map if wanted: the web map is unchanged by this note.

Fallback if Supercluster in the WebView misbehaves (memory on low-end phones): ask the database for the viewport (R*Tree or grid, at most about 2,000 rows) and cluster by grid cell in SQL at zoom 12 and below (29 ms on desktop). Results are fewer than 1,000 cells, drawn on canvas. Cost: one bridge round trip per move (debounce 150 ms).

## 4. (d) The database on the phone

### 4.1 `@capacitor-community/sqlite` 8.1.1

* Licence: MIT (`package.json`; npm `license`). Release 8.1.1 dated 6 August 2026; 8.0.0 (20 January 2026) "now supports Capacitor 8"; peer dependency `@capacitor/core >=8.0.0` (https://github.com/capacitor-community/sqlite/blob/master/CHANGELOG.md, read 8 Dec 2026, and the package's own `package.json`).
* **Android SQLite build:** `net.zetetic:sqlcipher-android:4.17.0` (plugin `android/build.gradle`; changelog 8.1.1 "update sqlcipher-android dependency to version 4.17.0"). Measured from the artifact itself (`https://repo1.maven.org/maven2/net/zetetic/sqlcipher-android/4.17.0/sqlcipher-android-4.17.0.aar`, `jni/arm64-v8a/libsqlcipher.so`, 2.1 MB, build string dated 2026-06-26): SQLite **3.53.3**; compile options include `ENABLE_FTS5`, `ENABLE_FTS3`, `ENABLE_FTS4`, `ENABLE_RTREE`, `ENABLE_STAT4`, `ENABLE_DBSTAT_VTAB`, `ENABLE_LOAD_EXTENSION`, `HAS_CODEC`, `TEMP_STORE=2`, `THREADSAFE=1`, `MAX_VARIABLE_NUMBER=99999`; tokenizers `unicode61`, `porter`, `trigram` present; `geopoly` absent. ABIs shipped: arm64-v8a, armeabi-v7a, x86, x86_64. `minSdkVersion` 23 in the AAR manifest.
* **iOS build:** the pod depends on `SQLCipher` and `ZIPFoundation`; the Swift Package manifest on `SQLCipher.swift` `from: "4.14.0"` (plugin `CapacitorCommunitySqlite.podspec`, `Package.swift`). Latest `SQLCipher.swift` is 4.21.0; I downloaded its `ios-arm64` xcframework and its strings include `ENABLE_FTS5` and `ENABLE_RTREE` (SQLite version string not extracted).
* Cost of the SQLCipher build even without encryption: "This plugin uses the SQLCipher library (even for unencrypted databases), which is subject to the Encryption Export Regulations and may require you to submit a year-end self-classification report" (plugin README line 34). A store-listing / export-compliance question for the owner, not a build problem.
* **Where databases live:** Android: `context.getDatabasePath(name)`, i.e. `/data/data/<package>/databases/`; the plugin appends `SQLite.db`, so connection name `places` is the file `placesSQLite.db` (`UtilsFile.java`, `addSQLiteSuffix`). iOS: `Library/CapacitorDatabase` by default (plugin docs, `iosDatabaseLocation`). The app's databases folder is private and survives app updates; it is removed on uninstall. Android auto-backup would include it unless excluded: add an exclusion for `databases/` in the backup rules (the Capacitor config page does not mention `allowBackup`; this is an Android manifest matter, not checked here).
* **Prebuilt database from app assets:** `copyFromAssets(overwrite)` copies every `*.db` and unzips every `*.zip` found under the Android asset folder `public/assets/databases` (the web build's `assets/databases/`) into the databases folder, adding the `SQLite.db` suffix (`UtilsFile.java` lines 75 to 120). With `overwrite=false` it skips files that already exist. It does not read gzip (`.gz`), only plain `.db` and `.zip`. There is no checksum.
* **Prebuilt database from a downloaded file:** `getFromHTTPRequest({ url, overwrite })` downloads a `.db` or `.zip` with `HttpURLConnection` into the cache folder, unzips, then moves into the databases folder (`UtilsDownloadFromHTTP.java`). No checksum, no resume, no progress, no custom headers; it throws on any other extension. Not enough for a verified, resumable update (section 5).
* **Read-only opening:** `createConnection(db, encrypted, mode, version, readonly=true)`. On Android the open is `SQLiteDatabase.openDatabase(file, "", ..., OPEN_READONLY)`, then it enables foreign keys and returns; it skips the version/upgrade logic (`Database.java` lines 270 to 300). Practical rules: ship the file in `journal_mode=DELETE` (not WAL), set `PRAGMA user_version` for our own schema check, and use separate connection names for the read-only places file and the writable user database. Read-only and read-write connections are tracked separately: they are named `RO_<db>` and writable `RW_<db>` (`src/definitions.ts` around line 1462). Read-only connections are listed as not supported on Electron in the plugin's table.
* **Known problems relevant to us:**
  * Bridge serialisation cost, issue 602 (section 3.1). Query result sets must stay small (hundreds of rows).
  * `execute`/`run` rewrite statements with a hand-written parser; issue 670 shows `ON CONFLICT (...)` and CTEs mangled (https://github.com/capacitor-community/sqlite/issues/670, open). Keep user-data writes to plain `INSERT`/`UPDATE`, avoid `RETURNING` and upserts with parentheses, or test each statement.
  * Issue 721 (opened 2 December 2026): ANR at cold start when `androidIsEncryption: true` (keystore work on the main thread). We do not use encryption; leave that option off.
  * Open request 598: all plugin calls are serialised on one thread, so a long query blocks other plugin calls.
  * After a WebView reload the native side keeps connections: call `checkConnectionsConsistency()` before `createConnection` (a connection can still exist natively that the reloaded page does not know about; `createConnection` then fails with "Connection ... already exists").
  * Open issue 693 (1 August 2026) is about replacing the plugin's own web engine with sqlite-wasm + OPFS; the plugin's web mode is therefore not a stable base, which is why we use sqlite-wasm directly for the browser.
* Not verified: a run on a device or emulator with the real 30 MB file (see section 8).

### 4.2 Browser and tests: `@sqlite.org/sqlite-wasm` 3.54.1-build1

* Licence Apache-2.0 (npm `license`). `dist/sqlite3.wasm` 879 KB raw, 406 KB gzip (measured). Build includes FTS5 and R*Tree (measured: `pragma_compile_options` returned `ENABLE_FTS5, ENABLE_RTREE`).
* Persistence options (https://sqlite.org/wasm/doc/trunk/persistence.md, read 8 Dec 2026): `opfs` and `opfs-wl` need `SharedArrayBuffer`, hence "Cross-Origin-Embedder-Policy: require-corp" and "Cross-Origin-Opener-Policy: same-origin", and run only in a worker; `opfs-sahpool` "Does not require COOP/COEP HTTP headers" but allows only one connection per database and fails to initialise a second time (two tabs); kvvfs stores about 5 MB in localStorage (too small); "Incognito/guest modes: persistence may be ... completely unavailable."
* Official README (https://github.com/sqlite/sqlite-wasm): only worker builds can use OPFS; "Node.js is currently only supported for in-memory databases"; for Vite set the two headers on the dev server and `optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] }`; the Worker1/Promiser1 APIs are deprecated as of 2026-04-15.
* **Measured, no special headers:** in headless Chromium served by a plain static server (no COOP/COEP): `crossOriginIsolated` false, `SharedArrayBuffer` undefined, and the main-thread in-memory route worked: load wasm and initialise 29 ms (121 ms throttled); fetch + gunzip 30.6 MB with `DecompressionStream` 140 ms (544 ms throttled); SHA-256 of 30.6 MB with `crypto.subtle.digest` 21 ms (85 ms); `sqlite3_deserialize` 21 ms (89 ms); the R*Tree London query of 8,638 rows 44 ms (170 ms); FTS5 `stone*` 12 ms (40 ms).
* Recommendation (browser and tests): main thread (or a worker), `new oo1.DB(':memory:')`, then `sqlite3_deserialize` of the gunzipped bytes; keep the downloaded `.gz` in IndexedDB so a return visit works offline. This needs no headers, no OPFS and works in private windows (IndexedDB may still be unavailable; then fetch again). Unit tests under Node use `dist/node.mjs` (in-memory). Fallback if memory is a problem on a small device: none needed at 30 MB, but the transient peak is several copies (compressed bytes, decompressed `Uint8Array`, the copy `allocFromTypedArray` makes, wasm memory), roughly 100 MB. Use a Worker for the web build if it matters.

### 4.3 Size of the database (measured)

Built from the 31 layer files (119,573 places) with Python's `sqlite3` 3.45.1 (same compile options for these features):

| Variant | Raw | gzip -9 | zstd -19 | xz -9e |
|---|---|---|---|---|
| Everything incl. photo metadata JSON in rows, `prefix='2 3'` FTS on name+place+kind+about | 60.6 MB | 20.3 MB | | 13.3 MB |
| Lean: integer id, R*Tree, FTS5 on name+place+kind (no `about`), `about` kept in table, no photos | 30.6 MB | 11.7 MB | 9.0 MB | 7.8 MB |
| Lean + photo metadata table | 40.7 MB | 13.0 MB | 10.0 MB | 8.6 MB |
| Lean, text unique id column (our real ids are text such as `nhle-123`) | 34.6 MB | **13.2 MB** | 10.3 MB | |
| Lean without `about` | 26.2 MB | 10.1 MB | | |

Largest parts of the lean file: table 18.3 MB, R*Tree 6.0 MB, FTS5 index 3.5 MB plus 1.4 MB docsize. The data research note measures 12.3 MB gzip for its own schema (integer grid index instead of R*Tree), which agrees with this. The task's "7 to 8 MB gzipped" is reached only with xz (no decoder on the phone side without a native library), with far fewer columns, or with the highlights-only subset (5.9 MB gzip in that note). Plan for a **12 to 13 MB** download with gzip, which is the only compression the WebView can decode natively.

## 5. (e) Getting the database onto the phone

### 5.1 The options in Capacitor 8 (all read 8 Dec 2026)

| Mechanism | Facts | Verdict |
|---|---|---|
| `Filesystem.downloadFile` | "As of version 7.1.0, the `downloadFile` functionality in the Filesystem plugin has been deprecated"; replaced by `@capacitor/file-transfer` (https://capacitorjs.com/docs/apis/filesystem). | Do not use |
| `@capacitor/file-transfer` | MIT. 2.0.7 is the line for Capacitor 8 (peer `@capacitor/core >=8.0.0`); 3.0.0 needs core 9 (`npm view`). `downloadFile({url, path, progress, headers, readTimeout, connectTimeout})`; rejects on HTTP error with `httpStatus`; "does not mention resumable"; no abort (https://capacitorjs.com/docs/apis/file-transfer). I read its Android source (package tarball 2.0.7): on API below 30 (`Build.VERSION_CODES.R`) it calls `requestAllPermissions` for `READ/WRITE_EXTERNAL_STORAGE` before every download, even into the app's private folder (`FileTransferPlugin.kt` lines 146 to 150, 322). Capacitor 8's minimum is API 24. So on Android 7 to 10 a download can fail on a permission the app should not need. Not run on a device. | Usable on Android 11+; risky below |
| `@capacitor-community/sqlite` `getFromHTTPRequest` | See 4.1: no checksum, no resume, no progress | Not enough |
| `fetch` in the WebView | CORS must allow `https://localhost`; with `CapacitorHttp: { enabled: true }` fetch is routed through the native HTTP stack and large binary bodies cross the bridge ("not recommended" per https://capacitorjs.com/docs/apis/http) | Fine for the browser build; avoid on the phone |
| Our own native step in the planned local plugin | One method `installDatabase({ url, sha256, rawSha256, bytes, name })`: `HttpURLConnection`/OkHttp to `files/dl/<name>.gz.part` with `Range`/`If-Range` resume, SHA-256 while streaming, `GZIPInputStream` to `databases/<name>-<version>SQLite.db.tmp`, check `rawSha256`, `renameTo` the final name, then return | **Recommended** |

### 5.2 Decompression

* `DecompressionStream('gzip')`: Chrome 80+, Chrome Android and WebView Android mirror it, Safari 16.4, Firefox 113 (https://github.com/mdn/browser-compat-data/blob/main/api/DecompressionStream.json, read 8 Dec 2026). MDN: "Baseline: Widely available... since May 2023" (https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream). Capacitor 8 requires "an Android WebView with Chrome version 60 or later" and Android API 24+ (https://capacitorjs.com/docs/v8/android), so WebViews 60 to 79 lack it. They are rare (WebView updates through Play) but exist on old unpatched devices. Fallback: `fflate` 0.8.4 (MIT) `gunzipSync` in a worker: about 30 MB in well under a second on desktop-class CPUs; not measured on a phone.
* Native route (recommended on the phone): `java.util.zip.GZIPInputStream` streaming to disk; no bridge, no 30 MB string or `ArrayBuffer`.
* SHA-256: `crypto.subtle.digest` needs a secure context. Capacitor serves the app from `https://localhost` on Android (`server.androidScheme` default https, `server.hostname` default localhost, https://capacitorjs.com/docs/config), so it is available. Measured 21 ms for 30.6 MB desktop, 85 ms throttled. One-shot (no streaming) is fine for this size. On the native route use `MessageDigest`.
* Verify the compressed file's hash first (cheap, catches truncation), then the decompressed hash (guards the decoder), then open the file read-only and check `PRAGMA user_version` and `SELECT count(*) FROM place` against the manifest.

### 5.3 Swapping atomically

Version the file name (`places-2026-12-08` etc.) rather than overwriting a name the plugin has open:
1. Download and verify into a temporary name inside the databases folder (same filesystem, so rename is atomic).
2. `renameTo(final)`; fsync is not guaranteed by `renameTo`, so write a small `active.json` (`{version, sha256}`) to a temp file and rename it too: the pointer file is the commit.
3. In JS: `closeConnection(old)`, `createConnection(new, readonly)`, update the stored active name, then delete older versions on the next launch. A crash at any step leaves either the old file active or the new file complete.
4. Never touch the writable user database (visits, reports, notes) during a swap. Places are keyed by text id; reconcile user rows by id on the new snapshot (the data note covers id changes).

### 5.4 Snapshot inside the app versus first-run download

Recommendation: **both**. Ship a snapshot as an Android asset and update from the network.
* Pros of shipping: the app works the first time it is opened on a hillside with no signal, which is the stated use; no failed first run; store reviewers get a working app; size cost is 12 to 13 MB zipped (the app bundle compresses it again, so no gain from pre-gzipping in the bundle, but `copyFromAssets` only reads `.db` and `.zip`, so ship a `.zip` or a `.db` and let the AAB compress it; or let our native step gunzip the asset).
* Cons: stale at release time (acceptable, it is a snapshot of slow-changing data); the app grows by up to 35 MB installed (a `.db` asset compressed in the APK, plus its copy in the databases folder: about 2x until the asset copy is skipped; a first-run copy of the 34.6 MB file takes a second or two).
* Updating: on launch and on Wi-Fi, fetch `manifest.json` (a few hundred bytes, ETag/`If-None-Match`); if `dataVersion` is newer, run the native installer in the background and swap at the next cold start or when idle. Failure, no signal and corrupt downloads leave the current file untouched.
* A first-run download alone is the weaker design: it is the one moment the user is least likely to have set up Wi-Fi, and a failed first download leaves an empty app.
* Do not use `copyFromAssets` with `overwrite: true` on every launch: it would silently replace a newer downloaded file. Use it only when no active pointer exists.

### 5.5 Other measured sizes

Binary points file 1.55 MB raw / 0.79 MB gzip (section 3.2). Overview PMTiles 6.0 MB. Database 13.2 MB gzip. Sum for the in-app snapshot: about 21 MB compressed, within store limits. `sqlite-wasm`'s 406 KB gzip wasm file is only needed for the browser build.

## 6. Reproduction

All in `/tmp/claude-1000/s/574912389847/scratchpad` (scratch, may be cleared):
* `spike/bin/go-pmtiles extract https://build.protomaps.com/20261208.pmtiles OUT.pmtiles --region=spike/gbni.geojson --maxzoom=9` (add `--dry-run` to see the size only).
* `spike/bin/slim.py IN OUT landuse,pois` (venv `spike/venv` with `pmtiles` and `mapbox-vector-tile`).
* `dbspike/build2.py` / `build4.py` build the SQLite variants; `bench/b1.mjs` (Node queries and Supercluster), `bench/b2.mjs` (Chromium: markercluster versus Supercluster), `bench/b3.mjs` (protomaps-leaflet screenshots), `bench/b4.mjs` (sqlite-wasm, gunzip, SHA-256 in Chromium), `aar/x/jni/arm64-v8a/libsqlcipher.so` (inspected with `strings`).
* The production versions of these belong in `core/` and `server/` as scripted, pinned, tested build steps.

## 7. Versions seen today (`npm view`, 8 December 2026)

`@capacitor/core` 9.1.1 (latest) with Capacitor 8 line at 8.6.0 in use elsewhere; `@capacitor-community/sqlite` 8.1.1 (MIT); `@sqlite.org/sqlite-wasm` 3.54.1-build1 (Apache-2.0); `@capacitor/filesystem` 8.x and 9.0.0; `@capacitor/file-transfer` 2.0.7 and 3.0.0 (core >=9); `leaflet` 1.9.4; `leaflet.markercluster` 2.0.0 (the web page pins 1.5.3); `supercluster` 9.1.0 (ISC); `protomaps-leaflet` 5.1.0 (BSD-3-Clause); `@protomaps/basemaps` 5.7.2; `pmtiles` 4.5.0; `maplibre-gl` 6.21.0 (BSD-3-Clause); `fflate` 0.8.4 (MIT). Pin Capacitor-8-compatible lines when installing (`@capacitor/file-transfer@2`, `@capacitor/filesystem@8`).

## 8. Not verified (needs a device, an emulator or the owner)

* No run on a phone or emulator: plugin read-only open of the real 34 MB file, the Capacitor local-server Range behaviour, `file-transfer` permission behaviour on API 24 to 29, canvas performance on a real mid-range GPU, WebView 60 to 79 behaviour.
* The Android platform's own SQLite modules (not needed by this design).
* iOS SQLite version, and iOS behaviour of everything here.
* OpenFreeMap and OSM volume thresholds (not published).
* Whether a WebView user agent with an app token satisfies the "never impersonate a browser" clause (policy interpretation).
* The `slim.py` output was validated by `go-pmtiles show` and by drawing it; no other validator was run.
* Source licences of each data layer are the data note's business, not this one's.

## 9. Open questions for the owner (with the default I would take)

1. Is a 12 to 13 MB database download (21 MB with everything) acceptable, or must the headline be 7 to 8 MB? Default: accept 13 MB; ship tier-1 "highlights" first only if the owner wants a smaller first download.
2. Online basemap: keep OSM raster at zoom 10 and up in v1, or pay for hosting a 1.3 GB PMTiles file now? Default: keep OSM raster as an optional layer in v1 and host our own PMTiles in phase 2.
3. Should "download this area" (our own tiles, 6 to 33 MB per box) be in v1? Default: no, phase 2.
4. The plugin ships SQLCipher even for unencrypted databases, which can raise an export-compliance question in the store listing. Default: answer the encryption question as an app that uses only standard, exempt encryption (HTTPS and the plugin's library), and let the owner confirm before the first store submission.
5. Ship the snapshot inside the app? Default: yes (section 5.4).
