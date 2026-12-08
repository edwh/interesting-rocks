# Location alerts: how the phone tracks position and buzzes near a place

Status: research for the unattended build. Written 8 December 2026. Android first, web fallback, iOS later.

Reading taken of the request ("Phone needs to track location and buzz when near something. Rich notifs a la ..."): while the person is out exploring, the phone watches its position and, when they come near a place they care about, vibrates and shows a rich notification (picture or list, action buttons, tap to open the place). It must work offline. "Rich" is read as: big picture for a single place, list for several, action buttons, grouping, deep link on tap. Nobody could be asked, so every place where a choice was made says so.

## How to read this document

- Every platform fact carries a tag such as [S3]. The table in section 14 gives the URL. All sources were fetched on 8 December 2026 unless the table says otherwise.
- "UNVERIFIED" marks anything that could not be confirmed against current official text. Each is a test in section 11, not an assumption to build on.
- Measured numbers come from the data in this repository (119,573 places in 18 layers, read from `data/layers/*.json` on 8 December 2026).

## 1. Summary of the recommendation

1. Ship one background mode in the first version: "Alert me while I am out exploring". It is a user-started, location-type foreground service with a permanent notification and a Stop button, using only foreground location permission (`ACCESS_FINE_LOCATION` plus `ACCESS_COARSE_LOCATION`). No `ACCESS_BACKGROUND_LOCATION`. [S1][S2][S3]
2. Add a zero-permission-cost second mode, "While the app is open", that buzzes with the web `navigator.vibrate`/Haptics plugin and also works in the web fallback.
3. Do not put an "Always" geofence mode in the Play build. Build the engine so a geofence trigger can be added later, and offer it only in a separate sideload build flavour if the owner wants it. Reason: Play restricts background location to core functionality and rates "entertainment" and "convenience" as minimal benefit; an alert for a rock is exactly that [S11]. Geofences are also limited to 100 per app, arrive about 2 to 3 minutes late in the background and need re-registering after a reboot [S6][S7].
4. Write a local Kotlin Capacitor plugin that owns the service, the notifications and the proximity decision. Do not use `@capacitor/geolocation` or `@capacitor/local-notifications` for the alert path: the first is foreground only and the second cannot show a picture, run a silent action or set a vibration pattern on Android [S15][S16]. No community plugin fits (section 8).
5. The native side reads a compact binary index of the candidate places (about 6 MB, 1.6 MB of it positions) and a small native SQLite file for suppression and the action outbox. It never needs the WebView or the main database to decide and buzz.
6. Actions from the notification (Mark visited, Not now) are written by a broadcast receiver straight into the native outbox with a client-generated id. The app drains the outbox into its own database and the sync queue when it next runs, so nothing is lost if the process dies.
7. Proximity logic exists twice (Kotlin and TypeScript) and both are run against the same JSON test traces so they cannot drift.

## 2. Android rules for a location foreground service

### 2.1 What must be declared (Android 14, 15, 16)

- From Android 14 (API 34) every foreground service must declare a type in the manifest and request the matching permission, as well as `FOREGROUND_SERVICE`. For location the type is `location` and the permission is `FOREGROUND_SERVICE_LOCATION`. A missing type makes `startForeground()` throw `MissingForegroundServiceTypeException`. [S1][S4]
- The user must have location services on and the app must hold `ACCESS_COARSE_LOCATION` or `ACCESS_FINE_LOCATION`. Check with `PermissionChecker.checkSelfPermission()` [S1]. If a type is passed that is not in the manifest the system throws `IllegalArgumentException`; if a permission is missing, `SecurityException` [S5].
- The service notification must be at least `PRIORITY_LOW` / `IMPORTANCE_LOW`; lower and the system adds its own message to the drawer [S5].
- `FOREGROUND_SERVICE_LOCATION` is a normal install-time permission the user cannot revoke [S44].
- Manifest shape (from [S1][S4][S19]):

```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/>
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/>
<uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION"/>
<uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>  <!-- only to post a "resume?" prompt, see 2.4 -->
<service android:name=".ExploreService" android:exported="false"
         android:foregroundServiceType="location" android:stopWithTask="false"/>
```

### 2.2 When it may be started

- Apps targeting Android 12 (API 31) or higher cannot start a foreground service while in the background, except in listed cases: a transition from a visible activity, the user tapping a notification or widget, a geofence event, `BOOT_COMPLETED`, an exact alarm for a user-requested action, a high-priority push, and a few others. Breaking the rule throws `ForegroundServiceStartNotAllowedException`. [S2]
- Location is a "while-in-use" permission. On Android 14 and later the system checks the permission when the service is created, and `checkSelfPermission` still returns "granted" in the background, so the check cannot save you. A `location` service therefore cannot be created from the background unless the app holds `ACCESS_BACKGROUND_LOCATION`, with the exemptions: system component starts it, widget, notification interaction, a `PendingIntent` from a visible app, and a few device-owner cases. [S2]
- Consequence for the design: start the service only from the visible app (the user taps "Start exploring") or from a notification tap. Never from a boot receiver, an alarm or a restart path, unless the optional background permission is held. Logcat prints "Foreground service started from background can not have location/camera/microphone access" when this goes wrong [S2].
- Starting is two steps: `startForegroundService()` then `ServiceCompat.startForeground(service, id, notification, type)` inside the service [S5]. The "must call within 5 seconds" and "notification may appear up to 10 seconds late on Android 12+, use `FOREGROUND_SERVICE_IMMEDIATE`" rules are UNVERIFIED here (not in the fetched text); build to them anyway.

### 2.3 What users and the system can do to it

