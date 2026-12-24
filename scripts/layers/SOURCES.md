# Layer sources

Rewritten by `node scripts/build-layers.mjs`; do not edit by hand. To refresh a layer, run its fetch commands, then the build.
Hand corrections that must survive a refresh go in `scripts/layers/overrides.json`, keyed by layer and then by the record's `src` or `id`
(for example `{"listed": {"nhle 1234567": {"hide": true}}}`).

OpenStreetMap data is read from the Geofabrik United Kingdom extract (https://download.geofabrik.de/europe/united-kingdom/united-kingdom-latest.osm.pbf), data as of 2026-12-23T21:21:27Z
(MD5 ae043633c16ed26a47f5e0e16ed4cc70), through `scripts/osm/osm_extract.py`, which keeps the tags listed in `scripts/osm/filters.txt`.
Refresh it with `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build` before re-running the OSM-based layers.

| Layer | Places | Highlights | Last fetched | Licence |
|---|---|---|---|---|
| Andy Goldsworthy | 58 | 58 | n/a | GNU AGPL version 3 (this project) |
| Antony Gormley | 25 | 25 | 2026-11-21 | CC0 and ODbL |
| Land art and sculpture trails | 43 | 43 | 2026-11-21 | CC0 and ODbL |
| Public art | 10652 | 2247 | 2026-11-21 | CC0; ODbL 1.0 |
| Stone circles and standing stones | 1270 | 449 | 2026-11-21 | CC0; ODbL 1.0 |
| Holy wells | 316 | 51 | 2026-11-21 | CC0 and ODbL |
| Green Men | 204 | 204 | 2026-11-21 | Per-photo licences: Commons (CC BY, CC BY-SA, CC0, public domain) and Geograph (CC BY-SA 2.0) |
| Follies, grottoes and hill figures | 429 | 242 | 2026-11-21 | CC0 |
| Milestones and guide posts | 4898 | 4424 | 2026-11-21 | Open Government Licence v3.0 and ODbL |
| Listed buildings | 59412 | 13138 | 2026-11-21 | Open Government Licence v3.0 |
| Windmills and watermills | 1855 | 672 | 2026-12-24 | CC0; Open Government Licence v3.0; ODbL 1.0 |
| Lighthouses | 634 | 533 | 2026-12-24 | CC0; Open Government Licence v3.0; ODbL 1.0 |
| Dovecotes, ice houses and lime kilns | 3576 | 613 | 2026-12-24 | CC0; Open Government Licence v3.0; ODbL 1.0 |
| Old street furniture | 22680 | 4524 | 2026-12-24 | CC0; Open Government Licence v3.0; ODbL 1.0 |
| Village pounds, lock-ups and stocks | 1472 | 284 | 2026-12-24 | CC0; Open Government Licence v3.0; ODbL 1.0 |
| Bench marks | 22074 | 9924 | 2026-12-24 | Open Government Licence v3.0 |
| Notable trees | 264 | 76 | 2026-11-21 | CC0 and ODbL |
| Caves and show mines | 533 | 204 | 2026-11-21 | CC0 and ODbL |
| Interesting rocks | 3010 | 508 | 2026-11-21 | CC0; ODbL 1.0; Open Government Licence v3.0 |
| Writers' places | 237 | 237 | 2026-11-21 | CC0, public domain (Open Plaques) and ODbL |
| Plaques | 21010 | 12846 | 2026-11-21 | Public domain (Open Plaques, PDDL 1.0); CC0; ODbL 1.0 for plaques found only in OpenStreetMap |
| Memorial benches | 39598 | 1980 | 2026-12-24 | CC BY-SA 4.0 |
| War memorials | 9832 | 5244 | 2026-11-21 | CC0; ODbL 1.0; Open Government Licence v3.0; public domain (Open Plaques) |
| Ghost signs | 2094 | 475 | 2026-11-30 | London positions, names and lettering used with Roy Reed's permission; photos under their own CC licences (mostly CC BY-SA) |
| Museums and galleries | 4187 | 2166 | 2026-11-21 | ODbL 1.0; CC0 |

## Andy Goldsworthy (`goldsworthy`)

Sheepfolds, arches, cones and other permanent works.

- Source: sheepfoldscumbria.co.uk grid references, Wikimedia Commons, hand placement
- Licence: GNU AGPL version 3 (this project)
- Attribution: Photos credited individually (Wikimedia Commons, Geograph).
- Fetch: `see README (scripts/sites.mjs ... scripts/curate.mjs)`
- Work files: `scripts/work/layers/goldsworthy.json`
- Built: 58 places (tier 1: 58), 37 with photos
- Proof of life: 37 places have a last-seen date (dated photo or OSM survey), 11 within the last 10 years

## Antony Gormley (`gormley`)

Iron figures on beaches, hills and rooftops, and the Angel of the North.

- Source: Wikidata, OpenStreetMap, Wikimedia Commons
- Licence: CC0 and ODbL
- Attribution: © OpenStreetMap contributors (ODbL); Wikidata (CC0); photos credited individually.
- Fetch: `python3 scripts/layers/sculpture/run.py`
- Work files: `scripts/work/layers/gormley.json`
- Built: 25 places (tier 1: 25), 19 with photos, fetched 2026-11-21
- Proof of life: 19 places have a last-seen date (dated photo or OSM survey), 15 within the last 10 years

## Land art and sculpture trails (`landart`)

Skyspaces, landforms, Panopticons and forest sculpture trails.

- Source: Wikidata, OpenStreetMap, Wikimedia Commons
- Licence: CC0 and ODbL
- Attribution: © OpenStreetMap contributors (ODbL); Wikidata (CC0); photos credited individually.
- Fetch: `python3 scripts/layers/sculpture/run.py`
- Work files: `scripts/work/layers/landart.json`
- Built: 43 places (tier 1: 43), 37 with photos, fetched 2026-11-21
- Proof of life: 37 places have a last-seen date (dated photo or OSM survey), 16 within the last 10 years

## Public art (`artwork`)

Named sculptures, statues and installations recorded in Wikidata and OpenStreetMap (not murals). Highlights have a photo, a Wikipedia article or a Wikidata entry.

- Source: Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: CC0; ODbL 1.0
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `node scripts/layers/artwork/fetch.mjs`, then `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build`, then `node scripts/layers/artwork/fetch-osm.mjs`
- Work files: `scripts/work/layers/artwork.json`, `scripts/work/layers/artwork-osm.json`
- Built: 10652 places (tier 1: 2247, tier 2: 8405), 2018 with photos, fetched 2026-11-21
- Proof of life: 2231 places have a last-seen date (dated photo or OSM survey), 1223 within the last 10 years

## Stone circles and standing stones (`prehistoric`)

Stone circles, henges, dolmens and notable standing stones.

- Source: Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: CC0; ODbL 1.0
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch prehistoric`
- Work files: `scripts/work/layers/prehistoric.json`
- Built: 1270 places (tier 1: 449, tier 2: 821), 429 with photos, fetched 2026-11-21
- Proof of life: 422 places have a last-seen date (dated photo or OSM survey), 89 within the last 10 years

## Holy wells (`wells`)

Holy wells, healing springs and saints' wells.

- Source: Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: CC0 and ODbL
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch wells`
- Work files: `scripts/work/layers/wells.json`
- Built: 316 places (tier 1: 51, tier 2: 265), 49 with photos, fetched 2026-11-21
- Proof of life: 50 places have a last-seen date (dated photo or OSM survey), 16 within the last 10 years

## Green Men (`greenman`)

Churches with Green Man carvings, found from geotagged photos on Wikimedia Commons. Positions are where the photo was taken.

- Source: Wikimedia Commons; Geograph
- Licence: Per-photo licences: Commons (CC BY, CC BY-SA, CC0, public domain) and Geograph (CC BY-SA 2.0)
- Attribution: Photos and positions from Wikimedia Commons and Geograph, credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch greenman`, then `node scripts/layers/greenman/geograph.mjs`, then `node scripts/photos/geograph.mjs`
- Work files: `scripts/work/layers/greenman.json`, `scripts/work/layers/greenman-geograph.json`
- Built: 204 places (tier 1: 204), 204 with photos, fetched 2026-11-21
- Proof of life: 204 places have a last-seen date (dated photo or OSM survey), 101 within the last 10 years

## Follies, grottoes and hill figures (`follies`)

Follies, garden grottoes and chalk or turf hill figures.

- Source: Wikidata; Wikimedia Commons
- Licence: CC0
- Attribution: Wikidata (CC0); photos credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch follies`
- Work files: `scripts/work/layers/follies.json`
- Built: 429 places (tier 1: 242, tier 2: 187), 228 with photos, fetched 2026-11-21
- Proof of life: 220 places have a last-seen date (dated photo or OSM survey), 67 within the last 10 years

## Milestones and guide posts (`milestones`)

Milestones, mileposts, fingerposts and other waymarkers on old roads, turnpikes and canals, from the Milestone Society's records, plus listed ones in England from Historic England and others mapped in OpenStreetMap that the Society does not record.

- Source: The Milestone Society (milestonesociety.co.uk); Historic England National Heritage List (NHLE); OpenStreetMap; Wikimedia Commons
- Licence: Milestone Society data used by permission (all rights reserved); Open Government Licence v3.0 and ODbL
- Attribution: Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised {revised}). Contains Historic England data © Historic England. © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `python3 -I scripts/layers/milestones-society/fetch.py scripts/work/layers scripts/work/raw/milestones-society`, then `python3 scripts/layers/milestones/run.py scripts/work/layers/milestones.json`
- Work files: `scripts/work/layers/milestones-society.json`, `scripts/work/layers/milestones.json`
- Built: 4898 places (tier 1: 4424, tier 2: 474), 378 with photos, fetched 2026-11-21
- Proof of life: 384 places have a last-seen date (dated photo or OSM survey), 191 within the last 10 years

