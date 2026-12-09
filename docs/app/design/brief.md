# Design brief: decisions already taken

This is the frame every design section, plan task and review works inside. It comes from
`../requirements.md` and the research notes in `../research/`. A designer who finds one of these
decisions wrong says so under "Objections" in their section, with the evidence, and designs to the
brief anyway unless the decision makes a requirement impossible.

## The product in one paragraph

Interesting Rocks on a phone: the whole map of about 120,000 places carried on the device, drawn fast,
filtered as on the website, usable on a hillside with no signal and a GPS fix. A person can mark places
visited or wanted without an account. With an account (an emailed sign-in link, no password) they can
log a visit the way a geocacher would: found it, could not find it, it is over here, this is its
condition, it needs attention, it has gone. The owner reviews what comes in and the existing layer build
corrects the map for everyone. With alerts on, the phone buzzes when the person walks near something
worth a detour and shows a notification with a picture and buttons.

## A. Stack and versions

Pinned exactly; `npm ci` from a committed lockfile (see `../research/toolchain.md` for the install
problem and its fix).

- Node 22, npm lockfile committed. Nuxt 4.6.3 as a single-page app (`ssr: false`, static generate,
  `srcDir` `app/`), Vue 3.5.44, Pinia 4.1.0 with @pinia/nuxt 1.0.3.
- Capacitor 8.6.0 (core, android, cli) and plugins on their 8.x lines: app 8.1.1, filesystem 8.1.5,
  preferences 8.0.1, haptics 8.0.2, share 8.0.3, geolocation 8.2.6, network 8.0.1,
  @capacitor-community/sqlite 8.1.1, capacitor-secure-storage-plugin 0.13.0. Never `@latest`
  (Capacitor 9 needs a different toolchain).
- @sqlite.org/sqlite-wasm 3.54.1-build1 for the browser build and tests (main thread, in memory, no
  cross-origin isolation headers).
- bootstrap 5.3.8, bootstrap-vue-next 1.2.2 with its Nuxt module 1.0.0, sass 1.107.1.
- leaflet 1.9.4, supercluster 9.1.0, protomaps-leaflet 5.1.0 with pmtiles, fflate.
- typescript 5.9, vitest 5.0.5, @vue/test-utils 2.5.1, happy-dom 21.0.4, @vitejs/plugin-vue 6.0.10,
  vue-tsc 3.3.14, @playwright/test 1.64.1 (the browsers already installed on the build machine).
- Android: Gradle 8.14.3, Android Gradle Plugin 8.13.0, Kotlin 2.2.20, JDK 21, minSdk 24, compileSdk and
  targetSdk 36, play-services-location 21.3.0, JUnit, and Robolectric only where plain JUnit cannot reach.
- Go 1.26 (`GOTOOLCHAIN=auto`), standard library `net/http`, `log/slog`, modernc.org/sqlite (pure Go,
  `CGO_ENABLED=0`).
- Licences: the project's own code is under the GNU AGPL, version 3 only, since 9 December 2026 (decision I-30;
  it began under MIT). What it is built from: MIT, BSD, ISC, Apache-2.0, and OFL for fonts, all of which may be
  combined with it; nothing commercial. Google Play services is used under its maker's terms with the
  additional permission in `LICENSE-ADDITIONAL-PERMISSIONS.md`.
- No Firebase, no push service, no analytics, no crash-reporting service, nothing that phones home.
- No `@capacitor/local-notifications`: alert notifications are built natively by our own plugin.

## B. Layout

```
core/            shared framework-free TypeScript, used by alias @rocks/core, with its own Vitest
mobile/          the Nuxt app (app/), the Capacitor Android project (android/), Playwright (e2e/),
                 and the local native plugin (plugins/ir-alerts/)
server/          Go module "interestingrocks": cmd/rocks-server, internal/...
scripts/app/     the data build (build-app-db.mjs), emulator scripts, checks
docs/app/        requirements, design, plan, research, reviews, handover
Makefile  VERSION  .circleci/config.yml
```

The website's own files (`index.html`, `js/`, `style.css`, `data/`) are not changed. Scripts under
`scripts/layers/` may get backward-compatible fixes, each with a test.

## C. Identity

Name "Interesting Rocks". Application id `io.github.edwh.interestingrocks`; the debug build adds `.dev`
so it installs beside a release build. Both live in one configuration file.

## D. Data on the phone

