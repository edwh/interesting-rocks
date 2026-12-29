# Architecture: how the app is put together

Status: design, 8 December 2026. Owner of this file: the architecture designer. Inside the frame set by
`brief.md`. Requirement ids are from `../requirements.md`. Research is cited, not repeated:
`../research/toolchain.md` (TC), `../research/ci-and-release.md` (CI), `../research/offline-map-and-db.md` (MAP),
`../research/web-parity.md` (WEB). Other sections: `data.md`, `api.md`, `server.md`, `alerts.md`, `ux.md`,
and `testing.md` (written with this file).

Every decision has an id (D-ARCH-nn) and says which requirement it serves. Where a decision depends on a
contract that another section owns, the dependency is listed in "What this section needs from the others".
Exact configuration file contents are reconciled with the scaffold afterwards; the rules here are what must
survive that reconciliation.

## 1. Module map and dependency rules

```
core/                      framework-free TypeScript. Alias @rocks/core. Own package.json, tsconfig, Vitest.
  src/ports/               every adapter INTERFACE (section 2), plus storage ports named by data.md
  src/geo/                 distance, bearing, bounding boxes, miles, grid cell maths (cell definition: data.md)
  src/filters/             isShown, search folding, near, list modes and ordering (WEB-025, 031, 050 to 056)
  src/places/              kindOf, placeUrl, lastSeen, record types
  src/points/              points-file reader (byte layout: data.md)
  src/api/                 request and response types (report model: api.md)
  src/server/              ServerClient, ServerError (section 2.3)
  src/sync/                SyncEngine, RetryPolicy (section 8)
  src/auth/                SignInMachine (state machine, section 5.4), DeviceIdentity
  src/reports/             outbox rules, draft validation
  src/alerts/              TypeScript alert engine (rules: alerts.md)
  src/icons/               glyph path data, pin and cluster geometry (colours and sizes: ux.md tokens)
  src/links/               parseLink
  src/nav/                 LayerStack, backAction
  src/log/                 RingLog, redact
  src/config/              RuntimeConfig resolution, URL rules
  src/credits/             buildCredits (layer attributions and licences for the About screen)
  src/a11y/                contrastRatio and name checks used by tests
  fixtures/                shared golden fixtures (testing.md section 6)
mobile/
  app/                     Nuxt srcDir
    pages/ components/     screens (ux.md)
    stores/                Pinia stores, thin (section 5)
    composables/           useServices, useBackClose, and similar one-line glue
    lib/
      adapters/<name>/     types re-export, phone.ts, browser.ts, fake.ts, index.ts (section 2)
      boot/                start-up sequence (section 6)
      map/                 Leaflet glue, cluster engine, worker, canvas layer (section 9)
      sync/                SyncJob implementations that need app services
      debug/               DebugCommands (debug builds only)
      services.ts testhooks.ts routes.ts layers.ts
    plugins/               *.client.ts start-up wiring only
    assets/                tokens, fonts, overview.pmtiles, licences.json, bundled data snapshot
  e2e/                     Playwright (testing.md)
  plugins/ir-alerts/       the local Capacitor plugin (alerts.md)
  android/                 committed Capacitor Android project
  modules/                 Nuxt modules we write (licences)
  capacitor.config.ts  nuxt.config.ts  app-identity.json
server/                    Go (server.md, api.md)
scripts/app/               data build, checks, emulator scripts (testing.md)
```

### 1.1 Rules

| # | Rule | Enforced by |
|---|---|---|
| R1 | `core/` imports nothing outside `core/`. No `vue`, `pinia`, `@capacitor/*`, `leaflet`, `@sqlite.org/*`, no DOM or Node globals at run time. | `core/tsconfig.json` has `lib: ["ES2023"]` and `types: []`, so a DOM or Node name does not compile; `check-imports` |
| R2 | `core/` talks to the platform only through interfaces in `core/src/ports/`, passed in as constructor arguments. No singletons, no `Date.now()`, `Math.random()`, `setTimeout`, `fetch` in `core/` except inside the default `SystemClock`-style factories that are never imported by logic modules. | `check-imports` bans these names in `core/src` outside `core/src/ports/defaults.ts` |
| R3 | `@capacitor/*`, `capacitor-secure-storage-plugin`, `@capacitor-community/*` are imported only in `mobile/app/lib/adapters/*/phone.ts` and in `mobile/plugins/ir-alerts/src`. | `check-imports` |
| R4 | `leaflet`, `supercluster`, `protomaps-leaflet`, `pmtiles` are imported only under `mobile/app/lib/map/`. `supercluster` only in `clusterEngine.ts`. | `check-imports` |
| R5 | `@sqlite.org/sqlite-wasm` is imported only in the storage adapters' browser and test implementations (names: data.md). | `check-imports` |
| R6 | Stores (`mobile/app/stores/*.ts`) hold state and call services. They import none of R3 to R5, use no `fetch`, `Date.now`, `Math.random`, `setTimeout`, and each file is at most 250 lines. Rules live in `core/` or `lib/`. | `check-imports` and a line count |
| R7 | Components and pages reach adapters only through `useServices()`. They never import from `lib/adapters/*/phone.ts` or `browser.ts`. Only `components/map/MapView.vue` may import from `lib/map/`. | `check-imports` |
| R8 | Every rule-bearing class takes a `Deps` interface (clock, ports, repos, log). The Pinia store builds the real deps; the Vitest spec builds fakes; Playwright replaces deps through `window.__IR_TEST__` (section 3). | review checklist, `AU-ARCH-02` |
| R9 | Optional native calls never block start-up and never throw to the caller: each adapter method either resolves or rejects with a typed error, and start-up code wraps every optional call in `safe()` which logs and returns a fallback. | `AU-BOOT-05` |
| R10 | A Capacitor plugin proxy is never the value of a promise. Adapters import plugins dynamically and return `{ p: plugin }` wrappers (a plugin object answers every property, including `then`; TC and the reference notes record the failure). | `AU-ADAPT-03` |

D-ARCH-01 (REQ-01, REQ-15). The rules above are the module boundary. `scripts/app/check-imports.mjs` reads
each file's imports with `ts.preProcessFile` (TypeScript is already a dev dependency, so nothing is added),
applies R1 to R7, and runs in `make verify` as part `imports`. Its own tests feed it files that break each rule
and expect a failure (testing.md section 9, so the check cannot silently pass).

D-ARCH-02 (REQ-01). The shared code is consumed by alias, not built: `@rocks/core` maps to
`../core/src/index.ts` in `nuxt.config.ts`, `vitest.config.ts` and `tsconfig`; `vite.server.fs.allow: ['..']`.
`core/package.json` has `main` and `exports` pointing at `./src/index.ts`, `sideEffects: false`, and its own
`tsc` and Vitest. The mobile package also lists `build.transpile: ['ir-alerts']` for the local plugin.

D-ARCH-03 (REQ-01). The Go module is `interestingrocks` at `server/go.mod`; the binary is built from
`server/cmd/rocks-server`. The TypeScript and Kotlin never import Go. Shared knowledge between the three
languages travels only as golden fixtures (testing.md section 6).

## 2. Platform adapters (other than storage)

All interfaces live in `core/src/ports/<name>.ts`. Each adapter folder
`mobile/app/lib/adapters/<name>/` has `phone.ts` (Capacitor, native), `browser.ts` (web APIs; used by the
Playwright build and the plain website build), `fake.ts` (scriptable, used by Vitest and by Playwright through
the seam) and `index.ts` (`create<Name>(env)` choosing by `Capacitor.isNativePlatform()`, always branching on
`isNativePlatform()` and never on `getPlatform()`). Storage adapters (places database, user database, points
store, data installer) follow the same folder rule but are specified in `data.md`.

`createServices(env, hooks)` builds one `Services` object:

```ts
export interface Services {
  clock: Clock; prefs: Prefs; secure: SecureStore; http: HttpPort;
  position: PositionPort; heading: HeadingPort; network: NetworkPort;
  haptics: HapticsPort; share: SharePort; files: FilesPort;
  appLife: AppLifePort; links: LinksPort; alerts: AlertsPort;
  log: AppLog; beacon: BeaconPort; config: RuntimeConfig;
  // storage ports, interfaces owned by data.md:
  placesDb: PlacesDb; userDb: UserDb; points: PointsStore; installer: DataInstaller;
}
```

### 2.1 Interfaces

```ts
export type Cancel = () => void;

export interface Clock {
  now(): number;                       // epoch ms
  monotonic(): number;                 // ms, never goes back (performance.now())
  after(ms: number, fn: () => void): Cancel;
  every(ms: number, fn: () => void): Cancel;
  offsetMinutes(atMs: number): number; // zone offset of the phone at that time (BST = 60)
}

export interface Prefs {                // small JSON values; keys all start "ir."
  get<T>(key: string, fallback: T): Promise<T>;   // never rejects; corrupt JSON returns fallback
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface SecureStore {          // tokens only
  get(key: string): Promise<string | null>;       // null for absent AND for unreadable
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string; headers?: Record<string, string>;
  body?: string;                        // JSON text only; no binary over this port
  timeoutMs: number;
}
export interface HttpResponse { status: number; headers: Record<string, string>; text: string } // header names lower-case
export interface HttpPort { request(r: HttpRequest): Promise<HttpResponse>; }   // rejects only with TransportError
export class TransportError extends Error { kind!: 'unreachable' | 'timeout'; detail!: string }

export interface Fix { lat: number; lon: number; accuracyM: number; altitudeM?: number;
                       speedMps?: number; courseDeg?: number; atMs: number }
export type PositionPermission = 'granted' | 'approximate' | 'denied' | 'prompt';
export type PositionError = { code: 'denied' | 'unavailable' | 'timeout'; detail: string };
export interface PositionPort {
  permission(): Promise<PositionPermission>;      // never prompts
  request(): Promise<PositionPermission>;         // prompts; called only after the explanation screen
  current(o: { timeoutMs: number; highAccuracy: boolean }): Promise<Fix>;   // rejects with PositionError
  watch(o: { highAccuracy: boolean }, onFix: (f: Fix) => void, onError: (e: PositionError) => void): Cancel;
}

export interface Heading { deg: number /* 0..360, clockwise from north */; accuracy: 'high' | 'medium' | 'low' | 'unreliable'; atMs: number }
export interface HeadingPort { available(): boolean; watch(on: (h: Heading) => void): Cancel; }   // compass only

export interface NetStatus { online: boolean; type: 'wifi' | 'cellular' | 'ethernet' | 'none' | 'unknown' }
export interface NetworkPort { status(): Promise<NetStatus>; onChange(cb: (s: NetStatus) => void): Cancel; }

export type BuzzKind = 'tap' | 'success' | 'warning' | 'alert';
export interface HapticsPort { buzz(kind: BuzzKind): void; setEnabled(on: boolean): void; }   // never throws

export interface SharePort { share(o: { title?: string; text?: string; url?: string }): Promise<'shared' | 'cancelled' | 'unsupported'>; }

export interface FilesPort {            // paths are relative to the app's private data folder
  writeText(path: string, text: string, o?: { append?: boolean }): Promise<void>;
  readText(path: string): Promise<string | null>;
  remove(path: string): Promise<void>;
  exportFile(o: { fileName: string; mime: string; text: string }): Promise<'shared' | 'saved' | 'cancelled'>;
}

export interface AppLifePort {
  onForeground(cb: () => void): Cancel;
  onBackground(cb: () => void): Cancel;
  onBack(cb: (e: { canGoBack: boolean }) => void): Cancel;   // Android back button; the browser build never fires it
  onUrlOpen(cb: (url: string) => void): Cancel;
  launchUrl(): Promise<string | null>;
  minimize(): Promise<void>;
  info(): Promise<{ version: string; build: number; platform: 'android' | 'web' }>;
}

export interface LinksPort {
  openExternal(url: string): Promise<void>;                  // https:, mailto:, geo: only
  directions(p: { lat: number; lon: number; name: string }): Promise<void>;
}

export interface BeaconPort { emit(name: string, data?: Record<string, string | number | boolean>): void; }
```

`AlertsPort` is the TypeScript view of the native plugin; its methods are those of `alerts.md`. This file fixes
only how it is wrapped (D-ARCH-12).

### 2.2 Implementations

| Port | Phone | Browser | Fake (scriptable) |
|---|---|---|---|
| Clock | `SystemClock` (same file for both) | same | `FakeClock`: `advance(ms)` runs due timers in order; `setOffset(min)` |
| Prefs | `@capacitor/preferences` | the same package (it falls back to `localStorage` keys `CapacitorStorage.<key>`) | `Map` |
| SecureStore | `capacitor-secure-storage-plugin`, imported dynamically, wrapped `{p}` (R10) | `Prefs` key `ir.secret.<key>` (the browser has no keystore; tests and the web build only) | `Map`, `failNextGet()` |
| HttpPort | `CapacitorHttp.request()` called explicitly (D-ARCH-05) | `fetch` | `FakeHttp`: route table, `delay`, `drop`, records every request |
| PositionPort | `@capacitor/geolocation` `checkPermissions`, `requestPermissions`, `getCurrentPosition`, `watchPosition`; `location` granted means `granted`, only `coarseLocation` granted means `approximate` | `navigator.geolocation` and `navigator.permissions` | `FakePosition`: `emit(fix)`, `fail(code)`, `setPermission(p)`, `watchers` count |
| HeadingPort | `deviceorientationabsolute` event (Chrome WebView), corrected for `screen.orientation.angle`; `available()` is false until the first event arrives within 2 s of `watch` | same events; absent on desktop | `FakeHeading.emit(deg)` |
| NetworkPort | `@capacitor/network` | `navigator.onLine` with `online` and `offline` events (`type: 'unknown'`) | `FakeNetwork.set(status)` |
| HapticsPort | `@capacitor/haptics` (`impact`, `notification`, `vibrate`) | `navigator.vibrate` if present | `FakeHaptics.calls[]` |
| SharePort | `@capacitor/share` | `navigator.share`, else copies the url to the clipboard and returns `unsupported` | `FakeShare.calls[]`, `result` |
| FilesPort | `@capacitor/filesystem` in `Directory.Data`; `exportFile` writes to `Directory.Cache` then `Share.share({files})` | `localStorage` `ir.file.<path>` (text only, small) and a Blob download for `exportFile` | in-memory map, `exported[]` |
| AppLifePort | `@capacitor/app`: `appStateChange`, `backButton`, `appUrlOpen`, `getLaunchUrl`, `minimizeApp`, `getInfo` | `visibilitychange`; `onBack` never fires; `launchUrl` reads the page's own URL fragment `#id` (WEB-110) | `FakeAppLife.emitForeground()`, `.emitBack()`, `.openUrl(u)` |
| LinksPort | see 2.4 | `window.open(url, '_blank', 'noopener')`; `directions` opens an OpenStreetMap link | `FakeLinks.opened[]` |
| BeaconPort | debug and e2e builds: `console.info('IR_BEACON ' + json)`, which Capacitor copies to logcat tag `Capacitor/Console`; release: no-op | same console line (so Playwright can read it with `page.on('console')`) | `FakeBeacon.events[]` |
| AppLog | section 10 | section 10 | `FakeLog.entries` |

