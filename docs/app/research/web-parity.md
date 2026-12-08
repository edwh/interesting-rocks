# Web parity checklist: what the Interesting Rocks web app does

Prepared 8 December 2026 from a full read of `index.html`, `style.css`, `js/main.js`, `js/modal.js`, `js/from.js`,
`js/store.js`, `js/icons.js`, `js/gpx.js`, `README.md`, `scripts/test/smoke.mjs`, `scripts/layers/apply-corrections.mjs`
and the built data in `data/` (numbers below were counted from the files, not estimated).

## How to read this document

- File references are `file:line` in this repository.
- Verdicts: **MATCH** (match exactly), **ADAPT** (adapt for a phone, with how), **DROP** (leave out, with why).
- Where an ambiguity needed a decision, the text says "Reading taken". Nobody could be asked.
- IDs (WEB-001 ...) are stable: tests and the plan can cite them. BUG-nnn rows are in section 19.
- Sections: 0 Headline numbers. 1 Data shape and loading. 2 Layers. 3 Filters. 4 Text search. 5 Places near.
  6 List, grouping, caps. 7 Pins, icons, clusters. 8 Place card. 9 Visited, wishlist, storage. 10 Corrections.
  11 GPX. 12 Deep links. 13 Phone layout. 14 Wording and tone. 15 Accessibility. 16 Visual language.
  17 Browser-only things. 18 Things a phone app adds. 19 Bugs and rough edges. 20 Test-suite pointers.

---

## 0. Headline numbers (measured from `data/`)

| Fact | Value |
|---|---|
| Places in total | 119,573 in 36 files (18 layers; five layers have only a tier 1 file) |
| Tier 1 ("highlights") | 42,803 places |
| Layers on by default | 16 of 18 (`milestones` and `warmemorials` have `defaultOn: false`) |
| Default first view | 33,135 places (tier 1 of the 16 default layers): 13.4 MB raw, 2.9 MB gzipped |
| All data | 32.7 MB raw, 7.0 MB gzipped (34 MB on disk); 24.6 MB raw with every `photos` array removed |
| Places with at least one photo | 16,257 (17,449 photo records, at most 4 per place) |
| Photo hosts | 10,629 `thumb.wikimedia.org`, 6,801 `upload.wikimedia.org`, the rest relative `data/photos/geograph/<id>.jpg` (29 files, 2.3 MB) |
| Places with a "last seen" date | 16,831 (15,572 from a dated photo, 1,259 from an OSM survey date); 8,708 of them over 10 years old |
| Formats of `seen` | `YYYY-MM-DD` 16,523, `YYYY` 299, `YYYY-MM` 9 |
| Access values stored | no value (= layer default) 107,875; `open` 6,456; `unknown` 4,418; `limited` 720; `gone` 104. Every listed building defaults to `unknown` |
| Biggest layers | listed 60,511; plaques 21,010; artwork 10,652; warmemorials 9,832; milestones 4,898; museums 4,187; rocks 3,010 |
| Records with no id | 1 (the ghost sign named "&" in `ghostsigns-2.json`) |
| Records with `count > 1` | 9 |

---

## 1. Data shape and loading

**WEB-001. Manifest first.** The page fetches `data/layers.json`, drops layers with no files, and indexes by `key` (`js/main.js:596-599`).
Manifest fields the web app reads: `key, name, icon, color, ink, description, defaultOn, attribution, family, files[{tier,file,count}], kinds, urls, defaultAccess`.
Present but unused by the UI: `source, licence, curated, fetch, fetched, count, photos, compact, dedupe, accessMap, claims`.
Verdict: **ADAPT**. The phone downloads the same content as one SQLite database, so the manifest becomes a table. Keep every field in the first list. Keep `licence`, `source` and `fetched` too, for an About screen (the web app has none).

**WEB-002. Files per layer and tier.** Each layer has a `-1.json` (tier 1, highlights) and usually a `-2.json` (the rest). Layers with only a tier 1 file: goldsworthy, gormley, landart, greenman, writers.
Verdict: **ADAPT**. The database stores `tier` as a column. The files existed to save bandwidth, so on the phone only the *Highlights only* filter remains.

**WEB-003. Which files are fetched.** `filesWanted(layer)` is the layer's tier 1 file, plus tier 2 only when "Highlights only" is off (`main.js:92-94`). `ensureLoaded` fetches the files for layers that are on and not yet loaded, in parallel, showing "Loading places… N of M" on the map and "Loading…" in the list (`main.js:111-130`). Pins redraw 250 ms after a file arrives (`main.js:125`). A failed fetch is swallowed and retried next time with no message (`main.js:107`).
Verdict: **ADAPT**. No per-layer fetch on the phone. A first-run "Downloading places" progress screen replaces it (section 18), with a visible, retryable error (the web app has none).

**WEB-004. Record fields.** Used by the UI: `id, name, ll[lat,lon], cat, tier, access, artist, author, group, kind, count, year, place, about, note, grid, grade, url, wikidata, src, seen, seenBy, approx, photos[]`. `cat` and `tier` are dropped from compact layers and set from the layer and file. Never displayed: `region`, `fetched`. Photo object: `{src, page, license, artist, title, date?}`.
Defaults applied at load: `access = s.access || layer.defaultAccess || 'open'`; `photos = []`; `tier = s.tier || file tier` (`main.js:99`).
Verdict: **MATCH** the field names in the database schema so `apply-corrections.mjs` and `build-layers.mjs` stay the single source. Apply the same defaults in the shared `core/` library and test them.

**WEB-005. Compact layers.** listed, plaques, milestones, warmemorials, museums and artwork drop `cat, src, fetched, region, tier`; drop `url` when it equals `urls[prefix] + rest-of-id`; drop `kind` when it equals `kinds[grade]`; drop empty `photos`; drop default `access` (`scripts/build-layers.mjs:55-68`). The web app rebuilds these: the link by `urlFor` (`modal.js:54-57`), the type by `layer.kinds[grade]` (`modal.js:167`), the source from the id (`modal.js:83-92`).
Verdict: **MATCH** the rebuild rules in `core/` with unit tests.

**WEB-006. Stable ids.** Ids are source-derived (`nhle-1276026`, `hes-lb33168`, `cadw-…`, `op-76182`, `wd-q125020009`, `osm-n…/w…/r…`) or slugs for curated layers (`arch-at-goodwood`). All 119,572 present ids are unique and match `[a-z0-9-]+` (measured). The id keys visited, wishlist, corrections, `#id` links and GPX.
Verdict: **MATCH**.

---

## 2. Layers

**WEB-010. 18 layers in 5 folded groups.** The group label comes from `FAMILIES` (`main.js:165`): `art` = "Art in the landscape"; `old` and `listed` both = "Old Britain" (two families merge into one group); `nature` = "Nature and underground"; `people` = "People and streets"; `museums` = "Museums and galleries"; anything else = "More". Group order is first appearance in the manifest; layer order inside a group is manifest order (`main.js:192-197`).

| Group | Layers (key: glyph; colour) |
|---|---|
| Art in the landscape (`#e34948`) | goldsworthy: cairn; gormley: figure; landart: spiral; artwork: star (10,652) |
| Old Britain (`#6250d6`; listed `#5b6770`) | prehistoric: stones; wells: well; greenman: leaf; follies: tower; milestones: fingerpost (off by default); listed: columns (60,511) |
| Nature and underground (`#008300`) | trees: tree; caves: cave; rocks: rock |
| People and streets (`#eb6834`) | writers: book; plaques: plaque; warmemorials: poppy (off by default); ghostsigns: ghost |
| Museums and galleries (`#2a6fb0`) | museums: frame |

Verdict: **MATCH** (same groups, order, labels). Groups are folded (`<details>`) by default and the open state is remembered. On the phone use an accordion with the same labels.

