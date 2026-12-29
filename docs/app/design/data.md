# Data on the phone

Design section `data.md`, 8 December 2026. Branch `places-app`. It owns: the places database schema, the
points file layout, `manifest.json`, the user database schema, the storage adapter interfaces, the data
install and update flow, the overview basemap file, and text search. Requirement ids are in
`../requirements.md`; decisions already taken are in `brief.md`; evidence is in `../research/data.md`,
`../research/offline-map-and-db.md`, `../research/web-parity.md` and `../research/toolchain.md`.

Reading guide: a decision is `D-DATA-nn`. Every decision names the requirement it serves. Every behaviour
has a named test in section 15 (levels: core unit, app unit, component, server, JVM, Robolectric, data
build, browser end to end, emulator).

## 0. Summary

Three files make a data release, built by one script and published as static files:

| File | Content | Size (measured on the prototype) |
|---|---|---|
| `places-<v>.db.gz` | the places database, gzip of one SQLite file | about 39 MB raw, 12.5 MB gzip |
| `places-<v>.pts.gz` | the points file, gzip | 2.2 MB raw, 1.3 MB gzip (measured on the real data) |
| `manifest.json` | versions, hashes, sizes, counts, per-layer credits | about 8 KB |

`<v>` is the data version, for example `2026-11-30.0.286e0343`. The app ships one release inside the
APK, installs it on first start, and later replaces it atomically from the network. The person's own data
lives in a second, writable database that no update ever replaces.

### Departures from the research notes (each with its reason)

| Research said | This design | Reason |
|---|---|---|
| `cell` as a `GENERATED ... VIRTUAL` column | `cell` is an ordinary stored column | The brief forbids generated columns; SQLite before 3.31 cannot read them. Cost about 0.5 MB raw. |
| Highlights-only variant (`t1`) | none | The snapshot is bundled, so nobody needs a small first download. Saves a second build and a second install path. |
| Search text includes the kind taken from `layers.kinds[grade]` | search text uses the record's own `kind` only | Web parity (`js/main.js` `matches`), and "building" would otherwise match all 60,511 listed buildings. |
| Manifest polled with ETag | plain GET, `no-cache` | The manifest is 8 KB. An ETag kept in a backed-up store would suppress updates on a new phone. |
| `dataVersion` = date + hash | date + revision + hash | The same fetch date can be rebuilt with corrections; the revision orders those. |
| Orphan rows in a table called `orphans`, plus `edits` | `orphans` and `place_links`; no `edits` | Moved pins, gone and notes are now reports (REQ-08), not local edits. |

## 1. The places database

### 1.1 Engine floor and file properties

**D-DATA-01 (REQ-05, REQ-12).** The places file must open and answer every query in this document in
four engines: Android's own SQLite (read by the native alert code), the SQLCipher build inside
`@capacitor-community/sqlite` 8.1.1 (SQLite 3.53.3, no key), `@sqlite.org/sqlite-wasm` 3.54.1 and
`node:sqlite` in Node 22.21.1 (SQLite 3.50.4). The lowest is Android API 24, which ships SQLite 3.9.2
(Android reference page, https://developer.android.com/reference/android/database/sqlite/package-summary,
lists "3.9" for API 24; the patch level 3.9.2 is from a long-standing community table, Stack Overflow
question 2421189, both read 8 December 2026). The schema needs **SQLite 3.8.2** (for `WITHOUT ROWID`),
so 3.9.2 is enough.

Allowed in the shipped file: plain tables, `WITHOUT ROWID`, `CHECK`, `REFERENCES` (not enforced for
reads), ordinary indexes, `sqlite_stat1`. Forbidden: generated columns, `STRICT`, virtual tables (FTS,
R*Tree), partial or expression indexes, views, triggers, `RETURNING`, window functions, row values.
Queries may use `instr()`, `length()`, `CASE`, `BETWEEN`, `IN`, `ORDER BY` an expression, `LIMIT`.
Nothing in section 8 uses a function newer than SQLite 3.8.

| Property | Value | Checked by |
|---|---|---|
| `PRAGMA application_id` | `0x49524B53` (1230130003, "IRKS") | build, native stage check |
| `PRAGMA user_version` | `1` (the schema version) | build, native stage check, app self-check |
| `page_size` | 4096 | build |
| Text encoding | UTF-8 (header byte 56 is 1) | build |
| Journal mode in the header | rollback: header bytes 18 and 19 are both `1` (not WAL) | build |
| Opened by the app | read-only, never written | adapter |

### 1.2 CREATE statements

The build runs these in this order, inserts rows in one transaction in table order, then creates the
index, runs `ANALYZE`, inserts `meta`, runs `VACUUM`.

```sql
CREATE TABLE meta(
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE layers(
  idx            INTEGER PRIMARY KEY,
  key            TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  icon           TEXT NOT NULL,
  family         TEXT NOT NULL,
  color          TEXT NOT NULL,
  ink            TEXT NOT NULL,
  description    TEXT NOT NULL,
  source         TEXT NOT NULL,
  licence        TEXT NOT NULL,
  attribution    TEXT NOT NULL,
  fetched        TEXT,
  curated        INTEGER NOT NULL,
  compact        INTEGER NOT NULL,
  default_on     INTEGER NOT NULL,
  default_access INTEGER NOT NULL,
  place_count    INTEGER NOT NULL,
  tier1_count    INTEGER NOT NULL,
  photo_count    INTEGER NOT NULL,
  url_prefixes   TEXT,
  kinds          TEXT
);

CREATE TABLE places(
  n      INTEGER PRIMARY KEY,
  id     TEXT NOT NULL UNIQUE,
  layer  INTEGER NOT NULL REFERENCES layers(idx),
  tier   INTEGER NOT NULL CHECK (tier IN (1,2)),
  access INTEGER NOT NULL CHECK (access BETWEEN 0 AND 3),
  approx INTEGER CHECK (approx IN (0,1)),
  photos INTEGER NOT NULL CHECK (photos >= 0),
  lat5   INTEGER NOT NULL CHECK (lat5 BETWEEN 4980000 AND 6100000),
  lon5   INTEGER NOT NULL CHECK (lon5 BETWEEN -1070000 AND 200000),
  cell   INTEGER NOT NULL,
  name   TEXT NOT NULL,
  kind   TEXT,
  grade  TEXT,
  place  TEXT,
  seen   TEXT
);

CREATE TABLE place_detail(
  n          INTEGER PRIMARY KEY REFERENCES places(n),
  group_name TEXT,
  artist     TEXT,
  author     TEXT,
  region     TEXT,
  year       TEXT,
  about      TEXT,
  note       TEXT,
  url        TEXT,
  grid       TEXT,
  wikidata   TEXT,
  src        TEXT,
  seen_by    TEXT,
  item_count INTEGER
);

CREATE TABLE photos(
  n       INTEGER NOT NULL REFERENCES places(n),
  pos     INTEGER NOT NULL,
  src     TEXT NOT NULL,
  page    TEXT NOT NULL,
  licence TEXT NOT NULL,
  artist  TEXT NOT NULL,
  title   TEXT,
  date    TEXT,
  PRIMARY KEY (n, pos)
) WITHOUT ROWID;

CREATE TABLE place_search(
  n INTEGER PRIMARY KEY REFERENCES places(n),
  q TEXT NOT NULL
);

CREATE TABLE id_aliases(
  old_id TEXT PRIMARY KEY NOT NULL,
  id     TEXT NOT NULL
) WITHOUT ROWID;

CREATE INDEX places_cell ON places(cell, layer, tier, access);
```

`places.id` and `layers.key` get their automatic unique indexes. No other index exists. `ANALYZE` runs
after the index is built, so `sqlite_stat1` ships in the file and the planner chooses `places_cell`
without a hint (checked by the plan tests in section 15).

### 1.3 Column dictionary

`places` is the narrow, hot table (about 90 bytes a row). Everything the place card alone needs is in
`place_detail`, loaded by `n`.

