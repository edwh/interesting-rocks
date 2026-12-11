# Testing: levels, harnesses and how a test is shown to be able to fail

Status: design, 8 December 2026. Owner: the architecture designer. Inside the frame of `brief.md` section M.
Requirement ids are from `../requirements.md`. Module and adapter names are from `architecture.md` (AR).
Research: `../research/toolchain.md` (TC), `../research/ci-and-release.md` (CI),
`../research/offline-map-and-db.md` (MAP). Decisions are numbered D-TEST-nn.

## 1. Levels and what belongs at each

| Level | Id prefix | Runner and place | Belongs here | Does not belong here | Budget |
|---|---|---|---|---|---|
| Core unit | `CU` | Vitest, Node environment, `core/src/**/*.test.ts` | every rule in `core/`: filters, geo, retry, sync engine, sign-in machine, link parsing, layer stack, hit-testing, log redaction, config, alert engine, fixtures | anything that touches Vue, the DOM, Capacitor, a real clock or the network | under 30 s |
| App unit | `AU` | Vitest, happy-dom, `mobile/app/**/*.test.ts`; real SQLite (wasm, Node build) | adapters against their fakes and browser implementations, stores, boot sequence, cluster engine and protocol, jobs against a fake `ServerApi` | rendering, layout, a real server | under 60 s |
| Component | `CT` | Vitest, happy-dom, `@vue/test-utils`, `mobile/app/components/**/*.test.ts` | one component with fake services: what it shows for given props and state, what it emits, its text | Leaflet drawing (needs a real canvas), cross-screen flows | under 60 s |
| Server | `SV` | `go test -race`, `server/**/*_test.go`; `httptest`, fake mailer, temporary database per test, injected clock | every endpoint, rule, limit, migration, the review and export flow | the phone, a real SMTP socket | under 90 s |
| JVM | `JV` | JUnit 4 via `./gradlew --no-daemon :ir-alerts:testDebugUnitTest`, `mobile/plugins/ir-alerts/android/src/test/` (package `engine`, no `android.*` imports) | the alert engine, index reader, policy, request planner, ranking, clustering of notifications, using the shared fixtures | anything needing Android classes | under 60 s |
| Robolectric | `RB` | the same Gradle task; classes under `src/test/.../platform/` with `@RunWith(RobolectricTestRunner::class)` | notification building (channel, style, actions, flags), receivers, the outbox transaction, service `onStartCommand` with a fake location source, SDK branches | foreground-service background-start rules and Play services (emulator only) | under 90 s |
| Data build and scripts | `DB` (data), `ST` (checks) | Node's test runner, `scripts/app/**/*.test.mjs`, by file name as `make verify-data` runs them (`node --test scripts/app/*.test.mjs scripts/app/emulator/lib/*.test.mjs`, the data build's `build-*` ones through `data-check`; the directory form fails on Node 22), and the trace generator's (`node --test core/fixtures/alerts/gen/driving.test.mjs`, `node core/fixtures/alerts/gen/driving.mjs --check`) | the data build (byte-identical rebuild, every query against a brute-force filter, anomaly rules), and each check script run on good and bad fixture inputs | app behaviour | under 120 s |
| Browser end to end | `BE` | Playwright 1.64.1, headless Chromium, `mobile/e2e/**/*.e2e.ts`, real Go server, real generated site | whole flows through the real UI, offline, injected position, captured mail, data updates, accessibility, performance (own project) | Android-only facts | under 10 min |
| Emulator | `EM` | `scripts/app/emulator/` scripts and `run-all.mjs` against `emulator-5580` | install, start-up, native SQLite, the data installer, secure storage, native HTTP, position, alerts and notifications, back button, links, memory | UI detail (the WebView cannot be read by `uiautomator`, TC section 4) | under 20 min |

D-TEST-01 (REQ-15). A behaviour is tested at the lowest level that can fail for the right reason, and again at
a higher level only for the wiring. The matrix (section 10) names, for each requirement, the levels that must
carry it. Rules never live only in a browser test: if a rule is in `core/`, a core unit test pins it, and the
browser test proves the screen shows the result.

## 2. Conventions

### 2.1 Names and places

| Thing | Rule |
|---|---|
| Unit tests | beside the code: `x.ts` and `x.test.ts`. Vitest `include` is `**/*.test.ts` and excludes `e2e/`. |
| Browser tests | `mobile/e2e/<area>.e2e.ts`. Playwright `testMatch` is `**/*.e2e.ts`, so the two runners never meet. |
| Helpers | `mobile/e2e/support/` (harness, mail sink, data host, `expect`, `a11y`, `net`, `position`); no test code there. |
| Go | `x_test.go` beside `x.go`; table tests with `t.Run(name, ...)`. |
| Kotlin | `FooTest.kt` beside the package under `src/test/kotlin`; Robolectric ones under `platform/`. |
| Node scripts | `scripts/app/<name>.mjs` and `<name>.test.mjs` |
| Test id | `<LEVEL>-<AREA>-<nn>`, for example `CU-SYNC-04`, `BE-AUTH-05`, `JV-POLICY-03`. The id is the first word of the test title and the last words are the requirement tags: `it('CU-SYNC-04 backoff follows the table [REQ-05][REQ-08]', ...)`. Go: `t.Run("SV-AUTH-05 expired link is refused [REQ-07]", ...)`. Kotlin: `` fun `JV-POLICY-03 repeat within 14 days is suppressed REQ-12`() ``. |
| Tag | `[REQ-nn]` in the title (Kotlin writes `REQ-nn` without brackets). `scripts/app/check-matrix.mjs` greps for these in all four languages (section 10). |
| Fixtures | section 6. Browser-only data is built at run time into `build/fixture-data/` and never committed. |
| Fakes | one per port, in `lib/adapters/<name>/fake.ts` (AR section 2); a fake without a failure switch is rejected in review. Server fakes: `FakeMailer`, injected `Clock`. Kotlin: `FakeLocationSource`, `FakeClock`. |
| Output | JUnit XML to `test-results/<level>/junit.xml` for CircleCI; a one-line summary per level to `test-results/summary.jsonl` (AR section 11.2). |

D-TEST-02 (REQ-15). Every test file that proves a requirement carries the tag in the title, so the
requirement matrix is checked by a script and not by memory.

### 2.2 No hidden skips

D-TEST-03 (REQ-15). `.only`, `.skip`, `it.todo`, `t.Skip`, `@Ignore`, `fdescribe` and bare `test.fixme` are
banned in committed tests (`ST-TLINT-02`). The one way to skip is a helper that states a reason and a
condition: TypeScript `skipUnless(cond, 'reason')`, Go `skipUnless(t, cond, "reason")`, Kotlin
`assumeTrueWithReason(cond, "reason")`. It prints `SKIPPED: reason` and writes a `skipped` element in the
JUnit file. `part.mjs` (AR 11.2) reports a level with any skipped test as `pass (n skipped)` in the summary
table, and the matrix check (section 10) does not count a skipped test as proof.

### 2.3 Time, randomness, network

No test sleeps for a fixed time to wait for something. Waits are polls on a condition with a deadline
(`expect.poll`, `waitBeacon`, `waitUntil`). Time and randomness come from `FakeClock` and a seeded `rand`.
No unit test opens a socket. Browser tests reach only `127.0.0.1` and the one external service the app uses,
postcodes.io, which the harness answers from a fixture with `page.route` (it is mocking a third party, not the
thing under test).

## 3. Static checks (run by `make`, tested by section 9)

