# Trips, and alerts by what you are doing: design

Status: design, 9 December 2026. Owner of this section: trips. Satisfies REQ-21 (alerts by what you are doing, and
trips), and takes its share of REQ-12 (nearby alerts), REQ-13 (usage rights), REQ-14 (privacy) and REQ-15 (tests).
Research is cited as "TR" with its section (`../research/trips.md`); requirements reading 14 and decision I-23 are
the starting point. Screens follow `ux.md`'s form and continue its numbering (S-26 onwards); engine changes are
written against `alerts.md` section 4.

## 0. How to read this document

- Decisions are `D-TRIP-nn`, each with its reason and requirement. Section 1 lists them; later sections make them
  exact.
- "Router" means the routing service the app asks for a road route and for tables of travel times. "Way" is the
  word the person sees for a route. "Detour" is the extra time a place adds to the journey. "Stop" is a place the
  person has chosen to hand to Google Maps.
- Names in `code font` are fixed names that code and tests cite. Words are in `key | text` tables as in ux.md (one
  catalogue, `core/text/en-GB.json`).
- Every number in a rule is a constant in `core/src/trips/policy.ts` (`TRIP_POLICY`), so tests and reviewers find
  them in one place.

## 1. Decisions

| Id | Decision | Reason | Req |
|---|---|---|---|
| D-TRIP-01 | The router in this version is the public Valhalla server of FOSSGIS e.V. (`https://valhalla1.openstreetmap.de`), asked directly by the phone. No account, no key, no cost. | The only router that works today with no account of the owner's, within its published rules, and offers both routes and tables of travel times (TR 3.1, 8). Google's routes may not be used beside our map (TR 2.1). | 21 |
| D-TRIP-02 | The router's address, name and limits come from `routing.json`, published beside the data files and bundled in the app; it can switch the router or turn trip planning off without an app release. | FOSSGIS asks that its addresses not be hard-coded only in the app (TR 3.1); the owner can move to our own router later by editing one file. | 21 |
| D-TRIP-03 | Fallbacks. A detour the router could not check keeps the phone's own estimate, marked as a guess. When no way can be had (offline, refused, switched off), "Open in Google Maps" still opens the journey with no stops. The service fallback is a Valhalla of our own on the server, described in section 2.3 and not built in this version. | The list is useful with no signal; the person can always reach Google's route; nothing depends on one free server staying up. | 21 |
| D-TRIP-04 | No Google route, time or table is ever asked for. Google Maps receives the journey only through a Maps link the person taps. | Google's terms forbid using its routing beside a non-Google map; the link needs no key and costs nothing (TR 2.1, 2.4). | 13, 21 |
| D-TRIP-05 | A trip is planned and shown in one sheet over the map, `LAYER.TRIP`, opened from the Menu ("Plan a trip"), from a place card ("Trip to here") and from the trip pill on the map. | The way must be seen on the map while the list is read; the sheet pattern is the list's and Places near's. | 21 |
| D-TRIP-06 | Car journeys only. | Walking is what alerts are for; the owner's trips are drives. | 21 |
| D-TRIP-07 | The router's alternative ways (up to 2) are drawn and can be chosen. | The open router's way is not always the road the person will take (TR 4); choosing is the honest remedy. | 21 |
| D-TRIP-08 | Detour choices 5, 10, 15, 20 and 30 minutes; default 10; the choice is remembered. | The owner's "a certain detour time"; 10 minutes keeps a 200-mile list to about a hundred places with the alert layers (TR 5). | 21 |
| D-TRIP-09 | Which places: "The ones I chose for alerts" (default) or "As on the map". | The trip is the driving counterpart of alerts; with every layer on, a 200-mile route has thousands of places (TR 5). | 21 |
| D-TRIP-10 | Detours are worked out twice: at once on the phone from distance and typical speed (a guess), then by road with the router, stretch by stretch in route order, each guess replaced as its stretch is checked. | Instant and offline first, right by road second (TR 5.4). | 21 |
| D-TRIP-11 | The list is in route order. At most 150 rows; at most 300 places checked by road per pass, 40 requests per pass and 120 per trip. | Readable; polite to a free server; bounded time (TR 5.3). | 21 |
| D-TRIP-12 | Stops are chosen by a tick in the list or a switch on the card, lettered A, B, C... in route order (A is the first stop), at most 26. "Open in Google Maps" takes 9 stops a link; with more, the journey is opened in parts, each part ending at the trip's end. | Google Maps' own limit of 9 (3 in a browser) (TR 2.4); letters follow the owner's habit that A is the first stop. | 21 |
| D-TRIP-13 | The last trip is kept on the phone only, outside backups, and forgotten 30 days after it was made or when cleared. | It works with no signal; a trip can hold a home address. | 14, 21 |
| D-TRIP-14 | Nothing buzzes in a trip. Trip code has no path to vibration, sound or notifications, and a trip neither starts nor stops exploring. | The owner: "no buzzing alerts". | 21 |
| D-TRIP-15 | Requests to the router: one at a time, at least 1.1 s apart, POST with `Content-Type: text/plain`, the app's User-Agent, no cookies or credentials, coordinates to 5 decimals; only the coordinates the rules below name are ever sent. | FOSSGIS: one request a second, identify the application (TR 3.1); a `text/plain` POST needs no preflight and keeps coordinates out of the address (TR 8). | 14, 21 |
| D-TRIP-16 | Our server takes no part in trips in this version. When it hosts or passes on routing, it must not log, keep or forward anything but the request itself, and keeps no coordinates once the answer is sent. | Position never reaches our server (REQ-14). | 14 |
| D-TRIP-17 | The alert setting is shown as "Quiet when I am driving", on by default (stored as today's `includeVehicles: false`). With it on, the engine is quiet while the smoothed speed is above 6 m/s, as now, and also from the moment it passes 11 m/s until it has stayed at or below 2.5 m/s for 2 minutes (the driving latch). | Fixes alerts at traffic lights, in queues and car parks without a new permission (TR 7). | 12, 21 |
| D-TRIP-18 | No separate cycling mode: under 13 mph a cyclist gets alerts as a walker does; above it the gate is quiet as today; only a sustained 25 mph latches. | Speed cannot tell a fast cyclist from a slow car; this changes nothing for cyclists today except after a long fast descent. | 12, 21 |
| D-TRIP-19 | No activity recognition, no `ACTIVITY_RECOGNITION` permission, no Android Auto detection in this version. | A dangerous permission, Play services in the alert path and Play's health-data rules, for a small gain over the latch (TR 7.2, 7.3). | 12, 14 |
| D-TRIP-20 | The privacy notice gains a trip paragraph and Data safety declares precise location collected, optional, for app functionality, not shared. | REQ-14; Play's definitions (TR 6). | 14 |
| D-TRIP-21 | The trip sheet carries the router's credit, the OpenStreetMap credit and a "Fix the map" link; Credits lists the router. | FOSSGIS terms and the ODbL (TR 3.1, 3.3). | 13 |

## 2. The routing source

### 2.1 This version

FOSSGIS Valhalla, asked by the phone, within FOSSGIS's terms as read in TR 3.1:

| FOSSGIS rule | How the app meets it |
|---|---|
| OpenStreetMap credit and a link to `https://www.openstreetmap.org/fixthemap` | The trip sheet's credit line (S-26) and the Credits page. |
| Operator's email easy to find on the app's website and store entries | The owner contact already on the website and the privacy notice (`{contact}`); listed in the handover. |
| URLs not hard-coded in the app | `routing.json` (2.2) from the data address; the bundled copy is only the first default. |
| A User-Agent identifying the application | The WebView already appends `InterestingRocks/<version> (+<website>)` (`capacitor.config.ts`). |
| At most two connections, scripts one | One request in flight (D-TRIP-15). |
| One request a second | At least `minGapMs` (1,100 ms) between the starts of two requests. |
| No mass downloading; no high-traffic sites | At most 40 requests a pass and 120 a trip; nothing in the background. |
| Commercial use only if not a substantial part of the offer | The app is free; routing serves one optional screen; read as within the rule. The owner decides if paid advertising arrives (Open issue 1). |

Cost: nothing. What the owner must set up: nothing.

### 2.2 `routing.json`

Published beside `manifest.json` and `ads.json` at the data address, and bundled in the app as
`mobile/public/routing.default.json`. Fetched with the ads list (when the app is first online after it starts, then
at most once a day); the last good copy is kept in preferences under `ir.routing.v1`.

```json
{
  "format": 1,
  "enabled": true,
  "name": "FOSSGIS",
  "operator": "FOSSGIS e.V.",
  "country": "Germany",
  "base": "https://valhalla1.openstreetmap.de",
  "credit": "Valhalla on FOSSGIS servers",
  "fixTheMap": "https://www.openstreetmap.org/fixthemap",
  "minGapMs": 1100,
  "maxTargets": 49,
  "maxRequestsPerPass": 40,
  "maxRequestsPerTrip": 120
}
```

| Field | Rule (a file that breaks one is ignored and the kept copy stays) |
|---|---|
| `format` | `1`. |
| `enabled` | Boolean. `false` shows the "resting" state (S-26) and sends nothing. |
| `name`, `operator`, `country`, `credit` | Text, 1 to 60 characters, shown in the sheet's disclosure and credit line. |
| `base` | An `https://` address with no query, no fragment and no trailing slash. |
| `fixTheMap` | An `https://` address. |
| `minGapMs` | Integer, at least 1000. |
| `maxTargets` | Integer 1 to 49. |
| `maxRequestsPerPass`, `maxRequestsPerTrip` | Integers 1 to 200, the first no larger than the second. |
| Unknown keys | Ignored. |

### 2.3 The fallback the owner can switch to: our own Valhalla

Not built in this version; written down so the switch is one file. Valhalla 3.9 on the shared machine:

| Item | Value |
|---|---|
| Input | Geofabrik `britain-and-ireland-latest.osm.pbf` (2.5 GB, TR 3.3) |
| Build | On a machine with 16 GB of memory or more: `valhalla_build_config --mjolnir-tile-dir ... --mjolnir-tile-extract .../valhalla_tiles.tar --mjolnir-concurrency 4`, `valhalla_build_tiles`, `valhalla_build_extract`. Copy the tar (about 3 GB) over. Monthly. |
| Serve | `valhalla_service valhalla.json 1` (one worker), `mjolnir.max_cache_size` 268435456, `service_limits.auto.max_matrix_location_pairs` 50, listening on `127.0.0.1:8002` only. Memory about 1.5 to 2.5 GB (to be measured). Disk about 6 GB while a new tar replaces the old. |
| In front | The Go server passes `POST /v1/route/route` and `POST /v1/route/sources_to_targets` to it, with the body unchanged, a 1 MB body cap, the same rate rules, and no access log line containing the body or the address. |
| Switch | `routing.json`: `base` to `https://<our address>/v1/route`, `name`, `operator`, `country`, `credit` changed; the privacy notice's trip paragraph then names us. |

openrouteservice is not a fallback: it needs the owner's account and our server live, shares 500 tables a day among
all users, and its terms forbid sending personal data (TR 3.2).

## 3. Screens

New route and layer constants (ux.md 1.4): `LAYER.TRIP` = `trip` (sheet), and pick mode `LAYER.PICK` is reused.
Back order (ux.md 1.2): the trip sheet is an ordinary sheet (row 5); pick mode opened from it returns to it (row 3).

### S-26. Plan a trip (sheet) (REQ-21, REQ-14)

**Purpose.** Choose where a drive starts and ends, see the likely way on the map, and get the places within a chosen
detour of it, in route order, with no buzzing; choose some as stops and hand them to Google Maps.

```
 Planning:                                   Result:
 ------ handle ------           [x]          ------ handle ------                [x]
 Plan a trip                                 To York · 92 mi · about 1 h 59 min
 From [(dot) My location        ]            without traffic
 To   [ Town, postcode or place ]            [Way 1 · 1 h 59 min] [Way 2 · 2 h 29 min]
 [ Show the way ]                            Places within [5][10][15][20][30] min
 Sends the start, the end and places         Which places [The ones I chose for alerts v]
 near the way to FOSSGIS's route             Checking the roads... 5 of 17 stretches
 service, in Germany.                        42 places · 3 stops
 Nothing buzzes on a trip.                   [x] A (pin) Brimham Rocks   About 8 min extra
                                                      Rocks · Nidderdale       12 mi along
                                             [ ]  (pin) Thornborough Henges
                                                      Prehistoric · Ripon
                                                      About 10 min extra (a guess)  31 mi along
                                             ...
                                             [ Open in Google Maps with 3 stops ]
                                             Google Maps takes up to 9 stops...
                                             Routes: Valhalla on FOSSGIS servers ·
                                             (c) OpenStreetMap contributors · Fix the map
                                             [Clear this trip]  [Plan another trip]
```

| key (prefix `trip.`) | text |
|---|---|
| `title` | Plan a trip |
| `close` | Close the trip |
| `from` | From |
| `to` | To |
| `to_placeholder` | Town, postcode or place |
| `mine` | My location |
| `choose_map` | Choose on the map |
| `point` | A spot on the map |
| `pick_hint` | Move the map so the cross is on the spot |
| `pick_use` | Use this spot |
| `pick_cancel` | Cancel |
| `swap` | Swap the start and the end |
| `go` | Show the way |
| `sends` | Sends the start, the end and places near the way to {name}'s route service, in {country}. |
| `quiet_note` | Nothing buzzes on a trip. |
| `waiting` | Waiting for your position… |
| `offline` | Needs a connection to find the way. |
| `finding` | Finding the way… |
| `slow` | Still looking. Route services can be slow. |
| `stop_looking` | Stop looking |
| `noroute` | No road route between these. Try a town or a place nearer a road. |
| `same` | The start and the end are the same place. |
| `failed` | Could not find the way. Try again. |
| `retry` | Try again |
| `busy` | The route service is busy. Try again in a minute. |
| `resting` | Trip planning is resting for now. You can still open the journey in Google Maps. |
| `summary` | To {name} · {distance} · about {time} without traffic |
| `way` | Way {n} · {time} |
| `way_label` | Way {n}: {distance}, about {time} without traffic |
| `ways_hint` | Choose the way you mean to go. |
| `detour_head` | Places within |
| `detour_min` | {n} min |
| `detour_label` | Places within {n} minutes of the way |
| `which_head` | Which places |
| `which_alerts` | The ones I chose for alerts |
| `which_map` | As on the map |
| `checking` | Checking the roads… {done} of {total} stretches |
| `checked` | Detours checked by road. |
| `check_stopped` | Some detours could not be checked by road and are marked as a guess. |
| `count_one` | 1 place |
| `count_other` | {n} places |
| `stops_one` | 1 stop |
| `stops_other` | {n} stops |
| `too_many` | Showing the {shown} nearest to the way, of {n}. Choose a shorter detour or fewer places. |
| `ruled_out_one` | 1 place looked close but is further by road. |
| `ruled_out_other` | {n} places looked close but are further by road. |
| `none` | No places within {n} minutes of this way. Try a longer detour or more places. |
| `detour_on` | On the way |
| `detour_exact` | About {n} min extra |
| `detour_guess` | About {n} min extra (a guess) |
| `along` | {distance} along |
| `stop_add` | Add {name} as a stop |
| `stop_letter` | Stop {letter} |
| `stop_max` | A trip can have up to 26 stops. |
| `stops_dropped_one` | 1 stop is no longer on the map and was taken off. |
| `stops_dropped_other` | {n} stops are no longer on the map and were taken off. |
| `gmaps` | Open in Google Maps |
| `gmaps_stops_one` | Open in Google Maps with 1 stop |
| `gmaps_stops_other` | Open in Google Maps with {n} stops |
| `gmaps_hint` | Google Maps takes up to 9 stops. Without the Google Maps app, only the first 3. |
| `parts_title` | Google Maps takes 9 stops at a time |
| `parts_body` | Open the first part now. When you reach stop {letter}, open the next part from there. |
| `part` | Stops {first} to {last}, then on to {name} |
| `credit` | Routes: {credit} |
| `osm` | (c) OpenStreetMap contributors |
| `fix` | Fix the map |
| `clear` | Clear this trip |
| `cleared` | Trip cleared. |
| `new` | Plan another trip |
| `saved` | Saved {date}. Needs a connection to change it. |
| `pill_one` | Trip to {name} · 1 place |
| `pill_other` | Trip to {name} · {n} places |
| `pill_hide` | Hide the trip from the map |
| `time_min` | {m} min |
| `time_h` | {h} h {m} min |
| `time_h0` | {h} h |

(`osm` is written with the copyright sign in the catalogue, which is inside the font subset; it is shown here as
"(c)".)

**Rules.**

| Rule | Value |
|---|---|
| Opening | From the Menu row "Plan a trip" (empty, or the saved trip's result); from a place card's "Trip to here" (To set to that place, From to My location, the way asked for at once if a fix and a connection exist); from the trip pill (the result). |
| From and To | Each field opens the same chooser as Places near (S-06): My location (first row, in either field but not both), local place names from 3 characters, the lookup row for a town or postcode (postcodes.io, only on tap or Enter, as D-UX-25), and "Choose on the map" (pick mode, a cross at the centre, `trip.pick_use`). The chosen end shows its name: a place's name, the lookup result's name, `trip.mine`, or `trip.point`. Swap exchanges them. |
| Show the way | Enabled when both ends are set, they are 200 m or more apart (else `trip.same`), My location has a fix of 100 m or better (else `trip.waiting`), the phone is online (else `trip.offline`) and `routing.json` is enabled (else `trip.resting`). One route request (section 5.2). |
| The disclosure | `trip.sends` and `trip.quiet_note` sit under the button whenever the planning part shows, with `{name}` and `{country}` from `routing.json`. No separate dialog: the words are where the action is, as for the lookup row. |
| Ways | One chip per way, in the router's order, the first chosen. A chip or a tap on a grey line on the map chooses a way. With one way there are no chips. |
| Detour chips | 5, 10, 15, 20, 30; default 10; remembered (`ir.trip.detourMin`). Changing it recomputes the list at once and starts a check pass for places not yet checked on this way. |
| Which places | A two-choice select, remembered (`ir.trip.which`). "The ones I chose for alerts" uses the alert settings: alert layers, Highlights only, Only places I have not visited, places on the list always (alerts.md 4.5 `eligible`). "As on the map" uses the map's filters as they are now (S-05) and follows them while the sheet is open. Places marked gone and hidden places are never listed. |
| The list | Section 4.8 decides the rows and order. Each row: a tick box (`trip.stop_add`, 48 px target), the mini pin, the stop letter when chosen, the name, the second line as the list's (S-07), the detour words (4.7), and `trip.along`. A tap on the row (not the tick) opens the place card; the card replaces the sheet, as from the list; the pill brings the trip back at the same scroll. |
| Count line | `trip.count_*` and `trip.stops_*`; then `trip.too_many` when capped, `trip.ruled_out_*` when the roads removed any, and `trip.checking`, `trip.checked` or `trip.check_stopped`. Polite live region, read 1 s after it settles. |
| Stops | A tick adds a stop; letters follow route order and are re-lettered when stops change. The 27th tick is refused with `trip.stop_max` as a snackbar. |
| Open in Google Maps | Always shown in the result, and in the `resting` and `failed` states (with no stops). With 0 to 9 stops one tap opens one link (4.10) through the links port. With 10 or more, the parts dialog (S-28). `trip.gmaps_hint` sits under it. |
| Map | Section S-27. When the result shows, the map fits the chosen way with 24 px padding above the sheet, whose height starts at 45 %. |
| Clear | `trip.clear` deletes the saved trip, removes the way and pins, shows `trip.cleared`, and returns to the planning part with the same ends filled in. |
| Saved trip | Opening with a saved trip shows its result from the phone, with no request. Offline, `trip.saved` replaces the planning controls; the list, the map, the ticks and Google Maps all work. |
| Data updated | The list is recomputed from the saved way against the new data; stops whose place left the map are dropped with `trip.stops_dropped_*`; a checked detour is kept only for a place whose position did not change (4.11). |
| Leaving the app | A check pass pauses while the app is in the background and carries on when it returns; nothing runs in the background. |
| No buzzing | No haptics, sound or notification from any part of this sheet, whatever happens (D-TRIP-14). |

**States**, in the order they are tested: resting; offline (planning); waiting for position; same place; finding;
slow (after 6 s of finding); stopped by the person (back to planning, nothing kept); no route; busy; failed; result
with checking; result checked; result with the check stopped (busy, offline, or a cap reached); none in reach; too many;
saved and offline; data updated with stops dropped.

Accessibility: the detour chips are a radio group named `trip.detour_label`; the ways are a radio group whose
options are named `trip.way_label`; each tick box is named `trip.stop_add`; the stop letter is read as
`trip.stop_letter`; the count line is a polite live region.

Tests:
- [core unit] tripState picks resting, offline, waiting, same and ready in that order
- [component] TripSheet planning part shows the disclosure with the name and country from routing.json
- [component] TripSheet shows each state's words: finding, slow after 6 s, no route, busy, failed, resting
- [component] TripSheet result shows ways only when there are two or more, and the five detour chips with 10 chosen
- [component] TripRow shows the stop letter, the detour words for exact, guess and on the way, and the distance along
- [component] TripSheet count line reads too many, ruled out and check stopped with the right plurals
- [component] The 27th tick shows trip.stop_max and adds nothing
- [browser e2e] Plan York to Newcastle with the stand-in router: the way is drawn, the list shows guesses at once and router times as stretches finish
- [browser e2e] Choosing Way 2 recomputes the list and checks only its own stretches
- [browser e2e] With the network off after planning, reopening shows the saved trip and Google Maps still opens
- [browser e2e] Trip to here from a place card sets To and asks for the way
- [browser e2e] Nothing in any trip flow calls vibration, notifications or the alerts plugin's start and stop

### S-27. The trip on the map (REQ-21, REQ-13)

**Purpose.** Show the chosen way, the other ways, the trip's places and its stops on the map, and let the person
bring the trip back with one tap.

```
 [Menu] [Places near...              ]
 [ Trip to York · 42 places       x ]      <- the trip pill
   ======o=====A==========B====          the chosen way, with stop pins A, B
          \ - - - - - - - /              another way, grey, dashed
   (dot) start            (flag) end
```

| Rule | Value |
|---|---|
| Lines | The chosen way: 5 px, `--route` (new token, the accent at full strength), with a 2 px `--panel` casing. Other ways: 3 px, `--muted`, dashed 6 4; a tap within 16 px chooses it. Start: a filled dot; end: a flag (SVG). |
| Pins | While the trip shows, the map draws only the trip's listed places, with the usual pins and clustering; stops are drawn as pins with their letter. The person's position dot stays. |
| Pill | `trip.pill_*` under the top bar while a trip is kept and the sheet is closed. Tap opens the sheet; its close button (`trip.pill_hide`) hides the trip from the map (the trip stays kept, and the Menu row reopens it). |
| Credits | The attribution strip adds "Routes: {credit}" while a way is drawn. |

Tests:
- [component] TripLayer draws one solid line, dashed others, a dot and a flag, and lettered stop pins
- [component] TripPill reads the place count with the right plural and hides the trip on close
- [browser e2e] Tapping a grey line chooses that way and the chips follow

### S-28. Open in Google Maps in parts (dialog) (REQ-21)

**Purpose.** Hand a trip with more than 9 stops to Google Maps honestly.

```
 Google Maps takes 9 stops at a time
 Open the first part now. When you reach stop I, open the next part from there.
 [ Stops A to I, then on to York   ]
 [ Stops J to M, then on to York   ]
 [ Cancel ]
```

Rules: one button per part (`trip.part`), at most 3 parts (26 stops). Each opens its link (4.10) and closes the
dialog. The dialog's `{letter}` is the last stop of the first part.

Tests:
- [core unit] gmapsLinks splits 10 stops into 9 and 1 and 26 into 9, 9 and 8, each ending at the trip's end
- [component] PartsDialog shows one button per part with the first and last letters

### Changes to existing screens

| Screen | Change |
|---|---|
| S-02 Menu | A row after Nearby alerts: `menu.trip` "Plan a trip", subtitle `menu.trip_sub` "To {name}" when a trip is kept, else `menu.trip_none` "Places along a drive". |
| S-08 Place card | A secondary action `card.trip_here` "Trip to here". When the place is in the kept trip's list, a switch row `card.trip_stop` "A stop on my trip". |
| S-16 Nearby alerts | The vehicle switch becomes `alerts.vehicle` "Quiet when I am driving", shown on when `includeVehicles` is false; hints `alerts.vehicle_hint_mi` "Alerts wait while you go faster than about 13 mph. Once you pass about 25 mph they stay quiet until you have been at walking pace for 2 minutes, so traffic lights stay quiet too." and `alerts.vehicle_hint_km` with 22 km/h and 40 km/h; a line in the status card `alerts.status_driving` "Quiet while you seem to be driving." when the last decision was `speed`; and in the help page `alerts.help_trip` "Driving? Plan a trip instead: it lists the places along the way and never buzzes." |
| S-21 Credits | A row for the router: its `operator`, `credit`, and "Routes from OpenStreetMap data, Open Database Licence 1.0". |
| Privacy notice | Section 8. |

## 4. The rules (core, `core/src/trips/`)

All pure functions with no clock, no network and no platform; the same constants as `TRIP_POLICY`. Geometry uses
alerts.md 4.2's Earth radius `R = 6371008.8` m and `RAD = PI / 180`.

### 4.1 Types

```ts
type LatLon = { lat: number; lon: number }            // degrees
interface Way {                                       // one route from the router
  pts: LatLon[]                                       // decoded shape, at least 2 points
  s: number[]                                         // metres along at each point, s[0] = 0
  t: number[]                                         // seconds along at each point, t[0] = 0
  lengthM: number                                     // s[last]
  timeS: number                                       // the router's summary time
}
interface Projection { offM: number; alongM: number; seg: number; frac: number }
interface Candidate { placeId: string; n: number; lat5: number; lon5: number; offM: number; alongM: number; estS: number }
type Check = { detourS: number } | { unreachable: true }
interface Row { placeId: string; n: number; alongM: number; detourS: number; source: 'road' | 'guess' }
```

### 4.2 Decoding and building a way

- `decodePolyline6(text)`: Google's polyline algorithm with precision 1e6, as Valhalla documents (TR 8). Throws on a
  truncated string.
- `segLen(a, b)` is alerts.md 4.2's distance (equirectangular on the mean latitude). `s[i+1] = s[i] + segLen(pts[i], pts[i+1])`.
- Times from maneuvers: for each maneuver with `begin_shape_index` b, `end_shape_index` e and `time` T, spread T over
  segments b to e-1 in proportion to their length (all of it on the last segment when their total length is 0).
  `t` is the running sum. `timeS` is the summary time; the last `t` may differ from it by rounding and is not
  forced to match.
- `pointAt(way, a)`: the point at `a` metres along, by straight interpolation in latitude and longitude inside the
  segment whose `s` range holds it; `a` is clamped to `[0, lengthM]`.
- `timeAt(way, a)`: the same interpolation on `t`.
- `headingAt(way, a)`: alerts.md 4.2's bearing of that segment, rounded to a whole degree, in `[0, 360)`.

### 4.3 Distance from the way and how far along (`project`)

For a place P: for every segment a-b, put both ends in a flat frame centred on P:
`x = (lon - P.lon) * RAD * cos(P.lat * RAD) * R`, `y = (lat - P.lat) * RAD * R`; then
`frac = clamp(-(a . (b - a)) / |b - a|^2, 0, 1)` (0 when the segment has no length), `q = a + frac (b - a)`,
`offM = |q|`, `alongM = s[i] + frac * segLen(a, b)`. The answer is the segment with the smallest `offM`; a segment
wins only if it is smaller by more than 1e-6 m, so ties go to the earlier segment (a way that passes a place twice
counts the first pass when the two are equally near). The code may use a grid of segments to find candidates fast,
but must give the brute-force answer (a test checks 1,000 random places on the York to Newcastle way).

Worked example (`synthetic-straight`): the way (54.0, -1.0), (54.1, -1.0), (54.2, -1.0); `s` = 0, 11,119.5,
22,239.0 m.

| Place | offM | alongM | seg | frac | Why |
|---|---|---|---|---|---|
| 54.05, -0.98 | 1,305.6 | 5,559.8 | 0 | 0.5 | beside the middle of the first segment |
| 53.99, -1.0 | 1,112.0 | 0.0 | 0 | 0 | behind the start: distance to the start |
| 54.21, -1.01 | 1,288.1 | 22,239.0 | 1 | 1 | beyond the end |
| 54.1, -1.05 | 3,260.1 | 11,119.5 | 0 | 1 | equally near both segments: the earlier wins |
| 54.15, -0.999 | 65.1 | 16,679.3 | 1 | 0.5 | close to the way |

### 4.4 The estimate and the corridor

- `estimateS(offM) = exitPenaltyS + 2 * offM * roadFactor / sideSpeedMps`, with `exitPenaltyS` 120,
  `roadFactor` 1.35, `sideSpeedMps` 13.4 (TR 5.2).
- `corridorM(budgetMin) = (corridorFactor * budgetMin * 60 - exitPenaltyS) * sideSpeedMps / (2 * roadFactor)`, with
  `corridorFactor` 1.5: the distance at which the estimate reaches one and a half times the budget.

| Budget | 5 min | 10 min | 15 min | 20 min | 30 min |
|---|---|---|---|---|---|
| `corridorM` | 1,637.8 | 3,871.1 | 6,104.4 | 8,337.8 | 12,804.4 |

- Candidates (`candidates(way, budget, pointsFile, eligible)`): every record in the grid cells within `corridorM` of
  any segment's bounding box (data.md 2.4's box reader, rows without the 128 limit), that passes `eligible`, with
  `offM <= corridorM`. Each gets its `project` and `estS`. Worked: the place at 54.05, -0.98 has `estS` 383.1 s.

### 4.5 Stretches and anchors (for the check by road)

- `stretchM` 20,000; `leadM` 10,000. `K = max(1, ceil(lengthM / stretchM))`; a candidate's stretch is
  `k = min(floor(alongM / stretchM), K - 1)`.
- Anchor A of stretch k is at `max(0, k * stretchM - leadM)` along; B at `min(lengthM, (k + 1) * stretchM + leadM)`.
- An anchor strictly inside the way (`0 < a < lengthM`) is sent with `heading` = `headingAt(way, a)` and
  `heading_tolerance` 45, so the router does not put it on the other carriageway. The start and the end are sent
  without a heading.
- Which candidates are checked: those of the chosen way not yet checked on it, sorted by `estS` then `placeId`, the
  first 300 (`maxChecksPerPass`). They are grouped by stretch; each group is cut into chunks of `maxTargets` (49). The
  pass sends, for stretches in route order and chunks in `alongM` order: one "out" table (A to the chunk) and one
  "back" table (the chunk to B). It stops after `maxRequestsPerPass` requests, or when the trip has used
  `maxRequestsPerTrip`.
- Worked (`synthetic-straight`): `lengthM` 22,239.0, K = 2. The place at 5,559.8 m is in stretch 0: A is the start
  (0 m, no heading), B is the end (min(22,239.0, 30,000) = 22,239.0 m, no heading). A place at 16,679.3 m is in
  stretch 0 as well (floor(16,679.3 / 20,000) = 0). For a 322 km way, K = 17.

### 4.6 The detour by road

`detourS = out + back - (timeAt(B) - timeAt(A))`, floored at 0, where `out` is the table's time from A to the place
and `back` from the place to B. Either `null` makes the place `unreachable`.

Worked (`synthetic-straight`, way time 600 s spread evenly): out 400 s, back 380 s, `timeAt(B) - timeAt(A)` 600 s:
`detourS` = 180 s. With a 5-minute budget, the estimate (383.1 s) would have left the place out; the place is inside
the 5-minute corridor (1,305.6 <= 1,637.8), is checked, and is listed at "About 3 min extra".

### 4.7 Rounding and words

| Source | Rule | Words |
|---|---|---|
| Road, `detourS < 60` | | `trip.detour_on` "On the way" |
| Road | `n = ceil(detourS / 60)` | `trip.detour_exact` "About {n} min extra" |
| Guess | `n = max(5, 5 * floor(estS / 300 + 0.5))` | `trip.detour_guess` "About {n} min extra (a guess)" |

Whether a place is listed is decided on the unrounded seconds: road `detourS <= budget * 60`, guess
`estS <= budget * 60`. Examples: road 180 s reads "About 3 min extra"; road 541 s "About 10 min extra"; guess 383.1 s
"About 5 min extra (a guess)"; guess 776.9 s "About 15 min extra (a guess)" (and is not listed with a 10-minute budget).

Times of the whole way (`fmtTripTime(s)`): `m = round(s / 60)`; under 60, `trip.time_min`; else `h = floor(m / 60)`,
`r = m % 60`, `trip.time_h0` when `r` is 0, else `trip.time_h`. 7,146 s reads "1 h 59 min". Distances use
`fmtDistance` (D-UX-05): 148 km reads "92 mi".

### 4.8 The list (`tripRows`)

1. For each candidate of the chosen way: if it has a road check, use it (unreachable: leave it out and count it in
   `ruledOut` when its guess was within the budget); else use the guess.
2. Keep rows within the budget (4.7).
3. `ruledOut` also counts places whose guess was within the budget and whose road detour is not.
4. If more than `maxRows` (150) remain, keep the 150 with the smallest detour (ties: `alongM`, then `placeId`), and
   report `capped: { shown: 150, of: n }`.
5. Order: `alongM` rounded to the metre ascending, then `detourS` ascending, then `placeId` (code-point order).

### 4.9 Stops

`stops` is a set of place ids. Letters: the stops sorted by the row order of 4.8 (a stop no longer in the rows keeps
its place by its own `alongM`), lettered A to Z. At most 26.

### 4.10 The Google Maps links (`gmapsLinks`)

- Coordinates: `fmtCoord(lat5, lon5)` writes each as an integer of 1e-5 degree with a sign, an integer part, a point
  and exactly five digits (`5395990` gives `53.95990`, `-108730` gives `-1.08730`), joined by `%2C`. No floating-point
  formatting.
- Parts: stops in letter order, cut into runs of 9. Part 1's `origin` is the start, left out when the start is My
  location (Google Maps then uses the phone's position); later parts leave `origin` out (they are opened from the
  last stop reached). Every part's `destination` is the trip's end. `waypoints` is the part's stops joined by `%7C`.
  `travelmode=driving`. No `dir_action`, so Google Maps shows its way before navigating.
- Form: `https://www.google.com/maps/dir/?api=1` then `&origin=` (if any), `&destination=`, `&waypoints=` (if any),
  `&travelmode=driving`, in that order.
- Worked: from a looked-up town at 54.97830, -1.61780, to 53.95990, -1.08730, stops at 54.08460, -1.74610 and
  54.17840, -1.53800:
  `https://www.google.com/maps/dir/?api=1&origin=54.97830%2C-1.61780&destination=53.95990%2C-1.08730&waypoints=54.08460%2C-1.74610%7C54.17840%2C-1.53800&travelmode=driving`
- The link is opened through the links port (ux.md S-24) exactly as built.

### 4.11 The kept trip

```json
{
  "format": 1,
  "madeAtMs": 1796810000000,
  "router": "FOSSGIS",
  "from": { "kind": "mine", "label": "", "lat5": 5497830, "lon5": -161780, "placeId": null },
  "to": { "kind": "place", "label": "York Minster", "lat5": 5396230, "lon5": -108200, "placeId": "osm:w123" },
  "ways": [ { "shape": "<polyline6>", "times": [[0, 0], [15, 37.708]], "lengthM": 147834, "timeS": 7145.797 } ],
  "way": 0,
  "detourMin": 10,
  "which": "alerts",
  "checks": { "0": { "osm:n456": { "lat5": 5408460, "lon5": -174610, "detourS": 412 } } },
  "stops": ["osm:n456"]
}
```

| Field | Rule |
|---|---|
| `kind` | `mine`, `lookup`, `place` or `point`. For `mine`, the position used when the way was asked for. |
| `ways[].times` | Pairs of shape index and seconds along at that index, one per maneuver boundary; `t` is rebuilt from them (4.2). |
| `checks` | By way index, then place id. `detourS` is an integer, or `null` for unreachable. A check is used only while the place's `lat5` and `lon5` equal the data's. |
| Size | About 10 to 25 KB for 200 miles (a 148 km shape is 8.7 KB, TR 8). |
| Expiry | Deleted when `now - madeAtMs` is 30 days or more, checked on start and on opening the sheet. |
| A file that cannot be read | Deleted, and the sheet opens empty. |

Tests:
- [core unit] decodePolyline6 gives the recorded points of york-newcastle and rejects a cut string
- [core unit] wayFrom spreads maneuver times by length and puts zero-length maneuvers on their last segment
- [core unit] project gives the five synthetic-straight answers and the earlier pass on synthetic-loop
- [core unit] project with the segment grid equals brute force for 1,000 random places on york-newcastle
- [core unit] corridorM gives the five budgets' values and estimateS gives 383.1 s for 1,305.6 m
- [core unit] stretches and anchors: K, A and B, headings inside the way and none at the ends
- [core unit] checkPlan orders stretches by route, chunks at 49, stops at 40 requests and at 120 for the trip
- [core unit] detourS from out, back and the stretch time, floored at 0; a null is unreachable
- [core unit] detour words for on the way, exact and guess, and listing on unrounded seconds
- [core unit] tripRows order, the cap of 150, ruled-out counting and unreachable places
- [core unit] stop letters follow route order, re-letter on change and refuse a 27th
- [core unit] gmapsLinks golden strings for 0, 2, 9, 10 and 26 stops, with and without My location as the start
- [core unit] fmtCoord writes negative longitudes and five digits without floating point
- [core unit] kept trip round trip, expiry at 30 days, checks dropped when a place moved, unreadable file deleted
- [core unit] golden routes: each recorded route gives its expected rows for each budget

### 4.12 Golden fixtures (`core/fixtures/trips/`)

Recorded once by hand with `scripts/app/record-trip-fixture.mjs` (asks the real router, at least 2 s apart, and
writes only the fields 5.3 reads); never run by the build or CI. Each `*.expected.json` lists, per budget and per
"which", the rows (place id, `alongM` to the metre, `detourS`, source) and the counts; the places are a small
synthetic set in the fixture, not the real database.

| Fixture | Proves |
|---|---|
| `synthetic-straight` | 4.3, 4.5 and 4.6 worked examples (hand-made way, no router). |
| `synthetic-loop` | A way that passes a place twice: the first pass counts. |
| `york-newcastle` | The A1(M): a place 1 km from the motorway between junctions has a road detour far above its guess; one beside a junction is "on the way"; one across the river Ure needs a bridge; one behind the start and one beyond the end. Two ways. |
| `lancaster-carlisle` | The M6 over Shap: long gaps between junctions; heading keeps anchors on the right carriageway. |
| `bristol-cardiff` | The Severn: a place on the far shore 3 km away is "further by road". |
| `farne-unreachable` | A target with no road comes back `null` and is left out. |
| `tables-429` | A pass that meets a 429 stops and keeps guesses. |

## 5. What crosses the wire

### 5.1 The queue

One `RouterQueue` per app (core, with the clock port): one request in flight; the next starts no earlier than
`minGapMs` after the previous one started; a pass is a list of requests run in order and can be cancelled. Requests go
through the HTTP port (`core/src/ports/http.ts`) with `credentials` omitted, no cookies, the WebView's User-Agent,
and nothing in the address but the path.

| Request | Time-out | Retry | On failure |
|---|---|---|---|
| Way (`/route`) | 20 s | Once after 3 s on a transport error or a 5xx | `failed`; 429: `busy`; 400 with `error_code` 442, 443, 170 or 171, or an empty `trip`: `noroute`; other 4xx: `failed` |
| Table (`/sources_to_targets`) | 15 s | Once after 3 s on a transport error or a 5xx | The pass stops; the remaining places keep their guess; `check_stopped`. A 429 also stops further passes on this trip until the sheet is reopened. |

"Slow" shows after 6 s of finding a way. The person's "Stop looking" cancels the way request (its answer is
ignored if it arrives).

