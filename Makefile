# One entry point for everything that can be checked (architecture.md 11.2, as built: see docs/app/README.md).
#   make verify           every part in order (core data server mobile e2e android), stopping at the first
#                         failure; ends with a summary
#   make verify-<part>    one part on its own
#   make apk              the real data, then the debug APK (prints its path)
#   make verify-emulator  start the project's own emulator, install the debug APK, look at it, stop it
# A part that cannot run on this machine prints "SKIPPED (not a pass): <reason>". A skip is never reported as a
# pass, and STRICT=1 (as in CI) turns every skip into a failure.
# Each verify-<part> checks what the part needs and then runs run-<part>, so a skip stops the part at once.
SHELL := /bin/bash
.DEFAULT_GOAL := help
.PHONY: help install hooks sync-version verify summary check-matrix verify-emulator verify-emulator-smoke apk apk-fixture apk-emulator clean \
        verify-core verify-data verify-server verify-mobile verify-e2e verify-android \
        run-core run-data run-server run-mobile run-e2e run-android android-build

# Tools live outside the default PATH on this machine; set here, not in shell profiles.
export ANDROID_HOME ?= $(HOME)/Android/Sdk
export ANDROID_SDK_ROOT := $(ANDROID_HOME)
export PATH := $(ANDROID_HOME)/platform-tools:$(ANDROID_HOME)/emulator:$(ANDROID_HOME)/cmdline-tools/latest/bin:$(PATH)
export GOTOOLCHAIN ?= auto
export CGO_ENABLED := 0
export STRICT ?= 0