1. **Places database**, read-only, built by `scripts/app/build-app-db.mjs` from `data/layers.json` and
   `data/layers/*.json`: every place, layer metadata, photo credits as text, no image bytes. The schema
   uses only long-standing SQLite features (plain tables and indexes, an integer grid-cell column for
   spatial queries, a folded-text search table, coordinates as integers of 1e-5 degree). No generated
   columns, STRICT tables, FTS or R*Tree are required, so both the app's SQLite and Android's own can
   open it. The build is deterministic (same input, same bytes) and writes a manifest: versions,
   SHA-256 values, sizes, counts, per-layer attribution and licence, the address photos' relative paths
   resolve against. See `../research/data.md` for the measured prototype and the anomaly rules.
2. **Points file**: one small binary record per place (position, layer, tier, access, row number),
   built by the same script. It feeds the map's clustering and the native alert engine, so neither
   pulls 120,000 rows through the database bridge.
3. **User database**, writable, never replaced: visited, wishlist, report drafts and outbox, the
   person's sent reports, cached community status, alert history. Every row keeps a snapshot of the
   place (name, layer, position) so an update that renames or drops an id loses nothing. Reconciliation
   rules are in `../research/data.md` section 14.
4. **A snapshot ships inside the app**, so the first start works with no connection. When online the
   app reads `manifest.json` from a configurable address (the server's `/data/` by default; any static
   host works), downloads a newer database, verifies it (hash, integrity check, counts), switches to it
   atomically and keeps the previous one until the new one has opened.
5. **Overview basemap** inside the app: Great Britain and Northern Ireland to zoom 9 as vector tiles in
   one PMTiles file of about 6 MB with land-use and points of interest stripped, drawn by
   protomaps-leaflet behind our own base-layer interface, with a plain background if it fails.

## E. Map

Leaflet 1.9.4. Pins come from Supercluster running in a worker over the points file; markers in view
are DOM icons up to a few hundred and canvas beyond; pins and clusters look as they do on the website
(sizes, colours, variants for access, visited, wanted; no clustering from zoom 14). Online, from zoom 10,
the OpenStreetMap standard tiles are laid over the overview within their usage policy: an identifying
app token in the User-Agent, visible attribution, normal HTTP caching only, no prefetching, no offline
store, and a switch to turn them off. Offline, the overview, the pins, the person's position and
distances remain.

## F. Position while the app is open

@capacitor/geolocation for "where am I" and follow mode. Heading from the device compass where the
WebView offers it, otherwise the direction of travel. A place can be navigated to by distance and a
bearing arrow with no map and no connection.

## G. Nearby alerts

A local Kotlin Capacitor plugin, `mobile/plugins/ir-alerts`, owns everything that must work while the
WebView is not running.

- Modes: off; while the app is open (decided in TypeScript, shown as a card with a buzz; this is also
  the browser fallback); while I am out exploring (a foreground service of type location that the
  person starts, with an ongoing notification and a Stop button; it stays on until turned off; after a
  restart or a kill the phone shows "tap to resume" rather than restarting silently).
- No background-location permission and no geofences in this version. The engine does not care where
  fixes come from, so an always-on mode can be added later.
- The deciding engine is plain Kotlin with no Android imports, mirrored by a TypeScript engine in
  `core/`; both run the same recorded traces from `core/fixtures/alerts/`, so they cannot drift.
- Candidates come from the points file and the places database, read natively.
- The notification is built natively: one place gets a big picture when a credited photo can be
  fetched in a few seconds (the credit and licence always shown), otherwise expanded text; several
  places become one grouped list. Buttons: Mark visited, Directions, Not now. A tap opens the place.
  Channels are versioned because their settings cannot be changed after creation.
- Rules start from the research defaults (100 to 150 m, two fixes to confirm, once per place per 14
  days, a day's snooze, at most one buzz a minute and six an hour, a speed gate, quiet hours 22:00 to
  07:00) and live in one tested policy file.
- Alert layers are chosen separately from map layers; the dense layers (listed buildings, plaques, war
  memorials, milestones, museums) start off.
- Permissions are asked only after a screen that says plainly what will happen: notifications first,
  then location. Never at install.
- Anything done from a notification is written natively to an outbox that the app drains, exactly
  once, when it next runs.

## H. Accounts

Device first. `POST /v1/devices` gives an installation its own token (32 random bytes, only the hash
stored), kept in the phone's secure storage. Sign-in is an emailed link: the app asks, the server mails
a single-use link valid for 15 minutes, the link opens a page whose button approves it (a GET never
approves, so mail scanners cannot), and approval signs in the device that asked wherever the link was
opened. The app polls while it waits and also catches the link directly when app links are configured.
Starting again with another address withdraws earlier unopened links; signing in or out withdraws the
device's others. Answers never reveal whether an address has an account. Limits per address, per IP
and overall. A person can sign out, see and sign out their other devices, download their data and
delete their account, in the app and on a web page that works without the app.

