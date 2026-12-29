# Interesting Rocks

A map of land art, sculpture and odd corners of Britain. It started as a map of Andy Goldsworthy's
permanent works and now has layers for Antony Gormley, land art and sculpture trails, public art,
prehistoric sites, holy wells, Green Men, follies, milestones, listed buildings, notable trees, caves,
interesting rocks, writers' places, plaques, war memorials, ghost signs, and museums and galleries.

**Website and map:** https://interesting-rocks.org/ (the phone app is on Google Play and the App Store).
The original Goldsworthy-only map stays at https://edwh.github.io/goldsworthy-map/.

What is in this repository:

- `site/`: the website, interesting-rocks.org, with its web map (Nuxt; `site/README.md`).
- `mobile/`: the phone app for Android and iPhone (Nuxt and Capacitor).
- `core/`: code the app and the website share.
- `server/`: the app's server (Go and SQLite): sign-in, reports, and photos and places people send in.
- `scripts/`: the data pipeline that builds every layer from its sources, the weekly check of the sources,
  and the build scripts for the app and the website.
- `data/`: the built layers and the hosted photos.
- `docs/app/`: the app's requirements, design decisions, reviews and release notes.
- `index.html`, `js/`, `style.css`: the first, single-page version of the map, described below. It is no longer
  published (its GitHub Pages copy was switched off on 19 Dec 2026); the website's map in `site/` replaced it.

Tap a place for photos, directions and a button to mark it visited. The visited list is kept in your
browser's local storage, so it stays on the device you used and is never sent anywhere. Each place has a
link of the form `#tilberthwaite-touchstone-fold`.

- **Layers** sit in folded groups with All on / All off and a "Find a layer" box; big layers load only when
  turned on. Layer choices and open groups are remembered in the browser.
- **Places near:** search a town or postcode (or use your location), then set how far to look with the
  slider, as the crow flies. The list then shows everything within that distance, nearest first.
- **Last seen** on each place card: the latest evidence it still exists, which is the date of the newest
  photo of it, an OpenStreetMap survey date (`check_date`, `survey:date`), or your own visit. Evidence over
  ten years old is flagged. Upload and edit dates don't count.
- **Your corrections** on each place card: move the pin (drag it, or tap the map), mark the place as gone,
  and add dated notes. They show at once but stay on your device until you tap **Share changes** in the
  list, which sends one file through the phone's share sheet (or downloads it). Reviewing that file is the
  approval step: `node scripts/layers/apply-corrections.mjs FILE.json` prints what it would change, `--write`
  merges moved pins and "gone" into `scripts/layers/overrides.json`, and notes stay private unless
  `--publish-notes` is given. The next build corrects the map for everyone.
- **Filters** (behind the Filters button): highlights only, hide visited, your wishlist, and access.
- **Highlights only** shows the most interesting places in each layer: those with a photo, a Wikipedia
  article or a top grade (Grade I, Category A). Turn it off to see everything.
- **Download GPX** saves the places in view (or matching a search) as waypoints.
- Every place card says where its facts came from, with links to the source records, and credits each
  photo with its author, licence and source.

## Data and how to refresh it

Each layer is built by a script that can be re-run for updates. `scripts/layers.config.json` lists the
layers; `scripts/layers/SOURCES.md` (rewritten by every build) gives each layer's source, licence,
attribution, fetch commands, counts and last fetch date.