### 5.2 The way

`POST {base}/route`, `Content-Type: text/plain;charset=UTF-8`, body:

```json
{"locations":[{"lat":54.97830,"lon":-1.61780,"type":"break"},{"lat":53.95990,"lon":-1.08730,"type":"break"}],
 "costing":"auto","directions_type":"maneuvers","units":"kilometers","alternates":2,"id":"way"}
```

Read from the answer, and nothing else: `trip.summary.time`, `trip.summary.length`, `trip.legs[0].shape`,
`trip.legs[0].maneuvers[].time`, `.begin_shape_index`, `.end_shape_index`; the same from each `alternates[].trip`. A
way with more than one leg, or a shape under 2 points, is treated as `noroute`. Street names and instructions are
dropped at once and never stored.

### 5.3 The tables

`POST {base}/sources_to_targets`, same header. "Out":

```json
{"sources":[{"lat":54.21540,"lon":-1.46020,"heading":352,"heading_tolerance":45}],
 "targets":[{"lat":54.08460,"lon":-1.74610},{"lat":54.17840,"lon":-1.53800}],
 "costing":"auto","verbose":false,"id":"o3.1"}
```

"Back" has the chunk as `sources` and B as the single `target`. Read: `sources_to_targets.durations` (seconds; a 1 by
n array for out, n by 1 for back); `null` is unreachable. The `id` is `o` or `b`, the stretch number, a point, the
chunk number, and is checked against the answer.