| Check | Command | Fails when |
|---|---|---|
| Types | `core: tsc --noEmit`; `mobile: nuxt prepare && vue-tsc --noEmit -p .` | any type error |
| Go | `gofmt -l`, `go vet ./...` | any output |
| Imports | `check-imports.mjs` | an AR rule R1 to R7 is broken |
| Versions | `check-versions.mjs` | VERSION, package files, identity file, Gradle and server disagree |
| Stack | `check-stack.mjs` | a pin is not exact, a lockfile is missing, a banned or duplicate-purpose package is present (REQ-01) |
| Licences | `check-licences.mjs` | AR section 12 |
| Sources | `check-sources.mjs` | a data source or tile host the README lists as not allowed (Atlas Obscura, the Woodland Trust Ancient Tree Inventory, and the others in the README's usage table), or Street View, appears in `scripts/layers.config.json`, `data/layers.json` or `mobile/app/**` (REQ-13) |
| Secrets | `check-no-secrets.mjs` | a token, `10.0.2.2`, `localhost:74xx`, or an `http://` server address is in a release build |
| APK and bundle | `check-apk.mjs`, `check-bundle.mjs` | AR 11.7 |
| Fixtures | `check-fixtures.mjs` | section 6 |
| Matrix | `check-matrix.mjs` | section 10 |
| Test lint | `lint-tests.mjs` | section 9.2 |
| Collected | `check-collected.mjs` | the number of tests in the sources of a level differs from the number in its JUnit file (a file named wrongly would otherwise run nothing and pass) |
| CircleCI | `circleci config validate` when the CLI exists | invalid syntax (syntax only) |

## 4. The browser end-to-end harness

### 4.1 What runs, on which ports

D-TEST-04 (REQ-07, REQ-08, REQ-10, REQ-15). Browser tests run the real generated site against the real Go
server. Nothing the app talks to is mocked except postcodes.io (section 2.3).

`scripts/app/ports.mjs` is the one place ports are chosen; the Playwright config, the emulator scripts and the
Makefile all call it (`node scripts/app/ports.mjs --env` prints `IR_PORT_*` variables).

| Name | Main checkout | Other checkouts or worktrees | Process |
|---|---|---|---|
| web | 7410 | `7420 + 6*slot` | the harness's static host (4.2) |
| server | 7411 | `7420 + 6*slot + 1` | the real `rocks-server` binary on a temporary database |
| smtp | 7412 | `+2` | the mail sink (4.3) |
| emu-server | 7414 | `+4` | the server the emulator reaches at `10.0.2.2` |
| emu-smtp | 7415 | `+5` | the sink for the emulator's server |
| spare | 7413 | `+3` | extra servers started by a test (rate limits, short expiry) |

`slot = parseInt(sha1(absolute path of the checkout).slice(0, 8), 16) % 13`, so slots are 0 to 12 and the
highest port is 7497. A checkout is "main" when `git rev-parse --git-dir` equals `--git-common-dir`. Override
with `IR_PORT_BASE` for odd cases; the script refuses a base outside 7400 to 7499. A port already in use
makes the run fail at once with the owner's process name; it never takes another port silently.
`reuseExistingServer` is never used (a stale server from another build made tests pass for nothing in the
reference app). The server binary is built to `build/e2e/rocks-server-<port>` so a `pkill` aimed at another
checkout's server cannot match it; teardown kills by the PIDs the harness recorded, never by name.

### 4.2 Playwright configuration

```ts
// mobile/playwright.config.ts (shape; values are the decisions)
export default defineConfig({
  testDir: 'e2e', testMatch: '**/*.e2e.ts',
  workers: 1, fullyParallel: false, retries: 0,          // a flaky test is a bug, in CI too
  timeout: 60_000, expect: { timeout: 10_000 },
  globalSetup: './e2e/support/globalSetup.ts', globalTeardown: './e2e/support/globalTeardown.ts',
  reporter: [['list'], ['junit', { outputFile: '../test-results/e2e/junit.xml' }]],
  projects: [{ name: 'e2e', testIgnore: '**/perf.e2e.ts' }, { name: 'perf', testMatch: '**/perf.e2e.ts' }],
  use: {
    baseURL: `http://127.0.0.1:${process.env.IR_PORT_WEB}`,
    viewport: { width: 412, height: 860 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
    locale: 'en-GB', timezoneId: 'Europe/London',
    trace: 'retain-on-failure', screenshot: 'only-on-failure',
    launchOptions: { env: { ...process.env, DISPLAY: '' } },   // headless Chromium stalls on every click if DISPLAY names an unusable X server
  },
});
```

D-TEST-05 (REQ-15). One worker, `DISPLAY` empty, retries zero. Reason: on this machine `DISPLAY` is
`172.30.224.1:0`, a Windows X server; with it set, requestAnimationFrame never fires in headless Chromium and
Playwright's actionability wait blocks forever (reference notes, and the owner's note in TC section 3.5).

`globalSetup` order, each step failing the run with a log tail if it does not finish in its limit:

| Step | Limit | Action |
|---|---|---|
| 1 | 60 s | `node scripts/app/build-app-db.mjs --fixture --out build/fixture-data` (writes `v1`, `v2`, `corrupt-gz`, `corrupt-sha`, `old-schema`; section 4.4). Skipped when the inputs' hash is unchanged. |
| 2 | 10 s | start the SMTP sink on `smtp` |
| 3 | 90 s | `go build` (once per run) then start `rocks-server` on `server` with a fresh `mktemp -d` database, `IR_BASE_URL=http://127.0.0.1:<web>` (so emailed links go through the harness's host), SMTP to the sink, `IR_OWNER_EMAILS=owner-e2e@example.test` (the review allow-list), short sign-in expiry (`IR_SIGNIN_LINK_TTL=4s` only on the spare server; the main server keeps production values), logs to `test-results/e2e/server.log`. Photos on (`PHOTOS_ENABLED=1`, `PHOTO_DIR` in the run's temporary folder, `PHOTO_MIN_FREE_MB=64` so a full shared disk cannot fail an upload, `OWNER_CONTACT_EMAIL` for `/rules`), so every browser test runs with the Photos row, own photos and the credit name present, as against the live server. Adding a place on too (`PLACES_ENABLED=1`): Menu's Add a place, the list's line and Your places' "Added by you" are present in every test. Comments on too (`COMMENTS_ENABLED=1`): every card has its Comments section and My reports its two tabs. The binary and its settings are handed to the tests (`IR_SERVER_BIN`, `IR_SERVER_SETTINGS`) for `export-corrections`. Ready when `GET /v1/health` answers (poll, 20 s). |
| 4 | 5 s | start the static host on `web` |
| 5 | 2 s | write `test-results/e2e/ports.json` |

Teardown stops the processes by recorded PID, then copies the server's database and the received mails into
`test-results/e2e/` (kept on failure, removed on success).

### 4.3 The static host, the mail sink, the data address

The static host is a dependency-free Node server (about 150 lines) in `mobile/e2e/support/host.ts`:

| Route | Behaviour |
|---|---|
| `/_nuxt/*`, `/`, other app paths | the build in `mobile/.output-e2e/public` (`IR_BUILD=e2e`, fixture snapshot bundled); anything without a file falls back to `index.html` (the router is hash mode, so deep paths are rarely used) |
| `/v1/*`, `/signin*`, `/privacy`, `/delete-account*`, `/review*`, `/p/*`, `/.well-known/*`, `/photos/*` (E35), `/rules` | proxied to the real server; the proxy can be told to `drop` the response after the server has answered once (for the lost-answer test, `BE-REP-06`) or to `refuse` (server down) |
| `/__data__/*` | the **data address**: serves `build/fixture-data/<scenario>/` where the scenario is chosen by control call. Scenarios: `v1` (the snapshot the app shipped with), `v2` (one place renamed, one moved, one dropped, one added, a layer count changed), `corrupt-gz` (a flipped byte in the compressed file), `corrupt-sha` (manifest hash does not match the file), `truncated` (connection closed after half the body), `slow` (20 KB/s), `missing` (404), `old-schema` (manifest `minAppVersion` above the app's), `not-modified` (answers 304 for the manifest's ETag), `places` (`build/fixture-data/places`: v1 with the places a test exported from the server, built at run time by BE-PLACE-04). ETag and `Content-Length` are real. |
| `/__control__/data` | `POST {scenario}` |
| `/__control__/proxy` | `POST {mode: 'pass'\|'drop-once'\|'refuse'}` |
| `/__control__/requests` | `GET` returns every request the host saw since `DELETE` (method, path, status, bytes). Tests use it to prove "no request left the phone while offline", "no image was downloaded", "the position is not in any request". |

The app under test uses `IR_DATA_URL=http://127.0.0.1:<web>/__data__/` and `IR_SERVER_URL=http://127.0.0.1:<web>`
(set at `generate:e2e`; the e2e build allows `http:` to loopback). A separate smoke test
(`BE-DATA-09`) points the app at the server's own `/data/` folder to prove that address works too (`N-SRV-02`).

The mail sink (`e2e/support/smtpSink.ts`, plain `net`, about 120 lines) accepts `EHLO`, `MAIL FROM`, `RCPT TO`,
`DATA` and `QUIT` with no authentication and no TLS, decodes quoted-printable and base64 bodies, writes each
message to `test-results/e2e/mail/<n>.json`, and offers:

```ts
mail.next({ to: string, timeoutMs?: number /* 10000 */ }): Promise<{ to: string; subject: string; text: string; html?: string; links: string[] }>
mail.all(): Mail[];   mail.clear(): void
```

The sign-in helper `signInAs(page, email)` types the address in the real UI, calls `mail.next`, takes the first
link that starts with the web origin, opens it in a **second browser context** (another device, no storage in
common), clicks the approve button on the server's page, and waits for the first page to show the signed-in
state. A test that wants the app itself to take the link calls `api.openLink(link)` instead.

### 4.4 The fixture build for browsers

`build-app-db.mjs --fixture` builds from `data/fixture/` (committed: 4 tier-1 and 4 tier-2 places per layer,
covering all layers and the six compact ones, as `data.md` section 15 specifies) with the same code path as the
real build. The e2e site bundles `v1`. Positions used by tests are taken from fixture places by id
(`fixturePlace('wells-01').ll`), never typed as literals, so a fixture change moves the tests with it.

### 4.5 Helpers every test uses

