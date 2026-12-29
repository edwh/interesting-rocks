# Nearby alerts and the native plugin: design

Status: design, 8 December 2026. Owner of this section: alerts. Satisfies REQ-12 (nearby alerts), and takes its
share of REQ-06 (GPS offline), REQ-09 (visited), REQ-13 (usage rights), REQ-14 (privacy), REQ-15 (tests).
Research is cited, not repeated: `../research/location-alerts.md` ("LA"), `../research/toolchain.md` ("TC"),
`../research/data.md` ("DATA"). Brief decisions are cited as "brief G" and so on.

## 0. How to read this document

- Decisions are numbered D-ALERT-nn and each says which requirement it serves. Section 1 lists them all with
  a one-line reason; later sections give the exact rules.
- "Engine" means the deciding logic (Kotlin in the plugin, TypeScript in `core/`). "Platform" means the
  Android layer. "Fix" means one position reading.
- Names in `code font` are fixed names that other sections and tests may cite.
- Facts checked on 8 December 2026: Android 12+ allows a foreground service to be created from a user's tap on
  a notification, including one with location while-in-use access
  (https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start);
  `NotificationCompat.Action.Builder.setAuthenticationRequired` exists from androidx.core 1.8.0, and the app
  template has 1.17.0 (https://developer.android.com/reference/androidx/core/app/NotificationCompat.Action.Builder).
  Everything else is as in LA, with its own caveats.

## 1. Decisions

| Id | Decision | Reason | Req |
|---|---|---|---|
| D-ALERT-01 | Three modes: `off`, `whileOpen`, `exploring`. Exactly one decider runs at a time: the TypeScript engine in `whileOpen`, the Kotlin engine in `exploring`. | No duplicate buzzes; one source of truth for "already told". | 12 |
| D-ALERT-02 | The plugin is `mobile/plugins/ir-alerts`, npm name `ir-alerts`, JavaScript name `IrAlerts`, Gradle project `:ir-alerts`, Kotlin package `io.github.edwh.interestingrocks.alerts`. | TC section 3.6 recipe; one name everywhere. | 12, 15 |
| D-ALERT-03 | The engine is plain Kotlin in package `...alerts.engine` with no `android`, `androidx`, `com.getcapacitor` or `com.google.android` import, and is mirrored in `core/src/alerts/`. Both run the same trace fixtures. A JVM test fails the build on a forbidden import. | Brief G; trace tests cannot drift. | 12, 15 |
| D-ALERT-04 | Engine state that must outlive a process (told places, cool-downs, rate-limit log) is keyed by the place id text. Visited, wanted and hidden marks are keyed by the points-file row number `n` in memory, rebuilt from ids whenever data or marks change. | The user database may only use ids (DATA section 6); `n` is cheap in the hot loop. | 9, 12 |
| D-ALERT-05 | A visible, stoppable foreground service of type `location` is the only background mechanism. No `ACCESS_BACKGROUND_LOCATION`, no geofences. The merged manifest is checked to not contain the background permission. | Brief G; requirements reading 8. | 12 |
| D-ALERT-06 | "Tap to resume" is a notification whose tap is a `PendingIntent.getForegroundService`. Android exempts a service start made by interacting with a notification. The service never starts itself from a boot or restart path. | Checked fact above; test E-10 proves it on the emulator. | 12 |
| D-ALERT-07 | Exploring has no automatic stop by default (brief G, requirements reading 8: "can leave on for days"). A setting `autoStopHours` (0, 3, 8 or 24; default 0) adds one. A phone that has not moved 50 m for 3 minutes drops to a slow request plan, so a phone left on a desk costs little. | Brief; battery. | 12 |
| D-ALERT-08 | "Not now" shortens the cool-down of the places in that alert from 14 days to 24 hours (they may alert again after 24 hours and after the person has left twice the radius). It does not silence anything else. | LA says both "14 days after firing" and "Not now snoozes 24 hours"; both cannot hold unless snooze shortens the cool-down. | 12 |
| D-ALERT-09 | Quiet hours (default 22:00 to 07:00 local) suppress alerts completely. A place that was inside its radius during quiet hours is not marked as told. | Simple, predictable; the quiet channel is for the "Quiet" setting only. | 12 |
| D-ALERT-10 | A notification is posted at once as text and, if a picture is fetched within its limits, updated in place with the picture and no second buzz. There is no thumbnail (large icon) ever; the credit is drawn onto the picture and also written in the expanded text. No picture cache. | "Never shown without the photographer and licence" is easiest to guarantee when the credit is in the pixels; no cache means no stored images (owner's rule). | 12, 13 |
| D-ALERT-11 | "Mark visited" from a notification writes a visited mark and an outbox row holding the place id, the time and a snapshot of the place. It stores no position and creates no report. | REQ-14: position stays on the phone; the "Log a visit" sheet is the way to make a report. | 9, 14 |
| D-ALERT-12 | A notification for several places has one action, "Not now" (applies to every place listed), and a tap that opens the list of those places. One place has three: Mark visited, Directions, Not now. | An action on a list cannot say which place it means. | 12 |
| D-ALERT-13 | On Android the native store `ir-alerts.db` is the single store of engine state, for both modes. The `whileOpen` engine reads and writes it through the plugin (`loadEngineState`, `applyStateOps`). In a browser the store is `localStorage`. | A place told while exploring must not be told again in the app, and the reverse. | 12 |
| D-ALERT-14 | The `whileOpen` engine is `core/src/alerts` plus a framework-free `WhileOpenSession` with ports. The plugin's browser implementation is thin: permissions, settings, state, `buzz`. It does not run the engine. | Keeps the plugin contract small; the session is testable without a browser. | 12 |
| D-ALERT-15 | While the app is visible and exploring is on, the Kotlin engine still decides, but delivers the alert to the page as an `alertShown` event (shown as the in-app card) instead of posting a notification. If no listener is attached it posts the notification. | No banner over the screen the person is already looking at (reference notes F7); one decider. | 12 |
| D-ALERT-16 | A tap is durable: the notification's alert row in `ir-alerts.db` records "tapped"; the page pulls unconsumed taps at start-up and also receives a `notificationTapped` event when it is alive; it acknowledges each tap by id. A launch from Recents never replays a consumed tap. | Cold start, warm start and replay guard (reference notes F6). | 12 |
| D-ALERT-17 | Debug hooks live only in the `debug` source set and a debug-only manifest; the `release` source set has an empty stub. A JVM test on the release variant and a merged-manifest check prove it. | The task: hooks cannot exist in a release build. | 15 |
| D-ALERT-18 | Data files are installed at a new path per data version and never overwritten. The app tells the plugin the active paths with `setDataFiles`; the plugin verifies, swaps between two fixes and remembers the paths. | An update must not disturb a running service (section 5.4). | 5 |
| D-ALERT-19 | Place names are shown on the lock screen by default. A setting hides them; the lock screen then shows a generic public version. | Owner wants rich alerts; the setting covers privacy. | 12, 14 |
| D-ALERT-20 | Places on the person's wanted list alert whatever their layer or tier, but never when visited, hidden or marked gone. | "Wanted places" in the task; a wish list that never buzzes is pointless. | 9, 12 |
| D-ALERT-21 | "Highlights only" (tier 1) is on by default for alerts. | Fewer, better alerts (LA section 5.1 density). | 12 |
| D-ALERT-22 | If notifications, or the channel in use, are blocked while exploring, the service pauses (state `paused`, reason `notifications_blocked` or `channel_blocked`) and tells the page on next open. It does not run on pointlessly. | Buzzing is the point; battery. | 12 |
| D-ALERT-23 | Distances in alerts are yards when the units setting is miles and metres when kilometres, rounded to 10, because alerts are always under 400 m. | Brief L: miles by default; yards read naturally at that range. | 12 |
| D-ALERT-24 | No battery-optimisation exemption is ever requested. After a detected kill the page may offer a link to the system battery settings. | Play policy (LA 3.4). | 12 |
| D-ALERT-25 | The engine rejects position jumps (more than 55 m/s over 20 s or less) unless the next fix agrees with the jump. | A 400 m GPS spike must not fire alerts. | 12 |
| D-ALERT-26 | Silence is a signal: when a request that is not already high accuracy gives no position for its interval plus its maximum delay, the plan asks for high accuracy for at most 2 minutes, and steps down by its ordinary rules once positions come (section 4.7 rule 6). | A balanced request can give nothing at all in open country (no Wi-Fi, a weak or absent signal, or the phone's location accuracy switched off), and the plan moved only on positions, so a walker could reach a standing stone with GPS never asked for (found on 0.2.0 on the emulator, which has no network position provider). | 12 |
| D-ALERT-27 | High accuracy is never held without a precise position to show for it: a position too coarse to decide on that puts a place under 300 m away asks for a burst of at most 2 minutes, not for level 0 for good, and asks again only at the silence rule's doubling waits unless it shows the phone has moved for sure; level 0 held by a precise position ends after 2 minutes with no position at all (section 4.7 rule 7). | A phone lying indoors that gets only Wi-Fi or cell positions, or one coarse position and then nothing, held GPS on for as long as exploring ran (review 3, FA-01), against D-ALERT-07's "a phone left on a desk costs little". | 12 |

## 2. The plugin's TypeScript interface

### 2.1 Where the types live

The wire types (`AlertSettings`, `AlertModel`, `StateOp`, `FiredEntry`, `Fix`, `NotificationTap`, `OutboxRow`)
are owned by `core/src/alerts/types.ts` and imported by the plugin with `import type` from `@rocks/core`
(erased at build time). The plugin's own file is `mobile/plugins/ir-alerts/src/definitions.ts`. A test
(`alerts-definitions.test.ts`) fails if the Kotlin `@PluginMethod` names, the TypeScript interface keys and the
browser implementation's keys differ.

### 2.2 Interface

```ts
// core/src/alerts/types.ts (excerpt: the wire types)
export type PlaceId = string;
export type LayerKey = string;
export type ChannelKey = 'status' | 'buzz' | 'sound' | 'quiet' | 'attention';
export type Nearness = 'close' | 'normal' | 'wide';
export type BuzzStyle = 'vibrate' | 'sound' | 'quiet';
export type AlertMode = 'off' | 'whileOpen' | 'exploring';

export interface AlertSettings {
  layerKeys: LayerKey[];          // alert layers; chosen separately from map layers
  highlightsOnly: boolean;        // default true: tier 1 only
  onlyUnvisited: boolean;         // default true
  nearness: Nearness;             // default 'normal'
  buzz: BuzzStyle;                // default 'vibrate'
  quietHours: { enabled: boolean; startMin: number; endMin: number }; // default true, 1320, 420
  includeVehicles: boolean;       // default false: speed gate on
  units: 'mi' | 'km';             // from the app's units setting
  showNamesOnLockScreen: boolean; // default true
  pictures: boolean;              // default true: fetch a picture when online
  autoStopHours: 0 | 3 | 8 | 24;  // default 0 (never)
}
// Defaults live in core/src/alerts/defaults.ts. Default layerKeys (13): goldsworthy gormley landart artwork
// prehistoric wells greenman follies trees caves rocks writers ghostsigns. Off by default: listed plaques
// warmemorials milestones museums.

export interface Fix {                  // what the engine is given
  wallMs: number;      // epoch ms, may jump if the clock is changed
  elapsedMs: number;   // monotonic ms (Android elapsedRealtime; performance.now() rounded)
  lat: number; lon: number;            // WGS84 degrees
  accuracyM: number | null;            // 68% radius; null = unknown (treated as unusable)
  speedMps: number | null;             // null = unknown
  utcOffsetMin: number;                // local offset at wallMs, for quiet hours
}

export interface AlertPlace {
  placeId: PlaceId; name: string; layerKey: LayerKey; layerName: string; kind: string | null;
  distanceM: number;     // rounded to whole metres
  bearingDeg: number;    // 0..359, from the fix to the place
  lat5: number; lon5: number;          // place position, degrees x 1e5
  wanted: boolean; approx: boolean;
}
export interface AlertPhoto { src: string; page: string; licence: string; artist: string; }
export interface AlertModel {
  kind: 'single' | 'cluster';
  places: AlertPlace[];        // ranked, at most 12
  total: number;               // all places in this alert (may exceed 12)
  title: string; text: string; // collapsed notification
  bigText: string | null;      // single: expanded text
  lines: string[];             // cluster: up to 5 lines
  more: string | null;         // cluster: "+3 more" when total > 5
  photo: AlertPhoto | null;    // single: the lead place's first photo, if any
  credit: string | null;       // "Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons"
}

export type StateOp =
  | { op: 'fire'; placeId: PlaceId; firedMs: number; rearmMs: number; lat5: number; lon5: number; radiusM: number }
  | { op: 'left'; placeId: PlaceId }
  | { op: 'rearm'; placeId: PlaceId; rearmMs: number }
  | { op: 'forget'; placeId: PlaceId }
  | { op: 'log'; atMs: number }
  | { op: 'pruneLog'; beforeMs: number };
export interface FiredEntry { placeId: PlaceId; firedMs: number; rearmMs: number; left: boolean; lat5: number; lon5: number; radiusM: number; }
export interface PersistedEngineState { fired: FiredEntry[]; alertLog: number[]; }

export interface NotificationTap {
  tapId: string;                       // one-shot id
  kind: 'place' | 'places' | 'problem' | 'status';
  placeIds: PlaceId[];                 // place: 1 id; places: all ids in the alert, lead first
  navigate: boolean;                   // true when Directions fell back to the in-app bearing view
  problem: ProblemCode | null;
}
export type ProblemCode = 'location_off' | 'permission_location' | 'permission_notifications'
  | 'data_missing' | 'notifications_blocked' | 'channel_blocked' | 'stopped_auto' | 'killed' | 'restarted' | 'updated';

export interface OutboxRow {
  id: string;                          // uuid v4, made natively
  seq: number;                         // order of writing
  action: 'visited';                   // the only action that leaves a row (D-ALERT-11)
  placeId: PlaceId;
  atMs: number;                        // wall time of the tap
  alertId: string;
  snapshot: { name: string; layerKey: LayerKey; lat5: number; lon5: number } | null;
}
```

```ts
// mobile/plugins/ir-alerts/src/definitions.ts
import type { AlertSettings, AlertModel, StateOp, PersistedEngineState, NotificationTap,
              OutboxRow, ChannelKey, ProblemCode } from '@rocks/core';

export type PermissionValue = 'granted' | 'prompt' | 'prompt-with-rationale' | 'denied';
export type LocationValue = 'precise' | 'approximate' | 'prompt' | 'prompt-with-rationale' | 'denied';
export type ChannelHealth = 'ok' | 'silenced' | 'blocked' | 'missing';

export interface Capabilities {
  platform: 'android' | 'web';
  backgroundService: boolean;   // true only on Android: the exploring mode exists
  nativeNotifications: boolean;
  canBuzz: boolean;             // buzz() will do something
  playServices: boolean;        // false on web and on Android without Play services
  debug: boolean;               // true only in a debug build
  pluginVersion: number;        // 1
  engineVersion: number;        // policy.json "policyVersion", 2 since the driving latch (trips.md 6.2)
  sdkInt: number | null;
}

export interface PermissionStatus {
  notifications: PermissionValue | 'unavailable';
  location: LocationValue | 'unavailable';
  locationServices: boolean | null;                     // null: cannot tell (browser)
  channels: Record<ChannelKey, ChannelHealth> | null;   // null in a browser
}

export type SettingsTarget = 'app' | 'notifications' | 'channel' | 'location' | 'battery';

export interface DataFiles {
  pointsPath: string;           // absolute path inside the app's own files folder
  placesDbPath: string;         // absolute path inside the app's own files folder
  dataVersion: string;          // manifest/meta data_version
  contentHash: string;          // meta content_hash; must equal the value in both files
}
export type DataFilesResult = { ok: true; records: number; layers: number };

export interface MarksSets { visited?: PlaceId[]; wanted?: PlaceId[]; hidden?: PlaceId[]; }
export interface MarksUpdate { replace?: MarksSets; add?: MarksSets; remove?: MarksSets; }

export type PausedReason = 'restarted' | 'updated' | 'killed' | 'location_off_timeout' | 'permission_location'
  | 'permission_notifications' | 'notifications_blocked' | 'channel_blocked' | 'data_missing' | 'stopped_auto';
export type Warning = 'location_off' | 'battery_saver' | 'no_play_services' | 'no_fix_yet' | 'notification_dismissed';

export interface AlertStatus {
  state: 'off' | 'starting' | 'running' | 'paused';
  pausedReason: PausedReason | null;
  startedAtMs: number | null;
  lastFixAtMs: number | null;
  lastAlertAtMs: number | null;
  // nearest: the one the notice and the card name (ux.md S-16, S-18); null with none within reach.
  watching: { places: number; withinM: number; nearest?: { id: string; name: string; distanceM: number; bearingDeg: number } | null } | null;
  warnings: Warning[];
  lastExit: { atMs: number; reason: 'user_requested' | 'system' | 'crash' | 'permission_change' | 'other' } | null;
  dataVersion: string | null;
  engineVersion: number;
  // true exactly when step 10 (4.4) would answer 'speed' for the engine's present state: not includeVehicles, and the
  // smoothed speed over the gate or the driving latch on (trips.md 6.2). Not "the last decision was 'speed'": a coarse,
  // stale or jumped fix in the middle of a drive leaves it true. False unless exploring runs.
  quietForSpeed: boolean;
}

export interface IrAlertsPlugin {
  getCapabilities(): Promise<Capabilities>;
  checkPermissions(): Promise<PermissionStatus>;
  requestPermissions(options: { notifications?: boolean; location?: boolean }): Promise<PermissionStatus>;
  openSettings(options: { target: SettingsTarget; channel?: ChannelKey }): Promise<void>;

  configure(options: { settings: AlertSettings; disclosureVersion: number; userAgent: string; canMarkVisited: boolean; markAccount?: string | null }): Promise<{ stored: true }>; // I-25, I-36 (7.3 step 8)
  setDataFiles(options: DataFiles): Promise<DataFilesResult>;
  setMarks(options: MarksUpdate): Promise<{ visited: number; wanted: number; hidden: number }>;

  start(): Promise<AlertStatus>;       // exploring on; must be called while the app is visible
  stop(): Promise<AlertStatus>;
  getStatus(): Promise<AlertStatus>;

  drainOutbox(options?: { limit?: number }): Promise<{ rows: OutboxRow[]; remaining: number }>;
  ackOutbox(options: { ids: string[] }): Promise<{ acked: number }>;
  takeTaps(): Promise<{ taps: NotificationTap[] }>;
  ackTap(options: { tapId: string }): Promise<void>;

  loadEngineState(): Promise<PersistedEngineState>;                // for the whileOpen engine
  applyStateOps(options: { ops: StateOp[] }): Promise<void>;
  clearHistory(): Promise<void>;                                   // told places, rate log, diagnostics
  getDiagnostics(): Promise<{ entries: { atMs: number; code: string; detail: string }[] }>;
  buzz(options: { pattern: number[] }): Promise<void>;             // while-open vibration, ms on/off pattern
  lastFixMock(): Promise<{ mock: boolean | null }>;                // Android's mock flag on the newest fix it has, for a
                                                                   // report's presence and fix (api.md 8.0.2); null: no fix,
                                                                   // no permission, or a browser. Never asks for a position.
  startCompass(): Promise<{ available: boolean; sensor?: string | null }>; // Which way?'s compass (architecture.md
                                                                   // D-ARCH-07): `compass` events, ten a second, until
                                                                   // stopCompass; the sensors are on only while asked for
                                                                   // and the app is on screen. Not part of exploring.
  stopCompass(): Promise<void>;

  addListener(event: 'statusChanged', fn: (s: AlertStatus) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'outboxChanged', fn: (e: { pending: number }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'notificationTapped', fn: (t: NotificationTap) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'alertShown', fn: (e: { alertId: string; model: AlertModel }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'compass', fn: (r: { deg: number; accuracy: 'high' | 'medium' | 'low' | 'unreliable' }) => void): Promise<{ remove(): Promise<void> }>;
  removeAllListeners(): Promise<void>;
}
```

Rules for the interface:

| Rule | Detail |
|---|---|
| Idempotent | `configure`, `setDataFiles`, `setMarks({replace})`, `stop`, `ackOutbox`, `ackTap`, `applyStateOps` (by op) can be repeated. |
| `configure` | Stores the settings and the accepted disclosure version. `userAgent` is the app's one identifying token (used for picture requests). Refuses `layerKeys` longer than 64 entries or `quietHours` minutes outside 0..1439 with `BAD_ARGUMENT`. Takes effect on the next fix; the engine rebuilds its caches. |
| Order at app start | `configure`, `setDataFiles`, then `drainOutbox` and apply, then `setMarks({replace})`, then `takeTaps`, then `getStatus`. (Section 7.4 says why the order matters.) |
| `start` | Resolves when the service has called `startForeground` and requested location (state `running`), or rejects. It never starts a service the person has not asked for: the page calls it only from a tap handler. |
| Rejection codes | `UNAVAILABLE` (browser or no service), `BAD_ARGUMENT`, `DISCLOSURE_REQUIRED` (stored version below `Policy.requiredDisclosureVersion`, 1), `NOTIFICATIONS_NOT_ALLOWED`, `LOCATION_NOT_ALLOWED`, `LOCATION_NOT_PRECISE`, `LOCATION_SERVICES_OFF`, `DATA_NOT_READY`, `DATA_MISMATCH` (hash or format differs), `DATA_UNSUPPORTED` (schema or format version unknown), `NOT_VISIBLE` (app not in the foreground), `START_REFUSED` (Android refused the service), `START_TIMEOUT` (no `running` within 5 s). |
| Events | `statusChanged` on every state or warning change. `outboxChanged` after the outbox gains a row. `notificationTapped` on a tap while the page is alive. `alertShown` as in D-ALERT-15. `compass` between startCompass and stopCompass. Events are not retained; the pull methods (`getStatus`, `drainOutbox`, `takeTaps`) are the source of truth. |
| No coordinates cross the bridge | Except the place position in an `AlertModel`/`OutboxRow` snapshot (the place's, not the person's). The person's fixes never leave the native side in `exploring`. |

### 2.3 Browser implementation (`src/web.ts`)

| Method | Behaviour in a browser (and in tests) |
|---|---|
| `getCapabilities` | `{ platform: 'web', backgroundService: false, nativeNotifications: false, canBuzz: 'vibrate' in navigator, playServices: false, debug: false, ... }` |
| `checkPermissions` | `notifications: 'unavailable'`; `location` from `navigator.permissions.query({ name: 'geolocation' })`: granted gives `precise` (a browser cannot say), prompt gives `prompt`, denied gives `denied`; if the Permissions API is missing, `prompt`. `locationServices: null`, `channels: null`. |
| `requestPermissions` | If `location` asked: one `getCurrentPosition` with a 10 s timeout to trigger the prompt, then the same mapping as `checkPermissions`. |
| `openSettings` | Rejects `UNAVAILABLE`. |
| `configure`, `setMarks`, `setDataFiles` | Keep the values in memory (`setDataFiles` returns `{ ok: true, records: 0, layers: 0 }`); the page's own data layer is the source in a browser. |
| `start`, `stop` | `start` rejects `UNAVAILABLE`; `stop` resolves `off`. |
| `getStatus` | `{ state: 'off', ... }`. |
| `drainOutbox`, `takeTaps` | Empty lists. `ackOutbox`, `ackTap`, `clearHistory` resolve. |
| `loadEngineState`, `applyStateOps` | Backed by `localStorage` key `ir.alerts.state.v1` (JSON, same shape as `PersistedEngineState`), applying ops with the same function as the Kotlin store's semantics (`core/src/alerts/stateOps.ts`). |
| `buzz` | `navigator.vibrate(pattern)` when present, else resolves. |
| `getDiagnostics` | Empty. |
| Events | None are emitted. |

## 3. Android architecture

### 3.1 Files

```
mobile/plugins/ir-alerts/
  package.json                      name ir-alerts; "capacitor": { "android": { "src": "android" } }
  src/definitions.ts  index.ts  web.ts
  android/build.gradle              library; namespace io.github.edwh.interestingrocks.alerts; Kotlin 2.2.20; JDK 21
  android/src/main/AndroidManifest.xml
  android/src/main/res/             drawable/ic_stat_nearby.xml ic_stat_explore.xml (monochrome), values/strings.xml (en-GB)
  android/src/main/kotlin/io/github/edwh/interestingrocks/alerts/
    engine/   Policy.kt Geo.kt Types.kt PointIndex.kt PointsFile.kt PlaceDirectory.kt Marks.kt
              AlertEngine.kt Candidates.kt Plan.kt Texts.kt Credit.kt StateOps.kt
    platform/ IrAlertsPlugin.kt AlertRuntime.kt ExploreService.kt Notifier.kt NotificationFactory.kt
              Channels.kt ActionReceiver.kt BootReceiver.kt AlertStore.kt PlacesDb.kt PointsLoader.kt
              PictureFetcher.kt LocationSource.kt FusedLocationSource.kt FrameworkLocationSource.kt
              Permissions.kt TapRouter.kt ExitInfo.kt Diag.kt
    debug/    DebugBuild.kt           (one file per source set, see 3.6)
  android/src/debug/                  AndroidManifest.xml, kotlin/.../debug/DebugReceiver.kt DebugHooks.kt DebugBuild.kt
  android/src/release/kotlin/.../debug/DebugHooks.kt DebugBuild.kt   (stubs: ENABLED = false, no code)
  android/src/test/kotlin/...       JVM tests (engine/) and Robolectric tests (platform/)
  android/src/test/resources        -> Gradle srcDir ../../../../../core/fixtures/alerts (read-only)
```

Gradle: `sourceSets.test.resources.srcDir("../../../../core/fixtures/alerts")`; dependencies
`implementation project(':capacitor-android')`, `androidx.core:core-ktx` (the app's version), `androidx.appcompat`,
`com.google.android.gms:play-services-location` at the same version as `@capacitor/geolocation` resolves (set
`playServicesLocationVersion` once in `variables.gradle`, TC 3.6), test: `junit:junit:4.13.2`,
`org.robolectric:robolectric:4.18.1`, `androidx.test:core`. Run: `./gradlew --no-daemon :ir-alerts:testDebugUnitTest`.

### 3.2 The engine package (no Android)

| File | Contents |
|---|---|
| `Policy.kt` | The constants of section 4.8 as one `object Policy`. A test compares it with `core/fixtures/alerts/policy.json`. |
| `Geo.kt` | Distance, bearing, compass word, degree-to-1e-5 conversion (section 4.2). |
| `PointIndex.kt` | `interface PointIndex { val dataVersion: String; val contentHash: String; val layerCount: Int; fun forEachInBox(minLat5: Int, maxLat5: Int, minLon5: Int, maxLon5: Int, visit: (Record) -> Unit) }` and `data class Record(n, lat5, lon5, layer, tier, access, approx)`. Visits every record in the box and may visit a few outside it (callers re-test). |
| `PointsFile.kt` | `class PointsFile(buf: java.nio.ByteBuffer) : PointIndex`. Reads the layout owned by data.md (needs in section 5.1). Rejects bad magic, an unknown format version, a size that does not match the header, and a record whose layer is out of range. |
| `PlaceDirectory.kt` | `interface PlaceDirectory { fun layers(): List<LayerInfo>; fun place(n: Int): PlaceInfo?; fun nOfIds(ids: Collection<String>): Map<String, Int>; fun photo(n: Int): PhotoInfo? }` with `LayerInfo(idx, key, name, curated)`, `PlaceInfo(n, id, name, kind, layerIdx, lat5, lon5)`, `PhotoInfo(src, page, licence, artist)`. |
| `Marks.kt` | `class Marks` holding three `IntOpenHashSet`-style sets of `n` (plain `HashSet<Int>` is fine at this size): visited, wanted, hidden; built from ids by `PlaceDirectory.nOfIds`. |
| `AlertEngine.kt` | The decider (section 4). `fun onFix(fix: Fix): Decision`, `fun onAction(type, placeIds, wallMs): List<StateOp>`, `fun watching(lat, lon, radiusM): Watched` (how many places, and the nearest with its distance and direction), `fun reload(index, directory, marks, settings, state)`. Holds volatile state; persists nothing itself: it returns `StateOp` lists. |
| `Candidates.kt`, `Plan.kt`, `Texts.kt`, `Credit.kt`, `StateOps.kt` | Eligibility and ranking; the request plan; notification text; credit text fitting; applying state ops to an in-memory state (used by the store tests and by the TypeScript port). |

### 3.3 The platform layer

| Class | Job |
|---|---|
| `IrAlertsPlugin` | The Capacitor plugin (`@CapacitorPlugin(name = "IrAlerts")`, permission aliases `fineLocation`, `coarseLocation`, `notifications`). Each `@PluginMethod` validates input and hands work to `AlertRuntime`; it does no engine work itself. `load()` attaches the event sink and calls `TapRouter` on the launch intent; `handleOnNewIntent` calls `TapRouter`; `handleOnResume` and `handleOnPause` set `AlertRuntime.appVisible`; `handleOnDestroy` detaches the event sink. |
| `AlertRuntime` | Process-wide singleton (`AlertRuntime.get(context)`), created lazily by the plugin, the service, the receivers or the boot receiver, whichever runs first. Owns `AlertStore`, the engine executor, the loaded `PointIndex`, `PlaceDirectory`, `Marks`, the `AlertEngine`, the `Notifier`, the `PictureFetcher`, the weak event sink and the `appVisible` flag. |
| `ExploreService` | The foreground service (section 3.5). Owns the `LocationSource` while running. |
| `Notifier` | Posts, updates and cancels notifications; checks `areNotificationsEnabled()` and channel health; builds via `NotificationFactory`; schedules the picture update. |
| `NotificationFactory` | Pure builder: `AlertModel` and options to `NotificationCompat.Builder`, and the status, resume and problem notifications. No state, so Robolectric tests check its output. |
| `Channels` | Creates the five channels at plugin load and at service start (idempotent) and reads their live health. |
| `ActionReceiver` | One non-exported receiver for Mark visited, Not now, Stop, status dismissed. |
| `BootReceiver` | `BOOT_COMPLETED` and `MY_PACKAGE_REPLACED`: posts the resume notification when exploring was on. |
| `AlertStore` | `SQLiteOpenHelper` over `ir-alerts.db` (section 10). |
| `PlacesDb`, `PointsLoader` | `PlacesDb : PlaceDirectory` over the places database opened `OPEN_READONLY`; `PointsLoader` reads the points file fully into a heap `ByteBuffer` (about 2 MB). |
| `PictureFetcher` | Section 6.5. |
| `LocationSource` | `interface LocationSource { fun start(plan: LocationPlan, sink: (Fix) -> Unit, onAvailability: (Boolean) -> Unit); fun update(plan: LocationPlan); fun stop() }`. `FusedLocationSource` and `FrameworkLocationSource` implement it; tests use a fake. |
| `Permissions` | Permission state derivation (section 8.1), settings intents. |
| `TapRouter` | Section 7.5. |
| `ExitInfo` | Reads `ApplicationExitInfo` (API 30+) for `lastExit`. |
| `Diag` | Ring buffer in the store; never records coordinates or place ids. |

### 3.4 Threading

| Thread | Work |
|---|---|
| Main thread | Receivers' `onReceive` (which only calls `goAsync()` and posts to the engine thread), service callbacks, notification posting calls (cheap). |
| Capacitor plugin thread | `@PluginMethod` bodies: argument checks, then `runtime.engine.submit { ... }` and a `call.resolve` from the task. Never touches SQLite or files directly. |
| Engine thread (one `HandlerThread` named `ir-alerts-engine`) | All engine calls, all writes and reads of `ir-alerts.db` made for decisions, data loading and swapping, location callbacks (the location request is given this thread's `Looper`), outbox and tap bookkeeping. One thread, so engine state needs no locks. |
| Picture pool (2 daemon threads) | `PictureFetcher` only. A finished fetch posts the notification update directly (the `NotificationManager` is thread-safe) after re-checking that the notification is still active. |
| Drain and read methods | `drainOutbox`, `takeTaps`, `loadEngineState` also run on the engine thread (one reader/writer; WAL is enabled anyway so a `getStatus` from elsewhere never blocks on a write). |

A receiver that needs the store (`ActionReceiver`) calls `goAsync()`, submits to the engine thread, and calls
`finish()` in a `finally`. The work is one transaction, far inside the 10-second limit.

### 3.5 The service: lifecycle

`ExploreService : Service`, `START_STICKY`, `stopWithTask="false"`, not exported, `foregroundServiceType="location"`.

Commands (intent actions, all explicit): `ACTION_START` (from the plugin), `ACTION_RESUME` (from the resume
notification's `getForegroundService` PendingIntent), `ACTION_STOP` (from the Stop button through `ActionReceiver`,
or from the plugin), and a null intent (system restart after a kill).

`onStartCommand`, in this order, always:

1. Call `ServiceCompat.startForeground(this, 1, statusNotification, FOREGROUND_SERVICE_TYPE_LOCATION)` first,
   with `setForegroundServiceBehavior(FOREGROUND_SERVICE_IMMEDIATE)`. If it throws
   `ForegroundServiceStartNotAllowedException`, `SecurityException` or `IllegalStateException`: record
   `diag('fgs_refused')`, post the resume notification (reason `killed`), set meta `explore_state = paused`, call
   `stopSelf()` and return `START_NOT_STICKY`. (This is the sticky-restart question LA 2.4 left open; test E-09
   records which branch the emulator takes.)
2. Check permissions (section 8.1). Missing location: pause with `permission_location`. Notifications blocked: pause
   with `notifications_blocked`. Pause means: stop foreground, post the attention notification where posting is
   possible, set `explore_state = paused` with the reason, `stopSelf()`.
3. Load data (`runtime.ensureLoaded()`); on failure pause with `data_missing`.
4. Choose the source: `GoogleApiAvailability.isGooglePlayServicesAvailable == SUCCESS` gives `FusedLocationSource`,
   else `FrameworkLocationSource` (warning `no_play_services`).
5. Start with the initial plan (level 1, section 4.7), set meta `explore_state = running`, `explore_started_ms`,
   `explore_enabled = 1`, emit `statusChanged`.

What happens on each event:

| Event | Behaviour | Test |
|---|---|---|
| Start (visible app, tap) | As above; the page resolves with `running`. `NOT_VISIBLE` if `appVisible` is false. | E-01 |
| Stop (button, page or auto-stop) | Remove location updates, `stopForeground(STOP_FOREGROUND_REMOVE)`, `explore_enabled = 0`, `explore_state = off`, cancel resume and problem notifications, `stopSelf()`. Alert notifications stay. | E-02 |
| Swipe from Recents | The service continues (`stopWithTask=false`); `onTaskRemoved` only writes `diag('task_removed')`. The WebView is gone; the native engine carries on. | E-14 |
| System kills the process | `START_STICKY` asks for a restart with a null intent: step 1 decides. Either the service resumes silently (record that) or the resume notification appears. Meta `explore_enabled` stays 1 so the page can show "exploring stopped". | E-09 |
| Phone restarts | `BootReceiver` reads `explore_enabled`; if 1, posts the resume notification (reason `restarted`) and sets `explore_state = paused`. It never calls the service. | E-10 |
| App updated | Same, reason `updated` (`MY_PACKAGE_REPLACED`). | E-10 |
| Resume tapped | `PendingIntent.getForegroundService` starts the service with `ACTION_RESUME`; the exemption for a notification interaction applies (D-ALERT-06). If this throws inside `startForeground`, step 1 posts the resume notification again and records `fgs_refused`. | E-10 |
| Location permission revoked | Android ends the process; the sticky restart or the next fix hits step 2 or a `SecurityException` from the location request: pause with `permission_location`. | E-11 |
| Notification permission revoked | Detected at the next alert or status update by `areNotificationsEnabled()`: pause with `notifications_blocked`. | E-12 |
| Location services switched off | A receiver for `LocationManager.MODE_CHANGED_ACTION` and the fused `onLocationAvailability(false)` set warning `location_off`; the status notification text becomes "Location is off. Tap to turn it on" (tap opens `ACTION_LOCATION_SOURCE_SETTINGS`); one attention notification is posted; the service waits. After 60 minutes off it pauses with `location_off_timeout`. Switching back on clears the warning and the attention notification. | E-13 |
| Play services missing | `FrameworkLocationSource` (section 8.3); warning `no_play_services`. | E-16 |
| Stop from the system's active-apps list, or a force stop | No callback. On next start `ExitInfo` reports `user_requested` as `lastExit`; the status is paused `killed` and `explore_enabled` stays 1, so opening the app resumes exploring without a question (decision I-34: only Stop in the app or on the notice is the person stopping it). Nothing restarts it with the app closed. | E-11b, EM-ALERT-10 |
| Ongoing notification swiped away (Android 14+) | `deleteIntent` sets warning `notification_dismissed`; the notification is posted again at the next status text change (never more often than every 30 s). | E-15 |
| Auto-stop (`autoStopHours` > 0) | A check on each fix and a 15-minute handler tick: after the limit, stop and post the attention notification `stopped_auto`. | JVM `AutoStopTest` |
| Battery Saver or location power-save | Read from `PowerManager` on each plan change; warning `battery_saver`; status text "Battery Saver is limiting location while the screen is off". No bypass. | Robolectric |

Heartbeat: `meta.last_fix_ms` is written at most once a minute. If the page opens and exploring is `running` but
the heartbeat is more than 5 minutes old, `getStatus` adds `lastExit` from `ExitInfo` and the page may show the
battery-settings help (D-ALERT-24).

### 3.6 Manifest and build entries

`android/src/main/AndroidManifest.xml` (merged into the app's):

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/>
  <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/>
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION"/>
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
  <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>
  <uses-permission android:name="android.permission.VIBRATE"/>
  <uses-permission android:name="android.permission.INTERNET"/>
  <uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" tools:node="remove"/>
  <queries><intent><action android:name="android.intent.action.VIEW"/><data android:scheme="geo"/></intent></queries>
  <application>
    <service android:name=".platform.ExploreService" android:exported="false"
             android:foregroundServiceType="location" android:stopWithTask="false"/>
    <receiver android:name=".platform.ActionReceiver" android:exported="false"/>
    <receiver android:name=".platform.BootReceiver" android:exported="false">
      <intent-filter>
        <action android:name="android.intent.action.BOOT_COMPLETED"/>
        <action android:name="android.intent.action.MY_PACKAGE_REPLACED"/>
      </intent-filter>
    </receiver>
  </application>
</manifest>
```

`.platform...` is relative to the library namespace. A check script `scripts/app/check-merged-manifest.mjs`
(owned by testing.md, requirement stated here) reads the merged release manifest and fails if
`ACCESS_BACKGROUND_LOCATION`, `DebugReceiver`, a `FOREGROUND_SERVICE` type other than `location`, or an exported
component of this plugin is present.

`android/src/debug/AndroidManifest.xml` adds only `<receiver android:name=".debug.DebugReceiver" android:exported="true" android:permission="android.permission.DUMP">` with the actions of section 11. `DUMP` is held by the shell and the system, not by other apps.

Backup: `ir-alerts.db*` is excluded from Android backup (it holds `explore_enabled`, told places and unacknowledged
outbox rows that mean nothing on another phone). The rule lives in the app's backup rules (needs, section 14).

## 4. The engine rules

### 4.1 What goes in, what comes out

Input: `Fix` (section 2.2), the engine's configuration (`AlertSettings` resolved: `layerKeys` to layer indexes through
`PlaceDirectory.layers()`), the `PointIndex`, the `PlaceDirectory`, `Marks`, and the persisted state.

Output of `onFix`:

```
Decision {
  status:  'alert' | 'none'
  reason:  null                         when status is 'alert'
         | 'invalid' | 'accuracy' | 'stale' | 'jump'      the fix was not used
         | 'speed' | 'quiet' | 'rate_gap' | 'rate_hour'   the fix was used but nothing may be said
         | 'pending'                    a place is inside its radius but not yet confirmed
         | 'idle'                       nothing is inside a radius
  alert:   AlertModel | null            plus the ranked placeIds that were told
  ops:     StateOp[]                    to persist, in order
  request: { priority: 'high'|'balanced', intervalMs, minDistM, maxDelayMs, level }
  nearestM: number | null               nearest eligible place (cheap eligibility), for tests and status
}
```

`status` is `'alert'` only when a notification (or in-app card) is to be shown. The platform assigns the alert id.

### 4.2 Geometry (identical in both languages)

- `R = 6371008.8` m. `RAD = PI / 180`. One unit of `lat5` is `1e-5` degree. Positions in the index are integers
  (`lat5`, `lon5`); a fix is converted as `lat5 = round(lat * 1e5)` using round-half-away-from-zero.
- Distance (equirectangular, good to under 5 km):
  `dLat = (lat2 - lat1) * RAD`; `dLon = (lon2 - lon1) * RAD * cos(((lat1 + lat2) / 2) * RAD)`;
  `d = R * sqrt(dLat*dLat + dLon*dLon)`. The place's degrees are `lat5 / 1e5` and `lon5 / 1e5`.
- Bearing from the fix to the place: `atan2(dLon, dLat)` in degrees, normalised to `[0, 360)`.
- Compass: `idx = floor(((bearing + 22.5) mod 360) / 45)` into `north, north-east, east, south-east, south,
  south-west, west, north-west`.
- Box for a radius `r` metres around a point: `dLat5 = ceil(r / 1.11195)`, `dLon5 = ceil(r / (1.11195 * cos(lat * RAD)))`.
- Kotlin uses `StrictMath` for `sin`, `cos`, `atan2`, `sqrt`; TypeScript uses `Math`. Both are fdlibm-based. To stay
  safe, the margin rule (4.9) keeps every fixture value at least 0.5 m and 0.5 degrees from a threshold.

### 4.3 State

Persisted (through `StateOp`, in `ir-alerts.db` or `localStorage`):

| State | Meaning |
|---|---|
| `fired[placeId]` | `{ firedMs, rearmMs, left, lat5, lon5, radiusM }`: the place was told at `firedMs`; it may be told again only when `now >= rearmMs` and `left` is true. `rearmMs` starts at `firedMs + coolDownMs`. |
| `alertLog` | Wall times of alerts shown in the last hour (for the hourly cap). |

Volatile (rebuilt empty on every start of the engine):

| State | Meaning |
|---|---|
| `last` | Last accepted fix (`elapsedMs`, `lat`, `lon`). |
| `jumpAnchor` | A rejected jump fix waiting for the next fix to agree. |
| `speedSmooth` | Smoothed speed in m/s or null. |
| `driving`, `travelFrom`, `fastSeen`, `lastFastMs`, `lastLatchMs`, `walkFrom`, `fastSteps` | The driving latch (step 5b; trips.md 6.2, fourth version, decision I-63 and the three rounds of review 5): `driving` (false) is true from a confirmed look of 20 s or more of net travel over `drivingLatchMps` until the person is `drivingWalkM` from where a walk could begin, or `drivingHoldMs` after the phone last covered ground faster than the gate. `travelFrom` (null) is where the window of fast travel is measured from (position and `elapsedMs`); `fastSeen` (null) the fix (position and `elapsedMs`) at which fast travel was seen and not yet confirmed; `lastFastMs` (null) when fast travel was confirmed, or travel faster than the gate seen while driving; `lastLatchMs` (null) when fast travel was last confirmed (the hold starts again only within `drivingMaxHoldMs` of it); `walkFrom` (null) where the present walk could have begun: the last fix that was plainly not walking; `fastSteps` (0) how many steps running had their own speed over `drivingRideMps`. All seven are emptied on every start of the engine, at Start exploring on Android, and when the while-open session starts to watch after a pause of `drivingHoldMs` or more by the wall clock (or a negative one, the clock having been set back meanwhile), by each engine's `clearDriving`. After a shorter pause the session calls the TypeScript engine's `resumeDriving(unseenMs)`: `driving` is kept, `travelFrom`, `fastSeen`, `walkFrom` and `fastSteps` are emptied, and the part of the pause the page's clock did not count (never less than nought) is taken off `lastFastMs` and `lastLatchMs`. |
| `anchor` | Position and `elapsedMs` where the person last moved 50 m or more (for "stationary"). |
| `streak[placeId]` | Consecutive accepted fixes inside the radius. |
| `planLevel`, `planSlowerSinceMs` | The current request level and since when a slower level has been wanted. |
| `nearCache` | `{ lat, lon, atElapsedMs, nearestM }` from the last wide search. |
| `idCache` | `n` to `PlaceInfo`, at most 512 entries (cleared on reload). |

Marks (`visited`, `wanted`, `hidden`, sets of `n`) are inputs, not engine state.

### 4.4 `onFix` as an algorithm

```
onFix(f):
 1. if f.lat/lon not finite, or outside -90..90 / -180..180, or (lat==0 and lon==0): return none('invalid').
 2. if f.accuracyM == null or f.accuracyM > fixMaxAccuracyM (60): return none('accuracy'), but first, when
    f.accuracyM is known and finite and f.elapsedMs > last.elapsedMs (or last == null), run the plan step (9) with
    nearestM = max(0, nearest(f) - f.accuracyM), stationary = false and the speed and streaks as they are; nothing
    else changes (not last, the speed, the anchor, the streaks, the nearest reported). A coarse fix can move the plan but
    never decide an alert (review 2, AN-02; trace coarse-fix-walk). When it would put the plan at level 0, the plan step
    is rule 7 of section 4.7 (`Plan.coarse`), not `Plan.next`: a bounded burst, or nothing (review 3, FA-01).
 3. if last != null and f.elapsedMs <= last.elapsedMs: return none('stale').
 4. dt = f.elapsedMs - last.elapsedMs; d = dist(last, f)                  (when last != null)
    jump gate: if last != null and 0 < dt <= jumpWindowMs (20000) and d/dt*1000 > jumpSpeedMps (55):
         if jumpAnchor != null and dist(jumpAnchor, f) <= jumpAgreeM (100)
            and f.elapsedMs - jumpAnchor.elapsedMs <= jumpAgreeWindowMs (60000):
               accept as a new baseline: last = f; speedSmooth = null; streak = {}; jumpAnchor = null;
               then continue at step 6 with dt = null.
         else: jumpAnchor = f; return none('jump').
    else: jumpAnchor = null.
 5. speed: vInst = f.speedMps if not null else (d/dt*1000 when dt in [1000, 120000], else null).
    if dt > speedResetGapMs (120000): speedSmooth = vInst
    else if vInst != null: speedSmooth = (speedSmooth == null) ? vInst : 0.5*vInst + 0.5*speedSmooth.
5b. the driving latch (trips.md 6.2, D-TRIP-17; fourth version, decision I-63 and the three rounds of review 5). dt, d
    and speedSmooth are those of steps 4 and 5 (dt is null on the first fix and after an accepted jump):
    if dt == null:                                         (no step to judge: the first fix, or an accepted jump)
        travelFrom = f; fastSeen = null; walkFrom = null; fastSteps = 0
    else if travelFrom == null:                            (the first step after the measures were emptied: measure from here)
        travelFrom = f
    else:
        (fast travel: the net speed from travelFrom, once that is at least drivingWindowMs (20000) old)
        age = f.elapsedMs - travelFrom.elapsedMs
        if age >= drivingWindowMs:
            vNet = dist(travelFrom, f) * 1000 / age
            walkingNow = f.speedMps != null and f.speedMps <= drivingWalkMps (2.0)
            if driving and vNet > speedGateMps (6.0) and not walkingNow
                    and f.elapsedMs - lastLatchMs < drivingMaxHoldMs (900000):
                lastFastMs = f.elapsedMs                   (still faster than the gate: the hold starts again, for at
                                                            most a quarter of an hour after the last travel over the latch)
            if vNet > drivingLatchMps (11.0) and not walkingNow:
                stated = f.speedMps != null and f.speedMps > drivingLatchMps
                again  = fastSeen != null and f.elapsedMs - fastSeen.elapsedMs >= drivingWindowMs
                if stated or (again and dist(fastSeen, f) * 1000 / (f.elapsedMs - fastSeen.elapsedMs) > drivingLatchMps):
                    driving = true; lastFastMs = f.elapsedMs; lastLatchMs = f.elapsedMs
                    travelFrom = f; fastSeen = null; walkFrom = null; fastSteps = 0
                else if again:                             (the travel did not go on: a gap, or a position that strayed)
                    travelFrom = f; fastSeen = null
                else if fastSeen == null:
                    fastSeen = f                           (travelFrom stays: the second look is from both places)
            else:
                travelFrom = f; fastSeen = null
    (on foot again: only while driving, and only when there is a step to judge)
    if dt != null and driving:
        gapUnknown = f.speedMps == null and dt > speedResetGapMs            (nothing says how this ground was covered)
        vOwn = f.speedMps                                   if f.speedMps != null
               d * 1000 / dt                                if drivingStepMinMs (10000) <= dt <= speedResetGapMs
               null                                         otherwise (a step too short to tell, or gapUnknown)
        if vOwn != null: fastSteps = fastSteps + 1 if vOwn > drivingRideMps (3.0) else 0
        notWalking = fastSteps >= 2 or (speedSmooth != null and speedSmooth > speedGateMps)
        if walkFrom != null and not notWalking:
            wAge = f.elapsedMs - walkFrom.elapsedMs; wDist = dist(walkFrom, f)
            if wAge >= drivingWindowMs and wDist * 1000 / wAge > drivingRideMps: notWalking = true
        if notWalking or walkFrom == null:
            walkFrom = f                                   (a walk can only begin here)
        else if not gapUnknown and not (vOwn != null and vOwn > drivingRideMps)
                and wAge >= drivingWindowMs and wDist >= drivingWalkM (80):
            driving = false                                (walked: 80 m from where the walk began, at a walker's pace)
        if driving and fastSeen == null and f.elapsedMs - lastFastMs >= drivingHoldMs (300000): driving = false
        if not driving: walkFrom = null; fastSteps = 0
    The same last check (fastSeen == null and elapsedMs - lastFastMs >= drivingHoldMs) is made at every
    onSilence(elapsedMs) (4.7 rule 6), so that the hold ends, and the driving line goes, on a still phone that gets no
    position; nothing is decided then.
    The latch runs whatever includeVehicles says (only step 10 reads the setting). An accepted jump leaves driving as it
    was and empties the measures. A coarse, stale or refused fix never reaches step 5b. The second look asks that the
    net speed is still over the latch both from travelFrom and since fastSeen, so a position that strays and comes back,
    or a drive that is over by the time the phone has a position again, never begins driving; nor does a fix on which
    the phone states a walking pace (`walkingNow`), which moves travelFrom to itself and drops a sighting, and never
    starts the hold again. Only the two ends of a walk are measured, so the wobble of positions between them does not
    matter; one fix that states a burst of speed does not move where the walk can begin, two steps running do, and a
    fix that is itself fast, or of which nothing can be known (no stated speed after a gap of over two minutes), never
    ends driving. Three versions came before (a smoothed speed over 11 m/s, ended by two minutes at walking pace; a walk
    judged step by step, ended by five minutes after the last travel over 11 m/s; the walk judged whole, moved by any
    one fix stating over 3 m/s, with the hold started again over the gate without limit); review 5 and its three
    rounds have why each was replaced before release.
 6. gapOk = last != null and (f.elapsedMs - last.elapsedMs) <= confirmGapMs (120000).
    last = f.
 7. stationary: if anchor == null or dist(anchor, f) >= stationaryMoveM (50): anchor = f.
    stationary = (f.elapsedMs - anchor.elapsedMs) >= stationaryAfterMs (180000).
 8. cool-down bookkeeping: for each fired entry with left == false and dist(f, entry place) > 2 * radiusM:
    ops += left(placeId).                                                 (leave test uses the stored radius)
 9. plan = Plan.next(...)  (section 4.7). Always computed, whatever happens below.
10. if not settings.includeVehicles and ((speedSmooth != null and speedSmooth > speedGateMps (6.0)) or driving):
       streak = {}; return none('speed') with plan.
    Nothing is marked told while quiet, so a place passed while driving can still be told later on foot.
    Both engines expose the condition of step 10 as a read-only `quietForSpeed`, which `AlertStatus.quietForSpeed`
    reports (the Kotlin status, and the while-open session for the card of S-16). It is told to the page when a fix
    changes it, and also, without waiting for a fix, after the settings change (the switch) and when watching starts
    (trips.md 6.2; review 5, L5): on Android `configure`, Start exploring and a silence alarm that ends the hold send the
    status again; in the while-open mode the controller publishes it after the engine is reloaded.
11. candidates: box = box(f, decisionBoxM (350)); for each record in the box:
       a. eligible(record)                                  (section 4.5, cheap: no database read)
       b. r = radius(record)                                (section 4.6)
       c. d = dist(f, record); keep if d <= r.
    For each kept record resolve id and name through the directory (idCache first).
    Drop a kept place if suppressed: fired[id] exists and (f.wallMs < rearmMs or left == false)
    (a wall clock that went backwards past firedMs counts as f.wallMs = firedMs).
12. streaks: for each kept place: streak[id] = (gapOk and streak[id] exists) ? streak[id] + 1 : 1.
    delete streak for every id not kept.
13. due = kept places with streak >= confirmFixes (2) or f.accuracyM <= fixTrustedAccuracyM (25).
    if kept is empty: return none('idle'); if due is empty: return none('pending').
14. gates (places stay pending, nothing is marked told):
      quiet hours (section 4.8 rule Q)            -> none('quiet')
      f.wallMs - lastAlertMs < minGapMs (60000)   -> none('rate_gap')
      count(alertLog within 3600000 ms) >= maxAlertsPerHour (6) -> none('rate_hour')
15. fire: alertPlaces = all kept places (due places plus every other kept place on this fix, "sweep in"),
    ranked by: wanted first, curated layer first, tier 1 before 2, distance ascending, n ascending.
    ops = for each kept place: fire(id, firedMs = f.wallMs, rearmMs = f.wallMs + coolDownMs, lat5, lon5, radiusM)
          + log(f.wallMs) + pruneLog(f.wallMs - 3600000).
    streak for each told place is deleted.
    alert = Texts.build(alertPlaces, units, photo of the lead place if single and settings.pictures).
    return alert with plan.
```

Notes:

- `lastAlertMs` is the largest entry of `alertLog`. If it is greater than `f.wallMs` (clock went back), treat it as
  `f.wallMs` so the person is never locked out.
- Every `fire` is applied to the in-memory state by the caller before the next fix (the engine applies its own ops
  to its state copy immediately, and the platform persists the same ops).
- `pruneFired`: at most once every 10 minutes of `elapsedMs`, for each entry with `left == true` and
  `wallMs >= rearmMs`, emit `forget`; if more than 5000 entries remain, forget the oldest `firedMs` among entries
  that are `left`. Entries with `left == false` are never forgotten by size.
- `onAction('notNow', placeIds, wallMs)` returns `rearm(id, min(entry.rearmMs, wallMs + snoozeMs (86400000)))` for each
  id that has an entry (and does nothing for others). `onAction('visited', ...)` returns nothing from the engine: the
  visited mark is a `Marks` change made by the platform or the page.

### 4.5 Eligibility (cheap, from the record and the marks)

```
eligible(rec):
  if rec.access == 3 (gone): false
  if rec.n in hidden: false
  if rec.n in visited and settings.onlyUnvisited: false
  if rec.n in wanted: true                                 (D-ALERT-20)
  layerOn = rec.layer in alertLayerIdx
  tierOk  = rec.tier == 1 or not settings.highlightsOnly
  return layerOn and tierOk
```

A wanted place that is also visited is excluded only when `onlyUnvisited` is true. `access` values: 0 open, 1 limited,
2 unknown, 3 gone (DATA section 6). Only `gone` excludes.

### 4.6 Radius

`radius(rec) = base(nearness, large(layerKey)) + (rec.approx ? approxExtraM : 0)`.

| Nearness | Ordinary layers | Large-site layers (`prehistoric`, `follies`, `trees`, `caves`) |
|---|---|---|
| `close` | 75 m | 110 m |
| `normal` (default) | 100 m | 150 m |
| `wide` | 150 m | 225 m |

`approxExtraM = 100`, added for places the data marks `approx`. The largest possible radius is 325 m, which is why the
decision box is 350 m. Reason: Wi-Fi fixes are good to about 50 m and a 100 to 150 m radius is the smallest sensible
(LA 5.4).

### 4.7 The request plan (`Plan.next`)

Input: `nearestM` (see below), `speedSmooth`, `stationary`, whether any place is currently inside a radius (`inside`:
some `streak` exists), `f.elapsedMs`. Output: `{ priority, intervalMs, minDistM, maxDelayMs, level }`.

Levels (the table of LA 4.1, made exact):

| Level | When | Priority | Interval | Min distance | Max delay |
|---|---|---|---|---|---|
| 0 | `inside` or `nearestM < 300` (and not the stationary case below) | high | 5000 ms | 5 m | 0 (none) |
| 1 | `300 <= nearestM < 1000` | balanced | 20000 | 30 | 40000 |
| 2 | `1000 <= nearestM < 3000` | balanced | 45000 | 75 | 90000 |
| 3 | `nearestM >= 3000` or none | balanced | 90000 | 150 | 180000 |
| S | `stationary` and not `inside`; also after a burst asked for by a coarse position found nothing (rule 7) | balanced | 120000 | 50 | 240000 |

Rules:

1. The wanted level is the first row that matches, checking S before 0 to 3.
2. Going to a faster level (lower number, or leaving S) happens at once. Going to a slower level, or into S, happens
   only after the slower level has been wanted continuously for 60000 ms of `elapsedMs` (`planSlowerSinceMs`).
3. For levels 1 to 3 the interval is capped so a walker cannot cross the gap between two fixes:
   `gapM = max(0, nearestM - 150)`, `vWorst = 2.0 m/s`, or `8.0` when `speedSmooth > 3.0`;
   `interval = clamp(round(gapM / vWorst * 1000 / 2), 5000, tableInterval)`;
   `maxDelay = tableMaxDelay == 0 ? 0 : min(tableMaxDelay, 2 * interval)`.
4. The platform asks Android for `minUpdateIntervalMillis = intervalMs / 2` and applies a changed plan at most once
   every 10 s.
5. `nearestM` is the distance to the nearest cheap-eligible place within a 3 km box. It is computed by a wide search
   when `nearCache` is empty, or the person has moved 150 m or more from `nearCache`'s position, or the cache is older than
   120 s; in between it is `max(0, cache.nearestM - movedSinceCache)`. Marks, settings and data changes empty the cache.
   No place within the box means `nearestM = null` (level 3).
6. Silence (D-ALERT-26). A position here is one that runs the plan step: an accepted fix, or a fix over the 60 m gate
   with a known accuracy (4.4 step 2). `onSilence(elapsedMs)` is called by the platform when exploring starts (which
   starts the clock) and then at `silenceDueMs()`, the earliest of the times below; the engine never reads a clock.
   a. A slower level wanted by the last position for 60 s (`planSlowerHoldMs`) is taken at that time even when no
      further position has come (otherwise a phone that loses its positions while the plan holds level 0 would keep
      GPS on for ever).
   b. At any level but 0, no position for `wait` asks for level 0 (high accuracy, 5 s), a burst. `wait` is the request's
      `intervalMs + maxDelayMs`, the time by which a position is overdue even when the phone batches them: 60 s at
      level 1, 135 s at level 2 far out, 270 s at level 3, 360 s standing still. It doubles for each burst in a row
      that has not found the phone 50 m (`stationaryMoveM`) from where it last stood, and is held to
      `planSilenceMaxWaitMs` (600000) unless the request's own figure is longer. A position 50 m or more from the
      stationary anchor (not the first position) starts the count again.
   c. A burst ends at the first position, from which the ordinary rules carry on (a slower level after 60 s). With no
      position in `planSilenceBurstMs` (120000) the level and request from before the burst come back and the clock
      starts again.
   d. Level 0 held by a position (not a burst), with no position at all for `planSilenceBurstMs` (120000), gives way to
      level 1 (its table request) as a burst that found nothing would: the count of bursts goes up by one and the clock
      starts again, so the next burst comes at level 1's doubled wait (D-ALERT-27).
   A call made later than the time named (the platform's alarm may be delivered late, section 8.3) acts at the time it
   is made, and every wait after it counts from then, so a late call never makes the next one early.

   Why these figures. The wait is the plan's own: the request was made in the expectation of a position within its
   interval, and the batching delay is how late Android may hand it over. At level 1 the walker of the plan's worst
   case, 2 m/s (`planWorstWalkMps`), covers 120 m in the 60 s wait; with the 60 s hold that follows a burst's position,
   a phone that gets nothing from balanced is asked for high accuracy at least every 2 minutes or so, and once a
   position shows a place under 300 m away level 0 stays. The worst case is a burst's last position at just over 300 m:
   60 s of silence later the walker is at most 120 m nearer, about 180 m away, still outside the largest radius of an
   ordinary place (150 m), and level 0 stays from there (trace `silence-walk`: told at 140 m from a standing stone
   whose radius is 150 m). The burst of 2 minutes is long enough for a warm GPS start; the doubling and the 10-minute
   cap are for a phone that finds itself nowhere, in a drawer or a bag (trace `silence-drawer`): then GPS is asked for
   at most 2 minutes in 12, and a phone that does get positions but has not moved is asked once in 10 minutes and
   steps down after 60 s. Rule b asks nothing at level 0, which is already high accuracy; rule d ends level 0 when 2
   minutes of it bring no position at all. A walker under the sky at level 0 gets a position every 5 s, so rule d
   touches only a phone whose GPS has nothing to give (indoors, or the phone's location accuracy switched off), and
   then 2 minutes is the burst's own figure: as long as a warm start needs, and no longer than a burst may run.

   Cost: in open country with no balanced positions at all, a walker's phone runs GPS about half the time (60 s of a
   burst's positions and hold, 60 s of balanced silence), against all the time if the plan simply asked for high
   accuracy everywhere. On a phone whose balanced request does answer, nothing changes: a walker moving the request's
   minimum distance gets positions well within the wait. A phone standing still with a balanced request gets no
   positions by design (the minimum distance), so it sees a burst after 6 minutes standing still, then every 10.
7. Coarse positions (D-ALERT-27; review 3, FA-01). A fix over the 60 m gate with a known accuracy runs the plan from
   `nearestM = max(0, nearest - accuracy)`, never stationary (4.4 step 2). When that does not want level 0 it is an
   ordinary position (rules 1 to 6). When it does (`Plan.coarse`, `coarsePlan`):
   a. It asks for a burst (rule 6c: high accuracy for at most 120 s, then back, here to S) when it is the first such
      position since exploring started or since an accepted position showed the phone 50 m from where it stood, or
      when it lies farther from the last one that asked for a burst (`coarseAnchor`) than their two accuracies
      together. That last case is a movement for sure, so the count of bursts starts again before this one is counted.
   b. Any other is not a position for rule 6: it does not start the silence clock again or end a burst under way. It
      only does at its time what rule 6 had due by then (a burst's end, the next try), as an `onSilence` call would, so
      a burst ends on time while such positions come even when the platform's alarm is late (8.3; review 3, FA-02).
   An accepted fix is an ordinary position as before; the 50 m move of step 7 also forgets `coarseAnchor`.

   Why these figures. Positions over 60 m are what a phone gets indoors (Wi-Fi at 61 to 100 m, a cell mast at 500 m to
   2 km), and with 120,000 places "a place may be under 300 m" is true of most homes for a Wi-Fi position and of nearly
   every position for a cell one. Before this rule each such position put the plan at level 0 and kept it there, and
   level 0 has no silence wait, so a phone lying in a drawer asked for GPS for as long as exploring ran. A coarse
   position is reason enough to look, not to keep looking: the burst is rule 6's own 2 minutes, long enough for a warm
   GPS start, and if it gives no position good enough to decide on the phone is not under the sky, so it rests at S,
   the stationary row, which costs only balanced positions. Its next try comes from rule 6b at S's wait doubled and
   held to 10 minutes (720 s capped to 600 s), so a phone that stays put is asked for GPS at most 2 minutes in 12,
   the figure D-ALERT-26 already gives for the drawer. Coarse positions jitter, so a movement has to be one the two
   accuracies cannot explain: for two 80 m Wi-Fi positions 160 m, about 2 minutes of walking; for two cell positions
   of 900 m 1.8 km, which only real travel gives, and a walker in that case is caught first by the 10-minute tries.
   A walker under the sky is not slowed: the burst finds a GPS position within seconds, and from there the ordinary
   rules hold level 0 while positions come (trace `coarse-fix-walk`). Cost for a phone lying still indoors: GPS 2
   minutes in 12 from the first coarse position on, against all the time before (traces `coarse-drawer`,
   `coarse-then-silence`).

The initial plan when exploring starts is level 1 (`startPlan`, also when exploring starts again in the same process).

### 4.8 Policy constants (`core/src/alerts/policy.ts`, `Policy.kt`, `core/fixtures/alerts/policy.json`)

| Name | Value | Used in |
|---|---|---|
| `policyVersion` | 2 (1 until the driving latch, trips.md 6.2) | fixtures and `Capabilities.engineVersion` |
| `requiredDisclosureVersion` | 1 | `start` |
| `fixMaxAccuracyM` | 60 | step 2 |
| `fixTrustedAccuracyM` | 25 | step 13 |
| `confirmFixes` | 2 | step 13 |
| `confirmGapMs` | 120000 | step 6 |
| `radiusTable` | section 4.6 | step 11 |
| `approxExtraM` | 100 | 4.6 |
| `largeLayerKeys` | prehistoric, follies, trees, caves | 4.6 |
| `decisionBoxM` | 350 | step 11 |
| `leaveFactor` | 2.0 | step 8 |
| `coolDownMs` | 1209600000 (14 days) | step 15 |
| `snoozeMs` | 86400000 (24 hours) | `notNow` |
| `minGapMs` | 60000 | step 14 |
| `maxAlertsPerHour` | 6 | step 14 |
| `hourMs` | 3600000 | step 14 |
| `speedGateMps` | 6.0 | step 10 |
| `speedSmoothAlpha` | 0.5 | step 5 |
| `speedResetGapMs` | 120000 | step 5 |
| `drivingLatchMps` | 11.0 (about 25 mph), net between positions | step 5b |
| `drivingWindowMs` | 20000 (the shortest window, and the second look) | step 5b |
| `drivingWalkMps` | 2.0 (about 4.5 mph: a stated walking pace never counts towards driving) | step 5b |
| `drivingRideMps` | 3.0 (about 7 mph: over it, two steps running or net over 20 s, a person is plainly not walking) | step 5b |
| `drivingStepMinMs` | 10000 (a step's own speed is worked out from positions only over a step this long or longer) | step 5b |
| `drivingWalkM` | 80 (how far from where a walk could begin ends driving) | step 5b |
| `drivingHoldMs` | 300000 (5 minutes after the phone last covered ground faster than the gate) | step 5b, `onSilence` |
| `drivingMaxHoldMs` | 900000 (travel over the gate starts the hold again only within a quarter of an hour of the last travel over the latch speed) | step 5b |
| `jumpSpeedMps`, `jumpWindowMs`, `jumpAgreeM`, `jumpAgreeWindowMs` | 55, 20000, 100, 60000 | step 4 |
| `quietDefault` | 1320 to 420 minutes | settings default |
| `stationaryMoveM`, `stationaryAfterMs` | 50, 180000 | step 7 |
| `planLevels`, `planWideBoxM` (3000), `planCacheMoveM` (150), `planCacheAgeMs` (120000), `planSlowerHoldMs` (60000), `planWorstWalkMps` (2.0), `planWorstFastMps` (8.0), `planFastAboveMps` (3.0), `planGapTriggerM` (150), `planMinIntervalMs` (5000), `planSilenceBurstMs` (120000), `planSilenceMaxWaitMs` (600000) | section 4.7 | `Plan` |
| `maxPlacesInModel` | 12 | step 15 |
| `maxLines` | 5 | texts |
| `maxFiredEntries` | 5000 | prune |
| `pruneEveryMs` | 600000 | prune |
| `watchRadiusMiM`, `watchRadiusKmM` | 1609, 2000 | status text |
| `statusUpdateMinMs` | 30000 | status |
| `locationOffGraceMs` | 3600000 | service |
| `picture` | connect 2000 ms, read 3000 ms, total 6000 ms, cap 2097152 bytes, output 1024 x 512, strip 36 px, credit max 60 characters, at most 2 redirects | section 6.5 |
| `notificationTimeoutMs` | 2700000 (45 minutes) | section 6 |
| `confirmationTimeoutMs` | 5000 | section 6 |
| `buzzPattern` | 0, 250, 120, 250, 120, 450 | channels, `buzz` |

Rule Q (quiet hours): `local = ((floor(wallMs / 60000) + utcOffsetMin) mod 1440 + 1440) mod 1440`. When
`quietHours.enabled` and `startMin != endMin`: quiet is `local >= startMin or local < endMin` if `startMin > endMin`,
else `startMin <= local < endMin`.

### 4.9 Trace fixtures (`core/fixtures/alerts/`)

```
core/fixtures/alerts/
  policy.json            the constants of 4.8 (read by the policy tests in both languages)
  README.md              one paragraph: how to read and regenerate
  traces/*.json          one scenario each (format below)
  gen/*.mjs              the generators that wrote traces/ (run by hand; the engines' tests never run them). The
                         traces before policy version 2 were written by hand; gen/driving.mjs writes the thirteen
                         driving traces (trips.md 6.3), and gen/driving.test.mjs (node --test) checks that it still
                         writes exactly the committed files
  walks/*.walk.json      emulator walks (section 12.4)
```

Format (`format: 1`). Every fix and every expectation is written out in full; a trace never needs a random number.

```json
{
  "format": 1,
  "name": "walk-past-well",
  "about": "One buzz when the person walks past a well; no repeat at the boundary.",
  "policyVersion": 2,
  "startWall": "2026-06-14T10:00:00Z",
  "utcOffsetMin": 60,
  "settings": { "units": "mi", "onlyUnvisited": true },
  "layers": [ { "idx": 0, "key": "wells", "name": "Holy wells", "curated": false } ],
  "places": [
    { "n": 1, "id": "wells-st-annes", "name": "St Anne's Well", "kind": "Holy well", "layer": 0,
      "tier": 1, "access": 0, "approx": false, "lat": 51.20000, "lon": -1.80000,
      "photo": { "src": "https://upload.wikimedia.org/x.jpg", "page": "https://commons.wikimedia.org/wiki/File:X.jpg",
                 "licence": "CC BY-SA 4.0", "artist": "A. Person" } }
  ],
  "marks": { "visited": [], "wanted": [], "hidden": [] },
  "state": { "fired": [], "alertLog": [] },
  "steps": [
    { "t": 0,     "fix": { "lat": 51.19800, "lon": -1.80000, "acc": 12, "speed": 1.4 } },
    { "t": 5000,  "fix": { "lat": 51.19920, "lon": -1.80000, "acc": 15, "speed": 1.4 },
      "expect": { "alert": null, "reason": "pending", "request": { "priority": "high", "intervalMs": 5000, "minDistM": 5, "maxDelayMs": 0 } } },
    { "t": 10000, "fix": { "lat": 51.19932, "lon": -1.80000, "acc": 15, "speed": 1.4 },
      "expect": { "alert": { "kind": "single", "placeIds": ["wells-st-annes"], "title": "St Anne's Well",
                             "text": "Holy wells, about 80 yards north" } } },
    { "t": 70000, "action": { "type": "notNow", "alert": 0 } },
    { "t": 80000, "marks": { "add": { "visited": ["wells-st-annes"] } } },
    { "t": 90000, "settings": { "nearness": "wide" } },
    { "t": 95000, "skewMs": 1209600000 }
  ]
}
```

Rules of the format:

- `startWall` is the wall time at `t = 0`. A fix's `elapsedMs = t`; its `wallMs = startWall + t + skew`, where `skew`
  is the sum of every `skewMs` step so far (this moves the wall clock without long elapsed gaps, for the 14-day and
  quiet-hour traces). A step may carry `"wall": "ISO"` to set an absolute wall time for that fix instead.
- `utcOffsetMin` applies to every fix unless a fix carries its own.
- `settings` is a patch over `core/src/alerts/defaults.ts`; a `settings` step patches again from that step on.
  `layerKeys` must be written out when it matters. `policy` (optional object) may override named constants of 4.8
  for a trace that needs a short cool-down.
- A fix has `lat`, `lon`, `acc` (or `null`), `speed` (or `null`; absent means `null`).
- A step has exactly one of `fix`, `action`, `marks`, `settings`, `skewMs`, `reload`, `silence`. `silence: true` calls
  `onSilence(t)` (4.7 rule 6); its `expect` may have only `request` (the request in force after it) and `silenceDue`
  (the elapsed time `silenceDueMs()` names, or null). A fix step's `expect` may also have `silenceDue`. `action.alert` is the index of an
  earlier emitted alert (0 is the first). `marks` has `add`, `remove`, `replace` of id lists. `reload` swaps in a
  `places` list (new `n` values) to test that state keyed by id survives.
- `expect` is optional on a fix step. Missing means "no alert" (`alert: null`) and nothing else is compared. When
  present, only the fields written are compared: `alert` (null, or an object compared on the fields written:
  `kind`, `placeIds` as an exact ordered list, `total`, `title`, `text`, `bigText`, `lines`, `more`, `credit`,
  `photoSrc`), `reason` (string or null), `request` (the four fields), `nearestM` (integer, rounded), `ops` (the
  `op`, `placeId` pairs, in order).
- Expected `placeIds` is the full ranked list, lead first.
- The checker `core/test/alerts-fixtures.test.ts` and the Kotlin `FixtureTraceTest` implement the same loader and
  comparison, written independently; both fail the build on an unknown key.
- Margin rule: no fix in a trace is within 0.5 m of a radius or a 2x radius threshold, within 0.5 m of a distance
  rounding boundary in the text, or within 0.5 degrees of a compass boundary, so the last bit of a transcendental
  function cannot change an outcome. `alerts-fixture-margin.test.ts` enforces it by running the TypeScript engine in
  an "explain" mode that reports the smallest margin; it fails below the limits.
- Changing a constant changes `policy.json` and `policyVersion` must be bumped by hand; a trace whose
  `policyVersion` differs fails with a message to regenerate. This forces the change to be reviewed in the trace diff.

Required traces (file name, what it proves), each with the named test on both sides:

| File | Proves |
|---|---|
| `walk-past-well` | Walk in, confirm on two fixes, one alert, no repeat while inside, no repeat after leaving and returning (14 days). |
| `boundary-wobble` | Fixes alternating just in and out of the radius: streak resets, one alert at most. |
| `one-fix-trusted` | One fix with accuracy 20 fires; accuracy 40 needs two. |
| `accuracy-gate` | Accuracy 61 and `null` are ignored and do not reset streaks. |
| `two-fix-gap` | Two inside fixes more than 120 s apart do not confirm. |
| `approx-radius` | An `approx` place fires 100 m earlier than the same place not approx. |
| `large-site-radius` | 150 m for `prehistoric`, 100 m for `wells`; `close` and `wide` presets. |
| `layer-tier-filter` | Alert layers, highlights only, `highlightsOnly: false`. |
| `wanted-overrides` | Wanted place in a layer that is off alerts; wanted and visited does not (with `onlyUnvisited`), does when it is false. |
| `visited-hidden-gone` | Visited, hidden and `access: 3` never alert. |
| `cluster-two` | Two places 44 m apart: one alert, ranked, `kind: cluster`, lines and credit-free text. |
| `cluster-sweep-in` | The second place has a streak of 1 when the first is due: it joins. |
| `cluster-many` | Eight places: `total` 8, five lines, `more` "+3 more", places capped at 12 for 20 places. |
| `rank-order` | Wanted, then curated, then tier, then distance, then `n`. |
| `cooldown-14d` | Not told for 14 days even after leaving; after 14 days and leaving 2x radius, told again; after 14 days without leaving, not. |
| `not-now-24h` | `notNow` shortens the cool-down; told again after 24 hours and leaving, not before. |
| `rate-min-gap` | A second place due 30 s after an alert waits and fires at 60 s if still inside. |
| `rate-hourly` | Seven alerts in an hour: the seventh waits; the log prunes. |
| `quiet-hours-midnight` | 21:59 alerts, 22:00 does not (and the place is not marked told), 07:00 does; with `utcOffsetMin`. |
| `speed-gate-bus` | Thirty milestones passed at 12 m/s: none. `includeVehicles: true`: alerts. |
| `speed-from-fixes` | Speed `null` is derived from distance over time. |
| `gps-jump` | A 400 m jump in 2 s is rejected; two agreeing jump fixes are accepted. |
| `stale-and-invalid` | Equal or earlier `elapsedMs`, `NaN`, (0,0). |
| `clock-backwards` | A wall clock that goes back does not lock the alerts out. |
| `plan-levels` | The request for each nearest-distance row, the interval cap for a cyclist, hysteresis of 60 s, stationary level. |
| `data-reload-ids` | `reload` with new `n` values: told places stay told; marks follow the ids. |
| `texts-units-compass` | Yards and metres, rounding to 10, "right here" under 15 m, all eight compass words, credit text and its truncation, a name of 80 characters. |
| `settings-change` | A `settings` step removes a layer: its places stop alerting at once and `nearestM` changes. |
| `coarse-fix-walk` | Fixes over 60 m still move the plan (from the nearest place less the accuracy) and never alert; unknown accuracy moves nothing. |
| `silence-walk` | No position from a balanced request: silence steps up to high accuracy, positions step down, and a walk of 900 m to a standing stone is told at 140 m. |
| `silence-drawer` | Bursts that find nothing double the wait to a 10-minute cap; a slower level is taken with no further position; standing still keeps the wait long; moving 50 m resets it; a coarse position counts, an unknown-accuracy one does not. |
| `coarse-drawer` | One precise position 289 m from a well, then only 80 m Wi-Fi positions from where the phone lies: one burst of 120 s, then S and a try every 12 minutes; a coarse position 200 m on asks for high accuracy at once; level 0 held by a precise position ends after 120 s with no position (rule 6d, rule 7). |
| `coarse-then-silence` | One 900 m cell position 800 m from a well, then nothing, or another mast's position within the two accuracies: high accuracy at most 2 minutes in 12, and a timer always due; with the alarms late, such a position starts and ends the burst on time (rule 7, 8.3). |
| `driving-lights` | 13 m/s for a minute, then 3 minutes stopped 43 m from a place with a fix every 5 s at speed 0, then on at 13 m/s: no alert. Then the same stop with no fix at all while stopped, pulling away at 2 m/s (stated; 1.6 m/s over the ground): no alert. |
| `driving-park-walk` | 13 m/s, stop, walk at 1.3 m/s past a place: none until 80 m from where the walk could begin (the car), then an alert. Then sat 110 s with no fix before walking: the alert comes after the same 80 m. |
| `driving-walk-wobble` | The same walk as a phone reports it: positions up to 3.5 m out from fix to fix, a stated speed wandering between 0.8 and 2.6 m/s, at a fix every 5 s and at a fix every second: the alert at about 80 m, not after five minutes. A third part walks with no stated speed at all, a fix a second, positions up to 0.7 m out: the alert at about 80 m. |
| `driving-park-stand` | 13 m/s, stop beside a place and stand, a fix every 5 s (a phone that keeps giving positions): none until 5 minutes after the car last passed 13 mph, then an alert. |
| `driving-gap` | 13 m/s, no fixes for 100 s, then walking inside a radius: quiet until the walk is 80 m from its first walking fix. No fixes for 10 minutes, then a trusted walking fix inside a radius: an alert. |
| `driving-gap-fast` | 25 m/s, no accepted fix for 6 minutes (one coarse fix), then a fix with no stated speed 9 km on and inside a radius: no alert, and none at the next fix. |
| `driving-pull-away` | 13 m/s, a stop of 150 s with no fix (a still Android phone), then a first fix with no stated speed 90 m on and inside a radius, the car moving at 13 m/s: no alert, still driving; the next fix, 20 s later and 260 m on: quiet. |
| `driving-queue` | 13 m/s, then 3 minutes of stop and go in which each move is two steps running over 3 m/s (4, then 3.5 m/s): quiet throughout. |
| `driving-slow-town` | 13 m/s for two minutes, then nine minutes of streets at 8 m/s with a 60 s stop beside a place every two minutes: quiet at every stop (the hold starts again with each move above 13 mph). |
| `driving-outlier` | A walker who has not driven, a fix every 20 s with no stated speed; one fix lands 500 m off and the next is back: never latched, and the place ahead is told when the speed gate alone tells it. |
| `cycle-no-latch` | 5.5 m/s with stops: alerts as before the latch; 7 m/s: none; 3 s at 12 m/s, then 5 m/s past a place: an alert. |
| `cycle-descent` | 12 m/s for 60 s, then 5 m/s past a place 40 s later: none (latched); past another 340 s after the descent: an alert. A second part: another descent, then 7 m/s for 19 minutes and a climb at 3.5 m/s past a place 21 minutes after the descent: an alert (the hold is started again for a quarter of an hour only). |
| `vehicles-allowed` | `includeVehicles: true`: the latch changes nothing; alerts at 13 m/s, at a stop and on foot at once. |

The thirteen driving traces (policy version 2, the latch in its fourth version) are written by `gen/driving.mjs`, which
works out the smoothed speed, the window, the walk judged whole, the five minutes and their quarter-hour limit itself
(not by running an engine) to write each expected decision, works each trace out again with the speed gate alone (and
`cycle-descent` with the hold started again without limit, as third built), and refuses to write a trace that does not
prove its row, or in which a smoothed speed comes within 0.05 m/s of 6, a net speed within 0.05 m/s of 11 (or, while
driving, of 6), a walk's net speed or a step's own speed within 0.05 m/s of 3, a walk within 0.5 m of 80 m, or a look
within 0.5 s of the quarter of an hour. Four of them have fixes with no stated speed (`driving-outlier`,
`driving-gap-fast`, `driving-pull-away` and the third part of `driving-walk-wobble`), and `driving-walk-wobble` walks as a
phone reports a walk, its positions to 1e-7 degree.

## 5. What the native side reads

### 5.1 Needs from data.md (fields, not layout)

Points file (the file the data build writes and the app ships; read by `PointsFile`):

| Needed | Why |
|---|---|
| Magic and format version, in the first bytes | Refuse unknown files (`DATA_UNSUPPORTED`). |
| Record count and a size that can be checked against the file length | Truncation check. |
| `data_version` string and `content_hash` (the same values as the places database `meta` and the manifest) | `DATA_MISMATCH` when the two files differ. |
| Per record: `lat5` and `lon5` (int32, degrees x 1e5), `layer` index (same numbering as `layers.idx`), `tier` (1 or 2), `access` (0 to 3), `approx` (bit), `n` (the places table's `n`) | Eligibility, radius, distance, and the join to the database. |
| A way to read all records in a lat/lon box without scanning the whole file: records ordered by a grid cell and a cell directory, or any layout with the same cost (a box of 700 m by 700 m must touch at most a few hundred records, a box of 6 km by 6 km at most about 10,000) | Section 4.7 and step 11. |
| Everything little-endian, no padding surprises, and a golden file with a JSON of expected records and expected box queries | `PointsReaderGoldenTest`. |

Places database (opened read-only by `PlacesDb`; names as in DATA section 6 and renamed here only if data.md renames them, in which case only `PlacesDb.kt` changes):

```sql
SELECT key, value FROM meta WHERE key IN ('schema_version','data_version','content_hash','photo_base');
PRAGMA application_id;  PRAGMA user_version;                                   -- 0x49524B53, schema version
SELECT idx, key, name, curated FROM layers;
SELECT id, name, kind, layer, lat5, lon5 FROM places WHERE n = ?;
SELECT n FROM places WHERE id IN (?, ...);                                     -- batches of at most 500
SELECT src, page, licence, artist FROM photos WHERE n = ? AND pos = 0;
```

Requirements on the file, stated to data.md: it must be openable read-only by Android's own SQLite 3.x with no extension
and no WAL (journal mode in the file header is rollback, not WAL, so a read-only open creates no side files); `places.n`
and `points.n` must be the same number in one data version; `photos.licence` and `photos.artist` must already be the
cleaned text the app shows (BUG-023), and `artist` never empty. `meta.photo_base` is the address a relative photo
`src` resolves against.

### 5.2 How the plugin learns the active files and the settings

- Files: `setDataFiles({ pointsPath, placesDbPath, dataVersion, contentHash })`. The plugin accepts only absolute paths
  whose canonical form lies inside `context.filesDir` or `context.noBackupFilesDir`; anything else is `BAD_ARGUMENT`. On
  success it stores `points_path`, `places_path`, `data_version`, `content_hash` in `meta`. A service started later,
  with no page, reads them from there.
- Settings: `configure` stores the whole `AlertSettings` as JSON in `meta.settings_json`, and `disclosure_version`,
  `user_agent`.
- Marks: `setMarks` writes the `marks` table (section 10) and the in-memory `Marks`.

### 5.3 Loading

`AlertRuntime.ensureLoaded()` on the engine thread: read `meta`; open the points file into memory; open the database;
check magic, version, `application_id`, `user_version` in `Policy.supportedSchemaVersions` and points
`supportedPointsFormats` (both `[1]` for now); compare `content_hash` and `data_version` of the two files and the stored
values; map `layerKeys` to indexes; resolve marks ids to `n` (`nOfIds`, batches of 500); build the engine. Time budget:
under 300 ms on the emulator for 120,000 places. Any failure sets `explore_state = paused` with reason `data_missing`
and logs `diag('data_<code>')` (a code, never a path).

### 5.4 While the data is being updated

| Moment | What the plugin does |
|---|---|
| Download and verification in the app | Nothing. The native side keeps using the old files, which the app must not touch. |
| `setDataFiles` with the new files | On the engine thread: open and verify the new files fully (the checks of 5.3, plus one test fix: look up the first record's `n` in the database); then, between two fixes, swap the index and directory, re-resolve marks by id, clear the caches and streaks (state keyed by id survives), write `meta`, close the old handles. If any check fails, reject (`DATA_MISMATCH` or `DATA_UNSUPPORTED` or `DATA_NOT_READY`) and keep the old data. |
| Old files | Deleted by the app only after `setDataFiles` resolves. Even if deleted early, the plugin holds the points in memory and the database open, so a running service is unaffected until its next start (D-ALERT-18). |
| New files and no running service | The same call; nothing else to do. |
| App never calls `setDataFiles` after an update (a bug) | The service keeps the old data. Stale but safe; the page shows `status.dataVersion`. |
| A service restarts and `meta` paths no longer exist | `data_missing` pause; the attention notification says to open the app. |

## 6. Notifications

### 6.1 Channels

Channel settings are fixed once created, so ids carry a version. All five are created at plugin load and at service start
(idempotent). Names are what the person sees in the system's settings.

| Key | Id | Name | Importance | Behaviour | Used for |
|---|---|---|---|---|---|
| `status` | `explore_status_v1` | Exploring (running notice) | LOW | silent, no vibration, no badge | the ongoing service notification |
| `buzz` | `nearby_buzz_v1` | Places near you | HIGH | vibration `[0,250,120,250,120,450]`, no sound, no lights, no badge | alerts when `buzz` setting is `vibrate` |
| `sound` | `nearby_sound_v1` | Places near you, with sound | HIGH | default notification sound plus the same vibration | `sound` setting |
| `quiet` | `nearby_quiet_v1` | Places near you, quiet | DEFAULT | no sound, no vibration | `quiet` setting; confirmations |
| `attention` | `explore_attention_v1` | Exploring stopped or needs you | DEFAULT | no sound, no vibration | resume prompt, problems |

Rules: `setShowBadge(false)` on all; `lockscreenVisibility` is not set on channels (each notification sets its own);
`setBypassDnd` is never set. A new vibration pattern means new ids `_v2` and `deleteNotificationChannel` for the old ones
at plugin load. `Channels.health(key)` returns `ok`, `silenced` (importance below the created importance, or vibration
turned off), `blocked` (importance NONE or notifications off) or `missing`. For API 24 and 25 (no channels) the factory
sets priority, vibration and sound on the notification itself with the same values.

### 6.2 Notification ids and tags

| Notification | Tag | Id |
|---|---|---|
| Ongoing service notice | none | 1 |
| Resume prompt | none | 2 |
| Problem or "stopped" | none | 3 |
| An alert | `alert-<alertId>` | 100 |
| Group summary (when two or more alerts are showing) | `nearby-summary` | 101 |
| "Marked visited" confirmation | the same tag and id as the alert it replaces | 100 |

`alertId` is eight lowercase hex characters from a secure random source. The notification for an alert, a later picture
update and the confirmation share one tag, so each replaces the previous.

### 6.3 Layouts and texts

All text is British English, no emoji, no exclamation marks. Wording of these strings is fixed here and is kept in
`res/values/strings.xml`; `Texts.kt` and `texts.ts` build the dynamic ones identically.

Distance phrase `D` for distance `m` (whole metres) and `units`:

- `m < 15`: `right here`.
- `mi`: yards = `round(m * 1.09361 / 10) * 10`, phrase `about {yards} yards`.
- `km`: `round(m / 10) * 10`, phrase `about {metres} m`.
- Compass word `C` from 4.2. The place phrase is `{D} {C}`, except `right here`, which has no compass word.

One place (kind `single`):

| Part | Content |
|---|---|
| Title | the name, cut at 60 characters with `…` |
| Text (collapsed) | `{layerName}, {D} {C}` for example `Holy wells, about 90 yards north-east` |
| Expanded text | line 1 as Text; line 2 the place's `kind` when it is not empty and differs from `layerName`; line 3 `The position is approximate, so look around.` when `approx`; line 4 `On your list.` when wanted |
| Style | `BigTextStyle`; with a picture, `BigPictureStyle` (below) |
| Time | `setWhen(detectionWallMs)`, `setShowWhen(true)` |
| Actions | `Mark visited`, `Directions`, `Not now` |

Several places (kind `cluster`):

| Part | Content |
|---|---|
| Title | `{N} places near you` (N is `total`, at least 2) |
| Text (collapsed) | N = 2: `{nameA} and {nameB}`; N >= 3: `{nameA} and {N-1} more` (A is the lead) |
| Lines | up to 5: `{name}, {layerName}, {D} {C}`, each cut at 80 characters |
| More | `+{N-5} more` as the summary text when N > 5 |
| Style | `InboxStyle`, no picture |
| Actions | `Not now` |

Picture layout (single place, a picture fetched): `BigPictureStyle().bigPicture(bitmap).bigLargeIcon(null)`, no
`setLargeIcon` at all (D-ALERT-10); `setSummaryText("{layerName}, {D} {C}. {credit}")` where `credit` is
`Photo: {artist}, {licence}, via {Geograph|Wikimedia Commons}` ("Geograph" when the photo's `page` host ends in
`geograph.org.uk`, else "Wikimedia Commons"). The same credit, shortened by `Credit.fit` to at most 60 characters by
cutting the artist and adding `…` (the licence is never cut), is drawn on a 36 px strip (black at 60% opacity, white
text) along the bottom of the bitmap. Artist and licence text are cleaned in `Credit.clean`: tags stripped, white space
collapsed, trimmed, cut at 80 characters. If `artist` or `licence` is empty after cleaning, no picture is shown.

All alerts: `setCategory(CATEGORY_RECOMMENDATION)`, `setAutoCancel(true)`, `setTimeoutAfter(2700000)`,
`setGroup("io.github.edwh.interestingrocks.NEARBY")`, `setOnlyAlertOnce(false)` on the first post and `true` on every
update, `setSmallIcon(ic_stat_nearby)` (monochrome), `setColor(<accent from ux.md>)`,
`setAllowSystemGeneratedContextualActions(false)`, `setLocalOnly(true)`.

Lock screen: an alert, the group summary, the confirmation after Mark visited and the running notice are `VISIBILITY_PUBLIC` when they
name no place. When they do they are `VISIBILITY_PRIVATE`, with the same notification without names as the public version, so that
Android's own "hide sensitive content" holds (decision I-83).
`showNamesOnLockScreen` true: the notification as above. False: the notification itself has the title
`A place is near you` and the text `Unlock your phone to see which.`, with no style, no picture and no lines (same small
icon, same channel, same actions); the group summary has no lines (the titles are the names); the confirmation has no
name. A private notification with a public version would show the name on the lock screen unless the person had also
chosen Android's own "hide sensitive content", so the generic words are the notification itself, and the same words
show in the shade after unlocking; the name is one tap away (review 2, AN-01).

Group summary (posted once two or more alert notifications are active, removed by the system when no child remains):
`InboxStyle` with one line per active alert title (at most 5), title `{k} alerts near you`, `setGroupSummary(true)`,
`setGroupAlertBehavior(GROUP_ALERT_CHILDREN)` so the summary is silent and each new alert buzzes, small icon and
channel as for alerts (the channel in current use), no actions.

Ongoing service notice (id 1, channel `status`): title `Exploring`; text one of

| Situation | Text |
|---|---|
| no accepted fix yet | `Finding your position…` |
| N places watched | `{name}, {distance} {direction}`, the nearest of them, and on the line under it when the notice is opened `The nearest of {N} places within 1 mile` (units `mi`) or `... within 2 km` (units `km`), or `The only place within ...` (Edward, 28 December 2026, of a notice that said only "Watching 1 place": "Tell me what it is"). With names kept off the lock screen, `Watching {N} places within ...` or `Watching 1 place within ...`, and no name. `No places to watch within ...` for 0 |
| location off | `Location is off. Tap to turn it on` |
| battery saver limiting | `Battery Saver is limiting location while the screen is off` |

`setOngoing(true)`, `setOnlyAlertOnce(true)`, `setWhen(startedMs)`, `setShowWhen(true)`, `setCategory(CATEGORY_SERVICE)`,
`setForegroundServiceBehavior(FOREGROUND_SERVICE_IMMEDIATE)`, `setVisibility` as above (it names a place only while
the setting "Show place names on the lock screen" is on).
Content tap: the app (`NotificationTap.kind = 'status'`), or `ACTION_LOCATION_SOURCE_SETTINGS` when location is off.
One action `Stop` (broadcast to `ActionReceiver`). `deleteIntent`: a broadcast that sets warning
`notification_dismissed`. Updated only when its text changes and at most every 30 s.

Resume prompt (id 2, channel `attention`): title `Exploring paused`; text `{why}. Tap to resume.` where `why` is
`Your phone restarted` (`restarted`), `Interesting Rocks was updated` (`updated`) or `Exploring was stopped by the
system` (`killed`). Tap: `getForegroundService` (D-ALERT-06). No other action. `setAutoCancel(true)`; removed when exploring
starts or stops.

Problem notices (id 3, channel `attention`, tap opens the app with `NotificationTap.kind = 'problem'` and the code):

| Code | Title | Text |
|---|---|---|
| `location_off` | `Location is off` | `Turn it on to get alerts. Tap to open settings.` (tap opens the system location settings) |
| `permission_location` | `Location permission removed` | `Alerts need precise location. Tap to fix it.` |
| `data_missing` | `Map data needed` | `Open Interesting Rocks to download it, then start exploring again.` |
| `stopped_auto` | `Exploring stopped` | `The time limit you chose has passed.` |
| `notifications_blocked` and `channel_blocked` | `Alerts are switched off` | `Notifications for Interesting Rocks are turned off. Tap to fix it.` (only if the system still lets this one through; the page shows it on next open either way) |

### 6.4 Actions and PendingIntents

All `PendingIntent`s use `FLAG_IMMUTABLE | FLAG_UPDATE_CURRENT` (Android 12 rule), explicit components, a unique `data`
URI (a `PendingIntent` is matched on action, data and component, not extras), and request code 0.

| Use | Kind | Target | Action / data | Notes |
|---|---|---|---|---|
| Tap on an alert | `getActivity` | the app's `MainActivity` | `ACTION_VIEW`, data `ir-alert://tap/<alertId>`, flags `NEW_TASK | SINGLE_TOP` | The activity starts directly from the notification (no trampoline). Extra `ir.tapId = <alertId>`. |
| Mark visited | `getBroadcast` | `ActionReceiver` | `...ACTION_VISITED`, data `ir-alert://act/<alertId>/visited` | `setAuthenticationRequired(true)`, `setShowsUserInterface(false)`. |
| Directions | `getActivity` | system, `ACTION_VIEW` | data `geo:<lat>,<lon>?q=<lat>,<lon>(<name URL-encoded>)` | An activity-starting action is an activity intent, never a receiver. If `resolveActivity` finds no handler at post time, the action instead uses the tap intent with extra `ir.navigate = true` (the page opens the place with its distance and bearing view, REQ-06). |
| Not now | `getBroadcast` | `ActionReceiver` | `...ACTION_NOT_NOW`, data `ir-alert://act/<alertId>/snooze` | `setAuthenticationRequired(false)`. |
| Stop | `getBroadcast` | `ActionReceiver` | `...ACTION_STOP`, data `ir-alert://svc/stop` | Authentication not required. |
| Status dismissed | `getBroadcast` | `ActionReceiver` | `...ACTION_STATUS_DISMISSED`, data `ir-alert://svc/dismissed` | |
| Resume | `getForegroundService` | `ExploreService` | `ACTION_RESUME`, data `ir-alert://svc/resume` | |
| Fix location | `getActivity` | system | `Settings.ACTION_LOCATION_SOURCE_SETTINGS` | |

Every action looks its places up by `alertId` in the store's `alerts` table, so the URI stays short and an old
notification cannot name an arbitrary place.

### 6.5 Picture fetching

`PictureFetcher.fetch(photo, deadline)` runs on the picture pool, after the text notification has been posted.

| Rule | Value |
|---|---|
| When | Only for `kind = single`, `settings.pictures` true, a first photo row exists, credit text not empty. |
| URL | `src` if it starts with `https://`; else `photo_base` + `src` when `photo_base` exists; else no picture. |
| Hosts allowed | `upload.wikimedia.org`, `thumb.wikimedia.org`, the host of `photo_base`. In a debug build also `10.0.2.2` over `http` (for the emulator picture server). Every redirect (at most 2) is re-checked against the list, with automatic redirects off. |
| Request | `GET`, header `User-Agent: <configured userAgent>`, `Accept: image/jpeg,image/png,image/webp`. |
| Timeouts | connect 2000 ms, read 3000 ms, whole fetch 6000 ms (the call is abandoned and the connection disconnected when exceeded). |
| Size | Refuse when `Content-Length` > 2097152; stop reading and refuse when the stream passes 2097152 bytes. |
| Type | `Content-Type` must be `image/jpeg`, `image/png` or `image/webp`. |
| Decode | Read bounds first; refuse over 40 million pixels; subsample to at most 2048 px wide; centre-crop to 2:1; scale to 1024 x 512; draw the credit strip. |
| On success | Re-check the notification is still active (`getActiveNotifications`), then re-post with the same tag and id, `setOnlyAlertOnce(true)`. No sound or vibration. |
| On any failure | Do nothing; the text notification stands. `diag('picture_<code>')` records `timeout`, `size`, `type`, `host`, `decode`, `offline`. |
| Cache | None. Nothing is written to disk. |

### 6.6 The in-app route

While the app is visible and exploring is on (D-ALERT-15) the Kotlin engine's alert is delivered as
`alertShown { alertId, model }` and not posted. The row in `alerts` is still written (so the page's actions work through
the same store) and the told places are recorded as for a notification. If no listener is attached it posts the
notification (D-ALERT-15): `EventSink.alertShown` returns whether a listener heard the event, and an alert nobody heard
(the seconds between the activity resuming and the page attaching its listener, or a reload of the page) is posted as
a notification rather than lost (review 2, AN-04).

## 7. The outbox, taps and cold starts

### 7.1 Native outbox

Table `outbox` (section 10). A row is written only by `ActionReceiver` for "Mark visited" (D-ALERT-11). Row format on the
wire is `OutboxRow` (section 2.2). The `id` is a random version-4 uuid; `UNIQUE (alert_id, place_id, action)` makes a
repeated tap on the same alert a no-op.

### 7.2 What "Mark visited" does (one transaction on the engine thread)

1. Look up the alert row; if missing or not containing the place, cancel the notification and stop.
2. In one SQLite transaction: insert the outbox row (`INSERT OR IGNORE`); set the `visited` bit in `marks`.
3. Update the in-memory `Marks` (visited set by `n`).
4. Replace the notification (same tag and id) with the confirmation: title `Marked visited`, text `{name}`, channel `quiet`,
   `setSilent(true)`, `setTimeoutAfter(5000)`, no actions, tap opens the place.
5. If the page is alive, emit `outboxChanged { pending }`.

### 7.3 Draining, exactly once

At-least-once delivery plus an idempotent apply gives exactly-once effect.

1. The page calls `drainOutbox({ limit: 100 })`: rows in `seq` order with `acked = 0`, and the count remaining.
2. For each row, in one user-database transaction, the app (through the data layer) inserts the visited mark if absent,
   with `at = atMs`, source `alert`, the snapshot, and records `row.id` in the user database table
   `applied_native_outbox(id TEXT PRIMARY KEY, applied_ms INTEGER)` (needs, section 14). If `id` is already there, the
   transaction does nothing.
3. Only after the transaction commits does the page call `ackOutbox({ ids })`. The native side deletes acked rows.
4. A crash between 2 and 3 repeats the row at the next drain; step 2 then does nothing. A crash before 2 repeats it and
   step 2 applies it.
5. When the page is alive, `outboxChanged` triggers a drain at once. The page also drains at start and on every resume.
6. The data layer prunes `applied_native_outbox` rows older than 30 days.
7. Signed in, the visited mark reaches the account the way any visited mark does (data.md and api.md own that path).
8. A visit belongs to the account signed in when Mark visited was tapped (decision I-36). `configure` gives the plugin
   `markAccount` (that account's sync id) with `canMarkVisited`, the plugin keeps it only while marking is allowed and
   writes it into the row's `account` column, and `drainOutbox` returns it. The page writes the row's visit for that
   account only while that account is signed in, and only once the phone holds that account's marks (just after a change
   of account the last account's marks are still there until they are put aside: the row waits, and is applied when the
   marks are read again). Under another account, or signed out, the row is neither written nor acknowledged: it waits.
   A row with no account (written by the plugin of 0.2.1, which offered Mark visited only while signed in) is written for
   the account signed in when it is applied. A sign-in restored during stage B, after the hand-over read the sign-in
   state, is followed as soon as stage B's hand-over ends (the plugin is told, and the waiting rows applied); before this,
   such a sign-in left the rows waiting until the app next came back to the front (EM-ALERT-05, 9 December 2026).

### 7.4 Why the start-up order matters

`drainOutbox` and apply come before `setMarks({ replace })`. Otherwise the replace would send the page's marks, which do not
yet include a visit made from a notification while the app was closed. As a second guard, native `replace` keeps every
visited mark that still has an unacknowledged outbox row (it takes the union).

### 7.5 Taps: cold start and warm

- Every alert notification's `contentIntent` carries `ir-alert://tap/<alertId>`.
- `TapRouter.accept(intent)` runs in `IrAlertsPlugin.load()` (cold start: it reads `bridge.activity.intent`) and in
  `handleOnNewIntent` (warm). It ignores an intent with `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`, an intent with no tap id, and an
  alert row that is already `consumed` or older than 7 days. Otherwise it sets `tapped_ms` on the alert row.
- Warm start: if the page is alive it also emits `notificationTapped(tap)`.
- Cold start: the page calls `takeTaps()` during start-up (after the order of 7.4); it returns every row with `tapped_ms`
  set and `consumed = 0`, newest last.
- The page deduplicates by `tapId` (an in-memory set of the last 20), navigates (single place: the place card; several:
  the list of those places; `navigate` true: the card's distance and bearing view), then calls `ackTap({ tapId })`, which sets
  `consumed = 1`. A second delivery of the same intent (Recents, rotation) finds `consumed = 1` and does nothing.
- `status` and `problem` taps have fixed ids (`status`, `problem-<code>`) and no row; replays of them are harmless.
- Rows in `alerts` older than 7 days are deleted at each service start.

## 8. Permissions, location requests and failures

### 8.1 State derived by the plugin

`checkPermissions` returns, for each permission, the first rule that matches:

| Value | Rule |
|---|---|
| `granted` / `precise` | Permission held (location: `ACCESS_FINE_LOCATION`). |
| `approximate` | Only `ACCESS_COARSE_LOCATION` held. |
| `denied` | Not held, and `asked_<name>` is set in `meta`, and `shouldShowRequestPermissionRationale` is false (the system will not show the dialog again). |
| `prompt-with-rationale` | Not held, `asked_<name>` set, `shouldShowRequestPermissionRationale` true. |
| `prompt` | Not held and `asked_<name>` not set. |

`asked_<name>` is set when the plugin makes a request or ever sees the permission held. Notifications below Android 13: no
runtime permission; `granted` when `areNotificationsEnabled()`, else `denied` (the only route is the settings).
`locationServices` is `LocationManager.isLocationEnabled`. `channels` from `Channels.health`.

### 8.2 The setup state machine

The page derives one state from the inputs with the pure function `alertsSetupState(input)` in
`core/src/alerts/setup.ts` (the words and screens are in ux.md). Inputs: wanted mode, `Capabilities`, accepted disclosure
version, `PermissionStatus`, data ready, `AlertStatus`. Evaluation is in this order; the first rule that holds is the state.

| # | State | Holds when | Primary action | Plugin call | Next |
|---|---|---|---|---|---|
| 1 | `unavailable` | mode `exploring` and `backgroundService` false | none (offer `whileOpen`) | none | n/a |
| 2 | `needs_disclosure` | accepted version below 1 | show the disclosure; Continue stores the version | `configure` | 3 |
| 3 | `needs_notifications` | mode `exploring` and notifications `prompt` or `prompt-with-rationale` | the chain asks at once; refused once (rationale): one sentence and Ask again | `requestPermissions({notifications:true})` | 4, or 3b |
| 3b | `notifications_refused` | notifications `denied` | route to settings | `openSettings({target:'notifications'})`; on app resume `checkPermissions`, and the chain carries on | 3 |
| 4 | `needs_location` | location `prompt` or `prompt-with-rationale` | the chain asks at once; refused once: one sentence and Ask again | `requestPermissions({location:true})` | 5, 4a, 4b |
| 4a | `location_refused` | location `denied` | route to settings | `openSettings({target:'app'})` | 4 |
| 4b | `location_approximate` | location `approximate` | explain; route to settings | `openSettings({target:'app'})` | 4 |
| 5 | `location_services_off` | `locationServices` false | route to location settings | `openSettings({target:'location'})` | 6 |
| 5b | `channel_silenced` (warning only, does not block) | `channels.buzz` (or the chosen one) is `silenced` or `blocked` | explain; route | `openSettings({target:'channel', channel})` | 6 |
| 6 | `needs_data` | no data files set | wait for the data install | none | 7 |
| 7 | `ready` | all of the above clear and status `off` | Start | `start` | 8 |
| 8 | `running` | status `running` | Stop | `stop` | 7 |
| 9 | `paused` | status `paused` | Resume (page route); for `restarted`/`updated`/`killed` without a stop by the person, opening the app resumes by itself (I-27) | `start`; for `restarted`/`updated`/`killed` the notification route also works | 8 |

Rules: for mode `whileOpen` rules 3 and 5 to 7 are skipped (no notifications, no service) and rule 2 uses the in-app
disclosure variant; rules 4, 4a and 4b apply. Location `approximate` counts as refused in both modes (fixes of that
quality never pass the 60 m gate). A refusal is "for good" when the value is `denied`: the plugin and page never call
`requestPermissions` for it; the only route is the system settings. After the person returns from settings the page calls
`checkPermissions` again on `App` resume. Any `NOTIFICATIONS_NOT_ALLOWED`, `LOCATION_*`, `DATA_NOT_READY`, `NOT_VISIBLE`
from `start` sends the page to the state it names after one `checkPermissions`.

The chain (decision I-28, `mobile/app/lib/alerts/chain.ts`): choosing a mode, Continue on the disclosure, "Turn it on" on
the first-start offer (I-27) and the card's button each run the steps of this table from the state they find, one after
another, while the app is visible: rule 2 waits for Continue, rules 3 and 4 call `requestPermissions` once each (a
second refusal in one run stops it), rule 7 calls `start`. It stops at any refused state (3b, 4a, 4b, 5), at a failed
`start`, and when the app leaves the screen; it waits at rule 6 and carries on when the places are ready. After the card
opened the settings (3b, 4a, 4b, 5), coming back carries on. At stage B and on every return to the app, rule 9 with
`restarted`, `updated` or `killed` and the app visible calls `start` (I-27), whatever `lastExit` says (decision I-34):
only Stop, pressed in the app or on the lasting notice, is the person stopping it, and after Stop the plugin says `off`.
A force stop, a swipe from the recent apps that ends the process, a kill by the phone, a restart or an update all leave
`explore_enabled` at 1 and the status at `paused`, so the next opening resumes without a question when the permissions
are still there. Nothing ever starts it with the app closed. The time limit (`stopped_auto`, `explore_enabled` 0) is
read as the person's own choice, made in advance, and is not resumed on opening (decided by the fixer, 9 December: I-34
names only kills, restarts and updates as resumable, and resuming after the limit would defeat the setting).

### 8.3 Location request parameters

- Fused (`FusedLocationSource`): `LocationRequest.Builder(priority, intervalMs).setMinUpdateIntervalMillis(intervalMs / 2)
  .setMinUpdateDistanceMeters(minDistM).setMaxUpdateDelayMillis(maxDelayMs).setWaitForAccurateLocation(false)`; priorities
  `PRIORITY_HIGH_ACCURACY` for `high` and `PRIORITY_BALANCED_POWER_ACCURACY` for `balanced`; delivered on the engine thread's
  looper. `onLocationAvailability` feeds the location-off warning.
- Framework (`FrameworkLocationSource`, no Play services): `LocationManager.requestLocationUpdates(provider, intervalMs,
  minDistM, listener, looper)`. `high`: `GPS_PROVIDER` and `NETWORK_PROVIDER`. `balanced`: `NETWORK_PROVIDER` if available,
  else `GPS_PROVIDER`. A plan change removes and re-adds the listeners.
- A `Location` becomes a `Fix`: `elapsedMs = location.elapsedRealtimeNanos / 1_000_000`, `wallMs = System.currentTimeMillis()`,
  `accuracyM = hasAccuracy ? accuracy : null`, `speedMps = hasSpeed ? speed : null`, `utcOffsetMin = TimeZone.getDefault().getOffset(wallMs) / 60000`.
- Mock locations are accepted (the emulator's `geo fix` arrives as an ordinary fix).
- Start: `startPlan` gives one level-1 plan and starts the silence clock; then `Plan.next` after every accepted fix and
  after every fix over the 60 m gate with a known accuracy and newer than the last accepted fix (section 4.4 step 2),
  and `onSilence` at the time `silenceDueMs` names when no position comes (section 4.7 rule 6). The controller keeps
  one timer for that, set again after each position and each silence step, never sooner than 1 s, taken down by a stop
  or a pause.
- The silence timer (`WakeTimer`, decision I-35; review 3, FA-02) is an alarm, not a `Handler` delay: a `Handler` counts
  on the clock that stops while the phone is in deep sleep, and the rule matters most when no position comes, which is
  exactly when nothing else wakes the app, so with the screen off the 60 s wait and the 2-minute burst could each last
  as long as the phone slept. `AlarmWakeTimer` asks `AlarmManager.setAndAllowWhileIdle(ELAPSED_REALTIME_WAKEUP, now +
  delay, …)`: the elapsed clock counts deep sleep, the `_WAKEUP` type wakes the phone, and the allow-while-idle kind
  may go off in Doze. It is inexact and needs no permission; no exact alarm (`SCHEDULE_EXACT_ALARM` or
  `USE_EXACT_ALARM`, which would need their own declaration to Google and, from Android 14, the person's consent) and
  no wake lock held through the wait. The alarm is a broadcast to the plugin's own `ActionReceiver` (not exported,
  action `ACTION_SILENCE` with the wait's token); `goAsync` keeps the phone awake only while the engine thread runs the
  silence step, and a token that is no longer the wait set (a stop, a later position) does nothing. The time asked is
  set again only when it changes, so positions every 5 s do not each call the alarm manager.
- What delay this can add. An inexact alarm is never early but may be late: Android batches it with other alarms, and
  documents for the allow-while-idle kind that it dispatches them "not more than about every minute" in normal use and,
  in low-power idle modes, at spacings "significantly longer, such as 15 minutes". So with the phone idle (screen off,
  lying still) the 60 s wait or the 2-minute burst can run several minutes over, up to about 15. The plan tolerates it:
  a late call acts at the time it comes and every wait after it counts from then, so lateness never makes the next
  call early and never changes the doubling (rule 6); a coarse position that the plan otherwise ignores does what the
  silence rule had due by its time (rule 7b), so while such positions come a burst ends on time with or without the
  alarm. A walker is not lying still, so the phone is rarely in deep Doze; light idle still batches alarms. The
  emulator never deep-sleeps on its own, so only a real phone shows the real figures; `adb shell dumpsys deviceidle
  force-idle` forces the idle state on the emulator, and EM-ALERT-15 does that (E-28 in 12.4): on 10 December 2026, on
  the 0.3.0 code with the screen off, unplugged and forced idle, no position coming, the alarm (`ELAPSED_WAKEUP`,
  flags 0x20, allow while idle, a window of about 45 s) made the 60 s step 43 s late, the next wait's burst 20 s late,
  and ended that burst 90 s late (210 s of high accuracy in all): late, never not. `SilenceAlarmTest` (RB-ALARM-01
  to 05) holds what is asked of the alarm manager.
- A process killed while an alarm is set may be started once by that alarm; the receiver finds no wait set and does
  nothing. The 15-minute tick of the auto-stop and the 60-minute location-off pause stay on the `Handler` (the
  auto-stop is also checked on each position, and a late pause costs nothing while location is off).

### 8.4 Failure-mode table

| Situation | Detection | Behaviour | Test |
|---|---|---|---|
| Location services off | `isLocationEnabled`, `onLocationAvailability(false)`, `MODE_CHANGED_ACTION` | Warning `location_off`; status text; attention notice; pause after 60 min | E-13, `ServiceTest.locationOff` |
| Location permission revoked | process end; `SecurityException` on request; step 2 of start | Pause `permission_location`; attention notice | E-11 |
| Only approximate location | `checkPermissions` | `start` rejects `LOCATION_NOT_PRECISE` | E-08, component |
| No position from a balanced request (no Wi-Fi or signal, location accuracy off, the emulator) | no position for the request's interval plus its delay | High accuracy for up to 2 minutes, then the ordinary plan (4.7 rule 6) | traces `silence-walk`, `silence-drawer`, `RB-SVC-48`, `RB-SVC-49`, EM-ALERT-12 |
| Notifications blocked at start | `areNotificationsEnabled` | `start` rejects `NOTIFICATIONS_NOT_ALLOWED` | E-07 |
| Notifications blocked while running | check at each alert and status update | Pause `notifications_blocked` (D-ALERT-22) | E-12 |
| Channel blocked | `Channels.health` | Pause `channel_blocked`; the page can offer another sound setting | `NotifierTest` |
| Channel silenced | `Channels.health` | Alerts still posted; page shows a warning | `ChannelsTest` |
| Ongoing notice dismissed (Android 14+) | `deleteIntent` | Warning; re-post on next text change | E-15 |
| Stopped from the active-apps list, or force-stopped | `ApplicationExitInfo.REASON_USER_REQUESTED` on next start | `lastExit` reported; paused `killed`, `explore_enabled` stays 1, and opening the app resumes it (I-34) | E-11b, `RB-SVC-42`, `RB-SVC-50`, EM-ALERT-10 |
| Phone maker kills the service | heartbeat older than 5 minutes while `running` | `lastExit`; page may link to battery settings | `StatusTest` |
| System kill, sticky restart | null intent in `onStartCommand` | Section 3.5 step 1 | E-09 |
| Boot, update | `BootReceiver` | Resume notice | E-10 |
| No Play services | `GoogleApiAvailability` | Framework source; warning | E-16 |
| Points or database missing, corrupt or mismatched | section 5.3 | Pause `data_missing`; `start` rejects `DATA_NOT_READY`, `DATA_MISMATCH` or `DATA_UNSUPPORTED` | `RuntimeLoadTest` |
| Picture slow, large, wrong type, offline | section 6.5 | Text notification stands | `PictureFetcherTest`, E-06 |
| Notification build throws | `try/catch` around styling | Post the plain collapsed notification (title and text only) | `NotificationFactoryTest.fallback` |
| Alert row cannot be written | exception | Post nothing, do not mark told, log `diag('store_write')` | `AlertStoreTest` |
| Clock changed or time zone changed | engine reads wall time and offset per fix | Rate limit clamps (4.4 notes); quiet hours follow the new offset | trace `clock-backwards` |
| Battery Saver | `PowerManager` | Warning and status text | `StatusTest` |
| Do Not Disturb | none | The system silences; the alert still lists; the channel never bypasses DND | note only |
| Android 15 notification cool-down | none | One alert a minute and clustering keep repeats rare | note only |
| Start while app hidden | `appVisible` false | `NOT_VISIBLE` | `PluginTest` |
| `setDataFiles` path outside app folders | canonical path check | `BAD_ARGUMENT` | `PluginTest` |

## 9. The while-the-app-is-open mode

Code: `core/src/alerts/session.ts` (`WhileOpenSession`), with these ports (interfaces in `core/src/alerts/ports.ts`):

```ts
interface PositionSource { watch(opts: { minIntervalMs: number; highAccuracy: boolean },
                                 onFix: (raw: { wallMs: number; lat: number; lon: number; accuracyM: number | null; speedMps: number | null }) => void,
                                 onError: (e: { code: 'denied' | 'unavailable' | 'timeout' }) => void): () => void; }
interface StateStore { load(): Promise<PersistedEngineState>; apply(ops: StateOp[]): Promise<void>; }
interface MarksView { has(kind: 'visited' | 'wanted' | 'hidden', n: number): boolean; }
interface Clock { wallMs(): number; elapsedMs(): number; utcOffsetMin(wallMs: number): number; }
interface Buzzer { buzz(pattern: number[]): void; }
// plus PointIndex and PlaceDirectory as in section 3.2, supplied by the app's data layer.
```

Behaviour:

- Mode `whileOpen` is on when the person has switched it on and the app is visible. The app store calls
  `session.start()` on becoming visible and `session.stop()` (watch removed, volatile state kept) on becoming hidden, as the
  app plugin's `appStateChange` reports.
- The position source in the app is `@capacitor/geolocation` `watchPosition` (`enableHighAccuracy: true`, `interval` from the
  plan, `minimumUpdateInterval` half of it). In a browser it is `navigator.geolocation.watchPosition`. Both are adapters in
  `mobile/app/` that implement `PositionSource`.
- Each raw fix becomes a `Fix` with `elapsedMs = clock.elapsedMs()` at receipt (monotonic) and the other fields as in 8.3.
- The session runs the same `AlertEngine` as the trace tests, with the same `Policy` (the speed gate, accuracy gate, quiet
  hours and rate limits all apply in this mode too).
- On `status: 'alert'` the session first applies `ops` through `StateStore.apply` (on Android that is the plugin store,
  D-ALERT-13), then calls `onAlert(model)` (the in-app card, ux.md) and `buzzer.buzz(buzzPattern)` unless `settings.buzz`
  is `quiet`.
- The card shows the model's title, text, the lines or expanded text, and, online, the lead place's first photo through the
  page's normal image loading with the same credit line as the place card (never without it). Its buttons are the same three
  as the notification: Mark visited (the app's own visited path, which also calls `setMarks`), Directions (opens the place's
  navigate view), Not now (`StateStore.apply([rearm...])` from `engine.onAction`). A card replaces an earlier card; there is
  never more than one.
- Quiet hours and `buzz: 'quiet'` give the card but no buzz; quiet hours give neither (the engine returns no alert).
- Mode switching: switching to `exploring` stops the session; switching back to `whileOpen` after exploring starts it. The
  page reads `AlertStatus.state` so both never run (D-ALERT-01).
- Permission: location only (no notification permission). Refusals follow rule 4, 4a and 4b of 8.2.

## 10. The native store: `ir-alerts.db`

Created by `AlertStore` (`SQLiteOpenHelper`, `user_version = 2`, `enableWriteAheadLogging()`), in the app's database
folder, excluded from backup. Migrations are forward-only numbered steps; version 1 is:

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
-- keys: settings_json, disclosure_version, user_agent, points_path, places_path, data_version, content_hash,
--       explore_enabled ('0'|'1'), explore_state ('off'|'running'|'paused'), explore_paused_reason, explore_started_ms,
--       last_fix_ms, last_alert_ms, exit_seen_ms, asked_notifications, asked_location, last_prune_ms

CREATE TABLE fired(
  place_id  TEXT PRIMARY KEY,
  fired_ms  INTEGER NOT NULL, rearm_ms INTEGER NOT NULL, left INTEGER NOT NULL DEFAULT 0,
  lat5 INTEGER NOT NULL, lon5 INTEGER NOT NULL, radius_m INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE alert_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL);

CREATE TABLE marks(place_id TEXT PRIMARY KEY, bits INTEGER NOT NULL) WITHOUT ROWID;   -- 1 visited, 2 wanted, 4 hidden

CREATE TABLE alerts(
  alert_id   TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('single','cluster')),
  place_ids  TEXT NOT NULL,                       -- JSON array, lead first
  created_ms INTEGER NOT NULL,
  tapped_ms  INTEGER,
  consumed   INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE outbox(
  seq       INTEGER PRIMARY KEY AUTOINCREMENT,
  id        TEXT NOT NULL UNIQUE,
  alert_id  TEXT NOT NULL, place_id TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('visited')),
  at_ms     INTEGER NOT NULL,
  snapshot  TEXT,                                  -- JSON {"name","layerKey","lat5","lon5"} or NULL
  acked     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (alert_id, place_id, action)
);

CREATE TABLE diag(seq INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL, code TEXT NOT NULL, detail TEXT NOT NULL);
-- ring of 200 rows; never holds coordinates, place ids or paths
```

Version 2 (0.2.2, decision I-36): `ALTER TABLE outbox ADD COLUMN account TEXT` (the sync id of the account a visit was
marked for, 7.3 step 8; NULL on rows written by version 1). The meta key `mark_account` holds what `configure` last named.

Store operations, each one transaction: `applyOps(ops)` (the `StateOp` semantics of `StateOps.kt`), `setMarks(update)`,
`recordAlert(model, alertId)`, `visit(alertId, placeId, snapshot)`, `drain(limit)`, `ack(ids)`, `markTapped(alertId)`,
`consumeTap(tapId)`, `clearHistory()` (empties `fired`, `alert_log`, `alerts`, `diag`; leaves `marks`, `outbox`, `meta`).

## 11. Debug-only hooks

Present only where `DebugBuild.ENABLED` is true: the `debug` source set (a `DebugBuild.kt` with `const val ENABLED = true`,
the `DebugReceiver`, `DebugHooks`, and the debug manifest entry). The `release` source set has a `DebugBuild.kt` with
`ENABLED = false` and an empty `DebugHooks` object; nothing in `main` refers to the receiver by name.

Receiver: `<package>/io.github.edwh.interestingrocks.alerts.debug.DebugReceiver`, exported, protected by `android.permission.DUMP`
(held by the shell, not by apps). Actions (prefix `io.github.edwh.interestingrocks.alerts.debug.`):

| Action | Extras | Effect |
|---|---|---|
| `INJECT_FIX` | `lat` (double), `lon`, `acc` (float, default 10), `speed` (float, optional), `elapsed` (long ms, optional), `wall` (long ms, optional) | Hands one `Fix` to the engine exactly as a location callback would (same thread, same code), whether or not the service runs. Optional values default to the real clocks plus the debug clock offset. |
| `DUMP_STATE` | none | Writes `files/debug/state.json` (readable with `run-as`): `meta`, `fired`, `alert_log`, `marks` counts, `outbox`, `alerts`, the engine's volatile state, the current plan, `diag`. No secrets exist to hide. |
| `SET_CLOCK` | `offset_ms` (long) | Adds an offset to every wall time the platform reads (to test 14-day and 24-hour rules and quiet hours without waiting). |
| `RESET` | none | `clearHistory()`, empties `marks`, `outbox`, `explore_*`. |
| `PLAN_LOG` | `on` (boolean) | Logs each plan change to logcat tag `IrAlertsPlan`. |

Debug launch extras on `MainActivity`, handled by the plugin's `handleOnResume` in the debug set only:
`ir_debug_settings` (a JSON `AlertSettings`, applied like `configure`) and `ir_debug_autostart` (boolean: calls the same
`start()` the page would, while the activity is visible). Cleartext: the debug app manifest sets
`usesCleartextTraffic="true"` (needs, section 14).

Release proofs: `ReleaseVariantHasNoDebugHooksTest` (run with `:ir-alerts:testReleaseUnitTest`) asserts
`DebugBuild.ENABLED == false` and that `Class.forName("...debug.DebugReceiver")` throws `ClassNotFoundException`; the
merged-manifest check (3.6) fails on `DebugReceiver`.

## 12. Tests

Levels are those of the brief. Names are exact; the harness (`make verify`) wiring is testing.md's.

### 12.1 Core unit (Vitest, `core/test/`)

| Test file | Proves |
|---|---|
| `alerts-fixtures.test.ts` | Every `traces/*.json` through the TypeScript engine, one test per file. |
| `alerts-fixture-margin.test.ts` | The margin rule of 4.9 holds for every trace. |
| `alerts-policy.test.ts` | `policy.ts` equals `policy.json`; `policyVersion` equals every trace's. |
| `alerts-geo.test.ts` | Distance, bearing, compass, box conversions against a table of goldens, including the poles of the data range (49.8 and 61 degrees) and a longitude of `-5e-05`. |
| `alerts-texts.test.ts` | Distance phrases, rounding, `right here`, units, titles, cluster lines, `+N more`, lock-screen public text, status texts. |
| `alerts-credit.test.ts` | `Credit.clean` and `Credit.fit`: tags, white space, 80-character cut, licence never cut, empty artist gives no credit. |
| `alerts-plan.test.ts` | Each level, the interval cap, hysteresis, stationary, cache rules. |
| `alerts-stateops.test.ts` | `fire`, `left`, `rearm`, `forget`, `log`, `pruneLog` semantics, ordering, idempotence. |
| `alerts-setup.test.ts` | `alertsSetupState` for every row of 8.2 and the order of rules. |
| `alerts-session.test.ts` | `WhileOpenSession` with fake ports: start, stop on hidden, state kept, alert applies ops before `onAlert`, buzz only when allowed, one card at a time. |
| `alerts-web-store.test.ts` | The browser state store (`localStorage`) applies ops like the native store. |
| `alerts-random-walk.test.ts` | Property test with a seeded generator (steps of 1 to 120 s, gaps of 2 to 12 minutes, about 30% of fixes with no stated speed; the driving latch begins, and ends by a walk and by the five minutes, in each walk; its digest holds the Kotlin engine to the same decisions): over 20,000 random fixes in dense and sparse places, no told place is told again before its re-arm, never more than 6 alerts in any 60 minutes, never within 60 s of the last, never in quiet hours, never for hidden, visited (when `onlyUnvisited`) or gone places. |

### 12.2 JVM (JUnit 4, `android/src/test/kotlin/.../engine/`)

`FixtureTraceTest` (one case per trace file, same loader rules as the TypeScript one), `PolicyConstantsTest`,
`NoAndroidImportsTest` (scans `engine/` sources for `import android.`, `androidx.`, `com.getcapacitor`, `com.google.android`),
`GeoTest`, `RadiusTest`, `EligibilityTest`, `AccuracyGateTest`, `ConfirmationTest`, `JumpGateTest`, `SpeedGateTest`,
`CooldownTest`, `RearmTest`, `SnoozeTest`, `RateLimitTest`, `QuietHoursTest`, `ClusterRankTest`, `PlanTest`, `TextsTest`,
`CreditTest`, `StateOpsTest`, `MarksResolverTest` (ids to `n`, unknown ids ignored, replace keeps unacked visited),
`AutoStopTest`, `PointsReaderGoldenTest` (data.md's golden points file and its expected records and box results; truncated,
bad-magic, unknown-version and out-of-range-layer files are refused), `PictureFetcherTest` (JDK `HttpServer`: ok, over the
byte cap by header, over the cap by stream, wrong type, slow connect, slow read, total deadline, redirect to a forbidden host,
redirect loop, http refused in release), `RandomWalkPropertyTest` (same as the TypeScript one, with the same seeded
sequence generator ported), `ReleaseVariantHasNoDebugHooksTest` (release variant only).

### 12.3 Robolectric (`android/src/test/kotlin/.../platform/`, SDK 34, 35 and 36)

Kept to what plain JUnit cannot reach: `NotificationFactoryTest` (single, single with picture, cluster, lock-screen public
version, action count and flags, immutable and unique data URIs, authentication required on Mark visited only, group,
timeout, channel per setting, API 24 fallback, `fallback` when styling throws, no `setLargeIcon` ever), `ChannelsTest` (ids,
importance, vibration, `_v1` migration, health), `AlertStoreTest` (migration, ops, outbox unique key, drain and ack,
`clearHistory`, backup exclusion file), `ActionReceiverTest` (visited, not now, stop, status dismissed, missing alert,
repeated tap), `BootReceiverTest` (resume notice only when `explore_enabled`, never starts the service), `ExploreServiceTest`
(fake `LocationSource`: start order, plan applied, `startForeground` refused gives the resume notice, null-intent restart,
permission and data pauses), `TapRouterTest` (cold, warm, replay from history, consumed, expired), `PluginTest` (rejection
codes, `NOT_VISIBLE`, path check, argument validation, method list equals `definitions.ts`), `CreditStripTest` (bitmap
drawn, credit present), `RuntimeLoadTest` (missing, corrupt and mismatched data files), `StatusTest` (status text, battery saver, heartbeat and `lastExit`), `NotifierTest` (blocked and silenced channels, picture update only while the notification is active), `FrameworkLocationSourceTest` (providers by plan, used when Play services are absent), `ServiceTest` (location-off warning and 60-minute pause), `SilenceAlarmTest` (the silence timer is an inexact wake-up alarm on the elapsed clock, allowed while idle; a late one acts when it comes; a stale or stopped one does nothing).

### 12.4 Emulator (`scripts/app/emulator/`, device `emulator-5580`, harness by testing.md)

Setup common to all: debug APK installed; the fixture dataset is the shipped snapshot (needs, section 14); permissions
granted with `pm grant` (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`); the app started once so
`setDataFiles` has run (`DUMP_STATE` shows `data_version`); a picture server `scripts/app/emulator/pic-server.mjs` on port
7440 serving `/ok.jpg` (a 1200 x 800 JPEG of about 150 KB), `/big.jpg` (3 MB), `/slow.jpg` (answers after 10 s), `/wrong.txt`;
settings applied with `ir_debug_settings`; exploring started with `ir_debug_autostart`. Places used are the fixture
dataset's `ir-test-*` places (section 14); positions come from the walks `core/fixtures/alerts/walks/*.walk.json`, generated
by `scripts/app/gen-alert-walks.mjs` from the fixture database (an approach from 150 m south along a meridian at 1.4 m/s,
one fix per second, then 30 s standing). A walk is played with `adb -s emulator-5580 emu geo fix <lon> <lat> <alt>` (longitude first;
each fix sent twice with an altitude, TC problem 7) by `scripts/app/emulator/play-walk.sh`. Assertions read
`adb shell dumpsys notification --noredact` for the package: `channel`, tag, `android.title`, `android.text`,
`android.bigText`, `android.summaryText`, presence of `android.picture`, actions (titles, count), `group`, the channel's
`mVibrationPattern` and `mImportance`; `dumpsys activity services` (foreground, type `location`); `dumpsys location`
(request priority and interval); `DUMP_STATE`.

| Id | Scenario | Assertions |
|---|---|---|
| E-01 | Start exploring from the debug extras. | Service foreground, type `location`; ongoing notice id 1 on `explore_status_v1` with action `Stop`; `dumpsys location` shows a balanced request near 20 s. |
| E-02 | Press Stop (tap the notice's action through `cmd notification` / `input` on the shade or `am broadcast` of the action intent). | Service gone, notice gone, `explore_enabled = 0`. |
| E-03 | Walk to `ir-test-a` (well, photo `/ok.jpg`) with `buzz` setting `vibrate`. | One notification tag `alert-*` on `nearby_buzz_v1` with title the place name, text `Test wells, about N yards south` pattern; within 8 s `android.picture` present and `android.summaryText` containing `Photo:`; actions Mark visited, Directions, Not now; the request level 0 near the place. |
| E-04 | Stand in the radius for 30 s, leave, return within the hour. | No second notification (told once). |
| E-05 | Walk towards `ir-test-a` and `ir-test-b` (44 m apart). | One notification, title `2 places near you`, two lines, only action Not now, no picture. |
| E-06 | Pictures: `ir-test-c` (`/big.jpg`), `ir-test-e` (`/slow.jpg`), offline (`svc wifi disable`, `svc data disable`). | Text notification posted at once each time; no `android.picture`; no crash; diag codes `size`, `timeout`, `offline`. |
| E-07 | Revoke `POST_NOTIFICATIONS`, then start. | Start refused; the debug autostart reports `NOTIFICATIONS_NOT_ALLOWED` in `DUMP_STATE.diag`. |
| E-08 | Grant only coarse location, then start. | Refused with `LOCATION_NOT_PRECISE`. |
| E-09 | `run-as <pkg> kill -9 <pid>` while running. | Record: either service running again or resume notice present; both pass, the result is written to the run log, and the notice case also checks `explore_enabled = 1`. |
| E-10 | `adb reboot`, then wait for boot; then tap the resume notice (`uiautomator` on the shade). | Resume notice on `explore_attention_v1` after boot and no service; after the tap the service is foreground again with type `location`. Also `am broadcast -a android.intent.action.MY_PACKAGE_REPLACED` path for `updated`. |
| E-11 | `pm revoke` location while running. | Service stopped or paused; attention notice `permission_location`; next app start `getStatus` shows paused with that reason. |
| E-11b | `cmd activity stop-app <pkg>` (the active-apps Stop). | Service gone and nothing restarts it with the app closed; on next start `lastExit.reason = user_requested`, `explore_enabled = 1`, and the visible app starts exploring again with no question (I-34). |
| E-12 | `cmd notification set_notifications_enabled_for_package <pkg> <uid> false` while running, then walk into a place. | Service pauses with `notifications_blocked`; place not marked told. |
| E-13 | `settings put secure location_mode 0`, wait 30 s, then 3. | Notice text `Location is off...`; attention notice; cleared when restored. |
| E-14 | `input keyevent KEYCODE_APP_SWITCH` and swipe the app away. | Service still foreground; a walk past `ir-test-a` still alerts. |
| E-15 | Swipe the ongoing notice away (Android 16 image). | Service still running; notice returns after the next text change. |
| E-16 | Boot a second AVD without Google APIs if the machine has one; otherwise the Robolectric `FrameworkLocationSourceTest` stands in and this scenario reports SKIPPED. | Framework source in use; alert delivered. |
| E-17 | Mark visited: tap the action (`uiautomator` or `cmd notification` action intent) after E-03. | Notification replaced by `Marked visited`, gone after 5 s; `DUMP_STATE.outbox` has one row; the visited bit set; walking past again gives nothing. |
| E-18 | Not now on E-03's alert; set clock +25 h with `SET_CLOCK`; walk away 400 m and back. | Told again after the shift, not before. |
| E-19 | Tap the alert body: cold (`am force-stop`, then tap) and warm; then reopen from Recents. | Page (checked by a screenshot and a `DUMP_STATE` `consumed = 1`) opens the right place once; Recents does not reopen it (T17 of the reference notes). |
| E-20 | `INJECT_FIX` sequences: 10 m/s across `ir-test-a` (speed gate), 61 m accuracy, a 400 m jump. | No alerts. Then the same with 1.4 m/s: one alert. |
| E-21 | Quiet hours: `SET_CLOCK` to 23:00 local, walk. | No alert; at 07:30 local an alert. |
| E-22 | Rate limits with `INJECT_FIX`: seven separate places in an hour (needs seven fixture places in a row; if fewer exist the test uses `policy` overrides in debug settings). | Sixth alert posted, seventh waits. |
| E-23 | Data swap while running: push a second fixture database and call `setDataFiles` through the debug autostart extras `ir_debug_data` (paths). | Service keeps running; told places stay told; new places alert. |
| E-24 | Cleanup. | The notification list is empty, the service is stopped, `adb forward`/ports unchanged. |
| E-25 (EM-ALERT-12, `em-alert-silence.mjs`) | No position from a balanced request (4.7 rule 6): the debug hook PRIORITY off, the permission granted before the app starts (so the map's own watch runs, and must stop behind the home screen; until 0.2.2 it did not, and the scenario granted the permission late), the phone parked at the start with the map listening, exploring started 900 m from a lone holy well, real positions sent at 2 m/s, nothing touched. | No position while the request is balanced; high accuracy asked for after about 60 s of silence, balanced again after a burst's positions show the well far; the alert inside the well's 100 m before it is reached. On the build before the rule the plan went to balanced at 769 m and no position or alert came for the rest of the walk; with the rule, told at 93 m. |
| E-26 (EM-ALERT-13, `em-alert-background.mjs`) | Position only while the app is on screen (section 4; `mobile/app/lib/position/onScreen.ts`): location allowed before the start, so the map's own watch starts (I-26); Locate; exploring started; the app sent behind the home screen for 30 s; then brought back and a new position sent. | `dumpsys location`: behind the home screen no listener of the app's own (the web side's), only Play services' request made for the app (the plugin's); exploring still running. Back on screen the map's request is there again and the new position reaches the map within 10 s. Before the fix the map's high-accuracy registration stayed behind the home screen. |
| E-27 (EM-ALERT-14, `em-alert-coarse.mjs`, 17 minutes, only with `--long` or `--only`) | Coarse positions from one spot (4.7 rule 7, trace `coarse-drawer`; review 3, FA-01 and FA-02): one real precise position 289 m south of a lone holy well through the emulator's GPS, then Android's test provider in place of GPS with no position (high accuracy finds nothing, as indoors), one 80 m position through it, and for 15 minutes only 80 m positions a few metres apart through `INJECT_FIX`, one each time the plugin's request is due; the debug hook PRIORITY off, the app behind the home screen. | The plugin's plan log (`PLAN_LOG`): high accuracy only in bursts of at most about 2 minutes, S between them, the next try at the long interval, no alert. Run on 10 December 2026 on the 0.3.0 code: bursts of 122 s and 125 s, S between them, the second try 605 s after the first burst ended, no alert: the released engine does what the trace says. A first run without the real precise position saw Play services hand the new request of S its own last position, left 70 km away by an earlier scenario 25 m from another place, which wanted level 0 again; a phone's own last position is where the phone is, so the scenario now makes it so. |
| E-28 (EM-ALERT-15, `em-alert-idle.mjs`, about 12 minutes, only with `--long` or `--only`) | The silence alarm with the phone idle (4.7 rule 6, section 8.3 above; review 3, FA-03; I-35): the phone's own last position put in the North Sea, far from any place; Android's test provider in place of GPS with no position; exploring on, the app behind the home screen, the debug hook PRIORITY off; then the screen off, `dumpsys battery unplug` and `dumpsys deviceidle force-idle` at once, and nothing touched. | `dumpsys alarm`: the app's `ACTION_SILENCE` alarm allows while idle. The plugin's plan log: plan changes more than 3 s apart (the alarm's, as no position comes) for the first wait, the burst after the next wait, and the burst's end, each within 16 minutes of its due time; high accuracy never beyond a burst and that lateness. Always put back: `deviceidle unforce`, `battery reset`, the screen on, the test provider removed. Run on 10 December 2026 on the 0.3.0 code: the 60 s hold step (6a) 43 s late, the burst 20 s late, its end 90 s late: the released engine's alarm goes off in idle, late but never not. |
| E-29 (EM-ALERT-16, `em-alert-drive.mjs`, the walk drive-then-walk of trips.md 6.3, about 40 minutes, only with `--long` or `--only`) | Quiet when I am driving (trips.md 6.2) through the real service, along the meridian of a lone holy well (radius 100 m). Every console position states its speed: `geo fix <lon> <lat> 10 8 <knots>`, because a console position with no velocity states 0 (see below). Every drive is 13 m/s from 1200 m south of the well (1500 m in (g)). The debug state (`DUMP_STATE`, debug build only) carries the driving latch read from the engine: `driving`, `lastFastMs`, `walkFrom`, the last fix, `speedSmooth`. (a) `driving-lights`, real clock: the drive to 50 m south of the well; 3 minutes stopped there with a fix stating 0 every 5 s through `INJECT_FIX` on the real clock (a still phone's provider delivers none); on to 300 m north and back to 50 m north; 3 minutes with no fix at all; 60 m at 2 m/s through the radius; on south at 13 m/s. (f) and (f2) `driving-park-walk` as a person walks, real clock: the drive to 50 m south, 20 s sat, then 160 m north past the well at a mean of 1.3 m/s, each second's position up to 3.5 m out from the line and its stated speed wandering between 0.8 and 2.6 m/s (two seeds); in (f) the alerts screen read through the WebView's DevTools and photographed in light and dark mode (`cmd uimode night`) before and after. (f18) The same brisk: a mean of 1.8 m/s, stated 1.3 to 2.9 m/s. (g) A slow town after a fast road: 13 m/s to 530 m south of the well, then six minutes of streets at 8 m/s with a stop of 60 s 50 m from the well every two minutes, so that the last stops come more than five minutes after the last travel above 25 mph. (c) The drive with "Quiet when I am driving" off (`includeVehicles` true). (d) `driving-lights` on an injected clock through `INJECT_FIX`, 5 s apart, no stated speed on the drive. (i) The drive to 50 m south, then on an injected clock no fix for 150 s and a first fix with no stated speed 90 m on, 40 m north of the well, then on at 13 m/s stated. Only when named in `IR_PARTS`: (e) a drive through the console with no velocity, recorded; (h) the silence alarm on a still phone with no position (real clock, up to 21 minutes). Every expectation is the design's (trips.md 6.2 in words), none a version's way of counting steps. | (a), (d), (g) and (i): no alert, and the status's `quietForSpeed` true from the drive's first fast fix to the end, at every stop. (f), (f2), (f18): `quietForSpeed` true at every look until the walker is 80 to 100 m from the engine's `walkFrom` (where the walk could begin), then told once on the shade, `quietForSpeed` false, less than five minutes after the last fast travel; in (f) the screen's line `alerts.status_driving` shown while quiet and gone after. (c): the well told, never quiet. Run on 11 December 2026 on the debug build of `quiet-driving` at 743700a (the fourth version of the rule, merged at 25225e9), 2272 s, all passed: (a) quiet 52 s into the drive (Play services delivers the far levels' positions in batches, up to 40 s late), 36 fixes stating 0 at the stop all `speed`, no fix in the second stop, no alert; (f) the walk could begin where the car stopped (the first fix after the drive, 0.1 m from it), told 80.9 m from there (82 m along the walk), 111 s after the last fast travel, the line shown and then gone; (f2) the same start, told at 83.1 m, 103 s; (f18) the same start, told at 89.2 m, 85 s (fixes stating up to 2.55 m/s); (g) quiet at all three stops, the last ending 362 s after the fast road, the last travel above 13 mph 91 to 95 s before each stop's end; (c) told at the stop 50 m from the well; (d) the latch from the second look (55 s), no alert; (i) the fix after the gap decided `speed`, the smoothed speed none, the walk's start left at the stop, no alert. Earlier, on the second version of the rule (8b40b28), a walk with a wobble was told at 123 m, at 82 m and not at all in three runs: each step at about 2 m/s started its 80 m again; (e) gave 2 fixes stating 0 in 800 m at 13 m/s and was never quiet. |

What the plugin is handed as a fix's stated speed on this emulator (found on 11 December 2026 for EM-ALERT-16): a
position sent with the console's `geo fix` reaches the GPS provider stating the velocity given as its fifth argument (in
knots), and 0 when none is given (`dumpsys location`: `vel=0.0`); Play services' fused provider, whose positions the
plugin receives, then states that speed, now and then its own estimate (stated 1.3 m/s, it passed 0.95 to 1.88; stated
0 during a drive at 15 m/s, it passed 3.0 and 0.0). So a walk through the console that gives no velocity hands the engine
a stated 0 on every fix, which never counts towards driving and holds the speed gate open. `INJECT_FIX` (the debug hook)
hands the engine exactly the `speed` extra it is given, and no stated speed when there is none (`DebugHooks.kt`).

If the emulator cannot start, every E scenario reports SKIPPED and `make verify` says SKIPPED, never PASSED.

### 12.5 App unit (Vitest in `mobile/`)

`alerts-contract.test.ts` (Kotlin `@PluginMethod` names, `definitions.ts`, `web.ts` agree), `alerts-sync.test.ts` (every settings
change, marks change and data install produces the right `configure`, `setMarks` and `setDataFiles` call, in order, and none
while the plugin is a fake `unavailable`), `alerts-outbox.test.ts` (drain, apply in one transaction, ack; a crash between apply
and ack replays and does nothing; a crash before apply replays and applies; ordering with `setMarks`), `alerts-taps.test.ts`
(dedupe, navigation targets, `ackTap`, replay), `alerts-permission-flow.test.ts` (the whole 8.2 table driven by a scripted fake
plugin, including return from settings), `alerts-whileopen-store.test.ts` (mode switching, one decider, visibility changes),
`alerts-adapters.test.ts` (the Capacitor and browser `PositionSource` adapters map errors and units).

### 12.6 Component (Vue Test Utils, happy-dom; screens by ux.md)

`AlertCard.test.ts` (single and cluster models, picture only with credit, three or one button, one card at a time),
`AlertsSetupScreens.test.ts` (one render per state of 8.2, the right primary button, "refused for good" shows the settings
route only), `AlertSettingsForm.test.ts` (changes emit `AlertSettings` exactly as in 2.2, defaults, the 13 default layers).

### 12.7 Browser end to end (Playwright, fixture database, injected position, fake plugin through `window.__IR_TEST__`)

`alerts-disclosure.spec.ts` (walks every state of 8.2 using a scripted plugin: disclosure, notifications asked then refused then
settings, location approximate, services off, ready, running), `alerts-whileopen.spec.ts` (grant geolocation, set positions
with `context.setGeolocation` and the test clock; walk past a fixture place: card with credit, buzz called once with the
pattern, no repeat, Not now, Mark visited writes visited, quiet hours, speed gate by moving fast, offline with the network
switched off), `alerts-settings.spec.ts` (changing alert layers and nearness changes what alerts, 13 defaults, persisted after
reload), `alerts-tap.spec.ts` (an injected `notificationTapped` opens the place card; a repeat does nothing).

### 12.8 Data build (Node test runner, data.md's scripts)

`points-alert-fields.test.mjs` (every record has `lat5`, `lon5`, `layer`, `tier`, `access`, `approx`, `n`; `n` equals the
database's; header hashes equal the database `meta`; a box query returns the brute-force set), `places-alert-queries.test.mjs`
(the five SQL statements of 5.1 run against the fixture database; first photo credit cleaned; `photo_base` present),
`fixture-alert-places.test.mjs` (the `ir-test-*` places of section 14 exist with the stated values).

### 12.9 Server

None. Alerts send nothing to the server.

## 13. Tests: summary of levels

Core unit 12 files; JVM 26 classes; Robolectric 14 classes; emulator E-01 to E-24; app unit 7; component 3; browser 4; data build 3;
server none.

## 14. What this section needs from the others

| From | Need |
|---|---|
| data.md | **Points file**: the fields and box-query cost of 5.1; magic and version; `data_version` and `content_hash` in its header; a golden file with expected records and box results (`core/fixtures/data/points-golden.*`). The reader class `PointsFile` is mine; the byte layout is theirs and I read it as specified there. |
| data.md | **Places database**: the statements of 5.1 work; rollback journal (not WAL) in the file header; `places.n` equals `points.n` within one data version; `layers.curated`, `meta.photo_base`, cleaned `photos.artist` and `photos.licence`, never empty `artist`. |
| data.md | **Install path**: each data version installed at a new path, never overwriting a file in use; the active paths known to the app so it can call `setDataFiles` and delete old files only after it resolves; hash check before the call. |
| data.md | **User database**: table `applied_native_outbox(id TEXT PRIMARY KEY, applied_ms INTEGER)`; one transaction that inserts the visited mark (source `alert`, `at = atMs`, snapshot) and the id; pruning at 30 days; a read of all visited, wanted and hidden (gone-reported) place ids to feed `setMarks`. |
| data.md | **Fixture dataset** with the seven `ir-test-*` places below, built into the debug APK's shipped snapshot for emulator tests, and a second small database for E-23. |
| architecture.md | Alias `@rocks/core` resolvable from `mobile/plugins/ir-alerts` for type imports; `core/src/alerts/` as the home of the engine; the app-level adapters for `PositionSource` (`@capacitor/geolocation` and the browser); the app store owning `mode`, the settings and the hand-off to `configure`; the order of start-up in 2.2; the plugin registered by `npx cap sync` from the `file:` dependency (no `MainActivity` edit needed). |
| architecture.md | A backup-rules entry that excludes `database/ir-alerts.db*` (and does not exclude the user database); the debug app manifest with `usesCleartextTraffic="true"`; the shared `userAgent` token. |
| architecture.md, testing.md | `window.__IR_TEST__` fields: `alerts.plugin` (a scripted fake of `IrAlertsPlugin`), `clock`, `position`; the merged-manifest check script; `play-walk.sh`, the shade parser, the picture server wiring, `make verify` reporting SKIPPED. |
| ux.md | Screens and words for: the disclosure (full and whileOpen variants); each state of 8.2; the alert settings (13 default layers, highlights only, wanted, nearness, buzz style, quiet hours, vehicles, lock-screen names, pictures, auto-stop, units); the in-app card; the paused and warnings display; the list of places for a cluster tap; the place card's distance and bearing view for `navigate`; the notification accent colour (a single hex value, `notificationAccent`); where the person can see `getDiagnostics` and press `clearHistory`. The notification wording of 6.3 is fixed here; ux.md may propose changes through this section. |
| api.md | Nothing. (Visited from a notification reaches the account through the normal visited sync, and sends no position.) |

Test places required in the fixture dataset (all `tier` 1 unless stated, `access` open unless stated, no `approx` unless stated):

| Id | Layer | Position | Other |
|---|---|---|---|
| `ir-test-a` | `wells` | 52.00000, -2.00000 | photo `http://10.0.2.2:7440/ok.jpg`, licence `CC BY-SA 4.0`, artist `A. Tester` |
| `ir-test-b` | `wells` | 52.00040, -2.00000 | no photo |
| `ir-test-c` | `greenman` | 52.01000, -2.00000 | `approx` true; photo `/big.jpg` |
| `ir-test-d` | `listed` | 52.02000, -2.00000 | tier 2 (off by default) |
| `ir-test-e` | `prehistoric` | 52.03000, -2.00000 | photo `/slow.jpg` |
| `ir-test-f` | `wells` | 52.04000, -2.00000 | `access` gone |
| `ir-test-g` | `rocks` | 52.05000, -2.00000 | tier 2 |

## 15. Objections to the brief

1. **"It stays on until turned off" (brief G) and a location foreground service that never ends.** Play expects a
   location service to end when its use ends (LA 4.1, S11). Designed to the brief: no automatic stop by default
   (D-ALERT-07), but a setting `autoStopHours`, a slow plan when the phone is still, a visible start time on the notice,
   and the pause path. If Play review objects, the default can become 8 hours by changing one default in
   `core/src/alerts/defaults.ts`. It does not make a requirement impossible.
2. **"No geofences" costs battery.** Sampling at 5 s near a place is more costly than a geofence would be. The plan
   table limits this to the last 300 m and the stationary level limits it elsewhere. Not an objection to the decision,
   only a measurement owed (open issue 1).

No other decision of the brief is contradicted. The research note LA 7 and 9 say the browser plugin runs the engine; this
design moves the engine into `core/` with ports (D-ALERT-14), which agrees with brief G.

## 16. Open issues

| # | Issue | Default taken |
|---|---|---|
| 1 | Battery cost on a real phone is unmeasured (LA T14). | Targets: under 3 percent an hour walking with the screen off, under 1 percent an hour still. Measure before release; tune `planLevels`. |
| 2 | Whether a sticky restart of a location service is allowed with only foreground permission. | Both outcomes handled (3.5 step 1); E-09 records which. |
| 3 | Whether `PendingIntent.getForegroundService` from the resume notice starts a location service on every Android 14 to 17 build. | Documented as exempt; E-10 checks API 36; on failure the resume notice is re-posted and `diag` records it. |
| 4 | Wikimedia original-size files up to several MB. | The 2 MiB cap refuses them; the text notification stands. If data.md adds a thumbnail address rule, `PictureFetcher` uses it with no other change. |
| 5 | Robolectric's supported SDK list. | Tests run at SDK 34, 35, 36; unsupported ones are dropped and recorded. |
| 6 | Notification accent colour and exact small-icon artwork are ux.md's. | Accent `#1f6f5c`; an interim monochrome rock glyph. |
| 7 | Whether "visited" should also be offered as a report (found it) from the notification. | No (D-ALERT-11). |
| 8 | A "pause alerts for a day" control. | Not built; "Not now" and Stop cover it. |
| 9 | The `quiet` setting uses importance DEFAULT, which still shows an icon in the status bar. | Accepted. |
| 10 | Android 17 changes not read in depth. | LA's reading stands; E scenarios run on the API 36 image only. |
| 11 | The 14-day cool-down in the `rearm` rule requires the person to leave 2x radius; a person who lives inside a radius is told once, ever. | Accepted; "Reset told places" is `clearHistory`. |

## 17. Not in this version

An always-on mode (background location, geofences, boot-time start without a tap); an iPhone build (the engine and fixtures
are language-neutral, so a Swift port can use them); alerts pushed from a server; alert pictures cached on disk; a collage
for several places; inline text replies; a "pause for a day" control; an alert for places the person has not chosen when a
photo is nearby; sharing a position with a report from a notification; widgets; wear devices; a battery-optimisation exemption
request; automatic restart after a kill without a tap (unless the emulator proves the sticky restart allowed, in which case
it is simply kept).

## 18. As built

What the builders of milestone 2 (the engines in core and Kotlin, the native plugin, the emulator proof) and the fixers
after review round 2 (9 December 2026) did differently from the sections above, and why.

**Engines (core/src/alerts, Kotlin engine).**
- The wire types stay in `core/src/ports/alerts.ts`, where milestone 1 put them, and are re-exported rather than declared
  twice. Names other areas also use carry an `Alert` prefix in `alerts/index.ts` (`AlertFix`, `AlertClock`,
  `AlertOutboxRow`).
- Plan level S is the number 4 (levels 0 to 4). `policy.json`'s `planLevels` rows carry a `belowM` edge (300, 1000,
  3000, null) so Kotlin reads the band edges from the file.
- Log entries later than the fix's wall time (the clock went back) are ignored by the minimum-gap and hourly limits.
- Details left open by the text: whole metres round half up (for ranking ties and the text); the bearing rounds half up
  mod 360; a cut text is the first n-1 characters and an ellipsis; a credit is cut hard at 80 characters with no entity
  decoding; expired entries are forgotten on the first accepted fix and then every 10 minutes or more of elapsed time;
  a non-finite wall or elapsed time is invalid.
- The 0.5 m margin rule is read as the distance from a fix's distance to the nearest half-metre point where the shown
  text changes, because whole-metre rounding is never 0.5 m from a half-metre boundary; the plan band edges keep the
  same 0.5 m.
- Tests sit beside the code (`core/src/alerts/*.test.ts`). The trace fixtures of policy version 1 are hand-written
  (the thirteen driving traces of version 2 come from `gen/driving.mjs`, 4.9) and
  emulator walks live with the emulator scenarios (12.4); a step may carry a note, a null coordinate means NaN, and
  `index.json` lists the traces.
- Kotlin: `PointIndex.forEachInBox` takes a visitor with primitive parameters so a search makes no object per record
  (`forEachRecordInBox` gives the design's form); `PointsFile` checks the 16 hash bytes the file carries; a trace with
  a policy override is reported unsupported by the JVM runner (no trace has one); the JVM tests read JSON with a small
  hand-written reader, because no dependency may be added.

**Native plugin (ir-alerts).**
- `active.json` is the first authority for the data files, read on every locate; the paths given by `setDataFiles` are
  the fallback. Allowed roots include the databases folder, where the places database lives.
- `ir-alerts.db` version 1 has a `navigate` column, so a cold-start `takeTaps` can say the tap asked for directions.
  The directions fallback (no map app) uses its own data address so it does not replace the tap's PendingIntent.
- `TapBook.pending()` also hands over, once, status and problem taps made before the page asked.
- The picture fetcher adds the failure codes `http` and `redirect`.
- Notification words come from `strings.xml` (generated from the catalogue), except the engine's titles and lines,
  which `Texts.kt` still types in English; a test holds `Texts.statusText` to the catalogue.
- The plugin class stays at `io.github.edwh.interestingrocks.alerts.IrAlertsPlugin` (registered there). The manifest
  keeps the background-location line only as a `tools:node="remove"`, and a test fails on any other mention.
- After a kill, the system's restart never resumes silently: it posts the resume notice and stops. A boot posts the
  notice only when exploring was interrupted. "Location off" is declared only when the system switch is off, not when
  fixes stop indoors; its 60-minute pause runs from a one-shot task.
- The status text throttle uses the monotonic clock, and the first count replaces "Finding your position…" at once.
- The scenarios on the emulator use a debug-only hook that asks for high accuracy at every plan level (a balanced
  request gets no position on the emulator), a second APK with fixture data and a local picture host, and injected
  repeat walks (console positions seconds apart look like a vehicle). The emulator's GPS reports speed 0, but the fused
  locations the plugin receives carry Google's own speed estimate, which the engine takes (step 5): a walk of console
  positions must therefore be a steady walker, a position every second a few metres on (`lib/alerts.mjs` walk, 3 m/s).
  A walk of big steps (160 to 190 m at once when the plan went from its 20 to 45 s requests to the 5 s one) read as 21
  to 23 m/s and the engine said "speed" (10 December 2026, EM-ALERT-02, 03, 05 to 07). A person walking at 1.4 m/s
  with a position every second, the app on screen with its 2 s watch or behind the home screen, was told at 92 and 88 m
  with no "speed" decision (fused speed about 1 m/s).

**After review round 2.**
- AP-02: the short while-open disclosure and the background disclosure are accepted separately (8.2):
  `disclosureOpenVersion` and `disclosureVersion`. Exploring needs the background one, and only that one is given to
  the plugin, so its start guard cannot pass on the short text.
- AP-05: coming back to the front drains the outbox and takes the taps not yet consumed.
- AP-06: a notification visit is applied once by row id. Applied row ids are kept 30 days in a small ledger in the
  app's preferences, written after the visit, instead of the user-database table `applied_native_outbox` of 7.3 and
  14: the same rule without a new table. A crash between the visit and the ledger replays a row whose place is already
  visited, which changes nothing.
- AP-01 and I-18 concern the map, not the alerts: while the map follows the person it asks for no tile finer than zoom
  14.
