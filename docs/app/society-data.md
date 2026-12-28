# The Milestone Society's records in a release

From version 0.11.0 the app carries the Milestone Society's records: most of the milestones layer, and all of the boundary
stones, wayside crosses and toll houses (Edward, 28 December 2026: "put it live"). They are the Society's copyright, used with
its permission, and this repository is public, so they are never committed: `scripts/app/society-guard.mjs` refuses them in the
git hooks. A build from the repository alone has the public data, without the three layers and with the smaller milestones
layer. This page is how a release gets the rest.

## What the permission asks, and where the app does it

| The Society asks | In the app |
|---|---|
| Its copyright credited | On the card of each of its records, at the head of Credits and sources, in the layer's own credit, in the database's licence notice, and in a shared GPX file |
| A link to its website | On the card and in Credits |
| The date its data was revised | On the card and in Credits; the data build fills it in from the spreadsheets |
| Not for profit | The owner's to keep |
| Its logo beside its name, black on white, with its web address | The card and Credits, on white in the dark look too |

The rules are in `core/src/places/society.ts`. Photos are linked, not shown: most of the Society's records have a photo on
Geograph, which "Photo on Geograph" opens in the browser.

**No OpenStreetMap milestones beside the Society's.** OpenStreetMap's licence (ODbL) asks that a list topped up from it be
shared on the same terms. The OpenStreetMap Foundation's Collective Database guideline gives our case as its example: a private
list filled out from OpenStreetMap, with the duplicates taken out. The Society's list is not ours to share, so wherever its
records are in the milestones layer, the stones known only to OpenStreetMap are left out (`leaveOutWithSociety` in
`scripts/layers.config.json`; 162 of 25,738 in December 2026). Historic England's stay: its licence asks for credit only.

## Building the data

In a checkout that keeps the full data uncommitted (the owner's is `~/goldsworthy-map-mss`), brought up to the commit to release:

1. `python3 -I scripts/layers/milestones-society/fetch.py scripts/work/layers scripts/work/raw/milestones-society` downloads the
   spreadsheets that changed. The weekly check of the sources does this too.
2. `node scripts/build-layers.mjs` builds `data/` with every layer.
3. `node scripts/layers/aliases.mjs` works out where each place went whose id has left the data, from the data of the released
   versions: `RELEASED` in it names the commits up to 0.10.0, and later releases keep their ids out of git (below). Without it, people's marks on those places
   would end under "No longer on the map".
4. Raise `scripts/app/data-revision.txt` if the newest fetch date is the last release's.
5. `node --disable-warning=ExperimentalWarning scripts/app/build-app-db.mjs --bundle mobile/public/data/snapshot` builds and
   checks the database. Its baseline is `scripts/app/baseline-society.json` (counts only), rewritten with `--write-baseline` and
   committed when the data of a release is settled.
6. `node --test scripts/app/build-real.test.mjs scripts/app/build-queries.test.mjs` in that checkout tests that data.

## Android

`scripts/app/release-aab.sh` runs in a clean checkout of the commit. Copy the full `data/` and
`scripts/layers/id-aliases.built.json` into it first. The script refuses a build that lacks a layer of the last release, or has
one a fifth smaller (`scripts/app/release-data.mjs check`).

## iPhone and iPad

CircleCI has no copy of the data, so it fetches it from the app's own data address and checks every byte.

1. Put the three files of `build/app-data/data` on the server beside the live ones: the two `places-VERSION` files under their
   names, and `manifest.json` as `manifest-VERSION.json`. Phones read only `manifest.json`, so nothing changes for them.
2. Start the pipeline with `ios_testflight=true` and `ios_data=VERSION`, the version the manifest gives.
3. An upload is refused without all the layers of the last release, so a tag alone no longer makes one.

## After the release

`node scripts/layers/aliases.mjs --keep VERSION`, in the checkout with the data, keeps the ids, names and positions of that release
in `scripts/work/raw/released-data/`. The next data is compared with them, as no commit holds them.

## When a place's id changes

The phone moves the person's marks by the aliases in the data. What the server holds follows with
`rocks-server move-places <file> [--dry]`, given the same alias file: visits, photos, comments and corrections go to the new id,
and the public status is worked out again. Run it once most phones have the release: older ones still ask by the old id.