| Helper | Does |
|---|---|
| `startApp(page, opts)` | installs `window.__IR_TEST__` with `page.addInitScript` (delays shortened, adapters replaced as asked), goes to `/`, waits for the `app-ready` beacon (read from `page.on('console')`) and `api.ready()` |
| `waitBeacon(page, name, timeout?)` | polls the captured console lines |
| `nav(page, path)` | `api.router.push`, never `page.goto` after set-up: a reload empties the in-memory databases unless the test set `keepDb` |
| `warm(page)` | visits every route and opens every layer once, so lazily loaded chunks are cached before the network is switched off (the phone has all of it local; the browser build loads page code on demand) |
| `network.off(page)` | `context.setOffline(true)` after `warm`; the app's `online` and `offline` events fire |
| `network.serverDown(page)` | proxy `refuse`: the network is up and the server is not |
| `network.on(page)` | undo both |
| `position.at(page, lat, lon, accuracyM)` | `context.grantPermissions(['geolocation'])` and `context.setGeolocation`, exercising the real browser adapter; `position.walk(page, trace)` sends a fixture trace with the seam's fake clock advanced in step |
| `compass.set(page, deg)` | dispatches `deviceorientationabsolute` in the page |
| `fakeAppLife(page)` | gives the seam's fake `AppLifePort` so tests can emit foreground, background, back and url-open |
| `expect` | the project's wrapper (9.2): counts assertions so a test with none fails |
| `a11y(page)` | section 7 |
| `testid(name)` | `getByTestId`; every interactive element and region has a `data-testid` in kebab-case; the names are constants in `mobile/app/lib/testids.ts` (values from `ux.md`) |

Per-test isolation: each test gets a new browser context (so a new device registration and empty storage), a
unique email (`e2e-<testId>-<random>@example.test`) and unique note text. The server database is per run, not
per test; tests that need pristine limits or short expiry start an extra server on the `spare` port with
`startServer({ env })` and stop it in `afterEach`.

### 4.6 The browser test list

Each row is a test id range, the file, what the tests prove, and the requirements.

| Ids | File | Proves | REQ |
|---|---|---|---|
| `BE-BOOT-01..03` | `boot` | a throwing start-up script shows its message and not a blank page; a corrupt active database falls back to the bundled one; an unopenable user database gives the banner and the file is untouched | 03, 05, 09 |
| `BE-SEE-01..05` | `see-places` | first start with the network on and off shows pins and the list; the place card shows the web card's facts, source and last seen, directions and more-info links; photos load only online and carry author, licence and source; the request log shows no image bytes stored | 03, 13 |
| `BE-MAP-01..05` | `map` | pins and clusters appear; no clustering at zoom 14; tapping a cluster expands it; the DOM to canvas switch happens at the thresholds (`api.map.drawn()`); the overview failing leaves a plain map with attribution; attribution is visible and never hidden; an empty view outside the places' area says where they are and shows them (BE-MAP-01c; a person far from them: BE-LOCATE-05 in `locate`, BE-NEAR-03 in `browse`) | 03, 13 |
| `BE-FILT-01..12` | `filters` | groups fold; all on and all off; find a layer; highlights only; hide visited; want to visit only; access chips; text search with the "no match" message; places near a searched place (postcodes.io answered from a fixture) and near me with the slider and nearest-first list; the choices survive a reload (`keepDb`); a layer added by a newer manifest takes its default | 04 |
| `BE-GPS-01..05` | `offline-gps` | with the network off: position dot and accuracy circle; distance and bearing arrow to a chosen place with a set compass heading; the nearest-first list reorders as the position walks; permission denied and approximate-only messages | 06 |
| `BE-OFFLINE-01..04` | `offline` | after `warm`, `setOffline(true)`: the whole read path works; the request log shows nothing left the machine except `127.0.0.1` assets; going back online triggers a sync; no screen text contains "Failed to fetch" | 05, 06 |
| `BE-DATA-01..09` | `data-update` | `v2` is downloaded, verified and swapped without losing marks, with the renamed and dropped place kept by snapshot; `corrupt-gz`, `corrupt-sha`, `truncated` and `missing` leave the active data untouched and say so; an interrupted download resumes or restarts and ends consistent; no automatic download on a cellular connection type (fake network) but a manual one works; `old-schema` shows the notice; the server's own `/data/` also works | 05 |
| `BE-AUTH-01..10` | `signin` | whole flow with captured mail; a second request with the same address leaves the first link working (per `api.md`); a request with another address withdraws earlier links; a link approved on another device signs this one in; an expired link (spare server) is refused with the right words; rate limits (spare server) answer politely; sign out; a link used twice; a GET of the link by a mail scanner does not approve; no server set up gives the plain message | 07 |
| `BE-REP-01..09` | `reports` | each outcome and each optional part of REQ-08 online and the community status that follows; the same reports made offline are queued, sent once after reconnect and shown as sent; a response lost after the server processed it (`drop-once`) is retried and the server holds one report; a person sees and withdraws their own reports; a note and a corrected position are not shown to others until accepted (a second context) | 08 |
| `BE-MARK-01..04` | `marks` | visited and wanted work at once, signed out and offline; survive reload; signed in they reach the server and another device; hide-visited and want-only use them | 09 |
| `BE-SUG-01..02` | `suggest` | the form is under Settings, About and nowhere on the main screens; the server receives it | 11 |
| `BE-REV-01..03` | `review` | the owner (allow-listed) sees a report, accepts it and exports; the export, run through `scripts/layers/apply-corrections.mjs` without `--write`, names the right id and change; a non-owner gets nothing | 10 |
| `BE-PRIV-01..04` | `privacy` | no request contains the person's position except a report that attaches one; the notice is in the app; delete account removes it (server check); download my data returns the person's data | 14 |
| `BE-ALERT-01..03` | `alerts-web` | the in-page mode ("while the app is open") with an injected walk: one card and one recorded haptic per place, none on a repeat, settings remembered | 12 |
| `BE-BACK-01..03`, `BE-LINK-01..02` | `back-links` | the back stack table of AR 7.3 through `api.pressBack()` and Escape; a place link opens its card without changing filters; an unknown id shows the toast | 03, 04 |
| `BE-SYNC-01..04` | `sync` | triggers, backoff with the shortened delays, one send per item, recovery of an item left `sending` | 05, 08 |
| `BE-CREDITS-01` | `credits` | every layer in the fixture manifest has its attribution and licence on the credits screen, and the third-party list is present | 13 |
| `BE-PHOTO-01..06` | `photos` | against the real server with photos on (the harness runs every browser test so, as the live server will, and builds the app with `OWNER_CONTACT_EMAIL` as the release does; no screen visited may show `{contact}`): sign in, agree, log a visit with chosen photos (the browser build's file input answered through Playwright's file chooser; the pictures drawn at run time by `support/photos.ts`, GPS EXIF, Orientation 6, a PNG, one under 400 px); the reviewer accepts or does not use each on `/review/photos` in a browser of their own; the author's card shows every state with its words; the public copies (E35, through the host as through the live address) are JPEGs with no APPn or comment segment, at their sizes, the turned one upright; the place's list (E33, from a registered device) holds accepted ones with the credit and nothing else; offline a photo waits behind its report and, after an answer lost once the server stored it (`drop-once` on `/v1/photos`), the server holds one photo; a photo not used and a deleted account's photo answer 404 and leave the list. Another person's phone (a second context, never signed in) sees accepted photos on the card after the place's own, credited, told apart by the slide's `data-photo-key`, with "Report this photo" in the viewer on people's photos only; never sees a pending or unused one; no longer sees a deleted account's after a restart (BE-PHOTO-01, 03, 05). BE-PHOTO-04: a signed-out phone reports through the report layer with the hide tick: the person's photos leave its card at once and after a restart, Settings counts one person, "Show them again" brings back the other photo and not the reported one; two more devices' reports (E34 from registered devices) hide it from everybody; the reviewer takes it down on `/review/flags`; 404; the author sees "Taken down after a report". BE-PHOTO-06: a visit log with a photo kept with "Keep draft", reopened after a restart, still has its photo and sends it | 22, 13, 14, 08 |
| `BE-PLACE-01..05` | `new-places` | against the real server with places on (the harness runs every browser test so): a signed-in person adds a place through Menu, Add a place, the agreement, pick mode (the cross put on a spot by moving the map, or "Use my position" with a position given to the browser) and the form; the square pin (the seam's `api.map.ownPins()`), the list's row and "Added by you" at once, after a restart and offline; another person (a second context, signed in to their own account) sees none of it; the reviewer corrects the name and accepts on `/review/places`, or does not accept with a reason; the sender sees "Accepted" with what was changed, or the reason, on a second phone of the same account too, and removing it there takes it from the server and from the first phone at its next start; queued offline behind no connection and, after an answer lost once the server stored it (`drop-once` on `/v1/places`), one proposal on the server; offered where a place stands, "This is the one" opens that place's card and a visit log goes instead; the round trip (`support/placesData.ts`): `rocks-server export-corrections`, `apply-corrections.mjs --write`, `build-layers.mjs` in a scratch tree, the records put into a copy of fixture v1 and `build-app-db.mjs` into the data scenario `places`, taken by two phones as an update: one public pin, credited, visited for its sender, no square, for the other person too | 23, 13, 14, 05 |
| `BE-COMMENT-01..05` | `comments` | against the real server with comments on (the harness runs every browser test so): a signed-in person, asked for the agreement and a name once, adds a comment on a place's card through the real form; it is theirs at once on the card and under My reports' Comments tab, waiting, after a restart and offline; another person (a second context, signed out) never sees it; the reviewer, on `/review/comments` in a browser of their own, sees a text holding markup and a script tag as text and accepts it; the other person then sees it as text, credited with the name and the day, with the licence line and Report (and E46 from a registered device holds only the public fields); the writer sees it once, marked Yours; removed by the writer it leaves the place for others; queued offline and, after an answer lost once the server stored it (`drop-once` on `/v1/comments`), one comment on the server; not used: the reason on the card and in My reports, on a second signed-in phone of the same account too, never for a stranger; a signed-out phone reports a comment with the hide tick: the writer's comments and photo leave it at once and after a restart, Settings counts one person, "Show them again" brings back the other comment and the photo but not the reported one; two more devices' reports (E49) hide it for everyone; the reviewer takes it down from the Reported tab; the writer sees "Taken down after a report"; the account deleted in the app takes its accepted comment off the card for others | 22, 13, 14, 05 |
| `BE-PICK-01..03` | `pick-map` | review 7: pick mode opened from Log a visit (the card, on a phone and on a wide window), from Add a place's first pick and its form's Change, and from Which way?'s Log a visit at the place: every layer under it is hidden and nothing is `inert`; a real mouse drag (never the seam's `setView`) and the map's arrow keys move the map's centre; focus is on the bar's words, and after Use this position back on "Choose on the map" or "Change"; the map held inert again with the layer | 08, 23, 06 |
| `BE-A11Y-01..10` | `a11y` | section 7 | 03 |
| `BE-PERF-02..08` | `perf` (own project) | section 8 | 03, 04 |