### 5.4 What is sent, to whom, and what is kept

| What | Sent to | Kept by the app |
|---|---|---|
| The start and the end, to 5 decimals | The router, in the way request | In the kept trip, on the phone, 30 days |
| Anchors along the way, with headings | The router, in tables | No (recomputed from the way) |
| Positions of the candidate places (public places from our data) | The router, in tables | Their checked detours, in the kept trip |
| The phone's internet address, the User-Agent | The router, as with any request | |
| The end and the stops, in a Maps link | Google, only when the person taps | |

Never sent: place names or ids, layers, visited or wanted marks, the account, any token, the person's position other
than as the trip's start, anything to our server. Never kept: the router's answers beyond the fields above, street
names, instructions, any log of requests.

## 6. Alerts by what the person is doing

### 6.1 The setting

`includeVehicles` keeps its name and default (`false`). The switch in S-16 is shown inverted, as "Quiet when I am
driving", on. Off means alerts at any speed (as `includeVehicles: true` today): a passenger, a bus.

### 6.2 The driving latch (alerts.md 4.4, both engines)

New volatile state (empty on every start of the engine): `driving` (false) and `slowSinceMs` (null). New policy
constants: `drivingLatchMps` 11.0, `drivingExitMps` 2.5, `drivingExitHoldMs` 120000; `policyVersion` becomes 2.

