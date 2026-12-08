# The data and the offline database

Research note, 8 December 2026. Everything below was measured on the repository as it stands on branch `places-app`
(commit `bccb393`), by scripts that read `data/layers.json` and every file in `data/layers/` and wrote only to a scratch
folder. Numbers are from one desktop machine (warm cache, Node 22.21.1 `node:sqlite`, SQLite 3.50.4). Phone timings were
not measured: the ratios between strategies are the useful part, not the milliseconds.

## 1. Decisions in one page

| Decision | Recommendation |
|---|---|
| What ships | One SQLite file, `places-<dataVersion>.db.gz`, plus `manifest.json`. All 119,573 places, all 18 layers, photo **credits** as text (17,449 photo rows), no image bytes. |
| Size | 38.9 MB on disk after unzipping, **12.3 MB gzip** (9.8 MB zstd -19, 8.3 MB xz -9). A highlights-only variant (tier 1, 42,803 places) is 20.1 MB / **5.9 MB gzip**. For comparison the source JSON is 32.7 MB / 6.9 MB gzip. |
| Spatial index | An **integer grid cell** (a virtual generated column plus one composite index), not R*Tree. On the measured queries the two are within about 2 ms of each other, except that the grid is 10 times faster when a rare layer is filtered in a dense area and R*Tree is 1 to 2 ms faster for an unfiltered nearest-20 in central London. The grid is 4 MB smaller on disk (1.2 MB gzip) and needs no optional SQLite module. See section 8. |
| Name search | A folded-text table `place_search(n, q)` searched with `instr()`: 1 to 15 ms worst case on the desktop for 120k rows, no extension. FTS5 trigram is 100 times faster but adds 17.7 MB (10.4 MB gzip) if shipped, so keep it as an optional on-device accelerator. |
| Coordinates | Stored as integers in units of 1e-5 degree (`lat5`, `lon5`). Every coordinate in the data has at most 5 decimals (verified), so this is exact, 3 bytes per value instead of 8, and compresses far better than doubles. |
| Determinism | Same input and same SQLite version gives a byte-identical file (verified: identical SHA-256 from two builds in different directories under different `TZ` and `LC_ALL`). The manifest also carries a `contentHash` that does not depend on the SQLite version. |
| User data | Never inside this file. A separate database keyed by place `id` (text). An update never writes to it except through the reconciliation in section 14. |
| Before building | Fix or work around the id problems in section 5 (A1, A2). They matter more than any size question, because the id is the only link between a place and a person's visits, wish list and reports. |

## 2. Facts checked against current documentation (8 December 2026)

* R*Tree is an optional module: "it may or may not be enabled by default ... compile with the SQLITE_ENABLE_RTREE C-preprocessor macro". Coordinates are 32-bit floats in `rtree` and 32-bit signed integers in `rtree_i32`; auxiliary columns exist from SQLite 3.24.0. https://www.sqlite.org/rtree.html
* FTS5 trigram tokenizer: substring matching, queries under 3 characters match nothing (LIKE/GLOB fall back to a scan), `LIKE '%x%'` is indexed unless `remove_diacritics` is set; contentless-delete tables exist from 3.43.0. https://www.sqlite.org/fts5.html (the page's version note for the trigram tokenizer itself was not in the part I could read).
* The SQLite plugin the project would use (`@capacitor-community/sqlite` 8.x) bundles **SQLCipher for Android 4.17.0**, not the phone's own SQLite. I opened `libsqlcipher.so` (arm64-v8a) from that artifact in a local Gradle cache and read its compile-option strings: `ENABLE_RTREE`, `ENABLE_FTS5`, `ENABLE_FTS3`, `ENABLE_FTS4`, the `trigram`, `porter` and `unicode61` tokenizers, `rtree_i32`, no `geopoly`; SQLite 3.53.3. So on the plugin's Android build R*Tree and FTS5 are present. I did **not** verify the Android platform's own SQLite (the Android developer page on SQLite says nothing about which modules it has: https://developer.android.com/training/data-storage/sqlite) and the design below does not depend on it. iOS and the web build were not checked.
* Android geofencing allows 100 active geofences per app per device user, and recommends a radius of at least 100 to 150 m. This sets the "nearest N" size the database must answer quickly (N up to 100). https://developer.android.com/training/location/geofencing
* Wikimedia accepts only standard thumbnail widths on hand-built `upload.wikimedia.org/.../thumb/...` URLs (20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840 px); others are refused. https://www.mediawiki.org/wiki/Common_thumbnail_sizes
* Node's built-in `node:sqlite` works here without a flag in Node 22.21.1 but prints an ExperimentalWarning, and the repository has no `package.json` yet. The build script below uses it; see the risks in section 15.

## 3. What is in the repository

* `data/layers.json`: manifest of 18 layers (an array, in display order). Sum of `count` = 119,573; sum of `photos` = 16,257, which equals the number of places that have at least one photo.
* `data/layers/<key>-<tier>.json`: 31 files, 32.7 MB of minified JSON. A layer has a tier-1 file ("highlights") and usually a tier-2 file. Each file is an array of records. The tier of a record is **its file**; non-compact records also repeat it in a `tier` field (all 8,483 agree with their file).
* `data/photos/geograph/*.jpg`: 29 locally hosted Geograph images (2.3 MB). Only 19 are referenced from records.
* `scripts/build-layers.mjs` writes both of the above; `scripts/layers.config.json` is its input (it adds `fetch`, `sources`, `dedupe*`, `claims`, `accessMap` which the app does not need); `scripts/layers/overrides.json` is `{}` today and is where `scripts/layers/apply-corrections.mjs` writes approved reports (moved pin: `ll`, `approx:false`, `from`; gone: `access:'gone'`; `addNote`; `date`) keyed by layer then by record id or `src`. The build then applies them and the next data release carries them.
* Six "compact" layers (`artwork`, `milestones`, `listed`, `plaques`, `warmemorials`, `museums`; 111,090 places) drop fields that can be rebuilt: `cat`, `src`, `fetched`, `region`, `tier`; `url` when it equals the layer's `urls` prefix + the id suffix; `kind` when it equals `kinds[grade]`; `photos` when empty; `access` when equal to the layer default. The other 12 layers (8,483 places) keep every field. The app database must undo all of this (rules A5, A6, A16, A17).

### Layer metadata (`data/layers.json`)