## Boundary stones and markers (`boundarystones`)

Stones, posts and plates that mark parish, county and estate boundaries, and the plates on bridges, from the Milestone Society's records.

- Source: The Milestone Society (milestonesociety.co.uk)
- Licence: Milestone Society data used by permission (all rights reserved)
- Attribution: Data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised {revised}).
- Fetch: `none`
- Work files: `scripts/work/layers/society-boundary.json`
- Built: none in this build (no source file, or no places)
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Wayside crosses (`waysidecrosses`)

Old crosses by roads and tracks, many of them medieval, from the Milestone Society's records.

- Source: The Milestone Society (milestonesociety.co.uk)
- Licence: Milestone Society data used by permission (all rights reserved)
- Attribution: Data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised {revised}).
- Fetch: `none`
- Work files: `scripts/work/layers/society-crosses.json`
- Built: none in this build (no source file, or no places)
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Toll houses (`tollhouses`)

Houses built for the keepers of turnpike gates, where travellers paid to use the road, from the Milestone Society's records.

- Source: The Milestone Society (milestonesociety.co.uk)
- Licence: Milestone Society data used by permission (all rights reserved)
- Attribution: Data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised {revised}).
- Fetch: `none`
- Work files: `scripts/work/layers/society-tollhouses.json`
- Built: none in this build (no source file, or no places)
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Listed buildings (`listed`)