After step 5 (speed), before step 6:

```
5b. if dt != null and dt > drivingExitHoldMs and (vInst == null or vInst <= drivingExitMps):
        driving = false; slowSinceMs = null                       (a long gap ending slow: the hold has passed)
    if speedSmooth != null:
        if speedSmooth > drivingLatchMps: driving = true; slowSinceMs = null
        else if driving:
            if speedSmooth <= drivingExitMps:
                if slowSinceMs == null: slowSinceMs = f.elapsedMs
                if f.elapsedMs - slowSinceMs >= drivingExitHoldMs: driving = false; slowSinceMs = null
            else: slowSinceMs = null
```

Step 10 becomes: if not `includeVehicles` and ((`speedSmooth != null` and `speedSmooth > speedGateMps`) or `driving`):
clear streaks, return `none('speed')`. An accepted jump (step 4) leaves `driving` as it was. Nothing is marked told
while quiet, so places passed while driving can still be told later on foot (unchanged).

In words: alerts wait while the person goes faster than 13 mph (as now); once they have gone faster than about 25 mph
they stay quiet until they have been at walking pace or slower for two minutes, or the phone had no fix for two
minutes and then reports walking pace. Cycling (D-TRIP-18): the gate as now; only a sustained 25 mph latches.

### 6.3 New trace fixtures (alerts.md 4.9; both languages)