| Key | Present in | Values seen |
|---|---|---|
| `key`, `name`, `icon`, `color`, `ink`, `description`, `source`, `licence`, `attribution`, `defaultOn`, `family`, `files`, `count`, `photos` | 18 of 18 | `family` is one of `art`(4) `old`(5) `people`(4) `nature`(3) `listed`(1) `museums`(1). `color` has 6 values (one per family, `listed` grey `#5b6770`, `museums` blue `#2a6fb0`). `defaultOn` is false only for `milestones` and `warmemorials`. Longest `description` 232 chars, longest `attribution` 351. |
| `fetched` | 17 (not `goldsworthy`) | `2026-11-21` for 16 layers, `2026-11-30` for `ghostsigns`. |
| `fetch` | 17 | build commands, not needed by the app. |
| `compact` | 6 | `true`. |
| `curated` | 4 (`goldsworthy`, `gormley`, `landart`, `writers`) | `true`: all tier 1, readable slug ids, no cross-layer de-duplication. |
| `defaultAccess` | 2 | `listed`: `unknown`; `milestones`: `open`. Every other layer defaults to `open`. |
| `urls` | 4 (`milestones`, `listed`, `plaques`, `warmemorials`) | maps an id prefix to a URL base: `nhle-` Historic England list entry, `hes-lb` Historic Environment Scotland portal, `cadw-` Cadw report, `op-` Open Plaques. |
| `kinds` | 1 (`listed`) | `{I: 'Listed building, Grade I', 'II*': ..., A: 'Listed building, Category A', B: ...}`. |
| `accessMap` | 1 (`writers`) | `{limited: 'unknown'}`; already applied to the records. |
| `dedupe`, `dedupeRadius`, `dedupeAnyName`, `claims`, `sources` | build only | not shipped. |

## 4. Field dictionary

Presence is the percentage of places in the layer that carry the field (`-` = never). Overall presence, type and length are over all 119,573 places (length is characters for strings; med / p95 / max).

| Field | Type | Overall | Length | Meaning and notes |
|---|---|---|---|---|
| `id` | string | 119,572 (1 missing: A1) | 12 / 16 / 80 | `[a-z0-9-]+`, unique, no case collisions. Prefixes: `wd-q<N>` Wikidata, `osm-n/w/r<N>`, `nhle-<N>`, `hes-lb<N>`, `cadw-<N>`, `op-<N>` Open Plaques, `gcr-<N>`, `lpo-<slug>`, `geo-<N>` Geograph, `cm-<hash8>` Commons file, `lgs-<slug>` London ghost signs, or a hand-made slug in the four curated layers. 299 ids start with their own layer key, and 196 of those also end in a collision counter (A2). |
| `name` | string | 100% | 23 / 69 / 358 | Never empty. 201 have trailing spaces (A3); 215 are over 150 chars; 3,245 contain non-ASCII; 2 contain no letter or digit. All NFC, no control characters. Distinct (case-folded) names: 100,274. |
| `ll` | [number, number] | 100% | 20 | `[lat, lon]`, WGS84, at most 5 decimals. Range lat 49.89251 to 60.85529, lon -8.62167 to 1.76272. All finite and inside the build bounds (lat 49.8 to 61, lon -10.7 to 2). 118,957 distinct points; the most crowded point holds 17 places. |
| `access` | string | 9.8% | 4 to 7 | `open`, `limited`, `unknown`, `gone`. Absent means the layer default. After applying defaults: open 53,820; limited 720; **unknown 64,929** (60,511 of them are listed buildings); gone 104. |
| `tier` | int | 7.1% | 1 | 1 or 2; the file is authoritative (A5). After reading: tier 1 = 42,803, tier 2 = 76,770. |
| `kind` | string | 49.4% | 9 / 15 / 52 | Type label, 299 distinct (`Plaque` 10,339, `War memorial` 9,743, `Blue plaque` 9,349, `Sculpture` 4,451 ...). Absent for all 60,511 listed buildings: use `layers.kinds[grade]` (A18). |
| `group` | string | 7.1% | 10 / 17 / 30 | A sub-category in the 12 non-compact layers, 80 distinct (`Ghost sign`, `Geology site`, `Tor`, `Standing stone` ...). The web card also shows it under the layer name. |
| `grade` | string | 54.1% | 1 / 3 / 3 | `II*` 24,135; `B` 23,088; `I` 9,812; `II` 4,193 (milestones only); `A` 3,494. Present on all `listed`, 86% of `milestones`, 12 `warmemorials`. |
| `place` | string | 51.1% | 21 / 46 / 170 | Town or locality. |
| `region` | string | 3.5% | 8 / 10 / 16 | 12 values; only 4,182 places have one (A7). |
| `artist` / `author` | string | 4.0% / 0.2% | 14 / 28 / 120; 13 / 19 / 26 | `author` only in `writers` (237). `artist` in the three art layers, 43% of `artwork`, 11 `warmemorials`. |
| `year` | string | 34.5% | 11 / 11 / 18 | Free text, never a number (A12). `Listed 1951` form for 31,310 records. |
| `approx` | boolean | 3.4% | | `true` 2,190, `false` 1,879, absent 115,504. True means the pin is an estimate; the web card prints "(approx.)". Absent means "not stated" (A13). |
| `count` | int | 0.1% | | 60 records in `goldsworthy`/`gormley`; 9 have a value over 1 (max 100): "number of items at this spot". |
| `about` | string | 38.4% | 64 / 199 / 691 | One-line description. 23 contain a newline (A22). |
| `note` | string | 0.3% | 48 / 132 / 213 | Hand-written caveat; 331 records. Also where an approved report's `addNote` lands. |
| `url` | string | 26.7% | 43 / 60 / 191 | Explicit link. Missing for places whose link is derivable (A17). 5 are not URLs (A4); 231 are `http:`. |
| `grid` | string | 26.2% | 14 / 14 / 238 | OS grid reference (listed 31,305, goldsworthy 31, warmemorials 6). 3,760 are not the `XX 12345 67890` form (A11). |
| `wikidata` | string | 13.0% | 9 / 10 / 10 | `Q<digits>`. Shared by two or more places in 70 cases (A2). |
| `src` | string | 7.1% | 18 / 78 / 1,226 | Provenance, `; `-separated tokens (`wikidata Q1; osm node 5; geograph 123; commons File:x.jpg + ...`). Only the 12 non-compact layers. The place card turns the tokens into links. |
| `seen` | string | 14.1% | 10 | Latest evidence the place exists: `YYYY-MM-DD` (16,523), `YYYY` (299), `YYYY-MM` (9). Never in the future. 30 are before 1900 (A8). |
| `seenBy` | string | 14.1% | 5 / 18 / 21 | Always present together with `seen`. `photo` (15,572, and a photo with that exact date always exists) or `osm node|way|relation <id>` (1,259). |
| `fetched` | string | 7.0% | 10 | Non-compact layers only (`2026-11-21`, `2026-11-30`). The layer-level value is the one to keep. |
| `photos` | array | 18.2% | | 0 to 4 photo objects. 21,798 records carry the key, of which 5,541 are `[]`; 16,257 have at least one. |
| `cat` | string | 7.1% | | The layer key. Redundant: the file says which layer a record is in. |

