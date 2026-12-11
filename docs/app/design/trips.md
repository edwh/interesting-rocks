# Trips, and alerts by what you are doing: design

Status: design, 9 December 2026; brought into line with the app as released on 10 December 2026 (version 0.6.0, on
both stores) and given a build plan (section 13) the same day. Nothing of it is built. Owner of this section: trips.
Satisfies REQ-21 (alerts by what you are doing, and trips), and takes its share of REQ-12 (nearby alerts), REQ-13
(usage rights), REQ-14 (privacy) and REQ-15 (tests). Research is cited as "TR" with its section
(`../research/trips.md`); requirements readings 14 and 37 and decisions I-23 and I-54 to I-57 are the starting point.
Screens follow `ux.md`'s form and continue its numbering (S-28 onwards: S-26 and S-27 are Add a place and Add a
comment); engine changes are written against `alerts.md` section 4.

The owner's words (9 December 2026): "If I'm walking, I will want alerts within a certain distance. If I'm driving,
I'm generally not going to want alerts because I'm driving. But ideally, I would be able to put in a destination, see
the Google Maps route that I'm likely to take, and identify anything within a certain detour time of my route, but no
buzzing alerts." How he works: "Don't get bogged down in detail, get a public testing version out, keep improving.
Don't let best be enemy of the good." So it is built as two slices, each released alone (decision I-55): first
"Quiet when I am driving" (sections 6 and 7), which needs no route service; then trips.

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
- Test ids are those of section 9's table (`CU-TRIP-nn`, `AU-TRIP-nn`, `CT-TRIP-nn`, `BE-TRIP-nn`, `EM-TRIP-nn`, and
  for the engines the alerts ids `CU-ALERT-nnn`, `JV-ENGINE-nn`, `JV-FIX-nn`, `JV-POLICY-nn`).

## 1. Decisions