**WEB-011. Layer chip.** A toggle button (`aria-pressed`) with a mini pin (layer colour and glyph), the layer name and a count. Count is `done/total` once the viewer has visited some, else `total`. `total` is the sum of `count` over the files that would be loaded (so it changes with Highlights only); `done` counts visited places among loaded places in that layer (`main.js:227-237`). The chip's `title` is the layer `description`.
Verdict: **ADAPT**. Same chip, but count from SQL (always right, not dependent on what is loaded). There is no hover on a phone, so show the description as a visible second line or an info sheet.

**WEB-012. Group summary row.** Group name, a strip of mini pins for every layer in the group (dimmed when off; hidden at width <= 760 px, `style.css:202`), "N of M on", and a rotating chevron (`main.js:203-209`).
Verdict: **ADAPT**. Keep name, "N of M on" and chevron; drop the pin strip on phones, as the web already does.

**WEB-013. All on / All off.** Two small buttons on a line "Layers · N of 18 on". "All on" is disabled when every layer is on, "All off" when none is (`main.js:187-190, 167-174, 592-593`).
Verdict: **MATCH**; no loading cost on the phone.

**WEB-014. Find a layer.** An input "Find a layer: wells, plaques, rocks…" (`index.html:34`). Case-insensitive substring over layer `name`, `description` and the group label (`main.js:181-184`). While there is text, matching groups are forced open (the remembered open state is not changed) and non-matching layers and groups are hidden. With no match: "No layer matches. Try another word." (`main.js:219-224`). Smoke test: "erratic" finds "Interesting rocks" through its description (`smoke.mjs:37-38`).
Verdict: **MATCH**.

**WEB-015. Default-on layers and remembered choice.** A first-time visitor gets every layer with `defaultOn` (16 of 18). Afterwards `prefs.shownLayers` is used verbatim (`main.js:599`), so a layer added to the data later is not on for existing users (BUG-011). Open groups are saved as `openFams`.
Verdict: **MATCH** the defaults. **ADAPT** so a layer that did not exist when the choice was saved takes its `defaultOn` value.

**WEB-016. Turning a layer off from the list.** Each layer heading in the list has a switch (`role="switch"`, `aria-label="Show <layer>"`). Turning it off removes the layer and shows an Undo bar "<Layer> turned off." for 12 seconds (`main.js:322-366`). Any other layer change clears a pending Undo (`main.js:168, 239`). In "nearest first" mode the switches sit on a chip strip at the top of the list, one chip per layer present with its count (`main.js:388-403`). The switches are absent in the wishlist view (`main.js:364`).
Verdict: **MATCH**. Make the Undo a snackbar that survives the list being closed (on the web it lives inside the list, which is hidden on phones).

**WEB-017. Per-layer data credit.** Layers that are on credit their data in the footer as "<Layer>: <attribution>" (`main.js:435-439`). The place card has "Data: <attribution>" for its own layer (`modal.js:188-189`). Attribution strings live in the manifest (OGL, ODbL and CC0 wording; listed buildings carry three Crown-copyright notices).
Verdict: **MATCH**. This is a licence requirement (README "Usage rights"). Show all of it in an About/Credits screen and on the card.

---

## 3. Filters

All four live behind a "Filters" button with a badge (`index.html:27-29`, `main.js:251-295, 587-591`), as toggle chips in two labelled groups, **Show** and **Access**.

**WEB-020. Filters button and badge.** Badge number = `highlightsOnly + hideVisited + wantedOnly + hiddenAccess.size` (`main.js:254`). Highlights only is on by default, so a new visitor already sees "1".
Verdict: **MATCH** the count rule. **ADAPT**: bottom sheet instead of an inline panel.

**WEB-021. Highlights only (default ON, remembered).** Shows only tier 1. `highlightsOnly = saved.highlightsOnly !== false`, so only an explicit `false` turns it off (`main.js:23`). Tooltip: "Highlights are places with a photo, a top listing grade or a place in a curated layer" (`main.js:278`). Toggling it loads tier 2 and re-renders layer counts.
How tier is decided (`scripts/build-layers.mjs:242`): curated layers (goldsworthy, gormley, landart, writers) are all tier 1; otherwise the fetch script's own tier, else tier 1 when the place has a photo, else tier 2. Fetch-script rules found under `scripts/layers`: listed England Grade I only (`listed-england/fetch.mjs:51`); Scotland Category A; Wales Grade I (`listed-wales/fetch.py:38`; Wales has only Grade I and II* in the data); plaques blue plaque or art; ghost signs by brand or group size and "still there"; war memorials photo or Wikipedia link; milestones inscription, listing or photo; Green Man all tier 1.
The README says "a photo, a Wikipedia article or a top grade"; the tooltip omits Wikipedia. The data is authoritative.
Verdict: **MATCH** (same tier column, default on, remembered). Fix the tooltip to the real rule; keep the label "Highlights only".

**WEB-022. Hide visited (default off, remembered).** Hides places whose id is in `visited` (`main.js:135`).
Verdict: **MATCH**.

**WEB-023. Want to visit only (NOT remembered).** Shows only wishlist places, regardless of layer, tier or access, but still inside the "Places near" distance when one is set (`main.js:133-134`). The chip shows the wishlist size in mono. Turning it on adds wishlist "stubs" and fits the map to the wishlist (padding 40, maxZoom 12) (`main.js:283-286`). It is deliberately not saved: the code comment says "it's a view of the wishlist, not a setting" (`main.js:25`). Tooltip: "Show only the places on your list, wherever they are. Download GPX then saves your list."
Verdict: **MATCH** (not remembered). On the phone it may also be a "Saved" tab.

**WEB-024. Access filter and what the values mean.** Three chips, each pressed = shown (the opposite sense to the "Show" group, BUG-018). Hidden values are saved as `hiddenAccess` (`main.js:288-294`). Labels at `modal.js:11`. Meaning from `modal.js:10` ("Whether the public can visit, not opening hours (which would go out of date). Private places are not shown.") and `build-layers.mjs:51-52, 220-221`:

| Stored value | Label | Meaning | Pin variant |
|---|---|---|---|
| `open` (default) | Free public access | anyone can see it without paying; says nothing about opening hours | solid pin |
| `limited` | Paid entry or booking | you can visit but must pay or book | second ring in the layer colour |
| `gone` | Lost or unconfirmed | removed, closed, or the source cannot confirm it is there | white pin with dashed border |
| `unknown` | none | access not stated (all listed buildings by default, 4,418 other records) | plain solid pin |
| `private` | n/a | dropped at build; never reaches the app | n/a |

`unknown` has no label, no filter chip and no pin style, so it cannot be hidden and shows no Access row (BUG-001). A viewer's "gone" report is stored as access `gone` (`main.js:86`), so it joins this filter and drops out of the progress count (`main.js:160`).
Verdict: **MATCH** the three labels and meanings. **ADAPT**: give `unknown` a label ("Access not recorded"), a chip and a pin treatment.

**WEB-025. The filter predicate.** `isShown` (`main.js:132-137`): inside the "near" distance if one is set; then, if "Want to visit only", on the wishlist; otherwise layer is on AND access not hidden AND not (hide visited and visited) AND (not highlights-only OR tier 1). Search text is applied separately by `matches`.
Verdict: **MATCH**, as a pure function in `core/` with a table of tests.

---

## 4. Text search

**WEB-030. Box and debounce.** `#q`, "Search places, artists, writers" (`index.html:26`), 300 ms debounce, trimmed and lower-cased (`main.js:455-466`).
Verdict: **MATCH**.