Presence by layer (percent of the layer's places; `-` never):

```
field        gold gorm land artw preh well gree foll mile list tree cave rock writ plaq warm ghos muse
access        100  100  100    -  100  100  100  100    -    -  100  100  100  100    -    -  100   77
tier          100  100  100    -  100  100  100  100    -    -  100  100  100  100    -    -  100    -
kind          100  100  100  100  100  100  100  100  100    -  100  100  100  100  100  100  100  100
group         100  100  100    -  100  100  100  100    -    -  100  100  100  100    -    -  100    -
grade           -    -    -    -    -    -    -    -   86  100    -    -    -    -    -    0    -    -
place         100  100  100    -   97   97  100  100    0   48  100   93  100  100   89   26  100   52
region        100  100  100    -  100  100   53  100    -    -  100  100    -  100    -    -   43    -
artist        100  100  100   43    -    -    -    -    -    -    -    -    -    -    -    0    -    -
year           95  100   58   25    0    -    -   12    -   52    2    0    -    -   28   12    -    -
approx         43   12   44    -    7    3   53    0    -    -    0    9  100  100    -    -   25    -
about          81  100  100   25  100  100   97  100  100    -  100  100  100  100   97   77   85   53
note           45  100  100    -    -    -    -    -    -    -    -    -    -  100    -    -    -    -
url            29  100  100   27   17    4   47   27    -    0   23   32  100   91   47  100   57  100
grid           53    -    -    -    -    -    -    -    -   52    -    -    -    -    -    0    -    -
wikidata        -   28   37   23   74   38    -  100    -    -    31   93   48   40    -   75    -   51
src            52  100  100    -  100  100  100  100    -    -  100  100  100  100    -    -  100    -
seen           64   76   86   21   33   16  100   51    8    -   25   27   16   72   21   52   52   43
photos>0       64   76   86   19   34   16  100   53    8    0   25   27   16   71   20   53   52   35
```

Counts per layer (places / tier 1 / with a photo): goldsworthy 58/58/37, gormley 25/25/19, landart 43/43/37, artwork 10,652/2,247/2,018, prehistoric 1,270/449/429, wells 316/51/49, greenman 204/204/204, follies 429/242/228, milestones 4,898/4,424/378, listed 60,511/13,304/0, trees 264/76/66, caves 533/204/144, rocks 3,010/508/467, writers 237/237/169, plaques 21,010/12,846/4,245, warmemorials 9,832/5,244/5,192, ghostsigns 2,094/475/1,093, museums 4,187/2,166/1,482.

### Photos

Each photo is `{src, page, license, artist, title, date?}` (key set is exactly that; `date` missing on 215 of 17,449).

* `src` hosts: `thumb.wikimedia.org` 10,629 (1280 px wide for 10,356, 960 for 263, a handful smaller); `upload.wikimedia.org` 6,801 (these are **original files**, often several MB); and 19 relative paths `data/photos/geograph/<id>.jpg` (all in `greenman`), which only work against the published site's address. 13,185 `src` values end in a tracking query `?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail[_unscaled]`.
* `page` is the licence/credit page: `commons.wikimedia.org/wiki/File:...` (17,430) or `www.geograph.org.uk/photo/<id>` (19). Maximum length 340; `src` up to 747.
* `license`: 16 distinct strings, all passing the build's free-licence test: `CC BY-SA 2.0` 8,058; `CC BY-SA 4.0` 5,828; `CC BY-SA 3.0` 1,386; `CC0` 751; `CC BY 2.0` 555; `Public domain` 408; `CC BY 4.0` 260; `CC BY 3.0` 142; `CC BY 2.5` 33; `CC BY-SA 2.5` 22; and six photos with a jurisdiction suffix (`CC BY-SA 3.0 rs|de|nl|at`, `CC BY 2.0 uk`, `CC BY-SA 2.0 uk`).
* `artist`: free text, 3,423 distinct, cut at 80 characters by the build, never empty (`Unknown` when the source had none; CC BY photos with no author are already dropped). Top: Spudgun67 2,333. `title` up to 223 characters. `date`: `YYYY-MM-DD` 16,856, `YYYY` 369, `YYYY-MM` 9; 115 are before 1990.
* 77 `src` values are shared by more than one place.
* Plan: keep every photo field as text. Resolve a relative `src` against `manifest.photoBase` (the published site, `https://edwh.github.io/interesting-rocks/`, which the README already states). The app should not fetch the 1280 px or original files on a phone: build a 500 or 960 px thumbnail URL from the stored one (thumbnails: swap the width segment for a standard step; originals: the `thumb/<h>/<hh>/<file>/<width>px-<file>` form). That rewrite is not verified against the live service and needs a test with a real request.

## 5. Anomalies and the rule for each

| # | Finding | Rule |
|---|---|---|
| A1 | **One record has no id**: `ghostsigns`, name `&`, tier 2, `src: "london-ghostsigns "` (empty slug), 51.52789, -0.0938, Islington ("Possibly London's smallest ghost sign"). Cause: `build-layers.mjs:237` slugifies the name; `&` slugs to an empty string, which is falsy, so no id is written. No other record lacks an id; `&` and a Greek name (`Πάντα ῥεῖ`) are the only names without a letter or digit. | App build: if `id` is missing, set `h-<layer>-<sha1("layer|name|lat,lon")[0:8]>` (prototype gave `h-ghostsigns-343b65a4`) and record it in the build report; fail the build when more than 5 ids are synthesised. Upstream: make `build-layers.mjs` fall back to `hash8` of layer+name+ll when the slug is empty. |
| A2 | **Ids that depend on build order.** 299 ids carry a `<layer>-` prefix because the id was already used earlier in the build (`ghostsigns-lgs-…` 161, `artwork-wd-…` 73, `museums-…` 27, `warmemorials-…` 18, listed 6, rocks 6, plaques 5, three layers 1 each); 196 of those also end in `-2`, `-3` … from the counter at `build-layers.mjs:238-240`, e.g. the 48 stops of one Wikidata trail (`Q6189579`, "Charm Braclet Trail: ...", about 190 m apart) are `artwork-wd-q6189579`, `…-2` to `…-47`. Their numbers follow source order, which changes when a fetch changes. Wikidata ids shared inside one layer: 39 (artwork 15, museums 17, writers 6, warmemorials 1). | Keep ids as the contract (changing them would orphan every existing visit). Validation counts them and fails if the number rises by more than 20 between releases. Reconciliation (section 14) must never trust an id alone: it also checks name and position, because a surviving id can silently start meaning a different place. Upstream fix to propose: suffix with a hash of the rounded position instead of a counter, with an `id-aliases.json` for the old values. |
| A3 | 201 names have trailing spaces (`listed` 199, `milestones` 2). | Trim in the app build. Record the count. |
| A4 | 5 `url` values are not URLs: `website`, `Q113370209` (junk), and `www.frenchaymuseumarchives.co.uk`, `www.dgculture.co.uk/venue/sanquhar-tolbooth-museum/`, `www.soldiersinsilloth.co.uk` (no scheme). 231 are `http:`. | Add `https://` to a bare domain; drop anything else; leave `http:` as is and always open links in the system browser (a WebView would block cleartext). Fail the build if any `url` still does not match `^https?://`. |
| A5 | `tier` is only in non-compact records and in the file name. | `tier` = file tier. Fail if a record's own `tier` disagrees (none do). |
| A6 | `access` is absent for the whole of `artwork`, `milestones`, `listed`, `plaques`, `warmemorials` and 972 `museums`. | Resolve to `layers.default_access` (`listed` is `unknown`, so 60,511 places read as "unknown"; that is a data statement, not a bug). Fail on any value outside the four. |
| A7 | `region` exists for 4,182 places (3.5%): absent for every compact layer, all `rocks`, 95 `greenman`, 1,196 `ghostsigns`. Only 9 records say `Ireland` or `Northern Ireland`, but 635 places lie in the island-of-Ireland box. The web app does not use it for anything. | Keep as text in `place_detail`; build nothing that depends on it. If the app wants a region filter, derive it from coordinates in a separate step. |
| A8 | `seen` has three precisions; 30 values are before 1900 (an old photo uploaded to Commons, date of the photo not of the visit); 115 photo dates before 1990. | Store as text. Compare years with `substr(seen,1,4)`. Warn if `seen` is in the future of the build date; do not drop old ones. |
| A9 | Photo `src`: tracking query strings, original-size files, 1280 px thumbnails, 19 relative paths (see Photos). | Store verbatim; add `photoBase` to the manifest; validation fails if any `src` is neither `https://` nor a path that exists under `data/photos/`. |
| A10 | 3,245 non-ASCII names; 201 untrimmed (A3); 215 over 150 chars; 358 max. | Search text is folded (NFKD, strip marks, lower case, curly apostrophes to `'`, whitespace collapsed). The same `fold()` must be used by the build and by the app (put it in `core/`). |
| A11 | `grid` is not always a reference: 3,760 values are 6-figure (`NY 638 232`) or a range (`Between SD 635 811 & SD 636 785`, up to 238 chars). | Text only. |
| A12 | `year` is free text: `Listed YYYY` 31,310; plain `YYYY` 9,520; ISO dates; `dd/mm/yyyy` 42; ranges (`1996–2003`, `c1990-1995`); words (`under construction`, `2017 onwards`). | Text only; never sort or filter numerically. |
| A13 | `approx` is tri-state. | Nullable integer: 1, 0 or NULL. Treat NULL as "not stated", not "exact". |
| A14 | 118 groups of places in one layer share both name and position (`listed` 70, `plaques` 41, `artwork` 2, `warmemorials` 2, `museums` 2, `writers` 1) and 42 pairs across layers (an artwork that is also a writers' place or a listed building). | Do not merge: ids are the contract and the pairs often have different ids because they come from different registers. Warn with the count; fail if it rises by more than 25 percent. A later query-time merge can use position and name. |
| A15 | `fetched` is per record only for non-compact layers and does not match the layer value for all of `ghostsigns`. | Drop per-record `fetched`; keep `layers.fetched`. |
| A16 | `src` only on non-compact layers (up to 1,226 chars). | Keep it in `place_detail`. For compact layers the id prefix is the provenance; if the place card needs links, derive `src` from the id (`osm-n123` is `osm node 123`, `wd-q9` is `wikidata Q9`, `nhle-1` is `nhle 1`). |
| A17 | `url` is omitted when it equals `urls[prefix] + id.slice(prefix.length)`. | Do not materialise (it would add about 4 MB). Ship `layers.url_prefixes` and a `placeUrl(layer, place)` function in `core/` that mirrors `js/modal.js:55`. |
| A18 | `kind` is omitted for `listed` (and where `kind == kinds[grade]`). | `kindOf(place, layer) = place.kind ?? layer.kinds?.[place.grade]`, same as `js/main.js:316` and `js/modal.js:167`. The search text includes it. |
| A19 | `grade` `II` appears only on milestones (4,193) and is not in `kinds`; their `kind` is explicit. | No rule; the fixture covers it. |
| A20 | The only duplicate-looking ids are the A2 families; there are no exact duplicate ids and no ids differing only by case. | Fail the build on any duplicate id after synthesis. |
| A21 | Two plaques sit at longitude `-5e-05` (the Greenwich meridian); coordinates with 0 to 2 decimals exist (230 records). | None needed with integer storage; keep in the fixture because naive string handling of `-5e-05` breaks. |
| A22 | 23 `about` values contain a newline (poetry panels). | Keep the newline; render with `white-space: pre-line`. |
| A23 | The manifest `count`, `photos` and each file's `count` agree with the files (verified). | The build asserts this so a hand-edited file cannot slip through. |

## 6. Proposed schema

Database file properties: `application_id = 0x49524B53` ("IRKS"), `user_version = 1` (schema version), `page_size = 4096`, `journal_mode` irrelevant (the app opens it read-only). Created by the build in this order; indexes after the rows.

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
-- schema_version, data_version, content_hash, place_count, built_with_sqlite, grid_lat_e5, grid_lon_e5,
-- grid_stride, access_values ('open,limited,unknown,gone'), photo_base, min_app_version

CREATE TABLE layers(
  idx            INTEGER PRIMARY KEY,           -- position in data/layers.json
  key            TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL, icon TEXT NOT NULL, family TEXT NOT NULL,
  color          TEXT NOT NULL, ink TEXT NOT NULL,
  description    TEXT NOT NULL, source TEXT NOT NULL, licence TEXT NOT NULL, attribution TEXT,
  fetched        TEXT,                          -- YYYY-MM-DD
  curated        INTEGER NOT NULL, compact INTEGER NOT NULL, default_on INTEGER NOT NULL,
  default_access INTEGER NOT NULL,              -- index into access_values
  count          INTEGER NOT NULL, count_tier1 INTEGER NOT NULL, photo_count INTEGER NOT NULL,
  url_prefixes   TEXT,                          -- JSON {"nhle-": "https://..."}
  kinds          TEXT                           -- JSON {"I": "Listed building, Grade I", ...}
);

CREATE TABLE places(
  n        INTEGER PRIMARY KEY,                 -- build rank by (layer idx, id, bytewise). Internal: never stored outside this file.
  id       TEXT NOT NULL UNIQUE,                -- the only key user data may use
  layer    INTEGER NOT NULL REFERENCES layers(idx),
  tier     INTEGER NOT NULL CHECK (tier IN (1,2)),
  access   INTEGER NOT NULL CHECK (access BETWEEN 0 AND 3),   -- 0 open 1 limited 2 unknown 3 gone
  approx   INTEGER CHECK (approx IN (0,1)),     -- NULL = not stated
  photos   INTEGER NOT NULL DEFAULT 0,          -- number of photo rows, so lists need no join
  lat5     INTEGER NOT NULL CHECK (lat5 BETWEEN 4980000 AND 6100000),    -- degrees * 1e5
  lon5     INTEGER NOT NULL CHECK (lon5 BETWEEN -1070000 AND 200000),
  cell     INTEGER GENERATED ALWAYS AS
             (((lat5 - 4900000) / 1000) * 2048 + (lon5 + 1100000) / 2000) VIRTUAL,  -- 0.01 deg x 0.02 deg grid
  name     TEXT NOT NULL, kind TEXT, grade TEXT, place TEXT, seen TEXT
);
CREATE INDEX places_cell ON places(cell, layer, tier, access);

CREATE TABLE place_detail(                      -- only for places that have any of these (86,061 of 119,573)
  n INTEGER PRIMARY KEY REFERENCES places(n),
  group_name TEXT, artist TEXT, author TEXT, region TEXT, year TEXT, about TEXT, note TEXT,
  url TEXT, grid TEXT, wikidata TEXT, src TEXT, seen_by TEXT, count INTEGER
);

CREATE TABLE photos(                            -- credits only; the image is fetched from src on demand
  n INTEGER NOT NULL REFERENCES places(n), pos INTEGER NOT NULL,
  src TEXT NOT NULL, page TEXT NOT NULL, licence TEXT NOT NULL, artist TEXT NOT NULL,
  title TEXT, date TEXT,
  PRIMARY KEY(n, pos)
) WITHOUT ROWID;

CREATE TABLE place_search(n INTEGER PRIMARY KEY REFERENCES places(n), q TEXT NOT NULL);
-- q = fold(name, place, artist, author, group, kind-or-kinds[grade]) joined with U+000A; mean 49 chars

CREATE TABLE id_aliases(old_id TEXT PRIMARY KEY, id TEXT NOT NULL) WITHOUT ROWID;
-- from scripts/layers/id-aliases.json, maintained by hand when an id is changed on purpose; empty today
-- ANALYZE is run last, so sqlite_stat1 ships in the file.
```

Notes on the choices:

* The hot table `places` is narrow (about 90 bytes a row) so map and list queries touch little; text that only the place card needs lives in `place_detail`, loaded by `n`.
* `cell` is a **virtual** generated column: it costs nothing in the table and the index holds the values. It needs SQLite 3.31 or later (the plugin bundles 3.53.3). If a target ever lacked that, store the column instead (about 0.5 MB more).
* Cell size is 0.01 degree of latitude (1.11 km) by 0.02 degree of longitude (1.4 km at 51 N, 0.9 km at 60 N). Of 37,018 non-empty cells the fullest holds 723 places (central London); the mean is 3.2.
* `layer, tier, access` are in the same index so that layer, highlights and access filters are answered from the index without reading table rows. This is why the grid wins on selective filters (section 8).
* No `lat`/`lon` double columns: convert with `/1e5` in the app.
* The `title` of photos (0.9 MB raw) is kept for alt text. Dropping it, and storing only the Commons file name instead of `src` + `page`, would save roughly 1.5 MB gzip; left as a later optimisation because the stored URLs are directly usable.

## 7. Size and build time (measured)

Source: `data/layers/*.json` 32.7 MB; `tar | gzip -9` 6.9 MB.

| Variant | On disk | gzip -9 | Notes |
|---|---|---|---|
| tables only (id unique index) | 29.8 MB | 9.07 MB | floor for this schema |
| + grid index | 31.9 MB | 9.84 MB | |
| + lat/lon composite index (plain strategy) | 31.7 MB | 10.23 MB | |
| + R*Tree (`rtree_i32`) | 36.2 MB | 11.05 MB | +6.3 MB raw, +2.0 MB gzip |
| + `place_search` text table | 36.9 MB | 11.56 MB | +7.0 MB raw, +2.5 MB gzip |
| + FTS5 trigram, contentless | 47.5 MB | 19.5 MB | +17.7 MB raw, +10.4 MB gzip |
| + FTS5 trigram with stored text (allows LIKE) | 54.5 MB | 22.0 MB | |
| + FTS5 word tokens with prefix indexes | 38.9 MB | 13.5 MB | |
| + folded name column only | 33.7 MB | 10.2 MB | |
| **Recommended: grid + `place_search` + stats** | **38.9 MB** | **12.33 MB** (zstd -19 9.75, xz -9 8.32) | |
| Recommended, tier 1 only (42,803 places) | 20.1 MB | 5.91 MB | |

Page size 4096, 8192 and 16384 made less than 1.5 percent difference; use 4096. Storing coordinates as 8-byte floats (plus a stored cell column) instead of integers cost about 1.7 MB raw and 1.3 MB gzip in the first prototype (tables only: 31.6 MB / 10.4 MB; with every index including R*Tree and the lat index: 44.4 MB / 15.9 MB).

Breakdown of the recommended file (raw): `places` 10.8 MB, `place_detail` 9.1 MB, `photos` 7.5 MB, `place_search` 7.0 MB, id index 2.4 MB, grid index 2.0 MB. Photo `src` + `page` are 5.2 MB of the raw size.

Build time on this machine: 1.5 s in total (1.0 s reading JSON and inserting, 0.5 s indexes, search table, ANALYZE and VACUUM). Memory is small. The on-device cost of building derived structures was not measured; the desktop figures were 0.3 s (grid index), 0.6 s (R*Tree) and 1.5 s (FTS5 trigram), which is the reason not to ask a phone to build more than the grid index if it ever had to.

## 8. Spatial queries, strategies compared

Setup: the 119,573 places, four layer filters, five views and five points, warm cache, median of 25 runs, rows returned as JS objects (so large results are dominated by object creation, not by the index). Strategies: **scan** (no index), **lat** (`(lat5, lon5)` composite), **cell** (grid, ranges of consecutive cells per grid row, plus the exact `lat5/lon5` test), **rtree** (`rtree_i32` joined to `places`). Strategies returned the same number of rows for every box and the same ordered id list for every nearest query (ties broken by `n`); the sizes below come from the same files. A second full run on a busier machine moved individual figures by up to a factor of two (central London nearest-20 with the grid went from 1.3 to 2.1 ms), so read differences under about 2 ms as noise.

Filters: `none`; `default-on+highlights` (the 16 default-on layers, tier 1, not gone); `listed-only`; `old-family+open` (prehistoric, wells, rocks, caves; not gone).

Bounding box, milliseconds (median), rows in the `none` case:

| View | rows | scan | lat | cell | rtree |
|---|---|---|---|---|---|
| central London, 0.06 x 0.10 deg | 4,169 | 12.2 | 8.2 | 7.4 | 7.1 |
| Kendal, 0.10 x 0.16 | 109 | 6.2 | 0.19 | 0.14 | 0.12 |
| Peak District, 1 x 1.6 | 7,642 | 15.4 | 13.6 | 15.6 | 13.9 |
| Shetland, 0.4 x 0.8 | 210 | 6.1 | 0.19 | 0.21 | 0.21 |
| whole country, LIMIT 5000 | 5,000 | 4.0 | 6.9 | 6.5 | 6.9 |

With a selective layer filter the grid pulls ahead because the layer is in the index: `old-family+open` central London 0.19 ms (cell) against 2.3 (lat) and 2.3 (rtree); Peak District 0.74 against 6.0 and 5.5; `listed-only` London 0.98 against 3.2 and 3.4. A viewport of a few hundred places costs 0.1 to 0.2 ms with any index; a full scan costs 6 ms, so even the "no index at all" fallback is usable on a desktop, but not something to rely on for a phone. R*Tree is not faster than the plain composite index except for the tiny queries, and in the dense case above the plain index is only marginally worse than R*Tree.

Nearest N (expanding box starting at 1 km and doubling until N rows are inside the inscribed circle; the final ordering uses an equirectangular distance in SQL, which a final JS haversine pass can refine):

| N | where | filter | lat | cell | rtree | expansions |
|---|---|---|---|---|---|---|
| 20 | London | none | 0.32 | 1.34 | 0.31 | 1 (1 km) |
| 20 | rural Wales | none | 0.56 | 0.15 | 0.10 | 5 (16 km) |
| 20 | west of Scotland, offshore | none | 0.52 | 0.20 | 0.11 | 7 (64 km) |
| 100 | rural Wales | highlights | 4.00 | 1.27 | 1.98 | 7 (64 km) |
| 100 | offshore | highlights | 8.20 | 7.62 | 5.94 | 9 (256 km) |
| 100 | rural Wales | listed-only | 4.11 | 1.66 | 2.18 | 7 |
| 20 | London | `old-family+open` | **34.2** | **2.9** | **29.1** | 7 (64 km) |

The last row is the weak case for R*Tree and the plain index: a rare layer inside a very dense area makes them read thousands of rows to reject them, where the grid index rejects by layer without touching the table. The worst "nearest 100" measured anywhere was about 8 to 10 ms (an offshore point with 9 expansions, any strategy), which is the number that matters for geofence refresh (Android allows 100).

Conclusion: ship the grid. R*Tree wins only on unfiltered queries in dense areas, by 1 to 2 ms (London nearest-20: 0.3 ms R*Tree, 1.3 ms grid), loses by 10 times on a selective filter in a dense area, and costs 4.3 MB more on disk than the grid (1.2 MB gzip). If the unfiltered dense case ever matters, the cheap fix is to query only the 3 by 3 cells around the point first. If R*Tree is unavailable on a target (iOS and web builds were not checked, Android platform SQLite not verified), nothing changes: the shipped file contains no virtual table, so it opens everywhere. If the generated column were unavailable, store `cell` as a real column.

Query shapes for the app (all parameter markers, never string-built apart from the `IN (...)` list of integer layer indexes):

```sql
-- viewport: one BETWEEN per grid row of the box (rows = (lat1-lat0)/1000, up to 128; above that use a plain scan with LIMIT)
SELECT p.n, p.id, p.layer, p.tier, p.access, p.approx, p.photos, p.lat5, p.lon5, p.name, p.kind, p.grade
FROM places p
WHERE (p.cell BETWEEN :a0 AND :b0 OR p.cell BETWEEN :a1 AND :b1 /* ... */)
  AND p.lat5 BETWEEN :la0 AND :la1 AND p.lon5 BETWEEN :lo0 AND :lo1
  AND p.layer IN (0,1,3) AND p.tier = 1 AND p.access <> 3
LIMIT :cap;
-- nearest N: the same, with  ORDER BY (p.lat5-:la)*(p.lat5-:la) + (p.lon5-:lo)*(p.lon5-:lo)*:cos2, p.n  LIMIT :N
-- by id (user lists): SELECT ... FROM places WHERE id = ?   (index: sqlite_autoindex_places_1)
-- card: SELECT * FROM place_detail WHERE n = ?;  SELECT * FROM photos WHERE n = ? ORDER BY pos;
```

`EXPLAIN QUERY PLAN` on the recommended file chooses `places_cell` ("MULTI-INDEX OR ... SEARCH p USING INDEX places_cell") without a hint after `ANALYZE`. "Hide visited" cannot be pushed into SQL (the user's database is separate): fetch `N + visitedInView` and drop in JS, or pass the visited ids in a temporary table if the plugin allows attaching.

The rows cross the Capacitor bridge as JSON; the desktop figures leave that out. Cap viewport results (a few thousand rows) and select only the columns a pin needs.

## 9. Name search

Measured on the full set, warm, `LIMIT 50` (time to the first 50) and the full `COUNT(*)`:

| Query | `instr(place_search.q)` top 50 / count | `LIKE` on name only, top 50 / count | FTS5 trigram, top 50 / count |
|---|---|---|---|
| `abbey` (819 hits) | 1.1 / 13.2 ms | 1.1 / 14.4 | 0.02 / 0.06 |
| `st mary` (2,689) | 1.1 / 12.0 | 1.0 / 12.5 | 0.05 / 0.70 |
| `obelisk` (110) | 6.3 / 13.2 | 6.3 / 12.4 | 0.06 / 0.08 |
| `goldsworthy` (94 by artist/group; 2 by name) | **0.02** / 10.7 | 10.6 / 9.9, only 2 hits | 0.04 / 0.18 |
| `cafe` (57; 30 by name) | 11.4 / 11.4 | 10.6 / 10.8 | 0.03 / 0.01 |
| `zzzq` (none) | 10.3 / 10.7 | 8.1 / 8.4 | 0.01 / 0.01 |
| `ba` (2 chars) | 0.08 / 11.0 | 0.12 / 15.1 | not allowed (under 3 chars) |
| `war memorial` (9,788) | 8.9 / 9.5 | 8.4 / 10.4 | 0.23 / 2.9 |

* The worst case is a full pass over 119,573 short strings, about 10 to 15 ms here. Even at ten times slower on a phone that is acceptable behind a 200 ms debounce.
* `place_search` is worth its 2.5 MB gzip: the web app matches name, place, artist, author, group and kind (`js/main.js` `matches`), and searching the name alone finds 2 of the 94 Goldsworthy hits and misses accented names (`cafe` finds 30 of 57).
* Query handling: `fold()` the input exactly like the build; reject or special-case input under 2 characters; escape nothing, because `instr()` is a literal match (use `instr`, not `LIKE`, so `%` and `_` in input are harmless).
* If a phone proves too slow, build the FTS5 trigram table on the device after install from `place_search` (1.5 s on this machine, 17.7 MB on disk) behind the same `searchPlaces()` function, and use `MATCH '"<folded>"'` for 3 or more characters. FTS5 is present in the plugin's SQLCipher build (section 2), absent from the shipped file by design.

## 10. Manifest format

`manifest.json`, served next to the database (one small file the app polls). Everything needed to decide, download and verify:

```json
{
  "format": 1,
  "schemaVersion": 1,
  "dataVersion": "2026-11-30.286e0343",
  "minAppVersion": "1.0.0",
  "builtWith": { "sqlite": "3.50.4", "node": "22.21.1" },
  "contentHash": "286e0343b3bcd89d42bebc82a4f8af481ceae8410835975496c0efabe07b1ac7",
  "photoBase": "https://edwh.github.io/interesting-rocks/",
  "db": {
    "file": "places-2026-11-30.286e0343.db.gz",
    "bytes": 38903808, "sha256": "17787efe...",
    "gzipBytes": 12329515, "gzipSha256": "...",
    "pageSize": 4096
  },
  "highlights": { "file": "places-2026-11-30.286e0343.t1.db.gz", "bytes": 20070400, "sha256": "...", "gzipBytes": 5909278, "gzipSha256": "...", "places": 42803 },
  "counts": { "places": 119573, "tier1": 42803, "photos": 17449, "placesWithPhotos": 16257, "layers": 18 },
  "layers": [
    { "key": "goldsworthy", "idx": 0, "name": "Andy Goldsworthy", "count": 58, "tier1": 58, "fetched": null,
      "licence": "MIT (this project)", "attribution": "Photos credited individually (Wikimedia Commons, Geograph).", "defaultOn": true }
  ],
  "dataLicences": ["ODbL 1.0", "CC0", "OGL v3.0", "PDDL 1.0", "per-photo Creative Commons"],
  "repairs": { "idSynthesised": 1, "namesTrimmed": 201, "urlsFixed": 3, "urlsDropped": 2 },
  "unstableIds": 299
}
```

Rules: `dataVersion` = newest layer `fetched` date + first 8 hex of `contentHash` (no wall clock, so rebuilding the same input gives the same name). `sha256` is of the unzipped file, `gzipSha256` of the download; the gzip stream is produced with a fixed level and no name or time in the header (`gzip -n -9` or Node `zlib` with default header), so it is reproducible too. `minAppVersion` is bumped when the schema changes in a way the old app cannot read; `schemaVersion` must equal `PRAGMA user_version`. The per-layer block is duplicated from the `layers` table so the app can draw its layer list and attributions before it has downloaded anything. `highlights` is optional (an install-time choice: 5.9 MB first, the rest later).

## 11. Outline of `scripts/build-app-db.mjs`

Prototype (about 200 lines, Node `node:sqlite`, no dependencies) ran in 1.5 s and produced the figures above. Steps:

1. Read `data/layers.json`; for each layer and file read the JSON, assert `records.length === file.count` and the layer totals (A23).
2. Normalise each record into a flat row (all rules in section 5): `tier` from the file; `access` from the record or the layer default, mapped to 0 to 3; `approx` to 0, 1 or NULL; `name` trimmed; `url` repaired or dropped; `id` synthesised if missing; coordinates `Math.round(x * 1e5)` (assert `Math.abs(x*1e5 - round) < 1e-6`); `seen_by`, `year`, `grid` as given; no `cat` and no per-record `fetched`.
3. Sort rows by `(layer idx, id)` with a byte comparison (never `localeCompare`; the existing build sorts by locale, which is not used here). Assign `n` = rank starting at 1. Fail on a duplicate id.
4. Open an empty file with `PRAGMA page_size=4096; journal_mode=OFF; synchronous=OFF; application_id; user_version`. Create tables, then one transaction of inserts in `n` order (layers, places, place_detail, photos, place_search, id_aliases), then `CREATE INDEX places_cell`, `ANALYZE`, `INSERT INTO meta ...`, `VACUUM`, close.
5. Compute `contentHash` = SHA-256 over one canonical line per row, in `n` order: `JSON.stringify([id, layer, tier, access, approx, lat5, lon5, name, kind, grade, place, seen, detail, photos])`. It is stored in `meta` and the manifest and does not change with the SQLite version.
6. Gzip with fixed settings; write the file, the `.gz`, the highlights variant (re-run with tier 1 only; `n` is then ranked within that set) and `manifest.json` with sorted keys.
7. Print a build report (the repair counts, the A14 and A2 counts) and exit non-zero on any validation failure.

Determinism checklist: no clock, no random, no locale-dependent sort or case mapping (`toLowerCase` in `fold()` is locale-independent, but add a test with `LC_ALL=tr_TR` because Turkish dotless i is the classic trap; the prototype was built under `tr_TR.UTF-8` and `TZ=Pacific/Auckland` and produced the same SHA-256), fixed insertion order, fixed pragmas, `VACUUM` last, one writer. The SQLite file header records the SQLite version number, and in principle a different SQLite can lay pages out differently, so CI pins Node (whose `node:sqlite` embeds a fixed SQLite) and writes it into `builtWith`; a test compares `contentHash` (version-independent) across machines and the file hash (version-dependent) only on the pinned image.

## 12. Validation rules

Fatal (the build stops):

1. Every file in `data/layers/` is listed in `layers.json` and vice versa; counts agree (A23).
2. Every record has a non-empty `name` and finite `ll` inside lat 49.8 to 61, lon -10.7 to 2 (the same box as `build-layers.mjs:208`).
3. No duplicate id after synthesis; ids match `^[a-z0-9][a-z0-9-]{0,99}$`.
4. `access` in the four values; `tier` in {1, 2}; record `tier` equals file tier.
5. Every `url` matches `^https?://\S+$` after repair.
6. Every photo has `src`, `page`, `license` and `artist`; `license` passes the same regex as `build-layers.mjs:17`; `CC BY*` photos have an artist other than `Unknown`; a relative `src` exists under `data/photos/`.
7. A record whose `seenBy` is `photo` has a photo with that date; `seen` and `seenBy` appear together.
8. `PRAGMA integrity_check` is `ok`, `foreign_key_check` is empty, `layers.count` equals the real row count, every place has a layer.
9. `contentHash` in `meta` equals a recomputation from the rows; the second build in CI produces an identical file.
10. Gzip decompresses to the recorded `sha256`.

Warnings that become fatal on a threshold: ids synthesised over 5; unstable ids (A2) up over 20 on the previous release; exact duplicates (A14) up over 25 percent; names over 400 characters; `about` over 1,000; a layer losing more than 20 percent of its places against the previous manifest (a fetch that half-failed); a layer with no tier-1 place; `seen` in the future; photo `src` count by host changing sharply.

## 13. Test fixture

`app/fixtures/places-fixture.json` (committed, about 190 KB, around 260 places) in the same shape as `data/layers/*.json` plus its own small `layers.json`; the build must accept it unchanged (`--repo fixtures/`), so the same code is tested. I selected one with a script that is deterministic (sort by SHA-1 of id) and checked that every rule below finds at least one record in the real data (all but one did; the one that did not is dropped from the list). Contents:

* **Every layer**: 4 tier-1 and 4 tier-2 places per layer (fewer where a layer has one tier), covering all 18 layers and all six compact ones.
* **Ids**: the record without an id (`&`); four with a `<layer>-` prefix; five Charm Bracelet Trail stops (shared Wikidata id, numeric suffixes, about 190 m apart); `artwork-wd-q2297133` with its `wd-q2297133` twin; `ghostsigns-lgs-sons` and `-2`; an id of 75 or more characters.
* **Names**: untrimmed (3), the 358-character name, `Πάντα ῥεῖ`, Scottish Gaelic and Welsh diacritics, a curly apostrophe, a symbol-only name (`&`).
* **URLs**: bare domain (3), junk (`website`, `Q113370209`), `http:`, the longest.
* **Dates**: `seen` as year only, year-month, before 1900; `seenBy` as osm node, way and relation; photo date missing (2), year only (2).
* **Photos**: four photos on one place; a relative Geograph `src` (3); each licence form including a jurisdiction suffix, `CC0`, `Public domain` and `CC BY 2.5`; an 80-character artist; the 747-character `src`; a photo shared by three places.
* **Access and quality**: `gone` (3, including curated), `limited`, `unknown`; `approx` true and false; `count` over 1.
* **Compact-layer behaviour**: a `listed` place with no kind and no access; a `milestones` grade `II`; a `museums` place with explicit access; a `plaques` place with no `photos` key; a `warmemorials` place with `grade`; a `grid` range and a 6-figure grid; the `Listed 1951` year; odd years (`under construction`, `2017 onwards`, `c1990-1995`, `99/99/9999`).
* **Geography**: northernmost, southernmost, westernmost and easternmost places; a longitude of `-5e-05`; coordinates with 0 to 2 decimals; Irish places; 12 places within one grid cell of central London and 6 on one identical point.
* **Duplicates**: two exact same-name-same-position pairs in `listed` and `artwork`; an artwork that is also a writers' place and one that is also a listed building.
* A second small data set `fixtures/places-fixture-v2.json` for the update tests: three ids removed, one pin moved 20 m and another 200 m, one renamed in place, one id reused for a different place 190 m away, one place moved to another layer under a new id (listed in `id-aliases`), five places added.
* Tests: schema and constraints; `contentHash` golden value; two builds are byte-identical; every bounding-box and nearest-N query agrees with a brute-force JS filter on random boxes and filters (this is the property test that guards the grid arithmetic, especially at the edges of the box and for negative longitudes); `placeUrl`, `kindOf` and `fold` against the web app's behaviour; reconciliation scenarios from section 14.

## 14. Applying an update without touching the person's data

**Two databases.** `places-<dataVersion>.db` is read-only reference data and is replaced wholesale. `me.db` holds everything the person made: `visits(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5)`, `wishlist(...same snapshot)`, `reports(uuid, place_id, kind, payload, created_at, synced_at, snapshot...)`, `edits(place_id, to_lat5, to_lon5, gone, notes, snapshot...)` (the web app's "moved pin / gone / note" edits), `orphans(place_id, since_data_version, reason, candidate_id, resolved)` and `app_state`. Each row keeps the **snapshot** of the place at the time (name, layer key, position), exactly like the web wish list already does (`js/store.js`). Place rows are never copied into `me.db`, and `places.n` is never stored anywhere.

**Steps** (all before the new file becomes the active one):

1. Poll `manifest.json` at start-up and at most daily afterwards, Wi-Fi only unless the person agrees; compare `dataVersion`; refuse if `minAppVersion` is higher than the installed app (show "update the app").
2. Download the `.gz` to a temporary name with range requests so it can resume; check `gzipSha256`; stream-decompress; check `sha256`; open read-only; check `application_id`, `user_version == schemaVersion`, `meta.content_hash`, and `PRAGMA quick_check`. Any failure deletes the temporary file and keeps the old data.
3. **Reconcile** against the new file (JS, in chunks of at most 500 ids; the plugin's variable limit is not guaranteed). For every distinct `place_id` in `visits`, `wishlist`, open `reports` and `edits`:
   * Apply `id_aliases` first (`old_id -> id`), rewriting the id in `me.db` and keeping the old one in an alias column.
   * **Found, same place** (same folded name, or position within 30 m): nothing to do.
   * **Found, different place** (name differs and more than 30 m away): the id has been reused, as happens with the numbered ids in A2. Treat it as missing; do not attach the person's data to the new place. The 30 m threshold is deliberate: in the prototype test a Charm Bracelet Trail stop whose id now meant a stop 186 m away was accepted by a 300 m rule and correctly rejected by 30 m.
   * **Missing**: look for a candidate in the new file: same folded name within 150 m (grid query, any layer, because layers can move places between them). One candidate: relink automatically and record it. Several: take the nearest and mark "please confirm". None: write an `orphans` row.
   * **Position**: a stored moved-pin edit within 30 m of the new official position is marked adopted (the maintainers applied the report) and dropped; a `gone` edit for a place whose new `access` is `gone` is likewise adopted.
4. Swap atomically: write the new active file name to preferences, close the old connection, open the new one, tell the geofence plugin to re-register (ids and positions may have changed), delete the old file on the next clean start. The old file is the rollback until then.

**When a place id disappears.** Nothing the person made is deleted. The place keeps its row (visit date, wish-list entry, edit, pending report) and its snapshot, and appears in a "No longer on the map" group in their lists with the name, layer and position they saw and these choices: *Keep* (dismiss the notice, keep the record), *Find it* (open the map at the snapshot position), *Relink* (pick a nearby place; rewrites the id and keeps the alias). Reports already written are still sent: the server must accept a report for an id it does not currently know and store the snapshot with it. Hide orphans from map pins and geofences, never from the person's own lists and exports (the web app's visited/wish-list export must still include them). Nothing is auto-deleted after any number of updates.

**Round trip.** Reports sent to the server are reviewed by a maintainer with `scripts/layers/apply-corrections.mjs` into `overrides.json`, the next `build-layers.mjs` run applies them, and the next data release carries them: the person's moved pin and the new official position then agree and the edit is retired in step 3.

## 15. Risks

* **The ids (A1, A2).** The single biggest threat to the "keep my data" promise. Mitigated by snapshots, the 30 m rule and aliases, not removed. Fixing the generator in `build-layers.mjs` would change existing ids and break the web app's stored visits unless aliases cover them.
* **`node:sqlite` is experimental in Node 22** (it printed an ExperimentalWarning). If CI runs an older Node it is missing; alternatives are a pinned `better-sqlite3` (native build) or building the file in the Go server tooling. The schema and SQL are the same in all of them.
* **Phone speed and the bridge**: all timings are desktop, in-process. Expect a slower phone and extra cost per row crossing the Capacitor bridge. The design keeps results capped and narrow; revisit if a real device measures over about 150 ms for a viewport or search.
* **Photo weight**: 6,801 photos point at original files and 10,356 at 1280 px images; showing them raw would use mobile data quickly and many originals are large. A thumbnail rewrite is proposed but not tested against the live service.
* **Licences travel with the data**: the file contains OpenStreetMap-derived records (ODbL 1.0, share-alike for a derived database, attribution required), Open Government Licence data, CC0 and public-domain data. The manifest lists the licences and each layer's attribution; the app must show them (the web page already does) and the published database should be offered under the licences of its sources. This repository's MIT licence covers the code only.
* **Android platform SQLite not verified**: if some component (for example a native geofence service) opens the file with the platform SQLite rather than the plugin's SQLCipher build, check generated-column support (SQLite 3.31 or later) and use the stored-column fallback if it is missing.

## 16. Questions only the owner can settle

1. **Highlights first?** Offer the 5.9 MB highlights-only file on first run and the full 12.3 MB afterwards. Default: download the full file on Wi-Fi at first launch, with a "highlights only" choice in settings.
2. **Where is the file hosted?** The repository would grow by about 12 MB per data release if it lived in git. Default: the Go server serves `manifest.json` and the file with an ETag and `Content-Length`, built by CI and kept out of git; the GitHub Pages site stays as it is.
3. **Fix ids upstream?** Default: leave every existing id, repair only the empty one at build time, and add `scripts/layers/id-aliases.json` for any deliberate change.
4. **Ireland?** 635 places are in the island of Ireland and the build bounds allow them. Default: keep them in the data; no special UI.
5. **Listed buildings on by default?** 60,511 places (51 percent), all "unknown access", tier 1 only 13,304. Default: ship them, switched off at first launch on the phone (the web app has them on).
6. **Search by artist, place and kind or name only?** Default: all six fields, as the web app does.