| Id | Decision | Reason | Req |
|---|---|---|---|
| D-TRIP-01 | The router in this version is the public Valhalla server of FOSSGIS e.V. (`https://valhalla1.openstreetmap.de`), asked directly by the phone. No account, no key, no cost. Built and released against it although the app carries network advertising (decision I-54). | The only router that works today with no account of the owner's, within its published rules, and offers both routes and tables of travel times (TR 3.1, 8). Google's routes may not be used beside our map (TR 2.1). Its terms, read again on 10 December 2026, allow commercial use where the service is not a substantial part of the offering (section 2.1). | 21 |
| D-TRIP-02 | The router's address, name and limits come from `routing.json`, published at the data address and bundled in the app; it can switch the router or turn trip planning off without an app release (section 2.2). | FOSSGIS asks that its addresses not be hard-coded in the app (section 2.1); the owner can move to our own router later, or stop trips at once, by editing one file. | 21 |
| D-TRIP-03 | Fallbacks. A detour the router could not check keeps the phone's own estimate, marked as a guess. When no way can be had (offline, refused, switched off), "Open in Google Maps" still opens the journey with no stops. The service fallback is a Valhalla of our own on the server, described in section 2.3 and not built in this version. | The list is useful with no signal; the person can always reach Google's route; nothing depends on one free server staying up. | 21 |
| D-TRIP-04 | No Google route, time or table is ever asked for. Google Maps receives the journey only through a Maps link the person taps. | Google's terms forbid using its routing beside a non-Google map; the link needs no key and costs nothing (TR 2.1, 2.4). | 13, 21 |
| D-TRIP-05 | A trip is planned and shown in one sheet over the map, `LAYER.TRIP`, opened from the Menu ("Plan a trip"), from a place card ("Trip to here") and from the trip pill on the map. On a wide window the sheet is a side panel, as the list is (ux.md 1.5). | The way must be seen on the map while the list is read; the sheet pattern is the list's and Places near's. | 21 |
| D-TRIP-06 | Car journeys only. | Walking is what alerts are for; the owner's trips are drives. | 21 |
| D-TRIP-07 | The router's alternative ways (up to 2) are drawn and can be chosen. | The open router's way is not always the road the person will take (TR 4); choosing is the honest remedy. | 21 |
| D-TRIP-08 | Detour choices 5, 10, 15, 20 and 30 minutes; default 10; the choice is remembered. | The owner's "a certain detour time"; 10 minutes keeps a 200-mile list to about a hundred places with the alert layers (TR 5). | 21 |
| D-TRIP-09 | Which places: "The ones I chose for alerts" (default) or "As on the map". | The trip is the driving counterpart of alerts; with every layer on, a 200-mile route has thousands of places (TR 5). | 21 |
| D-TRIP-10 | Detours are worked out twice: at once on the phone from distance and typical speed (a guess), then by road with the router, stretch by stretch in route order, each guess replaced as its stretch is checked. | Instant and offline first, right by road second (TR 5.4). | 21 |
| D-TRIP-11 | The list is in route order. At most 150 rows; at most 300 places checked by road per pass, 40 requests per pass and 120 per trip. | Readable; polite to a free server; bounded time (TR 5.3). | 21 |
| D-TRIP-12 | Stops are chosen by a tick in the list or a switch on the card, lettered A, B, C... in route order (A is the first stop), at most 26. "Open in Google Maps" takes 9 stops a link; with more, the journey is opened in parts, each part ending at the trip's end. | Google Maps' own limit of 9 (3 in a browser) (TR 2.4); letters follow the owner's habit that A is the first stop. | 21 |
| D-TRIP-13 | The last trip is kept on the phone only, outside backups (on an iPhone or iPad too), and forgotten 30 days after it was made or when cleared. | It works with no signal; a trip can hold a home address. | 14, 21 |
| D-TRIP-14 | Nothing buzzes in a trip. Trip code has no path to vibration, sound or notifications, and a trip neither starts nor stops exploring. | The owner: "no buzzing alerts". | 21 |
| D-TRIP-15 | Requests to the router: one at a time, at least 1.1 s apart, POST with `Content-Type: text/plain`, a `User-Agent` header naming the app and a `Referer` header with the app's website, both set by the router adapter, no cookies or credentials, coordinates to 5 decimals; only the coordinates the rules below name are ever sent. | FOSSGIS: one request a second, a User-Agent identifying the application (a library's own is not enough), a referrer where technically possible (section 2.1). On the phone the HTTP port is the native call, which does not carry the web view's agent, so the adapter sets it (section 5.1). | 14, 21 |
| D-TRIP-16 | Our server takes no part in trips in this version beyond serving `routing.json`. When it hosts or passes on routing, it must not log, keep or forward anything but the request itself, and keeps no coordinates once the answer is sent. | Position never reaches our server (REQ-14). | 14 |
| D-TRIP-17 | The alert setting is shown as "Quiet when I am driving", on by default (stored as today's `includeVehicles: false`). With it on, the engine is quiet while the smoothed speed is above 6 m/s, as now, and also from the moment the phone has really travelled faster than 11 m/s for 20 seconds until the person has walked 80 m, or 5 minutes have passed since it last travelled faster than the gate's 6 m/s (the driving latch, section 6.2, as corrected after two reviews: decision I-63). | Mends alerts at stops after faster travel (traffic lights, junctions, a queue that moves in bursts) without a new permission (TR 7); a car at walking pace, as in a slow car park, cannot be told from a walker (6.2). | 12, 21 |
| D-TRIP-18 | No separate cycling mode: under 13 mph a cyclist gets alerts as a walker does; above it the gate is quiet as today; only a sustained 25 mph latches (20 seconds of net travel, never a burst of a few seconds), and then for twenty minutes at most (five minutes after the rider last passed 13 mph, counted for a quarter of an hour after the descent). | Speed cannot tell a fast cyclist from a slow car; this changes nothing for cyclists today except for up to twenty minutes after a long fast descent. | 12, 21 |
| D-TRIP-19 | No activity recognition, no `ACTIVITY_RECOGNITION` permission, no Android Auto detection in this version. | A dangerous permission, Play services in the alert path and Play's health-data rules, for a small gain over the latch (TR 7.2, 7.3). | 12, 14 |
| D-TRIP-20 | The privacy notice gains a trip paragraph (section 8). No answer declared to Google Play or to Apple changes, and no permission is new (section 8.2, decision I-57). | Precise location is already declared on both stores as collected, for app functionality, and on Play as shared; the stores' definitions as read on 10 December 2026 add nothing a trip would change. | 14 |
| D-TRIP-21 | The trip sheet carries the router's credit, the OpenStreetMap credit linked to its copyright page and a "Fix the map" link; Credits lists the router. | FOSSGIS terms and the ODbL (section 2.1, TR 3.3). | 13 |

## 2. The routing source

### 2.1 This version

FOSSGIS Valhalla, asked by the phone, within FOSSGIS's terms. The terms were read again on 10 December 2026 at
`https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/` (source [F1] of the research; the page shows no
date; read in headless Chromium, as a plain fetch meets a bot check). They apply to "the FOSSGIS e.V. routing servers
(routing.openstreetmap.de, valhalla1.openstreetmap.de)". Their English version says, word for word:

- On commercial use: "Commercial use is only permitted if the use of the services does not constitute a substantial
  part of an online offering. Example of a non-substantial part: Directions sketches on websites."
- On traffic: "Websites with high traffic volumes are generally not permitted to use our services." "Mass downloading
  of data is prohibited." "Maximum one request per second." "Maximum two downloading connections. (Unmodified settings
  of standard web browsers are acceptable.) Scripts are limited to one connection."
- On identification: "Valid HTTP User-Agent identifying the application. User agents of libraries are not sufficient.
  Impersonating another application will result in immediate blocking." "A valid origin indication (HTTP Referrer)
  where technically possible."
- On what must be visible: "Clear display of attribution as required by the license and the OpenStreetMap Foundation
  guidelines." "Include a link to https://www.openstreetmap.org/fixthemap to allow your users to report and correct
  errors in our data." "For websites, an email address of the operator must be easily identifiable and directly
  reachable in order to contact them if necessary. For apps, this applies to the app website and its entries in app
  stores." "Explicitly recommended: The URLs of our services should not be hardcoded into the app."
- On the service: "We reserve the right to discontinue services at any time without stating reasons or providing
  advance notice." "permission to use the services may be revoked by us at any time without stating reasons." "each
  service is backed by only a single server. We do not guarantee availability." The ban on apps without consent is
  written for the tile server only.

**Read as allowed** (decision I-54): trip planning is one optional screen of a map of places, not a substantial part
of the offering, and the app has a handful of users. The advertisements in the app (I-21, I-38) make it commercial;
the terms permit that where routing is not a substantial part. `routing.json` stays the switch that turns trip
planning off or moves it without an app release, and a router of our own (2.3) follows if journeys become common or
FOSSGIS objects. This replaces the default first written for open issue 1 ("If network advertising (I-21) is switched
on, or trips become common, move to our own Valhalla") and the last sentence of I-23.

| FOSSGIS rule | How the app meets it |
|---|---|
| OpenStreetMap credit and a link to `https://www.openstreetmap.org/fixthemap` | The trip sheet's credit line (S-28: `trip.osm` opens `https://www.openstreetmap.org/copyright`, `trip.fix` the fix-the-map page), the map's credit strip while a way is drawn (S-29), and the Credits page (S-21). |
| Operator's email easy to find on the app's website and store entries | Website: `hello@interesting-rocks.org` as a mail link on the home page and at the top of the support page (`site/app/pages/index.vue`, `support.vue`): met. Google Play: the store listing's contact email, the same address, published on 9 December 2026 (`../store/play-declarations.md` 17): met. App Store: Apple's product page has no email field; its support link opens the support page, whose first lines give the address. Read as met, and made plain at the trips release: the App Store description ends with the address (build step 12). |
| URLs not hard-coded in the app | `routing.json` (2.2) from the data address; the bundled copy is only the first default. |
| A User-Agent identifying the application | The router adapter sets `User-Agent` to `config.userAgentToken`, `InterestingRocks/<version> (+https://interesting-rocks.org/)` (architecture.md 4), on every request. The web view's appended agent (`capacitor.config.ts`) does not reach the native HTTP call, so it is not relied on (5.1). |
| A referrer where technically possible | The adapter sets `Referer` to `config.websiteUrl`. |
| At most two connections, scripts one | One request in flight (D-TRIP-15). |
| One request a second | At least `minGapMs` (1,100 ms) between the starts of two requests. |
| No mass downloading; no high-traffic sites | At most 40 requests a pass and 120 a trip; nothing in the background. |
| Commercial use only if not a substantial part of the offer | Read as within the rule (I-54, above). The owner is told (section 14) and may say otherwise. |
| May be withdrawn at any time | `routing.json` `enabled: false` (or another `base`) on the server; the sheet then rests and Google Maps still opens (D-TRIP-03). |

Cost: nothing. What the owner must set up: nothing.

### 2.2 `routing.json`

**Where it lives** (decision I-56). One committed file, `mobile/public/routing.default.json`, is both the copy bundled
in the app and the source of the published copy. The published copy is `routing.json` in the server's `DATA_DIR`,
served at the data address (`{dataUrl}routing.json`, in a release `https://interesting-rocks.org/data/routing.json`) by
E26, which serves any plain `.json` name there today (api.md 14). It is put there by hand as the data files are (the
private hosting notes record it), and changed there to switch the router or rest trip planning; the same change is
then committed to the default for the next release. E26 serves every name but the manifest as
`public, max-age=31536000, immutable`, because data files carry their version in their names; `routing.json` and
`ads.json` do not, so E26 serves both as `no-cache`, as the manifest (a small server change, build step 7). An iPhone's
native HTTP layer keeps responses by those headers, so without it a switched-off router could stay switched on for a
year. Like the manifest, `routing.json` and `ads.json` take no download slot, so the switch is answered even while
the large data files' downloads fill every slot (SV-DATA-24, SV-DATA-25; built on 11 December 2026, and live with
the next release of the server).

**How the phone gets it.** Not "with the ads list": the owner's own advertisement list (`ads.json`) is still fetched by
the `ads` job (`core/src/ads/adsJob.ts`, I-21 item 2) beside Google's kit, but nothing publishes it and nothing ties
the two. `routing.json` has a port and a job of its own in the same pattern: `RoutingPort` (`kept`, `refresh`,
`lastFetchAt`, as `AdsPort` in `core/src/ports/ads.ts`) and the job `routing` (as `AdsJob`: the first time the app is
online after it starts, then at most once a day; needs no sign-in and not the account server). It fetches with a
plain GET through the HTTP port (on the phone the native call, so never from the web view's cache), keeps the last
good copy in preferences under `ir.routing.v1` and the time of the last try under `ir.routing.tried.v1`. A copy with
no data address (`not_configured`), a 404 or a file that breaks a rule uses the kept copy, else the bundled default.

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
| `enabled` | Boolean. `false` shows the "resting" state (S-28) and sends nothing. |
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

New route and layer constants (ux.md 1.4): `LAYER.TRIP` = `trip` (sheet, S-28), and pick mode `LAYER.PICK` (S-12,
also used by Add a place, S-26) is reused. Back order (ux.md 1.2): the trip sheet is an ordinary sheet (row 5); pick
mode opened from it returns to it (row 3). On a wide window (ux.md 1.5) the sheet is a side panel at the left, as the
list is, and the map fits the way in the part beside it. Like every sheet it ends above the advertisement slot, and
Google's banner is hidden while it is open (I-21, I-38). Planning a trip needs no account: it writes nothing of the
person's own to our server (I-25 covers marks and reports).

### S-28. Plan a trip (sheet) (REQ-21, REQ-14)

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
"(c)". The text lint reads "Maps" in "Google Maps" as a capital inside a sentence; build step 4 adds `Maps` to the
lint's list of names, as `Play` is there for Google Play.)

**Rules.**

| Rule | Value |
|---|---|
| Opening | From the Menu row "Plan a trip" (empty, or the saved trip's result); from a place card's "Trip to here" (To set to that place, From to My location, the way asked for at once if a fix and a connection exist); from the trip pill (the result). |
| From and To | Each field opens the same chooser as Places near (S-06): My location (first row, in either field but not both), local place names from 3 characters, the lookup row for a town or postcode (postcodes.io through the geocoder port, only on tap or Enter, as D-UX-25), and "Choose on the map" (pick mode, a cross at the centre, `trip.pick_use`). The chosen end shows its name: a place's name, the lookup result's name, `trip.mine`, or `trip.point`. Swap exchanges them. |
| Show the way | Enabled when both ends are set, they are 200 m or more apart (else `trip.same`), My location has a fix of 100 m or better (else `trip.waiting`), the phone is online (else `trip.offline`) and `routing.json` is enabled (else `trip.resting`). One route request (section 5.2). |
| The disclosure | `trip.sends` and `trip.quiet_note` sit under the button whenever the planning part shows, with `{name}` and `{country}` from `routing.json`. No separate dialog: the words are where the action is, as for the lookup row. |
| Ways | One chip per way, in the router's order, the first chosen. A chip or a tap on a grey line on the map chooses a way. With one way there are no chips. |
| Detour chips | 5, 10, 15, 20, 30; default 10; remembered (`ir.trip.detourMin`). Changing it recomputes the list at once and starts a check pass for places not yet checked on this way. |
| Which places | A two-choice select, remembered (`ir.trip.which`). "The ones I chose for alerts" uses the alert settings: alert layers, Highlights only, Only places I have not visited, places on the list always (alerts.md 4.5 `eligible`). "As on the map" uses the map's filters as they are now (S-05) and follows them while the sheet is open. Places marked gone and hidden places are never listed. |
| The list | Section 4.8 decides the rows and order. Each row: a tick box (`trip.stop_add`, 48 px target), the mini pin, the stop letter when chosen, the name, the second line as the list's (S-07), the detour words (4.7), and `trip.along`. A tap on the row (not the tick) opens the place card; the card replaces the sheet, as from the list; the pill brings the trip back at the same scroll. |
| Count line | `trip.count_*` and `trip.stops_*`; then `trip.too_many` when capped, `trip.ruled_out_*` when the roads removed any, and `trip.checking`, `trip.checked` or `trip.check_stopped`. Polite live region, read 1 s after it settles. |
| Stops | A tick adds a stop; letters follow route order and are re-lettered when stops change. The 27th tick is refused with `trip.stop_max` as a snackbar. |
| Open in Google Maps | Always shown in the result, and in the `resting` and `failed` states (with no stops). With 0 to 9 stops one tap opens one link (4.10) through the links port. With 10 or more, the parts dialog (S-30). `trip.gmaps_hint` sits under it. |
| Credit line | `trip.credit` with `routing.json`'s `credit`; `trip.osm` opens `https://www.openstreetmap.org/copyright`; `trip.fix` opens `routing.json`'s `fixTheMap`; both through the links port, offline refused as `card.more_offline`. |
| Map | Section S-29. When the result shows, the map fits the chosen way with 24 px padding above the sheet, whose height starts at 45 %; on a wide window, in the part of the map beside the side panel. |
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
- CU-TRIP-01 [core unit] tripState picks resting, offline, waiting, same and ready in that order
- CT-TRIP-01 [component] TripSheet planning part shows the disclosure with the name and country from routing.json
- CT-TRIP-02 [component] TripSheet shows each state's words: finding, slow after 6 s, no route, busy, failed, resting
- CT-TRIP-03 [component] TripSheet result shows ways only when there are two or more, and the five detour chips with 10 chosen
- CT-TRIP-04 [component] TripRow shows the stop letter, the detour words for exact, guess and on the way, and the distance along
- CT-TRIP-05 [component] TripSheet count line reads too many, ruled out and check stopped with the right plurals
- CT-TRIP-06 [component] The 27th tick shows trip.stop_max and adds nothing
- CT-TRIP-11 [component] On a wide window the sheet is a side panel and the way is fitted beside it
- BE-TRIP-01 [browser e2e] Plan York to Newcastle with the stand-in router: the way is drawn, the list shows guesses at once and router times as stretches finish
- BE-TRIP-02 [browser e2e] Choosing Way 2 recomputes the list and checks only its own stretches
- BE-TRIP-03 [browser e2e] With the network off after planning, reopening shows the saved trip and Google Maps still opens
- BE-TRIP-04 [browser e2e] Trip to here from a place card sets To and asks for the way
- BE-TRIP-05 [browser e2e] Nothing in any trip flow calls vibration, notifications or the alerts plugin's start and stop
- BE-TRIP-08 [browser e2e] With routing.json switched off the sheet rests, the Menu row stays and Google Maps opens with no stops

### S-29. The trip on the map (REQ-21, REQ-13)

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
| Pins | While the trip shows, the map draws only the trip's listed places (given to the map worker as the filter's `rows`, architecture.md 9.2), with the usual pins and clustering; stops are drawn as pins with their letter. The person's position dot stays. |
| Pill | `trip.pill_*` under the top bar while a trip is kept and the sheet is closed, in the place of the search chip (S-03). Tap opens the sheet; its close button (`trip.pill_hide`) hides the trip from the map (the trip stays kept, and the Menu row reopens it). The trip and a text search are never drawn together: a search started while the trip shows hides the trip, as `trip.pill_hide`. |
| Credits | The attribution strip adds "Routes: {credit}" (`trip.credit`) while a way is drawn. |

Tests:
- CT-TRIP-07 [component] TripLayer draws one solid line, dashed others, a dot and a flag, and lettered stop pins
- CT-TRIP-08 [component] TripPill reads the place count with the right plural and hides the trip on close
- BE-TRIP-06 [browser e2e] Tapping a grey line chooses that way and the chips follow

### S-30. Open in Google Maps in parts (dialog) (REQ-21)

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
- CU-TRIP-13 [core unit] gmapsLinks splits 10 stops into 9 and 1 and 26 into 9, 9 and 8, each ending at the trip's end
- CT-TRIP-09 [component] PartsDialog shows one button per part with the first and last letters

### Changes to existing screens

| Screen | Change |
|---|---|
| S-02 Menu | A row after Nearby alerts (still the first row; today's rows are Nearby alerts, Your places, Add a place while `features.places`, My reports, Sign in or Account, Settings): `menu.trip` "Plan a trip", subtitle `menu.trip_sub` "To {name}" when a trip is kept, else `menu.trip_none` "Places along a drive". Shown whatever `routing.json` says (resting still opens Google Maps). |
| S-08 Place card | A button in the card's actions after Show on map: `card.trip_here` "Trip to here". When the place is in the kept trip's list, a switch row `card.trip_stop` "A stop on my trip". Neither on a proposed place's card (`MyPlaceCard`) nor on a place that has left the map (`card.removed`). |
| S-16 Nearby alerts | Slice 1 (section 7): the vehicle switch becomes `alerts.vehicle` "Quiet when I am driving", shown on when `includeVehicles` is false; hints `alerts.vehicle_hint_mi` and `alerts.vehicle_hint_km`; a line in the status card, `alerts.status_driving` "Quiet while you seem to be driving. Alerts start again once you have walked a little way.", while the engine would answer `speed` now (`quietForSpeed`, section 6.2). The rule "Fast travel" becomes "Quiet when I am driving: default on; quiet above 6 m/s, and after 20 seconds of travel above 11 m/s until 80 m are walked or 5 minutes have passed since the last travel above 6 m/s (section 6.2)". Slice 2: `alerts.help_trip` "Driving? Plan a trip instead: it lists the places along the way and never buzzes." under the switch's hint, opening the trip sheet. (The first design put it in "the help page"; `ROUTE.ALERTS_HELP` is "If exploring keeps stopping", about battery settings, so it goes where the driving setting is.) |
| S-21 Credits | A row for the router: its `operator` and `credit` from `routing.json`, and `credits.routes` "Routes from OpenStreetMap data, Open Database Licence 1.0". |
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

- Candidates (`candidates(way, budget, points, eligible)`): every record in the grid cells within `corridorM` of
  any segment's bounding box, that passes `eligible`, with `offM <= corridorM`. Each gets its `project` and `estS`.
  The work runs in the map's worker (architecture.md 9.2), which already holds the points file as columnar arrays: a
  new message pair `corridor` (the way's points, `corridorM`, the eligibility as a `PinFilter` or the alert settings)
  and `corridorDone` (the candidates). The grid walk is data.md 2.4's (rows from the box, no 128 limit). Place ids
  and names come from the places database for the candidates only. Worked: the place at 54.05, -0.98 has `estS`
  383.1 s.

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
- The link is opened through the links port (`LinksPort.openExternal`, architecture.md 2.1) exactly as built. On
  Android it is handed to the system, and the Google Maps app takes it when installed; on an iPhone or iPad it is
  opened outside the app, in the Google Maps app when the system hands it there, else in the browser, where
  `trip.gmaps_hint`'s "only the first 3" applies (open issue 8).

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
| Where | On a phone, Capacitor's `Directory.LibraryNoCloud`, `trip/last.json`: on an iPhone or iPad the Library folder kept out of iCloud backups; on Android the app's private files, outside Android's backup, whose rules include only the user database (data.md 11.7). In the browser build, `localStorage` key `ir.trip.v1`. |
| Size | About 10 to 25 KB for 200 miles (a 148 km shape is 8.7 KB, TR 8). |
| Expiry | Deleted when `now - madeAtMs` is 30 days or more, checked on start and on opening the sheet. |
| A file that cannot be read | Deleted, and the sheet opens empty. |

Tests (section 9): CU-TRIP-02 to CU-TRIP-16.

### 4.12 Golden fixtures (`core/fixtures/trips/`)

Recorded once by hand with `scripts/app/record-trip-fixture.mjs` (asks the real router with its own identifying
User-Agent, at least 2 s apart, and writes only the fields 5.2 and 5.3 read); never run by the build, `make verify` or
CI: no test imports it, no make target names it, and it refuses to run when `CI` is set. Each `*.expected.json` lists,
per budget and per "which", the rows (place id, `alongM` to the metre, `detourS`, source) and the counts; the places
are a small synthetic set in the fixture, not the real database. The same recorded answers feed the stand-in router
of the browser tests and the router fake of the app tests.

| Fixture | Proves |
|---|---|
| `synthetic-straight` | 4.3, 4.5 and 4.6 worked examples (hand-made way, no router). |
| `synthetic-loop` | A way that passes a place twice: the first pass counts. |
| `york-newcastle` | The A1(M): a place 1 km from the motorway between junctions has a road detour far above its guess; one beside a junction is "on the way"; one across the river Ure needs a bridge; one behind the start and one beyond the end. Two ways. |
| `lancaster-carlisle` | The M6 over Shap: long gaps between junctions; heading keeps anchors on the right carriageway. |
| `bristol-cardiff` | The Severn: a place on the far shore 3 km away is "further by road". |
| `farne-unreachable` | A target with no road comes back `null` and is left out. |
| `tables-429` | A pass that meets a 429 stops and keeps guesses (hand-made answers). |

## 5. What crosses the wire

### 5.1 The queue

One `RouterQueue` per app (core, with the clock port): one request in flight; the next starts no earlier than
`minGapMs` after the previous one started; a pass is a list of requests run in order and can be cancelled. Requests go
through the HTTP port (`core/src/ports/http.ts`). On the phone that port is the native HTTP call (architecture.md
D-ARCH-05, `CapacitorHttp`), so there are no web view cookies and no CORS; it does not carry the web view's appended
agent (Capacitor's native handler uses only an overridden agent when none is given), so the router adapter sets
`User-Agent: <config.userAgentToken>` and `Referer: <config.websiteUrl>` on every request. Nothing goes in the address
but the path. The body is JSON text, as the HTTP port allows. `text/plain` is kept: the public server accepts it
(TR 8), and in the browser build it needs no preflight. The browser adapter (used only by tests, against the stand-in
router) cannot set the two headers a browser forbids and sends the rest the same.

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
| The phone's internet address, the User-Agent, the website as referrer | The router, as with any request | |
| The end and the stops, in a Maps link | Google, only when the person taps | |
| Nothing of the person (a plain GET of `routing.json`) | Our server, the data address | The last good `routing.json` |

Never sent: place names or ids, layers, visited or wanted marks, the account, any token, the person's position other
than as the trip's start, anything about a trip to our server. Never kept: the router's answers beyond the fields
above, street names, instructions, any log of requests.

## 6. Alerts by what the person is doing (slice 1)

This is the first slice (decision I-55): released alone, before trips, and needing no route service.

### 6.1 The setting

`includeVehicles` keeps its name and default (`false`). The switch in S-16 is shown inverted, as "Quiet when I am
driving", on. Off means alerts at any speed (as `includeVehicles: true` today): a passenger, a bus. Nobody's setting
changes at the update: a person who had "Buzz when I am travelling fast" off sees "Quiet when I am driving" on.

### 6.2 The driving latch (alerts.md 4.4, both engines)

The rule first built (the smoothed speed over 11 m/s sets it; two minutes at 2.5 m/s or less, or a gap of two minutes
ending slow, ends it) was reviewed before release and replaced (review 5, `reviews/review-5-quiet-when-driving.md`;
decision I-63): one bad position latched a walker who had never driven, noise in the speed kept a walker quiet for
many minutes after a drive, a few seconds above 25 mph latched a cyclist for the rest of the ride, and a car stopped
for over two minutes buzzed. The rule below judges driving by distance really covered, and being on foot by distance
really walked.

Volatile state, empty on every start of the engine and on a start of watching as "Where it runs" says below
(alerts.md 4.3): `driving` (false), `travelFrom` (a position and its elapsed time, or null), `fastSeen` (the same, or
null), `lastFastMs` (null), `lastLatchMs` (null), `walkFrom` (the same as `travelFrom`, or null), `fastSteps` (0).
Policy constants (alerts.md 4.8, `policy.ts`, `Policy.kt`, `policy.json`): `drivingLatchMps` 11.0, `drivingWindowMs`
20000, `drivingWalkMps` 2.0, `drivingRideMps` 3.0, `drivingStepMinMs` 10000, `drivingWalkM` 80, `drivingHoldMs`
300000, `drivingMaxHoldMs` 900000; `policyVersion` is 2 (and with it `engineVersion`
in the plugin's capabilities and status, and in the browser and fake adapters).

After step 5 (speed), before step 6. `prev` is the last accepted fix before `f`; `dt`, `d` and `speedSmooth` are
step 4's and step 5's (`dt` is null on the first fix and after an accepted jump):

```
5b. if dt == null:                                         (no step to judge: the first fix, or an accepted jump)
        travelFrom = f; fastSeen = null; walkFrom = null; fastSteps = 0
    else if travelFrom == null:                            (the first step after the measures were emptied: measure from here)
        travelFrom = f
    else:
        (fast travel: the net speed from travelFrom, once that is at least drivingWindowMs old)
        age = f.elapsedMs - travelFrom.elapsedMs
        if age >= drivingWindowMs:
            vNet = distance(travelFrom, f) * 1000 / age
            walkingNow = f.speedMps != null and f.speedMps <= drivingWalkMps
            if driving and vNet > speedGateMps and not walkingNow and f.elapsedMs - lastLatchMs < drivingMaxHoldMs:
                lastFastMs = f.elapsedMs                   (still travelling faster than the gate: the hold starts again,
                                                            for at most drivingMaxHoldMs after the last travel above the latch speed)
            if vNet > drivingLatchMps and not walkingNow:
                stated = f.speedMps != null and f.speedMps > drivingLatchMps
                again  = fastSeen != null and f.elapsedMs - fastSeen.elapsedMs >= drivingWindowMs
                if stated or (again and distance(fastSeen, f) * 1000 / (f.elapsedMs - fastSeen.elapsedMs) > drivingLatchMps):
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
        gapUnknown = f.speedMps == null and dt > speedResetGapMs          (nothing says how this ground was covered)
        vOwn = f.speedMps                                   if f.speedMps != null
               d * 1000 / dt                                if drivingStepMinMs <= dt <= speedResetGapMs
               null                                         otherwise (a step too short to tell, or gapUnknown)
        if vOwn != null: fastSteps = fastSteps + 1 if vOwn > drivingRideMps else 0
        notWalking = fastSteps >= 2 or (speedSmooth != null and speedSmooth > speedGateMps)
        if walkFrom != null and not notWalking:
            wAge  = f.elapsedMs - walkFrom.elapsedMs
            wDist = distance(walkFrom, f)
            if wAge >= drivingWindowMs and wDist * 1000 / wAge > drivingRideMps: notWalking = true
        if notWalking or walkFrom == null:
            walkFrom = f                                   (a walk can only begin here)
        else if not gapUnknown and not (vOwn != null and vOwn > drivingRideMps)
                and wAge >= drivingWindowMs and wDist >= drivingWalkM:
            driving = false                                (walked: 80 m from where the walk began, at a walker's pace)
        if driving and fastSeen == null and f.elapsedMs - lastFastMs >= drivingHoldMs: driving = false
        if not driving: walkFrom = null; fastSteps = 0
```

The same last check (`fastSeen == null` and `elapsedMs - lastFastMs >= drivingHoldMs`) is made whenever the platform
calls `onSilence(elapsedMs)` (alerts.md 4.7 rule 6), so that the hold can end, and the line on the screen go, on a
phone that is still and gets no position; nothing is decided then, the next position is simply judged free.

**What the third version measured**, on the TypeScript engine before it was built in both, with the second
reviewer's own position source and noise models (200 runs a case; second version against third). Seconds from
stopping the car until alerts are back, walking at 1.4 m/s: Android with standard noise, a median of 257 against 61
(worst 295 against 83); an iPhone with any noise tried, 270 in every run against a median of 54 (worst 63); a brisk
walker on Android, 305 or never against 47. Runs of 200 in which a place 60 m from the car was never told on the
walk past it: 174 against 0 on Android, 200 against 0 on an iPhone. A person who never drove: no fix latched in
either, in any model but one made to be hostile (15% of positions thrown up to a kilometre: 11 fixes of 16,437).
Buzzes in the car, 30 drives: an A-road and then a 20 mph town, 179 against 0; a 30 mph town, 19 and 19 (180 with
the old gate alone); a 20 mph town, 179 and 179 (never seen as driving, as said below); the app hidden on an iPhone
before a stop at lights, 50 of 50 against 0.

**Why each part is as it is** (three versions in one night; the reviews are `reviews/review-5-quiet-when-driving.md`).

- *Driving begins by ground covered, looked at twice.* `fastSeen` is the fix at which fast travel was first seen
  and not yet confirmed. The second look, at least `drivingWindowMs` after it, asks two things: is the net speed from
  `travelFrom` still above the latch speed (a position that strayed and came back fails this), and is the net speed
  since `fastSeen` itself above it too (ground covered during a gap, by a person who is walking by the time the
  phone has a position again, fails this). A stated speed above the latch speed on a fast window begins driving at
  once. A fix on which the phone itself states a walking pace (`walkingNow`) never counts towards driving, neither
  as the first sighting nor as the second look, and never starts the hold again.
- *The hold starts again while the car still moves, for a quarter of an hour.* Once driving, any window that shows
  net travel above the old gate's speed (13 mph) starts the five minutes again, until `drivingMaxHoldMs` have passed
  since the phone last travelled above the latch speed. Without that limit a cyclist who once went down a hill above
  25 mph and rode on at 15 mph stayed quiet for the whole ride: in the third round's runs none of 210 places beside
  the climbs was told, against 121 with the latch off (D-TRIP-18). It costs nothing while moving, because the gate is quiet then
  anyway, and it keeps a car quiet through twenty-mile-an-hour streets and slow traffic after a faster road. (As
  second written, only travel above 25 mph did: the second review counted 179 buzzes at 180 stops in a slow town
  reached by a fast road.)
- *A walk is judged whole, not step by step.* `walkFrom` is where the present walk could have begun: it moves to
  every fix that is plainly not walking (two steps running whose own speed is above `drivingRideMps`, a smoothed
  speed above the gate, or net travel from `walkFrom` above `drivingRideMps` over at least `drivingWindowMs`). The
  quiet ends when the person is 80 m from `walkFrom`, at a fix that is not itself fast and is not a step of which
  nothing can be known (no stated speed after a gap longer than `speedResetGapMs`); such a fix leaves the start of
  the walk where it was, so that a person who sat in the parked car for three minutes is still counted from the car
  (as first written for this version it moved the start, and the builder measured the place 60 m from the car
  untold in 29 runs of 200). Only the two ends of the walk are
  measured, so the ordinary wobble of positions between them does not matter; and one fix that states a burst of
  speed does not start the walk again, only two running do. (The third round of review 5 showed what the first form
  of this lacked: a car pulling away after a stop of over two minutes, whose first position stated no speed 90 m on,
  was taken for a walk, and alerted, the smoothed speed being unknown after the gap; and with stated speeds as noisy
  as 0.7 m/s one burst above 3 m/s a minute cost a brisk walker the place in 109 runs of 200.) (As second written every step had to be at walking pace, by the speed stated and by the
  ground covered: the second review showed that one wobble of 0.7 m in ten seconds broke it on an iPhone, so the
  quiet lasted the whole five minutes after almost every drive, and a place 60 m from the car was never told in 174
  of 200 runs on Android and 200 of 200 on an iPhone.)

Step 10 is: if not `includeVehicles` and ((`speedSmooth != null` and `speedSmooth > speedGateMps`) or `driving`):
clear streaks, return `none('speed')`. An accepted jump (step 4) leaves `driving` as it was. A coarse, stale or
refused fix never reaches step 5b. Nothing is marked told while quiet, so places passed while driving can still be
told later on foot (unchanged).

In words. Alerts wait while the person goes faster than 13 mph (as now). **Driving begins** when the phone has
covered ground faster than about 25 mph over at least 20 seconds, measured between positions, and either the phone
itself states such a speed or the travel is seen to go on for 20 seconds more: so one position that lands far off and
comes back, three seconds of speed on a bicycle, or a drive that happened while the phone had no position and is
over by the time it has one, never counts; nor does any fix on which the phone states a walking pace. **Driving
ends** when the person is 80 m from where they could first have been walking, having got there no faster than a
brisk walk; or, whatever else, 5 minutes after the phone last covered ground faster than 13 mph (counted for a
quarter of an hour after it last passed 25 mph), unless a fast stretch has just been seen and not yet confirmed. Standing still is not walking: a car at a red light, a level
crossing or roadworks stays quiet for up to five minutes, and so does one pulling slowly away. Cycling (D-TRIP-18):
the gate as now; only 20 seconds of net travel above 25 mph latches, and then for twenty minutes at most: until
five minutes after the rider last went faster than 13 mph within a quarter of an hour of the descent, or has walked
80 m.

What the rule cannot know, and does:

- A drive that never covers ground faster than about 25 mph for 20 seconds (streets with a 20 mph limit all the
  way) is not seen as driving at all: alerts then behave as in the released app, quiet above 13 mph and possible at
  a stop.
- A car that creeps 80 m at a walker's pace (a queue at walking pace, a slow car park) is taken for a walker, and
  in a slow car park that is the rule, not the exception. Measured on the fourth version with the second
  reviewer's models, 100 runs each: a queue creeping at 2 to 2.8 m/s with stops was taken for a walk in 99 runs on
  Android and 100 on an iPhone; a car park driven at 5 mph for 100 m ended the quiet while the car still moved in 97
  and 100. For a slow car park the slice therefore changes nothing against the released app; what it mends is the
  stop after faster travel. Tried and refused, each measured: counting a stated speed above 2.2 m/s as not walking
  (loses the brisk walker); asking for 120 m (loses the place beside the car on the ordinary radius of 100 m);
  counting a speed above 2.2 m/s kept up for ten seconds as not walking (mends the car park on Android only, 97 to
  23, and loses an Android walker at 2 m/s in 6 to 40 runs of 200; on an iPhone, where a fix comes every second, it
  mends nothing). Speed alone cannot tell a car at walking pace from a walker. Walker first.
- A queue or a stop that lasts five minutes after the car last passed 13 mph ends the quiet.
- A person who parks beside a place and stays within 80 m of where the car slowed is not told while they stay
  there: on an iPhone with the app open they are told five minutes after the drive (measured: 299 seconds); on an
  Android phone, which gets no position while it is still, when they next move, or when the phone next asks for a
  position by itself (measured: a median of 605 seconds where a still phone gets positions at all, never where it
  gets none). A high-accuracy look at the end of the five minutes would halve that; it is left for a later
  version.
- On an iPhone, a drive during which the app was hidden for more than five minutes is not known: the app starts
  afresh when shown.
- With positions a minute or more apart (an Android phone away from places, whose positions come in batches and
  not at all while it is still), stop-and-go traffic is seen only as averages: when the place a walk could have
  begun lies before a stop, the average since then can be under 3 m/s though the car drove at 30 mph in between,
  and a slow fix at the next stop then ends the quiet, whether or not it states a speed. In the last round's models
  of a town drive that happened about once in a drive of twenty stops (13 to 22 buzzes in 40 drives, against 160 to
  240 with the latch off; none on an iPhone, where a position comes every second).
- With positions more than two minutes apart that state no speed (an Android phone far from any place), no step
  can be judged, and only the five minutes end the quiet: measured, a median of 438 seconds of walking. Nothing is
  missed by it, there being no place near; the line on the screen stays that long.
- A slow town driven for more than a quarter of an hour after the last stretch above 25 mph is no longer quiet at
  its stops; nor is a cyclist's ride after that long.
- The rule trusts the speed a position states. A phone that stated nought, or a walking pace, while it was moving
  in a car would never be seen as driving, and the old gate would be open as well (as in the released app). On
  Android a position with no speed reaches the engine as none, and its speed is then worked out from the ground
  covered; the one source found that states nought for a moving position is the emulator's console when no
  velocity is given (the walk EM-ALERT-16, part (e)). What real phones state on Wi-Fi and cell positions in a car
  is not known; the owner's first drives tell.

**Where it runs.** The Kotlin engine in the Android service (exploring) and the TypeScript engine in the while-open
mode, which is how alerts work on an iPhone and iPad and in the browser (alerts.md 9; decision I-22). So the slice
reaches every platform. The driving state starts empty at Start exploring on Android, and in the while-open mode
when the session starts to watch after having been stopped for `drivingHoldMs` or longer by the wall clock (the page's
own clock may stand still while a phone sleeps), or for the first time: a person who opens the app at a place after
a drive is therefore told at once. A shorter pause (the screen locked at the lights, a glance at another app, a
call) keeps `driving`; the measures (`travelFrom`, `fastSeen`, `walkFrom`, `fastSteps`) start afresh, and the part
of the pause the page's clock did not count (the wall clock's pause less the page clock's, never less than nought)
is taken off `lastFastMs` and `lastLatchMs`, so that the five minutes run in real time: a person who locks the phone
on parking and opens the app at the place four and a half minutes later waits half a minute, not five (the third
round, N3). So the car stays quiet (as second written every start emptied it: the second review counted
a buzz in 50 of 50 such drives).

**The status line.** `AlertStatus` (`core/src/ports/alerts.ts`) gains `quietForSpeed: boolean`, true exactly when
step 10 would answer `speed` for the engine's present state (each engine's read-only `quietForSpeed`), not "the last
decision was `speed`", which a coarse, stale or jumped fix in the middle of a drive would interrupt. The Kotlin status
(`WireJson`) reports it while exploring runs; in the while-open mode, whose browser and iPhone adapters always report
the off status, the session reports it and the alerts controller hands it to the card. S-16 shows
`alerts.status_driving` in the running card (and under `status.open` in the while-open mode) while it is true. The
value is brought up to date not only by a fix: after the switch is changed, and when exploring or the while-open
watch starts, it is worked out again and told to the page at once (review 5, L5).

### 6.3 New trace fixtures (alerts.md 4.9; both languages)

Written by a generator in `core/fixtures/alerts/gen/`, listed in `index.json`, and added to the required lists of
both checkers (`core/src/alerts/fixtures.test.ts` `REQUIRED`, Kotlin `FixtureTraceTest`). Every existing trace's
`policyVersion` is raised to 2 with its decisions unchanged, which the trace diff shows.

| File | Proves |
|---|---|
| `driving-lights` | 13 m/s for a minute, then 3 minutes stopped 40 m from a place with a fix every 5 s at speed 0, then on at 13 m/s: no alert. A second part: the same stop with no fix at all while stopped (as an Android phone that is still gives none), pulling away at 2 m/s: no alert. |
| `driving-park-walk` | 13 m/s, stop, walk at 1.3 m/s past a place: none until 80 m from where the walk could begin, then an alert. A second part: sat 110 s with no fix before walking: the alert comes after the same 80 m. |
| `driving-walk-wobble` | The same walk with positions that wobble as a phone's do (a few metres from fix to fix, a stated speed that wanders between 0.8 and 2.6 m/s), at a fix every 5 s and at a fix every second: the alert still comes at about 80 m, not after five minutes. |
| `driving-park-stand` | 13 m/s, stop beside a place and stand, a fix every 5 s (a phone that keeps giving positions, as an iPhone with the app open does): none until 5 minutes after the car last passed 13 mph, then an alert. |
| `driving-gap` | 13 m/s, no fixes for 100 s, then walking inside a radius: quiet until 80 m are walked. No fixes for 10 minutes, then a trusted walking fix inside a radius: an alert. |
| `driving-gap-fast` | 25 m/s, no accepted fix for 6 minutes, then a fix with no stated speed 9 km on and inside a radius: no alert, and none at the next fix. |
| `driving-queue` | 13 m/s, then 3 minutes of stop and go in which each move passes 3 m/s: quiet throughout. |
| `driving-slow-town` | 13 m/s for two minutes, then 9 minutes of streets at 8 m/s with a 60 s stop beside a place every two minutes: quiet at every stop (the hold starts again with each move above 13 mph). |
| `driving-outlier` | A walker who has not driven, a fix every 20 s with no stated speed; one fix lands 500 m off and the next is back: never latched, and the place ahead is told when the old gate alone would have told it. |
| `cycle-no-latch` | 5.5 m/s with stops: alerts as today; 7 m/s: none; 3 s at 12 m/s, then 5 m/s past a place: an alert. |
| `cycle-descent` | 12 m/s for 60 s, then 5 m/s past a place a minute later: none (latched); past another 6 minutes after the descent: an alert. A second part: after the descent the rider goes on at 7 m/s for 19 minutes and then climbs at 3.5 m/s past a place 21 minutes after the descent: an alert (the hold is started again for a quarter of an hour only). |
| `driving-pull-away` | 13 m/s, a stop of 150 s with no fix (a still Android phone), then a first fix with no stated speed 90 m on and inside a radius, the car moving at 13 m/s: no alert, still driving; the next fix, 20 s later and 260 m on: quiet. |
| `vehicles-allowed` | `includeVehicles: true`: the latch changes nothing. |

Three of them have no stated speed where it matters (`driving-outlier`, the fix after the gap of
`driving-gap-fast`, and `driving-pull-away`), so the speeds worked out from positions are held together in both
languages too; and one (`driving-walk-wobble`) walks as a phone reports a walk, which no trace of the second version
did: a third part of it walks with no stated speed at all, a fix a second, and is told at about 80 m. The random walk (alerts.md 4.9) gains
gaps of 2 to 12 minutes and fixes with no stated speed, so its digest covers the window, the walk and the five
minutes.

An emulator walk, `drive-then-walk` (a scenario script of the emulator harness,
`scripts/app/emulator/em-alert-drive.mjs`; alerts.md 12.4, row E-29), runs `driving-lights` and `driving-park-walk`
through the real service with injected positions (EM-ALERT-16), and a browser test does the same in the while-open mode
(BE-ALERT-44): quiet at the lights after a drive, an alert once 80 m are walked.

### 6.4 What changes for a person, and what does not

- Changes: the switch's words and that it reads on; at traffic lights, in a queue that still moves in bursts or at a
  slow village street after a faster drive, nothing buzzes until the person has walked about 80 m (or five minutes have passed
  since the car last passed 13 mph); a line on the alerts screen says when it is quiet for that reason; a cyclist
  after a long descent above 25 mph is quiet for up to twenty minutes of riding, or until they walk.
- Does not change: walking; the 13 mph gate; places passed while quiet can still buzz later on foot; no new
  permission, no new data leaves the phone, the privacy notice is unchanged (it says alerts are worked out on the
  phone), and no answer to either store changes.

### 6.5 What is not done

A quiet list of the places passed on a drive is not in this version (section 12). Activity recognition and Android
Auto detection are not used (D-TRIP-19).

## 7. Words for alerts (S-16 changes)

| key (prefix `alerts.`) | text |
|---|---|
| `vehicle` | Quiet when I am driving |
| `vehicle_hint_mi` | Alerts wait while you go faster than about 13 mph. After a faster drive they also wait until you have walked a little way, so most traffic lights stay quiet. Turn this off to get alerts as a passenger. |
| `vehicle_hint_km` | Alerts wait while you go faster than about 22 km/h. After a faster drive they also wait until you have walked a little way, so most traffic lights stay quiet. Turn this off to get alerts as a passenger. |
| `status_driving` | Quiet while you seem to be driving. Alerts start again once you have walked a little way. |
| `help_trip` | Driving? Plan a trip instead: it lists the places along the way and never buzzes. |

The first four ship with slice 1; `help_trip` ships with trips.

## 8. Privacy notice and the stores

### 8.1 The notice (`core/text/privacy.en-GB.md`, as it reads in version 0.6.0)

Entered with trips (build step 4, on the trips branch), live before the trips release. Slice 1 changes nothing in it.

In **What stays on your phone**, the first sentence becomes "The places, your position, your visited places and list,
your alert settings and your last trip." and the sentence "Apart from reports, photos and places you add, the app
does not send your position to anyone." becomes "Apart from reports, photos, places you add and trips you plan, the
app does not send your position to anyone."

In **What leaves your phone, and when**, after the item about postcodes.io:

> - When you plan a trip, the start and the end of your journey, points along the way, and the positions of places
>   near it go to the route service named on the trip screen (today FOSSGIS e.V., in Germany), with your phone's
>   internet address. That service keeps requests in its logs. Nothing about your trip goes to our server. Your last
>   trip is kept on your phone only, and is forgotten after 30 days or when you clear it.
> - When you tap "Open in Google Maps", the end of your trip and the stops you chose are handed to Google Maps,
>   which then works as it always does.

In the item that begins "The app asks our server, or the data host we use", the first sentence becomes "The app asks
our server, or the data host we use, whether there are newer places, which route service to use for trips, and for
what other people have said about the places on a card." The rest stays.

In **Backups**, the second sentence becomes "It leaves out the places, your sign-in and your last trip."

The date line becomes the day the trips release goes out.

### 8.2 The stores: does any declared answer change? No, on either store (decision I-57)

**Google Play: no.** Play's Data safety definitions, read on 10 December 2026
(https://support.google.com/googleplay/android-developer/answer/10787469; no date shown): "'Collect' means
transmitting data from your app off a user's device", "irrespective of whether data is transmitted to you or a
third-party server"; "'Sharing' refers to transferring user data collected from your app to a third party", including
"on-device transfers to another app"; not sharing when a transfer is "based on a specific user-initiated action, where
the user reasonably expects the data to be shared"; "Precise location" is "User or device physical location within an
area less than 3 square kilometers". A trip's ends and the anchors along its way are precise location, collected. What
is declared today (`../store/play-declarations.md` 9.3, 18.2): Location, Precise location: collected, **shared**
(with OpenStreetMap's tile servers), optional, App functionality, not processed ephemerally. Sending a trip to FOSSGIS
after the person taps "Show the way", beside the words that say so, is a user-initiated transfer and need not be
called sharing; but even read strictly as sharing, the row already says shared, for app functionality, and the form
does not name the recipient. Handing stops to Google Maps is an on-device transfer to another app on the person's tap:
the same. Approximate location (the internet address the router sees) is already declared, collected and shared.
Nothing else is sent. So no answer in the Console changes; the store file gains a section saying so, and its
explanations (9.1's list of third parties, 9.3's reason for precise location, 9.4's table) gain the route service, at
the release.

**App Store: no.** Apple's App Privacy definitions, read on 10 December 2026
(https://developer.apple.com/app-store/app-privacy-details/; no date shown): "'Collect' refers to transmitting data off
the device in a way that allows you and/or your third-party partners to access it for a period longer than what is
necessary to service the transmitted request in real time"; "'Third-party partners' refers to analytics tools,
advertising networks, third-party SDKs, or other external vendors whose code you've added to your app"; "Precise
Location" is a position "with the same or greater resolution as a latitude and longitude with three or more decimal
places"; "Tracking" is linking data with other companies' data for targeted advertising or measurement, or sharing it
with a data broker. FOSSGIS's code is not in the app, but it keeps requests in its logs, so the cautious reading is
that a trip's ends are collected. What is declared today (`../store/app-store.md` 7, 13): Location, Precise Location:
collected, linked to the person, not used for tracking, App Functionality; the build's privacy manifest says the same
(`NSPrivacyCollectedDataTypePreciseLocation`, linked, not tracking, App Functionality). A trip adds a recipient and no
new type, no tracking, no new purpose. So nothing changes on Apple's website and the owner need not sign in; the
manifest is unchanged; the store file gains a section saying so at the release.

**Permissions.** None is new on either platform: the trip uses the position the app already asks for while in use,
and the network.

## 9. Tests by level

| Level | Id | Proves |
|---|---|---|
| core unit | CU-TRIP-01 | `tripState` picks resting, offline, waiting, same and ready in that order. |
| core unit | CU-TRIP-02 | `decodePolyline6` gives the recorded points of york-newcastle and rejects a cut string. |
| core unit | CU-TRIP-03 | `wayFrom` spreads maneuver times by length and puts zero-length maneuvers on their last segment. |
| core unit | CU-TRIP-04 | `project` gives the five synthetic-straight answers and the earlier pass on synthetic-loop. |
| core unit | CU-TRIP-05 | `project` with the segment grid equals brute force for 1,000 random places on york-newcastle. |
| core unit | CU-TRIP-06 | `corridorM` gives the five budgets' values and `estimateS` gives 383.1 s for 1,305.6 m. |
| core unit | CU-TRIP-07 | Stretches and anchors: K, A and B, headings inside the way and none at the ends. |
| core unit | CU-TRIP-08 | `checkPlan` orders stretches by route, chunks at 49, stops at 40 requests and at 120 for the trip. |
| core unit | CU-TRIP-09 | `detourS` from out, back and the stretch time, floored at 0; a null is unreachable. |
| core unit | CU-TRIP-10 | Detour words for on the way, exact and guess; listing on unrounded seconds; `fmtTripTime`. |
| core unit | CU-TRIP-11 | `tripRows` order, the cap of 150, ruled-out counting and unreachable places. |
| core unit | CU-TRIP-12 | Stop letters follow route order, re-letter on change and refuse a 27th. |
| core unit | CU-TRIP-13 | `gmapsLinks` golden strings for 0, 2, 9, 10 and 26 stops, with and without My location as the start; parts end at the trip's end. |
| core unit | CU-TRIP-14 | `fmtCoord` writes negative longitudes and five digits without floating point. |
| core unit | CU-TRIP-15 | Kept trip round trip, expiry at 30 days, checks dropped when a place moved, an unreadable file deleted. |
| core unit | CU-TRIP-16 | Golden routes: each recorded route gives its expected rows for each budget and each "which". |
| core unit | CU-TRIP-17 | `routing.json` validation: each rule, unknown keys, the kept copy on a bad file; the bundled default passes. |
| core unit | CU-TRIP-18 | `RouterQueue`: 1.1 s between starts, one in flight, cancellation, with a fake clock. |
| core unit | CU-TRIP-19 | Way and table parsing: only the named fields read, ids checked, errors mapped (442, 443, 170, 171, 429, 5xx, transport) with the one retry. |
| core unit | CU-TRIP-20 | Eligibility for "alerts" (alerts.md 4.5) and "map" (the map's filter); gone and hidden places never listed. |
| core unit | CU-TRIP-21 | The privacy notice contains the trip paragraph, names the router of the bundled `routing.json` and says 30 days. |
| core unit | CU-TRIP-22 | Request bodies are the golden JSON of 5.2 and 5.3: coordinates to 5 decimals, no names or ids. |
| app unit | AU-TRIP-01 | `TripStore` writes `trip/last.json` in `LibraryNoCloud` on a phone and `ir.trip.v1` in the browser; expiry on start and on opening. |
| app unit | AU-TRIP-02 | The router adapter sends POST `text/plain` with `User-Agent` from `config.userAgentToken` and `Referer` from `config.websiteUrl`, no credentials, and never calls our server's API client. |
| app unit | AU-TRIP-03 | The `routing` job fetches `{dataUrl}routing.json` at the first online start and then daily, keeps the last good copy, uses the bundled default when not configured, and `enabled: false` gives resting. |
| app unit | AU-TRIP-04 | A check pass pauses in the background and resumes; a 429 stops passes until the sheet is reopened. |
| app unit | AU-TRIP-05 | The trip controller recomputes on detour, way, "which" and filter changes; a data update drops stops and keeps checks only for unmoved places. |
| app unit | AU-TRIP-06 | The worker's `corridor` answer equals the core candidates for york-newcastle. |
| app unit | AU-TRIP-07 | No trip code reaches haptics, notifications or the alerts plugin's start and stop (the fakes record none). |
| component | CT-TRIP-01 to 06, 11 | S-28 (section 3). |
| component | CT-TRIP-07, 08 | S-29. |
| component | CT-TRIP-09 | S-30. |
| component | CT-TRIP-10 | The Menu row's two subtitles; the card's "Trip to here", and "A stop on my trip" only for a place in the kept trip; the Credits row; `alerts.help_trip` under the switch. |
| browser e2e | BE-TRIP-01 to 06, 08 | S-28 and S-29 (section 3), with the stand-in router: a Playwright route handler answering from the golden fixtures. |
| browser e2e | BE-TRIP-07 | Planning a trip sends requests only to the router's address, and none to our server or anywhere else (network log). [REQ-14] |
| emulator | EM-TRIP-01 | From the debug APK, the router's requests carry `text/plain`, the app's User-Agent and the referrer, to a stand-in router on the build machine's spare test port named in a test `routing.json`. |
| emulator | EM-TRIP-02 | "Open in Google Maps" hands the `https` link to the system (an intent leaves the app). |
| emulator | EM-TRIP-03 | The app killed and opened offline shows the kept trip; nothing vibrated. |
| server | SV-DATA-24 | `routing.json` and `ads.json` under `/data/` are served `Cache-Control: no-cache`; other files as before. |
| core unit (slice 1) | CU-ALERT-256 to 261 and those the corrected rule adds | The latch of 6.2 at each of its edges: the window exactly 20 s old; net speed exactly 11 m/s; a stated speed sets it at once and without one only a second look 20 s later, fast from both places; one position far off and back never sets it; a fix that states a walking pace never counts and never starts the hold again; travel above the gate starts the hold again and travel below it does not; a walk of exactly 80 m; a wobble between its ends does not matter; one fix that states a speed just above 3 m/s does not move the start of the walk and cannot itself end the quiet, two running do move it; a speed worked out over a step of under 10 s is no evidence; a smoothed speed above the gate, and net travel above 3 m/s over 20 s, each move the start; a fix with no stated speed after a gap of over 120 s never ends the quiet and leaves the start where it was; 80 m reached in under 20 s is not a walk; the hold is started again by travel above the gate until 15 minutes after the last travel above 11 m/s, and not after; 5 minutes exactly, at a fix and at `onSilence`; a fast stretch seen and not yet confirmed holds the 5 minutes back; `includeVehicles: true` ignores it; an accepted jump keeps it and empties the measures; Start exploring empties everything; the while-open session empties it after a pause of five minutes by the wall clock; after a shorter one it keeps `driving`, starts the measures afresh and takes the part of the pause the page's clock did not count off the hold. |
| core unit (slice 1) | CU-ALERT-201, 202, 210 | The thirteen traces of 6.3 required and run; `index.json` carries policy version 2. |
| JVM (slice 1) | JV-ENGINE-65 to 70 and those the corrected rule adds | The same cases in Kotlin. |
| JVM (slice 1) | JV-FIX-02, 03; JV-POLICY-05 | The traces required and run at version 2; `policy.json` and `Policy.kt` agree on the eight constants. |
| Robolectric (slice 1) | RB-PLG-46 | The plugin's status carries `quietForSpeed`. |
| app unit (slice 1) | AU-ALERT-111 | The while-open session's status carries `quietForSpeed`; the switch writes `includeVehicles` inverted. |
| component (slice 1) | CT-ALERT-56, 57 | `AlertSettingsForm` shows "Quiet when I am driving" on for `includeVehicles: false` with the hint in the person's units; the status card shows `alerts.status_driving` while quiet for speed. |
| browser e2e (slice 1) | BE-ALERT-44 | The while-open mode with injected positions: quiet at lights after a drive, an alert once 80 m are walked; the line goes when the switch is turned off. |
| emulator (slice 1) | EM-ALERT-16 | The walk `drive-then-walk` through the real service. |
| by hand, once | | One real route (REQ-21): plan a real drive on a phone, compare the way with Google Maps' for the same ends, open the stops in Google Maps (on Android and on an iPhone), and note the result in `docs/app/reviews/`. |

Tags: every trips test carries `[REQ-21]`, plus `[REQ-13]` (credits) or `[REQ-14]` (what is sent and kept) where it
proves them; the slice 1 tests carry `[REQ-12]` and `[REQ-21]`.

## 10. What this needs from the others

Each is done by the build step that names it (section 13); until then this file wins for trips.

| Section | Needs |
|---|---|
| ux.md | S-28 to S-30 into its list and its section list; `LAYER.TRIP`; the Menu row, the card's "Trip to here" and "A stop on my trip", `credits.routes`; the S-16 words of section 7 and the "Fast travel" rule; the `--route` token; the trip pill in the place of the search chip; the credit strip's routes line. |
| alerts.md | 4.3 (the driving state of 6.2), step 5b and step 10 of 6.2, the eight constants and `policyVersion` 2 in 4.8, the traces of 6.3 in 4.9 and the walk in 12.4; `AlertStatus.quietForSpeed` in section 2. |
| data.md | Nothing about backup (the rules already include only the user database); the corridor in the worker (4.4) beside 2.3's clustering. |
| architecture.md | `RoutingPort` and the `routing` job (8.3, beside the `ads` job, which is in the code but not yet in that table), `RouterPort` and its adapter (2), `TripStore` (`LibraryNoCloud`, `trip/last.json`; browser `ir.trip.v1`), all in Services with fakes; the worker's `corridor` and `corridorDone` (9.2). |
| api.md and server.md | E26: `routing.json` and `ads.json` served `no-cache` (api.md 14, server.md's data files). If the owner switches to our own router (2.3): the two pass-through routes, no body logging, a test that proves it. |
| testing.md | The stand-in router for browser tests; the golden route recorder kept out of the gate. |
| handover.md and the private hosting notes | Where `routing.json` lives on the server and how to switch it off; section 14's lines. |
| Store files | A new section in each at the trips release saying no answer changed (8.2); Play's explanations gain the route service. |
| Privacy notice | Section 8.1. |
| Website | At the trips release: "Journeys" moves from what is coming to what the app does; Credits names the route service. |

## 11. Open issues (each with the default taken)

| # | Issue | Default |
|---|---|---|
| 1 | FOSSGIS allows commercial use only where routing is not a substantial part of the offering, and not for high-traffic use. The app shows Google's advertisements (I-38). | Decision I-54: read as allowed; built against the public server; `routing.json` turns trips off or moves them without a release; our own Valhalla (2.3) if journeys become common or FOSSGIS objects. The owner is told and may say otherwise, or write to FOSSGIS (`info@fossgis.de`) to ask; nobody has. |
| 2 | How long FOSSGIS keeps the routing servers' logs is unknown. Its privacy policy, at a new address (`https://www.fossgis.de/datenschutzerkl%C3%A4rung/`), was read on 10 December 2026: it describes the website's server logs (browser, system, referrer, host name, time), gives no period and says nothing of the routing servers. | The notice says the service keeps requests in its logs, without a period. |
| 3 | FOSSGIS's own table limits are not published. | Requests stay within Valhalla's defaults (49 targets, under 400 km); a 400 on a table stops the pass and keeps guesses. |
| 4 | Whether the router accepts `text/plain` POSTs for ever. | Measured (TR 8). If it stops, the adapter falls back to `GET ?json=` for that pass and the review log notes it. |
| 5 | The estimate's constants (120 s, 1.35, 13.4 m/s) are guesses. | Kept; tuned once against the recorded golden routes, then frozen in `TRIP_POLICY`. |
| 6 | The driving thresholds (11 m/s over 20 s; 80 m at no more than 3 m/s; 5 minutes since 6 m/s, for 15 minutes) are reasoned and tried against models of a phone's noise, not measured on a road. | Kept; the traces pin them; revisit after the owner's first drives, best of all with the positions of a real drive and walk recorded. |
| 7 | The start of a trip from home is a home address sent to a third party. | Said plainly beside the button; typing a town instead is one tap away. No rounding (it would break the start of the way). |
| 8 | Whether the Google Maps app keeps all 9 stops when started from a link on every phone, and whether an iPhone hands the link to the Google Maps app or to the browser (3 stops). | Trusted to the guide (TR 2.4); checked in the by-hand test on both platforms. |
| 9 | Memory of our own Valhalla on the shared machine is an estimate. | Measured before any switch; not built now. |

## 12. Not in this version

- Walking, cycling or public transport trips.
- Choosing a way through a chosen town ("via"), or more than two ends.
- Re-routing the way through the chosen stops (the list stays against the way without stops; Google Maps routes the
  stops).
- Our own router on the server (2.3), and any hosted router needing an account (openrouteservice, Geoapify).
- Showing the trip on a Google map, or any use of Google's routing.
- Handing the stops to Apple Maps on an iPhone or iPad (the Google Maps link opens in the browser when the app is not
  installed).
- A quiet list of the places passed on a drive ("you passed these"): it needs the engine to keep searching while
  quiet and to keep a history of where the person went, so it is not nearly free.
- Activity recognition, Android Auto detection, and any automatic switch between trip and alerts.
- Several kept trips, naming or sharing a trip, exporting a trip as GPX.
- Traffic or time-of-day in the router's times.

## 13. Build plan

Each step is one agent in one sitting, ends with `make verify` green, and is committed. Two lines run side by side
from the start. **Slice 1** (steps 1 to 3) is built and released from the main line first, so a person gets
"Quiet when I am driving" without waiting for trips. **Trips** (steps 4 to 12) are built on a branch of their own and
merged into the main line only at step 12, so none of their words or the notice's paragraph ships before trips do.
On the trips line: 5 and 6 side by side after 4; 7 at any time; 8 needs 5 and 6; 9 needs 8; 10 and 11 side by side
after 9; 12 needs all of them and slice 1 released. The first thing a person can use is step 3's release (step 2 in a
debug build).

1. **Engines: the driving latch.** alerts.md 4.3, 4.4, 4.8, 4.9 brought into line; `policy.ts`, `Policy.kt` and
   `policy.json` (the constants of 6.2, `policyVersion` 2); step 5b and step 10 in `engine.ts` and `AlertEngine.kt`; the
   traces of 6.3 from a generator, every existing trace raised to version 2, both checkers' required lists.
   CU-ALERT-201, 202, 210, 256 to 261; JV-FIX-02, 03; JV-ENGINE-65 to 70; JV-POLICY-05.
2. **The latch's words, status and screen.** Section 7's first four rows into ux.md S-16 (and the "Fast travel" rule)
   and the catalogue through the generators; the switch shown inverted; `AlertStatus.quietForSpeed` (the port, the
   Kotlin status, the browser and iPhone adapters, the fake; `engineVersion` 2); the status line. RB-PLG-46,
   AU-ALERT-111, CT-ALERT-56, 57, BE-ALERT-44.
3. **Slice 1 on the emulator, then released.** The walk `drive-then-walk` (EM-ALERT-16). Then version 0.7.0 on both
   stores: no permission, no privacy notice change and no store answer changes (6.4); the store files record that
   in a line each; What's new: "Quiet when I am driving: after a drive, alerts wait until you are walking again, so
   most traffic lights stay quiet." (Car parks are not promised: a car at walking pace cannot be told from a walker,
   6.2.) Between steps 2 and 3 the rule was reviewed three times and corrected three times (review 5 and its second
   and third rounds, decision I-63; section 6.2 is the rule as it stands, its fourth version). Cannot be proved without a real drive: the latch in a car;
   the owner's first drives tell (open issue 6).
4. **Trips: words and fixtures.** Sections 3 and 7 (`help_trip`) into ux.md (S-28 to S-30, the changed screens,
   `LAYER.TRIP`, the `--route` token, the section list), the generators, `Maps` into the text lint's names; section
   8.1 into `privacy.en-GB.md`; `core/fixtures/trips/` (the hand-made fixtures and a README) and
   `scripts/app/record-trip-fixture.mjs`, run once by hand to record the four golden routes, whose output is
   committed. Proved by the text checks.
5. **Core rules.** `core/src/trips/`: `TRIP_POLICY`, decoding, ways, `project`, the estimate and corridor, stretches,
   `checkPlan`, detours, rows, stops, `gmapsLinks`, `fmtCoord`, the kept trip, `tripState`, eligibility.
   CU-TRIP-01 to 16, 20, 22.
6. **The router and `routing.json`.** `RouterPort`, `RoutingPort`, `RouterQueue`, the answers' parsing, `routing.json`
   validation and the `routing` job; `mobile/public/routing.default.json`; the phone and browser adapters
   (`mobile/app/lib/adapters/router/`, `routing/`) and fakes answering from the golden fixtures; architecture.md 2 and
   8.3 brought into line. CU-TRIP-17, 18, 19, 21; AU-TRIP-02, 03.
7. **Server: fresh `routing.json`.** E26 serves `routing.json` and `ads.json` `no-cache`; api.md 14 and server.md.
   SV-DATA-24. Deployed before step 12.
8. **Storage and the controller.** `TripStore`, the `ir.trip.*` preferences, the worker's `corridor`, the trip store
   (passes, pausing in the background, recomputing, data updates); data.md and architecture.md 9.2 brought into line.
   AU-TRIP-01, 04 to 07.
9. **Screens.** `TripSheet` (S-28), `TripLayer` and `TripPill` (S-29), `PartsDialog` (S-30), the Menu row, the
   card's button and switch, the Credits row, `alerts.help_trip`, the wide-window panel. CT-TRIP-01 to 11.
10. **End to end in the browser.** The stand-in router from the golden fixtures. BE-TRIP-01 to 08.
11. **Android emulator.** EM-TRIP-01 to 03. Must be proved here: the native HTTP call's headers, the hand-off to the
    system, the kept trip across a kill.
12. **Release.** Merge the trips branch. Then, in order: the server with step 7; `routing.json` into the server's
    data folder (recorded in the private hosting notes) and read back from the data address; the privacy notice
    live; the app as version 0.8.0 on both stores (no native change for the iPhone beyond the web build; one Mac
    run); the store files' new sections (8.2: no answer changed; Play's explanations gain the route service); the App
    Review notes gain "Trips (new in this version): Menu, Plan a trip; no sign-in is needed. Nothing buzzes on a
    trip."; the App Store description gains the trip and ends with the contact address (2.1); the website moves
    "Journeys" from what is coming to what the app does and its Credits page names the route service; then the
    by-hand real route on an Android phone and an iPhone, noted in `docs/app/reviews/`. Cannot be proved without a
    real phone: the Google Maps hand-off on an iPhone.

## 14. For the owner

1. Journeys use FOSSGIS's free public route service (Germany). Its terms allow commercial use where routing is a small part of an app, and it is one screen here. Say no and they are switched off.
2. One file on our server switches trips off or to another service, with no app update.
3. If journeys become popular or FOSSGIS objects, we run our own route service (about 2 GB of memory).
4. First, released alone: "Quiet when I am driving". After a drive that passed about 25 mph, alerts wait until you have walked about 80 metres, so most traffic lights stay quiet. A town drive all under 25 mph is not seen as driving, and a car creeping through a car park looks like a walker.
5. Planning a trip sends its start and end to that service, and the screen says so. Type a town instead of "My location" to keep your home out of it.
6. No answer to Google Play or Apple changes, so nothing needs you to sign in.
7. Chosen places go to Google Maps as stops, 9 a link. Google's own routes may not be drawn on our map.
8. Times are traffic-free and say "about"; guesses show first and are checked by road.
9. Nothing buzzes during a trip. The last trip stays on the phone for 30 days.