| File | Proves |
|---|---|
| `driving-lights` | 13 m/s, then 60 s stopped 40 m from a place, then on at 13 m/s: no alert. |
| `driving-park-walk` | 13 m/s, stop, walk at 1.3 m/s past a place: none at 100 s after slowing, an alert after 120 s. |
| `driving-gap` | 13 m/s, no fixes for 10 minutes, then a trusted walking fix inside a radius: an alert. |
| `driving-queue` | 13 m/s, then 3 minutes at 1 to 4 m/s: quiet throughout (speed above 2.5 resets the hold). |
| `cycle-no-latch` | 5.5 m/s with stops: alerts as today; 7 m/s: none. |
| `cycle-descent` | 12 m/s for 30 s, then 5 m/s past a place 60 s later: none (latched). |
| `vehicles-allowed` | `includeVehicles: true`: the latch changes nothing. |

### 6.4 What is not done

A quiet list of the places passed on a drive is not in this version (section 12). Activity recognition and Android
Auto detection are not used (D-TRIP-19).

## 7. Words for alerts (S-16 changes)

| key (prefix `alerts.`) | text |
|---|---|
| `vehicle` | Quiet when I am driving |
| `vehicle_hint_mi` | Alerts wait while you go faster than about 13 mph. Once you pass about 25 mph they stay quiet until you have been at walking pace for 2 minutes, so traffic lights stay quiet too. |
| `vehicle_hint_km` | Alerts wait while you go faster than about 22 km/h. Once you pass about 40 km/h they stay quiet until you have been at walking pace for 2 minutes, so traffic lights stay quiet too. |
| `status_driving` | Quiet while you seem to be driving. |
| `help_trip` | Driving? Plan a trip instead: it lists the places along the way and never buzzes. |