## I. Reports

One "Log a visit" sheet makes one report: a required outcome (found it, could not find it, did not
look) and optional parts: condition, what it needs, gone, access, a corrected position, wrong details,
a note. Each report carries a client-made id; the server treats a repeat as the same report, so a
retry after a lost answer never counts twice. Reports written offline wait in an outbox. The phone
sends whether the person was at the place and how accurate the fix was, not their coordinates; only a
proposed position for the place itself is sent as a position. Structured parts (counts, dates,
condition) roll up at once into a community status anyone can see on the place card; free text and
moved pins wait for the owner. The owner reviews on a web page served by the server, behind the same
sign-in and an allow-list. Accepted corrections are exported by a server command in the file shape
`scripts/layers/apply-corrections.mjs` already reads. Visited and wishlist are local first and, signed
in, kept with the account. "Suggest a data source" sits under Settings, About.

## J. Server

Go, standard library router, JSON logs, SQLite in WAL mode with foreign keys on and numbered
forward-only migrations, an injected clock, a mailer interface (SMTP with optional authentication and
TLS; a log-only mailer when unset; a fake in tests), bounded in-memory rate limiters, strict small JSON
bodies, one error shape, `/v1` paths and `/v1/health`. It also serves the sign-in page, the
delete-my-account page, the privacy notice, the review pages, the `/data/` folder and
`/.well-known/assetlinks.json`. It listens on loopback behind a TLS proxy and is sized for one old core
and under 1 GB of memory. A hardened systemd unit, an example environment file, a proxy snippet, a
backup note and a deploy script are written and tested as far as they can be without deploying.

## K. Privacy

Position stays on the phone except as described under Reports. "Places near" sends the typed text to
postcodes.io, only on an explicit search, and the notice says so. No analytics. Android's automatic
backup keeps the user database and leaves out the places database and the device token. The privacy
notice is in the app and on the server.

## L. Look and wording

The website's visual language carries over (`../research/web-parity.md` section 16): Newsreader and IBM
Plex Sans and Mono bundled with the app, the light and dark colour tokens with the two dark-mode
contrast failures fixed, the same pins and clusters. Phone first: the map fills the screen and the list
is a sheet over it, as on the website's phone layout. Targets at least 48 px, system-bar insets
respected, the Android back button closes the top layer before leaving a page. Plain British English in
the website's voice. Miles by default with a kilometres setting.

## M. Tests

- `core/`: Vitest. `mobile/`: Vitest with @vue/test-utils and happy-dom, plus vue-tsc.
- `server/`: `go vet` and `go test -race`, API tests through `httptest` with a fake mailer and a
  temporary database per test.
- Native plugin: JUnit on the JVM for all logic; Robolectric only for notification building and
  receivers.
- Data build: Node's test runner; byte-identical rebuild; every query checked against a brute-force
  filter.
- Browser end to end: Playwright against the generated site, the real Go server, the fixture database,
  captured mail, an injected position and the network switched off.
- Emulator: install the debug APK on the project's own virtual device, start it, walk a recorded route
  with injected positions and read the notification back.
- Shared golden fixtures (reports, sign-in, alert traces) are read by the TypeScript, Go and Kotlin
  tests alike.
- `make verify` runs everything; a part that cannot run says SKIPPED and never counts as a pass.
- One typed test seam, `window.__IR_TEST__`, for fakes and shortened delays.
- Tests are written first for logic, and every bug fix starts with a test that fails.

## N. Rules for everyone working on the build

- Nothing is pushed, published, deployed or emailed.
- Commit only your own paths: `git add <paths>` then `git commit -m "..." -- <paths>`. Never `git add -A`,
  never `--no-verify`, never rewrite someone else's commit.
- The repository is public: no secrets, and nothing that names or describes another project.
- The build machine is shared: Gradle with `--no-daemon`, never `gradlew --stop`, never
  `adb kill-server`, only the emulator `emulator-5580` (virtual device `places-e2e`), servers only on
  ports 7400 to 7499 (7410 and 7411 for the main checkout's browser tests).

## Not in this version

An always-on alert mode (background permission and geofences); an iPhone build; photo uploads; our own
detailed map tiles and offline area packs; push notifications from the server; importing visits from
the website.