- Android 13 and later: the notification drawer shows a Task Manager list ("Active apps") with a Stop button. Stop removes the whole app from memory, clears the back stack, removes the notification, sends no callback; scheduled jobs and alarms still run. Test with `adb shell cmd activity stop-app PACKAGE`. On next start read `ApplicationExitInfo` for `REASON_USER_REQUESTED`. [S8]
- Android 14 and later: notifications set with `setOngoing(true)` can now be swiped away by the user, except while the phone is locked or after "Clear all". The service keeps running; do not assume the notification is visible, and re-post it on the next status update. [S10]
- Swiping the app from recents: `android:stopWithTask` defaults to `false`, so the service keeps running; with `true` the system stops it when the task is removed [S19]. Some phone makers kill foreground services anyway; the community list rates Huawei, Xiaomi, OnePlus and Samsung 5/5 and Meizu, Asus, Oppo 4/5 (it does not separate foreground from background services) [S20]. Treat as a failure mode with a help screen (section 10).
- Android 15: a `dataSync`/`mediaPlayback`/`camera`/`mediaProjection`/`phoneCall`/`microphone` service cannot be started from `BOOT_COMPLETED` for apps targeting 15+. Location is not in that list, but the while-in-use rule in 2.2 still blocks it without background permission. `location` has no timeout (the timeout behaviour in the docs is for `dataSync` and `mediaProcessing`). [S2][S4][S21]
- Android 16 (API 36): JobScheduler/WorkManager runtime quotas tighten, including for jobs that run alongside a foreground service. Do not depend on WorkManager for the alert path [S12]. Predictive back is on by default and edge-to-edge cannot be opted out for apps targeting 36 [S13]. Orientation locks are ignored on screens 600 dp wide or more [S13].
- Android 17 (API 37) is current. Nothing fetched changes the location service rules; it adds a local-network runtime permission (not relevant: alerts are offline) [S14]. Play does not yet require 37 (section 12).

### 2.4 After a reboot or a kill

- A reboot ends the service. With only foreground permission the app cannot silently restart it (2.2). Design: a `BOOT_COMPLETED` receiver reads "explore mode was on" and, if so, posts one low-key notification "Exploring paused after restart. Tap to resume". The tap is a user interaction, which is an exemption in [S2], so the service can start from it.
- A system kill (memory pressure) of the process: `START_STICKY` would restart the service from the background. Whether a location-type service restarted that way is allowed with foreground-only permission is UNVERIFIED. Wrap `startForeground` in try/catch for `ForegroundServiceStartNotAllowedException` and `SecurityException`; on failure post the same "Tap to resume" notification and record the failure in the diagnostics log. Test T9 (section 11) settles it.
- Keep a heartbeat (last fix time, last notification time) in the native database so the app can tell the owner "exploring stopped at 14:32" next time it opens.

## 3. Permissions and the request flow

1. Foreground location: request `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` together; the user may grant approximate only, in which case the app has only approximate location in the foreground and background alike [S3]. Treat approximate as "cannot do alerts" (place accuracy is tens of metres) and say so with a button to the system settings. `@capacitor/geolocation` reports `location` and `coarseLocation` separately and `enableHighAccuracy` is ignored without fine permission [S15].
2. `POST_NOTIFICATIONS` (Android 13+): needed to show our alerts. Not needed to start a foreground service, but the notification is hidden from the drawer if denied (the Task Manager entry still exists) [S9]. Ask in context, after the person taps Start, not on first launch. If shouldShowRequestPermissionRationale is true show the explanatory screen first [S9]. Denied: the mode refuses to start ("No notification permission, so I could not tell you") because buzzing is the point.
3. Background location (`ACCESS_BACKGROUND_LOCATION`): not requested in the Play build. If an "Always" flavour exists: foreground permission must be held first; on Android 11+ the system dialog has no "Allow all the time" option, so the app shows an education screen with the exact localized label from `PackageManager.getBackgroundPermissionOptionLabel()`, an option to decline that still lets the app work, then opens the app's settings page; on Android 10 the system dialog contains the option [S3]. The permission is only the "while in use" gate for starting a service; granting it means the service can be created from the background and can access location at all times [S2].
4. Battery optimisation: never request exemption in the Play build; Play prohibits direct exemption requests unless the core function breaks [S17]. Offer a help screen that opens the battery settings list (`ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`) only after a detected kill (section 10).
5. Android 17 introduces a "location button" that can restrict a fine-location grant to one-time use, on apps that opt in with the `onlyForLocationButton` flag [S15]. Do not opt in; this feature needs continuous location.

### 3.1 In-app disclosure (wording)

Play requires a prominent in-app disclosure, before the runtime prompt, for background location: it must be in the normal flow (not buried in a menu), name the data, say how it is used, contain the word "location" plus "when the app is closed / not in use / in the background", and not be only in a privacy policy [S11]. The exploring mode is not a background-location declaration, but the same wording costs nothing and removes review risk. Proposed text, shown as a full screen with Cancel and Continue:

> **Buzz me when I am near something**
> Interesting Rocks uses your phone's location to tell you when you are near a place you have chosen, even when the app is closed or the screen is off, while exploring is switched on. A notification stays on screen the whole time and you can stop it at any time. Your location is checked on your phone and is not sent anywhere. If you choose "Mark visited" the app can attach the place and the time to your report; it attaches your position only if you say so.

Continue triggers the notification prompt, then the location prompt. The privacy policy must be a live URL, not a PDF, name the developer, mention location and be linked in the listing and in the app [S11].

## 4. Fused location provider and battery