D-TEST-06 (REQ-07, REQ-08). Each server edge case in the sign-in and report designs (`api.md`) has a server
test at level `SV`; the browser tests above prove that the app shows the right result for the ones a person can
meet. A server rule is not considered tested by a browser test alone.

## 5. The emulator harness

### 5.1 Rules for a shared machine

D-TEST-07 (REQ-02, REQ-15). Scripts live in `scripts/app/emulator/` and obey brief section N: only the
virtual device `places-e2e` on `emulator-5580` (console 5580, adb 5581); every `adb` call is `adb -s emulator-5580`;
never `adb kill-server`, never `gradlew --stop` (Gradle runs `--no-daemon`), servers only on the ports of
section 4.1; one emulator at a time (about 5 GB of memory, TC section 4). The scripts never start, stop or touch
another virtual device.

### 5.2 The scripts

| Script | Does | Timeout |
|---|---|---|
| `env.sh` | exports `ANDROID_HOME` (default `$HOME/Android/Sdk`), `PATH`, `IR_EMU_SERIAL=emulator-5580`, ports from `ports.mjs` | n/a |
| `boot.sh` | checks `emulator -accel-check` and the system image; creates the AVD once with the TC recipe if absent (3 GB RAM, 6 GB data; ignores the harmless "Could not load devices" message); if `emulator-5580` is already up and `adb -s emulator-5580 emu avd name` says `places-e2e`, reuses it; if the serial is up but is not ours, SKIPPED; else `nohup emulator -avd places-e2e -port 5580 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect` and polls `sys.boot_completed` | 240 s (78 s measured at load 23) |
| `install.sh` | `adb install -r` the debug APK, `pm grant` the foreground location permissions and `POST_NOTIFICATIONS` as a scenario needs, `pm clear` between scenarios | 60 s |
| `net.sh on\|off` | airplane mode and `svc wifi`/`svc data` for the "network off" scenarios; waits until `dumpsys connectivity` agrees | 20 s |
| `link.sh <url>` | `adb shell am start -a android.intent.action.VIEW -d <url>` (the debug commands and place links) | 10 s |
| `route.mjs <trace.json> [--speed N]` | plays a trace from `core/fixtures/alerts/`: for each step `adb emu geo fix <lon> <lat> <alt>` (longitude first, with an altitude, sent twice to defeat the late-fix problem, TC problem 7), waits until `dumpsys location` shows the fix (3 s limit), and respects the step's `dt` divided by `--speed` | trace length / speed + 30 s |
| `beacon.mjs wait <name> [--match k=v] [--timeout s]` | reads `adb logcat -d -s Capacitor/Console` for `IR_BEACON` lines and polls until a matching one appears after the script's start time | per call, default 60 s |
| `notification.mjs assert <spec.json>` | parses `dumpsys notification --noredact` for the package: channel, title, text, big-picture present, action titles, group, count; fails with the matched block printed | 30 s |
| `shade.mjs tap "<action title>"` | expands the shade and taps a notification action by its text with `uiautomator dump` (the shade is native UI, so `uiautomator` can read it) | 30 s |
| `screenshot.sh <name>` | `adb exec-out screencap -p` to `test-results/emulator/<name>.png` and `adb logcat -d` to `<name>.log` | 10 s |
| `meminfo.sh`, `gfx.sh` | `dumpsys meminfo`, `dumpsys gfxinfo framestats` into the perf JSON | 15 s |
| `stop.sh` | `adb -s emulator-5580 emu kill`; polls until `adb devices` no longer lists it and nothing listens on 5580 and 5581; leaves the AVD | 30 s |
| `run-all.mjs` | orchestrates 5.3; whole-run cap 20 min; a `finally` always calls `stop.sh` if it started the emulator | 1200 s |

All waits are polls with deadlines in `scripts/app/lib/wait.mjs`; none is a fixed sleep. The harness does not
use the owner's personal helper commands, so it runs on any machine with the SDK.

### 5.3 The emulator tests

Two APKs: `make apk-e2e` (fixture snapshot bundled, server `http://10.0.2.2:7414`) for functional scenarios,
and `make apk` (full database) for start-up and memory. The emulator reaches the host's loopback server at
`10.0.2.2`; the debug-only network rule of AR D-ARCH-15 allows exactly that. The app writes beacons to the
console in debug builds (AR 2.2): `app-ready`, `data-open {count,version}`, `pins-ready {n,ms}`, `fix {nearest,dm}`
(nearest place id and distance rounded to 10 m: never a coordinate), `outbox {n}`, `signed-in`, `data-updated`
or `data-update-failed {code}`, `layout {safeTop,safeBottom}`.