VERSION := $(shell tr -d '[:space:]' < VERSION)
STATE := .verify
APK := mobile/android/app/build/outputs/apk/debug/app-debug.apk
GRADLE := cd mobile/android && ./gradlew --no-daemon -q
PARTS := core data server mobile e2e android
# The JVM tests of both native plugins (Gradle project names from mobile/android/capacitor.settings.gradle).
PLUGINS := ir-alerts ir-data
# The scripts' own tests other than the data build's (data-check in scripts/app/data.mk runs build-*.test.mjs).
SCRIPT_TESTS := $(sort $(filter-out scripts/app/build-%,$(wildcard scripts/app/*.test.mjs))) $(sort $(wildcard scripts/app/emulator/lib/*.test.mjs))
SNAPSHOT_MANIFEST := mobile/public/data/snapshot/manifest.json
SUB := $(MAKE) --no-print-directory

# banner TEXT
define banner
	@printf '\n==== %s ====\n' '$(1)'
endef
# record PART RESULT
define record
	@mkdir -p $(STATE) && printf '%s\n' '$(2)' > $(STATE)/$(1)
endef
# skip PART REASON: shell text that records the skip and ends the recipe line (exit 1 under STRICT=1).
skip = { r='SKIPPED (not a pass): $(2)'; echo "$$r"; mkdir -p $(STATE); echo "$$r" > $(STATE)/$(1); if [ "$(STRICT)" = 1 ]; then echo 'STRICT=1: a skipped part is a failure'; exit 1; fi; exit 0; }

help: ## list the targets
	@grep -hE '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | sed 's/:.*## /\t/'

install: ## npm ci in core/ and mobile/, go mod download, then make hooks
	cd core && npm ci --no-audit --no-fund
	cd mobile && npm ci --no-audit --no-fund
	cd server && go mod download
	$(SUB) hooks

hooks: ## switch on the repository's git hooks (the commit and push checks that keep the Milestone Society's data out)
	git config core.hooksPath .githooks

sync-version: ## copy VERSION into the Go server's embedded copy and the iPhone project
	cp VERSION server/internal/version/VERSION
	node scripts/app/ios-version.mjs

verify: ## every part in order, stopping at the first failure, then the summary
	@rm -rf $(STATE) && mkdir -p $(STATE)
	@for p in $(PARTS); do \
	  $(SUB) verify-$$p || { \
	    if grep -qs '^SKIPPED' $(STATE)/$$p; then printf 'FAILED (STRICT=1): %s\n' "$$(cat $(STATE)/$$p)" > $(STATE)/$$p; \
	    else printf 'FAILED: verify-%s\n' $$p > $(STATE)/$$p; fi; \
	    $(SUB) summary; exit 1; }; \
	done; $(SUB) summary

summary:
	@printf '\n==== make verify: summary ====\n'; failed=0; skipped=0; \
	for p in $(PARTS); do \
	  r=$$(cat $(STATE)/$$p 2>/dev/null || echo 'NOT RUN'); \
	  case "$$r" in PASSED*) ;; SKIPPED*) skipped=1;; *) failed=1;; esac; \
	  printf '  %-8s %s\n' $$p "$$r"; \
	done; \
	if [ $$failed = 1 ]; then echo 'RESULT: FAILED (or stopped before every part ran)'; exit 1; \
	elif [ $$skipped = 1 ] && [ "$(STRICT)" = 1 ]; then echo 'RESULT: FAILED: STRICT=1 and a part was SKIPPED'; exit 1; \
	elif [ $$skipped = 1 ]; then echo 'RESULT: everything that could run passed; the SKIPPED parts above did NOT run (SKIPPED is not a pass)'; \
	else echo 'RESULT: all parts passed'; fi

# ---- core -------------------------------------------------------------------------------------------------------
verify-core: ## shared TypeScript: both typecheck programs, no platform types in the source, tests
	$(call banner,core: typecheck and tests)
	@if [ ! -d core/node_modules ]; then $(call skip,core,core/node_modules missing: run make install); fi; $(SUB) run-core
run-core:
	cd core && npx tsc --noEmit
	@# R1: the source program must load no @types package (one /// <reference types> anywhere brings Node in).
	@cd core && leaked=$$(npx tsc --noEmit --listFilesOnly | grep '/node_modules/@types/' || true); \
	  if [ -n "$$leaked" ]; then echo "$$leaked" | head -5; echo 'core: the source program loads platform types (architecture.md R1)'; exit 1; fi
	cd core && npx tsc --noEmit -p tsconfig.test.json
	cd core && npx vitest run
	$(call record,core,PASSED)

# ---- data and scripts -------------------------------------------------------------------------------------------
verify-data: ## data build tests, script and layers tests, text, token, licence and matrix checks, then the real snapshot
	$(call banner,data: data build tests; script and layers tests; text and token and licence and matrix checks; the snapshot)
	@if ! command -v node >/dev/null 2>&1; then $(call skip,data,no node); \
	elif [ "$$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then $(call skip,data,Node 22 or newer is needed for node:sqlite); \
	fi; $(SUB) run-data
run-data:
	$(SUB) data-check
	node --test $(SCRIPT_TESTS)
	@# The driving traces (alerts.md 4.9): the generator's own tests, and the committed traces are what it writes.
	node --test core/fixtures/alerts/gen/driving.test.mjs
	node core/fixtures/alerts/gen/driving.mjs --check
	@# The corrections round trip of the server (apply-corrections.mjs, design server.md 8.4).
	node --test $(sort $(wildcard scripts/layers/test/*.test.mjs))
	@# The source checker (scripts/checker/README.md): fixtures only, no network, an injected clock.
	node --test $(sort $(wildcard scripts/checker/test/*.test.mjs))
	node scripts/app/extract-text.mjs --check
	node scripts/app/gen-tokens.mjs --check
	node scripts/app/gen-native-text.mjs --check
	node scripts/app/lint-text.mjs
	node scripts/app/check-licences.mjs
	node scripts/app/check-matrix.mjs
	$(SUB) data
	$(SUB) data-verify
	$(call record,data,PASSED)

check-matrix: ## tests per requirement and level; fails when a milestone-1 requirement has none
	node scripts/app/check-matrix.mjs

# ---- server -----------------------------------------------------------------------------------------------------
verify-server: ## Go server: generated copies, gofmt, vet, tests (race detector when cgo is available), sizing budgets
	$(call banner,server: generated copies; gofmt; vet; tests; sizing)
	@if ! command -v go >/dev/null 2>&1; then $(call skip,server,no go); \
	elif ! command -v node >/dev/null 2>&1; then $(call skip,server,no node for the generated-copy checks); \
	fi; $(SUB) run-server
run-server:
	@cmp -s VERSION server/internal/version/VERSION || { echo 'server/internal/version/VERSION differs from VERSION: run make sync-version'; exit 1; }
	@# The server's copies of the words (core/text/en-GB.json) and of the privacy notice (core/text/privacy.en-GB.md).
	node scripts/app/gen-server-text.mjs --check
	node scripts/app/gen-server-privacy.mjs --check
	@test -z "$$(gofmt -l server)" || { gofmt -l server; echo 'gofmt: files above need formatting'; exit 1; }
	cd server && go vet ./...
	cd server && go build ./...
	@# The sizing budgets of server.md 15 are held only without the race detector (it slows SQLite 10 to 20 times).
	cd server && go test -count=1 -v -run TestSizing ./internal/api/ | grep -E '^(=== RUN|--- |\s+sizing_test.go:.*sizing:|ok|FAIL)'; test $${PIPESTATUS[0]} -eq 0
	@if command -v gcc >/dev/null 2>&1; then \
	  echo 'tests with the race detector (needs cgo)'; cd server && CGO_ENABLED=1 go test -race -count=1 ./... \
	  && cd .. && mkdir -p $(STATE) && printf 'PASSED (with -race)\n' > $(STATE)/server.tmp; \
	else \
	  echo 'gcc not found: running the tests WITHOUT -race'; cd server && go test -count=1 ./... \
	  && cd .. && mkdir -p $(STATE) && printf 'PASSED (race detector SKIPPED: no gcc)\n' > $(STATE)/server.tmp; \
	fi
	@mv $(STATE)/server.tmp $(STATE)/server

# ---- mobile -----------------------------------------------------------------------------------------------------
verify-mobile: ## the app: typecheck, unit tests, static build with the real snapshot, licence check of the build
	$(call banner,mobile: typecheck; unit tests; static build; licence check)
	@if [ ! -d mobile/node_modules ]; then $(call skip,mobile,mobile/node_modules missing: run make install); fi; $(SUB) run-mobile
run-mobile:
	cd mobile && npx nuxt prepare && npx vue-tsc --noEmit
	@# The alerts plugin's own TypeScript (its browser fallback and the tests beside it), which the app's program does not reach.
	cd mobile && npx vue-tsc --noEmit -p plugins/ir-alerts/tsconfig.json
	cd mobile && npx vitest run
	@test -f $(SNAPSHOT_MANIFEST) || $(SUB) data
	cd mobile && npx nuxt generate
	node scripts/app/check-licences.mjs
	$(call record,mobile,PASSED)

# ---- e2e --------------------------------------------------------------------------------------------------------
verify-e2e: ## Playwright against the e2e site and the real Go server (its globalSetup builds both)
	$(call banner,e2e: Playwright with the real Go server)
	@if [ ! -d mobile/node_modules ]; then $(call skip,e2e,mobile/node_modules missing: run make install); \
	elif ! command -v go >/dev/null 2>&1; then $(call skip,e2e,no go for the server the browser tests start); \
	elif ! (cd mobile && node -e "const {chromium}=require('@playwright/test');process.exit(require('fs').existsSync(chromium.executablePath())?0:1)"); then \
	  $(call skip,e2e,no Playwright Chromium: cd mobile && npx playwright install chromium); \
	fi; $(SUB) run-e2e
run-e2e:
	cd mobile && DISPLAY= npx playwright test
	$(call record,e2e,PASSED)

# ---- android ----------------------------------------------------------------------------------------------------
verify-android: ## the JVM tests of both plugins (ir-alerts, ir-data), then assembleDebug
	$(call banner,android: JVM tests of $(PLUGINS) and assembleDebug)
	@if [ ! -d "$(ANDROID_HOME)/platforms" ] || ! command -v java >/dev/null 2>&1; then \
	  $(call skip,android,no Android SDK at $(ANDROID_HOME) or no java); \
	elif [ ! -d mobile/node_modules ]; then $(call skip,android,mobile/node_modules missing: run make install); \
	fi; $(SUB) run-android
run-android: android-build
	@# The JVM tests of ir-alerts read the fixture places (build/fixture-data/v1); a fresh checkout, as in CI, has none
	@# (29 tests failed there with "the fixture dataset is not built", 9 December).
	@test -f build/fixture-data/v1/manifest.json || $(SUB) data-fixture
	$(GRADLE) $(foreach p,$(PLUGINS),:$(p):testDebugUnitTest)
	@for p in $(PLUGINS); do \
	  printf '%s JVM tests: ' $$p; cat mobile/plugins/$$p/android/build/test-results/testDebugUnitTest/*.xml \
	  | grep -o 'testsuite [^>]*tests="[0-9]*" skipped="[0-9]*" failures="[0-9]*" errors="[0-9]*"' \
	  | awk -F'"' '{t+=$$(NF-7); s+=$$(NF-5); f+=$$(NF-3); e+=$$(NF-1)} END {printf "%d run, %d skipped, %d failed, %d errors\n", t, s, f, e; exit (t==0 || s+f+e>0)}' \
	  || { echo "$$p: no JVM test ran, or one was skipped or failed"; exit 1; }; \
	done
	@# The release variant's own proof that the main source set holds no debug hook (alerts.md 12.2).
	$(GRADLE) :ir-alerts:testReleaseUnitTest
	$(GRADLE) assembleDebug
	@# The merged manifests of both variants (no background location, no debug receiver in release, only the
	@# location foreground-service type, nothing exported that need not be).
	$(GRADLE) :app:processReleaseManifest :app:processDebugManifest
	node scripts/app/check-merged-manifest.mjs
	@ls -l $(APK)
	$(call record,android,PASSED)
android-build:
	@test -f $(SNAPSHOT_MANIFEST) || $(SUB) data
	@test -f mobile/.output/public/index.html || (cd mobile && npx nuxt generate)
	cd mobile && npx cap sync android

# ---- the APK and the emulator -----------------------------------------------------------------------------------
apk: data ## build the real data, then the debug APK, and print where it is
	$(call banner,debug APK)
	cd mobile && npx nuxt generate && npx cap sync android
	$(GRADLE) assembleDebug
	@echo "APK: $(CURDIR)/$(APK)"; ls -l $(APK)

apk-fixture: ## the debug APK with the fixture places and the picture host 10.0.2.2:7450, kept as build/emulator/apk-fixture.apk
	$(call banner,debug APK with the fixture places (for the alert scenarios))
	$(NODE_DATA) scripts/app/build-app-db.mjs --fixture v1 --out build/emulator/fixture-build --bundle build/emulator/fixture-data --photo-base http://10.0.2.2:7450/ --quiet
	cd mobile && IR_BUNDLED_DATA=../build/emulator/fixture-data npx nuxt generate && npx cap sync android
	$(GRADLE) assembleDebug
	@mkdir -p build/emulator && cp $(APK) build/emulator/apk-fixture.apk && ls -l build/emulator/apk-fixture.apk

apk-emulator: apk-fixture apk ## both APKs the emulator scenarios install: the fixture one, then the real snapshot's (also kept as build/emulator/apk-real.apk)
	@mkdir -p build/emulator && cp $(APK) build/emulator/apk-real.apk && ls -l build/emulator/apk-real.apk

verify-emulator: ## check the debug APK, boot places-e2e headless, run the scenarios (offline first start, restart, position, marks, back, card; then nearby alerts, which need make apk-emulator), write build/emulator/measurements.txt and alerts.txt, stop it
	$(call banner,emulator scenarios (places-e2e on serial emulator-5580))
	@test -f $(APK) || { echo "no debug APK: run make apk first"; exit 1; }
	@node scripts/app/emulator/run-all.mjs

verify-emulator-smoke: ## the older one-screen smoke test: boot, install, launch, screenshot, stop
	@bash scripts/app/emulator.sh smoke

clean: ## remove build outputs (not node_modules)
	rm -rf $(STATE) mobile/.nuxt mobile/.output mobile/.output-e2e mobile/dist mobile/android/app/build mobile/android/build server/bin

# The data build adds its own targets (data, data-basemap, data-fixture, data-check, data-verify).
-include scripts/app/data.mk