Grade I and II* listed buildings in England; Category A and B in Scotland; Grade I and II* in Wales. Highlights are Grade I and Category A.

- Source: Historic England National Heritage List (NHLE); Historic Environment Scotland; Cadw
- Licence: Open Government Licence v3.0
- Attribution: Contains Historic England data © Historic England. Contains Historic Environment Scotland data © Crown copyright and database right. Designated Historic Asset GIS Data, The Welsh Historic Environment Service (Cadw), licensed under the Open Government Licence v3.0. Contains OS data © Crown copyright and database right.
- Fetch: `node scripts/layers/listed-england/fetch.mjs scripts/work/layers/listed-england.json`, then `python3 scripts/layers/listed-scotland/fetch.py scripts/work/layers/listed-scotland.json scripts/work/raw/listed-scotland`, then `python3 scripts/layers/listed-wales/fetch.py scripts/work/layers/listed-wales.json scripts/work/raw/listed-wales`
- Work files: `scripts/work/layers/listed-england.json`, `scripts/work/layers/listed-scotland.json`, `scripts/work/layers/listed-wales.json`
- Built: 59412 places (tier 1: 13138, tier 2: 46274), 0 with photos, fetched 2026-11-21
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Windmills and watermills (`mills`)

Windmills (tower, post and smock mills) and watermills, standing or restored: from Wikidata, the lists of listed buildings and OpenStreetMap.