| Id | Scenario | Asserts | REQ |
|---|---|---|---|
| `EM-START-01` | install, grant, launch the full APK with the network on | `app-ready` within 60 s; `data-open` count equals the count in `build/app-data/manifest.json`; `pins-ready`; screenshot kept | 02, 03, 05 |
| `EM-START-02` | `net.sh off`, `pm clear`, launch | the same beacons with no connection (the bundled snapshot is copied and opened) | 05, 06 |
| `EM-GPS-01` | `geo fix` at a fixture place | `fix` beacon names that place and a distance of 10 m or less; with the network off | 06 |
| `EM-DB-01` | native SQLite plugin opens the snapshot read-only and the user database writable; a mark survives `am force-stop` and relaunch | beacons `userdb-open` and a `marks` beacon with the count | 05, 09 |
| `EM-DATA-01..03` | serve `v2`, `corrupt-gz`, `truncated` from the host through the data debug setting, then `sync` | `data-updated` with the new version; `data-update-failed` and the old version still open; the active file never replaced | 05 |
| `EM-AUTH-01` | `signin?email=` debug command against the emulator's server; `mail.next`; `link.sh` with the emailed link or `open-link?url=` | `signed-in` beacon; proves native HTTP, the cleartext rule, the secure store | 02, 07 |
| `EM-REP-01` | `net.sh off`, `report?...`, then `net.sh on` | `outbox n=1`, then `outbox n=0`; the server's `reports` CLI lists one report | 08 |
| `EM-ALERT-01..` | start explore with the debug command, `route.mjs` plays `core/fixtures/alerts/trace-*.json`, `notification.mjs` asserts the notification, `shade.mjs` taps "Mark visited" | the cases of `alerts.md` section 11.2 (T1 to T12) with expected results from the fixtures, one buzz per place, the outbox row, no repeat | 12, 09 |
| `EM-ALERT-16` (`em-alert-drive.mjs`, the walk drive-then-walk; about 40 minutes, only with `--long` or `--only`) | the fixture APK; positions through the console stating their speed (`geo fix <lon> <lat> 10 8 <knots>`: with no velocity a console position states 0), drives at 13 m/s past a lone holy well; (a) stops of 3 minutes 50 m from it with fixes stating 0 through `INJECT_FIX` and with none, pulling away at 2 m/s; (f), (f2) the drive, then 160 m on foot at a mean of 1.3 m/s with a wobble (positions up to 3.5 m out, stated 0.8 to 2.6 m/s), (f18) the same at 1.8 m/s; (g) six minutes of streets at 8 m/s after a fast road with a stop of 60 s beside the well every two minutes; (c) the drive with "Quiet when I am driving" off; (d) the stop on an injected clock with no stated speed on the drive; (i) a gap of 150 s, then a speedless fix 90 m on inside the radius; the driving latch read from the debug state (alerts.md 12.4, E-29) | no alert and `quietForSpeed` true from the drive to the end at the lights, in the town and after the gap; after the drive, told once 80 to 100 m from where the engine says the walk could begin, inside the five minutes, then `quietForSpeed` false; the alerts screen's driving line shown while quiet and gone after (read through the WebView's DevTools, photographed in light and dark mode into `build/quiet-driving/emulator/`); with the switch off the place told on the drive | 21, 12 |
| `EM-LINK-01` | debug command `directions?lat&lon&name` | logcat `ActivityTaskManager` shows a start with `act=android.intent.action.VIEW dat=geo:`; decides OI-ARCH-03 | 03 |
| `EM-BACK-01` | open a layer with a debug command, send `KEYCODE_BACK` | the `layer-closed` beacon, then on a second press the app is minimised (`mResumedActivity` is not ours) | 03 |
| `EM-ADS-01` (`em-ads.mjs`) | a fresh start of the debug build (Google's sample ids): Back on the Welcome sheet, Not now on the offer, then Google's consent form answered "Consent" (`lib/adconsent.mjs`, which every scenario uses where it starts the app); open the menu, Back | the app's calls to the kit in the log: the consent asked only after the offer, the kit started only after the form, Google's test unit asked for and `bannerAdLoaded`; the menu hides the banner and the map shows it again; no click ever reported; screenshots kept. Nothing on the banner is tapped | 18 |
| `EM-INSETS-01` | launch, `layout` beacon, screenshot | `safeTop` is not more than the status bar height from `dumpsys window` (no double count); records the screenshot for review. UNVERIFIED how the values read under `insetsHandling: 'native'`; the first run fixes the numbers. | 03 |
| `EM-PERF-01`, `-06`, `-10`, `-04` | section 8 | | 03 |
| `EM-PHOTO-01` (`em-photo.mjs`) | the fixture APK, a fresh start signed in at the test server (photos on); a place's card, Log a visit, "I found it", "Take a photo"; the agreement with a name typed on the phone's keyboard; the system camera (`com.android.camera2`, the emulator's emulated back camera: a house scene) driven by UI Automator, shutter then confirmation; Send report | no permission dialog for the app, and `dumpsys package` shows none of CAMERA, READ_MEDIA_*, READ/WRITE_EXTERNAL_STORAGE, ACCESS_MEDIA_LOCATION requested or held; nothing added to the shared pictures; the plugin's answer (beacon `photo-media`: shape only); the photo in the sheet; the server's row (pending, camera, the credit, the visit log), both copies JPEG within 2048 and 480 px with no APP1, APP13 or COM, the display copy upright judged from the picture (the roof above the door); the card says "Waiting to be checked" | 22, 14 |
| `EM-PHOTO-02` | a 3000 px JPEG with a GPS position in its EXIF pushed to Pictures and scanned; "Choose from phone"; the system photo picker, the newest photo | no permission dialog; the file the plugin hands over has its coordinates emptied by Android; the sheet's line is `photo.pos.none` with no switch; the server's row has no position; the copies as in 01, 2048 px, upright (sky above grass) | 22, 14 |
| `EM-PHOTO-03` | a HEIC (`fixtures/photos/upright.heic`, made by `lib/heic.mjs`) pushed and chosen the same way | the plugin hands over a JPEG; it arrives on the server as an upright JPEG | 22 |
| `EM-PHOTO-04` | network off, a photo taken and saved; then network on | the card says "Waiting to send" and the server hears nothing for 15 s; back online: one upload (201), one row with its id, nothing more in the next 30 s; then "Waiting to be checked" | 22, 08 |
| `EM-PLACE-01` (`em-place.mjs`) | the APK with the full data (about 120,000 places), a fresh start signed in at the test server (places on); positions from Android's test provider in the place of GPS, 25 m north of the Axbridge green man; Menu, Add a place, the agreement, pick mode; Use my position at 80 m, then at 8 m; a layer, a name, a note typed on the phone's keyboard; Send | at 80 m the button shows ±80 m and a tap gives `log.position.rough`, pick mode stays; at 8 m it places the point (`where_gps`); the places within 150 m from the real data (at most five, the green man among them), timed from the tap; no fix tick for a GPS point; the square pin drawn at the middle of the map, timed from Send; the phone's row and the server's (pending, `gps`, 8 m, the spot, no separate fix, the nearby list); "Added by you" says waiting to be checked | 23 |
| `EM-PLACE-02` | network off; a place put by moving the map under the cross ("Use this position"); Send; `am force-stop` and a start, still offline; network on | `saved_offline`, the square pin, the row `queued` and "Waiting to send"; after the restart still queued and drawn, and the server has heard nothing; back online: one POST (201), one row with its id, nothing more in 30 s | 23, 08 |
| `EM-PLACE-03` | a place saved; then the app force-stopped in pick mode, and again in the form after the position, a layer and a name | each start comes back on the map with no pick mode or form; no row and no pin for the half-made place (no drafts, new-places.md 3.1); the saved proposal and its pin remain | 23 |
| `EM-COMMENT-01` (`em-comment.mjs`) | the APK with the full data, an ordinary account signed in by its mail (the approval from this machine: the store reviewer's comments are never checked or shown); a card opened from the List, Add a comment, the agreement with the name typed on the phone's keyboard; two lines typed with the keyboard (an apostrophe, Enter for the line break); Send; the reviewer accepts it on `/review/comments` (signed in by the review mail, from this machine); a fresh install signed out opens the card and reports it | with the keyboard up the field, the public line and Send are above the keyboard (its touchable region from `dumpsys window`; screenshot kept); the comment first in the card's section, marked, and in My reports' Comments tab; the server's row exactly as typed, pending; on the other phone it shows with its byline and "Report this comment", no Remove; the report reaches the server and hides it on that phone; the card's and the section's times printed | 22 |
| `EM-COMMENT-02` | network off, a comment saved; `am force-stop` and a start, still offline; network on | `saved_offline` and "Waiting to send"; after the restart still on the card and queued (the features the server last named are remembered); back online: one POST (201), one row, nothing more in 30 s | 22, 08 |
| `EM-COMMENT-03` | a comment saved; the layer open with about 420 characters typed (in pieces: `input text` drops characters from one long string); Back; "Carry on"; `am force-stop`; then the system font at 130 % and the form again | the counter and Send above the keyboard; Back asks `discard_*` and Carry on keeps every word; after the kill the next start shows the map, no form, no row of the typed words, the saved comment still on the card; at 130 % the field, the public line and Send above the keyboard; the font scale put back | 22 |
| `EM-PICK-01` (`em-pick.mjs`, review 7) | the fixture APK, a fresh start signed in at the test server (places on); a) a place's card, Log a visit, "I found it", "Choose on the map"; b) the phone placed 40 m from the place through the console, Menu, Add a place, the first pick, Use this position, then the form's Change; c) the phone 10 m from the place, the card, Which way?, its Log a visit, "Choose on the map"; in each pick mode a real swipe (`input touchscreen swipe`) across the upper map | in each: every layer under pick mode hidden, nothing `inert`, the point under the finger is the map, Leaflet's map pane moved (and in a) the bar's distance changed), the cross still in the middle; screenshots before and after each swipe in `build/emulator/pick/`; where focus went after Use or Cancel is noted. On 0.7.0 (11 December 2026) a) and b2) failed with the screenshots the same to the byte | 08, 23 |

The photo, place and comment scenarios run with the others in `make verify-emulator` (about 2 to 4 minutes each; `--only
EM-PHOTO-01,...` or `IR_ONLY` for one). run-all starts the test server with photos, places and comments on (`PUBLIC_URL`
the address the emulator reaches it at, so the sign-in and review mails name it) and names its folder and log to them
(`IR_TEST_SERVER_STATE`, `IR_TEST_SERVER_LOG`); run alone, `em-photo.mjs` starts its own. Pushed pictures are deleted
again, and the network is switched back on in a `finally`.