### 2.3 The server client

`ServerClient` (in `core/src/server/`) wraps `HttpPort`. It adds the base URL from `RuntimeConfig`, the
`Authorization` header from the device token, JSON encoding, a 20 s default timeout (15 s for polls), and maps
every outcome to `ServerError`. It never retries; retrying belongs to the caller (section 8). The endpoint
methods (`ServerApi`) and the error body shape are owned by `api.md`.

```ts
export type ServerErrorKind =
  | 'not_configured'   // no server address: nothing was sent
  | 'unreachable' | 'timeout'                         // retryable
  | 'rate_limited'     // 429, retryable, retryAfterMs from Retry-After
  | 'server'           // 500 to 599 except 501, retryable
  | 'unauthorised'     // 401: the device token or session is not accepted
  | 'forbidden' | 'not_found' | 'conflict' | 'invalid'   // 403 404 409 400 422: not retryable
  | 'bad_response';    // answer was not the expected JSON: not retryable
export class ServerError extends Error {
  kind!: ServerErrorKind; status?: number; code?: string;   // code: from the api.md error body
  retryable!: boolean; retryAfterMs?: number; detail!: string; // detail: technical, for the log only
}
```

The timeout is an `AbortController` plus a `Promise.race` against `clock.after`, because an aborted native
request may not reject (reference notes). A thrown non-`ServerError` is wrapped as `unreachable`. Error text
shown to people comes from `ux.md`, never from `message` or `detail`; a test asserts that no screen text
contains "Failed to fetch" (`BE-OFFLINE-04`).

### 2.4 Decisions on adapters

D-ARCH-04 (REQ-15). Each adapter has a fake with the same type as the real one and a contract test file
`adapters/<name>/contract.test.ts` that runs the same assertions against the fake and the browser
implementation (phone implementations are exercised on the emulator). A fake that cannot be told to fail is not
accepted: every fake has `fail(...)` or equivalent.

D-ARCH-05 (REQ-07, REQ-08). The Capacitor global patch (`plugins.CapacitorHttp.enabled`) is OFF. The phone
`HttpPort` calls `CapacitorHttp.request({url, method, headers, data, responseType: 'text', connectTimeout, readTimeout})`
explicitly. Reason: the page says the explicit calls work with the patch unset and does not say whether
same-origin requests are exempt from the patch (https://capacitorjs.com/docs/apis/http, 8 December 2026); the
overview map file and all other bundled assets must stay on the WebView's own `fetch`. The native call avoids
CORS and mixed-content blocking, so the server sends no CORS headers (need N-API-01). Bodies are JSON text,
which the explicit call supports. Large binary transfers never use this port (the data installer is native).

D-ARCH-06 (REQ-06). `current()` and `watch()` ask for high accuracy; the phone `watch` uses
`enableHighAccuracy: true, maximumAge: 0, timeout: 20000` and restarts itself once on a `timeout` error.
Accuracy over 100 m is delivered unchanged; callers decide what to show. Only a `granted` permission delivers
fixes; `approximate` is reported so the UI can explain (alerts need precise location, `alerts.md`).

D-ARCH-07 (REQ-06). Heading is the compass, else the direction of travel. On Android the compass comes from the
`ir-alerts` plugin (`startCompass`, `stopCompass`, the `compass` event, alerts.md 3.3), which reads SensorManager
itself: TYPE_ROTATION_VECTOR, else TYPE_GEOMAGNETIC_ROTATION_VECTOR, else the accelerometer with the magnetometer.
The way the person faces is the sum of the level parts of the screen's top edge and of the phone's back
(`CompassMath`), so it is right lying flat, held upright and in between, and the screen's rotation is allowed for.
The plugin sends the latest reading ten times a second, again while the phone is still, with the sensor's accuracy
as `high | medium | low` (the rotation vector's own estimate of its error where the phone gives one, else the sensor's status, whose "unreliable" is said as `low`: some phones never say better although the heading is right, and the arrow should turn while the page asks for the figure of eight); the sensors are registered only between `startCompass` and `stopCompass`
and while the app is on screen. The web view's `deviceorientationabsolute` (`alpha` counted anticlockwise, so
`deg = (360 - alpha + screenAngle) mod 360`) is the second source: it is used when the plugin is missing or has said
nothing for a second (`lib/adapters/heading/phone.ts`). It was the only source until 28 December 2026, when a Galaxy
S24 Ultra, which has a magnetometer, showed "No compass found"; why that event was silent there was not found. The
iPhone reads `webkitCompassHeading` on `deviceorientation` (I-22). `lib/position/heading.ts`
`chooseHeading(compass, fix, nowMs)` returns the compass reading if it is under 2 s old and not
`unreliable`; else the fix's `courseDeg` if `speedMps >= 1.0`; else `null`. The location store also carries the
latest fresh compass accuracy (`compassAccuracy`, unreliable included), so Which way? can ask for the figure of
eight, and it waits 2 s after opening before it says there is no compass (ux.md S-10). Compass north is magnetic;
no correction is applied (declination over Great Britain is small, not measured here; the bearing arrow says
"approximate" in its help text, wording `ux.md`). Compass readings are smoothed with a circular
low-pass (`alpha = 0.25`) and drawn at most 10 times a second.