## 8. Privacy notice and Data safety

Added to "What stays on your phone": "your last trip".

Added to "What leaves your phone, and when", after the postcodes.io line:

> - When you plan a trip, the start and the end of your journey, points along the way, and the positions of places
>   near it go to the route service named on the trip screen (today FOSSGIS e.V., in Germany), with your phone's
>   internet address. That service keeps requests in its logs. Nothing about your trip goes to our server. Your last
>   trip is kept on your phone only, and is forgotten after 30 days or when you clear it.
> - When you tap "Open in Google Maps", the end of your trip and the stops you chose are handed to Google Maps,
>   which then works as it always does.

Data safety (the owner fills the form; handover lists it): Location, Precise location: collected; optional; purpose
App functionality; not processed ephemerally (the router keeps logs); not shared (sent on the person's own action,
with the disclosure on screen; TR 6). No new data type. No new permission.

Tests:
- [core unit] the privacy notice contains the trip paragraph, names the router from the bundled routing.json and says 30 days
- [browser e2e] planning a trip sends requests only to the router's address, and none to our server or anywhere else (network log)

## 9. Tests by level

| Level | Tests |
|---|---|
| core unit | Section 4.11's list (15); tripState; RouterQueue spacing, one in flight and cancellation with a fake clock; way and table parsing, ids checked, errors mapped (442, 443, 170, 171, 429, 5xx, transport) with retries; routing.json validation (each rule, unknown keys, kept copy on a bad file); eligibility for "alerts" and "map"; the privacy notice line; engine traces of 6.3 (TypeScript); `policy.json` version 2. |
| app unit | TripStore on preferences and file, expiry on start; the router adapter sends `text/plain`, omits credentials and never calls the API client of our server; the check pass pauses in the background and resumes; the trip controller recomputes on detour, way and filter changes. |
| component | S-26 (6), S-27 (2), S-28 (1); AlertSettingsForm shows "Quiet when I am driving" on for `includeVehicles: false` and the status line when driving. |
| browser e2e | S-26 (5), S-27 (1), privacy network log (1); with a stand-in router: a Playwright route handler answering from the golden fixtures. |
| JVM | The Kotlin engine runs the traces of 6.3 and reads `policy.json` version 2. |
| Robolectric | None new. |
| data build | `routing.default.json` validates against the rules of 2.2. |
| server | None in this version. |
| emulator | None new (the latch is proved by traces). |
| by hand, once | One real route (REQ-21): plan a real drive on a phone, compare the way with Google Maps' for the same ends, open the stops in Google Maps, and note the result in `docs/app/reviews/`. |