D-TEST-08 (REQ-15). The emulator suite asserts on beacons, `dumpsys`, `logcat` and screenshots, never on
WebView text (TC section 4: `uiautomator` shows none). Attaching Playwright to the WebView over the debugging
socket is a later experiment (OI-ARCH-08), not a dependency. Exception, decided 10 December 2026 for the photo,
place and comment scenarios only: a photo, a place or a comment must be added through the same buttons a person taps (no debug command adds one), so
`lib/webview.mjs` attaches to the debug build's WebView over its DevTools socket (`adb -s emulator-5580 forward
tcp:7471`) to find elements by `data-testid` and to read the sheet's and the card's words; every tap is still a real
touch (`input tap` at the element's place on the screen). A release build has no such socket.

### 5.4 SKIPPED, honestly

`run-all.mjs` exits 0 with `SKIPPED: <reason>` on stdout and `skipped` in `summary.jsonl` (status code 77 from
the part wrapper) in exactly these cases, and no others:

| Reason | Detected by |
|---|---|
| `IR_EMU=no` | the environment, as an explicit choice |
| no Android SDK or platform 36 | `$ANDROID_HOME/platforms/android-36` missing |
| no hardware acceleration | `emulator -accel-check` fails |
| no system image | `system-images/android-36/google_apis/x86_64` missing |
| serial 5580 is up and is not `places-e2e` | `emu avd name` differs |
| the APK was not built | missing file (the Makefile builds it first, so this means `verify-android` itself skipped) |

Everything else (boot timeout, install failure, a missing beacon) is a failure. With `STRICT=1` any skip fails
the run. The summary line for a skipped emulator part is `SKIPPED (not a pass)`.

## 6. Shared golden fixtures

D-TEST-09 (REQ-07, REQ-08, REQ-12, REQ-15). Behaviour that must be the same in two languages is pinned by
one fixture file read by each, so neither implementation can drift without a test failing in the other.

### 6.1 Layout and envelope

```
core/fixtures/
  index.json                 every fixture, its consumers and its hash
  README.md                  how fixtures are made and changed
  alerts/                    traces, the small index, expected decisions        (alerts.md)  ts, kt
  reports/                   report JSON in every shape, valid and invalid       (api.md)     ts, go
  signin/                    link formats, token shapes, request and answer pairs (api.md)    ts, go
  links/                     parseLink table, including the sign-in link a Go test builds     ts, go
  filters/                   isShown truth table, folding, near, ordering, GPX golden  (web parity) ts, node
  points/                    a tiny points file (bytes as hex) and its decoded rows (data.md) ts, kt, node
  grid/                      coordinates and their grid cell and distance (haversine)         ts, kt, node, go
  errors/                    status and body to ServerError kind                               ts, go
```

Every file is UTF-8, LF, two-space JSON with sorted keys:

```json
{ "fixture": "alerts/trace-walk-past-well", "schema": 1,
  "description": "A walk past one place at 1.4 m/s with 15 m noise",
  "provenance": "hand-written from alerts.md section 5.4; positions from data/fixture place wells-01",
  "cases": [ { "name": "...", "input": { }, "expect": { } } ] }
```

`index.json`: `{ "fixtures": [ { "path": "reports/minimal.json", "sha256": "...", "consumers": ["ts","go"] } ] }`.

### 6.2 Loading it

| Language | Loader | Notes |
|---|---|---|
| TypeScript | `core/test/fixtures.ts` `loadFixture(path)` reads `core/fixtures/<path>` with `node:fs` (test tsconfig only; `core/src` still has no Node types) | Vitest in `core/` and in `mobile/` (alias `@rocks/fixtures`) |
| Go | `server/internal/testfixtures.Load(t, "reports/minimal.json")`: walks up from the test's directory to the folder that holds `server/go.mod`, then `../core/fixtures` (`go:embed` cannot reach outside the module) | fails the test if the file is missing, never skips |
| Kotlin | Gradle: `sourceSets.test.resources.srcDir '../../../../core/fixtures'` from `mobile/plugins/ir-alerts/android`, and `tasks.test { inputs.dir(...) }` so a changed fixture reruns the tests (the reference app's lesson) | read with `javaClass.getResource` |
| Node | `scripts/app/lib/fixtures.mjs` | data build tests |

### 6.3 Rules

D-TEST-10 (REQ-15). (1) A fixture lists every consumer in `index.json`; `check-fixtures.mjs` fails if a listed
consumer's tests do not mention the file's path (it greps each language's test tree), if a fixture file is not
in the index, or if the hash differs from the index. (2) A fixture is not generated by the code it tests. The
`provenance` field says what it was made from; "output of the TypeScript implementation" is refused in review
for any fixture whose consumers include only TypeScript. Where a rule exists in two languages the expected
values are written by hand from the rule's text. (3) Changing a fixture's `expect` changes its hash, so the
change shows in the diff of `index.json` and needs the commit message line `Fixture: <path> <why>`
(`.githooks/commit-msg` checks the line when `core/fixtures/` is staged). (4) Fixtures hold no real person's
data: emails end `@example.test`, positions are fixture places or the middle of a field.

## 7. Accessibility checks

D-TEST-11 (REQ-03). No accessibility library is added: `axe-core` and the packages built on it are MPL-2.0,
which brief section A rules out (`pa11y` is LGPL). The checks are our own, small, and tested against bad
input so they cannot pass vacuously. Playwright's `locator.ariaSnapshot()` and `toMatchAriaSnapshot()` are
part of the pinned Playwright (https://playwright.dev/docs/aria-snapshots, 8 December 2026).

| Id | Check | How | Level |
|---|---|---|---|
| `CU-A11Y-01` | every foreground and background token pair in `tokens.json` meets WCAG 2.2 contrast (4.5 for text, 3 for large text and interface parts), light and dark, including the two dark-mode failures of BUG-002 | `contrastRatio` in `core/src/a11y/` implements the WCAG relative-luminance formula; the test loads `mobile/app/assets/tokens.json` (N-UX-01) | core unit |
| `CU-A11Y-02` | `contrastRatio` against published reference values (black on white 21, `#767676` on white 4.54) | table | core unit |
| `BE-A11Y-01` | every visible interactive element (`button`, `a[href]`, `input`, `select`, `textarea`, `[role=button]`, `[tabindex]`) has a non-empty accessible name (aria-label, labelledby, text, label, alt, title) | an in-page function in `e2e/support/a11y.ts`, run on every main screen and every layer | browser |
| `BE-A11Y-02` | every such element's hit area is at least 48 by 48 css pixels (bounding box including padding); the map zoom buttons too | same | browser |
| `BE-A11Y-03` | rendered text contrast: for every visible text node, computed `color` against the effective background (walking up ancestors; elements over images or gradients go on a reviewed list with a reason, not silently passed) is at least 4.5, or 3 for text of 24 px or 18.66 px bold, in light and dark (`colorScheme` emulation) | same | browser |
| `BE-A11Y-04` | layers: opening one moves focus inside it; Tab stays inside while it is open; Escape closes the top layer; closing returns focus to the opener; each has `role="dialog"` and `aria-modal` or `role="region"` with a name | keyboard script | browser |
| `BE-A11Y-05` | `prefers-reduced-motion: reduce`: `document.getAnimations()` is empty after the screen settles and map moves are not animated | `page.emulateMedia` | browser |
| `BE-A11Y-06` | large text: root font size 150 percent and 200 percent: no horizontal scroll, and the primary action of each screen is still inside the viewport or reachable by scrolling | style override | browser |
| `BE-A11Y-07` | page has `lang="en-GB"`, a title, one `h1` per route, landmarks (`main`), and the viewport meta does not set `user-scalable=no` or `maximum-scale=1` | DOM | browser |
| `BE-A11Y-08` | the map: in canvas mode the container has `role="img"` and a label that points to the list; DOM-mode markers are focusable with names; the list is reachable by keyboard and holds every place the map draws up to the list's limit | DOM and `ariaSnapshot` | browser |
| `BE-A11Y-09` | status and error text appears in a `role="status"` or `role="alert"` region (toasts, sign-in states, sync results) | DOM | browser |
| `BE-A11Y-10` | tab order: moving through a screen with Tab visits every interactive element in a visual order (top to bottom, left to right within a row) | key presses | browser |
| `ST-A11Y-01..04` | the checking function itself: bad fixtures (a button with no name, a 20 px target, grey on white at 2:1, a dialog that does not trap focus) each produce a violation | `e2e/support/a11y.test.ts` under Vitest with happy-dom, and the same bad page loaded in Playwright | static |

Not automated and listed in the handover: TalkBack on a phone, a real font-scale setting on the emulator, and
colour-blindness simulation. The emulator is asked only for one check: `settings put system font_scale 1.5`
then a screenshot kept for review.

## 8. Performance checks with the full database