**WEB-031. Fields searched.** Case-insensitive substring over `name, place, artist, author, group, kind` (`main.js:147-150`). Not searched: `about, note, grade, year, region, grid`. It is one substring (the phrase "angel north" does not match "Angel of the North"), with no accent folding and no ranking. It only covers places that are *loaded and shown*: layers that are off, tier 2 while Highlights only is on, and anything outside the near distance are not found, with no hint that they were left out (BUG-005).
Verdict: **ADAPT**. Keep the same fields and substring behaviour as the baseline. Search the whole database with a visible choice "Everything / Only what is shown" (default: only what is shown, to match the web). Let every typed word match separately, fold accents and case, and say when matches are hidden by a filter ("12 more hidden by filters").

**WEB-032. Bringing matches into view.** With at least 2 characters: exactly one hit zooms there at `max(current, 14)`; several hits fit the map to all of them with 40 px padding and maxZoom 14 (`main.js:460-464`). A 1-character query filters but does not move the map. The list becomes "N matches", alphabetical by name (`main.js:303, 415`).
Verdict: **MATCH**.

**WEB-033. Clearing.** Emptying the box returns to "in view" mode. The map is not moved back (`main.js:459-460`).
Verdict: **MATCH**.

---

## 5. Places near

**WEB-040. Search box and own location.** A floating bar over the top of the map: input "Places near… town or postcode" (`role=combobox`, `enterkeyhint=search`) and a "use my location" button (`index.html:51-63`). On phones the bar starts 56 px from the left to clear the zoom buttons (`style.css:149-151`).
Verdict: **ADAPT**. The phone's location button should also switch on GPS following (section 18). Keep the search bar at the top.

**WEB-041. Geocoding service and what it is asked.** `https://api.postcodes.io` only (`from.js:6`). Calls, in order (`from.js:25-41`): a full postcode (regex `^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$`) calls `GET /postcodes/{q}` and yields one result (label = postcode, sub = admin district); an outward code (regex `^[A-Z]{1,2}\d[A-Z\d]?$`) calls `GET /outcodes/{q}` ("Postcode district, X, Y"); then always `GET /places?q={q}&limit=6` (OS Open Names: label `name_1`, sub = `local_type, district_borough or county_unitary, region`). Every result is a lat/lon pair.
Verdict: **ADAPT**. Offline the phone must still resolve something, so also search the downloaded places (WEB-043) and, if the owner wants, ship a small offline gazetteer of towns (open question). Keep postcodes.io online with a clear fallback.

**WEB-042. Terms of the geocoding service (checked 8 December 2026).**
- https://postcodes.io/docs/overview (fetched 8 Dec 2026): free, open source, "No authentication is required"; serves the ONS Postcode Directory (loaded August 2026), OS Open Names (July 2026) and the Scottish Postcode Directory; breaking changes would use a versioned endpoint; support by email or GitHub. The page states no rate limit, fair-use policy, data licence or attribution wording, and does not document `/places`.
- https://github.com/ideal-postcodes/postcodes.io README (fetched 8 Dec 2026): the software is MIT; it names the three datasets; no data licence, no attribution wording, no rate limit; self-hosting by Docker is offered.
- A web search on 8 Dec 2026 found no first-party terms page; https://postcodes.io/about returned 404. A third-party listing says the data is OGL v3.0, which I could not confirm from postcodes.io itself.
- The web footer's attribution is the project's own reading of the upstream licences: "contains OS data © Crown copyright and database right; Royal Mail data © Royal Mail copyright and database right; National Statistics data © Crown copyright and database right" (`index.html:42`; README says OGL v3.0 and Royal Mail copyright, `README.md:97`).
- Consequences for the app. No key is needed, so no secret ships in the app. There is no published rate limit, so debounce (300 ms as the web does), cache recent results and never fire per keystroke. The viewer's typed place text goes to a third party (the web footer says so; the app's privacy text must too). There is no SLA, so keep the offline fallback. Route calls through the Go server only if the owner wants to hide users' IP addresses from postcodes.io (open question).
Verdict: **MATCH** the endpoints and attribution; **ADAPT** the error handling.

**WEB-043. Suggestions list.** Appears after at least 2 typed characters and 300 ms. Order: remote results (up to 6), then up to 4 loaded places whose name contains the text (needs >= 3 characters; shortest names first; stubs excluded). Each row: a mini layer pin (for places) or a hollow dot (for towns and postcodes), bold name, small grey sub-line (`from.js:83-130`). Offline the remote call throws and only local matches show (`from.js:125`). Keyboard: Up/Down (wraps), Enter takes the highlighted row, Escape closes; blur closes after 150 ms; rows select on `mousedown` so blur does not swallow the tap. Enter with nothing highlighted takes the first result, or sets the field's validity message "Nothing found" (`from.js:139-149`).
Verdict: **MATCH**. On a phone, show the list under the field and keep it above the keyboard.

**WEB-044. Choosing a starting point.** Draws a white-rimmed accent dot and a translucent circle (radius = chosen distance, fill opacity .06, weight 2, colour `--sand`) and fits the map to the circle with 24 px padding (`from.js:63-74`). The input shows the name (blank for "your location").
Verdict: **MATCH**.