## 10. What this needs from the others

| Section | Needs |
|---|---|
| ux.md | S-26 to S-28 into its list; `LAYER.TRIP`; the Menu row, the card's "Trip to here" and "A stop on my trip", the S-16 words of section 7; the `--route` token; the trip pill in the z-order with the other map pills; the credit strip's routes line. |
| alerts.md | Step 5b and step 10 of 6.2, the three constants, `policyVersion` 2, the traces of 6.3 in both languages; a way for the page to know the last decision was `speed` (for `alerts.status_driving`). |
| data.md | `routing.json` beside the data files (published by the same step as `ads.json`); the backup rules exclude `trip/`; the box reader of 2.4 without the 128-row limit for corridor queries, run in the worker. |
| architecture.md | A `RoutingPort` (fetch and keep `routing.json`, like the ads port) and a `TripStore` port (native: `Directory.Data/trip/last.json`, excluded from backup; browser: `localStorage` key `ir.trip.v1`), both in Services with fakes; the corridor and list work in the existing worker. |
| server.md | Nothing now. If the owner switches to our own router (2.3): the two pass-through routes, no body logging, a test that proves it. |
| testing.md | The stand-in router for browser tests; the golden route recorder kept out of CI. |
| handover.md | Owner decisions of section 11; the Data safety answer of section 8. |
| Privacy notice (`core/text/privacy.en-GB.md`) | The paragraph of section 8. |