- Source: Wikidata; Historic England, Historic Environment Scotland and Cadw lists of listed buildings; OpenStreetMap; Wikimedia Commons
- Licence: CC0; Open Government Licence v3.0; ODbL 1.0
- Attribution: Wikidata (CC0). Contains Historic England data © Historic England, Historic Environment Scotland and Cadw data (Open Government Licence). © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `node scripts/layers/curiosities/fetch.mjs`
- Work files: `scripts/work/layers/mills.json`
- Built: 1855 places (tier 1: 672, tier 2: 1183), 604 with photos, fetched 2026-12-24
- Proof of life: 15 places have a last-seen date (dated photo or OSM survey), 4 within the last 10 years

## Lighthouses (`lighthouses`)

Lighthouses round the coast and on rivers and harbours, working or long out of use.

- Source: Wikidata; Historic England, Historic Environment Scotland and Cadw lists of listed buildings; OpenStreetMap; Wikimedia Commons
- Licence: CC0; Open Government Licence v3.0; ODbL 1.0
- Attribution: Wikidata (CC0). Contains Historic England data © Historic England, Historic Environment Scotland and Cadw data (Open Government Licence). © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `node scripts/layers/curiosities/fetch.mjs`
- Work files: `scripts/work/layers/lighthouses.json`
- Built: 634 places (tier 1: 533, tier 2: 101), 529 with photos, fetched 2026-12-24
- Proof of life: 9 places have a last-seen date (dated photo or OSM survey), 3 within the last 10 years

## Dovecotes, ice houses and lime kilns (`estate`)

Buildings of the old estate and farm: dovecotes, ice houses and lime kilns.

- Source: Wikidata; Historic England, Historic Environment Scotland and Cadw lists of listed buildings; OpenStreetMap; Wikimedia Commons
- Licence: CC0; Open Government Licence v3.0; ODbL 1.0
- Attribution: Wikidata (CC0). Contains Historic England data © Historic England, Historic Environment Scotland and Cadw data (Open Government Licence). © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `node scripts/layers/curiosities/fetch.mjs`
- Work files: `scripts/work/layers/estate.json`
- Built: 3576 places (tier 1: 613, tier 2: 2963), 497 with photos, fetched 2026-12-24
- Proof of life: 4 places have a last-seen date (dated photo or OSM survey), 1 within the last 10 years

## Old street furniture (`street`)

Post boxes from before 1952 (Victoria to George VI), drinking fountains, horse troughs and sundials.

- Source: Wikidata; Historic England, Historic Environment Scotland and Cadw lists of listed buildings; OpenStreetMap; Wikimedia Commons
- Licence: CC0; Open Government Licence v3.0; ODbL 1.0
- Attribution: Wikidata (CC0). Contains Historic England data © Historic England, Historic Environment Scotland and Cadw data (Open Government Licence). © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `node scripts/layers/curiosities/fetch.mjs`
- Work files: `scripts/work/layers/street.json`
- Built: 22680 places (tier 1: 4524, tier 2: 18156), 882 with photos, fetched 2026-12-24
- Proof of life: 3351 places have a last-seen date (dated photo or OSM survey), 3186 within the last 10 years

## Village pounds, lock-ups and stocks (`village`)

Pinfolds and village pounds for stray animals, lock-ups, stocks and whipping posts, village pumps, holloways and turf mazes.

- Source: Wikidata; Historic England, Historic Environment Scotland and Cadw lists of listed buildings; OpenStreetMap; Wikimedia Commons
- Licence: CC0; Open Government Licence v3.0; ODbL 1.0
- Attribution: Wikidata (CC0). Contains Historic England data © Historic England, Historic Environment Scotland and Cadw data (Open Government Licence). © OpenStreetMap contributors (ODbL). Photos credited individually.
- Fetch: `node scripts/layers/curiosities/fetch.mjs`
- Work files: `scripts/work/layers/village.json`
- Built: 1472 places (tier 1: 284, tier 2: 1188), 276 with photos, fetched 2026-12-24
- Proof of life: 2 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Bench marks (`benchmarks`)