D-TEST-12 (REQ-03, REQ-04, REQ-05). `make perf` builds the full data (`build/app-data`, 119,573 places), a web
build that bundles it (`.output-perf`), and runs three things. It is not in `make verify` (it needs a quiet
machine); `verify` runs the cheap size checks (`ST-APK-02`, the data build's size limits).

| Part | Where | What |
|---|---|---|
| Data build | `DB-PERF-01` | build time; gzip size of the database at most 14 MB; points file at most 1.7 MB raw; overview file at most 6.5 MB; the manifest's counts equal the sum of `data/layers.json`; every named query shape (viewport, nearest 20, folded-text search, layer counts) against a brute-force filter returns identical rows, and its median time over 25 runs is recorded |
| Browser, 4x throttle | project `perf`, `BE-PERF-02..08` | CDP `Emulation.setCPUThrottlingRate` 4 and `Performance.getMetrics`; budgets PERF-02, 03, 05, 07, 08 of AR section 13: filter rebuild, pan and zoom, points load and index build, JS heap, DOM nodes; queries against the wasm database (PERF-04 browser figures) |
| Emulator | `EM-PERF-01`, `-04`, `-06`, `-10` | `am start -W` TotalTime median of 5 cold starts after `force-stop`; the `app-ready` beacon time; native query timings through a debug command that times the four query shapes and emits `perf-queries`; `dumpsys meminfo` PSS after 60 s of scripted use (50 swipes with `input swipe`, 10 zooms, 5 filter toggles); `dumpsys gfxinfo` janky-frame percentage |

Method: each figure is the median of 5 runs after one warm-up; before a run the script reads the load average
(`os.loadavg()[0]`) against the core count, and if it is over 0.8 times the cores the run is marked `noisy` and
cannot be promoted from `target` to `measured`. Output: `test-results/perf/perf.json`
(`{ id, value, unit, budget, status, noisy }`), compared with `scripts/app/budgets.json` (`{ id, target, limit,
status: 'target' | 'measured' }`). A `target` budget is printed WARN and counted UNMEASURED in the summary; a
`measured` one fails when over its limit. `make perf --promote` rewrites `budgets.json` with the measured
values and `limit = 1.5 * measured`, only from a non-noisy run, and the commit message says so.

Honesty rules: the emulator is x86 on a shared machine, so its numbers are relative, not phone numbers;
budgets that no run has measured are reported "UNMEASURED" and never as passes; an emulator run that cannot
happen is SKIPPED (section 5.4).

## 9. How a reviewer can tell a test that cannot fail

### 9.1 The questions a review asks of every test

| # | Question | A bad answer looks like |
|---|---|---|
| 1 | What single change to the code under test would make this fail? Name the line. | "none", or only a change to the test |
| 2 | Does the assertion read what the unit produced, or the thing it was given? | `expect(input).toEqual(input)`; asserting a mock was called with what the test just set |
| 3 | Is the expected value computed by the code under test, or by the same formula? | `expect(f(x)).toBe(f(x))`; a test that recomputes the rule |
| 4 | Is a "does not happen" claim backed by a positive control? | "no duplicate notification" with no case where a second one is allowed |
| 5 | Does an error-path test assert on the error's content, not just that something threw? | `expect(() => f()).toThrow()` with no message or kind |
| 6 | Could the test pass with the feature switched off or the file not loaded? | an e2e test that reads text that is on the page in every state |
| 7 | Does it wait for a condition, or hope? | `waitForTimeout`, `setTimeout` in a test |
| 8 | If it is a fix, did a test fail before the fix? | no red commit |
| 9 | Where the screen asks a person to do something to the map (move it, drag it, tap it), does the test do that thing through real input: a drag, a key, a touch? (review 7) | the map put in place through the test seam's `setView`, then the button pressed: it passes while the map cannot be moved |

### 9.2 Machine checks (`lint-tests.mjs`, each with its own bad-input test)

| Id | Rule | Why |
|---|---|---|
| `ST-TLINT-01` | every test function or `it` has at least one assertion call (`expect`, `assert`, `t.Error`, `t.Fatal`, `require`, `assertEquals` and the project's `expect` wrapper); Playwright tests must import `expect` from `e2e/support/expect.ts`, which counts calls and fails a test that made none, in an `afterEach` | a test with no assertion passes forever |
| `ST-TLINT-02` | no `.only`, `.skip`, `it.todo`, `t.Skip`, `@Ignore`, `fdescribe`, `test.fixme` (use `skipUnless`) | hidden skips (D-TEST-03) |
| `ST-TLINT-03` | no `expect(true)`, `assert(true)`, `expect(x).toBeTruthy()` on a value that is not a boolean, `toBeDefined()` as the only assertion | tautologies |
| `ST-TLINT-04` | no assertion inside an `if`, ternary or `try` whose `catch` is empty or only logs | the assertion may never run |
| `ST-TLINT-05` | no `waitForTimeout`, `sleep` or `setTimeout` waits in e2e and unit tests | flakiness hiding a race |
| `ST-TLINT-06` | `.resolves` and `.rejects` assertions must be awaited or returned | the promise assertion is dropped |
| `ST-TLINT-07` | in e2e, `page.route` may not stub an address under `/v1` or `/__data__` (the things under test); only the third party in 2.3 | mocking the subject |
| `ST-TLINT-08` | a snapshot assertion (`toMatchSnapshot`, `toMatchAriaSnapshot`) must have its snapshot file committed and under 4 KB, or have a comment `// reviewed:` with a date | an auto-updated snapshot is a test that cannot fail |
| `ST-TLINT-09` | a title that begins with a test id must match `^(CU|AU|CT|SV|JV|RB|DB|ST|BE|EM)-[A-Z0-9]+-\d{2}\b` and the id must be unique across the repository | the matrix and the review log refer to ids |
| `ST-COLLECT-01` | per level, the count of tests found in source equals the count in the JUnit file | a misnamed file silently runs nothing |

Vitest's setup file also calls `expect.hasAssertions()` in a global `beforeEach`, and the Go tests use a
`mustAssert(t)` helper in table loops that fails if a loop ran zero iterations (an empty table passes
otherwise).

### 9.3 Mutation smoke (`make mutants`, run each review round, not in `verify`)

`scripts/app/mutants.mjs` reads `scripts/app/mutants.json`:

```json
[ { "id": "M-01", "file": "core/src/sync/retry.ts", "find": "Math.min(attempt, RETRY_BASE_MS.length - 1)",
    "replace": "attempt", "test": "cd core && npx vitest run src/sync", "expectFail": true } ]
```

It copies the tracked files into a temporary directory (never the working tree), applies one mutation at a
time, runs the named test command with a timeout, and reports any mutant whose tests still pass (a survivor).
`make mutants` fails on a survivor. A mutant whose `find` text is no longer in the file also fails (so the list
cannot go stale). The initial list, one or more per behaviour that matters:

| Id | Mutation | Must be killed by |
|---|---|---|
| M-01 | remove the clamp on the retry index | `CU-SYNC-04` |
| M-02 | jitter factor `0.8 + 0.4*r` to `1` | `CU-SYNC-05` |
| M-03 | swap the guard and layer rows in `backAction` | `CU-NAV-05` |
| M-04 | `LayerStack.push` stops de-duplicating | `CU-NAV-02` |
| M-05 | hit radius `<=` to `<` | `CU-HIT-03` |
| M-06 | canvas-to-DOM threshold 240 to 300 | `CT-MAP-01` |
| M-07 | release allows `http:` addresses | `CU-CONFIG-04` |
| M-08 | email pattern removed from `redact` | `CU-LOG-05` |
| M-09 | `hideVisited` not applied in `isShown` | `CU-FILTER-*` |
| M-10 | near distance `<=` to `<` | `CU-FILTER-*` |
| M-11 | outbox marks `sent` before the 2xx | `AU-SYNC-02` |
| M-12 | `sending` items not re-sent at start | `AU-SYNC-03`, `CU-SYNC-13` |
| M-13 | Supercluster `maxZoom: 13` to `14` | `AU-MAP-02` |
| M-14 | client keeps a reply of an old epoch | `AU-MAP-04` |
| M-15 | `parseLink` id pattern widened | `CU-LINK-07` |
| M-16 | device grace of 10 minutes removed | `AU-DEVID-03` |
| M-17 | installer skips the hash comparison | `BE-DATA-03`, `DB-*` |
| M-18 | cool-down of 14 days to 0 | `JV-POLICY-*`, `CU-ALERT-*` |
| M-19 | server treats a repeated report id as new | `SV-REPORT-*` |
| M-20 | export shape key renamed | `BE-REV-02`, `SV-EXPORT-*` |

### 9.4 Fixes start red

D-TEST-13 (REQ-16). Every bug fix commit adds or changes a test and carries the trailer
`Test-first: <test id>`. `scripts/app/prove-red.sh <test id> <commit>` checks out the parent's source files
into a temporary tree, applies only the commit's test files, runs that test and requires a failure; the review
log (`docs/app/reviews/`) records the command's result for each finding it closes. `check-docs.mjs` fails if a
finding marked fixed names a test id that does not exist in the sources.

### 9.5 Other devices against circular tests

Golden fixtures (section 6) are hand-written, are read by two languages, and are hashed. The data build test
compares every query with a brute-force filter written separately from the query. The e2e tests compare the
screen with the server's own record, read through a second path (a second browser context or the server's CLI),
not with the same page.

## 10. Requirement matrix

The authoritative copy is `docs/app/test-matrix.json`, read by `scripts/app/check-matrix.mjs`:

```json
{ "REQ-07": { "SV": { "min": 8 }, "CU": { "min": 4 }, "BE": { "ids": ["BE-AUTH-01","BE-AUTH-04"], "min": 6 }, "EM": { "ids": ["EM-AUTH-01"] } } }
```

The script scans sources for tags (`[REQ-nn]`, `REQ-nn`), checks that for each requirement every listed level
has at least `min` tagged tests and that every listed id exists, and then checks the last results
(`test-results/*/junit.xml`) to confirm those tests ran and passed rather than skipped. A requirement with a
level missing fails `make verify`. The table is the reader's copy.

| REQ | Levels that must carry it | Named proof (anchors; the other sections' tests are tagged and counted) |
|---|---|---|
| 01 Stack | static | `ST-STACK-01..04` check-stack (exact pins, lockfile, banned packages); `ST-IMP-01..08`; CI `verify` workflow |
| 02 Installable | static, emulator | `make apk` then `ST-APK-01..04`; `EM-START-01`, `EM-AUTH-01` (native HTTP and the debug network rule) |
| 03 See places | CU, AU, CT, BE, EM | `BE-SEE-01..05`, `BE-MAP-01..05`, `CT-MAP-*`, `AU-MAP-*`, `CU-HIT-*`, `BE-BACK-*`, `BE-A11Y-*`; `EM-START-01`, `EM-LINK-01`, `EM-BACK-01`, `EM-PERF-*` |
| 04 Filter like the web | CU, AU, BE | `CU-FILTER-*` (one test per WEB row marked match or adapt, tagged with its `WEB-nnn`), `AU-FILTERS-01..05`, `BE-FILT-01..12`, `BE-LINK-02` |
| 05 Offline database | DB, AU, BE, EM | `DB-*` (rebuild is byte-identical; every query against brute force), `AU-BOOT-02`, `BE-OFFLINE-01..04`, `BE-DATA-01..09`, `EM-START-02`, `EM-DATA-01..03`, `EM-DB-01` |
| 06 GPS offline | CU, BE, EM | `CU-HEADING-*`, `BE-GPS-01..05`, `BE-OFFLINE-01`, `EM-GPS-01` |
| 07 Sign in | SV, CU, BE, EM | `SV-AUTH-*` (every edge case in `api.md`: expiry, repeat, other device, rate limits, scanner GET, sign out), `CU-SIGNIN-01..10`, `AU-DEVID-01..04`, `BE-AUTH-01..10`, `EM-AUTH-01` |
| 08 Reports | CU, AU, SV, BE, EM | `CU-REPORT-*`, `AU-SYNC-01..04`, `SV-REPORT-*` (idempotency, community status), `BE-REP-01..09`, `BE-SYNC-01..04`, `EM-REP-01` |
| 09 Visited and wishlist | AU, BE, EM | `AU-MARKS-01..04`, `BE-MARK-01..04`, `BE-BOOT-03`, `EM-DB-01` |
| 10 Review | SV, BE | `SV-REVIEW-*`, `SV-EXPORT-*`, `BE-REV-01..03` (export through `apply-corrections.mjs`, `DB-EXPORT-01` runs the same file through the script and compares its dry-run output) |
| 11 Suggest a source | SV, BE | `SV-SUGGEST-*`, `BE-SUG-01..02` |
| 12 Nearby alerts | CU, JV, RB, BE, EM | `CU-ALERT-*` and `JV-*` run the same `core/fixtures/alerts/` traces; `RB-NOTIF-*`; `BE-ALERT-01..03`; `EM-ALERT-*` |
| 13 Usage rights | static, CU, CT, BE | `check-sources` (`ST-SRC-01..03`), `CU-CREDITS-01..03`, `CT-CREDITS-01`, `BE-CREDITS-01`, `BE-SEE-04`; a review pass against the README's usage table is recorded in `docs/app/reviews/` |
| 14 Privacy | SV, BE, static | `SV-PRIV-*` (delete, export, least stored), `BE-PRIV-01..04`, `CU-LOG-05`, `ST-SECRETS-01..03`; the privacy notice review |
| 15 Tests | all | `make verify` from a clean checkout; `ST-TLINT-*`, `ST-COLLECT-01`, `check-matrix`, `ST-FIX-*` (fixtures consumed) |
| 16 Review | process | `check-docs.mjs`: `docs/app/reviews/` exists, each finding has a status, each fixed finding names an existing test id (D-TEST-13) |
| 17 Unattended | process | `check-docs.mjs`: `docs/app/handover.md` exists and lists the owner's items with defaults (server address, mail, store accounts, signing key) |

## 11. Tests (this section)

| Level | Test ids | What they prove |
|---|---|---|
| Static (node:test) | `ST-IMP-01..08`, `ST-LIC-01..05`, `ST-APK-01..05`, `ST-SECRETS-01..03`, `ST-SRC-01..03`, `ST-STACK-01..04`, `ST-VER-01..04`, `ST-FIX-01..05`, `ST-MATRIX-01..04`, `ST-TLINT-01..09`, `ST-COLLECT-01`, `ST-PORTS-01..04`, `ST-A11Y-01..04` | each check script fails on a bad input as well as passing on a good one |
| Scripts | `ST-PORTS-01..04` | ports are inside 7400 to 7499, stable per path, distinct per slot, main checkout 7410 to 7415 |
| Scripts | `ST-MUT-01..03` | the mutation runner finds a survivor, reports a stale `find`, and never writes to the working tree |
| Core unit | `CU-A11Y-01..02` | contrast |
| Browser | the table in 4.6 | whole flows |
| Emulator | the table in 5.3 | the native path |
| Harness | `BE-HARNESS-01..05` (in `e2e/support/harness.e2e.ts`) | the mail sink decodes quoted-printable and base64 and times out with a clear message; the data host serves each scenario with the right bytes (a corrupt scenario really differs from `v1`); the proxy `drop-once` really drops once; `network.off` really blocks and `network.on` restores; the server started by the harness is the freshly built binary (its `/v1/health` version equals `git describe`) |

## 12. What this section needs from the others

| Id | From | Need |
|---|---|---|
| T-DATA-01 | data.md | `build-app-db.mjs --fixture --out <dir>` writing scenarios `v1`, `v2`, `corrupt-gz`, `corrupt-sha`, `old-schema` and a manifest, from `data/fixture/`; the full build `--out build/app-data`; deterministic bytes |
| T-DATA-02 | data.md | the fixture fixtures under `core/fixtures/points/` and `grid/`; the list of query shapes for `DB-PERF-01` |
| T-API-01 | api.md | the sign-in and report edge cases as a list with ids so `SV-AUTH-*` and `SV-REPORT-*` exist for each; fixtures in `core/fixtures/reports/`, `signin/`, `errors/` |
| T-SRV-01 | server.md | environment variables: listen address, database path, base URL, SMTP address (no TLS, no auth for the sink), owner e-mail allow-list, sign-in link TTL, rate limits, data folder; a read-only CLI `rocks-server reports --db <path> --json` for the emulator checks; clean shutdown on SIGTERM; mails sent through the SMTP path the same way as in production |
| T-ALR-01 | alerts.md | fixture traces and the expected-decisions files under `core/fixtures/alerts/` with a `dt` per step so `route.mjs` can play them; the expected notification fields per trace for `notification.mjs`; its debug commands (AR 7.5) |
| T-UX-01 | ux.md | `data-testid` names (`mobile/app/lib/testids.ts`); `tokens.json` with colour pairs per mode; the route and layer constants; every user-visible word the tests read; the reviewed list of elements over images for `BE-A11Y-03` |

## 13. Objections to the brief

None that block testing. One clarification: brief section M says `make verify` runs everything and a part that
cannot run says SKIPPED. REQ-15 says `make verify` passes from a clean checkout. These agree only if a skipped
emulator part is allowed to leave `verify` green; the design lets it (exit 0, printed as "SKIPPED (not a
pass)") and gives CI `STRICT=1` so a skip there fails. If the owner wants a local `verify` to fail on a skip,
set `STRICT=1` in the Makefile default.

## 14. Open issues

| Id | Issue | Default taken |
|---|---|---|
| OI-TEST-01 | `node:sqlite` could read the server database directly for emulator checks, but it is experimental in Node 22. | use the server's read-only CLI (T-SRV-01), not `node:sqlite` |
| OI-TEST-02 | Whether Chromium's CDP offline mode fires `online` and `offline` events in the pinned Playwright. | `network.off` also dispatches the events itself if they did not fire; `BE-HARNESS-04` checks it |
| OI-TEST-03 | Real heap of the worker is not exposed in all Chromium builds (`performance.memory`). | PERF-07 reports the main-thread figure and marks the worker's as unmeasured |
| OI-TEST-04 | Reading the app on the emulator through the WebView debugging socket. | not used; beacons and `dumpsys` (OI-ARCH-08) |
| OI-TEST-05 | A full-size emulator run takes 10 to 15 minutes at load 20 or more. | two APKs, one boot, scenarios in the order of 5.3, cap of 20 minutes |
| OI-TEST-06 | The mutant list covers only chosen rules. | extended in each review round; a fix adds its own mutant |

## 15. Not in this version

iOS tests (no Mac here); Maestro or other UI-driving tools; visual-diff screenshot comparison (screenshots are
kept for reviewers, not compared); automated TalkBack and real-device runs; load tests of the server beyond its
rate-limit tests; CI running the emulator; fuzzing (the server's JSON parser is tested with a fixed list of
bad bodies, not fuzzed); mutation testing in CI (it runs by hand in review rounds).