```
# 0. Refresh the OpenStreetMap extract (Geofabrik, United Kingdom, about 2.3 GB, updated daily)
#    and index the tags the layers use (about a minute)
scripts/osm/fetch-extract.sh
python3 scripts/osm/osm_extract.py build

# 1. Re-fetch any layer: commands are in scripts/layers/SOURCES.md, for example
node scripts/layers/listed-england/fetch.mjs
python3 scripts/layers/sculpture/run.py
python3 -I scripts/layers/ghostsigns/run.py scripts/work/layers/ghostsigns.json
python3 scripts/layers/interests/layers.py wells scripts/work/layers/wells.json --refetch
python3 scripts/layers/interests/run.py scripts/work/layers --refetch-osm   # only the OSM parts

# 2. Host any new Geograph photos (Geograph asks reusers not to hotlink), and look up when new photos
#    were taken (for each place's "last seen" date)
node scripts/photos/geograph.mjs
node scripts/photos/dates.mjs

# 3. Build the app's data files and the sources register
node scripts/build-layers.mjs

# 4. Check it in a browser (serve the repo first: python3 -m http.server 8765)
node scripts/test/smoke.mjs
```

Fetch scripts write to `scripts/work/layers/` and cache raw downloads in `scripts/work/raw/`; both are
left out of git and can be rebuilt. Every record keeps a stable source id (`src`, for example
`wikidata Q123`, `osm node 456`, `nhle 1234567`) and the date it was fetched.

OpenStreetMap data comes from the downloaded extract, not the public Overpass servers, which often
refuse or time out. Each OSM query is still kept as an Overpass QL file beside its script (for example
`scripts/layers/interests/queries/osm-wells.overpassql`); `scripts/osm/osm_extract.py` answers them from
the extract, giving the same elements and centre points Overpass would. A query that needs a tag the index
doesn't keep needs a line in `scripts/osm/filters.txt` and a rebuild of the index. Without the extract, or
with `OSM_SOURCE=overpass`, the scripts fall back to Overpass. `python3 scripts/osm/osm_extract.py info`
shows the date of the OSM data in use.

Corrections that must survive a refresh go in `scripts/layers/overrides.json`, keyed by layer and then by
the record's `src` or `id`, for example `{"listed": {"nhle 1234567": {"hide": true}}}` or
`{"wells": {"wikidata Q123": {"name": "St Helen's Well"}}}`. Hand-curated layers keep their place lists
in their scripts (`scripts/layers/sculpture/*_places.py`).

The Goldsworthy layer is still built by the original pipeline (`node scripts/sites.mjs` through
`node scripts/curate.mjs`, writing `data/sites.json`).

### Checking the sources for changes

The source checker re-reads every source, in a copy of the repository, and reports what has changed since the
published data: places added, removed and changed, per layer and per source. It never changes `data/` or the
work files by itself. A source that fails or answers only in part is reported as a failed check, never as
removals. An optional AI step gives advice on the few changes rules cannot settle; it changes nothing.

```
node scripts/checker/check.mjs run       # check what is due (every source, weekly)
node scripts/checker/check.mjs status
```

The report is `scripts/work/checker/latest/report.md` (alarms first, then each layer, what needs judgement,
what was not checked and why, and what to do next); every change with its old and new values is in
`report.json` beside it.

To take the results: `node scripts/checker/check.mjs accept RUN` (or `--layers a,b` for some layers). It puts
the run's fetched files in place, rebuilds the layers and stops: look at the changes, test, and commit by hand.
It refuses while an alarm is unexamined, including an alarm on another layer that the chosen ones change through
claims; name each with `--alarm CODE` once you have looked. `node scripts/checker/check.mjs undo` puts back the
newest accept, and refuses if a file changed since.

It runs weekly from a systemd user timer (Sunday 03:30, low priority, an 11-hour limit of its own), installed with
`scripts/checker/systemd/install.sh --enable`. A run that could check nothing exits 1 and the unit shows as
failed; `status` warns when no check has finished for two weeks. To switch the timer off:
`systemctl --user disable --now rocks-source-check.timer`; to remove it: `scripts/checker/systemd/uninstall.sh`.
More in `scripts/checker/README.md`.

## Usage rights

Only sources whose licences allow reuse are used, and each is credited in the app (in the footer for
every layer that is on, and on each place card).

