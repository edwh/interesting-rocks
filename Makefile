# One entry point for everything that can be checked.
#   make verify           every part, in order, stopping at the first failure; ends with a summary
#   make apk              the debug APK (prints its path)
#   make verify-emulator  start the project's own emulator, install the debug APK, look at it, stop it
# A part that cannot run on this machine prints SKIPPED with the reason. A skip is never reported as a pass.
SHELL := /bin/bash
.DEFAULT_GOAL := help
.PHONY: help install sync-version verify verify-core verify-server verify-mobile verify-e2e verify-android \
        verify-emulator apk summary clean

# Tools live outside the default PATH on this machine; set here, not in shell profiles.
export ANDROID_HOME ?= $(HOME)/Android/Sdk
export ANDROID_SDK_ROOT := $(ANDROID_HOME)
export PATH := $(ANDROID_HOME)/platform-tools:$(ANDROID_HOME)/emulator:$(ANDROID_HOME)/cmdline-tools/latest/bin:$(PATH)
export GOTOOLCHAIN ?= auto
export CGO_ENABLED := 0

VERSION := $(shell tr -d '[:space:]' < VERSION)
STATE := .verify
APK := mobile/android/app/build/outputs/apk/debug/app-debug.apk
GRADLE := cd mobile/android && ./gradlew --no-daemon -q
PARTS := core server mobile e2e android

# banner TEXT
define banner
	@printf '\n==== %s ====\n' '$(1)'
endef
# record PART RESULT
define record
	@mkdir -p $(STATE) && printf '%s\n' '$(2)' > $(STATE)/$(1)
endef

help: ## list the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | sed 's/:.*## /\t/'

install: ## npm ci in core/ and mobile/, go mod download
	cd core && npm ci --no-audit --no-fund
	cd mobile && npm ci --no-audit --no-fund
	cd server && go mod download

sync-version: ## copy VERSION into the Go server's embedded copy
	cp VERSION server/internal/version/VERSION

verify: ## everything, in order, stopping at the first failure
	@rm -rf $(STATE) && mkdir -p $(STATE)
	@for p in $(PARTS); do \
	  $(MAKE) --no-print-directory verify-$$p || { printf 'FAILED: verify-%s\n' $$p > $(STATE)/$$p; $(MAKE) --no-print-directory summary; exit 1; }; \
	done; $(MAKE) --no-print-directory summary

summary:
	@printf '\n==== make verify: summary ====\n'; failed=0; skipped=0; \
	for p in $(PARTS); do \
	  r=$$(cat $(STATE)/$$p 2>/dev/null || echo 'NOT RUN'); \
	  case "$$r" in PASSED*) ;; SKIPPED*) skipped=1;; *) failed=1;; esac; \
	  printf '  %-8s %s\n' $$p "$$r"; \
	done; \
	if [ $$failed = 1 ]; then echo 'RESULT: FAILED (or stopped before every part ran)'; exit 1; \
	elif [ $$skipped = 1 ]; then echo 'RESULT: everything that could run passed; SKIPPED parts above did NOT run'; \
	else echo 'RESULT: all parts passed'; fi

verify-core: ## shared TypeScript: typecheck and tests
	$(call banner,core: typecheck and tests)
	cd core && npx tsc --noEmit
	cd core && npx vitest run
	$(call record,core,PASSED)

verify-server: ## Go server: vet and tests (race detector when cgo is available)
	$(call banner,server: vet and tests)
	@cmp -s VERSION server/internal/version/VERSION || { echo 'server/internal/version/VERSION differs from VERSION: run make sync-version'; exit 1; }
	@test -z "$$(gofmt -l server)" || { gofmt -l server; echo 'gofmt: files above need formatting'; exit 1; }
	cd server && go vet ./...
	cd server && go build ./...
	@if command -v gcc >/dev/null 2>&1; then \
	  echo 'tests with the race detector (needs cgo)'; cd server && CGO_ENABLED=1 go test -race -count=1 ./... \
	  && cd .. && printf 'PASSED (with -race)\n' > $(STATE)/server.tmp; \
	else \
	  echo 'gcc not found: running the tests WITHOUT -race'; cd server && go test -count=1 ./... \
	  && cd .. && printf 'PASSED (race detector SKIPPED: no gcc)\n' > $(STATE)/server.tmp; \
	fi
	@mkdir -p $(STATE) && mv $(STATE)/server.tmp $(STATE)/server

verify-mobile: ## the app: typecheck, unit tests, static build
	$(call banner,mobile: typecheck, unit tests, static build)
	cd mobile && npx nuxt prepare && npx vue-tsc --noEmit
	cd mobile && npx vitest run
	cd mobile && npx nuxt generate
	$(call record,mobile,PASSED)

verify-e2e: ## Playwright against the generated site and the real Go server
	$(call banner,e2e: Playwright with the real Go server)
	@test -f mobile/.output/public/index.html || (cd mobile && npx nuxt generate)
	cd mobile && DISPLAY= npx playwright test
	$(call record,e2e,PASSED)

verify-android: ## the plugin's JVM tests and the debug build
	$(call banner,android: plugin JVM tests and assembleDebug)
	@if [ ! -d "$(ANDROID_HOME)/platforms" ] || ! command -v java >/dev/null 2>&1; then \
	  r='SKIPPED: no Android SDK at $(ANDROID_HOME) or no java'; echo "$$r"; mkdir -p $(STATE); echo "$$r" > $(STATE)/android; exit 0; fi; \
	$(MAKE) --no-print-directory android-build && $(MAKE) --no-print-directory android-test-and-record
.PHONY: android-build android-test-and-record
android-build:
	@test -f mobile/.output/public/index.html || (cd mobile && npx nuxt generate)
	cd mobile && npx cap sync android
android-test-and-record:
	$(GRADLE) :ir-alerts:testDebugUnitTest
	@grep -ho 'tests="[0-9]*" skipped="[0-9]*" failures="[0-9]*"' mobile/plugins/ir-alerts/android/build/test-results/testDebugUnitTest/*.xml
	$(GRADLE) assembleDebug
	@ls -l $(APK)
	$(call record,android,PASSED)

apk: ## build the debug APK and print where it is
	$(call banner,debug APK)
	cd mobile && npx nuxt generate && npx cap sync android
	$(GRADLE) assembleDebug
	@echo "APK: $(CURDIR)/$(APK)"; ls -l $(APK)

verify-emulator: ## boot places-e2e headless, install the debug APK, launch, screenshot, stop
	$(call banner,emulator smoke test (places-e2e, serial emulator-5580))
	@bash scripts/app/emulator.sh smoke

clean: ## remove build outputs (not node_modules)
	rm -rf $(STATE) mobile/.nuxt mobile/.output mobile/dist mobile/android/app/build mobile/android/build server/bin

# The data build adds its own targets (data, data-fixture, data-check).
-include scripts/app/data.mk
