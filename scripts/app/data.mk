# The data build (data.md section 4). The Makefile includes this file.
#   make data          build the real data into mobile/public/data/snapshot and copy the overview basemap
#   make data-fixture  build fixtures v1 and v2 into build/fixture-data/v1 and v2 (for browser tests and the emulator)
#   make data-check    the data build tests, the basemap check, and a check that fixture v2 is current
# Node runs the TypeScript modules of core/ that the build imports by stripping their types; the flag only hides the
# notice that SQLite and type stripping are experimental in Node 22.
NODE_DATA := node --disable-warning=ExperimentalWarning
DATA_SNAPSHOT := mobile/public/data/snapshot
DATA_FIXTURE_OUT := build/fixture-data

.PHONY: data data-basemap data-offline-map data-fixture data-check data-verify

data: ## build the real data into the app's snapshot folder and copy the overview basemap
	$(call banner,data: build the snapshot)
	$(NODE_DATA) scripts/app/build-app-db.mjs --bundle $(DATA_SNAPSHOT)
	$(MAKE) --no-print-directory data-basemap data-offline-map

data-basemap: ## check the committed overview basemap and copy it to mobile/public/basemap/overview.pmtiles
	node scripts/app/basemap/check.mjs
	mkdir -p mobile/public/basemap
	cp scripts/app/basemap/gb-ni-z9-*.pmtiles mobile/public/basemap/overview.pmtiles

data-offline-map: ## put the pinned offline map into mobile/public/offline-map (fetched unless it is there) and check it
	node scripts/app/basemap/offline-map.mjs

data-fixture: ## build fixtures v1 and v2 into build/fixture-data/v1 and v2
	$(call banner,data: build the fixtures)
	$(NODE_DATA) scripts/app/build-app-db.mjs --fixture v1 --bundle $(DATA_FIXTURE_OUT)/v1 --quiet
	$(NODE_DATA) scripts/app/build-app-db.mjs --fixture v2 --bundle $(DATA_FIXTURE_OUT)/v2 --quiet
	@ls $(DATA_FIXTURE_OUT)/v1 $(DATA_FIXTURE_OUT)/v2

data-verify: ## re-check what make data built (hashes, integrity, points against the database)
	$(NODE_DATA) scripts/app/build-app-db.mjs --verify build/app-data/data

data-check: ## the data build tests, the basemap check, and a check that fixture v2 is what make-v2 derives
	$(call banner,data: tests and checks)
	$(NODE_DATA) --test "scripts/app/build-*.test.mjs" "scripts/app/basemap/*.test.mjs"
	node scripts/app/basemap/check.mjs
	$(NODE_DATA) scripts/app/lib/make-v2.mjs --check