- The fused provider is in Google Play services (`play-services-location`, current group version 21.4.0 on Google's Maven index; the plugin source at the Capacitor repository already uses 21.4.0 as its default [S22][S23]). It combines GPS, Wi-Fi, cell and sensors [S24].
- Priorities [S24]: `PRIORITY_HIGH_ACCURACY` (GPS, Wi-Fi, cell, significant drain), `PRIORITY_BALANCED_POWER_ACCURACY` (rarely GPS, mostly Wi-Fi and cell), `PRIORITY_LOW_POWER` (cell, city-level), `PRIORITY_PASSIVE` (other apps' fixes). Google's advice is to prefer balanced or low and to use the largest interval possible; it recommends `setMaxUpdateDelayMillis` several times the interval to batch updates [S24].
- Accuracy facts that set the radius: with Wi-Fi the usual accuracy is 20 to 50 m, plan on about 50 m; indoors 5 m; in rural areas without Wi-Fi it can be hundreds of metres to kilometres [S6].
- Foreground service exemption: background apps get a location computed "only a few times each hour"; starting a foreground service is the documented way to get frequent updates [S25]. This is why the foreground service is the right shape for this feature.
- Doze: only when the device is unplugged, stationary and the screen is off. It suspends network, ignores wake locks, defers jobs and standard alarms and does no Wi-Fi scans [S18]. A walking person is moving, so the device is not in Doze. When someone stops at a place and leaves the phone still, Doze can begin; a foreground service exempts the app from App Standby [S18]. Do not use alarms or WorkManager to drive proximity.
- Battery Saver: `PowerManager.getLocationPowerSaveMode()` can return `LOCATION_MODE_ALL_DISABLED_WHEN_SCREEN_OFF`, `GPS_DISABLED_WHEN_SCREEN_OFF`, `THROTTLE_REQUESTS_WHEN_SCREEN_OFF` or `FOREGROUND_ONLY`; `isPowerSaveMode()` and `ACTION_POWER_SAVE_MODE_CHANGED` report changes. Low Power Standby can cut network and wake locks even for foreground services [S26]. The service reads these and shows "Battery Saver is limiting location while the screen is off" in the status notification.
- No battery measurements were possible on this machine. Targets, to be measured on a real phone with `dumpsys batterystats`: under 3 percent per hour while walking with the screen off, under 1 percent per hour while stationary (section 11, T14).

### 4.1 Adaptive request plan (pure function, unit tested)

The engine returns the next location request from the distance to the nearest candidate and the recent speed. Starting values:

| Situation | Priority | Interval | Min distance | Max delay |
|---|---|---|---|---|
| No candidate within 3 km | BALANCED | 90 s | 150 m | 180 s |
| Nearest 1 to 3 km | BALANCED | 45 s | 75 m | 90 s |
| Nearest 300 m to 1 km | BALANCED | 20 s | 30 m | 40 s |
| Nearest under 300 m | HIGH_ACCURACY | 5 s | 5 m | none |
| Stationary for 3 minutes | BALANCED | 120 s | 50 m | 240 s |

The interval is also capped so a walker (assume 2 m/s worst case, 8 m/s if speed says cycling) cannot cross the remaining gap to the trigger radius between fixes. Leaving the 300 m ring switches back to BALANCED after 60 s of hysteresis. Numbers are starting points; the test traces in section 11 pin them.

Auto stop: stop after 3 hours by default (setting up to 8) and after 45 minutes without moving 100 m, each with a final "Exploring stopped" notification. Play expects a location foreground service to end when the use case ends [S11].

## 5. Choosing candidates from 119,573 places

### 5.1 What the data looks like (measured)

- Layers: listed buildings 60,511; plaques 21,010; artwork 10,652; war memorials 9,832; milestones 4,898; museums 4,187; rocks 3,010; ghost signs 2,094; prehistoric 1,270; caves 533; follies 429; wells 316; trees 264; writers 237; green men 204; Goldsworthy 58; land art 43; Gormley 25. 2,190 places carry an `approx` flag (position only roughly right).
- Density is very uneven. Places within 100 m of central London (51.5074, -0.1278): 14 (all layers); within 250 m: 80; within 1 km: 875. Edinburgh Old Town: 60 within 100 m, 224 within 250 m. Lake District fell (54.45, -3.05): none within 1 km. Densest 0.01 degree cell (about 1.1 km by 0.7 km): 400 places; at 0.005 degrees: 186; at 0.002 degrees: 53.
- With the suggested default alert layers (section 5.3: 19,135 places) the same spots give: central London 6 within 100 m, 25 within 250 m; Edinburgh Old Town 8 and 19; Bath 3 and 7. That is a sane rate if clustered.
- Conclusion: alert layers must be a separate, smaller choice from the layers shown on the map, and nearby places must be merged into one notification.

### 5.2 The index file (`alerts.bin`)

Built by `core/` (TypeScript) at data-build time or by the server, shipped with the database download and verified by hash. Layout (little-endian):

- Header: magic, version, record count, layer table (18 entries), cell size, bounding box.
- Record array sorted by grid cell, each 14 bytes: latitude and longitude as int32 in 1e-5 degrees (about 1.1 m), layer id (u8), flags (u8: approx, has photo, curated, seen count bucket), place id (u32), string offset (u32).
- Cell directory: sorted array of (cell key, first record, count). Cell size 0.005 degrees: 56,390 populated cells, 12 bytes each, about 0.7 MB.
- String table: name and kind, NUL separated: 3.4 MB of names plus 0.5 MB of kinds (4.2 MB raw, about 1.1 MB gzipped).
- Total about 6.5 MB raw, about 3 MB compressed on the wire. The images are not included (the owner's rule). If the string table is judged too big, keep only ids and read names from the main database at fire time (only a handful per day); the format allows an empty string table.

Query: take the fix, compute the cell and its neighbours (3 by 3 cells covers at least 300 m at British latitudes, two rings for 600 m), read at most a few hundred records, test each with an equirectangular distance (exact enough under 1 km). Cost: microseconds, no allocation beyond the result list. The same reader, written once in Kotlin and once in TypeScript, is tested on one golden file.

### 5.3 What the person controls

- Alert layers: a bit mask over the 18 layers, stored in the native database and pushed whenever the person changes it. Chosen separately from map filters, with the same layer names and colours. Default on: Goldsworthy, Gormley, land art, prehistoric, holy wells, Green Men, follies, trees, caves, rocks, writers, ghost signs and artwork. Default off: listed buildings, plaques, war memorials, milestones, museums (51 percent of the data is listed buildings; they would buzz every few steps in a town). Choice made by the owner's wording "interesting places"; the owner can flip any.
- Suppression state lives in the native database: visited, reported gone, hidden, snoozed until a time, fired at a time. Visiting or reporting gone on the map screen also writes here through the plugin so the two agree.
- Optional: "only places I have not visited" (default on).

### 5.4 Radius and cool-down rules (pure engine, same in Kotlin and TypeScript)

- Trigger radius 100 m for ordinary places, 150 m for large sites (prehistoric, follies, trees, caves), and radius plus 100 m for `approx` places, because Wi-Fi fixes are good to about 50 m [S6]. Google's geofence guidance is a minimum radius of 100 to 150 m [S6].
- Fix quality: ignore fixes with accuracy worse than 60 m; fire when the distance is within the radius on two consecutive fixes, or on one fix with accuracy 25 m or better.
- Once per place: after firing, a place is suppressed for 14 days across sessions. It re-arms only when the person has left twice the radius and the 14 days have passed. "Not now" snoozes it for 24 hours. "Mark visited" and "Wrong place or gone" suppress it permanently (until reset in settings).
- Global limits: at most one buzz per 60 seconds (also because Android 15 and later reduce sound, vibration and prominence of repeated notifications from one app for up to two minutes unless the user turns cooldown off [S27]), at most 6 buzzes per hour, quiet hours 22:00 to 07:00 local time (setting), speed gate: no alerts above 6 m/s (about 13 mph) unless "include when I am in a vehicle" is on (so a car passing every milestone does nothing). All four numbers are unverified guesses; they are constants in one policy file with tests.
- Clusters: when several places pass the test on one fix, send one notification. Rank by layer rank (curated first), then distance, then whether it has a photo. The best place is the title; the rest are listed.

## 6. What the notification contains

Android parts used: `NotificationCompat`, `BigPictureStyle`, `BigTextStyle`, `InboxStyle`, actions, groups, channels. [S28][S29]

Channels (importance cannot be changed after creation; the user owns it afterwards [S30]); we create all of these at plugin load:

| Channel id | Importance | Behaviour | Used for |
|---|---|---|---|
| `explore_status` | LOW | silent, no vibration | the permanent service notification, Stop action |
| `nearby_buzz_v1` | HIGH | vibration `[0, 250, 120, 250, 120, 450]`, no sound | the default alert |
| `nearby_sound_v1` | HIGH | default sound and the same vibration | "Buzz and sound" setting |
| `nearby_quiet_v1` | DEFAULT | no sound, no vibration | "Quiet" setting and quiet hours |
| `explore_problem_v1` | DEFAULT | sound | location off, permission revoked, resume prompt |

Because channel behaviour is immutable, the person's "Buzz / Buzz and sound / Quiet" choice selects which channel each alert is posted to, rather than editing a channel. A new vibration pattern means a new channel id (`_v2`), and the old one is deleted. Importance HIGH is what produces the heads-up banner [S30]. Users can override everything in system settings; the in-app setting should show a button to open the channel settings (`ACTION_CHANNEL_NOTIFICATION_SETTINGS`) and read the live importance and vibration of each channel to warn when the user has silenced them [S30].

Single place:
- Title: place name. Text: "Holy well, about 80 m north-east". `BigTextStyle` with the first 300 characters of the description.
- Picture: `BigPictureStyle` with `bigLargeIcon(null)`, only if the photo is already in the app's image cache or can be fetched within 3 seconds; otherwise post at once without it and, if the picture arrives later, update the same notification id with `setOnlyAlertOnce(true)` so it does not buzz twice [S28][S29]. Images are not downloaded with the offline data (owner's rule), so the picture is a bonus. Show the credit as the style's summary text; the project's rule is licensed sources only, credit shown wherever the image appears.
- Actions (two, plus tap): "Mark visited" and "Not now". Tap opens the place page in the app.

Several places: `InboxStyle` with up to 6 lines (the platform shows no more than six [S28]), title "4 places near you", summary "+N more", a collage is not needed. Actions: "Not now" only.

All alerts: `setCategory(CATEGORY_RECOMMENDATION)`, `setAutoCancel(true)`, `setTimeoutAfter(45 min)` (stale alerts remove themselves), `setGroup("nearby")` with a summary notification once there are two or more (four or more from one app are auto-grouped by the system anyway; Android 16 also auto-groups notifications that have no group set [S31]), small icon monochrome, `VISIBILITY_PUBLIC` (nothing sensitive).

Status notification: title "Exploring", text "Watching 12 places within 2 km", action "Stop". Updated at most every 30 seconds and only when the text changes (updates are rate-limited by the system [S29]).

PendingIntents (mandatory mutability flag since Android 12 [S32]):
- Tap: `PendingIntent.getActivity` directly, `FLAG_IMMUTABLE | FLAG_UPDATE_CURRENT`. Do not tap through a service or receiver that then calls `startActivity`: trampolines are blocked for apps targeting Android 12+ [S32].
- Actions: `PendingIntent.getBroadcast` to an explicit, non-exported receiver, `FLAG_IMMUTABLE`. A `PendingIntent` is matched on action, data, class and type but not extras, so give each its own `data` URI (`ir://place/<id>/<action>`) and request code, or two notifications will share one action [S29].
- "Mark visited": `setAuthenticationRequired(true)` so a pocket tap on a locked phone does nothing; "Not now": false [S33].
- Android generates its own suggested action buttons from Android 10; opt out with `setAllowSystemGeneratedContextualActions(false)` [S29].

Android 13+ shows a dismissal button for the foreground service in the notification drawer; denying `POST_NOTIFICATIONS` hides our notifications but not the Task Manager entry [S9].

## 7. How a tapped action reaches the app database

The service and receivers run without the WebView. Writing into the main database from native code would fight the JavaScript side's connection and encryption settings; sending events to JavaScript only works if the WebView is alive.

Design: the plugin owns a small native SQLite file `alerts.db` (framework `SQLiteOpenHelper`, no extra library) with:

- `suppress(place_id, state, until_ms, updated_ms)`: visited, gone, hidden, snoozed, fired.
- `outbox(uuid, place_id, action, at_ms, lat, lon, accuracy, acked)`: one row per tapped action. `action` is `visited`, `snooze` or `hidden`. Position is stored only if the person has allowed it.
- `meta(key, value)`: layer mask, settings, heartbeat, schema version.

Flow:
1. The receiver, running with the process alive or cold-started by the broadcast, inserts the outbox row and the suppression row in one transaction, cancels the notification, and replaces it with a short confirmation if wanted. The outbox row id is a client-generated UUID, so replays are harmless.
2. If the WebView is up the plugin also emits an `outboxChanged` event.
3. On app start and on each resume JavaScript calls `drainOutbox()`, applies each row to the main database idempotently (by UUID) and to the report queue that is synced once the person has signed in by magic link, then calls `ackOutbox(uuids)`. Rows that were not acknowledged are returned again.
4. The reverse direction: when the map screen marks a place visited, JavaScript calls `setSuppression()` so the next alert agrees.

Visits are stored locally even when signed out; the report is created locally and uploaded after sign-in.

## 8. Which Capacitor plugins to use or not (checked 8 December 2026)

| Package | Version(s) | Licence | Verdict |
|---|---|---|---|
| `@capacitor/core` / `@capacitor/android` | 9.1.1 current; the 8.x line is the stack | MIT | Stay on 8.x to match the existing stack and the installed Android platform 36; plan the 9.x migration (Node 24, minSdk 26, compileSdk 37, AGP 9.4.1) separately [S34][S35] |
| `@capacitor/geolocation` | 8.2.6 (last 8.x), 9.0.0 current | MIT | Use for the map's "where am I" and the "while the app is open" mode. "This Capacitor plugin does not support background geolocation directly." Uses Google Play services location, falls back to `LocationManager` without it; `watchPosition` has `interval` (since 8.0.0) and `minimumUpdateInterval` options [S15] |
| `@capacitor/local-notifications` | 8.3.1 (last 8.x), 9.0.0 current | MIT | Not used for alerts. Android channel creation takes only a boolean `vibration`, no pattern; no BigPicture style (source checked at the current main branch: only BigText and Inbox); action buttons open an activity rather than running silently; schedule options are time based only, no location trigger [S16][S36] |
| `@capacitor-community/background-geolocation` | 1.3.2 (supports Capacitor 3 to 8), 2.0.0 for 9 | MIT | Rejected. It delivers fixes to a JavaScript callback with a foreground notification; proximity logic and alert notifications would still run in the WebView, which is throttled in the background [S37] |
| `@capgo/background-geolocation` | 8.6.5, 9.0.1 | MPL-2.0 | Rejected. File-level copyleft is workable for an unmodified dependency but is a licence question we avoid; it brings its own geofence and upload model; v8 is maintained "on demand" [S38] |
| `@transistorsoft/capacitor-background-geolocation` | 9.9.0 | CUSTOM (commercial) | Excluded by the licence rule |
| `capacitor-geofence` | 0.0.1, 2022 | MIT | Abandoned |
| `play-services-location` (library, not a plugin) | 21.4.0 | Google proprietary binary | Allowed as a dependency; it is what `@capacitor/geolocation` already links. Needs the `LocationManager` fallback for phones without Play services |
| `robolectric` | 4.18.1 (stable), 4.19-beta-1 | MIT (per its POM) | Test only [S39] |

Decision: write a local plugin, `mobile/plugins/ir-alerts` (Kotlin), registered in `MainActivity` before `super.onCreate` like any local Capacitor plugin [S40]. JavaScript side: `registerPlugin<IrAlertsPlugin>('IrAlerts')`, typed interface in `src/definitions.ts`, a web implementation in `src/web.ts` that runs the TypeScript engine on `navigator.geolocation` while the page is open.

Plugin API (small on purpose): `checkPermissions`, `requestPermissions({ notifications, location })`, `start({ settings })`, `stop()`, `status()`, `setLayerMask`, `setSettings`, `installIndex({ path, sha256 })`, `setSuppression`, `drainOutbox`, `ackOutbox`, `getDiagnostics`, `openChannelSettings`, `openAppSettings`; events `statusChanged`, `outboxChanged`, `notificationTapped`.

Cold start from a tap: put the place id in the launch intent; `MainActivity` hands new intents to the plugin; the plugin also keeps the last tap in preferences until JavaScript reads it, because the first tap can arrive before the WebView exists. The Capacitor docs page for custom code does not cover `notifyListeners` or intent handling (they are in the plugin guide) [S40]; follow the plugin guide when building.

The bridge setting `android.useLegacyBridge` is documented only as choosing `addJavascriptInterface` over `addWebMessageListener`, default false [S41]; another plugin's documentation says it matters for WebView throttling after five minutes in the background. We avoid the question: nothing on the alert path runs in the WebView.

## 9. Architecture

```
 JS / Nuxt                          Native plugin process (same app process, no WebView needed)
 ------------                       -----------------------------------------------------------
 Alerts settings page  --start-->   ExploreService (location FGS)
 disclosure + permissions            |- LocationSource: FusedLocationSource | FrameworkLocationSource
 map filters (layers)               |- AlertEngine (pure) <- AlertIndex (alerts.bin, mmap)
 outbox drain  <---- drainOutbox ---|- Suppression + outbox (alerts.db)
 place page    <---- tap intent ----|- NotificationFactory -> channels, styles, actions
                                    |- ImageFetcher (cache or 3 s fetch)
                                    `- ActionReceiver / BootReceiver
```

Layers in the Kotlin source (important for tests):

- `engine/` package with no `android.*` imports: geometry, index reader over `java.nio.ByteBuffer`, policy, ranking, request planner, clustering, notification model (plain data: title, lines, actions, image reference). Plain JUnit runs it on the JVM.
- `platform/` package: service, receivers, SQLite, notification builder, permission helpers, Capacitor plugin class. Thin: it feeds fixes to the engine and renders what the engine returns.
- Shared contract tests: `core/fixtures/alerts/*.json` hold a small index, a list of fixes with timestamps and the expected decisions. Vitest runs them against the TypeScript engine, JUnit against the Kotlin engine. A change to a threshold must change the fixture, so the two implementations cannot drift.

Web fallback: the same TypeScript engine in the page, fed by `navigator.geolocation.watchPosition`, buzzing through `navigator.vibrate` where available and showing an in-page card (and a Web Notification only if permitted and the tab is visible). No background on the web.

## 10. Failure modes

| Situation | Detection | Behaviour |
|---|---|---|
| Location services off | `LocationManager.isLocationEnabled`, fused callback `onLocationAvailability`, `getLocationPowerSaveMode` | status notification text changes to "Location is off. Tap to fix"; `explore_problem` notification once; service keeps waiting, auto-stops after 30 minutes |
| Foreground permission revoked while running | `SecurityException` from the request, or the app is killed by the system (revoking kills the process) | service ends; on next app open show the reason from `ApplicationExitInfo` |
| Approximate location only | permission check at start | refuse to start with an explanation |
| Notifications denied | `areNotificationsEnabled()` | refuse to start |
| User dismisses the ongoing notification (Android 14+) | `deleteIntent` on the notification | re-post it at the next status update |
| User taps Stop in Task Manager | no callback [S8]; `ApplicationExitInfo` `REASON_USER_REQUESTED` on next start | show "You stopped Interesting Rocks from the active apps list" and keep the mode off |
| Phone maker kills the service | heartbeat gap larger than 5 minutes while mode on, `ApplicationExitInfo` | help screen with the vendor list and the battery settings link |
| Reboot | `BOOT_COMPLETED` receiver | "Exploring paused. Tap to resume" notification, no silent start (2.4) |
| Sticky restart refused | exception on `startForeground` | same resume notification, diagnostics log |
| No Play services | `GoogleApiAvailability` check | `FrameworkLocationSource` with GPS plus network providers (the Capacitor geolocation plugin does the same fallback [S15]) |
| Battery Saver / Low Power Standby | `PowerManager` calls in section 4 | status text, no attempt to bypass |
| Do Not Disturb | none needed | the system silences sound and vibration; the alert still shows in the drawer; a channel can be allowed through DND by the user only [S30] |
| Notification cooldown (Android 15+) | none | repeats within two minutes are quieter; our 60-second spacing and clustering reduce hits [S27] |
| Index file missing or corrupt | hash check at load | explore refuses to start with "Download the map data first" |
| Clock change or timezone | engine uses monotonic elapsed time for gaps and wall time only for quiet hours | `ACTION_TIME_CHANGED` re-reads quiet hours |
| Service started from the background without the right permission | `ForegroundServiceStartNotAllowedException` | resume notification (2.4) |

## 11. Testing

### 11.1 JVM (no device): the bulk of the confidence

- Engine unit tests in plain JUnit (`junit:4.13.2`, already the Capacitor template's version): geometry, index reader on the golden file, policy table (radius, accuracy gate, two-fix rule, hysteresis, cool-down, quiet hours, speed gate, hourly cap), clustering and ranking, request planner table, suppression logic. Property-style tests: a random walk through dense and sparse cells must never fire a suppressed place and never exceed the hourly cap.
- Trace tests: JSON traces (walk past a well at 1.4 m/s with 15 m noise; a bus past 30 milestones; standing on the boundary; GPS jump of 400 m; midnight crossing) shared with the TypeScript engine.
- Robolectric 4.18.1 (MIT, released November 2026) for the platform layer: `NotificationFactory` output (channel id, style class, action count, flags, extras), `alerts.db` migrations and the outbox transaction, the action receiver, the service's `onStartCommand` with a fake `LocationSource`, `Build.VERSION` branches via `@Config(sdk = ...)`. Supported SDK list was not read; run on 34, 35 and 36 and record which are accepted [S39]. Robolectric does not enforce foreground-service background-start rules and has no Play services, so those are emulator tests.
- Gradle task: `./gradlew :ir-alerts:testDebugUnitTest`; vitest for the TypeScript half; both in CI. A lint rule or script fails the build if a file under `engine/` imports `android.`.

### 11.2 Emulator (injected positions)

A project-owned AVD from the installed API 36 Google APIs x86_64 image (name it for this project; do not reuse any other emulator). Position injection: `adb -s SERIAL emu geo fix LONGITUDE LATITUDE [ALTITUDE] [SATELLITES] [VELOCITY]`, longitude first; `geo nmea` also works; the gRPC equivalent is `EmulatorController/setGps` [S42]. A script plays a trace by sending one fix per second at walking speed.

Checks, all through adb:
- `adb shell dumpsys notification --noredact` filtered to the package: channel id, importance, vibration pattern, actions, group, content intent, style (big picture vs inbox).
- `adb shell dumpsys activity services PACKAGE`: service is foreground with type `location`.
- `adb shell dumpsys location`: the registered request's priority and interval (to confirm the planner).
- `adb shell cmd notification` or `uiautomator dump` plus a tap on the action, then read `alerts.db` through `adb shell run-as PACKAGE sqlite3` (debug build) to see the outbox row.
- `adb shell cmd activity stop-app PACKAGE` (Task Manager Stop) [S8], `adb shell am kill PACKAGE` (low-memory kill), `adb reboot`, `adb shell dumpsys deviceidle force-idle` and `unforce` [S18], `adb shell am set-inactive PACKAGE true` [S18], `adb shell am set-standby-bucket PACKAGE restricted` [S12], `adb shell pm revoke PACKAGE android.permission.POST_NOTIFICATIONS` and the `pm clear-permission-flags` commands in [S9], `adb shell settings put secure location_mode 0`.

Test list:
- T1 start from UI, service is foreground type location. T2 walk past a point of interest: one buzz, one notification, correct channel. T3 stand at the boundary: no repeat. T4 two places 50 m apart: one inbox notification. T5 Mark visited from the shade: outbox row, notification gone, no alert on a second pass. T6 Not now: suppressed 24 hours (move the clock with `adb shell date` or an injectable clock in debug). T7 deny notifications: refuses to start. T8 approximate location only: refuses. T9 `am kill` then observe sticky restart outcome and record result (settles 2.4). T10 reboot: resume prompt appears, tap starts the service. T11 Task Manager stop: next launch shows the reason. T12 location off then on. T13 Doze and standby: a walk replay with the screen off. T14 battery on a real phone (not possible on the emulator). T15 swipe from recents: service survives (`stopWithTask=false`). T16 Play services absent (emulator image without Google APIs): fallback source works.

Ports and shared machines: other emulators and servers run on this machine. Emulator console and adb ports (5554 to 5585) are fixed by the emulator and lie outside the 7400 to 7499 range reserved for this project, so: always pass `-s SERIAL` of our own emulator, never `adb kill-server`, never touch another serial; start the emulator with `-grpc 7410` so control calls stay in our range. Setting `ANDROID_ADB_SERVER_PORT` to a port in 7400 to 7499 to get a private adb server is UNVERIFIED for the emulator. The tests assume the harness can create an AVD and boot it headless (`-no-window -no-audio -no-snapshot`); if it cannot, the JVM tests still pass and the emulator suite is skipped, not failed.

### 11.3 Web and UI

- Playwright against the web build: the disclosure screens, the permission-denied states (mock `navigator.permissions`), the alert settings page, the web fallback engine with a fake geolocation trace.
- vue-tsc on the plugin's `definitions.ts`; a contract test that the web and native implement the same interface.

## 12. Google Play requirements checklist

- Target API: from 31 August 2026 new apps and updates must target Android 16 (API 36) or higher; existing apps must target 35 or higher to stay available to new users on newer Android; an extension to 1 November 2026 was offered [S43]. That date has passed. The current stack (compileSdk and targetSdk 36) meets it. The next target requirement is not published; Android 17 is out, so expect a requirement for 37 in 2027 (inference, not documented).
- Foreground service declaration in Play Console, App content: for each type, what the feature does, user impact if deferred or interrupted, a video of the user triggering it, and a preset use case. The location preset use cases are user-initiated location sharing, navigation, and geofencing; ours matches none exactly and should be entered as "other": user-started exploring that alerts the person to nearby places of interest, ended by the user or a timer. Video: tap Start exploring, walk (emulator replay) and show the alert [S44].
- Background location declaration and prominent disclosure: not required if `ACCESS_BACKGROUND_LOCATION` is absent from the merged manifest. Check the merged manifest of the release build: a library can add it. Play's rule: one feature per declaration, a video showing the disclosure, runtime prompt and feature, and approval is for the whole app; "advertising, analytics, personalization, entertainment, convenience" are minimal-benefit [S11].
- Data safety form: declare approximate and precise location. State that fixes are processed on the device and not collected; if "Mark visited" uploads a position, declare it as collected, optional, for app functionality.
- Account deletion: the app creates accounts (magic email link), so it needs an in-app way to delete the account and data (or a link to the web page), plus a web page reachable without the app, named after the app, with the deletion path prominent; declare it in the Data safety form's data deletion section; retention for fraud, security or compliance is allowed if disclosed [S45]. This feature adds one more data class to delete: outbox rows already uploaded as reports.
- Privacy policy: live URL (not a PDF), names the developer, mentions location and its use, linked in the listing and in the app [S11].
- Battery optimisation: no direct exemption request [S17].

## 13. iOS (later; nothing here can be built or tested on this machine)

Facts checked in Apple's documentation JSON (the HTML pages return no body to the fetch tool; the JSON endpoints worked) [S46]:
- Core Location prevents any single app from monitoring more than 20 conditions of any type at once (region monitoring limit). With about 119,000 places, a dynamic window of the 20 nearest candidates is registered and refreshed on each significant location change.
- "Always" authorization lets the system relaunch a terminated app for significant location change, visits and region monitoring; "When in Use" does not. If the app already has When in Use it can make a separate Always request later. Always needs an extra usage string in `Info.plist`. [S46]
- Local notification attachments: the file must be local, and only for audio (5 MB), image (10 MB) and movie (50 MB); a bad file means the request is not scheduled [S46]. Because pictures are not stored offline, an iOS region alert is text only unless the picture is already cached. A notification service extension is only for remote pushes and has a time limit.
- Notification categories: with room the system shows up to 10 actions, with limited space two [S46]. Use two actions to match Android.
- UNVERIFIED (not in the fetched text): the "blue bar" and `allowsBackgroundLocationUpdates` rules for continuous tracking, the 64 pending local notification limit and the minimum region radius.
- Capacitor geolocation on iOS reports it relies on a library that can report background location but "does not support background geolocation directly" [S15]. An iOS version needs its own Swift plugin with the same JavaScript interface; the pure engine ports as a third implementation checked by the same JSON traces.

## 14. Sources (all fetched 8 December 2026)

- S1 https://developer.android.com/develop/background-work/services/fgs/service-types (location type, permission, prerequisites, alternatives, Play declaration)
- S2 https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start (background start exemptions, while-in-use rules)
- S3 https://developer.android.com/develop/sensors-and-location/location/permissions/background (background permission flow, label, approximate)
- S4 https://developer.android.com/develop/background-work/services/fgs/declare (manifest declaration)
- S5 https://developer.android.com/develop/background-work/services/fgs/launch (start sequence, exceptions, priority)
- S6 https://developer.android.com/training/location/geofencing (100 per app, radius, latency, re-registration, dwell)
- S7 https://developer.android.com/about/versions/oreo/background-location-limits (geofence responsiveness about every couple of minutes; foreground service remedy)
- S8 https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping (Task Manager Stop)
- S9 https://developer.android.com/develop/ui/views/notifications/notification-permission (POST_NOTIFICATIONS) and https://support.google.com/googleplay/android-developer/answer/13392821 (foreground permissions are install-time)
- S10 https://developer.android.com/about/versions/14/behavior-changes-all (ongoing notifications dismissible; exact alarm denied by default)
- S11 https://support.google.com/googleplay/android-developer/answer/9799150 (Play background location policy, disclosure, declaration)
- S12 https://developer.android.com/about/versions/16/behavior-changes-all (job quotas, standby bucket commands)
- S13 https://developer.android.com/about/versions/16/behavior-changes-16 (edge to edge, predictive back, orientation)
- S14 https://developer.android.com/about/versions/17/behavior-changes-all and https://developer.android.com/about/versions/17/behavior-changes-17 (Android 17 changes)
- S15 https://capacitorjs.com/docs/apis/geolocation (docs for 9.x; 8.x behaviour taken from the same page, version notes "since 8.0.0")
- S16 https://capacitorjs.com/docs/apis/local-notifications (docs for 9.x, "since 8.3.0" markers)
- S17 https://developer.android.com/training/monitoring-device-state/doze-standby (Doze, standby, battery exemption policy)
- S18 same page as S17 (adb test commands)
- S19 https://developer.android.com/guide/topics/manifest/service-element (`stopWithTask`, `foregroundServiceType`)
- S20 https://dontkillmyapp.com/ (community ranking; undated page)
- S21 https://developer.android.com/about/versions/15/behavior-changes-15 (BOOT_COMPLETED restrictions)
- S22 https://dl.google.com/android/maven2/com/google/android/gms/group-index.xml (play-services-location versions up to 21.4.0)
- S23 https://github.com/ionic-team/capacitor-geolocation (Android build file default 21.4.0, main branch)
- S24 https://developer.android.com/develop/sensors-and-location/location/battery (priorities, interval, latency, batching)
- S25 same page as S7
- S26 https://developer.android.com/reference/android/os/PowerManager (location power save modes, Low Power Standby)
- S27 https://developer.android.com/develop/ui/compose/notifications (notification cooldown, Android 16 auto grouping, foreground service notifications)
- S28 https://developer.android.com/develop/ui/views/notifications/expanded (BigPicture, BigText, Inbox: six lines)
- S29 https://developer.android.com/develop/ui/views/notifications/build-notification (actions, three buttons, PendingIntent flags, update rate limit)
- S30 https://developer.android.com/develop/ui/views/notifications/channels (channels immutable after creation, importance)
- S31 same page as S27 (Android 16 auto grouping)
- S32 https://developer.android.com/google/play/requirements/target-sdk (Android 12 PendingIntent mutability, notification trampoline restrictions)
- S33 https://developer.android.com/develop/ui/compose/notifications (`setAuthenticationRequired`)
- S34 https://capacitorjs.com/docs/updating/9-0 (Capacitor 9 requirements)
- S35 npm registry, `npm view` on 8 December 2026 (versions and licences in section 8)
- S36 https://github.com/ionic-team/capacitor-local-notifications (Android source, main branch, v9.0.0: BigText and Inbox styles only; actions use `getActivity`)
- S37 https://github.com/capacitor-community/background-geolocation README (versions table, `addWatcher`)
- S38 https://github.com/Cap-go/capacitor-background-geolocation README (licence MPL-2.0 per npm and the GitHub API, v8 "on demand")
- S39 https://repo1.maven.org/maven2/org/robolectric/robolectric/ and https://github.com/robolectric/robolectric/releases (4.18.1, 4.18 added native resources for SDK 36 and above)
- S40 https://capacitorjs.com/docs/android/custom-code (local plugin registration)
- S41 https://capacitorjs.com/docs/config (`android.useLegacyBridge`)
- S42 https://developer.android.com/studio/run/emulator-console (`geo fix`, `adb emu`, gRPC `setGps`)
- S43 https://developer.android.com/google/play/requirements/target-sdk (target API deadline text)
- S44 https://support.google.com/googleplay/android-developer/answer/13392821 (foreground service declaration, location use cases)
- S45 https://support.google.com/googleplay/android-developer/answer/13327111 (account deletion)
- S46 https://developer.apple.com/documentation/corelocation/monitoring-the-user-s-proximity-to-geographic-regions , .../corelocation/requesting-authorization-to-use-location-services , .../usernotifications/unnotificationattachment , .../usernotifications/unnotificationcategory (read through the `tutorials/data` JSON form of each page)

Not fetched or not confirmed: the 5-second `startForeground` deadline and the `FOREGROUND_SERVICE_IMMEDIATE` text; the exact SDK list Robolectric accepts; the `cmd location` test-provider commands; the emulator `-port` range and `ANDROID_ADB_SERVER_PORT` behaviour; whether a `START_STICKY` restart of a location service is allowed with foreground-only permission; iOS minimum region radius and background-mode rules.

## 15. Questions only the owner can settle, with the default taken

1. Is a sideload build with an "Always" mode wanted? Default: no, Play build only; the engine has a trigger interface so it can be added.
2. Which layers should buzz by default? Default: curated and special places on; listed buildings, plaques, war memorials, milestones and museums off.
3. Quiet hours and the speed gate: default 22:00 to 07:00 and 6 m/s.
4. Should "Mark visited" attach the position to the report? Default: off, asked once on first use.
5. Is the privacy policy URL and an account-deletion web page available? Default: build the app screens; leave URLs as configuration that must be filled before Play submission.
6. Capacitor 8 (matches the existing stack) or 9 (current, needs Node 24 and compileSdk 37)? Default: 8, with a migration note.