## 11. Open issues (each with the default taken)

| # | Issue | Default |
|---|---|---|
| 1 | FOSSGIS allows commercial use only where routing is not a substantial part of the offer, and not for high-traffic use. The app shows advertisements. | Read as allowed: free app, own advertisements only, routing one optional screen, few users. If network advertising (I-21) is switched on, or trips become common, move to our own Valhalla (2.3) by editing `routing.json`. The owner may also write to FOSSGIS (`info@fossgis.de`) to ask; nobody has. |
| 2 | FOSSGIS's privacy policy could not be read; how long its logs are kept is unknown. | The notice says the service keeps requests in its logs, without a period. |
| 3 | FOSSGIS's own table limits are not published. | Requests stay within Valhalla's defaults (49 targets, under 400 km); a 400 on a table stops the pass and keeps guesses. |
| 4 | Whether the router accepts `text/plain` POSTs for ever. | Measured today (TR 8). If it stops, the adapter falls back to `GET ?json=` for that pass and the review log notes it. |
| 5 | The estimate's constants (120 s, 1.35, 13.4 m/s) are guesses. | Kept; tuned once against the recorded golden routes, then frozen in `TRIP_POLICY`. |
| 6 | The driving thresholds (11 m/s, 2.5 m/s, 2 minutes) are guesses. | Kept; the traces pin them; revisit after the owner's first drives. |
| 7 | The start of a trip from home is a home address sent to a third party. | Said plainly beside the button; typing a town instead is one tap away. No rounding (it would break the start of the way). |
| 8 | Whether the Google Maps app keeps all 9 stops when started from a link on every phone. | Trusted to the guide (TR 2.4); checked in the by-hand test. |
| 9 | Memory of our own Valhalla on the shared machine is an estimate. | Measured before any switch; not built now. |

## 12. Not in this version

- Walking, cycling or public transport trips.
- Choosing a way through a chosen town ("via"), or more than two ends.
- Re-routing the way through the chosen stops (the list stays against the way without stops; Google Maps routes the
  stops).
- Our own router on the server (2.3), and any hosted router needing an account (openrouteservice, Geoapify).
- Showing the trip on a Google map, or any use of Google's routing.
- A quiet list of the places passed on a drive ("you passed these"): it needs the engine to keep searching while
  quiet and to keep a history of where the person went, so it is not nearly free.
- Activity recognition, Android Auto detection, and any automatic switch between trip and alerts.
- Several kept trips, naming or sharing a trip, exporting a trip as GPX.
- Traffic or time-of-day in the router's times.
