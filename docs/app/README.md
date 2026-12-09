# Interesting Rocks app: build, test, run

The phone app (Nuxt 4 inside Capacitor 8, Android), the shared rules it is built on, its data build and its
server. The design is in `design/` and the requirements in `requirements.md`; `handover.md` says where the
build stands.

| Folder | What it is |
|---|---|
| `core/` | framework-free TypeScript shared by the app and the scripts (filters, geo, text, data rules, ports) |
| `core/text/en-GB.json` | every word on screen, extracted from `design/ux.md` |
| `core/fixtures/` | the small fixture repositories v1 and v2 and the golden files the tests share |
| `mobile/` | the Nuxt app, the Android project (`mobile/android/`) and the two native plugins (`mobile/plugins/ir-alerts`, `mobile/plugins/ir-data`) |
| `scripts/app/` | the data build (`build-app-db.mjs`), the text, token, licence, port and matrix checks, the emulator script |
| `server/` | the Go server (`cmd/rocks-server`) |

## What you need

Node 22.21.1 (the data build uses `node:sqlite` and type stripping), Go (any version: `GOTOOLCHAIN=auto` fetches
the one `server/go.mod` asks for), gcc for Go's race detector, and for Android a JDK 21 and the Android SDK
with platform 36 at `$HOME/Android/Sdk` (or set `ANDROID_HOME`).

```
make install   # npm ci in core/ and mobile/ from the committed lockfiles, go mod download
```

Never `npm install`: the lockfiles are the pins (`design/architecture.md` 11.1).

## The make targets

| Target | What it does |
|---|---|
| `make verify` | every part in order, stopping at the first failure, then a summary: core, data, server, mobile, e2e, android |
| `make verify-core` | `core/`: both typecheck programs (source with no platform types; tests), a check that the source loads no `@types` package, Vitest |
| `make verify-data` | the data build tests (`make data-check`), every other `scripts/app/*.test.mjs`, `extract-text --check`, `gen-tokens --check`, `lint-text`, `check-licences`, `check-matrix`, then `make data` and `make data-verify` |
| `make verify-server` | `gofmt`, `go vet`, `go build`, `go test -race` in `server/` |
| `make verify-mobile` | `nuxt prepare`, `vue-tsc`, Vitest, `nuxt generate` (with the real snapshot), the licence check of what the build ships |
| `make verify-e2e` | Playwright in headless Chromium; its global set-up builds fixture data v1, the e2e site and the Go server, and starts them on the ports of `scripts/app/ports.mjs` |
| `make verify-android` | the JVM tests of both plugins (`:ir-alerts:testDebugUnitTest`, `:ir-data:testDebugUnitTest`), then `assembleDebug` |
| `make apk` | `make data`, then `nuxt generate`, `cap sync android` and `assembleDebug`; prints the APK's path |
| `make verify-emulator` | `scripts/app/emulator/run-all.mjs`: checks what the debug APK holds (`check-apk.mjs`), boots the project's own emulator `places-e2e` (serial `emulator-5580`) headless, and runs the scenarios in `scripts/app/emulator/` (`em-start`: first start with the network off; `em-restart`: a second start installs nothing; `em-geo`: an injected position; `em-marks`: a visited place survives force-stop; `em-back`: the back button; `em-card`: a place card). Each prints PASSED or FAILED. Screenshots and `measurements.txt` go to `build/emulator/`. It stops the emulator if it started it. `make verify-emulator-smoke` is the one-screen smoke test |
| `make check-matrix` | how many tests carry each `[REQ-nn]` tag, by level; fails if a milestone-1 requirement has none |
| `make data` | builds the real places into `mobile/public/data/snapshot/` and copies the overview map to `mobile/public/basemap/overview.pmtiles` |
| `make data-fixture` | builds fixtures v1 and v2 into `build/fixture-data/v1` and `v2` |
| `make data-check` / `make data-verify` | the data build's own tests and checks / re-checks what `make data` built |
| `make sync-version` | copies `VERSION` into the server's embedded copy |
| `make clean` | removes build output (not `node_modules`) |

A part that cannot run here (no SDK, no Go, no Playwright Chromium, no `node_modules`) prints
`SKIPPED (not a pass): <reason>` and the summary says so. `STRICT=1 make verify` turns every skip into a
failure, as CI does. `make help` lists the targets.

## Running each part

- **The app in a browser**: `make data` once, then `cd mobile && npx nuxt dev --port 7410`. Ports for anything
  this project starts stay inside 7400 to 7499 (`node scripts/app/ports.mjs --env` prints the set).
- **Unit tests alone**: `cd core && npx vitest run`, `cd mobile && npx vitest run`, `node --test "scripts/app/*.test.mjs"`
  (quote the glob: Node 22 does not take a folder).
- **Browser tests alone**: `cd mobile && DISPLAY= npx playwright test`. `DISPLAY` must be empty or headless
  Chromium hangs on a machine whose `DISPLAY` names an X server.
- **The server**: `cd server && go run ./cmd/rocks-server`. It listens on `LISTEN` (default `127.0.0.1:7411`);
  `ROCKS_DB=<file>` opens a database and migrates it.
- **Android**: Gradle always with `--no-daemon` (`cd mobile/android && ./gradlew --no-daemon <task>`).

## The APK and a phone

`make apk` leaves the debug APK at

```
mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Its id is `io.github.edwh.interestingrocks.dev`, so it installs beside a later store build. To put it on a phone,
turn on USB debugging (Settings, About phone, tap Build number seven times, then Developer options, USB
debugging), plug the phone in and run

```
adb devices                                                         # the phone must be listed as "device"
adb -s <serial> install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

The app carries its places and the overview map inside it and needs no connection. For the project's emulator use
`scripts/app/emulator.sh` (`boot`, `install`, `launch`, `screenshot FILE`, `geo LAT LON`, `stop`, `smoke`); it
only ever talks to `emulator-5580`.

## Rebuilding the data

The places come from the website's `data/layers.json` and `data/layers/*.json`.

1. After the layers change, `make data` builds the database, the points file and the manifest (about 8 s) into
   `mobile/public/data/snapshot/` (not committed), then `make data-verify`.
2. `make data-check` must still pass. `build-real.test.mjs` holds the counts to `scripts/app/baseline.json`; when a
   new fetch is published on purpose, rewrite it with
   `node --disable-warning=ExperimentalWarning scripts/app/build-app-db.mjs --write-baseline` and commit it.
   When the same fetch date is rebuilt (for example after approved corrections), raise the integer in
   `scripts/app/data-revision.txt` by hand so phones see the data as newer (`design/data.md` 4).
3. `make apk` (or `make verify`) puts the new snapshot into the app.

The fixtures (`core/fixtures/places/v1` and `v2`) change only through `scripts/app/lib/pick-fixture.mjs` and
`make-v2.mjs`. The overview map is committed and pinned; `scripts/app/basemap/README.md` says how to rebuild it.

## CI

`.circleci/config.yml` runs one job per part with `STRICT=1`. No pipeline has run yet: nothing has been pushed.