**WEB-045. Distance slider and steps.** `min=0 max=13 step=1`; the 14 steps are miles: `[1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100]` (`from.js:9`). Default 10 miles (index 5), restored from the saved index when it is an integer (not range-checked, BUG-014). Label "Within N mile(s) of <name>" (singular at 1); `aria-valuetext` "N miles". The circle resizes live; the list refreshes after 120 ms; on release the map refits to the circle (`from.js:56-60, 162-170`). Distance is as the crow flies (Leaflet's haversine on a sphere of radius 6,371,000 m), from each place's current `ll` (a moved pin counts) to the starting point. Miles are 1,609.344 m. List tags show `fmtMiles`: one decimal under 10 mi, whole miles above, always "mi" (`from.js:13-16`).
Verdict: **MATCH** the steps and default. **ADAPT**: share one haversine in `core/`; add a kilometres setting only if the owner asks (open question).

**WEB-046. What is remembered and what is not.** Remembered in prefs (`main.js:478`): a *searched* starting point (`{name, ll:[lat,lng], step}`) and the slider step. Never remembered: the viewer's own location ("that would be out of date", `from.js:172-174`; also privacy). When the start point is cleared, only `{step}` is kept. On start the saved point is restored quietly (no map move), then the map fits to the circle unless the URL has a hash (`main.js:603`). A failure while restoring must never stop the map loading (regression test `smoke.mjs:108-113`).
Verdict: **MATCH**. On the phone a live GPS fix is also never written to disk.

**WEB-047. Clearing.** A round "x" next to the label clears the start point, hides the slider, and returns the list to "in view" (`from.js:75-81`).
Verdict: **MATCH**.

**WEB-048. Own-location lookup.** `getCurrentPosition` with `timeout: 10000, maximumAge: 60000`. The button is disabled while waiting. On denial it sets only a *tooltip* ("Location blocked: allow it in your browser settings") and a muted style, with no visible message (`from.js:151-159`).
Verdict: **ADAPT**. Use the native permission flow (section 18) with a visible, plainly worded explanation.

---

## 6. List, grouping, ordering, caps, and the map

**WEB-050. What the list shows (`listed()`, `main.js:299-308`).** Four modes, tested in this order:
1. **Want to visit only**: every shown wishlist place. Label "N on your list" (plus " within N mi").
2. **Search text**: every match. Label "N match(es)" (plus " within N mi"); "1 match" singular.
3. **Places near**: everything within the distance. Label "N within N mi of <name>" (own location is named "your location").
4. **Default**: places inside the current map bounds. Label "N in view", re-rendered on every map move (`main.js:484`).
Numbers use `toLocaleString('en-GB')`. The label sits above "Download GPX".
Verdict: **MATCH** the four modes and wording.

**WEB-051. Row.** Mini pin, name (weight 500), grey second line `[artist or author] · [place, else kind, else layer.kinds[grade]]`, and a right-hand mono tag: if visited, "✓ 5 Dec 2026"; else "★" if wanted; else the distance in near mode; else "×N" for multi-part places. Visited tags take the visited colour (`main.js:310-320`). Tapping opens the card, centres the map at zoom >= 14 and closes the phone sheet.
Verdict: **MATCH**.

**WEB-052. Grouping and order, default and search modes.** Grouped under layer headings in manifest order, heading "Layer · N" with the layer switch (WEB-016). Inside a layer: nearest to the map centre first in the default mode; alphabetical by `localeCompare` in search mode (`main.js:414-426`).
Verdict: **MATCH**. Use a fixed `en-GB` collation so every phone sorts alike.

**WEB-053. Near mode.** One section "Nearest first", a strip of layer chips with counts and switches, then rows sorted by distance. It is also used when "Want to visit only" and a distance are both on (the chip strip is skipped) (`main.js:384-412`).
Verdict: **MATCH**.

**WEB-054. Cap.** `LIST_CAP = 200` rows (`main.js:10`). In grouped modes the budget is spent layer by layer in manifest order, so early layers can use it all and later ones vanish while their headings still show full counts (BUG-006). Messages: near, "Showing the nearest 200 of N. Shorten the distance to narrow the list."; other modes, "Showing the nearest 200 of N. Zoom in to narrow the list." (also said in search mode, where the order is alphabetical).
Verdict: **ADAPT**. A virtualised list needs no cap for scrolling. Keep the "N in view" count and share the budget fairly, or sort globally.

**WEB-055. Empty states (exact words).**
- Wishlist and near: "Nothing on your list within this distance."
- Wishlist: "Your list is empty. Open a place and tap "Want to visit" to add it."
- Near: "Nothing within this distance. Move the slider further, or turn on more layers."
- Search: "No places match. Try another word, or turn on more layers."
- Default: "No places in view. Zoom out, move the map or turn on more layers."
Verdict: **MATCH**.

**WEB-056. Progress line.** At the top: "**N** of M places shown visited", where M = shown places that are not `gone` and N = those visited (`main.js:159-163`). It follows every filter and the near distance.
Verdict: **MATCH**, computed in SQL so it is exact.

**WEB-057. Map and list in step.** `refreshAll` redraws markers, list, progress, layer chips, footer credits and the Share button (`main.js:441`). Only places that pass `isShown` and `matches` are drawn.
Verdict: **MATCH**.

**WEB-058. Footer.** Static credits (`index.html:40-47`): where data is kept, the postcodes.io note with three copyright lines, position sources ("OS grid references, Wikidata, OpenStreetMap and photo locations; approximate ones are marked"), photo sources, data licences, map credit, per-layer credits, and a "Source and corrections" link to the GitHub repo.
Verdict: **MATCH** the content, in an About screen reachable from the menu. Update the first sentence: the data is on the device and the account is on the server.

---

## 7. Pins, icons and clusters

**WEB-060. Pin construction.** A circular `divIcon`, 20 px (24 px when `count > 1`), anchored at its centre; fill `--c` (layer colour); glyph colour `--k` (layer ink, white everywhere today) drawn at 11 px; 2 px white border; shadow `0 1px 3px rgba(0,0,0,.45)` (`main.js:63-79`, `style.css:72-74`). The marker has `title = name`, a hover tooltip (desktop) and is keyboard focusable.
Verdict: **MATCH** the look. A native map needs each (layer, variant) rendered to a bitmap once and cached.

**WEB-061. Variants (CSS classes on the pin).**
- Access `limited`: white border plus a second ring in the layer colour (`0 0 0 2px #fff, 0 0 0 4px var(--c)`, `style.css:75`).
- Access `gone`: white fill, glyph and 2 px **dashed** border in the layer colour (`style.css:77`).
- `multi` (count > 1): 24 px.
- `visited`: a 13 px dark (`#1d2320`) disc with a white tick, top right at (-7, -6), white ring (`style.css:78`).
- `wanted`: a 13 px gold (`#eda100`) disc with a star, top left at (-7, -7) (`style.css:79`).
- `mini` (16 px; used in lists, chips, suggestions): no shadow, no badges, thinner border (`style.css:80-81`).
- A moved pin is not marked as moved.
Verdict: **MATCH**. Add a variant for `unknown` (BUG-001). Visited and wanted badges can appear together.

**WEB-062. Glyph set (`js/icons.js`, 12x12 viewBox, stroke or fill `currentColor`).** 23 glyphs defined; 18 used by the manifest: `cairn, figure, spiral, star, stones, well, leaf, tower, fingerpost, columns, tree, cave, rock, book, plaque, poppy, ghost, frame`. Defined but unused: `fold, horse, cross, sign, milestone` (`icons.js:2-26`). An unknown name falls back to `star` (`icons.js:28`). Some glyphs use the layer colour as a cut-out via `var(--c)`.
Verdict: **MATCH**. Keep the path data in `core/` as data and render it in both places; the art is the project's own and MIT.

**WEB-063. Clusters.** `markerClusterGroup` with `chunkedLoading`, `disableClusteringAtZoom: 14`, `maxClusterRadius: 44`, `showCoverageOnHover: false`, and library defaults for spiderfy and click-to-zoom (`main.js:51-61`). Cluster badge: a round panel-coloured disc with a 3 px `--sand` border, bold 12 px count in `en-GB` grouping ("1,234"), diameter 30 px under 10, 36 under 100, 42 under 1,000, else 48 (`main.js:56-60`, `style.css:84`). Clusters are not coloured by layer and do not reflect visited. From zoom 14 up every pin is individual.
Verdict: **MATCH** the sizes and rule. **ADAPT**: with up to about 120,000 points a phone needs native clustering or a spatial index query for the visible area, never one object per place (BUG-016).

**WEB-064. Map and tiles.** Start view `[54.4, -2.8]` zoom 6; tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, max zoom 19; attribution "© OpenStreetMap contributors" (`main.js:45-49`). The map position is never remembered (BUG-013).
Verdict: **ADAPT**, and this matters for "works offline". The OSM Tile Usage Policy (https://operations.osmfoundation.org/policies/tiles/, fetched 8 Dec 2026) says: offline use "is not permitted"; bulk download is "any pre-emptive fetching of tiles other than those a user is actively viewing" (including pre-seeding areas and building `.mbtiles`); apps must send their own distinct User-Agent (library defaults "will be blocked"); responses must be cached per their headers (at least 7 days if headers cannot be read); attribution must be visible; the service is best effort and can be withdrawn; native apps without a Referer are acceptable. So the app cannot pre-download OSM tiles. Offline needs a tile provider that allows it, a plain background with the places alone, or only tiles cached through normal viewing. Flag for the owner and the map-tiles researcher.

---

## 8. The place card

Opened by tapping a pin or list row, or an `#id` link. On the web it is a `<dialog>` at most 560 px wide that scrolls. On the phone use a bottom sheet or full page. Order, top to bottom:

**WEB-070. Photo block.** 3:2 area, `max-height: 42vh`, black background, image `object-fit: cover`. Previous/next round buttons (hidden with one photo), a mono counter "2 / 4" bottom right, alt text "<Name>: photo by <artist>". It wraps round at the ends. Left/Right arrow keys work. At most 4 photos (the build keeps the newest dated photo among them). No swipe, pinch or full screen. A place with no photos hides the photo block and credit line, and the close button turns to the panel colour (`modal.js:106-130`, `style.css:92-96, 115`).
Verdict: **ADAPT**. Add swipe, pinch and a full-screen view. **No photos are stored offline** (owner requirement), so an offline card shows a neutral placeholder ("Photo available online") and keeps the credit text from the database. Geograph copies are relative paths (`data/photos/geograph/<id>.jpg`) and need the public site's base URL in the app.

**WEB-071. Credit line.** `Photo: <artist link>, <licence link>, via <Geograph|Wikimedia Commons>` (`modal.js:119-129`). The artist links to the photo page (`p.page`). The licence links to the licence text when recognised: `CC BY` or `CC BY-SA` + version + optional port code ("3.0 de") to `creativecommons.org/licenses/by[-sa]/<v>/[port/]`; `CC0` to the CC0 deed; `Public domain` or `PD...` to the public-domain mark; anything else is shown unlinked (`modal.js:60-66`). "Geograph" is chosen when the page host ends with `geograph.org.uk`. In the data the artist is capped at 80 characters (63 hit the cap), and 56 artist strings contain wiki clutter such as "(talk)" or "Required citation is…" (measured).
Verdict: **MATCH** (a licence requirement). **ADAPT**: tidy artist text at build time; keep the licence link tappable.

**WEB-072. Eyebrow, name, place.** Eyebrow = layer name, plus " · <group>" when the group is neither the layer's name (singular or plural) nor the artist, with a dot in the layer colour; name as H2 in the serif face; the place in grey beneath (`modal.js:146-149`).
Verdict: **MATCH**.

**WEB-073. About and note.** An About paragraph (max 62 characters wide) if present; a note paragraph, smaller and grey (`note` is curated caution text such as "Cass closed its Goodwood park…"). Both hidden when empty.
Verdict: **MATCH**.

**WEB-074. Facts table, in this order, each row only when it has a value (`modal.js:165-189`):**
1. **Artist** (`artist`)
2. **Writer** (`author`)
3. **Type**: `kind` or `layer.kinds[grade]`, then " (N)" when `count > 1`
4. **Date** (`year`; listed buildings read "Listed 1990")
5. **Access**: the label from WEB-024 (nothing for `unknown`)
6. **Last seen** (always shown; WEB-075)
7. **Grid ref** (`grid`, mono, e.g. "SU 61641 01237")
8. **Lat, long** (mono; up to 5 decimals), plus " (approx.)" when `approx`
9. **Source** (WEB-077)
Then the line "Data: <layer attribution>" (small, grey).
Verdict: **MATCH** the order and labels. **ADAPT**: add "Copy coordinates" and, with GPS on, a distance and bearing row.

**WEB-075. "Last seen" rules (`modal.js:13-46`).** Evidence, newest first: the viewer's own visit, a dated photo, or an OSM survey date. The data's `seen` (a date, possibly partial) and `seenBy` (`photo` or `osm <type> <id>`) are computed at build time as the newest of photo dates and OSM `check_date`/`survey:date` (`build-layers.mjs:225-232`; upload and edit dates do not count, per README). Rendering:
- The viewer's visit wins when they have one and either there is no data date or their date is >= the data date (ISO string comparison): "5 December 2026, by you".
- Else `seenBy = photo`: "<date>, in a photo by <who> (see photo)". `who` is the artist of the first photo whose `date` equals `seen`, with a leading "Photo by", "Photograph by" or "Photo:" removed, or "unknown". "(see photo)" links to that photo's page.
- Else `seenBy` starts with `osm `: "<date>, checked on the ground by an OpenStreetMap mapper", linking to `openstreetmap.org/<type>/<id>`.
- Else: "No dated evidence yet" (muted).
- If the date's year is more than 10 below the current year, append " · may have changed since" (amber).
Dates read "5 December 2026", "December 2026" or "2026" by precision (`fmtPartial`).
Verdict: **MATCH** exactly, in `core/`, with a unit test for every branch (including partial dates and the edge `year < currentYear - 10`).
Reading taken: "10 years" is a calendar-year comparison, so in 2026 a 2016 date is not stale but a 2015 date is.

**WEB-076. Directions and More info.** Directions = `https://www.google.com/maps/dir/?api=1&destination=<lat>,<lon>` in a new tab (`modal.js:191`). More info = the record's `url`, else rebuilt from `layer.urls` + id (`urlFor`), hidden when none (`modal.js:192-194`).
Verdict: **ADAPT**. Directions opens the phone's maps app (a `geo:` URI on Android, Apple or Google Maps on iOS); More info opens the system browser.

**WEB-077. Source row.** The row lists links built from `src` (a `;`-separated string), plus `wikidata`, and for compact layers from the id (`modal.js:69-104`). Recognised: `wikidata Q…` to "Wikidata Q…"; `osm node|way|relation N` to "OpenStreetMap"; `commons File:…` to "Wikimedia Commons"; `geograph N` to "Geograph"; `openplaques N` to "Open Plaques"; `nhle N` to "Historic England list entry N"; `hes LBn` to "Historic Environment Scotland LBn"; `cadw N` to "Cadw record N"; `gcr` to "Geological Conservation Review site …" (no link); `lpo` to "Limestone Pavement Order …" (no link). Repeats collapse to "OpenStreetMap (2)". Anything else is shown as text; the literal `hand` becomes "Placed by hand"; a trailing " (official list)" is removed. Internal strings such as "london-ghostsigns faded-ghostsign" leak through (BUG-020).
Verdict: **MATCH**. Clean up the leaking ones.

**WEB-078. Actions, in order.**
1. **Mark as visited** (primary, green); once done it reads "✓ Visited 5 Dec 2026 · Undo" in the visited colour. One tap marks today; tapping again clears it, with no confirmation.
2. **☆ Want to visit** / "★ On your list" (`aria-pressed`; gold border when on).
3. **Directions**
4. **Show on map** (closes the card; `setView` at zoom 15)
5. **More info** (only when a link exists)
Verdict: **MATCH** the words and order. **ADAPT**: add "Report" (section 10) and let the viewer set the visit date.

**WEB-079. "Your corrections" section.** Heading "Your corrections"; buttons **Move pin** and **Mark as gone** / "Not gone after all"; a line "You moved this pin N m on 5 Dec 2026. Put it back" and "You marked this as gone on 5 Dec 2026."; the dated notes list, each with "Delete"; a note field ("Add a note: what you found, how to reach it, its state…") with "Add note"; and the hint "Kept on this device until you use Share changes in the list." (`index.html:96-110`, `modal.js:205-236`). A change re-renders the card in place, keeping scroll and photo index.
Verdict: **ADAPT**; see section 10.

**WEB-080. Dialog behaviour.** A backdrop click, the round close button or Escape closes it. Opening sets the hash to `#<id>` with `replaceState` (no history entries); closing removes it (`modal.js:198-200, 255-256`).
Verdict: **ADAPT**. The Android back gesture closes the card; deep links replace the hash.

---

## 9. Visited, wishlist and storage (exact shapes)

Storage is `localStorage`, every access guarded so a blocked store falls back to memory (`store.js:1-10`). Values are JSON. The `storage` event keeps browser tabs in step (`main.js:514-518`). Line numbers below are in `store.js`.

| Key | Shape | Notes |
|---|---|---|
| `goldsworthy-visited-v1` | `{ "<place id>": "YYYY-MM-DD" }` | the date is *today in UTC* (`new Date().toISOString().slice(0,10)`, `:16-19`); the key name is kept from the original Goldsworthy map so older visits carry over; toggling again deletes the entry |
| `detour-wanted-v1` | `{ "<place id>": { "d": "YYYY-MM-DD", "cat": "<layer key>", "name": "<name>", "ll": [lat, lon] } }` | name, layer and position are copies, so the wishlist works without its layer loaded (`:28-38`) |
| `detour-edits-v1` | `{ "<place id>": { "cat": "<layer>", "name": "<name>", "from": [lat, lon], "notes": [{ "d": "YYYY-MM-DD", "text": "…" }], "ll"?: [lat, lon], "moved"?: "YYYY-MM-DD", "gone"?: "YYYY-MM-DD" } }` | `from` is the *original* position; an entry with no `ll`, no `gone` and no notes is deleted (`:43-62`) |
| `detour-prefs-v1` | `{ "shownLayers": [keys], "hiddenAccess": ["open"\|"limited"\|"gone"], "hideVisited": bool, "highlightsOnly": bool, "near": null \| {"step": int} \| {"name","ll":[lat,lng],"step"}, "openFams": ["<group label>"] }` | written as `{...old, ...new}`, so obsolete keys such as `hiddenLayers` linger (`main.js:33-36`) |

Edits are saved after each change as the whole object via `update(s, change)`, where `change` is one of `{ll:[lat,lon]|null}`, `{gone:bool}`, `{note:text}`, `{dropNote:index}`. A saved pin position is rounded to 6 decimals (`main.js:546`).
Verdict: **MATCH** the semantics and ids, so web and phone can share an import/export. **ADAPT** the storage: local SQLite tables for visits, wishlist and prefs, synced to the server after sign-in. Provide a one-time import of these web JSON shapes (paste or file) so existing visits are not lost. Make visited dates local dates (BUG-009). Keep `wantedOnly` out of storage.

---

## 10. Corrections ("edits") and the file the maintainer merges

**WEB-090. Move pin.** "Move pin" closes the card and the sheet, zooms to at least 17, and shows a larger ringed pin (36 px, scaled glyph) that can be dragged, or the map can be tapped. A bar says "Drag the pin, or tap the map, to where <Name> really is." then "Moved N m. Save when it sits on <Name>." with **Cancel** and **Save position** (`main.js:520-558`, `style.css:255-261`). Saving stores `ll` and `moved`, keeps the original in `from`, and reopens the card. "Put it back" removes `ll`.
Verdict: **ADAPT**: a fixed crosshair with the map moving under it, a "Use my position" button with the GPS accuracy (geocaching style), and a warning for large moves.

**WEB-091. Mark as gone.** A boolean with a date. Effects: access shows as `gone` ("Lost or unconfirmed"), the pin goes dashed, and it is excluded from progress. Undo is "Not gone after all".
Verdict: **ADAPT**. The owner wants richer statuses: visited, wrong location, could not find, condition, needs maintenance, plus free text. Keep "gone" as one of them, mapped to the web's `gone`.

**WEB-092. Notes.** Free text with no length limit, stored with a date, each with "Delete" and no confirmation (`modal.js:218-225`).
Verdict: **MATCH**, with a length limit (set by the server design) and a confirmation only once synced.

**WEB-093. "Share changes (N)".** Shown in the list footer only when corrections exist (`main.js:562-566`). It builds this file and shares it via the system share sheet (`navigator.share` with a `File`), else downloads `corrections-YYYY-MM-DD.json`:

```json
{
 "app": "Interesting Rocks",
 "site": "<origin + pathname of the page>",
 "exported": "2026-12-08T10:15:00.000Z",
 "changes": [
  { "id": "<place id>", "layer": "<layer key>", "name": "<name>", "from": [lat, lon],
    "to": [lat, lon], "moved": "YYYY-MM-DD",
    "gone": "YYYY-MM-DD",
    "notes": [ { "d": "YYYY-MM-DD", "text": "…" } ] }
 ]
}
```
`to` and `moved` appear only when the pin was moved, `gone` only when marked, `notes` only when non-empty (`main.js:567-579`).
Verdict: **ADAPT**. The app submits to the server after sign-in. Keep an "Export my reports" file in this exact shape (extra keys such as a `"version"` are ignored by the script) so the maintainer pipeline keeps working.

**WEB-094. What `scripts/layers/apply-corrections.mjs` expects** (`apply-corrections.mjs:11-48`). Usage: `node scripts/layers/apply-corrections.mjs FILE [--write] [--publish-notes]`. It reads `changes[]` and `exported` (its first 10 characters become the correction date; default today). For each change it needs `id` and `layer` (else it skips silently). It writes into `scripts/layers/overrides.json` under `overrides[layer][id]`:
- `to`: `ll: to`, `approx: false`, `from: c.from`, and prints "moved N m" (haversine of `from` and `to`; throws if `from` is missing);
- `gone` (truthy): `access: 'gone'`;
- notes: only with `--publish-notes`, as `addNote: "Reported <d>: <text> Reported <d>: <text>"`; otherwise reported as "kept private";
- `date` = the export day.
Without `--write` it only prints a dry run. `build-layers.mjs` finds overrides by `src`, `id` or `stableId` and ignores `by, date, from` (`build-layers.mjs:193-202`). Not handled: a report that a place is back (no un-gone), coordinate range checks, duplicates, authorship, and any status other than moved/gone/notes (BUG-022).
Verdict: **MATCH** the field names for moves, gone and notes, and extend rather than replace the script. New status kinds should be extra keys that the script ignores until it learns them.

---

## 11. GPX export

**WEB-100. "Download GPX".** A button in the list header, disabled when the list is empty. It exports exactly what `listed()` returns (the full match set, not the 200-row cap) in the current mode: in view, search matches, near, or wishlist. File names `interesting-rocks.gpx` or `want-to-visit.gpx` (`main.js:445-453`). Format (`gpx.js:4-26`): GPX 1.1; `creator` and `<metadata>` name "Interesting Rocks"; link to the site; time = now. One `<wpt lat lon>` per place with `<name>`; `<desc>` = layer name, place, about, note, "Grid ref X", access label, "Visited <ISO date>" joined by ". " (empties dropped); `<link href="<site>#<id>"><text>name</text></link>`; `<type>` = kind else layer name. Text is XML-escaped (`& < > "`). A moved pin exports at its new position. Delivery is a temporary `<a download>` blob link (`gpx.js:28-37`).
Verdict: **ADAPT**. Use the system share sheet and keep the same fields. Use the public site URL in links, and fix BUG-017.

---

## 12. Links of the form `#id`

**WEB-110.** A fragment `#<place id>` opens that place (`main.js:610-626`). If it is not loaded the app loads *every file of every layer*, adds the layer to the shown set, turns Highlights only off when the place is tier 2, re-renders, zooms to 14 and opens the card. A `hashchange` with no card open does the same. Opening a card writes the hash (`replaceState`); closing removes it. The README and the GPX links promise this format (`README.md:13`).
Verdict: **MATCH**. The app registers App Links for `https://edwh.github.io/interesting-rocks/#<id>` (fragments need care) and a custom scheme. An unknown id shows a polite "That place is not in this version of the map". Opening a link must not change saved layer choices.

---

## 13. Phone layout (<= 760 px) in the web app

**WEB-120.** The map is full screen. The list is a bottom sheet 72% high with rounded top corners; a floating "List" button (centred, bottom, above the safe area) opens it; a handle (tap, or swipe down more than 70 px) and a round close button close it; focus moves to the close button on open; choosing a row closes the sheet. The header hides the lede paragraph, the title shrinks to 22 px, groups tighten, and switches and toggles get larger touch targets (`main.js:486-512`, `style.css:117-124, 197-237`). "Places near" floats at the top (left 56 px). The loading pill floats above the List button.
Verdict: **ADAPT**. This is already the phone design: keep map, floating List button, search on top and bottom sheet, and add a tab bar or menu for Saved, Reports and Account.

---

## 14. Wording and tone

British English, sentence case, plain and short, second person ("Your list", "Tap a place"), no exclamation marks, no emoji (it uses ✓ ☆ ★ and the middle dot), no jargon (it says "pin", "layer", "highlights", never "POI" or "category"), honest about uncertainty ("Lost or unconfirmed", "No dated evidence yet", "may have changed since", "approx."), and no nagging. Miles, not kilometres. Dates read "5 Dec 2026" in lists and "5 December 2026" in prose. Numbers have thousands separators. Calls to action are verb first: "Mark as visited", "Move pin", "Add note", "Share changes (2)", "Download GPX", "Show on map", "More info", "Put it back", "Undo". Strings to reuse exactly are quoted throughout. Tagline: "Land art, sculpture and odd corners of Britain. Tap a place for photos and directions, and mark it visited."
Verdict: **MATCH**. New strings for reports, sign-in and notifications follow the same rules.

---

## 15. Accessibility affordances to keep

- Every form control has a label or a `visually-hidden` label; search fields use `type=search` and `enterkeyhint`.
- Places near is a proper combobox/listbox: `role=combobox`, `aria-autocomplete=list`, `aria-controls`, `aria-expanded`, `aria-activedescendant`, options with `aria-selected`. The status line is `aria-live=polite`. The slider has `aria-valuetext` ("10 miles").
- Toggles use `aria-pressed`; layer-off switches use `role=switch` with `aria-checked` and `aria-label`; groups use `details/summary`; Filters and List buttons use `aria-expanded` and `aria-controls`.
- The place card is a `<dialog aria-labelledby>`. The sheet close button takes focus on open. The focus ring is a 2 px `--sand` outline (`:focus-visible`).
- `role=status` on the loading pill and the Undo bar; `[hidden]` always wins (`style.css:19`).
- Markers are keyboard focusable with titles; photos have alt text; carousel buttons are labelled and arrow keys work.
- Layer is conveyed by glyph as well as colour; access by shape (ring, dash) as well as colour.
- Phone touch targets are enlarged (switches have a 10 px invisible margin); safe-area insets are respected; `prefers-reduced-motion` disables transitions; dark mode follows the system.
Measured contrast (WCAG ratios, computed 8 Dec 2026): muted text on panel 5.58:1; link colour on panel 5.69:1; white on the green primary button 6.24:1. White glyph on the orange "people" colour 3.20:1 and on the red "art" colour 3.95:1 (decorative glyph, but under 4.5:1). Dark mode: **white on the pressed-toggle colour 2.95:1 and on the primary button 2.45:1, which fail** (BUG-002). The "gone" grey on the panel is 3.02:1.
Verdict: **MATCH** everything. Add TalkBack and VoiceOver labels for pins, a text alternative for access on list rows (currently shape only), and fix the contrast failures. Any haptic or sound cue for "near" needs a visible equivalent.

---

## 16. Visual language to carry over

Source: `style.css:2-16`, `index.html:8-9`.
- **Fonts** (the web loads them from Google Fonts, a privacy and offline problem; bundle the files in the app, all are under the SIL Open Font Licence): *Newsreader* (variable, optical size 6-72, weights 400 and 600) for the title, place names (H2 24 px/1.2, 600) and the progress count (20 px); *IBM Plex Sans* 400/500/600 for everything else at 15 px/1.5; *IBM Plex Mono* 400/500 for numbers, dates, counts, grid refs and coordinates (12-12.5 px).
- **Colour tokens, light:** bg `#eceeea`, panel `#f7f8f5`, ink `#1d2320`, muted `#5d665f`, rule `#d3d8d0`, open (green, primary button) `#3f6b35`, limited (amber) `#b07a17`, gone `#8b918a`, sand/accent `#a5442b` (links, focus, selected toggles, clusters, own-location marker), visited `#a5442b`.
- **Dark:** bg `#151917`, panel `#1c211e`, ink `#e3e7e1`, muted `#9aa49c`, rule `#2e3631`, open `#7fb36f`, limited `#e0a84a`, gone `#7a827b`, sand and visited `#e07a5c`.
- **Layer colours** by family: art `#e34948`, old Britain `#6250d6`, listed `#5b6770`, nature `#008300`, people `#eb6834`, museums `#2a6fb0`; glyph ink white. Badges: visited `#1d2320` with a white tick; wanted `#eda100` with a dark star.
- **Shape and spacing:** radii 4 (old chips), 5 (buttons, inputs), 6 (panels), 8 (dialog, move bar), 12 (sheet top), 999 (toggles, pills). Content padding 20 px (16 px on phones plus safe area). Gaps 6, 8, 10, 14. Hairline `1px solid var(--rule)` between list rows. Section headers 11 px uppercase, `letter-spacing: .08em`, muted. Shadows: `0 1px 6px rgba(0,0,0,.2)` (floating bars), `0 12px 40px rgba(0,0,0,.35)` (dialog), `0 -8px 30px rgba(0,0,0,.25)` (sheet).
- **Components:** buttons 14 px/500, padding 9x14, 1 px rule border on `--bg`; primary = green fill, turning visited colour when done; toggles are pills, filled with the accent and a leading ✓ when on; tiny buttons for All on/off; link buttons underlined in the accent.
- **Map feel:** OSM standard tiles, soft grey panels, one warm accent, no illustrations.
Verdict: **MATCH**. Define these as design tokens in one place. Do not port the dead rules (`.bar`, `.dot`, `.filters`, `.chip .tick`; `style.css:37-39, 47, 50, 57-60, 82`).

---

## 17. Things that only make sense in a browser (drop or replace)

| Item | Where | Verdict |
|---|---|---|
| Leaflet and MarkerCluster from unpkg with SRI | `index.html:10-11, 115-116` | DROP; use the native map chosen by the stack research |
| Google Fonts links and preconnect | `index.html:8-9` | DROP; bundle the fonts |
| `localStorage` and the cross-tab `storage` event | `store.js`, `main.js:514` | DROP; SQLite and server sync |
| `<dialog>`, backdrop click, `showModal` | `modal.js` | DROP; native sheet or page |
| `history.replaceState` with `#id` | `modal.js:200, 256` | DROP; deep links and back stack |
| `navigator.share` with a File; blob download fallback; hidden `<a download>` | `main.js:567-579`, `gpx.js:28-37` | REPLACE with Capacitor share and filesystem plugins |
| `navigator.geolocation` single fix | `from.js:151` | REPLACE with a native location plugin |
| Hover tooltips on pins; `title` hints | `main.js:75` and many `title`s | DROP or REPLACE with visible text |
| Mouse-down selection trick for suggestions | `from.js:110` | DROP |
| Up/Down keys in the suggestion list | `from.js:139-148` | KEEP for hardware keyboards |
| `setCustomValidity("Nothing found")` | `from.js:129` | REPLACE with an inline message |
| Fetching 36 JSON files lazily | `main.js:92-130` | REPLACE with one database download |
| Reading `location.hash` | `main.js:603, 607, 626` | REPLACE |
| Web footer, "Source and corrections" link | `index.html:40-47` | MOVE to About |
| 760 px media queries, desktop side panel | `style.css` | ADAPT; phone first, optional tablet layout |

---

## 18. Things a phone app should add that the web cannot do

These are new rows from the owner's brief and the geocaching model, not parity.
- **GPS following**: a blue "you are here" dot with accuracy circle and a "centre on me" button; list distances update as you move; "Places near" can follow you instead of a fixed point (never stored, WEB-046).
- **Compass and bearing**: an arrow and distance to a chosen place, as the crow flies, usable offline; a heading cone on the dot; a calibration hint.
- **Offline**: a first-run download of the places database (about 7 MB gzipped for all 119,573 places without images, about 3 MB for the default-on highlights; measured), versioned, resumable and updatable. Photos are not stored (owner requirement) and the card says so when offline. The map background offline is limited by the OSM policy (WEB-064).
- **Proximity alerts ("buzz when near")**: background location, geofence or sampled-distance checks against the places the viewer chose (wishlist, unvisited, chosen layers); vibration plus a rich notification (photo, name, distance, quick actions "Mark as visited", "Directions"); per-layer and radius settings, quiet hours, a daily cap, battery-aware sampling, and a visible "what is tracking me" status. Platform limits (Android geofence cap, background-location permission, notification channels) belong to other researchers.
- **Sign in by magic link** and server sync of visits, wishlist and reports; sign out; delete my data.
- **Reports in the geocaching mould**: visited, could not find, wrong location (with "use my position" and the GPS accuracy), condition, needs maintenance, and notes. Whether report photos are allowed is the owner's call. Show moderation status to the reporter.
- **Suggest a data source**, tucked away (settings or About), as a short form.
- **Native sharing and open-with**: directions in the viewer's maps app; share a place as a link.
- **A "Nearby" screen** sorted by live distance; large-text and haptic settings.
- **Privacy surface**: what is stored, what leaves the device (place search text goes to postcodes.io; reports and visits go to our server when signed in).

---

## 19. Bugs and rough edges in the web code that the app must not inherit

- **BUG-001. `unknown` access has no UI.** `ACCESS` (`modal.js:11`) lacks `unknown`, so those places have no Access row, no filter chip, no pin variant and an empty label in GPX, yet it is the default for all 60,511 listed buildings and 4,418 other records. `hiddenAccess` can never hold it.
- **BUG-002. Dark-mode contrast.** White on dark `--sand` (#e07a5c) is 2.95:1; on dark `--open` (#7fb36f) 2.45:1 (pressed toggles, expanded Filters button, badge, primary button; `style.css:112, 159, 169, 170`).
- **BUG-003. A place with no id.** The ghost sign "&" has no `id` because its name slugifies to nothing (`build-layers.mjs:237`). Its link would be `#undefined` and visited or wishlist entries would key on `undefined`. The app schema must make `id` NOT NULL and the build must fall back to a hash.
- **BUG-004. Stale distance after moving a pin.** `dist()` caches per `nearVersion` (`main.js:38-43`) and `applyEdit` changes `s.ll` without bumping it, so list order and tag can be wrong until the start point changes.
- **BUG-005. Search is silently filtered.** It only covers loaded, shown places (layers on, tier 1 under Highlights only, within distance). Someone searching for a tier 2 or switched-off place gets "No places match" with no explanation.
- **BUG-006. The list cap eats later layers.** The 200-row budget is spent in manifest order (`main.js:416-426`); headings show the full count while fewer rows follow. "Showing the nearest 200" is wrong in search mode (alphabetical).
- **BUG-007. Failure is silent.** `loadFile` swallows errors (`main.js:107`); `start()` has no error handling, so a failed `layers.json` fetch leaves a blank page. No offline message, no retry.
- **BUG-008. Location denial is invisible on a phone.** Only a `title` and a CSS class (`from.js:158`).
- **BUG-009. Visited date is the UTC date and cannot be chosen** (`store.js:16-19`, `:33`). Between 00:00 and 01:00 British Summer Time it records yesterday.
- **BUG-010. The wishlist snapshot goes stale and stubs look like highlights.** `wanted` stores `ll` and `name` once. Stubs carry `tier: 1` and `access: 'open'` even for tier 2 places (`main.js:144`), and edits are not applied to them.
- **BUG-011. New layers never reach existing users**, because `shownLayers` is saved as a complete list (`main.js:599`).
- **BUG-012. A hash link loads all 34 MB**, one file at a time (`main.js:615`).
- **BUG-013. The map does not remember where you were** (always Britain at zoom 6, or fits the start point).
- **BUG-014. The saved slider step is not range-checked** (`from.js:47`); a changed STEPS array would make `STEPS[step]` undefined.
- **BUG-015. Prefs accumulate obsolete keys** (`main.js:34`). Version and migrate prefs.
- **BUG-016. Up to about 100,000 DOM markers** are created when Highlights only is off and every layer is on (`main.js:152-157`; every place gets a cached `L.marker`).
- **BUG-017. GPX details.** `<type>` for a listed building is the layer name, not "Listed building, Grade II*" (the list row and card use `layer.kinds[grade]`); links use `location.origin + pathname`, so a file exported from the app or a local server points nowhere public; control characters are not stripped (XML 1.0 forbids them); no `<sym>`.
- **BUG-018. The Access chips mean the opposite of the Show chips.** In Show, pressed = the filter is on (narrowing); in Access, pressed = that kind is shown. The badge counts hidden access kinds as active filters. Choose one meaning.
- **BUG-019. Destructive actions act at once.** "Delete" on a note and "Put it back" have no undo; the visited button's "Undo" removes the date permanently.
- **BUG-020. The Source row leaks internal strings.** Up to 1,196 records have a `src` starting `london-ghostsigns` (for example "london-ghostsigns faded-ghostsign"), and the "&" record has a trailing space.
- **BUG-021. Share crashes on a malformed edit.** `e.notes.length` throws when an entry has no `notes` array (`main.js:569`); storage is trusted without validation.
- **BUG-022. `apply-corrections.mjs` limits** (WEB-094): crashes when `from` is missing and `to` is present; no coordinate range check; "gone" can never be reversed; no handling of duplicate or conflicting reports; does not check that `layer` matches the id; the date used is the *export* date, not the report date.
- **BUG-023. Photo credit clutter.** 56 artist strings contain "(talk)", "Required citation is…" or markup; 63 are truncated at 80 characters.
- **BUG-024. Hover-only information.** The pin name tooltip and layer descriptions (`title`) do not exist on touch.
- **BUG-025. Tooltip vs README.** The Highlights only tooltip omits the Wikipedia rule that the README and some fetch scripts use.
- **BUG-026. Dead CSS** from older versions (`.bar`, `.dot`, `.filters`, `.chip .tick`).
- **BUG-027. Search is a whole-phrase substring** ("angel north" finds nothing), with no accent folding.
- **BUG-028. The list re-renders for a closed panel.** `moveend` rebuilds the whole list even when the sheet is hidden (`main.js:484`); wasteful on a phone.
- **BUG-029. Paths are page-relative.** `fetch('data/layers.json')` and the hosted Geograph photo `src` need absolute base URLs in the app.
- **BUG-030. Map tiles are not for offline.** Not a web bug, but a trap for the app (WEB-064).
- **BUG-031. Privacy wording will be wrong in the app.** "Your visited list, wishlist and location stay in this browser" is untrue once accounts exist.

---

## 20. Test-suite pointers

The only existing test is a Playwright smoke test, `scripts/test/smoke.mjs`. By default it loads Playwright from the other app's `node_modules` (`smoke.mjs:6`); the new suite must not depend on that path. It covers: 5 folded layer groups; Filters hidden at start; no stray panels on load (`#movebar, #from-range, #from-sugg, #maploading, #share-edits`); All off then All on; "Find a layer"; the Highlights toggle; search opening the Angel of the North; the photo credit pattern `Photo: .+(CC|Public domain)`; "Last seen" present; a ghost-sign deep link at Roy Reed's position with credit; the whole corrections cycle (gone, note, move, shared file shape, merge script dry run, survival over a reload); Places near a postcode (`PR3 2NX`) with the label "within 10 mi of PR3 2NX"; reload with a remembered starting point; phone viewport sheet open and close; and "no console errors".

Parity tests the phone app should have (deterministic, no network): `core/` unit tests for the `isShown` predicate (WEB-025), search fields (WEB-031), compact-record rebuild (WEB-005), `lastSeen` branches (WEB-075), licence URL mapping (WEB-071), source refs (WEB-077), `fmtMiles` and STEPS (WEB-045), list ordering and counts per mode (WEB-050, 052, 053), a GPX golden file (WEB-100), the correction file shape and a round trip through `apply-corrections.mjs` (WEB-093, 094), the progress count (WEB-056), pin variants (WEB-061), and id presence and uniqueness over all of `data/` (WEB-006, BUG-003).

---

## Sources checked on 8 December 2026

- OSM Tile Usage Policy: https://operations.osmfoundation.org/policies/tiles/ (fetched; no offline or bulk prefetch, User-Agent, caching and attribution rules, as quoted in WEB-064).
- postcodes.io overview: https://postcodes.io/docs/overview (fetched; keyless; dataset names and refresh dates; no terms or rate limit; `/places` not documented).
- postcodes.io README: https://github.com/ideal-postcodes/postcodes.io (fetched; MIT software; dataset names; no data licence text or rate limit).
- https://postcodes.io/about returned 404; a web search found no first-party terms page.
