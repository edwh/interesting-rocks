# Toolchain spike: building, testing and running the app stack on this machine

Date of the spike: 8 December 2026. Everything below was run, not assumed. The spike lived in a scratch folder outside the repository and was deleted afterwards (node_modules, Gradle and build outputs), keeping only small config files and screenshots.

Result in one line: **every step worked**. Nuxt 4 SPA + Capacitor 8 builds a debug APK, the unit, type and browser tests run, a local Capacitor plugin with Kotlin + JUnit + `play-services-location` builds and tests under Gradle, the APK runs on an Android 16 emulator showing a Leaflet map, a native SQLite row, an injected GPS position and a local notification, and a Go 1.26 module with pure-Go SQLite in WAL mode builds and tests.

## 1. What this machine is like (read before launching anything heavy)

- 20 cores, ~54-63 GB RAM free. **Load was 17-24 on 20 cores for the whole spike** because other work shares the machine. Timings below are therefore pessimistic. Check with `~/.claude/bin/machines here` first.
- Disk: root filesystem 1 TB, between 44 GB and 124 GB free during the spike (it fluctuates by tens of GB as other jobs run). The full spike build tree was 555 MB (node_modules 487 MB, 55 MB app build output). The shared Gradle cache `~/.gradle` is 4.6 GB and `~/.npm` 1.7 GB: leave them alone, other projects use them.
- Node v22.21.1 (nvm also has v22.21.0 and v24.22.0), npm 10.9.4, JDK 21.0.13, system Go is 1.23.12 at `/usr/local/go/bin/go` but `GOTOOLCHAIN=auto` fetches/uses 1.26.x from `~/go/pkg/mod/golang.org/toolchain@...` (1.26.0 and 1.26.11 are cached).
- Android SDK at `~/Android/Sdk`: platforms android-36; build-tools 35.0.0 and 36.0.0; emulator; system image `android-36 / google_apis / x86_64`. `adb` is **not** on PATH: always `export ANDROID_HOME=$HOME/Android/Sdk; export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH`.
- Many AVDs from other work already exist in `~/.android/avd`. Ports 5554/5555 (and probably others) were in use by emulators that are not ours. The default adb server (5037) listed no devices at the start, so other work seems to use its own adb server or no emulator was attached; either way never run `adb kill-server`, never use `./gradlew --stop` (it stops every Gradle daemon of that version, including other people's) and always run Gradle with `--no-daemon` or a private `GRADLE_USER_HOME`-free daemon you started yourself.
- Ports for this project: 7400-7499 only (the Playwright static server used 7410). The emulator needs its console port 5580 and adb port 5581 which the task allowed.
- Playwright browsers are in `~/.cache/ms-playwright` (chromium-1248, chromium_headless_shell-1228 and -1248, webkit, ffmpeg). Playwright 1.64.1 worked with them without installing anything.

## 2. Versions that worked

All requested pins installed as given. Exceptions and notes:

| Package | Requested | Used | Note |
|---|---|---|---|
| `@capacitor/geolocation` | newest 8.x | **8.2.6** | `latest` on npm is 9.0.0 (Capacitor 9); dist-tag `latest-8` is 8.2.6 |
| `@capacitor/local-notifications` | newest 8.x | **8.3.1** | `latest` is 9.0.0 |
| `@capacitor/network` | newest 8.x | **8.0.1** | `latest` is 9.0.2 |
| `leaflet` | 1.9.4 | 1.9.4 | exists (npm `latest` is also 1.9.4) |
| `leaflet.markercluster` | 1.5.3 | 1.5.3 | npm `latest` is 2.0.0; stay on 1.5.3 |
| `supercluster` | latest | **9.1.0** | `@types/supercluster` 7.1.3 added |
| `@types/leaflet` | n/a | 1.9.23 | added for vue-tsc |

Everything else matched the pins exactly (nuxt 4.6.3, vue 3.5.44, pinia 4.1.0, @pinia/nuxt 1.0.3, Capacitor core/android/cli 8.6.0, app 8.1.1, filesystem 8.1.5, preferences 8.0.1, haptics 8.0.2, share 8.0.3, @capacitor-community/sqlite 8.1.1, @sqlite.org/sqlite-wasm 3.54.1-build1, capacitor-secure-storage-plugin 0.13.0, bootstrap 5.3.8, bootstrap-vue-next 1.2.2, @bootstrap-vue-next/nuxt 1.0.0, sass 1.107.1, typescript 5.9.3, vitest 5.0.5, @vue/test-utils 2.5.1, happy-dom 21.0.4, @vitejs/plugin-vue 6.0.10, vue-tsc 3.3.14, @playwright/test 1.64.1). Vite resolved by Nuxt is 8.3.5.

Generated Android project (from `npx cap add android`, Capacitor 8.6.0 template):

- Gradle wrapper **8.14.3** (`distributionUrl=...gradle-8.14.3-all.zip`)
- Android Gradle Plugin **8.13.0** (also the version every Capacitor plugin pins)
- Kotlin Gradle plugin **2.2.20** (our plugin's `build.gradle` asks for it; the geolocation plugin also defaults to 2.2.20, local-notifications to 2.0.21, and Gradle resolves everything to 2.2.20)
- `google-services` classpath 4.4.4 (declared by the template, not applied)
- minSdk **24**, compileSdk **36**, targetSdk **36** (in `android/variables.gradle`; confirmed in the built APK with `aapt2 dump badging`)
- androidx: appcompat 1.7.1, core 1.17.0, activity 1.11.0, webkit 1.14.0; `play-services-location` 21.3.0 (the geolocation plugin's default, and the version our plugin used)
- Go: `go 1.26` in go.mod becomes `go 1.26.0` after `go get`; `modernc.org/sqlite` **v1.64.0** (embeds SQLite **3.54.1**, the same as the WASM build), `modernc.org/libc` v1.80.1.
- Emulator image: Android 16 (API 36), WebView **133.0.6943.137**, Google Play services present.

Official facts checked on 8 December 2026:

- Geolocation plugin: the app must add `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` to its own AndroidManifest; the plugin does not support background geolocation directly. https://capacitorjs.com/docs/apis/geolocation (8 Dec 2026). The built APK confirmed that the plugin adds no location permission by itself.
- Local notifications: since 8.3.0 `isExactNotification` defaults to true, and on API 31+ `schedule()` opens the system "Alarms & reminders" screen if exact alarms are not allowed; set `isExactNotification: false` to avoid that. Also since 8.3.0 `schedule()` requests the notification permission itself. A notification whose `channelId` names a channel that does not exist will not fire. https://capacitorjs.com/docs/apis/local-notifications (8 Dec 2026).
- `avdmanager` is documented as deprecated in favour of the Android CLI `android emulator create`, but it still works here. https://developer.android.com/studio/command-line/avdmanager (8 Dec 2026).

## 3. The recipe, step by step, with timings

Spike folder layout (all small): `package.json`, `package-lock.json`, `nuxt.config.ts`, `capacitor.config.ts`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `app/app.vue`, `app/pages/index.vue`, `app/lib-db.ts`, `tests/basic.test.ts`, `e2e/map.spec.ts`, `e2e/serve.mjs`, `plugins/places-alerts/...`.

### 3.1 Environment

```
export ANDROID_HOME=$HOME/Android/Sdk
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH
```

### 3.2 npm install  -- PROBLEM 1 (important)

`npm install` on a fresh `package.json` with these pins **fails** under npm 10.9.4 with `npm error Cannot read properties of null (reading 'edgesOut')` after 15-60 s (a crash in Arborist's `#loadPeerSet`). Bisecting showed `vitest@5.0.5` is the trigger (removing the other test packages did not help, removing vitest alone did). Installing without vitest and adding it afterwards (`npm install -D --save-exact vitest@5.0.5`) **also fails**. `--legacy-peer-deps` was not tried because it would skip Nuxt's peers.

Fix that worked: start from an existing `package-lock.json` that was produced by a project using the same Nuxt/Vitest pins, drop it next to the new `package.json`, and run `npm install`. npm then reuses the locked tree and only adds the new packages (`up to date` in 2 s with `--package-lock-only`, then the real install: **22.6 s, 738 packages**, 487 MB node_modules). The resulting `package-lock.json` is committed from then on and `npm ci` is used afterwards. Whoever builds the real repository must either do the same or find an npm version without the bug (Node 24 is installed via nvm and ships a newer npm; not tried). Do not delete the lockfile once it exists.

Other npm notes:

- `EBADENGINE` warnings (nuxt 4.6.3, @nuxt/vite-builder, cssnano, postcss-calc and others want Node `^22.22.3 || ^24.15`) appear on Node 22.21.1 but everything worked. Ignore them, or use nvm's Node 24.22.0 if they ever become errors.
- npm writes its debug logs to `~/.npm/_logs`, shared with other agents and rotated to 10 files, so a failing run's log can be deleted by someone else's run within a minute. Use `--logs-dir=<own folder>` when debugging.

### 3.3 Web build

```
npx nuxt generate          # 5.8 s wall, output .output/public (1.9 MB, includes sqlite3.*.wasm)
```

`nuxt.config.ts` essentials: `ssr: false`, `srcDir: 'app/'`, `modules: ['@pinia/nuxt', '@bootstrap-vue-next/nuxt']`, `experimental.entryImportMap: false` (older WebViews), `vite.optimizeDeps.exclude: ['@sqlite.org/sqlite-wasm']`, `build.transpile: ['places-alerts']`. Prerendering reports "HTML content not prerendered because ssr: false" which is expected for a SPA. The Capacitor `webDir` is `.output/public`.

### 3.4 Android project

```
npx cap add android       # 1 s
npx cap sync android      # 1 s; lists 11 plugins including the local one
cd android && ./gradlew --no-daemon assembleDebug
```

- First `assembleDebug`: **1 min 35 s** (430 tasks, cold Gradle on a loaded machine, dependencies already in `~/.gradle`; the Gradle 8.14.3 distribution was already cached). Incremental rebuilds after changing web code: **17-20 s** (with `nuxt generate` 4 s and `cap sync` 1 s on top).
- Output: `android/app/build/outputs/apk/debug/app-debug.apk`, **14.7 MB** (14,716,271 bytes on first build; 14,819,090 with the extra plugins' code paths).
- Gradle warnings that are harmless: flatDir, "SDK XML version 4 ... only understands up to 3" (command-line tools newer than the SDK parser), "Detected multiple Kotlin daemon sessions".
- **PROBLEM 2: no location permission in the generated manifest.** Add to `android/app/src/main/AndroidManifest.xml`: `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`. The merged manifest already gets `POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `VIBRATE` from local-notifications. Background location (`ACCESS_BACKGROUND_LOCATION`) and any foreground-service permissions are not there: the native plugin must declare them in its own manifest.
- Regenerating the project with `cap add android` on a clean checkout loses manifest edits unless `android/` is committed; whether to commit the `android/` directory (with the manifest edits) or regenerate it with a patch script must be decided in the plan; committing it is the simpler choice.

### 3.5 Tests

```
npx vitest run              # 1.0 s wall, 1 test passed (happy-dom + @vue/test-utils mount)
npx vue-tsc --noEmit        # 3.3 s, clean (tsconfig extends ./.nuxt/tsconfig.json, which nuxt generate creates)
DISPLAY= npx playwright test --reporter=line   # 1.5-2.3 s, 1 passed
```

- `vue-tsc` needs `.nuxt/` to exist (run `nuxt prepare` or `nuxt generate` first).
- Playwright config: `testDir: 'e2e'`, a `webServer` running a 25-line dependency-free static server (`node e2e/serve.mjs 7410`) over `.output/public` (no `serve` package needed), `launchOptions.env = { ...process.env, DISPLAY: '' }`. The test opens `/`, waits for `[data-testid=map]`, the SQLite-wasm row text and the web fallback of the local plugin (`web:ping`). In this shell `DISPLAY` is `172.30.224.1:0` (an X server on Windows); with the headless shell the test passed with or without the override, but keep the empty `DISPLAY` anyway, since the owner's note says full headless Chromium hangs otherwise.
- Playwright port: use 7410-7499 only.

### 3.6 Local Capacitor plugin (`plugins/places-alerts`)

Structure that worked, and is the template for the native location-alerts plugin:

```
plugins/places-alerts/
  package.json         "main": "src/index.ts", "types": "src/index.ts", "files": ["android","src"],
                       "capacitor": { "android": { "src": "android" } },
                       "peerDependencies": { "@capacitor/core": ">=8.0.0" }
  src/definitions.ts   interface with echo() and distance()
  src/index.ts         registerPlugin<...>('PlacesAlerts', { web: () => import('./web').then(m => new m.PlacesAlertsWeb()) })
  src/web.ts           WebPlugin subclass (same maths in TypeScript)
  android/build.gradle library module (below)
  android/src/main/AndroidManifest.xml            <manifest xmlns:android=... />   (namespace is in build.gradle)
  android/src/main/kotlin/uk/example/placesalerts/Geo.kt                pure Kotlin, haversine
  android/src/main/kotlin/uk/example/placesalerts/PlacesAlertsPlugin.kt @CapacitorPlugin(name="PlacesAlerts") class : Plugin()
  android/src/test/kotlin/uk/example/placesalerts/GeoTest.kt            JUnit 4
```

App side: `"places-alerts": "file:plugins/places-alerts"` in `dependencies`; npm makes a symlink in node_modules, `npx cap sync android` then lists it among the plugins and writes `include ':places-alerts'` pointing at `../plugins/places-alerts/android` (the real path) into `android/capacitor.settings.gradle`. No extra wiring is needed. Kotlin sources under `src/main/kotlin` are picked up.

`android/build.gradle` (the pattern every Capacitor plugin uses): `buildscript` repositories google()+mavenCentral() and classpath AGP 8.13.0 and `kotlin-gradle-plugin:2.2.20`; `apply plugin: 'com.android.library'` and `'kotlin-android'`; `namespace`, `compileSdk`/`minSdk`/`targetSdk` read from `rootProject.ext` with defaults 36/24/36; Java and Kotlin target 21 (`compileOptions` and `kotlinOptions.jvmTarget = '21'`); dependencies `implementation project(':capacitor-android')`, `androidx.appcompat:appcompat:1.7.1`, `com.google.android.gms:play-services-location:21.3.0`, `testImplementation "junit:junit:4.13.2"`.

```
cd android && ./gradlew --no-daemon :places-alerts:testDebugUnitTest   # 25 s, BUILD SUCCESSFUL, 2 tests, 0 failures
```

Result file: `plugins/places-alerts/android/build/test-results/testDebugUnitTest/TEST-uk.example.placesalerts.GeoTest.xml`. `play-services-location` resolved from Google's Maven and compiled (the plugin's `echo` method calls `LocationServices.getFusedLocationProviderClient(context)`); on the emulator the call returned `android:ping:true`, so the class is in the APK and works at runtime. The geolocation plugin already pulls the same artifact, so there is no version conflict.

The plugin manifest of a Capacitor plugin may carry `<uses-permission>` and `<service>`/`<receiver>` entries that merge into the app: that is the route for the foreground service and boot receiver the alerts plugin will need (not exercised in the spike).

### 3.7 SQLite in the page (native and web)

- Web (and Playwright): `@sqlite.org/sqlite-wasm` with `sqlite3.oo1.DB(':memory:')`; works without cross-origin isolation headers. OPFS persistence was not tested (needs COOP/COEP headers, which a Capacitor WebView does not send).
- Native: `@capacitor-community/sqlite` via `SQLiteConnection(CapacitorSQLite).createConnection('spike', false, 'no-encryption', 1, false)`, `open()`, `execute()`, `run()`, `query()`.
- **PROBLEM 3**: `db.execute("CREATE TABLE IF NOT EXISTS ...; INSERT OR REPLACE INTO ... VALUES (1, 'Cerne Abbas Giant', ...);")` (two statements in one `execute` call) followed by `query` returned **no rows** on Android (`values` undefined) without raising an error. Fix: one `execute` for the DDL, then `run('INSERT OR REPLACE ...', [params])` with bound values, then `query`. Treat multi-statement `execute` strings as unreliable: use one statement per call and always check `res.values?.length`.
- **PROBLEM 4 (cosmetic, expected)**: the Leaflet default marker image is broken when bundled (screenshot shows a broken-image icon with the word "Marker"): Leaflet guesses the icon URL from the CSS file path. Use `L.divIcon`/`L.circleMarker`/canvas markers or import the three marker PNGs and set `L.Icon.Default.mergeOptions`.

### 3.8 Go

```
mkdir gospike && cd gospike
printf 'module example.com/gospike\n\ngo 1.26\n' > go.mod
go get modernc.org/sqlite@latest        # 9.4 s; fetched v1.64.0 and set go 1.26.0
go vet ./... && go test ./... && go run .   # 16 s total including first compile of modernc
CGO_ENABLED=0 go build .                 # 7.7 s; 10 MB binary
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o /dev/null .   # cross-compiles fine
```

DSN used: `file:<path>?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)` with `sql.Open("sqlite", ...)` and a blank import of `modernc.org/sqlite`. `PRAGMA journal_mode` returned `wal`; the test (create table, insert, count in a temp dir) passed; the program printed `sqlite 3.54.1`. `go version` inside the module printed `go1.26.0` (the toolchain `GOTOOLCHAIN=auto` picked from `~/go/pkg/mod`, no download needed). `gcc` exists but is not needed (pure Go). The cached toolchain 1.26.11 can be pinned with a `toolchain go1.26.11` line if wanted.

## 4. The emulator recipe (all of it ran)

Create the AVD once (it now exists as `places-e2e`; do not recreate):

```
echo no | avdmanager create avd -n places-e2e -k "system-images;android-36;google_apis;x86_64" -d pixel_6
sed -i 's/^hw.ramSize=.*/hw.ramSize=3072/; s/^disk.dataPartition.size=.*/disk.dataPartition.size=6G/' ~/.android/avd/places-e2e.avd/config.ini
```

`avdmanager` prints `Error: Could not load devices from .../system-images/android-36/google_apis/x86_64/devices.xml` but still creates the AVD (1.4 s); ignore the error. Defaults were 2 GB RAM and 10 GB data; the edit above made it 3 GB RAM, 6 GB data.

Boot, always headless, on our own ports:

```
nohup emulator -avd places-e2e -port 5580 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > emulator.log 2>&1 &
~/.claude/bin/waitfor --cmd 'adb -s emulator-5580 shell getprop sys.boot_completed 2>/dev/null | grep -q 1'
```

Measured boot: **78 s** from launch to `sys.boot_completed=1` (cold, `-no-snapshot`, machine at load 23). (`waitfor` accepts `--cmd` but not `--fail` with a pattern.) The adb device name is `emulator-5580`; **always** pass `-s emulator-5580`.

Install, grant, run:

```
A="adb -s emulator-5580"
$A install -r android/app/build/outputs/apk/debug/app-debug.apk       # 1.7 s
P=uk.example.placesspike
$A shell pm grant $P android.permission.ACCESS_FINE_LOCATION
$A shell pm grant $P android.permission.ACCESS_COARSE_LOCATION
$A shell pm grant $P android.permission.POST_NOTIFICATIONS
$A shell appops set $P SCHEDULE_EXACT_ALARM allow                      # see problem 5
$A emu geo fix -2.4747 50.8139                                         # longitude first, then latitude
$A shell am start -W -n $P/.MainActivity                               # TotalTime 2.6-4.2 s
$A exec-out screencap -p > shot.png
```

- **PROBLEM 5**: the first launch showed the system "Alarms & reminders" settings screen instead of the app, because the local-notifications plugin (8.3.1) opens it when `schedule()` is called without exact-alarm permission. Fix for tests: the `appops` line above (or `isExactNotification: false` in the notification, which is the right choice for the real app). The first screenshot of the spike (settings page) is that case.
- The final screenshot (WebView rendered the Nuxt page): heading "Spike", `1 Cerne Abbas Giant 50.8139,-2.4747` (row read from native SQLite), the injected position, "scheduled", `android:ping:true` (native plugin plus play-services-location), and an OpenStreetMap-tiled Leaflet map of Dorset with zoom controls (tiles loaded over the emulator's network). Screenshots: scratch folder files `shot3.png`, `shot4.png`.

Facts read back from the emulator:

- Android 16, API 36. WebView `com.google.android.webview` **133.0.6943.137**.
- Google Play services present: `pm list packages` shows `com.google.android.gms`, `com.android.vending` (Play Store app), `com.google.android.gms.supervision`. The fused provider is registered (`dumpsys location` lists `fused provider` and `10144/com.google.android.gms[fused_location_provider]`), so `FusedLocationProviderClient` and `GeofencingClient` can be exercised.
- Position injection: `adb -s emulator-5580 emu geo fix <lon> <lat> [alt]` prints `OK`. `dumpsys location | grep "last location"` showed `Location[gps 50.813898,-2.474698 hAcc=5.0 ...]` for gps, passive and fused providers; a second fix (-1.8262, 51.1789) was **not** visible after 2-3 s, but was after the app was relaunched (and an altitude argument was passed); relaunching the app then read `51.1789,-1.8262` through the Capacitor geolocation plugin. Allow a few seconds and confirm with `dumpsys location` before asserting in a test; sending the fix twice, or with an altitude, is a cheap safeguard.
- Notifications read-back: `adb -s emulator-5580 shell dumpsys notification --noredact` lists each `NotificationRecord(... pkg=uk.example.placesspike ... id=1 ... channel=nearby ...)` with `android.title` and `android.text` extras (`Near: Cerne Abbas Giant`, `About 120 m away`), its `contentIntent` and `deleteIntent`; `adb shell cmd notification list` lists keys only. Grep with `grep -A14 "pkg=uk.example.placesspike"`. Channels: `dumpsys notification | grep -A3 "Channel"` (not tried in the spike). Expanded `largeBody`/big-text style and actions will appear in the same dump.
- `uiautomator dump` shows no text for WebView content, so assert on the web page (via Playwright against the generated site, or a screenshot) and on `dumpsys`, not on uiautomator.
- Memory: the app process had **106 MB PSS / 257 MB RSS** (`dumpsys meminfo`); the whole emulator process `qemu-system-x86_64` used **4.8 GB RSS** for a 3 GB guest. Plan for about 5 GB per running emulator, so at most one or two at a time.
- Stop: `adb -s emulator-5580 emu kill` printed `OK: killing emulator, bye bye`; 8 seconds later `adb devices` was empty, nothing listened on 5580/5581 and the AVD folder `~/.android/avd/places-e2e.avd` was kept.

## 5. Problem list (summary)

| # | Problem | Fix |
|---|---|---|
| 1 | `npm install` crashes ("edgesOut") with vitest 5.0.5 in a fresh tree on npm 10.9.4 | seed with an existing lockfile for the same pins; commit our lockfile; use `npm ci` |
| 2 | generated manifest has no location permissions | add the two ACCESS_*_LOCATION permissions (background ones belong to the native plugin's manifest) |
| 3 | multi-statement `execute()` in capacitor-community/sqlite gives empty results without error | one statement per `execute`, `run()` with parameters, check `values?.length` |
| 4 | Leaflet default marker icon broken after bundling | use divIcon / circleMarker / canvas, or set icon URLs explicitly |
| 5 | local-notifications `schedule()` opens "Alarms & reminders" settings | `isExactNotification: false`, or grant the appop in tests |
| 6 | `avdmanager` "Could not load devices" error | ignore; AVD is still created |
| 7 | geo fix not visible straight away | wait a few seconds, verify with `dumpsys location`, resend with altitude |
| 8 | shared `~/.npm/_logs` and `~/.gradle` | use `--logs-dir` when debugging; never `gradlew --stop`; use `--no-daemon` |

## 6. Cleanup done

Deleted: node_modules, `.nuxt`, `.output`, `android/.gradle`, `android/build`, `android/app/build`, copied web assets, plugin `build/`, test results, npm logs, the Go binary and demo database. Kept (about 1.2 MB): the config files and sources listed in section 3, `package-lock.json`, the Android project files, and the screenshots. The `places-e2e` AVD and the `~/.gradle`/`~/.npm` caches were deliberately kept. The repository itself was not touched apart from this file.

## 7. Suggestions for the build plan

1. Pin Capacitor at 8.x for now (geolocation 8.2.6, local-notifications 8.3.1, network 8.0.1); Capacitor 9 plugin versions exist but were not tried against core 8.6.0.
2. Commit `package-lock.json` straight away and use `npm ci` in CI and in the overnight build.
3. Put the Kotlin location logic (distance, geofence selection, throttling and "seen" rules) in pure Kotlin classes with JUnit tests exactly like `Geo.kt`; keep the Android-service glue thin. The test cycle is 25 s.
4. The e2e loop for native behaviour is feasible on this machine: install APK, `pm grant`, `emu geo fix` along a path, read `dumpsys notification --noredact`. Budget about 80 s for a cold boot and about 5 GB of RAM.
5. Do not rely on `uiautomator` for WebView content; test UI in Playwright against the generated site and test native behaviour through `dumpsys`.