D-ARCH-08 (REQ-03, REQ-06). The phone `LinksPort.openExternal` assigns `window.location.href = url` for
`geo:` and `mailto:` and calls `window.open(url, '_blank')` for `https:`; Capacitor's Android WebView client
hands any URL that is not the app's own origin to the system as an intent. `@capacitor/app` has no `openUrl`
(https://capacitorjs.com/docs/apis/app, 8 December 2026), so there is no plugin call to make. This is
UNVERIFIED on the emulator: `EM-LINK-01` proves it, and if it fails the fallback is a method
`openExternal` in the local plugin (open issue OI-ARCH-03). `directions` builds
`geo:0,0?q=<lat>,<lon>(<name>)` with the name stripped of `()` and control characters and cut to 60 characters;
the browser build uses `https://www.openstreetmap.org/?mlat=<lat>&mlon=<lon>#map=17/<lat>/<lon>`.
Only `https:`, `mailto:` and `geo:` are accepted; anything else is refused and logged.

D-ARCH-09 (REQ-05). Network state is a hint, never proof. `NetworkPort` events trigger sync attempts
(section 8); only the outcome of a real request decides "the server is unreachable". The UI's "offline"
indicator reads `useConnectivityStore.reachable`, which is `true` after any successful server call, `false`
after an `unreachable` or `timeout` error or a `status.online === false`, and reset to "unknown" on every
foreground.

D-ARCH-10 (REQ-14). Device identity. `DeviceIdentity` (in `core/src/auth/`) keeps the device token in
`SecureStore` key `ir.device.token` and a non-secret marker in `Prefs` key `ir.device.issued.v1`
(`{ at }`), set after the server issued a token. Rules: (1) no token and no marker: register
(`POST /v1/devices`, api.md). (2) no token but a marker: the keystore may be unreadable, not empty; read again
at 0, 1, 2, 4 and 8 s, log "secure store empty for an issued device" (never the value), and do not register a
new device for 10 minutes from the first failed read (stored in `Prefs` `ir.device.grace.v1`). (3) After
the grace, register a new device and keep the old marker's `at` in the log. Reason: the secure-storage plugin
answers "does not exist" for both a never-set key and an unreadable keystore, and the reference app lost a
person's identity that way. Test `AU-DEVID-01..04`.

D-ARCH-11 (REQ-14). Backup. The manifest sets `allowBackup="true"` with `fullBackupContent` and
`dataExtractionRules` that include only the user database file (name: `data.md`) and exclude everything else:
the places database, the downloaded data, every shared-preferences file (so the device marker and secure
storage are not restored without their token) and the log. After a restore the phone registers a new device,
keeps the restored visits, wishlist and unsent reports, and signs in again. Report ids are made on the phone
(`api.md`), so a restored unsent report cannot count twice. Test `ST-APK-05` checks the merged manifest
and rules with `aapt2 dump xmltree`, not a real restore.

D-ARCH-12 (REQ-12). `AlertsPort` wrapping. `createAlertsPort(env)`: phone imports the plugin dynamically and
returns `{ p }`; `available` is `true` only on the phone; every method that does not exist on an older native
build is hidden by a `Proxy` returning `undefined` (a native plugin answers every name, R10), so the TypeScript
checks `typeof port.x === 'function'`. The browser implementation is the plugin's own `web.ts`, which runs
`core/src/alerts` fed by `PositionPort` (mode "while the app is open", the browser fallback in the brief).
The fake records calls and lets a test deliver "outbox drained" and "tap on a place" events.

## 3. The single test seam: `window.__IR_TEST__`

One file, `mobile/app/lib/testhooks.ts`, declares the type, reads the global once at start-up and exports
`hooks()`. Nothing else in the app reads `window.__IR_TEST__`. It is honoured only when
`config.build !== 'release'` (D-ARCH-13). Tests install it with `page.addInitScript` before the app loads.
The app also writes its own handles into `hooks.api` after start-up, so tests can reach inside without
touching Pinia internals.

```ts
export interface IrTest {
  adapters?: Partial<Services>;        // any adapter replaced by a fake (merged over the real services)
  clock?: Clock;                       // FakeClock for the whole app
  config?: Partial<RuntimeConfig>;     // server, data, tile address and build overrides
  delays?: Partial<Delays>;            // section 3.1
  keepDb?: boolean;                    // browser build: keep the in-memory databases across reloads (IndexedDB bytes)
  noBeacon?: boolean;
  api?: IrTestApi;                     // filled by the app when hooks are present
}
export interface IrTestApi {
  ready(): Promise<void>;              // resolves when start-up stage A is finished
  stage(): BootStage;
  services: Services;                  // the live services (real or replaced)
  router: { push(path: string): Promise<void>; path(): string };
  layers: { stack(): string[]; closeAll(): void };
  pressBack(): Promise<BackResult>;    // runs the same backAction as the Android button
  sync: { trigger(reason: SyncReason): Promise<void>; state(): SyncState };
  map: { view(): { lat: number; lon: number; zoom: number }; drawn(): DrawnSummary; hit(x: number, y: number): HitResult | null;
         setView(lat: number, lon: number, zoom: number): Promise<void>; idle(): Promise<void> };
  openLink(url: string): Promise<void>;                  // as if the system opened the app with it
  idle(): Promise<void>;                                 // no sync job, map request or timer pending
}
```

### 3.1 Every delay goes through the seam

`Delays` holds the production default and is the only place these numbers exist. Tests set them to small
values; if a hook is present and a value is not given, the production value is used (never "no wait", so a
test that forgets a delay fails loudly).

| Key | Production | Used by |
|---|---|---|
| `retryBaseMs` | `[2000, 5000, 15000, 60000, 300000, 900000]` | RetryPolicy (8.2) |
| `syncEnqueueDebounceMs` | 2000 | SyncEngine |
| `syncForegroundMinGapMs` | 30000 | SyncEngine |
| `syncTickMs` | 300000 | SyncEngine |
| `dataCheckMinGapMs` | 21600000 (6 h) | data update check |
| `signInPollMs` | 3000 | SignInMachine |
| `signInGiveUpMs` | 900000 | SignInMachine |
| `signInPollTimeoutMs` | 15000 | SignInMachine |
| `mapMoveDebounceMs` | 60 | MapController |
| `mapFilterDebounceMs` | 150 | MapController |
| `mapBusyAfterMs` | 400 | MapController |
| `searchDebounceMs` | 250 | search box |
| `viewSaveDebounceMs` | 1000 | map view memory |
| `splashStillStartingMs` | 8000 | loading template |
| `deviceGraceMs` | 600000 | DeviceIdentity |
| `toastMs` | 4000 | toasts |
| `logFlushMs` | 2000 | AppLog |
| `beaconQuietMs` | 0 | n/a |

D-ARCH-13 (REQ-15). The seam is typed in one file, undefined in production, ignored in release builds, and
every timing constant that would make a test slow is read through `delays`. `check-imports` fails if any other
file mentions `__IR_TEST__`. Test `AU-SEAM-01..03`.

## 4. Configuration

D-ARCH-14 (REQ-02, REQ-05, REQ-17). Runtime settings are resolved once at start-up by
`resolveConfig(buildDefaults, devOverrides, hooksConfig)` in `core/src/config/`, in this order of precedence
(highest first): test hooks; developer-corner overrides (`Prefs` `ir.dev.overrides.v1`); build defaults.

```ts
export interface RuntimeConfig {
  version: string;            // from VERSION, e.g. "0.1.0"
  versionCode: number;
  build: 'release' | 'debug' | 'e2e';
  gitDescribe: string;
  appId: string;              // from app-identity.json (debug adds ".dev" natively)
  scheme: string;             // "interestingrocks"
  serverUrl: string;          // '' means none: sign-in, reports sending and suggestions say "no server set up"
  dataUrl: string;            // '' means bundled snapshot only; default serverUrl + '/data/' when serverUrl is set
  tileUrl: string;            // '' means no online tiles; default 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  websiteUrl: string;         // 'https://interesting-rocks.org/' (its map, where #<id> opens a place, is at /map/)
  userAgentToken: string;     // 'InterestingRocks/<version> (+<websiteUrl>)'
}
```

| Build-time input (read by `nuxt.config.ts`, `capacitor.config.ts`, Gradle) | Effect |
|---|---|
| `IR_BUILD` = `release`, `debug` or `e2e` (default `debug` for `make apk`, `release` for `make bundle`) | `config.build`; beacons, debug commands, developer overrides over plain http, logging level |
| `IR_SERVER_URL`, `IR_DATA_URL`, `IR_TILE_URL` | the three defaults above; empty by default (REQ-17: no public server yet) |
| `IR_BUNDLED_DATA` | folder holding the snapshot copied into the app (default `build/app-data/`, the full database; the e2e build points at the fixture build) |
| `IR_OUT` | Nuxt output folder (default `.output`; e2e uses `.output-e2e`; section 11) |
| `IR_LINK_HOST` | host for the sign-in App Link intent filter (read by `app/build.gradle` into the manifest's `irLinkHost` and `irLinkAutoVerify`; empty means the filter is written with the unmatchable host `signin.invalid` and `autoVerify` false). `scripts/app/release-aab.sh` sets it to the release server's host (decision I-39) |

URL rules (`core/src/config/urls.ts`, test `CU-CONFIG-01..06`): trailing slash added; `https:` accepted
anywhere; `http:` accepted only when `build !== 'release'` and the host is `10.0.2.2`, `localhost` or
`127.0.0.1`; anything else is ignored, logged ("config: address refused"), and the next lower source is used.
A release build refuses every `http:` address, so a developer override cannot send a sign-in link to a plain-text
address.

The developer corner (Settings, About, tap the version seven times; screen: `ux.md`) shows the effective
values and where each came from (`hooks`, `override`, `build`), lets a person set or clear the three
addresses, shows the log (section 10) and has "Check for new data now". It sends nothing anywhere.

D-ARCH-15 (REQ-02, REQ-17). The debug-only network rule. `android/app/src/debug/res/xml/network_security_config.xml`
sets `base-config cleartextTrafficPermitted="false"` and one `domain-config cleartextTrafficPermitted="true"`
for exactly `10.0.2.2`, `localhost` and `127.0.0.1`; `android/app/src/debug/AndroidManifest.xml` points the
application at it. The main manifest has no `usesCleartextTraffic` and no network-security config, so a release
build refuses all cleartext. The emulator reaches a test server on the build machine's loopback at `10.0.2.2`.
Because the page is served from `https://localhost`, a WebView `fetch` to `http://10.0.2.2` would be blocked as
mixed content; the explicit native `CapacitorHttp.request` of D-ARCH-05 is not. The photo upload is the one request the
page makes itself (Uppy's XHR, photos.md section 3), so a debug or e2e build sets `android.allowMixedContent` (EM-PHOTO-01
found the upload blocked on 10 December 2026; ST-CAPCFG-01); a release build does not. `check-apk.mjs` reads the merged
manifest and fails a release if cleartext is allowed anywhere (CI section 5 of the research).

## 5. Application state

### 5.1 Services container

`mobile/app/plugins/services.client.ts` calls `createServices(env, hooks())` once and `provide`s it.
`useServices()` returns it. Framework-free classes receive the parts they need as constructor arguments
(R8). There are no module-level singletons.

### 5.2 Stores

All Pinia, all thin (R6). A store holds reactive state, calls a framework-free service, and writes through
`services.prefs` where it persists. "Persists" lists what survives a restart and where.

| Store | Holds | Persists (key in `Prefs` unless stated) | Logic lives in |
|---|---|---|---|
| `app` | boot stage, fatal error, config, app version, `buildKind` | nothing | `lib/boot/` |
| `settings` | units (`mi`/`km`), theme (`system`/`light`/`dark`), haptics on, online tiles on, "download updates on mobile data" (default off), whether the first-run explanation was seen | `ir.settings.v1` `{v:1, ...}`, merged over defaults so new fields never break old installs | `core/src/config`, `lib/settings.ts` |
| `filters` | the filter state of REQ-04 (below) | `ir.filters.v1` | `core/src/filters` |
| `data` | places-database status: active version, count, update state (`idle` `checking` `downloading` `verifying` `ready` `failed`), progress, last check time, failure code | `ir.sync.state.v1` (last check time, ETag) | `data.md` services, triggered by SyncEngine |
| `marks` | visited and wishlist sets (ids, dates) loaded from the user database; the row numbers of both for the map | the user database (`data.md`) | repository from `data.md`; optimistic write, then commit |
| `reports` | the person's outbox and sent reports, as read from the user database; draft being edited | the user database | `core/src/reports` |
| `account` | `signInState`, pending email, signed-in email or null, device registered or not | secure store (token), `Prefs` marker (D-ARCH-10) | `SignInMachine`, `DeviceIdentity` |
| `location` | permission, latest fix, watching or not, heading, follow mode | nothing (position is never stored) | `lib/position/` using `PositionPort` |
| `connectivity` | `online`, `type`, `reachable` (D-ARCH-09), last server success time | nothing | `core/src/sync` |
| `sync` | engine state (running, pending counts, last ok, last error per job) | none (the engine persists in `ir.sync.state.v1`) | `SyncEngine` |
| `map` | map view `{lat, lon, zoom}`, selected place id, draw mode, `busy`, counts drawn | `ir.map.view.v1` (saved after `viewSaveDebounceMs`) | `lib/map/` |
| `ui` | toasts, layer stack mirror, route depth | nothing | `core/src/nav` |
| `alerts` | native alert state mirrored from the plugin (`alerts.md`) | in the plugin, not in `Prefs` (the native side must read it with the WebView dead) | `lib/alerts/` |

Filters (REQ-04, fixes BUG-011, BUG-014, BUG-015, BUG-018):

```ts
// ir.filters.v1
{ v: 1,
  layerOverrides: { [layerKey: string]: boolean },   // only layers the person changed; others use the manifest default
  highlightsOnly: boolean, hideVisited: boolean, wantedOnly: boolean,
  accessShown: ('open'|'limited'|'unknown'|'gone')[],   // pressed means shown, one meaning everywhere
  near: { mode: 'off'|'me'|'place'; placeId?: string; placeLabel?: string; stepIndex: number } }
// text search is NOT persisted. stepIndex is clamped to the STEPS table on load. Unknown keys are dropped
// and unknown layer keys in layerOverrides are kept (a later manifest may bring the layer back).
```

D-ARCH-16 (REQ-04, REQ-09). Defaults are applied at read time, not saved: a layer the manifest adds later
takes its manifest `defaultOn`, because only changes are stored. A saved "place" in `near` stores the id and a
label; the position is looked up each time (a moved pin updates the distance, fixing BUG-004). Tests
`CU-FILTER-*` (core, rules) and `AU-FILTERS-01..05` (persistence, clamping, migration).

D-ARCH-17 (REQ-09; the "signed out" part superseded by decision I-25, see section 19). Marks are optimistic: the
store changes first, then `userDb` commits in a transaction, and on a commit error the store reverts and a toast
says so. A mark made offline or signed out is complete in itself (REQ-09); signed in, it also enters the sync
outbox (section 8). Dates are local calendar dates made
by `core` from `clock.now()` and `clock.offsetMinutes()` (fixes BUG-009), stored as `YYYY-MM-DD`. Test
`AU-MARKS-01..04`.

### 5.3 What is not in a store

Cluster results, the point arrays, the list's rows and the place card's data are held by the map controller,
the list model and the sheet that shows them, which read from `placesDb`. They are re-derived, never persisted.

### 5.4 Sign-in state machine

`SignInMachine` (core) with a per-wait counter. States: `idle`, `sending`, `waiting`, `done`, `expired`,
`error`. Endpoint calls are `ServerApi.signIn.start(email)`, `.poll(requestId)`, `.approve(link)`, `.signOut()`
and `.me()` (names provisional, N-API-02).

| Event | From | To | Action |
|---|---|---|---|
| `submit(email)` | idle, expired, error | sending | validate address; invalid sends nothing and goes to `error` with code `bad_email` |
| start answered `{request}` | sending | waiting | `wait = ++counter`; poll every `signInPollMs` until `signInGiveUpMs` |
| poll `approved` | waiting | done | read `me()`; store session |
| poll `expired` or `unknown`, or time up | waiting | expired | |
| poll fails (`unreachable`, `timeout`) | waiting | waiting | ignored, loop continues |
| `stopWaiting()` ("Change email address") | waiting | idle | `counter++` (a stale loop returns silently); the emailed link may still sign this device in |
| link opened in the app (`parseLink` gives `signin`) | any | done or error | `approve(link)`; then `me()`; on failure code `link_used_or_expired` |
| app returns to the foreground | any | | re-read `me()` (a link opened in a browser is picked up even when the loop is gone) |
| `signOut()` | done | idle | `counter++`; call server; clear session; keep local data |

Every `await` inside a wait compares `wait !== counter` and returns silently if it is no longer the latest. The
protocol, limits and error codes are `api.md`'s; this machine only follows them. Tests `CU-SIGNIN-01..10`,
including the stale-wait case with the fake clock.

## 6. Start-up

### 6.1 Sequence

D-ARCH-18 (REQ-03, REQ-05, REQ-06). First paint of the map never waits for the network, the server, the
sign-in state, the position or the alerts plugin.

| Step | Stage | What | Beacon on success |
|---|---|---|---|
| 0 | HTML | `spa-loading-template.html` shows "Starting" and installs `error` and `unhandledrejection` handlers that print the message into the page. After `splashStillStartingMs` it adds "Still starting" and a "Show details" button. | none |
| 1 | A | `createServices`; `resolveConfig`; open `AppLog`; read `getLaunchUrl()` (held, not acted on) | `boot-config` |
| 2 | A | Load `settings` and `filters` (never throw: corrupt JSON gives defaults and a log line; the bad value is kept under `ir.bad.<key>` once) | `boot-prefs` |
| 3 | A | `dataService.openActive()` (data.md flow): read the active pointer; none means copy the bundled snapshot (first start: shows "Setting up the map, first start only"); open read-only; check `schemaVersion` and row count against its manifest | `data-open` with `count`, `version` |
| 4 | A | Open the user database and migrate. | `userdb-open` |
| 5 | A | Mount the map shell with the plain background at once; start `OverviewBaseLayer` (6 MB, plain `fetch`). Start `PointsStore.load()` then `ClusterClient.init()`. The map is usable (pan, zoom, own position) before pins arrive. | `map-shell`, then `pins-ready` with `n`, `ms` |
| 6 | A | Load `marks` and compute the visited and wanted row sets (`PlacesDb.rowsForIds`), then `ClusterClient.filter` | `marks-ready` |
| 7 | A | Act on the launch URL if any (`openLink`), for at most `launchLinkMs` (10 s). Resolve `api.ready()`. A sign-in link (decision I-39) shows the sign-in screen and starts the approval without waiting for it: the approval needs the account side, which is built in step 8. | `app-ready` |
| 7b | B | At `app:mounted`, with the pins still loading: what a control on the map needs and is quick to read (`withMap`): whether the phone can explore and whether it does, for the map's button (ux.md S-03). Never waited for | |
| 8 | B | After `app:mounted` and either `pins-ready` or 3 s: `DeviceIdentity.ensure()` if online and a server is set; `SyncEngine.start()`; `position.permission()` (never prompts); `alerts.status()`; native outbox drain; trim the log | `stage-b-done` |

Steps 3 and 4 run in parallel; step 5 starts as soon as step 3 finishes. Stage B never awaits anything that
stage A needs, and stage A never awaits anything that stage B builds. (It once did: the first build that claimed
the sign-in link waited in step 7 for the account side of step 8, and an app started by such a link stayed on
"Signing you in…" for good. Found on the emulator on 10 December 2026, before that build was released.)

### 6.2 Failure paths

| Step | Failure | Behaviour | Test |
|---|---|---|---|
| 0 | script error before Vue mounts | the loading template prints the message; no blank page (BUG-007 class) | `BE-BOOT-01` (inject a throwing init script) |
| 2 | corrupt `Prefs` JSON | defaults used, bad value moved, one log line; app starts | `AU-BOOT-01` |
| 3 | active database fails to open or fails the count check | try the previous version (kept until the new one opened); else re-install the bundled snapshot; else the fatal screen "The map data could not be opened" with Retry, Show log, Share log. Nothing is deleted before a replacement works. | `AU-BOOT-02`, `AU-BOOT-03`, `BE-BOOT-02` |
| 3 | bundled snapshot missing or corrupt (a broken build) | fatal screen as above with code `bundle_missing`; `check-apk` and `check-bundle` exist to stop this reaching a phone | `AU-BOOT-03`, `ST-APK-01` |
| 3 | `minAppVersion` of the active data above the app version | open anyway if it opens; show the "update the app for newer data" notice; never block | `AU-BOOT-06` |
| 4 | user database cannot be opened or migrated | the file is left untouched. The app runs on an in-memory user database, a persistent banner says changes will not be kept, and the next start tries again. Never delete or recreate it. | `AU-BOOT-04`, `BE-BOOT-03` |
| 5 | overview map file missing or unparsable | plain background, attribution still shown, log line, no error to the person (the pins are the product) | `CT-MAP-04`, `BE-MAP-05` |
| 5 | `Worker` cannot be created, or no `ready` reply within 3 s | the same `ClusterEngine` runs on the main thread; log line | `AU-MAP-05` |
| 5 | points file missing or checksum wrong | map without pins and a banner "The place layer could not be loaded", Retry reloads; the list and search still work from the database | `AU-BOOT-07` |
| 6 | `rowsForIds` fails | pins drawn without visited and wanted badges; retried on the next marks change | `AU-BOOT-08` |
| 7 | unknown id in the launch link | toast "That place is not in this version of the map" (WEB-110, wording `ux.md`); filters not changed | `AU-LINK-04` |
| 7 | the launch link's opening throws, or gives no answer within `launchLinkMs` | logged without the link (it may be a credential), left to finish by itself; the start goes on to `app-ready` and stage B | `AU-BOOT-25`, `AU-BOOT-30`; a sign-in link that starts the app: `AU-LINK-11`, `AU-LINK-12`, `BE-SIGNEDIN-08` |
| 8 | any stage-B call throws or hangs | logged, ignored; sync retries by section 8 | `AU-BOOT-05` |

D-ARCH-19 (REQ-05). Stage A has a budget (section 13, `PERF-01`): `app-ready` within 4 s of process start on
the emulator with the full snapshot already copied, and within 12 s on the very first start (the copy). The
beacons carry `performance.now()` so the emulator harness can read them from logcat.

## 7. Routes, layers, the back button, links

### 7.1 Routes versus layers

D-ARCH-20 (REQ-03, REQ-08). A **route** is a destination with its own scroll and its own state that a person
can come back to after the process dies and that Back leaves. A **layer** is something that lies over the
current route and is dismissed to return to exactly the screen underneath (the place card, the list sheet, the
filters, the log-a-visit sheet, confirmations). `ux.md` assigns each screen to one of the two using this rule;
the identifiers are constants in `mobile/app/lib/routes.ts` (`ROUTE.*`) and `lib/layers.ts` (`LAYER.*`), whose
values `ux.md` owns, so every test refers to a constant and a rename is one edit.

Router: `ssr: false`, `router.options.hashMode: true`. Reason: a hash router needs no server rewrite rule on
the Capacitor local server, the Playwright static server or any static host, and a reload on any route is safe.
`routeDepth` is `history.state.position` (vue-router keeps it); `canGoBack` is `routeDepth > 0`.

### 7.2 Layer stack

`LayerStack` (core/nav) is plain state, not history entries (D-ARCH-21: the reference app's history-entry layers
left stale entries when a script closed one).

```ts
interface LayerEntry { kind: string; key?: string; guard?: () => 'ok' | 'confirm' }
class LayerStack {
  push(e: LayerEntry): void;        // same kind+key already present: move it to the top, do not duplicate; at most 4 deep (the oldest below the top is dropped)
  pop(): LayerEntry | undefined;
  top(): LayerEntry | undefined;
  closeAll(): void;
  depth(): number;
}
```

Route navigation (`router.beforeEach`) calls `layers.closeAll()`. A layer with a `guard` that answers
`confirm` (an unsent log-a-visit draft) makes a back press push the `discard` confirmation layer instead of
closing.

### 7.3 `backAction`

```ts
export type BackAction = 'close-layer' | 'confirm-guard' | 'router-back' | 'go-map' | 'minimize';
export function backAction(s: { layers: number; topGuarded: boolean; routeIsMap: boolean; canGoBack: boolean }): BackAction;
```

| layers | topGuarded | routeIsMap | canGoBack | Action |
|---|---|---|---|---|
| >0 | true | any | any | `confirm-guard` |
| >0 | false | any | any | `close-layer` |
| 0 | n/a | false | true | `router-back` |
| 0 | n/a | false | false | `go-map` (`router.replace(ROUTE.map)`) |
| 0 | n/a | true | any | `minimize` (`appLife.minimize()`; the map state survives) |

D-ARCH-22 (REQ-03). The Android back button is `appLife.onBack` calling `backAction`. `EM-BACK-01` presses
`KEYCODE_BACK` on the API 36 emulator, because apps targeting API 36 get predictive back by default and the
Capacitor handler must still receive it. The browser has no back-button event; Escape closes the top layer
(`BE-BACK-02`).

### 7.4 Links to a place and other links

`parseLink(url): ParsedLink` in `core/src/links/`:

| Input | Result |
|---|---|
| `interestingrocks://place/<id>` | `{kind:'place', id}` |
| `https://interesting-rocks.org/map/#<id>` (the website's map, `siteMapUrl(websiteUrl)`) and the same without the trailing slash or with `index.html` | `{kind:'place', id}` (WEB-110) |
| `https://interesting-rocks.org/place/<id>`, with or without a last slash or a query: the website's page of the place, which a shared visit links to (ux.md S-29) | `{kind:'place', id}` |
| `https://edwh.github.io/interesting-rocks/#<id>`, the old website's form, likewise: links people already hold keep working whatever the configured website | `{kind:'place', id}` |
| `https://<serverHost>/signin?t=<token>` where `serverHost` is the configured server's host | `{kind:'signin', token}` |
| `interestingrocks://debug/<command>?...` | `{kind:'debug', command, params}` only when `build !== 'release'`, else `{kind:'unknown'}` |
| anything else | `{kind:'unknown'}` |

An id must match `^[a-z0-9-]{1,80}$`; the token must match `^[A-Za-z0-9_-]{16,200}$`. A shared visit links to
the website's page of the place (`placePageUrl`), so a link works for people without the app and has a preview; the
home page's own `#` anchors are not place links. The app registers the custom scheme, plus, when `IR_LINK_HOST` is set,
two App Links on that host: the sign-in link and `/place/` (verification needs `assetlinks.json`, `server.md`). An iPhone
opens place links in the browser until every released version knows the address (`server.md`, place pages). A sign-in link is acted on
once, however often the system hands it over (`lib/account/answeredLinks.ts`: Android gives a link that started the
app to every later start of it until the app is swiped away, and an iPhone gives a launch link both as the launch link
and as an event): the same link arriving while it is being approved is the same tap, and a link the server has answered
(signed in, or no good) is kept as a digest in the settings store and passed over in silence from then on; one the
server could not be asked about (no connection) is not kept, so a second tap tries again (`AU-LINK-13` to `15`,
`AU-ACCOUNT-63`, `BE-SIGNEDIN-07`, `BE-SIGNEDIN-08`). `openLink(url)`: `place` makes sure the route is
the map, pushes the `place` layer, flies to zoom 14 or more (not animated under reduced motion), and does not
change saved filters (WEB-110); an id absent from the database shows the toast of 6.2. Tests
`CU-LINK-01..12`, `AU-LINK-01..05`, `BE-LINK-01`.

### 7.5 Debug commands

`lib/debug/DebugCommands.ts` exists only when `build !== 'release'` (the module is tree-shaken from release
by a build constant). Commands arrive as `interestingrocks://debug/<command>` through `onUrlOpen`; the emulator
scripts send them with `adb shell am start -a android.intent.action.VIEW -d`. Because a WebView cannot be
driven by `uiautomator` (TC section 4), this is how scripts reach the app.

| Command | Effect |
|---|---|
| `reset` | clear `Prefs`, mark the places database for re-install from the bundle on next start, clear the user database (confirmation skipped); used between emulator scenarios |
| `settings?server=<url>&data=<url>` | set the developer overrides (same URL rules) |
| `explore-start?layers=<keys>` and `explore-stop` | call the alerts plugin as the alerts screen would, with the permissions already granted by the harness |
| `sync` | `SyncEngine.trigger('manual')` |
| `beacon-state` | emit one beacon with the current stage, counts, route and layer depth |
| `directions?lat=&lon=&name=` | call `LinksPort.directions` (`EM-LINK-01`) |
| `signin?email=` | submit the sign-in form's action with that address (the same store action the screen calls) |
| `open-link?url=` | `openLink(url)` as if the system had opened the app with it (a sign-in link, a place link) |
| `report?place=&outcome=&note=` | create and queue a report through the same `reports` store action as the sheet |
| `open-layer?kind=` | push a layer, so the back button can be tested without driving the UI |

Debug and e2e builds also emit these beacons without being asked (the emulator harness reads them, testing.md
section 5.3): `app-ready`, `data-open {count, version}`, `userdb-open`, `map-shell`, `pins-ready {n, ms}`,
`marks-ready`, `fix {nearest, dm}` on each position fix (the nearest place id and the distance rounded to 10 m;
never a coordinate), `outbox {n}`, `signed-in`, `data-updated {version}`, `data-update-failed {code}`,
`layer-closed`, `layout {safeTop, safeBottom}`, `stage-b-done`. Release builds emit none.

## 8. Sync engine

D-ARCH-23 (REQ-05, REQ-08, REQ-09). `SyncEngine` lives in `core/src/sync/`, framework-free, built from
`SyncDeps { clock, network, appLife, server, jobs, log, rand, delays }`. The jobs are small classes in
`mobile/app/lib/sync/` that capture the app's repositories. One engine, one instance, created in stage B.

### 8.1 Triggers

| Trigger (`SyncReason`) | Source | Behaviour |
|---|---|---|
| `start` | stage B | run all jobs once |
| `foreground` | `appLife.onForeground` | run if at least `syncForegroundMinGapMs` since the last attempt and no backoff is pending; always re-read sign-in state (5.4) |
| `online` | `network.onChange` going online, or `unreachable` followed by any successful request | run now; reset backoff |
| `enqueue` | a local write that needs sending (report, mark, suggestion) | debounced by `syncEnqueueDebounceMs`; ignored while a backoff is pending (the retry will carry it) |
| `retry` | the engine's own timer | run the failed jobs |
| `tick` | `clock.every(syncTickMs)` while in the foreground | run if anything is pending or a data check is due |
| `manual` | "Send now", "Check for new data now", `DebugCommands` | run now; reset backoff |

The engine runs only while the WebView is alive and in the foreground. Nothing syncs from the background; the
native alert actions wait in the native outbox (alerts.md) and the `native-outbox` job drains them on `start`
and `foreground`.

### 8.2 One retry policy

```ts
export const RETRY_BASE_MS = [2000, 5000, 15000, 60000, 300000, 900000];
export function retryDelay(attempt: number, rand: () => number, retryAfterMs = 0): number {
  const base = RETRY_BASE_MS[Math.min(attempt, RETRY_BASE_MS.length - 1)];
  const jittered = base * (0.8 + 0.4 * rand());
  return Math.min(900000, Math.max(jittered, retryAfterMs));
}
```

`attempt` is per job, in memory, and goes to 0 on success, `online` and `manual`. A `retryable` `ServerError`
(2.3) increments it and schedules a `retry`. A non-retryable error marks the item `failed` with the server's
`code` (item columns: N-DATA-03) and does not schedule a retry; the person sees it on the report (`ux.md`).
Interactive reads that need an answer now (a place's community status when its card opens) use
`withRetry(retryDelay, {max: 2})` once, then show "could not load, tap to retry". Nothing else retries; the
sign-in poll has its own fixed 3 s loop (5.4).

### 8.3 Jobs, in order

| Job | Needs network | What | Failure |
|---|---|---|---|
| `native-outbox` | no | read actions the notification buttons wrote natively (alerts.md), write them into the user database (visited marks, snoozes) exactly once, tell the plugin they are consumed | local error: log, retry on next trigger (not network backoff) |
| `device` | yes | `DeviceIdentity.ensure()` | as a server call |
| `outbox` | yes, signed in | send each unsent report, suggestion and withdrawal, oldest first, one at a time, by client id (api.md). An item found `sending` at start is treated as unsent (the id makes a repeat safe). Mark `sent` only on a 2xx, or on the duplicate answer api.md defines. | per 8.2 |
| `places` (after `photos`, new-places.md 3.2) | yes, signed in, and only while E03 says `features.places` | send each queued proposal of the signed-in account, oldest first, one at a time, by client id (E39); then each queued removal (E41); then, when asked (at start, after a sign-in, on opening Your places or a proposal's card) and at most once in 10 minutes, read E40 to the last page. A row found `sending` at start is queued again. `place_limit` with `reason: "pending"` waits 6 hours. | per 8.2; the refresh is quiet |
| `comments` (after `places`, comments.md 3.2) | yes, signed in, and only while E03 says `features.comments` (`skipped: comments_off` otherwise) | send each queued comment of the signed-in account, oldest first, one at a time, by client id (E45); then each queued removal (E48; a 2xx or 404 deletes the row); then, when asked (at start, after a sign-in, on opening My reports' Comments tab or a card of a place holding own comments) and at most once a minute, read E47 to the last page (500 a page, at most 10). A row found `sending` at start is queued again. `comment_limit` with `reason: "pending"` waits 6 hours; a long Retry-After is kept as `comments.notBefore`. | per 8.2; the refresh is quiet |
| `marks` | yes, signed in | send changed visited and wishlist entries, apply the server's (api.md; reconciliation rules in data.md) | per 8.2 |
| `community` | yes | refresh cached community status for places the person has open or reported on, at most once per place per 10 minutes | quiet: errors only logged |
| `data-update` | yes | at most once per `dataCheckMinGapMs` unless `manual`: `GET manifest.json` with `If-None-Match`; if newer and the connection is `wifi` or `ethernet` (or `manual`, or the "mobile data" setting is on), run the installer (data.md) and then ask the map to rebuild | per 8.2; a corrupt or interrupted download leaves the active data untouched (data.md) |

A failure in one job never stops the next. If `network.status().online` is false the network jobs are skipped
without counting an attempt. If no server is configured the jobs `device`, `outbox`, `marks`, `community`
return `skipped: not_configured` and reports stay queued (requirements, reading 3).

Tests: `CU-SYNC-01..14` (core, fake clock and fake jobs: every trigger, backoff table, jitter bounds with a
seeded `rand`, `retryAfter`, reset on `online`, single-flight with `again`, skipped when offline, per-job
isolation, `sending` recovery), `AU-SYNC-01..04` (the real jobs against fake `ServerApi` and a real wasm user
database), `BE-SYNC-01..04` (browser, real server).

## 9. The map

Leaflet 1.9.4 behind our own components. Measured basis: MAP section 3.1 (Supercluster 10 to 47 ms per view,
canvas draw of 60 to 180 items 10 to 47 ms, DOM markers expensive beyond a few hundred).

### 9.1 Components and files

| File | Role | Framework |
|---|---|---|
| `components/map/MapView.vue` | owns the `<div>`, creates `MapController`, forwards events to stores; the only Vue file that touches `MapController` | Vue |
| `components/place/WayMap.vue` | the small map of Which way? (ux.md S-10): its own Leaflet map with the same base layers, one pin and `PositionLayer`, no clusters; framing in `lib/place/wayMap.ts`; made when the screen opens, removed when it closes | Vue, Leaflet |
| `lib/map/baseLayers/overviewFile.ts` | reads the overview file once for both maps | none |
| `lib/map/MapController.ts` | Leaflet map, layers, move handling, debounces, mode switch (DOM or canvas), selection, follow mode | Leaflet |
| `lib/map/baseLayers/BaseLayer.ts` | interface (9.5) | none |
| `lib/map/baseLayers/OverviewLayer.ts` | `protomaps-leaflet` over the bundled PMTiles | Leaflet |
| `lib/map/baseLayers/OsmLayer.ts` | online tiles from zoom 10 | Leaflet |
| `lib/map/baseLayers/PlainBackground.ts` | fallback colour | Leaflet |
| `lib/map/clusterEngine.ts` | Supercluster over typed arrays; no DOM, no worker API | none |
| `lib/map/clusterWorker.ts` | wraps the engine in a worker; no logic | worker |
| `lib/map/clusterClient.ts` | main-thread side: sequence numbers, latest wins, fallback to main-thread engine | none |
| `lib/map/protocol.ts` | message types (9.2) | none |
| `lib/map/pinSprites.ts` | draws each (layer, variant) once to an `OffscreenCanvas` or `<canvas>` | DOM |
| `lib/map/PinCanvasLayer.ts` | Leaflet layer with one canvas; draws sprites; owns hit data | Leaflet |
| `lib/map/PinDomLayer.ts` | up to `DOM_MAX` `L.divIcon` markers, labelled | Leaflet |
| `lib/map/PositionLayer.ts` | dot, accuracy circle, heading cone | Leaflet |
| `lib/map/hit.ts` | `hitTest(items, point, opts)`: pure, in `core/src/geo/hit.ts` | none |
| `lib/map/LabelCache.ts` | names for the DOM markers (LRU 2000) from `PlacesDb.namesForRows` | none |

`core/src/geo/hit.ts` and `core/src/icons/` hold everything testable without a browser; `PinCanvasLayer` only
draws what they say.

### 9.2 Worker protocol

Typed in `protocol.ts`. Every message has `t`. Requests carry `seq` (a counter per kind) and the current
`epoch` (bumped by every `filter`). A reply echoes both; the client drops a reply whose `epoch` is not the
current one or whose `seq` is older than the latest sent of its kind (latest wins).

| Direction | Message | Fields | Meaning |
|---|---|---|---|
| to worker | `init` | `points: ArrayBuffer` (transferred), `layerCount: number` | read the points file with `core/src/points`, keep columnar typed arrays (`lat5` Int32, `lon5` Int32, `row` Uint32, `layer` Uint8, `tier` Uint8, `access` Uint8) |
| to worker | `filter` | `epoch`, `spec: PinFilter` | compute the pass mask in one pass over the arrays, rebuild Supercluster over the passing points |
| to worker | `clusters` | `seq`, `epoch`, `bbox: [w,s,e,n]`, `zoom: number` (integer) | `index.getClusters(bbox, zoom)` |
| to worker | `expand` | `seq`, `epoch`, `clusterId` | `getClusterExpansionZoom` |
| to worker | `dispose` | | free the index |
| from worker | `ready` | `n: number`, `ms: number` | init done |
| from worker | `filtered` | `epoch`, `passing: number`, `ms: number` | index rebuilt |
| from worker | `clusters` | `seq`, `epoch`, `items: Float64Array` (transferred), `total: number` | packed result |
| from worker | `expandZoom` | `seq`, `epoch`, `zoom` | |
| from worker | `error` | `where`, `message` | the client logs it and falls back to the main-thread engine |

```ts
export interface PinFilter {
  layers: number[];                // layer indexes shown (already combined from layerOverrides and defaults)
  highlightsOnly: boolean;         // tier 1 only
  accessMask: number;              // bit i set means access value i is shown (value coding: data.md)
  hideVisited: boolean; wantedOnly: boolean;
  visited: Uint32Array;            // sorted row numbers; used only when hideVisited
  wanted: Uint32Array;             // sorted row numbers; used only when wantedOnly
  near?: { lat5: number; lon5: number; radiusM: number };
  rows?: Uint32Array;              // search result: only these rows (capped at SEARCH_PIN_CAP = 20000)
}
```

Packed item, stride 7 in the `Float64Array`: `[type, lat, lon, a, b, c, d]`. `type 0` is a place: `a` row,
`b` layer index, `c` access value, `d` tier. `type 1` is a cluster: `a` count, `b` Supercluster id, `c` 0, `d` 0.
Supercluster options: `{ radius: 44, extent: 256, maxZoom: 13, minPoints: 2 }`. `extent: 256` makes the radius
44 screen pixels on Leaflet's 256 px tiles (the web's `maxClusterRadius`); `maxZoom: 13` means no clustering
from zoom 14 (WEB-063). If a reply holds more than `CANVAS_MAX = 8000` items the worker returns the 8000
nearest the bbox centre and `total` says how many there were; the map shows nothing about the cut (it needs a
viewport of more than 8000 distinct places, which is not reachable at zoom 14 on a phone; asserted in
`PERF-03`).

Visited and wanted badges are not in the worker's output: they are drawn from `Set`s of row numbers held by
the controller (`marks` store), so marking a place changes a badge without a rebuild. Only the filters that
change membership (`hideVisited`, `wantedOnly`) rebuild.

### 9.3 Drawing and hit-testing

D-ARCH-24 (REQ-03, REQ-04). After each `moveend` (debounced `mapMoveDebounceMs`) the controller requests
`clusters` for the bounds padded by 10 percent at `Math.round(zoom)`. Items are drawn by mode:

| Items in the reply | Mode | Reason |
|---|---|---|
| at most `DOM_MAX = 300` | DOM: `PinDomLayer`, one `L.divIcon` per item, keyboard focusable, `title` and `aria-label` filled from `LabelCache` | keyboard and screen-reader access; MAP section 3.2 |
| more than 300 | canvas: `PinCanvasLayer` | MAP: DOM markers cost 1.0 s (4.6 s throttled) at 4,962 |

The switch has hysteresis: DOM to canvas above 300, canvas to DOM below 240. Between a request and its reply
the previous items stay drawn and follow the map (canvas redraws on `move`; DOM markers move with the pane), so
there is no blank flash. In canvas mode the container carries `role="img"` and an `aria-label`
"Map with N places shown. Use the list for the full set" (wording `ux.md`); the list sheet is the accessible
route to every place. Cluster discs use the sizes of WEB-063 (30, 36, 42, 48 px for under 10, 100, 1,000, more)
and the counts use `toLocaleString('en-GB')`.

Hit-testing in canvas mode: `map.on('click')` converts to a container point and calls
`hitTest(items, point, { radiusPx: 24, stackPx: 6 })`. It returns the nearest item within 24 css px (a
48 px target, REQ-03 and brief L); ties go to the one drawn last (order: north to south, selected last). All
places within 6 px of that nearest one are returned together, at most 20, as `{kind:'places', rows}` so the UI
can offer a chooser for stacked places (118 groups share a position, data research A14); a cluster returns
`{kind:'cluster', clusterId}` and the tap asks `expand` and zooms to the answer. Tests `CU-HIT-01..08`.

### 9.4 Rebuilding when filters change

D-ARCH-25 (REQ-04). The `filters`, `marks` and search stores publish a `PinFilter`. `MapController` coalesces
changes for `mapFilterDebounceMs`, bumps `epoch`, sends `filter`, and on `filtered` re-sends the current
`clusters` request. Supercluster is immutable, so a rebuild creates a new index over the passing points only
(MAP section 3.2 item 4). `map.busy` becomes true if the reply takes longer than `mapBusyAfterMs`. Target
`PERF-02`. Search: `searchDebounceMs`, then `PlacesDb.searchRows(text, cap)` returns up to `SEARCH_PIN_CAP`
row numbers; the exact count comes from a separate count query so the list can say "N matches"; if more than
the cap match, the map shows the first `SEARCH_PIN_CAP` by distance from the map centre and the list says so
(wording `ux.md`; this adapts WEB-054, BUG-006).

### 9.5 Base layers and attribution

```ts
export interface AttributionItem { text: string; href: string }
export interface BaseLayer {
  readonly id: 'overview' | 'osm' | 'plain';
  attach(map: L.Map): Promise<void>;     // resolves when usable; rejects on failure (the controller logs and falls back)
  detach(): void;
  status(): 'ok' | 'failed' | 'off';
  attribution(): AttributionItem[];
}
```

| Layer | Source | Zoom | Rules |
|---|---|---|---|
| `OverviewLayer` | `assets/overview.pmtiles`, read once with a plain `fetch` of the whole file into an `ArrayBuffer` and given to `pmtiles` through a custom `Source` that serves slices from memory (never HTTP Range against the app's own origin: MAP 2.4 item 1); drawn by `protomaps-leaflet` with the light or dark flavour | `maxNativeZoom` 9, over-zoomed above | always attached; attribution "© OpenStreetMap" |
| `OsmLayer` | `config.tileUrl` | `minZoom` 10, `maxZoom` 19 | off when `settings.onlineTiles` is false or `tileUrl` is empty; no prefetch, no `no-cache`, no offline store; the WebView's normal HTTP cache; the app token in the WebView user agent (`android.appendUserAgent`, section 11); tile errors while offline are ignored quietly |
| `PlainBackground` | token colour | all | used when the overview fails |

D-ARCH-26 (REQ-13). Attribution is one custom control, bottom right, never collapsed, never behind other
controls: "© OpenStreetMap contributors" linked to `https://www.openstreetmap.org/copyright`, shown whenever
the overview or the OSM layer is attached, plus an (i) button to the credits screen, which lists every data
layer's attribution and licence from the manifest, photo credit rules, tile credit and the third-party
licences (section 12). Leaflet's own attribution control is disabled. Test `CT-MAP-02`, `BE-CREDITS-01`
(every layer in the fixture manifest has its credit on screen).

The tile policy is https://operations.osmfoundation.org/policies/tiles/ (read 8 December 2026 in MAP section
1.1). The identification question (a WebView user agent with an app token appended) is a judgement call
recorded in MAP 1.2 and in open issue OI-ARCH-04.

### 9.6 My position, accuracy and heading

`PositionLayer` draws, on a pane above the pins (z-index 650): a dot, an `L.circle` with radius `accuracyM`
(drawn only when over 15 m, so a good fix is not a huge disc), and a heading cone (an SVG `divIcon` rotated by
`chooseHeading`) shown only when a heading exists. Updates are drawn at most once a second for the dot and 10 a
second for the cone. Follow mode `off | centre`: `centre` pans to each fix unless the person has dragged
(`dragstart` sets `off`); it never rotates the map (Leaflet cannot). "Centre on me" with no fix asks
`position.current` and shows "Looking for your position" until it resolves or times out in 20 s. Everything
here works with the network off (REQ-06). Tests `CU-HEADING-01..05`, `CT-MAP-05`, `BE-GPS-01..05`.

### 9.7 Remembering the view

`ir.map.view.v1` `{lat, lon, zoom}` is saved after `viewSaveDebounceMs` of no movement and read at step 5; if
absent the view is the web's start `[54.4, -2.8]` at zoom 6 (WEB-064, fixes BUG-013). A place link overrides it
for that start only.

## 10. The in-app log

D-ARCH-27 (REQ-14, REQ-17). `AppLog` (core `RingLog` over `FilesPort`) keeps the developer-corner log on the
phone.

| Rule | Value |
|---|---|
| Entry | `{ t: epochMs, level: 'debug'\|'info'\|'warn'\|'error', tag: string, msg: string, data?: Record<string, string\|number\|boolean> }` |
| In memory | ring of the last 1000 entries |
| On disk | `logs/app.0.jsonl` and `logs/app.1.jsonl`, each at most 256 KB; appended every `logFlushMs` and when the app goes to the background; at 256 KB the files rotate (`.1` is dropped). Entries older than 7 days are dropped at start. |
| Levels kept | all in debug and e2e builds; `info` and above in release |
| Never logged | email addresses, tokens, sign-in link tokens, coordinates of the person, note text. `redact()` runs on every `msg` and `data` value: it replaces `[^\s@]+@[^\s@]+\.[^\s@]+`, any run of 24 or more `[A-Za-z0-9_-]` characters, and any `-?\d{1,3}\.\d{4,}` number with `[email]`, `[token]`, `[num]`. Place ids and counts are fine. |
| Leaves the phone | only when the person taps "Share log" (`FilesPort.exportFile`). Nothing is sent automatically (brief K). |
| Failure | writing never throws; a failed write drops the batch and counts it in `dropped` |

Tests `CU-LOG-01..06` (ring, rotation, redaction table), `AU-LOG-01..02` (flush and background), `CT-DEV-01`
(the log viewer shows entries and the share button calls `exportFile`).

## 11. Build and release

### 11.1 Package scripts

`core/package.json`: `test` (`vitest run`), `typecheck` (`tsc --noEmit`).

`mobile/package.json` scripts:

| Script | Command |
|---|---|
| `generate` | `nuxt generate` |
| `generate:e2e` | `IR_BUILD=e2e IR_OUT=.output-e2e IR_BUNDLED_DATA=$IR_FIXTURE_DATA nuxt generate` |
| `typecheck` | `nuxt prepare && vue-tsc --noEmit -p .` |
| `test` | `vitest run` |
| `test:e2e` | `playwright test` |
| `cap:sync` | `nuxt generate && cap sync android` |
| `android:test` | `cd android && ./gradlew --no-daemon :ir-alerts:testDebugUnitTest` |
| `android:debug` | `npm run cap:sync && cd android && ./gradlew --no-daemon assembleDebug` |
| `android:bundle` | `IR_BUILD=release nuxt generate && node ../scripts/app/check-no-secrets.mjs .output/public && cap sync android && cd android && ./gradlew --no-daemon bundleRelease` |

Install is always `npm ci` from the committed lockfile (TC section 3.2 explains why a fresh `npm install` of
these pins crashes; the lockfile is seeded once from a compatible tree and is never deleted). `.npmrc` has
`save-exact=true` and `engine-strict=false`. Dependencies are pinned exactly as in brief section A.

### 11.2 Makefile targets

One entry point (REQ-02, REQ-15). Each target runs through `node scripts/app/part.mjs <name> -- <command>`,
which times it and appends `{part, status, secs}` to `test-results/summary.jsonl`. A command that exits 77
records `skipped` (and prints `SKIPPED: <reason>`); 0 records `pass`; anything else `fail` and stops `make`.
At the end of `make verify` `scripts/app/summary.mjs` prints one table: passes, failures, and skips, and
states "SKIPPED is not a pass". The exit code is 0 unless something failed; with `STRICT=1` any skip exits 3.
CI sets `STRICT=1` for the parts it can run.

| Target | What it does |
|---|---|
| `help` | list targets |
| `install` | `npm ci` in `core/` and `mobile/`; `go mod download` in `server/` |
| `check-versions` | `node scripts/app/check-versions.mjs` (VERSION, both `package.json`, `app-identity.json`, Gradle, `server` version string) |
| `check-stack` | `node scripts/app/check-stack.mjs` (exact pins, lockfiles, banned packages: `leaflet.markercluster`, `@capacitor/local-notifications`, `firebase*`, `@sentry/*`, any analytics) |
| `check-imports` | section 1 rules |
| `check-licences` | section 12 |
| `check-sources` | no forbidden data or tile source in code or data config (testing.md REQ-13 row) |
| `verify-core` | `cd core && npx tsc --noEmit && npx vitest run` |
| `verify-go` | `gofmt -l`, `go vet ./...`, `go test -race -count=1 ./...`, `CGO_ENABLED=0 go build -o /dev/null ./cmd/rocks-server`, all in `server/` |
| `verify-data` | `node --test scripts/app/` (data build and every script's own tests); builds the fixture data and the full data |
| `verify-app` | `typecheck`, `vitest run`, `generate:e2e`, `check-no-secrets` on the real build |
| `verify-e2e` | `cd mobile && playwright test` with ports from `scripts/app/ports.mjs` |
| `verify-android` | `cap sync`, `:ir-alerts:testDebugUnitTest` (JVM and Robolectric), `assembleDebug`, `check-apk` ; SKIPPED if no SDK or platform 36 |
| `verify-emulator` | `scripts/app/emulator/run-all.mjs` (testing.md section 5); SKIPPED with the reason if it cannot run |
| `verify-fast` | `check-*`, `verify-core`, `verify-go`, `verify-data`, `verify-app`: no browser, no Android |
| `verify` | `verify-fast`, `verify-e2e`, `verify-android`, `verify-emulator`, then the summary |
| `perf` | testing.md section 8; not part of `verify` (needs the full database and a quiet machine); prints UNMEASURED budgets honestly |
| `mutants` | testing.md section 9.3; not part of `verify` |
| `apk` | `IR_BUILD=debug`, build the full data into `build/app-data` if absent, `npm run android:debug`; prints the APK path `mobile/android/app/build/outputs/apk/debug/app-debug.apk` (REQ-02) |
| `apk-e2e` | `apk` with `IR_SERVER_URL=http://10.0.2.2:<emuServerPort>` and `IR_BUNDLED_DATA` at the fixture data, for the emulator scenarios |
| `bundle` | release `.aab`; unsigned and says so if there is no upload key (11.5) |
| `hooks` | `git config core.hooksPath .githooks` (pre-commit runs `verify-fast` only when staged files are under `core/`, `mobile/`, `server/`) |
| `clean` | generated folders only |

Machine rules the targets enforce: Gradle always `--no-daemon`, never `gradlew --stop`; `ANDROID_HOME`
defaults to `$HOME/Android/Sdk`; Go uses `GOTOOLCHAIN=auto` with `go 1.26` in `server/go.mod`; only emulator
`emulator-5580`; only ports 7400 to 7499 (brief N).

### 11.3 VERSION and version codes

`VERSION` at the root holds `MAJOR.MINOR.PATCH`, starting `0.1.0` (CI section 4).
`versionCode = MAJOR*1000000 + MINOR*10000 + PATCH*100 + RESPIN` (RESPIN 0 to 99, normally 0; `0.1.0` is
`10000`; Play's ceiling is 2,100,000,000). Debug builds: `versionCode 1`, `versionName "<VERSION>-debug"`,
application id plus `.dev` (so a debug build installs beside a store build). Gradle reads `VERSION` itself,
so a plain `./gradlew assembleDebug` is right without environment. `scripts/app/version.mjs --env` prints
`IR_VERSION` and `IR_VERSION_CODE` for the scripts and CircleCI. The Go server gets
`-ldflags "-X main.version=$(git describe --tags --always --dirty)"` and reports it with `VERSION` in
`/v1/health`. A release is a tag `vMAJOR.MINOR.PATCH`; the data has its own version in its manifest
(`data.md`).

### 11.4 Identity and the Android project

`mobile/app-identity.json` (`name`, `appId`, `debugIdSuffix`, `scheme`, `websiteUrl`, `userAgentToken`) is read
by `capacitor.config.ts`, by `android/app/build.gradle` (through `groovy.json.JsonSlurper`) and by
`check-versions`. `capacitor.config.ts` (generated values come from `IR_BUILD` and `VERSION`):

| Key | Value |
|---|---|
| `appId`, `appName`, `webDir` | from the identity file; `.output/public` |
| `server.androidScheme` | `https` (the default), `allowNavigation` empty |
| `android.appendUserAgent` | `InterestingRocks/<VERSION> (+https://interesting-rocks.org/)` |
| `android.allowMixedContent` | `true` for debug and e2e (the photo upload to a test server over http, D-ARCH-15), `false` for release |
| `android.webContentsDebuggingEnabled` | `true` for debug and e2e, `false` for release |
| `android.loggingBehavior` | `debug` for debug and e2e, `none` for release |
| `plugins.SystemBars` | `{ insetsHandling: 'native' }` with `viewport-fit=cover` in the page and only `env(safe-area-inset-*)` in CSS (the reference app doubled insets with the default; TC and reference notes); checked by `EM-INSETS-01` on the emulator |
| `plugins.CapacitorHttp.enabled` | not set (D-ARCH-05) |

The Android project is committed (the spike showed manifest edits are lost otherwise, TC 3.4). `.gitignore`
excludes `android/app/src/main/assets/public/`, `capacitor.config.json`, `capacitor.plugins.json`,
`res/xml/config.xml`, `android/.gradle`, `android/build`, `android/app/build`, `android/local.properties`,
`*.apk`, `*.aab`, `mobile/.output*`, `mobile/.nuxt`. `.gitattributes` already keeps `gradlew` LF.

Main manifest: `INTERNET`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` (TC problem 2), `POST_NOTIFICATIONS`;
the foreground-service, vibrate and boot permissions and the service and receivers belong to the plugin's own
manifest (`alerts.md`); `launchMode="singleTask"`; `configChanges` including `density`; the custom scheme
intent filter; the sign-in App Link intent filter (11.2 `IR_LINK_HOST`); backup rules (D-ARCH-11); no
`SCHEDULE_EXACT_ALARM` (we do not use the local-notifications plugin).

### 11.5 Signing

Left to the owner (REQ-17). `app/build.gradle` reads a properties file at `IR_UPLOAD_PROPERTIES` (default
`~/.config/interesting-rocks/upload.properties`; keys `storeFile`, `storePassword`, `keyAlias`, `keyPassword`).
If the file or `storeFile` is missing the release is built unsigned and Gradle prints "release is UNSIGNED:
no upload key". `minifyEnabled false`. Nothing about signing is in the repository except the names. The
handover lists what the owner supplies (CI section 6).

### 11.6 CircleCI

**As it stands since 10 December 2026: CircleCI is for the iPhone and iPad build only** (the owner: "Android should
be testable locally, don't need that. CI is only for IOS test and build."). Nothing runs on a push. The check suite
described below (`make verify`: core, data, server, mobile, the browser tests, the Android tests and build) runs on
the build machine, and is run there before an iPhone build is asked for. `.circleci/config.yml` now holds three jobs:
`data` (the place data built and checked), `ios-web` (the iPhone's two web builds, on Linux) and `ios-build` (the
Mac: the simulator build launched and checked, then the signed archive uploaded); `docs/app/ios-release.md` says how
a build is started. What follows is the design as first written, kept for the reasons it gives; its Linux jobs ran
and passed on CircleCI on 9 December and were then taken out (they used the plan's credits: about 14,600 in a day).

File `.circleci/config.yml`. It adapts CI section 2 to the real folders. Notes: the emulator is not run in CI
(CircleCI says it is possible but not recommended in the Docker image, CI section 2); `STRICT=1` is set so a
skipped part fails; iOS is not included (Not in this version). UNVERIFIED until a first run: the `-node`
variant of `cimg/go` carrying Node 22 or newer (the job checks and fails early), and the Android image's JDK
and platform 36 (the job installs them if missing). Image tags were listed on 8 December 2026 in CI section 2.

```yaml
version: 2.1

commands:
  npm-install:
    parameters: { dir: { type: string } }
    steps:
      - restore_cache:
          keys: ['npm-v1-<< parameters.dir >>-{{ checksum "<< parameters.dir >>/package-lock.json" }}']
      - run: cd << parameters.dir >> && npm ci --no-audit --no-fund
      - save_cache:
          key: npm-v1-<< parameters.dir >>-{{ checksum "<< parameters.dir >>/package-lock.json" }}
          paths: [~/.npm]
  need-node-22:
    steps:
      - run: node -v && test "$(node -p 'process.versions.node.split(".")[0]')" -ge 22

jobs:
  checks:
    docker: [{ image: 'cimg/node:22.12' }]
    environment: { STRICT: '1' }
    steps:
      - checkout
      - npm-install: { dir: core }
      - npm-install: { dir: mobile }
      - run: make check-versions check-stack check-imports check-licences check-sources
      - run: make verify-core
      - run: mkdir -p test-results
      - store_test_results: { path: test-results }

  go:
    docker: [{ image: 'cimg/go:1.26' }]
    environment: { STRICT: '1' }
    steps:
      - checkout
      - restore_cache: { keys: ['go-mod-v1-{{ checksum "server/go.sum" }}'] }
      - run: make verify-go
      - save_cache: { key: 'go-mod-v1-{{ checksum "server/go.sum" }}', paths: [~/go/pkg/mod] }
      - store_test_results: { path: test-results }

  data:
    docker: [{ image: 'cimg/node:22.12' }]
    resource_class: large
    environment: { STRICT: '1' }
    steps:
      - checkout
      - npm-install: { dir: core }
      - run: make verify-data
      - persist_to_workspace: { root: ., paths: [build/app-data, build/fixture-data] }
      - store_test_results: { path: test-results }

  app:
    docker: [{ image: 'cimg/node:22.12' }]
    resource_class: large
    environment: { STRICT: '1' }
    steps:
      - checkout
      - attach_workspace: { at: . }
      - npm-install: { dir: core }
      - npm-install: { dir: mobile }
      - run: make verify-app
      - persist_to_workspace: { root: ., paths: [mobile/.output-e2e/public] }
      - store_test_results: { path: test-results }

  e2e:
    docker: [{ image: 'cimg/go:1.26-node' }]
    resource_class: large
    environment: { STRICT: '1', CI_E2E: '1' }
    steps:
      - checkout
      - need-node-22
      - attach_workspace: { at: . }
      - npm-install: { dir: mobile }
      - restore_cache: { keys: ['playwright-v1-{{ checksum "mobile/package-lock.json" }}'] }
      - run: cd mobile && npx playwright install --with-deps chromium
      - save_cache: { key: 'playwright-v1-{{ checksum "mobile/package-lock.json" }}', paths: [~/.cache/ms-playwright] }
      - run: make verify-e2e
      - store_test_results: { path: test-results }
      - store_artifacts: { path: test-results/e2e, destination: e2e, when: on_fail }

  android-debug:
    docker: [{ image: 'cimg/android:2026.11-node' }]
    resource_class: large
    environment: { STRICT: '1', GRADLE_OPTS: '-Dorg.gradle.daemon=false -Xmx3g' }
    steps:
      - checkout
      - attach_workspace: { at: . }
      - need-node-22
      - npm-install: { dir: mobile }
      - run:
          name: JDK 21 and platform 36
          command: |
            java -version 2>&1 | grep -q 'version "21' || { sudo apt-get update -qq && sudo apt-get install -y -qq openjdk-21-jdk-headless; }
            yes | sdkmanager --licenses >/dev/null
            sdkmanager "platforms;android-36" "build-tools;36.0.0" >/dev/null
      - restore_cache:
          keys:
            - 'gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-{{ checksum "mobile/package-lock.json" }}'
            - 'gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-'
      - run: make verify-android
      - save_cache:
          key: 'gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-{{ checksum "mobile/package-lock.json" }}'
          paths: [~/.gradle/caches, ~/.gradle/wrapper]
      - run:
          when: always
          command: mkdir -p test-results/android && find mobile -path '*build/test-results/*' -name '*.xml' -exec cp {} test-results/android/ \;
      - store_test_results: { path: test-results }
      - store_artifacts: { path: mobile/android/app/build/outputs/apk/debug/app-debug.apk, destination: interesting-rocks-debug.apk }

  release-android:
    docker: [{ image: 'cimg/android:2026.11-node' }]
    resource_class: large
    steps:
      - checkout
      - attach_workspace: { at: . }
      - npm-install: { dir: mobile }
      - run:
          name: Signing material (names only here; values are in the android-release context)
          command: |
            for v in ANDROID_UPLOAD_KEYSTORE_BASE64 ANDROID_UPLOAD_STORE_PASSWORD ANDROID_UPLOAD_KEY_ALIAS ANDROID_UPLOAD_KEY_PASSWORD; do
              [ -n "${!v}" ] || { echo "Missing $v: the release context is not attached"; exit 1; }
            done
            echo "$ANDROID_UPLOAD_KEYSTORE_BASE64" | base64 --decode > "$HOME/upload.jks"
            printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' "$HOME/upload.jks" "$ANDROID_UPLOAD_STORE_PASSWORD" "$ANDROID_UPLOAD_KEY_ALIAS" "$ANDROID_UPLOAD_KEY_PASSWORD" > "$HOME/upload.properties"
      - run: IR_UPLOAD_PROPERTIES="$HOME/upload.properties" make bundle
      - run: node scripts/app/check-bundle.mjs mobile/android/app/build/outputs/bundle/release/app-release.aab --signed
      - store_artifacts: { path: mobile/android/app/build/outputs/bundle/release/app-release.aab }

workflows:
  verify:
    jobs:
      - checks
      - go
      - data
      - app: { requires: [data, checks] }
      - e2e: { requires: [app, go] }
      - android-debug: { requires: [data, checks] }
  release:
    jobs:
      - checks: { filters: &tags { tags: { only: '/^v\d+\.\d+\.\d+$/' }, branches: { ignore: '/.*/' } } }
      - go: { filters: *tags }
      - data: { filters: *tags }
      - app: { requires: [data, checks], filters: *tags }
      - e2e: { requires: [app, go], filters: *tags }
      - android-debug: { requires: [data, checks], filters: *tags }
      - hold-for-owner: { type: approval, requires: [e2e, android-debug], filters: *tags }
      - release-android: { context: android-release, requires: [hold-for-owner], filters: *tags }
```

`circleci config validate` is part of `check-versions` when the CLI is present (syntax only; no job has run,
so every job is UNVERIFIED until the first pipeline). `release-android` stops at a signed, inspected `.aab`;
nothing is uploaded.

### 11.7 Release checks that debug builds do not need

`check-no-secrets.mjs` (scans the generated site for development tokens, `10.0.2.2`, `localhost:74`, any
`http://` server address, and the strings of the e2e fixtures); `check-apk.mjs` (application id, version,
`.dev` suffix only in debug, merged manifest has no cleartext in release, the bundled snapshot and overview file
are inside, `index.html` does not point at the website's paths); `check-bundle.mjs` (the same for `.aab`, plus
the signature fingerprint compared with a CI value). Origin of the bundle check: a reference release that held
the website build and never got past its loading screen. Tests: testing.md section 9, each with a bad input.

## 12. Third-party licences in the app

D-ARCH-28 (REQ-01, REQ-13). The list in the app is generated from what is shipped, not from what is
installed.

1. A Nuxt module `mobile/modules/licences.ts` adds a Rollup plugin whose `generateBundle` hook collects the
   module ids of the client bundle, maps each to its package (`node_modules/<name>/` or `@scope/<name>/`), reads
   that package's `package.json` (`name`, `version`, `license`, `homepage`) and its licence file text.
2. It writes `assets/licences.json` (`[{name, version, licence, homepage, textId}]`) and
   `assets/licence-texts/<textId>.txt` (de-duplicated by hash) into the build.
3. `scripts/app/android-licences.json` is a hand-kept list of the native libraries in the APK (Capacitor,
   AndroidX, sqlcipher-android, play-services-location) with licence and text, checked by `check-apk` against
   the Gradle dependency list so a new native library cannot appear without an entry.
4. Fonts (Newsreader, IBM Plex Sans, IBM Plex Mono: OFL-1.1) and the overview map data (ODbL, "© OpenStreetMap")
   are listed from `app-assets.json`.
5. `core/src/credits/buildCredits(manifest, licences)` returns the model that the credits screen renders:
   data layers (attribution, licence, link from the manifest), photo credit rule, map credits, third-party
   list. The screen is `ux.md`'s; the model has one entry per layer in the manifest and a unit test fails if a
   layer is missing.
6. `scripts/app/check-licences.mjs` fails the build if any shipped package's licence is outside the allow-list
   `MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0, OFL-1.1`, or if
   a shipped package has no licence text. It also lists the dev-only tree and fails on GPL, AGPL, SSPL,
   `UNLICENSED` and commercial, but treats any other non-allow-listed dev licence (for example MPL-2.0 build
   tools) as a named exception in `scripts/app/licence-exceptions.json` with a reason; a new one fails until
   someone adds it (OI-ARCH-06, objection O-ARCH-02).

Tests: `ST-LIC-01..05` (the script against fixture trees, each bad case fails), `CU-CREDITS-01..03`,
`CT-CREDITS-01`, `BE-CREDITS-01`.

## 13. Performance and memory budgets

Budgets are targets until measured. `scripts/app/budgets.json` holds each with `status: "target"` or
`"measured"`. A `target` budget produces a WARN in `make perf` and "UNMEASURED" in the summary (never a pass).
After the first emulator run the measured value is committed and the failing limit becomes 1.5 times it. The
emulator runs x86 on a shared 20-core machine, so absolute numbers are not phone numbers; browser budgets use
Chromium's 4x CPU throttle as the stand-in used in MAP.

| Id | What | Target | Basis | Measured by |
|---|---|---|---|---|
| PERF-01 | process start to `app-ready` beacon, snapshot already copied | 4 s (emulator); 12 s first start | spike `am start -W` 2.6 to 4.2 s | `EM-PERF-01` |
| PERF-02 | filter change to new pins drawn, 119,573 points | 1.0 s at 4x | Supercluster `load` 0.7 s at 4x | `BE-PERF-02` |
| PERF-03 | pan or zoom to pins drawn (clusters request plus draw) | 100 ms at 4x; at most 8000 items ever returned | 28 to 47 ms at 4x | `BE-PERF-03` |
| PERF-04 | viewport query, nearest-20, folded-text search "stone", count for a layer set | 50 ms, 30 ms, 60 ms, 30 ms on the emulator | data research and MAP 3.1 | `EM-PERF-04` and `BE-PERF-04` (wasm) |
| PERF-05 | points load plus index build, full set | 1.5 s at 4x | 0.7 s at 4x | `BE-PERF-05` |
| PERF-06 | app memory (PSS) after 60 s of use with the full database | 350 MB | spike 106 MB with a map only | `EM-PERF-06` (`dumpsys meminfo`) |
| PERF-07 | JS heap, main thread plus worker, full set | 150 MB | Supercluster 55 MB | `BE-PERF-07` (`performance.memory`; the worker reports its own, or the figure is marked unmeasured if the engine does not expose it) |
| PERF-08 | DOM nodes inside the map pane at any time | 400 | `DOM_MAX` 300 plus controls | `BE-PERF-08` |
| PERF-09 | debug APK size | 50 MB | spike 14.7 MB plus snapshot 13 MB plus overview 6 MB plus fonts | `ST-APK-02` |
| PERF-10 | janky frames during 50 scripted swipes | 10 percent | none measured | `EM-PERF-10` (`dumpsys gfxinfo`) |

## 14. Tests (architecture)

Level names are from testing.md. A test id is `<LEVEL>-<AREA>-<nn>`; the title in the test file begins with
the id and ends with the requirement ids in square brackets, for example
`it('CU-SYNC-04 backoff follows the table [REQ-05][REQ-08]')`.

| Level | Tests | What they prove |
|---|---|---|
| Static (script) | `ST-IMP-01..08` check-imports on fixtures breaking R1 to R7 | the boundaries fail loudly (D-ARCH-01) |
| Static | `ST-APK-01` bundled snapshot and overview in the APK; `ST-APK-02` size; `ST-APK-03` no cleartext in release; `ST-APK-04` id, version, `.dev`; `ST-APK-05` backup rules (D-ARCH-11) | release checks (11.7) |
| Static | `ST-LIC-01..05` | section 12 |
| Core unit | `CU-CONFIG-01..06` URL rules and precedence | D-ARCH-14 |
| Core unit | `CU-SYNC-01..14` | section 8 |
| Core unit | `CU-SIGNIN-01..10` | 5.4 |
| Core unit | `CU-LINK-01..12` | 7.4 |
| Core unit | `CU-NAV-01..08` LayerStack and `backAction` table, every row | 7.2, 7.3 |
| Core unit | `CU-HIT-01..08` nearest, tie, stacked, cluster, empty, radius | 9.3 |
| Core unit | `CU-HEADING-01..05` choose, smooth, wrap at 360 | D-ARCH-07 |
| Core unit | `CU-LOG-01..06` ring, rotation, redaction table | section 10 |
| Core unit | `CU-CREDITS-01..03` | section 12 |
| Core unit | `CU-ERR-01..08` HTTP status to `ServerError` table, timeout race, wrapped throw | 2.3 |
| App unit | `AU-ARCH-02` each rule-bearing class constructs from fakes only | R8 |
| App unit | `AU-ADAPT-01..12` contract tests per adapter (fake and browser implementation); `AU-ADAPT-03` plugin proxy `then` trap | 2.4, R10 |
| App unit | `AU-SEAM-01..03` hooks ignored in release, delays default to production values, hooks typed | section 3 |
| App unit | `AU-DEVID-01..04` | D-ARCH-10 |
| App unit | `AU-FILTERS-01..05`, `AU-MARKS-01..04` | 5.2 |
| App unit | `AU-BOOT-01..08` | 6.2 |
| App unit | `AU-MAP-01..08` cluster engine against brute force; protocol latest-wins; epoch drop; worker fallback (`AU-MAP-05`); packed layout | 9.2 |
| App unit | `AU-SYNC-01..04`, `AU-LOG-01..02`, `AU-LINK-01..05` | 8, 10, 7.4 |
| Component | `CT-MAP-01..06` mode switch with hysteresis, attribution always visible (`CT-MAP-02`), overview failure falls back (`CT-MAP-04`), position layer (`CT-MAP-05`) | 9 |
| Component | `CT-CREDITS-01`, `CT-DEV-01` | 12, 10 |
| Browser e2e | `BE-BOOT-01..03`, `BE-BACK-02`, `BE-LINK-01`, `BE-SYNC-01..04`, `BE-MAP-05`, `BE-GPS-01..05`, `BE-OFFLINE-04`, `BE-CREDITS-01`, `BE-PERF-02..08` | named behaviours above |
| Emulator | `EM-LINK-01`, `EM-BACK-01`, `EM-INSETS-01`, `EM-PERF-01`, `EM-PERF-04`, `EM-PERF-06`, `EM-PERF-10` | platform facts |

## 15. What this section needs from the others

| Id | From | Need |
|---|---|---|
| N-DATA-01 | data.md | the storage port interfaces and their file names under `core/src/ports/` (`PlacesDb`, `UserDb`, `PointsStore`, `DataInstaller`), with phone, browser and fake implementations in the adapter folder layout of section 2 |
| N-DATA-02 | data.md | `PlacesDb` methods used here: `byRow(n)`, `byId(id)`, `namesForRows(rows)`, `rowsForIds(ids)`, `searchRows(text, cap)`, `countSearch(text)`, viewport and nearest queries; `PointsStore.load(): ArrayBuffer`; the value coding of `access` and `tier`; the points-file layout read by `core/src/points` |
| N-DATA-03 | data.md | outbox and sent-report rows carry `attempts`, `last_error_code`, `state` (`unsent`, `sending`, `sent`, `failed`), and a client id; and the user database file name for the backup rules (D-ARCH-11) |
| N-DATA-04 | data.md | the installer is the native step described in MAP 5.1; say whether it is a method of the `ir-alerts` plugin (then alerts.md lists it) or its own adapter; the manifest fields `minAppVersion`, `schemaVersion`, per-layer attribution and licence that `buildCredits` reads; the snapshot folder layout that `IR_BUNDLED_DATA` points at |
| N-API-01 | api.md, server.md | the server needs no CORS headers (the phone uses the native HTTP call; the browser tests go through a same-origin proxy); error body shape `{ code, message }` for every non-2xx; `Retry-After` on 429 and 503; duplicate-report answer that the outbox may treat as sent |
| N-API-02 | api.md | `ServerApi` method names for sign-in start, poll, approve, sign out, me, device registration, report send, report withdraw, marks sync, community status, suggestion; the DTO types in `core/src/api/` |
| N-SRV-01 | server.md | every duration and limit configurable by environment (`IR_SIGNIN_LINK_TTL`, rate limits, and so on) so browser tests use short values without test-only endpoints; the full environment and flag list for `rocks-server`; a clean shutdown on SIGTERM; `/v1/health` returns the version |
| N-SRV-02 | server.md | `/data/` serves the folder the data build writes, with the manifest and files byte for byte (the same files the static test host serves) |
| N-ALR-01 | alerts.md | the plugin's method and event list for `AlertsPort`, including open-system-settings, status, start and stop explore, drain outbox, tap-on-place event; where `web.ts` gets the TypeScript engine; the debug commands it wants beyond section 7.5 |
| N-ALR-02 | alerts.md | the points file and places database are read natively from paths data.md fixes; the plugin tests read `core/fixtures/alerts/` through the Gradle `resources.srcDir` of testing.md section 6 |
| N-UX-01 | ux.md | `ROUTE.*` and `LAYER.*` constant values; the machine-readable colour token file `mobile/app/assets/tokens.json` with foreground and background pairs for each mode (testing.md section 7); pin and cluster tokens; every wording named in this file |
| N-UX-02 | ux.md | assignment of each screen to route or layer by D-ARCH-20; which layers have a `guard` |

## 16. Objections to the brief

| Id | Objection | Evidence | Treatment |
|---|---|---|---|
| O-ARCH-01 | Brief section A says "Nothing GPL, AGPL, MPL or commercial" yet names `play-services-location` 21.3.0, which is under Google's Play services terms, not an open licence. | TC section 3.6 and brief section G (fused location). | Designed to the brief: it is a platform component, and `alerts.md`'s `FrameworkLocationSource` is the fallback without it. Listed in `android-licences.json` with its real terms; the owner confirms. Does not make a requirement impossible. |
| O-ARCH-02 | The same rule cannot be applied to the whole install tree: Nuxt's build tooling may include MPL-2.0 packages (for example a CSS transformer) that are not shipped. | The rule is about what is distributed; MPL is file-level and applies to distributed copies. I could not run the install here to list the tree. | Applied to shipped code strictly (section 12); build-only exceptions named and reviewed (OI-ARCH-06). |
| O-ARCH-03 | Brief D.5 and E say the overview PMTiles is read by `protomaps-leaflet`, which its maintainers call "in maintenance mode"; brief E asks for it behind our own interface. | MAP section 2.3. | Designed to the brief; the `BaseLayer` interface is the isolation. |

## 17. Open issues

| Id | Issue | Default taken |
|---|---|---|
| OI-ARCH-01 | Budgets in section 13 are unmeasured. | Targets as listed; `make perf` reports them as UNMEASURED until the first emulator run, then commits measured values. |
| OI-ARCH-02 | Whether Capacitor's `fetch` for the same origin is exempt from native routing is undocumented; irrelevant now that the global patch is off. | D-ARCH-05. |
| OI-ARCH-03 | `window.open` and `location.href` handing `geo:` and `https:` URLs to the system is UNVERIFIED. | Implemented as in D-ARCH-08; `EM-LINK-01` decides; fallback is a plugin method `openExternal`. |
| OI-ARCH-04 | Whether a WebView user agent with an app token satisfies the tile policy's "never impersonate a browser" is a judgement (MAP 1.2). | Append the token, show attribution, provide the off switch, plan own tiles later. |
| OI-ARCH-05 | App Links for place links on a host the owner does not control cannot be verified. | Custom scheme only for places; website links are produced by Share. |
| OI-ARCH-06 | The dev-only licence list is unknown until the install runs. | `check-licences` prints the list on first run and the exceptions file is filled from it with reasons. |
| OI-ARCH-07 | Magnetic versus true north for the compass. | Magnetic, uncorrected, labelled approximate. |
| OI-ARCH-08 | Whether Playwright can attach to the emulator's WebView over CDP (`webContentsDebuggingEnabled` is on in debug builds) for richer emulator assertions. | Not used; assertions are beacons in logcat, `dumpsys` and screenshots (testing.md section 5). |
| OI-ARCH-09 | `module` workers need Chrome 80 in the WebView; Capacitor's floor is 60 (reference notes, unverified for v8). | Main-thread fallback (6.2). |

## 18. Not in this version

An iPhone project and its CI job (since 9 December, decision I-22: `mobile/ios` and the CircleCI Mac job, never run yet;
`../ios-release.md`. The adapters with an iPhone path of their own ask `nativePlatform()` in `adapters/env.ts`, after
`isNativePlatform()`, which stays the first branch); Capacitor 9; MapLibre; our own tiles and offline area packs; map rotation;
background sync (only the native alert actions run in the background); remote logging or crash reporting;
Android App Links for place links; automated TalkBack tests; true-north correction; release minification
(R8).

## 19. As built (milestone 1)

Recorded after milestone 1 was built. Where this list and the sections above disagree, this list says what
the code does; the sections above are kept as designed.

**Core and ports (sections 1, 2, 5).**
- `core/` is typechecked as two programs: `tsconfig.json` (source only, lib ES2023, `types: []`, excluding
  `*.test.ts` and `*.testkit.ts`) and `tsconfig.test.json` (tests and testkits). One program could not keep
  R1, because Vitest's types and any `/// <reference types="node" />` bring Node and DOM names into all of it.
  `core/src/ports/platform-names.check.ts` proves a platform name does not compile, and `make verify-core`
  also fails if the source program loads any `@types` package.
- `Services` has `storage: StorageFactory` instead of `placesDb` and `userDb`, plus `points`, `installer` and
  `geocoder`; the data store holds the opened stores (`data.md` 20).
- The alerts wire types are in `core/src/ports/alerts.ts` with an `Alert` prefix where names clashed
  (`AlertOutboxRow`, `AlertCapabilities`, ...), because `core/src/index.ts` re-exports every area with
  `export *`. `geo` exports the grid's `Box` as `GridBox` for the same reason.
- No `SystemClock` in core (it needs timers); it lives in the app's clock adapter. Fakes in core: `FakeClock`,
  `MemoryPrefs`, `MemorySecureStore`, `MemoryFiles`; the other fakes are in `mobile/app/lib/adapters/<name>/fake.ts`.
- `tileUrl` is OpenStreetMap when nothing sets it; `''` from any source means none.
- The stored filters (`ir.filters.v1`) keep `layerOverrides` (changes only; a layer not in it takes
  `defaultOn`) and an optional `near.ll: [lat, lon]` so a searched town or postcode is remembered. Group
  open or closed state is kept apart, under `ir.filters.open.v1`.
- `Delays` adds `toastMs` 5000 and `toastActionMs` 12000 (ux.md S-24, not 4000), `workerReadyMs`,
  `stageBWaitMs` and `stageBJobMs`. Settings keep `dataMode` (`auto` or `ask`, ux.md S-19) instead of a
  "download on mobile data" flag, and add `contrast`, `textSize` and `haptics`.
- Heading smoothing is in `mobile/app/lib/position/heading.ts`; there is no `core/src/geo/heading.ts`.

**App shell (sections 3, 6, 7).**
- `window.__IR_TEST__` is read only through `mobile/app/lib/testhooks.ts`; `isNativePlatform()` reads the
  global `Capacitor` object so only `phone.ts` files import Capacitor packages.
- The fatal screen has Try again, Get the places again and Show details; Show log and Share log are not built.
- The layer stack has an extra kind, `suggest`, for the Places near suggestion panel, so Back closes it first.
- Boot shows the plain start screen with progress before the map and the Welcome sheet; the Welcome sheet's
  installing state is not built. Stage B checks the location permission and starts connectivity; sync,
  device registration, alerts and the automatic data check are seams for later milestones.

**Map (section 9).**
- `hit.ts` is in `mobile/app/lib/map/`, not `core/src/geo/`. A tap returns the nearest item within 24 px (ties
  to the one drawn last); a cluster alone; for places, all within 24 px of the tap or 6 px of the nearest,
  nearest first, at most 20. One opens the card, more the chooser (which shows 8).
- The accuracy circle is drawn when at least 8 px across, and a zoom by hand also stops follow (ux.md S-03 and
  S-04 rather than 9.6). First start fits Great Britain and Northern Ireland (ux.md D-UX-17), not [54.4, -2.8]
  at zoom 6. The attribution is bottom left (ux.md D-UX-19).
- The worker gets a copy of the points buffer so the main-thread fallback can start again; requests made before
  init are sent after it. The overview is drawn with `maxDataZoom` 9; `OverviewLayer` sets `globalThis.L` for
  protomaps-leaflet. The loading, no-places and overview-unavailable chips are drawn inside `MapView`.
- The port names are `numbersForIds` and `namesForNumbers`, not `rowsForIds` and `namesForRows`.
- The points file has no part count, so the 24 px "multi" pin variant is never drawn.

**Build (section 11).**
- `make verify` runs the parts core, data, server, mobile, e2e and android in order and stops at the first
  failure; there is no `part.mjs`, `summary.mjs` or `summary.jsonl`: the Makefile records each part in
  `.verify/` and prints the summary. A part that cannot run prints `SKIPPED (not a pass)` and exits 0, or 1
  under `STRICT=1`. `verify-go` is `verify-server`, `verify-app` is `verify-mobile`, and `verify-data` is new
  (the data build tests, every script test, the text, token, licence and matrix checks, then `make data`).
  `make verify` does not include the emulator; `make verify-emulator` runs `scripts/app/emulator.sh smoke`.
- Not built yet: `check-versions`, `check-stack`, `check-imports`, `check-sources`, `check-apk`,
  `check-no-secrets`, `check-bundle`, `verify-fast`, `apk-e2e`, `bundle`, `hooks`, `perf`, `mutants`.
- `make apk` depends on `make data`, so the APK always carries the real snapshot. Android JVM tests run for both
  plugins (`ir-alerts` and `ir-data`).
- There is no `generate:e2e` script: Playwright's global set-up builds the e2e site with `IR_BUILD=e2e
  IR_OUT=.output-e2e IR_BUNDLED_DATA=<fixture v1>` (`IR_E2E_SKIP_BUILD=1` skips it), and `nuxt.config.ts`
  serves `IR_BUNDLED_DATA` at `/data/snapshot`.
- `.circleci/config.yml` has one job per part with `STRICT=1` (core, data, server, mobile, e2e,
  android-debug); no check jobs and no release workflow yet. No pipeline has run.
- `scripts/app/check-matrix.mjs` counts `[REQ-nn]` tags by level and fails when a milestone-1 requirement
  (REQ-01 to 06, 09, 13, 15) has none; `docs/app/test-matrix.json` minimums and the JUnit check of testing.md
  10 are not built.

**Licences (section 12).** `licences.json` is `{ packages, texts }` with the texts de-duplicated by hash
inside it, written by the Nuxt module `mobile/modules/licences` into each build at `_nuxt/licences.json`
and committed at `mobile/app/assets/licences.json`. There is no `app-assets.json`: fonts are listed from
`mobile/app/assets/fonts`, and the overview map's ODbL is a data credit on the Credits page.

**Read only unless signed in (9 December 2026, decision I-25).** D-ARCH-17 is superseded by I-25: a mark is no
longer made signed out. One rule, `canWriteOwn` in `lib/account/access.ts` (signed in and a server address set),
is read as `canWrite` on the account store and on `AccountAccess`. The marks store refuses every write when it is
false (answers false, writes nothing, no toast); the reports service keeps no draft and answers `needs_signin` to
Send; `openLogVisit` asks for sign-in before the layer opens; the place card's actions ask through
`requireSignIn('marks')` and mark once the person is back signed in. The alerts store tells the plugin
`canMarkVisited` with every `configure` and again when `canWrite` changes (the account step of stage B runs after
the alerts step, so a signed-in person is first told "not allowed" for a moment, then "allowed"); the plugin leaves
the action out and refuses a late one, and the page's outbox applier leaves rows waiting while `canWrite` is false
and applies them when it turns true. Marks already in the user database are read and shown as before and join the
account at the first sign-in through the existing marks sync job (`AU-ACCOUNT-22b`).

**Two accounts on one phone: agreements and kept visit logs (review 4, A2 and A3; 0.6.1).** Like rows under I-36, the three
agreements (`ir.photos.agreement`, `ir.comments.agreement`, `ir.places.agreement`) and the visit logs kept for later belong to
the account that made them: each carries its syncId (`AccountAccess.accountId()`), and one of another account, or of none, is
treated as absent where it is read, never cleared at sign-in or sign-out. Deleting the account removes its agreements and its
kept drafts with their photo files; the 90-day rule of I-36 removes an absent account's drafts with its rows.

**Zoom to me (9 December 2026, decision I-26).** Stage B's position step starts the watch when the permission is
already given (`startIfAllowed`, still never prompting). `LocateFlow` holds what the next fix does: after a tap that
had to wait it centres at zoom 14 and follows; after a start with the watch running it centres once without
following unless the map store says a link or notification opened a place (`placeOpened`), the person moved the map
(`movedByHand`, from `MapController`'s new `handMove` event) or a layer is open. The move goes through
`MapController.flyTo`, which holds the tiles to the coarse zoom (I-18). The browser position adapter shares one
`watchPosition` among watchers and gives a new watcher the latest fix, because a browser gives a second watch
nothing until the position changes.