Ordnance Survey bench marks: the fundamental bench marks, the flush brackets on buildings, and the arrows cut in churches, chapels and milestones to record the height above sea level. OS stopped keeping their heights up to date decades ago, and many marks have gone with the walls they were cut in. Trig pillars are left out. Source: OS's bench mark archive (ordnancesurvey.co.uk).

- Source: Ordnance Survey bench mark archive
- Licence: Open Government Licence v3.0
- Attribution: Contains OS data © Crown copyright and database right (bench mark archive revised {revised}).
- Fetch: `node scripts/layers/benchmarks/fetch.mjs`
- Work files: `scripts/work/layers/benchmarks.json`
- Built: 22074 places (tier 1: 9924, tier 2: 12150), 0 with photos, fetched 2026-12-24
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## Notable trees (`trees`)

Named ancient and notable trees.

- Source: Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: CC0 and ODbL
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch trees`
- Work files: `scripts/work/layers/trees.json`
- Built: 264 places (tier 1: 76, tier 2: 188), 66 with photos, fetched 2026-11-21
- Proof of life: 67 places have a last-seen date (dated photo or OSM survey), 30 within the last 10 years

## Caves and show mines (`caves`)

Show caves and show mines, and named caves and potholes. Most caves need caving skills and kit.

- Source: Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: CC0 and ODbL
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 scripts/layers/interests/run.py scripts/work/layers --refetch caves`
- Work files: `scripts/work/layers/caves.json`
- Built: 533 places (tier 1: 204, tier 2: 329), 144 with photos, fetched 2026-11-21
- Proof of life: 143 places have a last-seen date (dated photo or OSM survey), 35 within the last 10 years

## Interesting rocks (`rocks`)

Glacial erratics, tors, natural arches, sea stacks, limestone pavements, fossil sites and other geology worth a look. Highlights have a photo or a Wikipedia article.

- Source: Wikidata; OpenStreetMap; Geological Conservation Review sites from NatureScot and Natural Resources Wales; Limestone Pavement Orders from Natural England; Wikimedia Commons
- Licence: CC0; ODbL 1.0; Open Government Licence v3.0
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); contains NatureScot information licensed under the Open Government Licence v3.0; contains Natural Resources Wales information © Natural Resources Wales and database right; © Natural England copyright; contains Ordnance Survey data © Crown copyright and database right; photos credited individually.
- Fetch: `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build`, then `python3 scripts/layers/rocks/run.py --use-raw`
- Work files: `scripts/work/layers/rocks.json`
- Built: 3010 places (tier 1: 508, tier 2: 2502), 467 with photos, fetched 2026-11-21
- Proof of life: 468 places have a last-seen date (dated photo or OSM survey), 103 within the last 10 years

## Writers' places (`writers`)

Houses, graves, plaques, statues and other places tied to writers.