| Column | Meaning | Source and rule |
|---|---|---|
| `places.n` | Row number, 1 to place count. The only link between the points file and this database. | Rank by (layer idx, id) with a bytewise compare. **Valid only inside one data version.** Never stored in the user database, never cached across a version change. |
| `id` | The place's identity. The only key user data may use. | Section 1.5. |
| `layer` | `layers.idx`. | Position of the layer in `data/layers.json`. |
| `tier` | 1 highlights, 2 the rest. | The tier of the file the record came from (A5 in the research). |
| `access` | 0 open, 1 limited, 2 unknown, 3 gone. | Record `access`, else the layer's default (section 1.4). "Unknown" is a real value (64,929 places). |
| `approx` | 1 the pin is an estimate, 0 stated exact, NULL not stated. | Tri-state; NULL is never read as exact. |
| `photos` | Number of rows in `photos` for this place. | Lists need no join. |
| `lat5`, `lon5` | Position as integers of 1e-5 degree: `round(degrees * 100000)`. | Exact: every source coordinate has at most 5 decimals (checked). Longitude `-5e-05` is `-5`. |
| `cell` | Grid cell number. | Section 1.6; computed by the build with the shared function. |
| `name` | Display name, trimmed. | 201 names lose trailing spaces (repair). Never empty. Up to 358 characters today. |
| `kind` | Type label as the record has it. | NULL for listed buildings and where the record omitted it; resolved at read time (section 1.4). |
| `grade` | Listing grade or milestone class. | `I`, `II*`, `II`, `A`, `B`, as text. |
| `place` | Town or locality. | Text. |
| `seen` | Latest evidence the place exists. | `YYYY-MM-DD`, `YYYY-MM` or `YYYY`; text; compare years with `substr(seen,1,4)`. |
| `place_detail.group_name` | Sub-category (the record's `group`; `group` is reserved in SQL). | Shown under the layer name on the card. |
| `artist`, `author`, `region`, `year`, `about`, `note`, `grid`, `wikidata` | As the record. | Free text. `year` and `grid` are never parsed. `about` may contain `\n` (23 do). `region` is stored and used for nothing. |
| `url` | The record's own link after repair. | NULL when the record had none; derived at read time when the layer has `url_prefixes`. |
| `src` | Provenance tokens, `; `-separated. | Only the 12 non-compact layers carry it. |
| `seen_by` | `photo` or `osm node|way|relation <id>`. | Present exactly when `seen` is. |
| `item_count` | Items at this spot (the record's `count`, an integer of 1 or more). | 60 records. |
| `photos.*` | One row per credited photo, `pos` from 0 in source order. | Section 1.8. |
| `place_search.q` | Folded text for substring search. | Section 13. |
| `id_aliases` | Old id to current id. | Section 1.5. |

`layers` columns: `idx` position in `layers.json`; `key`; `name`; `icon` (key of the icon path set in
`core/`); `family` (`art`, `old`, `people`, `nature`, `listed`, `museums`); `color`, `ink` as in the
file; `description`, `source`; `licence` and `attribution` (credit text, required); `fetched`
(`YYYY-MM-DD`, NULL for `goldsworthy`); `curated`, `compact`, `default_on` 0 or 1; `default_access` the
0 to 3 code; `place_count`, `tier1_count`; `photo_count` is the number of places in the layer with at
least one photo; `url_prefixes` and `kinds` are JSON text (objects, key order preserved) or NULL.

### 1.4 Expanding compact records

**D-DATA-02 (REQ-03, REQ-04).** The six compact layers (`artwork`, `milestones`, `listed`, `plaques`,
`warmemorials`, `museums`) drop fields the build can rebuild. The build and the readers undo it as
follows. Nothing is stored that the reader can derive from one other column.

| Field | Rule | Stored or derived |
|---|---|---|
| layer | index of the layer whose `files` list the record's file | stored (`places.layer`) |
| tier | `tier` of that file entry; a record's own `tier`, if present, must equal it or the build fails | stored |
| access | record `access`, else `layer.defaultAccess`, else `open`; mapped `open 0, limited 1, unknown 2, gone 3`; any other string fails the build | stored. `listed` defaults to `unknown`, `milestones` to `open`. |
| `cat`, per-record `fetched`, `region` of compact layers | dropped | the layer's `fetched` is the only fetch date kept |
| url | record `url` after repair, else NULL | `place_detail.url` stays NULL for a compact record whose link follows from its id; `core` `placeUrl(layer, place, detail)` = `detail.url ?? first matching prefix in layer.url_prefixes (insertion order) + id.slice(prefix.length) ?? null` (mirrors `js/modal.js` `urlFor`). Not materialised: it would add about 4 MB. |
| kind | record `kind`, else NULL | `core` `kindOf(place, layer)` = `place.kind ?? layer.kinds?.[place.grade] ?? null` (mirrors `js/main.js:316`, `js/modal.js:167`) |
| src | record `src` | NULL on compact layers; `core` `sourceRefs(place, detail)` derives tokens from the id with the rules of `js/modal.js` `sourceRefs` (`nhle-N`, `hes-lbN`, `cadw-N`, `op-N`, `osm-n|w|rN`, `wd-qN`) |
| photos | the record's `photos` array, absent meaning empty | rows in `photos`, count in `places.photos` |
| approx | `true` 1, `false` 0, absent NULL | stored |

### 1.5 Ids

**D-DATA-03 (REQ-05, REQ-09).** The id is the contract: visits, wishlist and reports are keyed by it, so
the build never renames one.

| Rule | Detail |
|---|---|
| Shape | `^[a-z0-9][a-z0-9_-]{0,79}$` after repair, as `core/src/places/id.ts` and the server (api.md D-API-08) take it. Anything else fails the build. The underscore came with the Milestone Society's own numbers on 28 December 2026; data that has one is for apps from 0.11.0 on (`minAppVersion`). |
| Uniqueness | After repair, unique over the whole database. A duplicate fails the build. |
| Order | `n` is assigned by sorting (layer idx, id) with JavaScript `<` on the strings (ids are ASCII, so this is a bytewise compare). Never `localeCompare`. |
| Repair for a missing id | `h-<layerKey>-<first 8 hex of sha1(layerKey + "|" + trimmedName + "|" + lat + "," + lon)>`, where `lat` and `lon` are the source numbers written as JavaScript `String(number)` (for the one real case, `51.52789,-0.0938`). The one real record (ghostsigns, name `&`) becomes `h-ghostsigns-343b65a4` (checked on the prototype). More than 5 repairs fails the build. Counted in `repairs.idSynthesised`. |
| Unstable ids (A2) | 299 ids carry a `<layer>-` prefix or a counter that depends on build order. They are counted in the manifest (`unstableIds`). The count may rise by at most 20 over `baseline.json`, else the build fails. |
| Aliases | `scripts/layers/id-aliases.json` (new, committed as `{}`) is a JSON object `{ "old-id": "new-id" }`, edited by hand when an id is changed on purpose. Each `old-id` must not exist in the data, each `new-id` must, and no new id may itself be an old id. It is copied into `id_aliases`. When `scripts/layers/id-aliases.built.json` exists it is read instead: `scripts/layers/aliases.mjs` makes it from the data of the released versions and the new data, with the hand-made ones in it. It names the Milestone Society's records, so it is not committed. |
| Never trust an id alone | Reconciliation (section 7) checks name and position as well, because a surviving id can come to mean a different place. |

### 1.6 The grid cell and spatial queries

**D-DATA-04 (REQ-03, REQ-06, REQ-12).** Spatial queries use an integer grid cell, not R*Tree (the
research measured the two within about 2 ms of each other, the grid 10 times faster on a rare layer in a
dense area, and it needs no optional module).

Constants (also in `meta`, and in `core/src/data/grid.ts`, which the build imports so the two cannot
drift):

| Name | Value | Meaning |
|---|---|---|
| `ORIGIN_LAT5` | 4900000 | 49.0 degrees north |
| `ORIGIN_LON5` | -1100000 | 11.0 degrees west |
| `CELL_LAT5` | 1000 | 0.01 degree of latitude (1.11 km) |
| `CELL_LON5` | 2000 | 0.02 degree of longitude (1.4 km at 51 N) |
| `STRIDE` | 2048 | cells per grid row; the largest column is 650 |
| Data bounds | lat5 4980000 to 6100000, lon5 -1070000 to 200000 | the build's bounds (lat 49.8 to 61, lon -10.7 to 2) |

Formula, exact integer arithmetic. Inside the bounds both numerators are positive, so integer division
and floor agree:

```
row  = floor((lat5 - 4900000) / 1000)          integer 80 .. 1200
col  = floor((lon5 + 1100000) / 2000)          integer 15 .. 650
cell = row * 2048 + col                        integer 163855 .. 2458250
```

Worked examples (each is a test vector in `core/fixtures/data/grid-vectors.json`):

| Point | lat5, lon5 | row | col | cell |
|---|---|---|---|---|
| Charing Cross area, 51.50740, -0.12780 | 5150740, -12780 | 250 | 543 | 512543 |
| Greenwich meridian, a place at -0.00005 | 5147693, -5 | 247 | 549 | 506405 |
| the same latitude at exactly 0.00000 | 5147693, 0 | 247 | 550 | 506406 |
| south-west corner of the bounds | 4980000, -1070000 | 80 | 15 | 163855 |
| north-east corner of the bounds | 6100000, 200000 | 1200 | 650 | 2458250 |

Box query. A box is `{la0, la1, lo0, lo1}`, integers of 1e-5 degree, inclusive. Algorithm
`boxCellRanges(box)`:

1. Clamp the box to the data bounds. If it is empty after clamping, return no ranges (no query is run).
2. `r0 = floor((la0 - 4900000)/1000)`, `r1 = floor((la1 - 4900000)/1000)`,
   `c0 = floor((lo0 + 1100000)/2000)`, `c1 = floor((lo1 + 1100000)/2000)`.
3. One range per grid row `r` in `r0..r1`: `[r*2048 + c0, r*2048 + c1]`.
4. If there are more than 128 rows, do not use the cell index: use the fallback
   `WHERE p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?` (a scan). The app only does this for a
   list over a very large view; the map never asks the database for such a view.

Example: viewport lat 51.50 to 51.52, lon -0.14 to -0.11 is `la0 5150000, la1 5152000, lo0 -14000,
lo1 -11000`, rows 250 to 252, columns 543 to 544, ranges `[512543, 512544]`, `[514591, 514592]`,
`[516639, 516640]`.

```sql
-- box (rows capped at 128 ranges; every placeholder is bound)
SELECT p.n, p.id, p.layer, p.tier, p.access, p.approx, p.photos, p.lat5, p.lon5,
       p.name, p.kind, p.grade, p.place, p.seen
FROM places p
WHERE (p.cell BETWEEN ? AND ? OR p.cell BETWEEN ? AND ? /* one pair per row */)
  AND p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?
  AND p.layer IN (0,1,3)          -- only when the filter limits layers; integers checked with Number.isInteger
  AND p.tier = 1                  -- only when highlights only
  AND p.access IN (0,1,2)         -- only when some access values are hidden
LIMIT ?
```

`COUNT(*)` for the same WHERE is `countBox`. Parameter count is at most `2*128 + 5 = 261`, under the
999 variable limit of the oldest engine.

Nearest-N algorithm `nearest(center, n, filter, opts)` (`n` at most 500, optional `opts.clip` box,
optional `opts.skipN` set of row numbers to leave out):

```
cosLat = cos(center.lat5 / 1e5 * PI / 180);  k = cosLat * cosLat
r = 1000 (metres)
loop:
  dla5 = ceil(r / 1.1132)                         // 1.1132 m per 1e-5 degree of latitude
  dlo5 = ceil(r / (1.1132 * cosLat))
  box  = clamp(center +- (dla5, dlo5)), then intersect with opts.clip if given
  rows = SELECT <pin columns>,
           ((p.lat5 - ?)*(p.lat5 - ?) + (p.lon5 - ?)*(p.lon5 - ?)*?) AS d2
         FROM places p WHERE <box where as above>
         ORDER BY d2, p.n LIMIT ?                  // bound: lat5, lat5, lon5, lon5, k
  inscribed = (r / 1.1132)^2
  if rows.length == limit and rows[limit-1].d2 <= inscribed: stop        // nothing closer lies outside the box
  if the box covers the data bounds (or the clip): stop with what was found
  r = r * 2
```

Worked first step for London (`lat5 5150740, lon5 -12780`): `cosLat 0.62241`, `dla5 899`, `dlo5 1444`, box
lat5 5149841 to 5151639, lon5 -14224 to -11336, rows 249 to 251, columns 542 to 544, `inscribed 806963`.
The squared distance is in units of (1e-5 degree of latitude)^2, so integer arithmetic stays within
2^53 (largest term about 1.4e12). The SQL order is the equirectangular order; it can differ from the
true order by under 1 percent beyond 50 km. The adapter therefore re-sorts the returned rows by
haversine (`distanceM`, section 2.4) and attaches `distM`. Ties break on `n`.

`opts.skipN` (hide visited): ask for `limit = n + min(skipN.size, 1000 - n)`, drop skipped rows, and if
fewer than `n` remain and the query returned a full `limit`, repeat once with `limit = 1000`.

**Measured cost (desktop, prototype):** viewport of a few hundred places 0.1 to 0.2 ms; central London
0.06 by 0.10 degree, 4,169 rows, 7 ms; nearest 100 offshore (9 doublings) 8 ms; rare layer in dense
London 3 ms. Phone speed is not measured (Open issue 3).

### 1.7 The meta table

`meta` rows, all text. The app compares the starred keys with its own constants when it opens the file
and refuses a mismatch (`self-check`, section 11.6).

| Key | Value |
|---|---|
| `schema_version`* | `1` |
| `points_format`* | `1` |
| `fold_version`* | `1` |
| `grid_origin_lat5`*, `grid_origin_lon5`*, `grid_lat_e5`*, `grid_lon_e5`*, `grid_stride`* | `4900000`, `-1100000`, `1000`, `2000`, `2048` |
| `access_values`* | `open,limited,unknown,gone` |
| `data_version`, `data_date`, `revision` | as in the manifest |
| `content_hash` | 64 hex, section 4.4 |
| `place_count`, `tier1_count`, `photo_row_count` | integers |
| `photo_base` | the address relative photo paths resolve against (section 1.8) |
| `min_app_version` | as in the manifest |
| `built_with_sqlite` | `3.50.4` (informational) |
| `licence_notice` | the fixed notice in section 1.9 |

### 1.8 Photo credits and the photo base address

**D-DATA-05 (REQ-03, REQ-13).** Photo credits are text; image bytes are never stored. Each `photos` row
keeps `src`, `page`, `licence`, `artist`, `title`, `date` exactly as the source gives them (including
the tracking query string on 13,185 `src` values). The credit line on the card is built from `artist`,
`licence` and `page` by `core` `photoCredit(row)` (mirrors `js/modal.js` lines 60 to 66 and 119 to 129;
licence links by the same patterns).

**D-DATA-06.** `photoBase` is `https://interesting-rocks.org/map/` (the website, which serves the repository's
`data/photos/`; until 19 Dec 2026 it was the GitHub Pages copy at `https://edwh.github.io/interesting-rocks/`, now
switched off), passed to the build as `--photo-base` with that default and stored in `meta.photo_base` and the
manifest. `core` `photoUrl(photoBase, src)` = `src` if it starts with `https://`, else
`new URL(src, photoBase).href`. The build accepts a relative `src` only in the form
`data/photos/<folder>/<digits>.jpg` and requires the file to exist under `data/photos/`. Only 19
Greenman photos are relative today. The app does not rewrite thumbnail widths (Open issue 5).

### 1.9 Attribution and licence per layer (REQ-13)

**D-DATA-07 (REQ-13).** Every layer row carries `source`, `licence`, `attribution` (the last two
`NOT NULL`, the build fails on an empty one), and `fetched`. Every place keeps its source ids: the id
prefix, `src` (non-compact) and `wikidata`. The About screen lists, for every layer, `name`, `licence`,
`attribution`, `source` and `fetched`, read from the database (and from `manifest.layers` before any
database is open). The place card prints "Data: " plus its layer's `attribution`.

The manifest carries `dataLicences`, a fixed list written by the build script:

```json
[
  { "name": "Open Database Licence 1.0", "url": "https://opendatacommons.org/licenses/odbl/1-0/" },
  { "name": "CC0 1.0", "url": "https://creativecommons.org/publicdomain/zero/1.0/" },
  { "name": "Open Government Licence v3.0", "url": "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" },
  { "name": "Public Domain Dedication and Licence 1.0", "url": "https://opendatacommons.org/licenses/pddl/1-0/" },
  { "name": "Photos: each under its own Creative Commons licence or public domain", "url": "" }
]
```

and `meta.licence_notice` is: "This database combines records under several licences, listed for each
layer. Records derived from OpenStreetMap are available under the Open Database Licence 1.0. The
Interesting Rocks code is under the GNU AGPL version 3; that licence does not cover this data." The app's other credits
(overview basemap, OpenStreetMap tiles, postcodes.io) are constants in `core/src/credits.ts`; the
basemap wording is in section 12.5.

### 1.10 What is deliberately not stored

| Not stored | Why |
|---|---|
| Image bytes and thumbnails | Owner requirement: no images offline (REQ-03). |
| Build-only layer fields: `fetch`, `files`, `dedupe*`, `claims`, `sources` | The app does not use them. |
| `cat`, per-record `fetched` | Redundant with the layer. |
| Derived `kind` for listed buildings, derived `url`, derived `src` | Derived at read time (section 1.4). |
| The person's moved pins, gone marks, notes | They are reports (REQ-08), in the user database. |
| `places.n` outside this file pair | It changes every release. |
| Any position of the person | REQ-14. |
| A region column or region filter | The web does not use it (A7). |
| Full-text index, R*Tree, trigram table | Section 1.1; an on-device accelerator is a later option. |

## 2. The points file

**D-DATA-08 (REQ-03, REQ-12).** One 16-byte record per place in a small binary file, so the map's
clustering and the native alert engine never pull 119,573 rows through the database bridge (the
Capacitor bridge makes a 15 MB result take seconds: research note section 3.1). Measured on the real
data: 119,573 records, 37,018 cells, 2,209,376 bytes, 1,289,637 bytes gzip. All integers are
little-endian.

### 2.1 Byte layout

Header, 64 bytes:

| Offset | Size | Type | Field | Value |
|---|---|---|---|---|
| 0 | 4 | bytes | magic | `49 52 50 54` ("IRPT") |
| 4 | 2 | u16 | formatVersion | 1 |
| 6 | 2 | u16 | headerBytes | 64 |
| 8 | 4 | u32 | recordCount | places |
| 12 | 4 | u32 | cellCount | non-empty cells |
| 16 | 4 | u32 | dirOffset | 64 |
| 20 | 4 | u32 | recOffset | `64 + 8 * cellCount` |
| 24 | 4 | u32 | fileBytes | total file length |
| 28 | 4 | i32 | originLat5 | 4900000 |
| 32 | 4 | i32 | originLon5 | -1100000 |
| 36 | 2 | u16 | cellLat5 | 1000 |
| 38 | 2 | u16 | cellLon5 | 2000 |
| 40 | 4 | u32 | stride | 2048 |
| 44 | 2 | u16 | layerCount | layers in the database |
| 46 | 2 | u16 | reserved | 0 |
| 48 | 16 | bytes | contentHash16 | the first 16 bytes of the SHA-256 `contentHash` (binary) |

Cell directory at `dirOffset`, `cellCount` entries of 8 bytes, sorted by `cellId` ascending, no
duplicates:

| Offset | Size | Type | Field |
|---|---|---|---|
| 0 | 4 | u32 | cellId |
| 4 | 4 | u32 | firstRecord (index into the records; the first entry has 0) |

The records of entry `j` are `[firstRecord_j, firstRecord_{j+1})`; the last entry ends at `recordCount`.

Records at `recOffset`, 16 bytes each:

| Offset | Size | Type | Field |
|---|---|---|---|
| 0 | 4 | i32 | lat5 |
| 4 | 4 | i32 | lon5 |
| 8 | 4 | u32 | n (the database row number) |
| 12 | 1 | u8 | layer (`layers.idx`) |
| 13 | 1 | u8 | access (0 open, 1 limited, 2 unknown, 3 gone) |
| 14 | 1 | u8 | tier (1 or 2) |
| 15 | 1 | u8 | flags: bit 0 has a photo, bit 1 `approx` is 1, bit 2 `approx` is stated (0 or 1), bits 3 to 7 zero |

Writers write zero in reserved bytes and unused flag bits. Readers ignore them. A change to the layout
needs a new `formatVersion` and a new `pointsFormat` in the manifest.

**Ordering.** Records are sorted by `(cellOf(lat5, lon5), n)`, ascending. So a cell's records are
contiguous, in layer-then-id order.

**Validation (the reader on parse, and the build on write):** magic; `formatVersion` 1; `headerBytes`
64; `dirOffset` 64; `recOffset == 64 + 8*cellCount`; `fileBytes == length == recOffset + 16*recordCount`;
directory strictly ascending with `firstRecord` ascending from 0 and each below `recordCount`; every
record's `cellOf` equals its entry's `cellId`; `n` ascending inside a cell. The build also cross-checks
every record against the database row of the same `n` (position, layer, tier, access, photos, approx).

### 2.2 Worked example

Two records, one cell, `contentHash16` filled with `a0..af` (an example only). 104 bytes:

```
000  49 52 50 54 01 00 40 00 02 00 00 00 01 00 00 00     magic, v1, 64, 2 records, 1 cell
016  40 00 00 00 48 00 00 00 68 00 00 00 a0 c4 4a 00     dir 64, rec 72, 104 bytes, originLat5 4900000
032  20 37 ef ff e8 03 d0 07 00 08 00 00 04 00 00 00     originLon5 -1100000, 1000, 2000, 2048, 4 layers
048  a0 a1 a2 a3 a4 a5 a6 a7 a8 a9 aa ab ac ad ae af     contentHash16
064  1f d2 07 00 00 00 00 00                              cell 512543, first record 0
072  14 98 4e 00 14 ce ff ff 01 00 00 00 00 00 01 01     lat5 5150740, lon5 -12780, n 1, layer 0, access 0, tier 1, photo
088  15 98 4e 00 15 ce ff ff 02 00 00 00 03 02 02 06     lat5 5150741, lon5 -12779, n 2, layer 3, access 2, tier 2, approx 1 (bits 1,2)
```

SHA-256 of these 104 bytes: `b44bf743653103bd4104faa11e25807e1c5c477fb6d9b87e2e217dadad82d465`. It is
committed as `core/fixtures/data/points-example.hex` and read by the TypeScript and Kotlin tests alike.

### 2.3 How the map clustering reads it

**D-DATA-09 (REQ-03).** The app reads the whole file into one `ArrayBuffer` (native: `fetch` of the
file's `convertFileSrc` address with no `Range` header; browser: from IndexedDB or the network) and
passes it to the clustering worker. `core` `PointsFile.parse(buffer)` validates it. The worker walks the
records once with `PointsFile.forEach`, applies the active filter to `layer`, `tier`, `access` and the
flags (and a set of row numbers for search, visited and wanted), and builds one Supercluster feature per
passing record: `{ n, layer, access, tier }` and the position. The index is rebuilt when a filter
changes (debounced by the map component). Tapping a pin gives `n`; the card is `card(n)` (section 8).
Supercluster, workers and drawing belong to `architecture.md`.

### 2.4 How a native reader finds every place within R metres

**D-DATA-10 (REQ-06, REQ-12).** Without building objects. The reader holds the file as a read-only
`ByteBuffer` (`order(LITTLE_ENDIAN)`) or `DataView`:

```
distanceM(a, b): haversine on doubles, degrees = lat5 / 1e5, Earth radius 6,371,000 m
within(lat5, lon5, R):
  dla5 = ceil(R / 1.1132); dlo5 = ceil(R / (1.1132 * cos(lat)))
  box  = clamp(lat5 +- dla5, lon5 +- dlo5) to the data bounds
  for each grid row r in r0..r1 (rows from the box, no 128 limit):
    lo = lowerBound(directory, r*2048 + c0)          // binary search on cellId
    for entries e from lo while cellId(e) <= r*2048 + c1:
      for each record in e:
        skip if outside the box
        d = distanceM(...); if d <= R: emit (n, layer, access, tier, flags, lat5, lon5, d)
sort by d, then n
```

Cost: `rows * log2(37018)` directory steps plus the records in the touched cells (a typical 150 m query
reads 1 to 4 cells). The same algorithm is `PointsFile.within` in TypeScript, and the Kotlin reader in
`ir-alerts` (owned by `alerts.md`) follows it. Both run `core/fixtures/data/points-queries.json`: 12
radius queries and 6 box queries on the fixture file with expected row numbers, none within 0.5 m of
the boundary (so floating-point rounding cannot decide a result). To fetch the details of a candidate
the native code reads `places` by `n` (section 11.4).

## 3. manifest.json

**D-DATA-11 (REQ-05, REQ-13).** `manifest.json` is written by the build, published next to the data
files, and a copy is bundled in the APK. Keys are sorted, two-space indent, trailing newline.

```json
{
  "format": 1,
  "schemaVersion": 1,
  "pointsFormat": 1,
  "foldVersion": 1,
  "minAppVersion": "1.0.0",
  "dataVersion": "2026-11-30.0.286e0343",
  "dataDate": "2026-11-30",
  "revision": 0,
  "contentHash": "286e0343b3bcd89d42bebc82a4f8af481ceae8410835975496c0efabe07b1ac7",
  "builtWith": { "node": "22.21.1", "script": 1, "sqlite": "3.50.4" },
  "photoBase": "https://edwh.github.io/interesting-rocks/",
  "db": {
    "file": "places-2026-11-30.0.286e0343.db.gz",
    "bytes": 39400000, "sha256": "<64 hex of the unzipped file>",
    "gzipBytes": 12500000, "gzipSha256": "<64 hex of the download>",
    "pageSize": 4096
  },
  "points": {
    "file": "places-2026-11-30.0.286e0343.pts.gz",
    "bytes": 2209376, "sha256": "<64 hex>",
    "gzipBytes": 1289637, "gzipSha256": "<64 hex>",
    "records": 119573
  },
  "counts": { "layers": 18, "places": 119573, "placesWithPhotos": 16257, "photoRows": 17449, "tier1": 42803, "aliases": 0 },
  "layers": [
    { "idx": 0, "key": "goldsworthy", "name": "Andy Goldsworthy", "family": "art", "color": "#...",
      "count": 58, "tier1": 58, "fetched": null, "defaultOn": true,
      "licence": "MIT (this project)",
      "attribution": "Photos credited individually (Wikimedia Commons, Geograph)." }
  ],
  "dataLicences": [ { "name": "Open Database Licence 1.0", "url": "https://opendatacommons.org/licenses/odbl/1-0/" } ],
  "repairs": { "idSynthesised": 1, "namesTrimmed": 201, "urlsGivenScheme": 3, "urlsDropped": 2 },
  "warnings": { "duplicatePairs": 160, "unstableIds": 299 }
}
```

| Field | Rule |
|---|---|
| `format` | Manifest format. The app accepts `1`. |
| `schemaVersion` | Equals `PRAGMA user_version` and `meta.schema_version`. The app accepts the values in its `SUPPORTED_SCHEMAS` (today `[1]`). |
| `pointsFormat`, `foldVersion` | Must equal what the app was built with (`POINTS_FORMATS = [1]`, `FOLD_VERSION = 1`). |
| `minAppVersion` | Dotted integers `x.y.z`. An app older than this must not install the data. |
| `dataVersion` | `<dataDate>.<revision>.<first 8 hex of contentHash>`. No clock. |
| `dataDate` | The newest `fetched` among the layers. The build fails if none has one. |
| `revision` | Integer from `scripts/app/data-revision.txt` (or `--revision`), raised by hand when the same fetch date is rebuilt (for example after approved corrections). |
| `contentHash` | Section 4.4. Independent of SQLite and zlib versions. |
| `db.sha256`, `points.sha256` | Of the unzipped files. They depend on the SQLite version in `builtWith`. |
| `db.gzipSha256`, `points.gzipSha256` | Of the downloads, which are the bytes served. |
| `layers[]` | A copy of the `layers` table's credit fields, in `idx` order, so the layer list and credits show before any database is open. |
| `repairs`, `warnings` | Counts only. Ids are in `build-report.json`, which is not published. |

**Compatibility rules (D-DATA-12, REQ-05).** The app evaluates them in this order and stops at the first
failure; the result is a reason code the UI turns into words.

| # | Rule | Reason code | Meaning for the person |
|---|---|---|---|
| 1 | `format` not in `[1]` | `manifest-format` | update the app |
| 2 | `schemaVersion` not in `SUPPORTED_SCHEMAS`, or `pointsFormat` or `foldVersion` differ | `schema` | update the app |
| 3 | `minAppVersion` greater than the app's version | `app-too-old` | update the app |
| 4 | `dataDate`/`revision` not newer than the installed data (section 11.2) | `not-newer` | up to date |
| 5 | otherwise | none | available |

When is `schemaVersion` raised? Any change to a table, column, index meaning, the grid, the record
layout or the fold function that an old app would misread. A purely additive column an old app never
selects keeps the schema version. Alerts' native readers may read only the tables and columns in section
11.4; changing those needs `schemaVersion` to rise. `minAppVersion` is raised when new data would
mislead an old app although it can open it.

## 4. The build script `scripts/app/build-app-db.mjs`

### 4.1 Inputs, outputs, flags

**D-DATA-13 (REQ-05, REQ-15).** Node 22.21.1, no dependencies, `node:sqlite` (it prints an
ExperimentalWarning; CI sets `--disable-warning=ExperimentalWarning`). It imports three shared modules by
relative path with the `.ts` extension, which Node 22.21.1 runs by stripping types (checked: a `.ts` file
runs under `node` with no flag): `core/src/text/fold.ts`, `core/src/data/grid.ts` and
`core/src/data/points.ts`. Those modules must use only erasable TypeScript syntax (no enums, no
parameter properties, no namespaces) and import each other with explicit `.ts` extensions.

| Input | Default | Notes |
|---|---|---|
| `<repo>/data/layers.json` | repo root `.` | array of layers |
| `<repo>/data/layers/*.json` | | listed in the layers' `files` |
| `<repo>/data/photos/` | `--photos-root` | existence check for relative photo paths |
| `<repo>/scripts/layers/id-aliases.json` | `--aliases` | optional; absent means no aliases |
| `scripts/app/data-revision.txt` | `--revision N` | one integer, committed, starts at `0` |
| `scripts/app/baseline.json` | `--baseline FILE` | counts of the last published release, for the threshold rules |

| Flag | Meaning |
|---|---|
| `--repo DIR` | Repository root to read (default `.`). |
| `--fixture v1|v2` | Shorthand for `--repo scripts/app/fixtures/<v> --photos-root data/photos --out scripts/app/out/fixture-<v> --photo-base <default>`; the fixture's own `scripts/layers/id-aliases.json` is used. |
| `--out DIR` | Output folder, default `scripts/app/out/data` (git-ignored). |
| `--bundle DIR` | After a successful build, empty `DIR` of older `places-*` files and copy the publish set into it. The Makefile uses `mobile/public/data/snapshot` for the APK and a separate folder for browser tests. |
| `--photo-base URL` | Default `https://interesting-rocks.org/map/` (`DEFAULT_PHOTO_BASE` in `scripts/app/lib/schema.mjs`). |
| `--revision N` | Overrides `data-revision.txt`. |
| `--baseline FILE` | Previous counts. `--write-baseline` writes the new baseline (a maintainer does this when publishing). |
| `--accept CODE[,CODE]` | Lets a named threshold rule pass once: `shrink:<layer>`, `unstable-ids`, `duplicates`. Recorded in the report. |
| `--verify DIR` | Does not build: re-checks an output folder (hashes, gzip round trip, integrity, points cross-check, schema lint, manifest) and exits 0 or 1. Used by CI before publishing and by tests. |
| `--quiet`, `--report FILE` | Output control; the report path defaults to `<out>/build-report.json`. |

Outputs, all under `--out`:

```
manifest.json            published
places-<v>.db.gz         published
places-<v>.pts.gz        published
raw/places-<v>.db        kept for tests and the bundled check; not published
raw/places-<v>.pts       same
build-report.json        repair and warning details with ids; not published
```

The publish set is the first three files. Publishing means copying them into the server's `/data/` folder
(see section 16 for what the server must do) or any static host; the build does not publish anything.
Exit code 0 passed (warnings are printed and counted), 1 a validation failure, 2 a usage error.

### 4.2 Pipeline

1. Read and check `layers.json`; for every file in every layer, assert `records.length === file.count`
   and that the layer's `count` equals the sum (A23).
2. Normalise each record to a row with the rules of sections 1.3 to 1.5 and the repairs of 4.5.
3. Sort rows by (layer idx, id); assign `n` from 1; check duplicates.
4. Create the file with `PRAGMA page_size=4096; journal_mode=OFF; synchronous=OFF; application_id;
   user_version`, create tables, insert rows in `n` order in one transaction (layers, places,
   place_detail, photos, place_search, id_aliases), create `places_cell`, `ANALYZE`, insert `meta`,
   `VACUUM`, close.
5. Write the points file (`encodePoints`).
6. Compute hashes, gzip both files, write the manifest and the report.
7. Run the `--verify` checks on the result. A failed check deletes the output folder's publish set.

### 4.3 Determinism rules

**D-DATA-14 (REQ-15).** Same input, same toolchain, same bytes.

| Rule | How |
|---|---|
| No clock, no random | `dataDate` comes from the data; `installedAt` and similar exist only in the app. |
| No locale | Bytewise sorts; `toLowerCase()` never `toLocaleLowerCase()`; tested under `LC_ALL=tr_TR.UTF-8` and `TZ=Pacific/Auckland`. |
| Fixed order | Insertion in `n` order; fixed pragmas; `VACUUM` last; one writer. |
| Fixed JSON | Manifest keys sorted; arrays in `idx` order. |
| Gzip | `zlib.gzipSync(buf, { level: 9 })`, then the header is rewritten: MTIME bytes 4 to 7 set to 0, OS byte 9 set to 255, so the Windows/Linux zlib difference cannot change the bytes. No file name field. |
| Three identities | `contentHash` is independent of SQLite and zlib. The raw `sha256` holds on the pinned Node (which embeds a fixed SQLite). The `gzipSha256` holds on the pinned Node (a fixed zlib). CI pins Node 22.21.1; the byte-identical test runs there. Other machines compare `contentHash` only. |

### 4.4 The content hash

`contentHash` = SHA-256 over UTF-8 lines, each ending in LF, in this order: one line per layer by `idx`;
one line per place by `n`; one line per alias by `old_id`. A line is `JSON.stringify` of an array:

```
layer : [idx, key, name, icon, family, color, ink, description, source, licence, attribution, fetched,
         curated, compact, default_on, default_access, place_count, tier1_count, photo_count, url_prefixes, kinds]
place : [id, layer, tier, access, approx, lat5, lon5, name, kind, grade, place, seen,
         [group_name, artist, author, region, year, about, note, url, grid, wikidata, src, seen_by, item_count],
         [[pos, src, page, licence, artist, title, date], ...]]
alias : [old_id, id]
```

`detail` is `[null x 13]` for a place with no `place_detail` row. `place_search.q` is derived and not
hashed (`fold_version` is).

### 4.5 Validation: fail, repair, warn

**Fail** (exit 1; every rule has a mutation test, section 15):

| Id | Rule |
|---|---|
| F-01 | `layers.json` is valid; every layer has `key` (`^[a-z]+$`, unique), `name`, `icon`, `family`, `color`, `ink`, `description`, `source`, `licence`, `attribution` non-empty. |
| F-02 | Every file in `data/layers/` is listed and vice versa; file and layer counts agree; layer `photos` equals the places with a photo. |
| F-03 | `name` non-empty after trim and at most 400 characters; `ll` two finite numbers inside lat 49.8 to 61 and lon -10.7 to 2, with at most 5 decimals (`abs(x*1e5 - round(x*1e5)) < 1e-6`). |
| F-04 | After repair, ids match `^[a-z0-9][a-z0-9_-]{0,79}$` and are unique; at most 5 ids synthesised. |
| F-05 | `access` in the four values; `tier` in {1,2} and equal to the file's; `defaultAccess` valid. |
| F-06 | Every `url` matches `^https?://\S+$` after repair. |
| F-07 | Every photo has `src`, `page`, `license`, `artist`; `license` passes the build's free-licence expression (`build-layers.mjs:17`); a `CC BY*` photo's artist is not `Unknown`; `src` is `https://` or a relative path that exists; `page` is `https://`. |
| F-08 | `seen` and `seenBy` appear together; a `seenBy` of `photo` has a photo with that date. |
| F-09 | No control characters (other than `\n` in `about` and `note`); `about` at most 4000 characters. |
| F-10 | Alias file: an object of strings; each old id absent from the data, each new id present, no chains. |
| F-11 | `PRAGMA integrity_check` is `ok`; `foreign_key_check` empty; each layer's `place_count` equals its real row count; `contentHash` recomputed from the file equals `meta.content_hash`. |
| F-12 | Schema lint: `sqlite_master` text contains none of `GENERATED`, `STRICT`, `VIRTUAL`, `fts`, `rtree`, `TRIGGER`, `VIEW`; `user_version`, `application_id`, `page_size`, encoding and the journal header bytes are as in 1.1. |
| F-13 | Points file validates (2.1) and every record matches the database. |
| F-14 | Gzip of each file decompresses to the recorded `sha256` and the manifest sizes match the files. |
| F-15 | Sanity sizes: database at most 100 MB, points at most 5 MB, gzip of the database at most 30 MB. Raised on 28 Dec 2026 for the Milestone Society's records (83 MB, 4.4 MB and 24.7 MB with them; 69.7 MB, 3.8 MB and 21.3 MB without). |
| F-16 | Threshold rules against the baseline (`scripts/app/baseline.json`; `baseline-society.json` for data with the Milestone Society's records): a layer losing over 20 percent of its places; aliases down by over 20 percent; unstable ids up by over 20; exact duplicate pairs up by over 25 percent; a layer with no tier-1 place. Each passes once with `--accept`. |

**Repair** (the build fixes it, counts it in `repairs`, lists the ids in the report):

| Repair | Rule |
|---|---|
| `namesTrimmed` | Trim leading and trailing whitespace of `name` (201 today). Other text is stored as given, never re-normalised. |
| `idSynthesised` | Section 1.5. |
| `urlsGivenScheme` | A bare domain (`^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(/\S*)?$`, case-insensitive) gets `https://` (3 today). |
| `urlsDropped` | Any other non-URL (`website`, `Q113370209`) becomes NULL (2 today). |
| `emptyToNull` | Empty strings in optional fields become NULL; a `count` that is not an integer of 1 or more becomes NULL. |

**Warn** (printed, counted in the manifest and report, never fail):

duplicate pairs (same name and position, A14; 118 within layers and 42 across); unstable ids (A2); names
with no letter or digit (2); `seen` before 1900 (30) or later than `dataDate`; photo dates before 1990;
`http:` links (231); `grid` values that are not a plain reference (3,760); `about` over 1,000 characters;
a place with more than 4 photos; places in the island of Ireland (635).

## 5. Test fixtures

**D-DATA-15 (REQ-15).** Two committed mini-repositories, readable by the unchanged build.

```
scripts/app/fixtures/v1/data/layers.json            all 18 layers, in the real order
scripts/app/fixtures/v1/data/layers/<key>-<tier>.json
scripts/app/fixtures/v1/roles.json                  role name -> {layer, id}, e.g. "noId", "charmTrail1"
scripts/app/fixtures/v1/expected.json               golden: dataVersion, contentHash, counts, repairs,
                                                    raw sha256 and points sha256 (pinned toolchain)
scripts/app/fixtures/v2/...                         same shape, plus
scripts/app/fixtures/v2/scripts/layers/id-aliases.json
scripts/app/fixtures/v2/changes.json                the edit list from v1 to v2, by role
scripts/app/fixtures/v2/reconcile-expected.json     expected outcome of each scenario in section 7.4
scripts/app/fixtures/named-places.json              ids the tests refer to by name (e.g. the Angel of the North)
scripts/app/fixtures/pick-fixture.mjs               one-off generator for v1 (not run in CI)
scripts/app/fixtures/make-v2.mjs                    derives v2 from v1; CI runs it and fails if v2 differs
core/fixtures/data/{grid-vectors,fold-vectors,points-queries}.json, points-example.hex
```

**v1 (about 260 places, about 190 KB).** Chosen by `pick-fixture.mjs` from the real data by a
deterministic rule (SHA-1 of the id), with the exact count recorded in `expected.json`. It contains:

| Group | Contents |
|---|---|
| Every layer | 4 tier-1 and 4 tier-2 places per layer (fewer where a layer has fewer), all 18 layers, all 6 compact ones; plus every place in `named-places.json`. |
| Ids | the one record with no id (`&`); four with a `<layer>-` prefix; five Charm Bracelet Trail stops (shared Wikidata id, counter suffixes, about 190 m apart); `artwork-wd-q2297133` with its `wd-q2297133` twin; `ghostsigns-lgs-sons` and `-2`; an id of 75 or more characters. |
| Names | three untrimmed; the 358-character name; `Πάντα ῥεῖ`; Gaelic and Welsh diacritics; a curly apostrophe; a symbol-only name. |
| Links | a bare domain (3); junk (`website`, `Q113370209`); `http:`; the longest. |
| Dates | `seen` as year only, year-month and before 1900; `seenBy` as osm node, way and relation; photo date missing (2) and year only (2). |
| Photos | four photos on one place; three relative Geograph paths; each licence form including a jurisdiction suffix, `CC0`, `Public domain`, `CC BY 2.5`; an 80-character artist; the 747-character `src`; one photo shared by three places. |
| Access and quality | `gone` (3, one in a curated layer), `limited`, `unknown`; `approx` true and false; `count` over 1. |
| Compact behaviour | a `listed` place with no kind and no access; a `milestones` grade `II`; a `museums` place with its own access; a `plaques` place with no `photos` key; a `warmemorials` place with a grade; a `grid` range and a 6-figure grid; the `Listed 1951` year; odd years (`under construction`, `2017 onwards`, `c1990-1995`, `99/99/9999`). |
| Geography | northernmost, southernmost, westernmost and easternmost places; longitude `-5e-05`; 0 to 2 decimal coordinates; Irish places; 12 places in one grid cell of central London; 6 on one identical point. |
| Duplicates | two same-name-same-position pairs (`listed`, `artwork`); an artwork that is also a writers' place; an artwork that is also a listed building. |

**v2 (update tests).** Derived from v1 by `changes.json`; the roles are fixed so each scenario in 7.4
exists exactly once:

| Change | Role | Scenario |
|---|---|---|
| remove, no similar place near | `removedAlone` | RC-07 |
| remove one of a cross-layer same-name pair (the twin stays, in another layer, within 150 m) | `removedTwin` | RC-08 |
| remove, and add two same-name places 60 m and 110 m away | `removedTwoCandidates` | RC-09 |
| move 20 m | `moved20` | RC-02 |
| move 200 m | `moved200` | RC-03 |
| rename, position unchanged | `renamed` | RC-04 |
| a Charm Bracelet stop's id now names another stop 190 m away, and the original stop is added under a new id at its old position | `reusedId`, `reusedOriginal` | RC-05 |
| a place moved to another layer under a new id, listed in `id-aliases.json` | `layerMoved` | RC-10 |
| five places added: the two candidates above, `reusedOriginal`, two others | `added*` | RC-13 |

## 6. The user database

### 6.1 File, ownership, backup

**D-DATA-16 (REQ-09, REQ-08, REQ-14).** One writable database, connection name `me`, on Android the file
`<databases>/meSQLite.db` (the plugin appends `SQLite.db`). Never replaced, never written by the
installer. Place data is never copied into it; each row that mentions a place keeps a snapshot (name,
layer key, position) so it survives a rename, a removal or a reused id. It holds no position of the
person (REQ-14). Android backs it up and nothing else (section 11.7).

### 6.2 Migration scheme

**D-DATA-17 (REQ-05).** The plugin's own versioning is not used (the connection is always created with
version 1 and no upgrade statements), so it cannot clash. Our own table records what has run.
`core/src/data/migrations.ts` holds an array `{ id: number, name: string, statements: string[] }` with
ids 1, 2, 3 ... in order. `openUserStore` does, through the adapter (one statement per call):

```
CREATE TABLE IF NOT EXISTS schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)
current = SELECT COALESCE(MAX(id), 0) FROM schema_migrations
if current > the highest known id: throw UserDbTooNew        // a newer app wrote it; never write
for each migration with id > current, in order:
   BEGIN; run each statement; INSERT INTO schema_migrations VALUES (?,?,?); COMMIT   // rollback on any error
```

Forward only. A failed migration rolls back and the app shows a blocking error with the migration id
(the database is untouched). A migration never drops a column holding the person's data without copying
it first.

### 6.3 Migration 1: CREATE statements

Epoch values are milliseconds as integers (safe below 2^53). Dates are local calendar dates `YYYY-MM-DD`
(the web's UTC-slice bug BUG-009 is not repeated). Every statement is run alone.

```sql
CREATE TABLE settings(
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL                       -- JSON text, at most 64 KB
);

CREATE TABLE visited(
  place_id   TEXT PRIMARY KEY NOT NULL,
  visited_on TEXT NOT NULL,                 -- local date
  snap_name  TEXT NOT NULL,
  snap_layer TEXT NOT NULL,                 -- layer key, not idx
  snap_lat5  INTEGER NOT NULL,
  snap_lon5  INTEGER NOT NULL,
  source     TEXT NOT NULL DEFAULT 'local', -- local | notification | remote | report
  updated_at INTEGER NOT NULL,
  removed    INTEGER NOT NULL DEFAULT 0,    -- 1 = tombstone, kept until pushed
  dirty      INTEGER NOT NULL DEFAULT 1     -- 1 = not yet sent to the account
);

CREATE TABLE wishlist(
  place_id   TEXT PRIMARY KEY NOT NULL,
  added_on   TEXT NOT NULL,
  snap_name  TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5  INTEGER NOT NULL,
  snap_lon5  INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  removed    INTEGER NOT NULL DEFAULT 0,
  dirty      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE reports(
  client_id       TEXT PRIMARY KEY NOT NULL,   -- UUID v4 made on the phone
  place_id        TEXT NOT NULL,
  state           TEXT NOT NULL,               -- draft | queued | sending | sent | failed | withdrawn
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  body            TEXT NOT NULL,               -- the report as JSON, sent verbatim; its fields belong to api.md
  snap_name       TEXT NOT NULL,
  snap_layer      TEXT NOT NULL,
  snap_lat5       INTEGER NOT NULL,
  snap_lon5       INTEGER NOT NULL,
  attempts        INTEGER NOT NULL DEFAULT 0,  -- outbox bookkeeping, never sent
  next_attempt_at INTEGER,
  last_error      TEXT,
  sent_at         INTEGER,
  server_id       TEXT
);
CREATE INDEX reports_state ON reports(state, created_at);
CREATE INDEX reports_place ON reports(place_id, created_at);

CREATE TABLE outbox(                           -- other messages to send: today only data-source suggestions
  client_id       TEXT PRIMARY KEY NOT NULL,
  kind            TEXT NOT NULL,               -- 'suggestion' (further kinds come from api.md)
  state           TEXT NOT NULL,               -- queued | sending | sent | failed | withdrawn
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  body            TEXT NOT NULL,
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error      TEXT
);
CREATE INDEX outbox_state ON outbox(state, created_at);

CREATE TABLE community_status(                 -- cache of what the server says about a place
  place_id   TEXT PRIMARY KEY NOT NULL,
  body       TEXT NOT NULL,                    -- JSON, shape owned by api.md
  fetched_at INTEGER NOT NULL
);

CREATE TABLE sync_state(                       -- opaque cursors and account markers, owned by api.md
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE alert_history(                    -- what the alert engine did, as the app imports it
  event_id   TEXT PRIMARY KEY NOT NULL,        -- made natively, unique; import ignores a repeat
  place_id   TEXT NOT NULL,
  at         INTEGER NOT NULL,
  kind       TEXT NOT NULL,                    -- words from alerts.md: shown, visited, snoozed, ...
  snap_name  TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  data_version TEXT,
  body       TEXT                              -- JSON from alerts.md; must never hold the person's position
);
CREATE INDEX alert_history_place ON alert_history(place_id, at);
CREATE INDEX alert_history_at ON alert_history(at);

CREATE TABLE place_links(                      -- a saved id was replaced by another
  old_id        TEXT PRIMARY KEY NOT NULL,
  new_id        TEXT NOT NULL,
  how           TEXT NOT NULL,                 -- alias | auto | confirmed | manual
  needs_confirm INTEGER NOT NULL DEFAULT 0,
  data_version  TEXT NOT NULL,
  at            INTEGER NOT NULL
);

CREATE TABLE orphans(                          -- saved places no longer on the map
  place_id           TEXT PRIMARY KEY NOT NULL,
  reason             TEXT NOT NULL,            -- removed | reused
  since_data_version TEXT NOT NULL,
  candidate_id       TEXT,                     -- a possible replacement the person can accept
  dismissed          INTEGER NOT NULL DEFAULT 0,
  snap_name          TEXT NOT NULL,
  snap_layer         TEXT NOT NULL,
  snap_lat5          INTEGER NOT NULL,
  snap_lon5          INTEGER NOT NULL,
  at                 INTEGER NOT NULL
)
```

Notes.

- `reports.state` values above are the ones the outbox code uses; `api.md` owns their meaning and may add
  values by a later migration. The only columns the app indexes or filters on are `client_id`,
  `place_id`, `state`, `created_at`. `attempts`, `next_attempt_at`, `last_error`, `sent_at`, `server_id`
  are bookkeeping kept outside `body` because `body` is sent exactly as stored.
- `visited` and `wishlist` are local first. Marking writes the row at once (`removed 0, dirty 1`).
  Unmarking sets `removed 1, dirty 1` (a tombstone). After a successful push the app sets `dirty 0`, and
  deletes tombstones that are clean. Signed out, rows stay dirty and are sent on sign-in. The sync
  protocol itself belongs to `api.md`.
- `community_status` keeps at most 2,000 rows; `pruneStatus` deletes the oldest `fetched_at`.
- Settings keys are namespaced by owner: `data.*` (this document), `ui.*` (`ux.md`), `alerts.*`
  (`alerts.md`), `account.*` (`api.md`). The `data.*` keys: `data.autoDownload` (`"unmetered"` or
  `"ask"`, default `"unmetered"`), `data.baseUrl` (string, optional override), `data.lastCheckAt` (epoch
  ms), `data.reconciled` (the data version last reconciled), `data.failure` (JSON
  `{ "dataVersion", "count", "nextAutoAt" }`).
- A place id in these tables may name a place that is not in the current database: that is allowed and
  is the whole reason for the snapshot columns.

Migration 4 (`photos`) made `my_photos`, the person's own photos (photos.md section 3). Migration 5 (`photo_credit`,
photos build step 9) adds `my_photos.credit TEXT`: the name the server credits the photo with (E30's `credit`, frozen
per photo), so a photo sent from another phone is credited as the server holds it; NULL until the server has said.

Migration 6 (`my_places`, new-places.md section 3.1, REQ-23) made `my_places`, the places the person proposed, with the
columns and the index `my_places_account(account, created_at)` that section gives; `UserStore` gained `insertMyPlace`,
`getMyPlace`, `listMyPlaces` (an account, or null for the last account signed in), `nextMyPlaceToSend(account, now)`,
`updateMyPlace` and `deleteMyPlace`. Its rows are an account's like reports and photos (I-36): `pruneAside` notes and
removes them with the account's other rows after 90 days, and `wipeAll` empties the table. `on_map` is worked out from
the active places database at start and by the data service after it swaps in new places and before the stores read them
(`DataService.addSwapHook`), so the square pin of a proposal never shows beside its public pin.

Migration 7 (`my_comments`, comments.md section 3.1, REQ-22) made `my_comments`, the comments the person wrote on places,
with the columns of that section and the indexes `my_comments_account(account, created_at)` and
`my_comments_place(place_id, created_at)`; `UserStore` gained `insertMyComment` (only under a signed-in account),
`getMyComment`, `listMyComments` (an account, or null for the last account signed in; a place and states narrow it),
`nextMyCommentToSend(account, now)`, `updateMyComment` (state, body, text, server key, state, reason and day of decision,
and the bookkeeping; never the credit or the place) and `deleteMyComment`. Its rows are an account's like reports, photos
and places (I-36): `pruneAside` notes and removes them with the account's other rows after 90 days, and `wipeAll` empties
the table. Other people's comments are never written to this database (comments.md 3.3): they are kept in memory only,
ten minutes a place.

The preference `ir.photos.hidden.v1` (what this phone hides of people's photos, photos.md 9.2) keeps its key and `v: 1` and
holds comments too (comments.md 3.4): `comments`, the keys of comments reported on this phone (at most 500), and on each
queued report a `kind`, `photo` when absent or `comment`. A value written before comments reads exactly as before; one list
of hidden authors hides both a person's photos and their comments. The agreement to the rules for comments is kept under
`ir.comments.agreement` (`{version, atMs, name, account}`, comments.md 2.3); its name and `ir.photos.agreement`'s are one name,
written to both when both are the same account's. Since 0.6.1 (review 4, A2) each of the three agreements carries `account`,
the syncId that agreed; one of another account, or of none (0.6.0 and before), counts as absent, and deleting the account
removes its three.

### 6.4 Migrations 2 and 3: accounts on one phone (decision I-36)

Migration 2 (`accounts`) added `writer` to `visited` and `wishlist` (the device that made the mark, D-API-22)
and the shelf `marks_aside(sync_id, kind, place_id, day, snap_*, source, updated_at, writer)` for one
account's rows while another account is signed in (`api.md` 17).

Migration 3 (`owners`) ties everything a person writes to the account it was written under:

```sql
ALTER TABLE reports  ADD COLUMN account TEXT;   -- the syncId it was written under; NULL: none known
ALTER TABLE visited  ADD COLUMN account TEXT;
ALTER TABLE wishlist ADD COLUMN account TEXT;
ALTER TABLE marks_aside ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE marks_aside ADD COLUMN dirty   INTEGER NOT NULL DEFAULT 0;
CREATE TABLE accounts_aside(sync_id TEXT PRIMARY KEY NOT NULL, since INTEGER);  -- since: epoch ms
-- rows on the phone at the update: synced marks, removals and reports are the account whose marks the
-- phone held (sync_state marks.account, the last one signed in); marks not yet sent stay NULL
UPDATE visited  SET account = (marks.account) WHERE dirty = 0 OR removed = 1;
UPDATE wishlist SET account = (marks.account) WHERE dirty = 0 OR removed = 1;
UPDATE reports  SET account = (marks.account);
INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT sync_id, NULL FROM marks_aside;
```

The rules the store and the outbox keep:

- A report is written with the syncId of the account signed in (the outbox's `account()`); a mark or
  removal with `sync_state marks.account`, which is the signed-in account from its sign-in on. A row of no
  account (from before the rule) is claimed by the next account: `claimMarks` when the marks job adopts the
  rows, `claimReports` when the outbox sends.
- The outbox sends and withdraws only the signed-in account's reports (`dueReports(now, n, account)`,
  `listReports({ account })`), stops if the account changes during a run, and takes a 404 to a withdrawal
  as "nothing to withdraw" only when the account did not change while the request was out.
- Another account signing in moves every row of the previous owner to the shelf, sent or not, removals
  too (`setAsideMarks`), and notes it in `accounts_aside`; its own rows come back as they were, to be sent
  again (`restoreAsideMarks`). Reports stay in `reports` and are simply not listed or sent for anyone else.
- My reports lists the signed-in account's reports, or signed out the last account's
  (`listReports({ account: null })`); Your places shows the rows in `visited` and `wishlist`, which are
  only the owner's and rows of no account.
- Housekeeping (`pruneAside`, at start and on every run of the marks job): an account other than the owner
  with rows on the phone is noted in `accounts_aside` the first time it is seen; after 90 days
  (`ASIDE_MAX_AGE_MS`) its shelf and its reports are deleted from the phone, except removals still waiting to be sent
  (photos, comments and places in state `removing`, visit removals on the shelf), which stay for the account (I-79).
- Deleting the account leaves the other accounts' shelves alone; with "keep my marks" its live rows lose
  their account and join the next account, as the person chose.
- The visit logs kept for later (since 0.6.1, review 4, A3) are settings `reports.draft.<placeId>@<syncId>` holding the
  account too: only that account's are listed, opened or sent (signed out, the last account's); `pruneAside` counts an
  account's drafts with its rows and empties them after 90 days (the start-up sweep then deletes their photo files); deleting
  the account deletes them and their files. Drafts of 0.6.0 (`reports.draft.<placeId>`, no account) are given at start to the
  account in `marks.account`, or with none to the next account that signs in.

## 7. Reconciliation after a places update

**D-DATA-18 (REQ-05, REQ-09).** Nothing the person made is ever deleted by an update. The algorithm
runs before the new database becomes active (section 11.3), at first start, and at any start where
`settings['data.reconciled']` differs from the active data version. It is idempotent. It lives in
`core/src/data/reconcile.ts` against the two store interfaces in section 8 and never touches `reports`,
`outbox`, `alert_history` or `community_status` (reports describe the place as the person saw it; the
server accepts a report for an id it no longer lists, which `api.md` guarantees). The card of a place lists what the person logged there under an
id it had before as well, through `place_links` (`listReports`, `listMyPhotos` and `listMyComments` with a
`placeId`; a link that waits for a yes does not count). What the server holds follows with `rocks-server move-places`.

### 7.1 Constants

| Name | Value | Reason |
|---|---|---|
| `SAME_PLACE_MAX_M` | 30 | A different name within 30 m is a rename in place. |
| `SAME_NAME_MAX_M` | 2000 | The same name up to 2 km away is a corrected position. |
| `CANDIDATE_RADIUS_M` | 150 | Search radius for a replacement. |

In the prototype a Charm Bracelet stop whose id now meant a stop 186 m away was wrongly accepted by a
300 m rule and correctly rejected by 30 m.

### 7.2 Algorithm

```
reconcile(places, user, ctx = { dataVersion, now }):
  tracked = user.listTracked()          // distinct place_id over visited (removed=0), wishlist (removed=0) and
                                        // orphans; snapshot from visited, else wishlist, else orphans
  for each chunk of at most 500 ids:
      found = places.byIds(chunk)       // Map id -> row
      missingIds = chunk not in found;  aliasOf = places.aliases(missingIds)
  for t in tracked:
      row = found.get(t.id)
      if row:
          d = distanceM(t.snap, row)
          if (fold(t.snap.name) == fold(row.name) and d <= 2000) or d <= 30:   verdict SAME
          else verdict REUSED
      else verdict REMOVED
      if SAME:
          if an orphans row exists for t.id: delete it                        (summary.resolved++)
          if the snapshot differs from the row (name, layer key, lat5, lon5): update snap_* in visited and
              wishlist for t.id without changing dirty                         (summary.refreshed++)
          continue
      // REMOVED or REUSED: never attach the person's data to the row that now carries this id
      a = aliasOf.get(t.id)
      if a and places.byIds([a]) finds it:  relink(t, a, how='alias', needsConfirm=0)
      else:
          cands = places.within(t.snap position, 150 m, limit 200)
                    .filter(r => r.id != t.id and fold(r.name) == fold(t.snap.name))
                    .sort by distM, then n
          if cands.length == 1: relink(t, cands[0].id, how='auto', needsConfirm=0)
          else if cands.length >= 2: relink(t, cands[0].id, how='auto', needsConfirm=1)
          else: upsert orphans(place_id, reason = REUSED ? 'reused' : 'removed',
                    since_data_version = existing since or ctx.dataVersion, candidate_id = null,
                    snapshot, dismissed unchanged, at = now)             (summary.orphaned++)
  user.setSetting('data.reconciled', ctx.dataVersion)
```

`relink(t, newId, how, needsConfirm)` is one transaction (`BEGIN` ... `COMMIT`):

```
for table in (visited, wishlist):
   old = SELECT * FROM table WHERE place_id = oldId AND removed = 0
   if old:
      existing = SELECT * FROM table WHERE place_id = newId AND removed = 0
      if existing:  keep the earlier date (visited_on or added_on) on the existing row, dirty = 1, updated_at = now
      else:         INSERT OR REPLACE the old row's data under newId with snapshot of the new place,
                    updated_at = now, dirty = 1, removed = 0
      UPDATE table SET removed = 1, dirty = 1, updated_at = now WHERE place_id = oldId     // tombstone
INSERT OR REPLACE INTO place_links(old_id, new_id, how, needs_confirm, data_version, at)
DELETE FROM orphans WHERE place_id = oldId
DELETE FROM community_status WHERE place_id IN (oldId, newId)
```

`summary` = `{ same, refreshed, relinked, needsConfirm, orphaned, resolved }`, returned to the app for one
plain notice ("3 saved places changed"). Wording is `ux.md`'s.

### 7.3 What the person sees and can do with an orphan

An orphan is simply an id that is not in the places database, so it never appears as a pin and never
reaches the alert engine. It stays in "No longer on the map" in the visited and wishlist lists, from its
snapshot, and in exports. Operations (all in `UserStore`): `dismissOrphan(id)` sets `dismissed 1`
("Keep", the row remains and is hidden from the notice, never from the lists); `relinkManual(oldId,
newId)` runs `relink(... 'manual')` ("Relink", the person picks a nearby place); "Find it" is only the
map opened at the snapshot position. `confirmLink(oldId)` sets `needs_confirm 0, how 'confirmed'`;
rejecting a link runs `relinkManual` to another place or restores nothing (the person can mark again).
If a removed id returns in a later release, the next reconcile reaches `SAME` and deletes its orphan row.
Nothing is deleted after any number of updates.

### 7.4 Scenarios (each is a named test; integration scenarios use fixtures v1 to v2)

| Id | Setup | Expected |
|---|---|---|
| RC-01 | id present, unchanged | no change |
| RC-02 | `moved20`: same name, 20 m | SAME; snapshot position refreshed |
| RC-03 | `moved200`: same name, 200 m | SAME; refreshed |
| RC-04 | `renamed`: name differs, 0 m | SAME; snapshot name refreshed |
| RC-05 | `reusedId`: the id now names another stop 190 m away (different name); the original stop is added under a new id at its old position | REUSED; one same-name candidate within 150 m; relinked `auto` to `reusedOriginal` |
| RC-06 | as RC-05 with no original | REUSED; orphan, reason `reused` |
| RC-07 | `removedAlone` | orphan, reason `removed`, no candidate |
| RC-08 | `removedTwin` | relink `auto` to the twin in the other layer |
| RC-09 | `removedTwoCandidates` | relink `auto` to the nearer, `needs_confirm 1` |
| RC-10 | `layerMoved`, alias present | relink `alias` |
| RC-11 | an orphan whose id returns (install v1 after v2) | orphan row deleted |
| RC-12 | old id and new id both visited | one visited row under the new id with the earlier date; old id tombstoned |
| RC-13 | place added | nothing happens |
| RC-14 | a queued report on a removed id | the report row is unchanged |
| RC-15 | run twice | the second run changes nothing |
| RC-16 | 1,300 tracked ids | queries use chunks of 500 or fewer |

(The unit test for RC-05 also places the original 190 m away, outside the 150 m radius, and expects an
orphan with reason `reused`.)

## 8. Storage adapter interfaces

### 8.1 The SQL port

**D-DATA-19 (REQ-05, REQ-15).** One small port, two implementations (native plugin, sqlite-wasm), plus a
Node implementation for tests that is the wasm one loaded from `dist/node.mjs`. `core/src/data/ports.ts`:

```ts
export type SqlValue = string | number | null;
export type Row = Record<string, string | number | null>;

export interface SqlTx {
  all<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;          // exactly one statement, no parameters (DDL, PRAGMA)
}
export interface SqlDb extends SqlTx {
  transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>;   // BEGIN, COMMIT, or ROLLBACK if fn throws
  close(): Promise<void>;
}
```

Rules: calls made on `SqlDb` while a transaction is open wait for it (a promise queue), so code inside
`fn` must use `tx`, not the outer object. `all` returns at most 5,000 rows (the adapter throws
`RowLimit` above it, so a missing `LIMIT` is a test failure, not a slow screen). There is no
`lastInsertRowid` (nothing uses it).

### 8.2 PlacesStore (read-only)

```ts
export interface PlaceRow { n: number; id: string; layer: number; tier: 1 | 2; access: 0 | 1 | 2 | 3;
  approx: 0 | 1 | null; photos: number; lat5: number; lon5: number; name: string;
  kind: string | null; grade: string | null; place: string | null; seen: string | null }
export interface NearRow extends PlaceRow { distM: number }
export interface Box { la0: number; la1: number; lo0: number; lo1: number }
export interface PlaceFilter { layers?: readonly number[]; tier1Only?: boolean; access?: readonly (0|1|2|3)[] }
// layers omitted = all; an empty array = nothing (no query is run); access omitted = all four

export interface PlacesStore {
  readonly info: PlacesInfo;                                  // meta + layers, read once at open
  box(box: Box, f: PlaceFilter, limit: number): Promise<{ rows: PlaceRow[]; truncated: boolean }>;   // limit <= 5000
  countBox(box: Box, f: PlaceFilter): Promise<number>;
  nearest(c: { lat5: number; lon5: number }, n: number, f: PlaceFilter,
          o?: { clip?: Box; skipN?: ReadonlySet<number>; maxRadiusM?: number }): Promise<NearRow[]>;   // n <= 500
  within(c: { lat5: number; lon5: number }, radiusM: number, limit: number): Promise<NearRow[]>;        // unfiltered, limit <= 500
  byNumbers(ns: readonly number[]): Promise<PlaceRow[]>;      // chunks of 500; order not guaranteed
  byIds(ids: readonly string[]): Promise<PlaceRow[]>;         // chunks of 500
  numbersForIds(ids: readonly string[]): Promise<Map<string, number>>;
  byNumber(n: number): Promise<PlaceRow | null>;              // added in M1: one place (a pin or list row)
  byId(id: string): Promise<PlaceRow | null>;                 // added in M1: one place (a link or a saved id)
  namesForNumbers(ns: readonly number[]): Promise<Map<number, string>>;  // added in M1: DOM pin labels; chunks of 500
  card(n: number): Promise<PlaceCard | null>;
  search(q: SearchRequest): Promise<SearchResult>;            // section 13
  countSearch(q: SearchRequest): Promise<number>;
  aliases(oldIds: readonly string[]): Promise<Map<string, string>>;
  close(): Promise<void>;
}
```

SQL, all with bound parameters. `PIN` is `p.n, p.id, p.layer, p.tier, p.access, p.approx, p.photos,
p.lat5, p.lon5, p.name, p.kind, p.grade, p.place, p.seen`. `<flt>` is the filter fragment of 1.6.

| Function | SQL | Row limit |
|---|---|---|
| `info` | `SELECT key, value FROM meta`; `SELECT * FROM layers ORDER BY idx` | 40 and 100 rows |
| `box` | the box query of 1.6 with `LIMIT limit+1`; `truncated` if more than `limit` came back | 5,000 |
| `countBox` | `SELECT COUNT(*) AS c FROM places p WHERE <cell ranges> AND <box> AND <flt>` | 1 |
| `nearest` | the loop of 1.6 | 500 (1,000 with `skipN`) |
| `within` | `nearest`'s box step for the radius, then `distM <= radiusM` in JavaScript | 500 |
| `byNumbers` | `SELECT PIN FROM places p WHERE p.n IN (?, ?, ...)` | 500 per statement |
| `byIds` | `SELECT PIN FROM places p WHERE p.id IN (?, ?, ...)` | 500 per statement |
| `numbersForIds` | `SELECT id, n FROM places WHERE id IN (?, ...)` | 500 per statement |
| `byNumber` (added in M1) | `byNumbers([n])`: `SELECT PIN FROM places p WHERE p.n IN (?) LIMIT 500`; the first row or null | 1 |
| `byId` (added in M1) | `byIds([id])`: `SELECT PIN FROM places p WHERE p.id IN (?) LIMIT 500`; the first row or null | 1 |
| `namesForNumbers` (added in M1) | `SELECT n, name FROM places WHERE n IN (?, ...) LIMIT 500`, duplicates removed first | 500 per statement |
| `card` | `SELECT PIN, d.group_name, d.artist, d.author, d.region, d.year, d.about, d.note, d.url, d.grid, d.wikidata, d.src, d.seen_by, d.item_count FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE p.n = ?`; then `SELECT pos, src, page, licence, artist, title, date FROM photos WHERE n = ? ORDER BY pos` | 1 and at most 4 |
| `aliases` | `SELECT old_id, id FROM id_aliases WHERE old_id IN (?, ...)` | 500 per statement |

`PlacesInfo` = `{ dataVersion, dataDate, contentHash, schemaVersion, photoBase, layers: LayerRow[] }`.
Opening a places store runs the self-check of 11.6.

### 8.3 UserStore (read and write)

```ts
export interface UserStore {
  // visited and wishlist (same shapes; shown for visited)
  visitedIds(): Promise<Set<string>>;                    // SELECT place_id FROM visited WHERE removed = 0 (<= 20,000 rows)
  visitedPage(limit: number, offset: number): Promise<VisitedRow[]>;   // ORDER BY visited_on DESC, place_id; limit <= 500
  setVisited(snap: PlaceSnap, on: string, source: string, now: number): Promise<void>;   // INSERT OR REPLACE
  clearVisited(placeId: string, now: number): Promise<void>;          // UPDATE ... SET removed = 1, dirty = 1
  dirtyVisited(limit: number): Promise<VisitedRow[]>;    // WHERE dirty = 1, limit <= 200
  markVisitedPushed(placeIds: readonly string[], upTo: number): Promise<void>;   // dirty = 0 WHERE updated_at <= ?; then DELETE clean tombstones
  applyRemoteVisited(rows: readonly VisitedRow[]): Promise<void>;     // INSERT OR REPLACE where remote updated_at is newer; dirty = 0
  /* wishlistIds, wishlistPage, setWishlist, clearWishlist, dirtyWishlist, markWishlistPushed, applyRemoteWishlist likewise */

  // reports and outbox
  insertReport(r: NewReportRow): Promise<void>;
  getReport(clientId: string): Promise<ReportRow | null>;
  listReports(o: { placeId?: string; states?: readonly string[]; limit: number }): Promise<ReportRow[]>;   // limit <= 500, newest first
  dueReports(now: number, limit: number): Promise<ReportRow[]>;       // state = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at; limit <= 20
  updateReport(clientId: string, patch: Partial<Pick<ReportRow, 'state' | 'body' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'sentAt' | 'serverId'>>, now: number): Promise<void>;
  deleteReport(clientId: string): Promise<void>;                      // drafts and withdrawn only; the caller checks
  insertOutbox(o: NewOutboxRow): Promise<void>; dueOutbox(now: number, limit: number): Promise<OutboxRow[]>; updateOutbox(...): Promise<void>;

  // community status cache
  getStatus(placeIds: readonly string[]): Promise<Map<string, { body: string; fetchedAt: number }>>;   // chunks of 500
  putStatus(rows: readonly { placeId: string; body: string; fetchedAt: number }[]): Promise<void>;     // INSERT OR REPLACE in one transaction
  pruneStatus(maxRows: number): Promise<void>;                        // DELETE oldest beyond maxRows

  // sync cursors and settings
  getSync(key: string): Promise<string | null>; setSync(key: string, value: string): Promise<void>;
  getSetting(key: string): Promise<string | null>; setSetting(key: string, value: string): Promise<void>;
  settingsWithPrefix(prefix: string): Promise<Record<string, string>>;   // WHERE key >= ? AND key < ?  (prefix, prefix + U+FFFF)

  // alert history
  appendAlertEvents(rows: readonly AlertEventRow[]): Promise<number>;    // INSERT OR IGNORE, one transaction, <= 200 rows; returns inserted count
  alertEventsFor(placeId: string, limit: number): Promise<AlertEventRow[]>;
  recentAlertEvents(limit: number): Promise<AlertEventRow[]>;            // limit <= 500
  pruneAlertEvents(olderThan: number): Promise<void>;                    // default 180 days

  // reconciliation (section 7)
  listTracked(limit: number, offset: number): Promise<TrackedPlace[]>;
  refreshSnapshot(placeId: string, snap: PlaceSnap): Promise<void>;
  relink(oldId: string, newId: string, newSnap: PlaceSnap, how: string, needsConfirm: boolean, dataVersion: string, now: number): Promise<void>;
  upsertOrphan(o: OrphanRow): Promise<void>; deleteOrphan(placeId: string): Promise<void>;
  listOrphans(o: { includeDismissed: boolean }): Promise<OrphanRow[]>; dismissOrphan(placeId: string): Promise<void>;
  listLinks(limit: number): Promise<LinkRow[]>; confirmLink(oldId: string): Promise<void>;

  // export for REQ-14 ("a copy of my data")
  exportAll(): Promise<{ visited: VisitedRow[]; wishlist: WishRow[]; reports: ReportRow[]; settings: Record<string, string> }>;
  close(): Promise<void>;
}
```

Every `UserStore` write that touches more than one row runs inside `db.transaction`. `exportAll` pages
internally in chunks of 500. Row types mirror the CREATE statements, with camelCase names.

### 8.4 Factory

```ts
export interface StorageFactory {
  openPlaces(active: ActiveState): Promise<PlacesStore>;      // read-only
  openUser(): Promise<UserStore>;                             // runs migrations
  readonly kind: 'native' | 'web';
  readonly userDbPersistent: boolean;                         // false: private window with no IndexedDB
}
```

`createStorage(env)` picks the implementation: `Capacitor.isNativePlatform()` gives the native one. The
Nuxt app provides it; the choice and wiring belong to `architecture.md`.

## 9. Rules that keep the SQLite plugin safe

**D-DATA-20 (REQ-05, REQ-15).** Evidence: `../research/toolchain.md` problem 3 (two statements in one
`execute` followed by `query` returned no rows and no error on Android), `../research/offline-map-and-db.md`
4.1 (issue 670: `ON CONFLICT` and CTEs are mangled by the plugin's statement parser; issue 602: result
serialisation is slow; connections survive a WebView reload; all calls share one thread). The native
adapter obeys, and a **fake plugin in the app unit tests enforces**, these rules:

| # | Rule |
|---|---|
| 1 | One statement per call. No `;` inside a call. `exec` is for DDL and `PRAGMA`; `run` for writes; `all` for reads. |
| 2 | Every value is a bound parameter. The only text built into SQL are lists of integers checked with `Number.isInteger` (layer indexes, cell ranges) and fixed fragments from the adapter. Never a string from outside. |
| 3 | No `RETURNING` (also absent on SQLite before 3.35). No `ON CONFLICT`, no `UPSERT`, no CTE (`WITH`). Use `INSERT OR REPLACE`, `INSERT OR IGNORE`, or `UPDATE` then `INSERT` in a transaction. |
| 4 | No SQL comments and no trailing `;` in executed text (the examples in this document have comments for readers; the adapter strips them at build time). |
| 5 | `run` is always called with the plugin's transaction flag `false`; transactions use `beginTransaction`, `commitTransaction`, `rollbackTransaction`, serialised by one promise queue so a second caller waits rather than fails. |
| 6 | At most 500 bound parameters in a statement (the oldest engine's default is 999; boxes use at most 261). |
| 7 | Every `SELECT` that can return more than a few rows has a `LIMIT`; the adapter rejects results over 5,000 rows. A result with `values` undefined is an empty result. |
| 8 | Before `createConnection`, call `checkConnectionsConsistency()` and ignore its error: after a WebView reload the native side still holds the connection and `createConnection` would fail with "already exists". |
| 9 | Places: `createConnection(name, false, 'no-encryption', 1, true)` (read-only); never a transaction on it. User: `createConnection('me', false, 'no-encryption', 1, false)`. Encryption off (`androidIsEncryption` stays off: open issue 721 is an ANR at start). |
| 10 | The user database never uses `lastInsertRowid`, booleans, or REAL for keys. Epoch milliseconds are integers. |
| 11 | `LIKE` is not used for user text; `instr()` is (so `%` and `_` are plain). |
| 12 | A `null` parameter binds NULL (verified by an emulator test; if it fails the adapter must rewrite the statement with `IS NULL`). |

## 10. The browser implementation

**D-DATA-21 (REQ-05, REQ-15).** The browser build and the Playwright tests use `@sqlite.org/sqlite-wasm`
on the main thread, in memory, with no cross-origin isolation headers (measured: works with plain
static hosting). It exposes the same `SqlDb`.

| Part | Rule |
|---|---|
| Open | `new sqlite3.oo1.DB(':memory:', 'c')`. For the places file: `sqlite3_deserialize` of the unzipped bytes (copied into a plain `Uint8Array` first; a Node `Buffer` is refused), then `PRAGMA query_only = 1` and a `select count(*) from sqlite_master` (deserialise accepts garbage). |
| Files | The installer keeps the downloaded `.gz` bytes in IndexedDB database `ir-data`, version 1, object store `files`, keys `places:<v>`, `points:<v>`, `active`. Each start gunzips (`DecompressionStream('gzip')`, or `fflate.gunzipSync` where it is missing), checks `sha256` with `crypto.subtle.digest` (21 ms for 30 MB measured) and deserialises. Peak memory is about 100 MB (research). |
| User database persistence | The user database is also in memory. After every committed transaction, and after each autocommit `run`, the adapter schedules **one** persist: `sqlite3_js_db_export` of the whole database (a few hundred KB) written to IndexedDB `ir-data`, store `files`, key `me-db`, replacing the old value. Persists are serialised and coalesced: while one is running a further request sets a flag and one more runs after it. `db.flush()` resolves when nothing is pending; the test seam `window.__IR_TEST__.flushDb()` calls it; `pagehide` calls it without waiting. On start the bytes are read and deserialised, then migrations run. The database therefore survives `page.reload()` and a browser restart. |
| Two tabs | `navigator.locks.request('ir-me-db', { ifAvailable: true })` is held for the page's life. A second tab opens the stored copy read-write in memory but never persists, and reports `userDbPersistent: false`. |
| No IndexedDB (private window) | Everything works for the session; nothing persists; `userDbPersistent` is `false`; the places data is fetched again each visit. |
| Installer | `WebInstaller` implements section 11.1 with `fetch`, no resume (an interrupted download starts again), the same verification, and an `active` pointer in IndexedDB. |
| Node unit tests | The same adapter loads `node_modules/@sqlite.org/sqlite-wasm/dist/node.mjs` by absolute file URL (cwd `mobile/`), in memory only. |

## 11. First start and the update flow

### 11.1 Native or WebView

**D-DATA-22 (REQ-05).** Choice: **our own native install method in a small local plugin `ir-data`
(`mobile/plugins/ir-data`)**, not the SQLite plugin's `getFromHTTPRequest` or `copyFromAssets`. Reasons,
from the research (`../research/offline-map-and-db.md` 4.1 and 5.1):

- `getFromHTTPRequest` takes only `.db` or `.zip`, has no checksum, no resume, no progress and no
  headers, and moves the unzipped file into the live databases folder before anything can check it. A
  verified, resumable, atomic update cannot be built on it, and checking a 39 MB file from JavaScript
  would push it over the bridge.
- `copyFromAssets` has no checksum and reads only `.db` and `.zip`, so the bundled snapshot would take a
  different, unverified path from an update.
- `@capacitor/file-transfer` 2.0.7 asks for storage permissions before every download on Android below
  11 even into private storage, and cannot resume.
- A native step uses `HttpURLConnection` (no WebView CORS or mixed-content rules, so a test server on
  `http://10.0.2.2` works with a debug network config), `MessageDigest` while streaming,
  `GZIPInputStream` to disk, and the platform's own SQLite to check the result, which also proves the
  file opens on the lowest engine.

What runs where:

| Native (`ir-data`, Kotlin) | WebView (`core` and the app) |
|---|---|
| network state (`connected`, `metered`), free space | reading and validating `manifest.json`; compatibility rules (section 3); the update state machine; schedule and settings |
| fetching the manifest text | reconciliation (it needs the stores) |
| download, resume, SHA-256, gunzip, file moves | opening connections through the SQLite plugin |
| platform-SQLite check of the staged file, points header check | the `active.json` content (composed in TypeScript) |
| atomic write of `active.json`, cleanup | progress display, error words |

`DataInstaller` is the port; `NativeInstaller` and `WebInstaller` implement it:

```ts
export interface DataInstaller {
  readonly kind: 'native' | 'web';
  network(): Promise<{ connected: boolean; metered: boolean }>;
  freeSpace(): Promise<number>;                                              // bytes; web: Infinity
  fetchManifest(url: string): Promise<{ status: number; text: string }>;     // never throws on HTTP status
  readActive(): Promise<ActiveState | null>;
  stage(req: StageRequest, onProgress: (p: StageProgress) => void): Promise<void>;   // throws InstallError
  promote(v: PromoteRequest): Promise<void>;                                 // staged files to their live names; not yet active
  writeActive(next: ActiveState): Promise<void>;                             // atomic pointer swap
  cleanup(keep: { dbNames: string[]; pointsFiles: string[] }): Promise<{ removed: string[] }>;
  cancel(requestId: string): Promise<void>;
  readPoints(a: ActiveState): Promise<ArrayBuffer>;                          // the whole points file
}
export interface StageRequest { requestId: string; manifest: Manifest;
  source: { kind: 'network'; baseUrl: string } | { kind: 'asset'; dir: string } }   // dir: 'public/data/snapshot'
export interface StageProgress { requestId: string; phase: 'download' | 'verify' | 'unpack' | 'check';
  file: 'db' | 'points'; done: number; total: number }       // at most 5 per second
export type InstallErrorCode = 'offline' | 'timeout' | 'http' | 'size' | 'hash-gzip' | 'hash-raw' | 'no-space'
  | 'db-invalid' | 'points-invalid' | 'cancelled' | 'io';
```

### 11.2 File locations on Android

**D-DATA-23 (REQ-05, REQ-14).** `<nb>` is `Context.getNoBackupFilesDir()` (always outside backup,
verified in the Android backup documentation, https://developer.android.com/identity/data/autobackup,
read 8 December 2026). `<db>` is `Context.getDatabasePath("")` (`/data/data/<id>/databases/`).

| Path | Content |
|---|---|
| APK asset `public/data/snapshot/` | `manifest.json`, `places-<v>.db.gz`, `places-<v>.pts.gz` (the bundled release; the same files are static files in the browser build) |
| `<nb>/data/active.json` | the pointer (below). Read by the app and by the alert code. Written atomically. |
| `<nb>/data/points/places-<v>.pts` | the live points file |
| `<db>/places_<v'>SQLite.db` | the live places database, where `v'` is `dataVersion` with every character outside `[0-9a-z]` replaced by `_` (for example `places_2026_11_30_0_286e0343SQLite.db`). The plugin's connection name is `places_<v'>`. |
| `<nb>/data/staging/` | partial and verified-but-not-live files: `<file>.gz.part`, `<file>.gz.part.json` (`{ url, validator, bytes }`), `<raw>.tmp`, `<raw>` |
| `<db>/meSQLite.db` | the user database (connection `me`) |

`active.json`:

```json
{
  "format": 1,
  "current":  { "dataVersion": "2026-11-30.0.286e0343", "dataDate": "2026-11-30", "revision": 0,
                "contentHash": "<64 hex>", "schemaVersion": 1, "pointsFormat": 1, "foldVersion": 1,
                "dbName": "places_2026_11_30_0_286e0343", "pointsFile": "points/places-2026-11-30.0.286e0343.pts",
                "photoBase": "https://edwh.github.io/interesting-rocks/", "places": 119573,
                "installedAt": 1796713200000, "source": "asset" },
  "previous": null,
  "healthyStarts": 0
}
```

`previous` has the same shape or is null. `source` is `asset` or `network`. The alert code reads
`current.dbName` and `current.pointsFile` each time it wakes (a pointer re-read costs a small file read);
it must not cache them across a `dataChanged` call.

### 11.3 First start

**D-DATA-24 (REQ-05, REQ-03).** At every cold start, before the map shows, `ensureData()` runs:

```
a = installer.readActive()
if a is null                                               -> install from asset (progress screen, blocking)
else if a.current is not supported (schemaVersion not in SUPPORTED_SCHEMAS, pointsFormat, foldVersion)
                                                           -> install from asset (progress screen, blocking)
else if newer(bundledManifest, a.current)                  -> install from asset (in the background, as an update)
else self-check(a.current); on failure -> rollback (11.6)
```

`newer(x, y)`: compare `dataDate`, then `revision` (integers); equal tuples are not newer, whatever the
hash. The bundled manifest is read from the asset folder. "Install from asset" is the update machine of
11.4 with the source `asset`: stage (gunzip straight from the APK's asset stream, no copy of the `.gz`),
promote, reconcile (a restored backup may already hold data), activate. It needs free space of the sum of
both unzipped sizes plus 16 MB (about 60 MB). If the install fails the person sees a blocking error with
Try again; there is no data to fall back on. Typical time: a few seconds (the unzip of 39 MB plus a
`quick_check`).

### 11.4 The update state machine

**D-DATA-25 (REQ-05).** `core/src/data/updater.ts`, a pure state machine over a `DataInstaller`, a
clock, the settings and the stores, so every transition runs in a unit test with fakes.

States: `Idle`, `NoSource`, `Checking`, `UpToDate`, `Available`, `Incompatible`, `Staging`,
`Reconciling`, `Switching`, `Cleaning`, `Failed`.

| From | Event | Guard | Action | To |
|---|---|---|---|---|
| Idle | `check` (cold start after `ensureData`; resume after 24 h or more; user "Check now") | no base URL | none | NoSource |
| Idle | `check` | connected, and (user asked or `now - data.lastCheckAt >= 24 h`) | `fetchManifest(baseUrl + "manifest.json")`; set `data.lastCheckAt` | Checking |
| Idle | `check` | offline or checked less than 24 h ago | none (a manual check offline says so) | Idle |
| Checking | manifest ok, rules 1 to 3 fail | | remember the reason | Incompatible |
| Checking | HTTP status not 200, timeout, bad JSON | | remember `check-failed` | Failed |
| Checking | rule 4: not newer | | | UpToDate |
| Checking | available | | | Available |
| Available | `download` by the user | | | Staging |
| Available | on entry | `data.autoDownload == 'unmetered'` and `!metered` and no unexpired `data.failure` for this version | | Staging |
| Staging | on entry | free space too small | `Failed(no-space)` | Failed |
| Staging | `installer.stage` resolves | | | Reconciling |
| Staging | `stage` throws | | classify (11.5), keep partial files if resumable | Failed |
| Staging | network becomes metered and the download was automatic | | `cancel`; keep partials | Available |
| Staging, Reconciling | `cancel` | | `cancel`; discard staging | Idle |
| Reconciling | on entry | | `promote`; open the staged database read-only; `reconcile`; close it | Reconciling |
| Reconciling | reconcile succeeds | | | Switching |
| Reconciling | any error | | remove the promoted files; the old data stays active | Failed |
| Switching | on entry | | `writeActive({ current: new, previous: old, healthyStarts: 0 })`; `places.reopen`; run the self-check | Switching |
| Switching | self-check fails | | `rollback()` (11.6), record `data.failure` | Failed |
| Switching | ok | | emit `dataChanged(newVersion)` (stores reload, worker rebuilds, alert code re-reads `active.json`) | Cleaning |
| Cleaning | on entry | | `cleanup` keeping `current` and `previous` only | Idle |
| UpToDate, Incompatible, Failed | after 5 seconds of nothing, or on a new `check` | | | Idle (the last result stays readable) |

Invariants:

1. `active.json` always names a complete, verified pair; it is written only by `writeActive`, after
   reconcile.
2. The installer never writes the user database. Reconcile writes it in many small transactions, each
   safe to repeat.
3. One install at a time (a lock in the updater).
4. The previous data is kept until the next cold start in which the current data passes the self-check
   (`healthyStarts` goes 0 to 1 and `cleanup` then drops `previous`).
5. Switching is immediate: it takes well under a second and the app shows a short "Map data updated"
   notice (`ux.md`); there is no "apply at next start" mode.
   The bundled places of an updated app are put in the same way, at start; when that fails they are tried again each time the
   app comes back to the screen, not only at the next start, because with exploring on the process can live for days (seen on
   28 December 2026). Too little room on the phone is told once (`data.failed_no_space`).

**When it may download (D-DATA-26).** The check is automatic at cold start and after resuming from the
background if 24 hours have passed; there is no background job (no WorkManager, no extra permission).
The download starts by itself only if `data.autoDownload` is `unmetered` (the default) and the network is
not metered (`ConnectivityManager.isActiveNetworkMetered()`, read by `ir-data`). Otherwise the state is
`Available` and the person is offered the download with its size ("12.5 MB"). "Check now" and
"Download" in Settings work on any connection. A person who chooses `ask` is never downloaded to
automatically. Progress events drive a determinate bar (bytes of the current file, then verify, unpack).

### 11.5 Native stage and promote

`stage` does, per file (database first, then points). It verifies before anything is live:

1. Free space at least the sum of the four sizes plus 16 MB (asset source: the unzipped sizes plus 16 MB).
2. Obtain the gzip bytes: from the APK asset stream, or over HTTP into `staging/<file>.gz.part` with
   connect timeout 15 s and read timeout 30 s. If a `.part` and its `.part.json` exist, send
   `Range: bytes=<size>-` and `If-Range: <validator>` (the ETag or Last-Modified saved with the part);
   `206` appends; `200` restarts from zero; `416` deletes the part and restarts once; any other status is
   an error. The SHA-256 is computed while writing (an existing part is hashed first).
3. At the end the length must equal `gzipBytes` (else `size`) and the hash `gzipSha256` (else
   `hash-gzip`, the part is deleted).
4. `GZIPInputStream` to `<raw>.tmp` while hashing; the length must equal `bytes` and the hash `sha256`
   (else `hash-raw`); rename to `<raw>`.
5. **Check** (`check` phase), database: open `<raw>` read-only with the platform's `SQLiteDatabase`; need
   `PRAGMA application_id = 1230130003`, `PRAGMA user_version = schemaVersion`, `PRAGMA quick_check = ok`,
   `meta.content_hash = manifest.contentHash`, `count(*) of places = counts.places`. Points: magic,
   `formatVersion`, `fileBytes`, `recordCount = points.records`, `contentHash16 = first 16 bytes of
   contentHash`. Failures are `db-invalid` or `points-invalid` with a detail string.

`promote` renames `staging/<db raw>` to `<db>/places_<v'>SQLite.db` and the points file to
`<nb>/data/points/places-<v>.pts` (same filesystem, so the renames are atomic). If the target database
name is the active one it is refused unless `force` is set (used only to repair a corrupt active file).
`cleanup(keep)` deletes, inside `<db>`, only names matching `^places_[0-9a-z_]+SQLite\.db(-journal|-wal|-shm)?$`
that are not kept; every file in `points/` and `staging/` that is not kept. It never touches
`meSQLite.db`.

**Every failure case (D-DATA-27):**

| Case | Code | Handling |
|---|---|---|
| No network, DNS failure | `offline` | check: silent unless user-initiated; stage: keep partial, state Failed, retry on next check |
| Timeout, connection reset mid-download | `timeout` / `io` | keep the partial; resume next time |
| HTTP 404 on a data file | `http` (404) | delete the partial; the manifest is stale; `data.failure` 24 h backoff |
| HTTP 5xx, 429 | `http` | keep partial; backoff |
| HTTP 200 where a range was asked | | restart from zero (not an error) |
| HTTP 416 | | delete the part, restart once |
| Short or long file | `size` | delete the part; counts as an attempt |
| gzip hash differs | `hash-gzip` | delete the part; attempt counted |
| Corrupt gzip stream or unzipped hash differs | `hash-raw` | delete the staged files; attempt counted |
| Database fails the check | `db-invalid` | delete staged files; attempt counted; the detail goes to the log |
| Points file fails the check | `points-invalid` | same |
| Not enough space | `no-space` | nothing written; the person is told how much is needed |
| User cancels | `cancelled` | keep resumable partials |
| Manifest not JSON or fails validation | check failure | `Failed(check-failed)`; nothing downloaded |
| Manifest older than the installed data | | `UpToDate` |
| `minAppVersion` too high, unknown schema, points or fold version | | `Incompatible`; the installed data keeps working |
| Reconcile throws | | promoted files removed; the old data stays active; `Failed(reconcile)` |
| New data fails the self-check after the switch | | rollback to `previous` |
| App killed at any step | | next start: `active.json` is whole or the old one (the rename is atomic); stray files are removed by `cleanup`; partials resume |

An automatic download that fails three times for the same version waits: `data.failure` holds
`{ dataVersion, count, nextAutoAt }` with waits of 1 hour, 6 hours, 24 hours. A manual download ignores
the wait. The failure is shown in Settings with the code; no alert is raised.

### 11.6 Self-check and rollback

`self-check(current)` (cheap, every cold start and after every switch): open the places connection; the
`meta` keys marked with a star in 1.7 equal the app's constants; `meta.content_hash` equals
`current.contentHash`; `meta.place_count` equals `current.places`; `SELECT n FROM places LIMIT 1` returns
a row; the points file's header (read through `readPoints`) validates and its `contentHash16` matches.
The first start after a switch with success sets `healthyStarts` to 1 and calls `cleanup`.

`rollback()`: if `previous` exists and passes the self-check, `writeActive({ current: previous,
previous: null })`, record `data.failure` for the bad version, emit `dataChanged`. Otherwise the app
installs the bundled snapshot (11.3). Because `data.reconciled` then differs from the active version,
the next reconcile runs against the older data, and orphans or links are re-evaluated (idempotent).

### 11.7 Backup

**D-DATA-28 (REQ-14).** The Android project's `res/xml/backup_rules.xml` (for `android:fullBackupContent`,
Android 11 and lower) and `res/xml/data_extraction_rules.xml` (for `android:dataExtractionRules`, Android
12 and higher, in both `<cloud-backup>` and `<device-transfer>`) contain exactly one include:
`<include domain="database" path="meSQLite.db"/>`. As the Android documentation (read 8 December 2026)
says, with any `<include>` present only the named files are backed up, `path` takes no wildcards, and
`getNoBackupFilesDir()` is always excluded. So the places databases (versioned names, never listed),
the points file, `active.json`, shared preferences and the device token all stay out. After a restore on a
new phone the app finds no `active.json`, installs the bundled snapshot, and reconciles the restored
user data. `architecture.md` applies these two files; the content is fixed here.

### 11.8 What the alert code may read natively

**D-DATA-29 (REQ-12).** Stable read contract, changed only with `schemaVersion` or a user-migration
review: from `active.json`, `current.dbName` and `current.pointsFile`; from the places file (opened with
Android's `SQLiteDatabase.openDatabase(path, null, OPEN_READONLY)`) `SELECT id, name, layer, kind, grade,
place, photos, lat5, lon5 FROM places WHERE n = ?`, `SELECT src, page, licence, artist, title FROM photos
WHERE n = ? ORDER BY pos LIMIT 1`, and `SELECT key, name, attribution FROM layers`; from the user
database `SELECT place_id FROM visited WHERE removed = 0` and `... FROM wishlist WHERE removed = 0`
(read-only, `databases/meSQLite.db`; a brief lock wait is possible, so the engine retries once). Writes
by the alert code go to its own native outbox, never to a database owned here.

## 12. The overview basemap

### 12.1 Source and pinned build

**D-DATA-30 (REQ-03, REQ-06, REQ-13).** The file is a Protomaps basemap extract of Great Britain and
Northern Ireland, zoom 0 to 9, vector tiles, with the `landuse` and `pois` layers removed. Source: the
Protomaps daily build of **8 December 2026** (build file `20261208`, basemap version 4.15.2, OpenStreetMap
replication time 2026-12-08T04:00:00Z, recorded in the file's own metadata). Protomaps keeps daily builds
for about a week and discourages hot-linking (https://docs.protomaps.com/basemaps/downloads, read 8
December 2026), so the build is done once and the result is committed.

Remaining layers (read from the file's metadata): `boundaries`, `buildings`, `earth`, `landcover`,
`places`, `roads`, `water`. The prototype is 6,005,057 bytes with SHA-256
`5cac4e3427d31929a019e349f8cbc4b086d262df24d3c0193796dca15f156abf`; PMTiles v3 header: min zoom 0, max
zoom 9, MVT tiles, gzip tile and directory compression, 354 tile entries, bounding box
-8.3, 49.9, 1.8, 60.9.

### 12.2 Script and where it lives

```
scripts/app/basemap/build-basemap.sh      go-pmtiles extract + slim.py; takes the build date; prints the sha256
scripts/app/basemap/slim.py               the research script: strips named layers from every tile, rewrites the archive
scripts/app/basemap/gbni.geojson          the region polygon (GB and a box over Northern Ireland)
scripts/app/basemap/gb-ni-z9-20261208.pmtiles   the binary, committed to git (about 6 MB)
scripts/app/basemap/basemap.json          pin: { build, sha256, bytes, minZoom, maxZoom, bbox, droppedLayers, protomapsVersion, osmReplicationTime }
scripts/app/basemap/check.mjs             Node, no dependencies: reads the 127-byte header and basemap.json
```

The command is `go-pmtiles extract https://build.protomaps.com/20261208.pmtiles OUT --region=gbni.geojson
--maxzoom=9`, then `python3 slim.py OUT FINAL landuse,pois`. The script needs `go-pmtiles` (Go) and
Python with the `pmtiles` package. CI never runs it; CI runs `check.mjs`, which fails if the committed
file's size or SHA-256 differ from `basemap.json`, the magic is not `PMTiles`, the version is not 3, the
tile type is not MVT, the zoom range is not 0 to 9, or the size is outside 5 to 7 MB.

**Where the binary lives.** In git, at the path above, committed once (a 6 MB binary that changes at most
a few times a year; Protomaps builds are not kept, so a CI job that fetched it live would break within a
week). `.gitattributes` marks `*.pmtiles`, `*.pts`, `*.gz` and `*.db` as `binary` (the repository's
`text=auto` rule must never rewrite them; see section 16). The app build copies it to
`mobile/public/basemap/overview.pmtiles` (git-ignored).

### 12.3 Loading

**D-DATA-31 (REQ-06).** The whole 6 MB file is read once into an `ArrayBuffer` with an ordinary `fetch`
of `/basemap/overview.pmtiles` with no `Range` header, and given to `pmtiles` through a custom `Source`:

```ts
const buf = await (await fetch(url)).arrayBuffer();
const source = { getKey: () => 'overview', getBytes: async (offset: number, length: number) =>
  ({ data: buf.slice(offset, offset + length) }) };
```

Reason: in `@capacitor/android` 8.6.0 the local web server answers a `Range` request with 206 and a
`Content-Range` header but returns the stream from byte 0 (`WebViewLocalServer.handleLocalRequest`, read
by the research author; not run on a device), so `pmtiles` must never be given a URL on the app's own
origin. After the fetch the header is checked with the same rules as `check.mjs` (magic, version 3, zoom
range, MVT). The load is started at start-up and does not block the map.

### 12.4 Fallback

If the fetch fails, the header check fails, or `protomaps-leaflet` throws while drawing, the base layer
is removed and the map shows its plain background (a design token from `ux.md`) with the pins, position
and distances intact. The failure is logged once and the app tries again at the next start. A small
notice may say "Overview map unavailable" (words `ux.md`). Online at zoom 10 and above the OpenStreetMap
tiles of the brief draw over it; that layer and its policy are `architecture.md`'s.

### 12.5 Licence and attribution

The data is OpenStreetMap data (ODbL) with Natural Earth in the Protomaps description; the Protomaps
documents say the basemap is distributed as an Open Database Licence Produced Work needing OpenStreetMap
attribution (https://docs.protomaps.com/basemaps/downloads, read 8 December 2026). Wording, in
`core/src/credits.ts`: on the map, `© OpenStreetMap contributors` linking to
`https://www.openstreetmap.org/copyright` (the file's own metadata attribution is "© OpenStreetMap");
in About: "Overview map: © OpenStreetMap contributors (Open Database Licence 1.0), prepared with a
Protomaps basemap build of 8 December 2026." Attribution is never hidden beneath controls.

## 13. Search

### 13.1 The folding function

**D-DATA-32 (REQ-04).** `core/src/text/fold.ts`, imported by the build script and the app; no other
folding exists. Erasable TypeScript only.

```ts
const SPECIAL: Record<string, string> = {
  'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ł': 'l', 'ı': 'i', 'ħ': 'h', 'ς': 'σ',
};
export const FOLD_VERSION = 1;
export function fold(input: string): string {
  return String(input)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')                         // strip accents
    .toLowerCase()                                  // never toLocaleLowerCase
    .replace(/[ßæœøđðþłıħς]/g, (c) => SPECIAL[c])
    .replace(/['‘’ʼ`´]/g, '')                       // St Mary's = st marys
    .replace(/[‐-―−]/g, '-')         // dashes
    .replace(/[​-‍⁠]/g, '')          // zero-width
    .replace(/\s+/g, ' ')
    .trim();
}
```

Order matters: marks are stripped before lower-casing, so `İ` gives `i` in every locale. Checked
examples (also in `core/fixtures/data/fold-vectors.json`, run under `LC_ALL=tr_TR.UTF-8`):

| Input | Folded |
|---|---|
| `Angel of the North` | `angel of the north` |
| `St Mary’s Church` | `st marys church` |
| `Πάντα ῥεῖ` | `παντα ρει` |
| `Café ÅNGSTRÖM` | `cafe angstrom` |
| `İstanbul I` | `istanbul i` |
| `Ynys Môn` | `ynys mon` |
| `Sgoil Ghàidhlig` | `sgoil ghaidhlig` |
| `Straße  Æther Ørsted` | `strasse aether orsted` |
| `Łódź` | `lodz` |
| `ﬁne` | `fine` |
| `A–B` | `a-b` |

Changing this function in any way raises `FOLD_VERSION`, which is a manifest and `meta` compatibility
value (section 3), so text built by one version is never searched with another.

### 13.2 What is searched, and how

`place_search.q` for a place is the folded, non-empty values of `name`, `place`, `artist`, `author`,
`group_name`, `kind` (the record's own, not the layer-derived one), in that order, joined by LF (`\n`).
These are the web's fields (`js/main.js` `matches`, WEB-031). Not searched: `about`, `note`, `grade`,
`year`, `region`, `grid`, the layer name.

**Word-by-word semantics (D-DATA-33).** The query is folded, split on spaces, empty parts dropped, and:

| Rule | Value |
|---|---|
| Minimum | The folded query needs at least 2 characters and at least one word of 2 or more characters; otherwise no search is active and the list is unfiltered (the web filters on one character; one character matches almost everything). One-character words in a longer query are ignored. |
| Words | At most 8 words, each cut to 64 characters; extra words are ignored. |
| Match | A place matches when **every** word is a substring of `q` (`instr(q, word) > 0`). Words may match in different fields. "angel north" finds "Angel of the North". "cafe" finds "Café" and "cafeteria". |
| Order | Names starting with the first word first (`instr(q, word1) = 1`), then shorter names, then `n`. The list screen may re-sort alphabetically as the web does. |
| Literal | `instr`, not `LIKE`: `%` and `_` are plain characters. |

```sql
SELECT s.n
FROM place_search s JOIN places p ON p.n = s.n
WHERE instr(s.q, ?) > 0 [AND instr(s.q, ?) > 0 ...]       -- one per word
  [AND p.layer IN (...) AND p.tier = 1 AND p.access IN (...)]            -- scope 'shown'
  [AND p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?]                -- near circle bounding box
  [AND s.n IN (?, ?, ...)]                                               -- restrictTo, at most 500
ORDER BY CASE WHEN instr(s.q, ?) = 1 THEN 0 ELSE 1 END, length(p.name), s.n
LIMIT ?
```

### 13.3 Scope and limits

**D-DATA-34 (REQ-04).** `SearchRequest = { text: string; scope: 'everything' | 'shown'; filter?:
PlaceFilter; box?: Box; restrictTo?: readonly number[]; order?: 'relevance' | 'shortest'; cap: number }`.
`scope: 'everything'` ignores `filter`; `'shown'` applies it (the layers on, highlights only, hidden
access values). The default in the UI is `'shown'`, to match the web, with the choice "Everything" and
the hint "12 more hidden by filters" built from `countSearch` with both scopes (BUG-005 of the web).
Visited, wanted-only and the "places near" circle are applied by the caller to the returned row numbers,
using `restrictTo` (wanted-only: the wishlist's numbers) and `box` (the circle's box, then exact distance
in JavaScript).

| Limit | Value |
|---|---|
| `cap` | at most 5,000 row numbers (the map shows a search as a set of numbers; more than the cap sets `truncated`) |
| `SearchResult` | `{ ns: number[]; truncated: boolean }`; the exact total is `countSearch`, asked only when `truncated` |
| Suggestions | `search` with `order 'shortest'`, `cap 4`, at least 3 characters (WEB-043) |
| Cost | one full pass over 119,573 short strings, 10 to 15 ms desktop; the UI debounces by 300 ms |

An on-device FTS5 trigram table built after install is the fallback if a phone proves slow (Open issue 3).

## 14. Requirement cover

| Requirement | Where met |
|---|---|
| REQ-03 See places | 1.2 to 1.4, 1.8, 2, 8.2 (`card`, `box`, `nearest`), 12 |
| REQ-04 Filter like the web | 1.6 (`PlaceFilter`), 13 |
| REQ-05 Offline database | 1, 3, 4, 7, 11 |
| REQ-06 GPS offline | 1.6 `nearest`, 2.4, 12 |
| REQ-08 Reports (storage) | 6.3 `reports`, `outbox` |
| REQ-09 Visited and wishlist | 6.3, 7 |
| REQ-12 Nearby alerts (data side) | 2, 11.8 |
| REQ-13 Usage rights | 1.8, 1.9, 12.5 |
| REQ-14 Privacy | 6.1, 11.7 (nothing of the person's position is stored; backup holds only the user database) |
| REQ-15 Tests | 15 |
| REQ-17 Unattended | the defaults in Open issues; the data base address is the owner's to supply |

## 15. Tests

Names are `area.behaviour`. "Data build" tests use `node --test` under `scripts/app/test/`.

**Core unit (Vitest, `core/`):**

| Name | Proves |
|---|---|
| `fold.vectors` | every row of `fold-vectors.json`, also under `LC_ALL=tr_TR.UTF-8` |
| `fold.idempotent-and-version` | `fold(fold(x)) == fold(x)`; `FOLD_VERSION` equals the fixture's `meta` |
| `grid.vectors` | the worked examples of 1.6 |
| `grid.boxCellRanges` | the example box; clamping; empty box; more than 128 rows gives the fallback |
| `grid.nearest.loop` | the doubling loop against a fake store: stop rule, clip, `skipN` rounds, bound parameters only |
| `points.example-bytes` | the 104-byte example parses to the stated values; its SHA-256; `encodePoints` reproduces it |
| `points.validate` | each validation failure of 2.1 is rejected |
| `points.within.golden` | the 12 radius and 6 box queries of `points-queries.json` |
| `points.within.bruteforce` | random centres and radii on the fixture equal a linear scan |
| `derive.kindOf-placeUrl-sourceRefs-photoUrl` | the rules of 1.4 and 1.8 against the web's behaviour |
| `manifest.validate` | accepts the example; rejects each compatibility rule 1 to 3 with its reason code |
| `version.newer` | date, then revision; equal tuples not newer; `minAppVersion` compare |
| `migrations.fresh-and-repeat` | applies 1 to 3 once, repeats do nothing, a too-new database throws and writes nothing |
| `reconcile.RC-01..RC-16` | every scenario of 7.4 on in-memory databases |
| `reconcile.thresholds` | 30 m, 2 km and 150 m edges: 29/31 m, 1,999/2,001 m, 149/151 m |
| `updater.transitions` | every row of the table in 11.4 with a fake installer, clock and settings |
| `updater.failures` | every case of 11.5 reaches the stated state and leaves the old data active |
| `updater.backoff` | 1 h, 6 h, 24 h waits; manual download ignores them |
| `search.words` | word rules of 13.2 and the minimum length |
| `search.scope` | `shown` against `everything`; `restrictTo`; `box`; `cap` and `truncated` |

**App unit (Vitest, `mobile/`):**

| Name | Proves |
|---|---|
| `adapter.wasm.places` | `PlacesStore` on the fixture file through sqlite-wasm in Node: every function of 8.2 against a brute-force filter |
| `adapter.wasm.plan` | `EXPLAIN QUERY PLAN` of the box and nearest queries uses `places_cell`; no `SCAN places` |
| `adapter.wasm.user` | every `UserStore` function; transactions roll back on error; nothing exceeds a row limit |
| `adapter.native.rules` | a fake plugin that throws on a second statement, `RETURNING`, `ON CONFLICT`, `WITH`, an unbound string, more than 500 parameters, a missing `LIMIT`; the native adapter passes against it |
| `adapter.native.open` | `checkConnectionsConsistency` first; read-only flag; reopen after a WebView reload |
| `adapter.web.persist` | a fake IndexedDB: persist after commit, coalescing, restore on start, two-tab lock, no-IndexedDB mode |
| `installer.web` | verifies gzip and raw hashes, rejects a flipped byte, writes the `active` pointer |
| `credits.layers` | every layer of the fixture has a licence and attribution string in the database and in the manifest |

**Component (Vitest + test-utils):** none owned here. `ux.md` owns the screens that show data states
(progress, update available, incompatible, orphans, credits); they bind to the state names in 11.4 and
reason codes in 11.5.

**Server:** `data.static-headers` (owned by `server.md`, requirements in 16): `/data/` returns `Range`
206 with `Content-Range`, `ETag` and `If-Range`, `Content-Length`, `Content-Type`, `Cache-Control`, the
CORS headers, and never `Content-Encoding` on `.gz`.

**Data build (`node --test`):**

| Name | Proves |
|---|---|
| `build.schema` | the 1.2 statements are exactly `sqlite_master`'s text; lint F-12; pragmas and header bytes of 1.1 |
| `build.fixture.roles` | every role of `roles.json` exists; every group of section 5 is present |
| `build.expansion` | one compact record per compact layer expands as 1.4 says (access `unknown`, derived url and kind left NULL) |
| `build.ids` | synthesis gives `h-ghostsigns-343b65a4` on the real record; duplicates, a bad shape and a sixth synthesis fail |
| `build.repairs` | trimmed names, scheme added, junk dropped, empty to NULL, with counts |
| `build.validation.F01..F16` | one mutated copy of the fixture per rule, each exits 1 with that rule's id; `--accept` lets F-16 pass once |
| `build.content-hash` | the golden `contentHash` of v1 and v2 |
| `build.deterministic` | two builds in different folders, `TZ`, `LC_ALL` (including `tr_TR.UTF-8`) give byte-identical publish sets on the pinned Node |
| `build.gzip-header` | MTIME 0, OS 255, no name |
| `build.grid.bruteforce` | 300 seeded random boxes and filters, plus the edge cases (box edges on cell borders, the `-5e-05` places, the corners), equal a JavaScript filter |
| `build.nearest.bruteforce` | 100 seeded centres, N of 1, 20, 100, with filters, equal brute force ordered by haversine |
| `build.points` | decoded file equals the database row for row; ordering; header; golden SHA-256 |
| `build.search` | `search` equals a JavaScript filter over folded fields for 40 queries (accents, apostrophes, two words, no match, one letter) |
| `build.manifest` | every file's size and hashes match; sorted keys; fields of section 3 |
| `build.aliases` | the F-10 failures; v2 aliases land in `id_aliases` |
| `build.verify` | `--verify` passes the output and fails after one byte is changed |
| `build.fixtures.v2-current` | `make-v2.mjs` reproduces the committed v2 |
| `build.real` | (slow, CI data job) the real repository builds: 18 layers, 119,573 places, one id synthesised, thresholds against `baseline.json` |
| `basemap.check` | `check.mjs` passes the committed file and fails on a changed byte |

**JVM (JUnit, `ir-data` and `ir-alerts`):**

| Name | Proves |
|---|---|
| `data.stage.resume` | a local HTTP server: `Range`/`If-Range`, 206 append, 200 restart, 416 restart once |
| `data.stage.hashes` | gzip hash, size and unzipped hash mismatches raise the right code and delete the part |
| `data.stage.asset` | gunzip from an asset-like stream without copying the `.gz` |
| `data.stage.nospace` | the free-space rule |
| `data.active.atomic` | `active.json` is written by temp file and rename; a crash between leaves the old one |
| `data.cleanup.pattern` | only `places_*SQLite.db*`, `points/` and `staging/` are touched; `meSQLite.db` never |
| `points.kotlin.example` | the Kotlin reader reads the 104-byte example |
| `points.kotlin.golden` | the same `points-queries.json` as TypeScript |

**Robolectric:** `data.check.platform-sqlite` (the stage check opens the fixture database with the
platform `SQLiteDatabase`, runs `quick_check`, reads `meta`; a corrupted copy fails), `data.read.alertsContract`
(the three queries of 11.8 run on the fixture file).

**Browser end to end (Playwright, fixture v1 then v2):**

| Name | Proves |
|---|---|
| `e2e.first-start` | the bundled snapshot installs with progress and the map shows places with no network |
| `e2e.offline-search` | with the network off, `cafe`, `ynys mon` and `st marys` find the accented and apostrophe names; "12 more hidden" hint |
| `e2e.reload-persists` | mark visited, wish, queue a report, `flushDb`, reload: all remain |
| `e2e.update-v2` | the server's manifest moves to v2: download, reconcile, switch; the saved places behave as RC-02 to RC-10; "No longer on the map" shows the orphans |
| `e2e.update-corrupt` | a flipped byte in the served `.gz`: the old data stays; `hash-gzip` shown; no partial state |
| `e2e.update-incompatible` | `minAppVersion` above the app: "update the app", data untouched |
| `e2e.update-metered-ask` | `autoDownload: ask`: no download until the button |
| `e2e.credits` | About lists every layer's licence and attribution (REQ-13) |

**Emulator (the project's virtual device):**

| Name | Proves |
|---|---|
| `emu.first-start-full` | the APK with the full snapshot installs it; the SQLite plugin opens it read-only; row counts equal the manifest; timings of a box query, nearest 100 and a search are recorded (target under 150 ms) |
| `emu.first-start-fixture` | the fixture APK installs; `active.json` and file names are as 11.2 |
| `emu.update-v2` | update from a host server (`http://10.0.2.2:<port>/data/`) with a debug cleartext config; resume after the app is killed mid-download; corrupt download; switch; saved places reconcile |
| `emu.null-param` | the plugin binds a null parameter (rule 12) |
| `emu.backup-rules` | `bmgr`-style dry check that only `meSQLite.db` is in the backup (if the tool allows; else SKIPPED, never a pass) |

## 16. What this section needs from the others

| From | Need |
|---|---|
| `server.md` / `api.md` | Static `/data/` with `manifest.json` and the versioned files: `GET` and `HEAD`, `Accept-Ranges: bytes`, `206` with `Content-Range`, `If-Range` honoured, `ETag`, `Content-Length`, `Content-Type: application/json` and `application/gzip`, **no** `Content-Encoding` on `.gz`; `Cache-Control: no-cache` on `manifest.json` and `public, max-age=31536000, immutable` on versioned files; `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: ETag, Content-Length, Content-Range`; the deploy script copies the publish set and keeps the previous release's files for 30 days. |
| `api.md` | The sync protocol over `visited` and `wishlist` rows (key `place_id`, `updated_at`, `removed` tombstones, a push of dirty rows, a pull, a cursor in `sync_state`); removal of an unknown id answers 200. Reports for an id the server does not list are accepted and keep the phone's snapshot (the snapshot columns exist; the report body or the request carries name, layer key, lat5, lon5). The state words of `reports.state`, the `outbox.kind` values, the body shapes of reports, `community_status` and `suggestion`. What happens to local rows when a different account signs in (Open issue 4). |
| `alerts.md` | Read the pointer file and the points file as in 2 and 11.2; a Kotlin points reader built to 2.1 and 2.4 that passes the golden files; read the places and user databases only as 11.8 says; call `dataChanged` to the app and re-read `active.json` on wake; the alert-history row shape (`kind` words, `body`) and the rule that no position of the person is stored in it; their native outbox is drained by the app into `visited` (source `notification`) and `alert_history`. |
| `architecture.md` | Register the local plugin `ir-data`; `NativeInstaller` and `WebInstaller` wired through `createStorage`; Makefile targets `data` (real build, `--bundle mobile/public/data/snapshot`), `data-fixture` (v1 and v2 into the browser-test and emulator folders) and `data-check`; `.gitignore` for `scripts/app/out/`, `mobile/public/data/`, `mobile/public/basemap/`; `.gitattributes` lines `/scripts/app/** text=auto eol=lf` plus `binary` for `*.pmtiles`, `*.pts`, `*.gz`, `*.db`; the two Android backup files of 11.7; the app version constant for `minAppVersion`; a `dataBaseUrl` setting default (empty until the owner supplies one) and a debug network config permitting cleartext to the emulator host; `core/` written in erasable TypeScript with `.ts` import extensions in the three modules the build imports; Node pinned to 22.21.1; the clustering worker receives the points `ArrayBuffer`; the `BaseLayer` interface accepts a `pmtiles` `Source` and reports a failure; a `dataChanged` event. |
| `ux.md` | Words and screens for: first-start progress, update available (with size), progress, success notice, every `InstallErrorCode`, incompatible (update the app), "check now", the auto-download choice; "No longer on the map" with Keep, Find it, Relink and the "please confirm" state; About credits from `layers` and `dataLicences`; the search hint messages and the "Everything / Only what is shown" choice; the offline photo placeholder; the plain map background token. |
| `testing.md` | A fixture server that serves `out/fixture-v1` and `v2` with fault injection (flipped byte, truncation, 404, slow, range support on and off); the `__IR_TEST__` hooks `flushDb`, `setNetwork`, `useDataBase(url)`; `node --test` wired for `scripts/app/test/`; the CI data job (`make data`, `--verify`, `basemap.check`) and the byte-identical test on the pinned image. |

## 17. Objections to the brief

None that change a requirement. Three refinements, all designed inside the brief:

1. D.1 says the build is deterministic (same input, same bytes). That holds only on the pinned toolchain
   (SQLite and zlib versions change page layout and deflate output). The design therefore has three
   hashes (4.3); the `contentHash` is the version-independent identity.
2. The brief's D.1 list of schema contents does not mention `id_aliases` or the `fold_version` and grid
   constants in `meta`; they are added because updates and search need them (1.5, 1.7).
3. The brief's D.4 "keeps the previous one until the new one has opened" is made exact in 11.4 and 11.6:
   it is kept until the next cold start in which the new one passes the self-check.

## 18. Open issues (each with the default taken)

| # | Issue | Default |
|---|---|---|
| 1 | The SQLite plugin's file name for a connection named `places_<v'>` and the plugin's handling of a name with underscores and digits is read from source (`addSQLiteSuffix`), not run. | Names use only `[0-9a-z_]`; `emu.first-start-fixture` asserts the file name; if it differs only `dbName` handling changes. |
| 2 | Android API 24 devices are not available; the floor claim rests on the schema lint, the documentation and Robolectric (modern SQLite). | The lint (F-12) is the guard; the emulator runs API 36. A real API 24 check is listed in the handover. |
| 3 | Query and search speed on a phone through the plugin bridge is not measured. | Row caps and `LIMIT`s as written; `emu.first-start-full` records timings; if a box or search exceeds 150 ms, build the FTS5 trigram table on the phone after install behind `search()` and ask the database for fewer rows. |
| 4 | Signing in on a phone as a different account when local `visited` and `wishlist` rows are dirty. | Settled by decision I-36 (section 6.4): a row not yet sent belongs to the account it was made under and waits, set aside, for that account; only rows from before the rule, with no account, join the next account that signs in. The earlier default (pushed to whichever account signs in) sent one person's marks, removals and reports into another's account (review 3, AR-01). |
| 5 | Thumbnail width rewriting for Wikimedia photos is not verified against the live service. | Not done: `src` is used as stored; the alert notification may ask for a smaller copy only after a real request test (`alerts.md`). |
| 6 | The basemap script needs Python (`pmtiles`) and `go-pmtiles`, which the rest of the toolchain does not. | Accepted: it runs by hand a few times a year; CI checks only the committed file. A Node port is a later option. |
| 7 | Whether an updated database is applied while a card or dialog is open. | Immediately (the swap takes under a second and re-queries); `ux.md` may defer the notice. |
| 8 | Search ordering is relevance first; the web lists search results alphabetically. | `search` returns relevance order; the list screen sorts alphabetically as the web does. |
| 9 | The export-compliance questions the SQLCipher build raises for a store listing. | Owner's; listed in the handover as in the research note. |
| 10 | `me.db` journal mode (the plugin's default) when alert code reads it while the app writes. | Default `DELETE`; the alert reader retries once on a busy error. |
| 11 | A highlights-only first download was offered in the research. | Not provided (bundled snapshot). |
| 12 | The public base address of the data. | Empty; the app runs from the bundled snapshot and says no source is configured; the owner supplies `dataBaseUrl` (REQ-17). |

## 19. Not in this version

A highlights-only or area-limited data download; patch or delta updates; background or scheduled
downloads (WorkManager); compression other than gzip; encryption of either database; an on-device FTS
or R*Tree index; a region filter; an offline gazetteer of towns (offline "places near" resolves only
against place names); storage of photos or thumbnails; any data download over the OpenStreetMap tile
servers or "download this area" map packs; an iPhone build and its database paths; importing the
website's visited, wishlist or edits; syncing settings between devices; a web version that survives two
tabs writing at once; hosting the data on the server by an automatic job (a person copies the publish
set).

## 20. As built (milestone 1)

Recorded after milestone 1 was built. Where this list and the sections above disagree, this list says what
the code does; the sections above are kept as designed.

**Places and paths.**
- Fixtures are in `core/fixtures/places/` (`v1/`, `v2/`, `grid-vectors.json`, `points-example.hex`,
  `points-queries.json`, `named-places.json`), not `scripts/app/fixtures` and `core/fixtures/data` (section 5).
  `pick-fixture.mjs`, `make-v2.mjs` and `write-expected.mjs` are in `scripts/app/lib/`.
- The shared modules are `core/src/geo/cell.ts` (grid arithmetic, box ranges, `clampBox`, `boxAround`,
  `coveringBox`) and `core/src/points/points.ts`, not `core/src/data/grid.ts` and `points.ts`.
- The storage ports are in `core/src/ports/storage.ts` and `installer.ts`, not `core/src/data/ports.ts`.
- Build output goes to `build/app-data/` (fixtures to `build/fixture-data/v1` and `v2`), not `scripts/app/out`.
  `make data` bundles the real snapshot into `mobile/public/data/snapshot/` and copies the basemap to
  `mobile/public/basemap/overview.pmtiles`.
- Node's test runner takes quoted globs (`node --test "scripts/app/build-*.test.mjs"`), not a folder: Node
  22.21.1 runs a folder argument as a module.

**Data build.**
- The radius search of the points reader uses `coveringBox` (exact on the sphere, `asin(sin(r/R)/cos(lat))`)
  instead of 2.4's `r/(1.1132*cos lat)` box, which missed places at the east and west edges of a 40 km circle.
  `boxAround` stays as designed for the nearest loop. The Kotlin reader should do the same.
- F-09 also allows a line break in a photo's artist or title (five real credits have one).
- Warnings: duplicate pairs compare names case-insensitively (118 within layers plus 42 across, 160); the
  "no letter or digit" warning counts 1, not 2 (the second was a Greek name); the Ireland warning is the box
  lat 51.3 to 55.45, lon at or below -5.8 (635). `manifest.warnings` carries all eleven counts;
  `manifest.repairs` also has `emptyToNull`.
- Revision and baseline are read from `scripts/app/data-revision.txt` and `scripts/app/baseline.json` of the
  repository being built, so a fixture can carry its own (v2 has revision 1).
- The CREATE statements are forced to LF inside `schema.mjs`, so a CRLF checkout cannot change the bytes.
- Raw and gzip golden hashes are checked only on Node 22.21.1 with SQLite 3.50.4; elsewhere the content hash only.
- Open: `MIN_APP_VERSION` in `scripts/app/lib/schema.mjs` is 1.0.0 while `VERSION` is 0.1.0, so every build
  says it needs a newer app and rule 3 would refuse every network update. M1 runs from the bundled copy only.

**Storage (section 8).**
- `PlacesStore` has three more queries, `byNumber`, `byId` and `namesForNumbers` (8.2, marked "added in M1").
- `Services` carries a `storage: StorageFactory`; the data store holds the opened `PlacesStore` and `UserStore`,
  because opening is async, needs the active version and is repeated after an update.
- `PlaceCard` is `{ place: PlaceRow, detail: PlaceDetail, photos: PhotoRow[] }`; `PlaceSnap` includes `placeId`;
  `LayerRow.urlPrefixes` and `.kinds` are parsed objects and `curated`, `compact`, `defaultOn` booleans.
- `restrictTo` is cut into chunks of 450 so a search statement stays under 500 parameters; `IN (...)` lookups use
  a literal `LIMIT 500`. `SqlDb.all` allows 5,001 rows (`box` and `search` ask for `limit + 1`).
  `visitedIds()` and `wishlistIds()` page by key, 2,000 at a time.
- `nearest` re-sorts by haversine; it is exact below 50 km and within the 1 per cent of 1.6 beyond.
- Reconcile keeps an orphan's `at` when the orphan is already as it would be written (7.2 says `at = now`,
  which breaks RC-15, a second run changes nothing).
- `applyRemote*` deletes the row when a newer remote row is a removal; local rows win ties. `deleteReport`
  deletes only draft and withdrawn reports in the SQL itself.
- The updater keeps `data.lastCheckAt`, `data.failure` and `data.autoDownload` in the user database settings.
  Failure codes add `check-failed`, `reconcile` and `self-check`. The bundled manifest is read with a fetch of
  `data/snapshot/manifest.json` beside the app; the native stage reads the same folder from the APK assets.
- Extra names: `PlacesStoreWithMeta`, `UserStoreWithWipe.wipeAll()`, `BrowserStorage.flushDb()`,
  `userDbProblem`, `Updater.rollback()`. The app reads `meta.min_app_version` from the database because
  `ActiveVersion` has no `minAppVersion`.

**Native installer (`ir-data`, section 11).**
- The plugin interface is derived from the `DataInstaller` port: one object per call, progress as
  `stageProgress` events (at most one per 200 ms), errors reject with `code` = `InstallErrorCode` and
  `data {code, detail, httpStatus}`.
- No `readPoints` on the plugin: `pointsPath({pointsFile})` gives a path that the app fetches through
  `Capacitor.convertFileSrc`, so the bytes never cross the bridge. `paths()` was added for the developer corner.
- `cleanup` always keeps the versions `active.json` names; `writeActive` refuses content that is not format 1,
  unsafe names or files that are not live.
- A body cut short before its Content-Length is `io` (part kept); a clean end at the wrong length is `size`
  (part deleted); a full disk is `no-space`. A `.part` with no saved validator restarts from zero. An early
  `cancel(requestId)` still cancels that stage.
- The platform SQLite check (`AndroidDbChecker`) has no automatic test: Robolectric is not a dependency.