| Source | Licence | Used for |
|---|---|---|
| Wikidata | CC0 | Gormley, land art, public art, prehistoric sites, wells, follies, trees, caves, rocks, writers, plaques, war memorials, museum photos and links; mills, lighthouses, dovecotes, ice houses, lime kilns, old street furniture and village curiosities |
| OpenStreetMap (Geofabrik extract) | ODbL, © OpenStreetMap contributors | Gormley and land art positions; public art, prehistoric sites, wells, trees, caves, rocks, milestones, plaques, war memorials, museums and galleries mapped in OSM; map tiles |
| NatureScot, Natural Resources Wales | Open Government Licence v3.0 | Geological Conservation Review sites (rocks) |
| Natural England | Open Government Licence v3.0 | Limestone Pavement Orders (rocks) |
| postcodes.io (OS Open Names, ONS, Royal Mail) | Open Government Licence v3.0; Royal Mail data © Royal Mail | "Places near" search |
| Open Plaques | Public domain (PDDL 1.0) | Plaques |
| Historic England (NHLE) | Open Government Licence v3.0 | Listed buildings, England; listed mills, lighthouses, estate buildings, street furniture and village curiosities |
| Historic Environment Scotland | Open Government Licence v3.0 | Listed buildings, Scotland |
| Cadw | Open Government Licence v3.0 | Listed buildings, Wales |
| Wikimedia Commons | Per photo: CC BY, CC BY-SA, CC0 or public domain | Photos; ghost-sign and Green Man positions |
| Geograph | CC BY-SA 2.0 | Photos: a few copies hosted in `data/photos/geograph`; on the website, the photos linked from Milestone Society records are shown from Geograph's own servers, with Geograph's permission (email, 19 Dec 2026) |
| The Milestone Society | Used with permission (18 Dec 2026): non-profit use, credited, with the data's revision date | Milestones, fingerposts, boundary stones, wayside crosses and toll houses. The data is on the website and in the app but not in this repository (`docs/app/society-data.md`): `scripts/layers/milestones-society/fetch.py` downloads it, and git hooks (`make hooks`) refuse a commit or a push that would add it |
| Ordnance Survey bench mark archive | Open Government Licence v3.0; "Contains OS data © Crown copyright and database right" | Bench marks: fundamental bench marks, flush brackets, and cut marks on churches, chapels and milestones (trig pillars left out) |
| Atlas of Hillforts of Britain and Ireland (Ian Ralston and Gary Lock; Archaeology Data Service, https://doi.org/10.5284/1118744) | CC BY 4.0 | Hillforts that can still be seen: positions, types and shortened descriptions; each links to its page in the Atlas or on Wikipedia |
| OpenBenches (Terence Eden, Elizabeth Eden and contributors) | CC BY-SA 4.0, so that layer is shared on the same terms | Memorial benches and their inscriptions; each links to its page there (its photos are not copied) |
| London Ghost Signs map (Roy Reed) | Used with permission (email, 25 Nov 2026); his photos are not used | London ghost sign positions, names, lettering and status |
| Interesting Rocks users | CC0 1.0 | Places added through the app (checked before publication; `scripts/layers/app-places.json`) |

Not used, because their terms don't allow it: Atlas Obscura, the Woodland Trust Ancient Tree Inventory,
the Megalithic Portal, the Ghostsigns archive (History of Advertising Trust), English Heritage's
blue plaque data. Photos with non-commercial or no-derivatives licences, and CC BY or CC BY-SA
photos with no named author, are dropped by the build. A public-domain photo may have an unknown author, and is credited that way.

## Licence

Code: GNU Affero General Public License, version 3 only (see `LICENSE`, and the additional permission for
Google Play services in `LICENSE-ADDITIONAL-PERMISSIONS.md`). Versions published before 9 December 2026 were
under the MIT licence. Data files in `data/` keep their sources' licences: files derived from
OpenStreetMap are available under the Open Database Licence (ODbL); listed-building data under the Open
Government Licence v3.0; Wikidata-derived data is CC0. Photos are not covered by this repository's
licence: each is credited with its author and licence. Map tiles and data © OpenStreetMap contributors.