- Source: Wikidata; Open Plaques; OpenStreetMap (Nominatim) for a few positions; Wikimedia Commons
- Licence: CC0, public domain (Open Plaques) and ODbL
- Attribution: Wikidata (CC0); plaque data from Open Plaques (public domain); some positions © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 scripts/layers/writers/run.py   (private inputs in scripts/work/private/writers/)`
- Work files: `scripts/work/layers/writers.json`
- Built: 237 places (tier 1: 237), 169 with photos, fetched 2026-11-21
- Proof of life: 170 places have a last-seen date (dated photo or OSM survey), 79 within the last 10 years

## Plaques (`plaques`)

Blue, green and other commemorative plaques. Highlights are blue plaques and plaques to people with a Wikipedia article.

- Source: Open Plaques bulk data; Wikidata; OpenStreetMap; Wikimedia Commons
- Licence: Public domain (Open Plaques, PDDL 1.0); CC0; ODbL 1.0 for plaques found only in OpenStreetMap
- Attribution: Plaque data from Open Plaques (public domain); Wikidata (CC0); © OpenStreetMap contributors (ODbL); photos credited individually.
- Fetch: `python3 -I scripts/layers/plaques/build_plaques.py scripts/work/layers/plaques.json`
- Work files: `scripts/work/layers/plaques.json`
- Built: 21010 places (tier 1: 12846, tier 2: 8164), 4245 with photos, fetched 2026-11-21
- Proof of life: 4366 places have a last-seen date (dated photo or OSM survey), 3049 within the last 10 years

## Memorial benches (`benches`)

Memorial benches and their inscriptions, recorded by OpenBenches. Each links to its page there, with its photos.

- Source: OpenBenches (openbenches.org)
- Licence: CC BY-SA 4.0
- Attribution: Inscriptions and positions from OpenBenches, by Terence Eden, Elizabeth Eden and contributors (CC BY-SA 4.0).
- Fetch: `node scripts/layers/benches/fetch.mjs`
- Work files: `scripts/work/layers/benches.json`
- Built: 39598 places (tier 1: 1980, tier 2: 37618), 0 with photos, fetched 2026-12-24
- Proof of life: 0 places have a last-seen date (dated photo or OSM survey), 0 within the last 10 years

## War memorials (`warmemorials`)

Cenotaphs, crosses, statues, plaques and rolls of honour remembering those who died in war. Highlights have a photo or a Wikipedia article.

- Source: Wikidata; OpenStreetMap; Historic England, Historic Environment Scotland and Cadw listings; Open Plaques; Wikimedia Commons
- Licence: CC0; ODbL 1.0; Open Government Licence v3.0; public domain (Open Plaques)
- Attribution: Wikidata (CC0); © OpenStreetMap contributors (ODbL); listed memorials contain Historic England, Historic Environment Scotland and Cadw data under the Open Government Licence v3.0; Open Plaques (public domain); photos credited individually.
- Fetch: `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build`, then `node scripts/layers/warmemorials/fetch.mjs`
- Work files: `scripts/work/layers/warmemorials-wd.json`, `scripts/work/layers/warmemorials-osm.json`
- Built: 9832 places (tier 1: 5244, tier 2: 4588), 5192 with photos, fetched 2026-11-21
- Proof of life: 5120 places have a last-seen date (dated photo or OSM survey), 1573 within the last 10 years

## Ghost signs (`ghostsigns`)

Faded hand-painted advertisements on walls. London signs come from Roy Reed's London Ghost Signs map; elsewhere from geotagged photos. Highlights are the signs in Ghost Signs: A London Story and signs that name what they advertised.

- Source: London Ghost Signs map by Roy Reed (reeddesign.co.uk/ghostsignsmap); Wikimedia Commons; Geograph
- Licence: London positions, names and lettering used with Roy Reed's permission; photos under their own CC licences (mostly CC BY-SA)
- Attribution: London ghost signs from the London Ghost Signs map by Roy Reed, companion to Ghost Signs: A London Story, used with permission. Photos from Wikimedia Commons and Geograph, credited individually.
- Fetch: `python3 -I scripts/layers/ghostsigns/run.py scripts/work/layers/ghostsigns.json`, then `python3 -I scripts/layers/ghostsigns/london.py`
- Work files: `scripts/work/layers/ghostsigns-london.json`, `scripts/work/layers/ghostsigns.json`
- Built: 2094 places (tier 1: 475, tier 2: 1619), 1093 with photos, fetched 2026-11-30
- Proof of life: 1080 places have a last-seen date (dated photo or OSM survey), 573 within the last 10 years

## Museums and galleries (`museums`)

Museums and public galleries mapped in OpenStreetMap, with photos and Wikipedia links from Wikidata. Highlights have a photo, a Wikipedia article or a Wikidata entry.

- Source: OpenStreetMap; Wikidata; Wikimedia Commons
- Licence: ODbL 1.0; CC0
- Attribution: © OpenStreetMap contributors (ODbL); Wikidata (CC0); photos credited individually.
- Fetch: `scripts/osm/fetch-extract.sh && python3 scripts/osm/osm_extract.py build`, then `node scripts/layers/museums/fetch.mjs`
- Work files: `scripts/work/layers/museums.json`
- Built: 4187 places (tier 1: 2166, tier 2: 2021), 1482 with photos, fetched 2026-11-21
- Proof of life: 1821 places have a last-seen date (dated photo or OSM survey), 962 within the last 10 years
