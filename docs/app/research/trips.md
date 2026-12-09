# Trips and alerts by what you are doing: research

Status: research for REQ-21, reading 14 and decision I-23. Written 9 December 2026, unattended. The design that
follows from it is `../design/trips.md`.

The owner's words: "What alerts to get depends very much on what I'm doing. If I'm walking, I will want alerts within
a certain distance. If I'm driving, I'm generally not going to want alerts because I'm driving. But ideally, I would
be able to put in a destination, see the Google Maps route that I'm likely to take, and identify anything within a
certain detour time of my route, but no buzzing alerts." He already plans road trips by hand: a route in Google Maps
with a few stops added.

## How to read this document

- Every platform fact carries a tag such as [G1]. Section 9 gives each tag's address. Every page was read on
  9 December 2026 unless section 9 says otherwise; the date a page shows of itself is given where it has one.
- "NOT READ" marks a page that could not be read. Nothing is guessed in its place.
- "Measured" numbers were measured here on 9 December 2026: one route and one small table were asked of the public
  Valhalla server (section 8, three requests in all, nothing personal in them), and the corridor counts were taken
  from this repository's real points file (119,573 places, `build/app-data/data/raw/*.pts`).
- "Read as" marks a reading of a rule that is not spelled out; the design takes it and says so.

## 1. Summary

1. **Google's route cannot be drawn on our map.** The Google Maps Platform terms forbid using Directions, Routes and
   Distance Matrix content "in conjunction with a non-Google map", and Google's core services "with or near a
   non-Google Map" [G1][G2]. A Google route, a Google travel time, or a list of places worked out from them, beside our
   Leaflet map, is not allowed. Doing the whole trip screen on a Google map instead would need the owner's Google
   Cloud account with billing, lose the offline map, and still meet the terms' ban on use "in a listings or directory
   service" [G2]. Not recommended.
2. **Handing the journey to Google Maps is free and allowed.** A Google Maps link needs no key, no account and no
   billing; it takes a start, an end, a travel mode and up to 9 stops (3 in a phone's browser), each of which may be
   given as latitude and longitude [G4]. This is how the person gets Google's real route and navigation.
3. **An open router can give the likely road route today, with no account.** FOSSGIS e.V. runs public OSRM and
   Valhalla servers from OpenStreetMap data. Its terms allow use by others with attribution, a "fix the map" link, an
   identifying User-Agent and at most one request per second; commercial use only where the service is not a
   substantial part of the offer, and no high-traffic use [F1]. Measured: its Valhalla server answers from a phone-like
   origin (it sends `Access-Control-Allow-Origin: *`), offers both routes and tables of travel times, and its tiles were
   rebuilt this morning (section 8). The other free hosted routers need an account of the owner's (openrouteservice,
   Geoapify), forbid commercial use (GraphHopper free, Stadia free), or forbid keeping results (Mapbox) [O3]-[O9].
4. **Hosting a router ourselves is possible on the shared machine, just.** Valhalla serves from one memory-mapped tile
   file; for Britain and Ireland (a 2.5 GB OpenStreetMap extract [O10]) the tiles would be about 3 GB on disk and the
   service about 1.5 to 2.5 GB of memory with one worker, by scaling published figures for Germany [O12]. The tiles
   must be built on a bigger machine (16 GB of memory is the maintainers' advice [O13]) and copied over. OSRM would need
   about 5 GB of memory to serve the same area by its own published rule [O11], which the shared machine does not have.
5. **An open router's route is usually the road Google Maps would take, but not always, and its times are traffic-free.**
   No study compares the two in Britain. Published comparisons elsewhere find open-router times shorter than real
   ones, badly so in congested cities [Q1][Q2]. The design must show the route on the map before anyone trusts the
   list, offer the router's alternative routes, say "about" on every time, and leave real navigation to Google Maps.
6. **Detour time: estimate on the phone at once, then check with the router.** A distance-and-speed estimate needs no
   network and lists places instantly; the router then works out, for each candidate, "leave the route, reach the
   place, rejoin further on, minus what that stretch would have taken" with one-to-many tables. For 200 miles and the
   alert layers (about 100 candidates, measured) that is about 34 table requests, about 40 seconds at one request a
   second.
7. **Driving or walking.** The alert engine already stays quiet while its smoothed speed is above 6 m/s, but it has no
   memory, so a car stopped at lights or in a queue can be told about a place. Android's activity recognition would
   know better but brings a "physical activity" permission, Google Play services and Play's health-data rules [A1]-[A4].
   A latch on speed alone (quiet once the speed has passed about 25 mph, until two minutes at walking pace) covers the
   owner's case without a new permission.

## 2. Google (a)

### 2.1 What the terms say

The general terms, last modified 26 August 2026 [G2], section 3.2.3:

- (a) No scraping: not "pre-fetch, index, store, reshare, or rehost Google Maps Content outside the services" and not
  "bulk download ... directions, distance matrix results".
- (b) No caching "except as expressly permitted under the Maps Service Specific Terms".
- (d)(iii) not "use the Google Maps Core Services in a listings or directory service or to create or augment an
  advertising product".
- (e) "No Use With Non-Google Maps. To avoid quality issues and/or brand confusion, Customer will not use the Google
  Maps Core Services with or near a non-Google Map in a Customer Application."

The service-specific terms, last modified 24 November 2026 [G1], for customers whose billing address is outside the
European Economic Area (the United Kingdom is outside it):

| Service | Without a Google map | With a non-Google map | Keeping results |
|---|---|---|---|
| Directions API (4.1 to 4.3) | Allowed | "must not use ... in conjunction with a non-Google map" | latitude and longitude "for up to 30 consecutive calendar days, after which Customer must delete" them |
| Distance Matrix API (5.1, 5.2) | Allowed | Must not | Not stated, so not allowed under 3.2.3(b) |
| Routes API (20.1 to 20.3) | Allowed | Must not | latitude and longitude for up to 30 days |
| Any (A.3) | | | `place_id` may be kept |

The EEA version [G3] (last modified 28 October 2026) applies only to EEA billing addresses and is stricter still for
Routes ("may not use description or steps from the Routes API With any Map").

**Read as:** a route line from Google on our map is forbidden outright; Google travel times used to choose which of our
places to list beside our map are "in conjunction with a non-Google map" and also forbidden; a text-only list with no
map anywhere on the screen would be allowed by 20.1 but is not what the owner asked for and still sits in a "listings
or directory service" (3.2.3(d)(iii)).

### 2.2 What it costs

From the pricing page, updated 19 November 2026 [G5], per 1,000 calls, in US dollars, with the free calls each month:

| SKU | Free each month | Up to 100,000 | 100,001 to 500,000 |
|---|---|---|---|
| Routes: Compute Routes Essentials | 10,000 | 5.00 | 4.00 |
| Routes: Compute Route Matrix Essentials (per element) | 10,000 | 5.00 | 4.00 |
| Routes: Compute Routes Pro | 5,000 | 10.00 | 8.00 |
| Directions (legacy) | 10,000 | 5.00 | 4.00 |
| Dynamic Maps (Maps JavaScript) | 10,000 | 7.00 | 5.60 |
| Maps SDK (Android, iOS) | Unlimited | | |

At the owner's own volume (a few trips a month) this would cost nothing, but every SKU needs a Cloud project with a
billing account and a key [G5]. Matrix is billed per element, so one trip of 300 candidates checked with two elements
each is 600 elements.

### 2.3 Doing the whole trip screen on a Google map

What it would take: the owner's Google Cloud account, a billing account, an API key restricted to the app, the Maps
SDK for Android (free, unlimited [G5]) through a native plugin, or the Maps JavaScript API in the WebView (paid per
load), plus Routes. Google's attribution and logo would be shown as its documentation requires [G1, A.2].

What could be shown: our places as our own markers on Google's map (our content on their map is not forbidden), the
Google route, Google travel times. What could not: our OpenStreetMap-based map, the overview basemap that works with
no signal, our layers' styling over our own tiles. Offline, the Google map shows only what the SDK happens to have
cached; the terms allow route coordinates to be kept 30 days [G1 20.3], so a saved trip would have to expire. The
"listings or directory service" ban [G2 3.2.3(d)(iii)] is a real doubt for an app whose purpose is a list of places.

Conclusion: not for this version. It needs an account and billing that only the owner can open, gives up the offline
map that is the app's point, and carries a terms risk.

### 2.4 The Google Maps link (Maps URLs)

From the Maps URLs guide, updated 2 December 2026 [G4]:

- Form: `https://www.google.com/maps/dir/?api=1&origin=...&destination=...&waypoints=...&travelmode=driving`.
  `api=1` is required.
- "You don't need a Google API key, a Google Cloud console project, or a Cloud Billing account to construct or open
  links with Maps URLs. Opening a link doesn't incur Google Maps Platform usage charges."
- `origin`: optional; without it Google Maps starts from the device's position when it has one.
- `waypoints`: separated by `|` (encoded `%7C`); "up to three waypoints supported on mobile browsers, and a maximum of
  nine waypoints supported otherwise"; shown in the order given; "Each waypoint can be either a place name, address, or
  comma-separated latitude/longitude coordinates." "Waypoints are not supported on all Google Maps products; in those
  cases this parameter will be ignored."
- `travelmode`: `driving`, `walking`, `bicycling`, `two-wheeler` or `transit`.
- `dir_action=navigate`: starts navigation when the origin is the device's position, otherwise a route preview.
- On Android, if the Google Maps app is installed and enabled the link opens in it; otherwise in a browser. The same on
  iPhone. Links are limited to 2,048 characters.

**Read as:** "otherwise" covers the Google Maps apps on Android and iPhone and the desktop site, so the honest limit is
9 stops in the app and 3 when the phone has no Google Maps app. A link with ten points of `51.12345,-1.12345` is about
350 characters, well under 2,048.

## 3. Open routers (b)

### 3.1 Public demonstration and community servers

| Server | Rule | Can the app use it? |
|---|---|---|
| FOSSGIS OSRM (`routing.openstreetmap.de`, also answers as `router.project-osrm.org`) and FOSSGIS Valhalla (`valhalla1.openstreetmap.de`) | FOSSGIS terms [F1]: clear OpenStreetMap attribution and a link to `https://www.openstreetmap.org/fixthemap`; the operator's email address easy to find on the app's website and store entries; "Explicitly recommended: The URLs of our services should not be hardcoded into the app"; a User-Agent "identifying the application" (a library's own is not enough); a referrer where possible; at most two connections (scripts one); "Commercial use is only permitted if the use of the services does not constitute a substantial part of an online offering"; "Websites with high traffic volumes are generally not permitted"; no mass downloading; routing servers "Maximum one request per second"; may be withdrawn "at any time without stating reasons"; "each service is backed by only a single server. We do not guarantee availability." The ban on use in apps without consent is written for the tile server only. The about page adds that a route request "is saved in the server log file" [F2]. | **Yes, read as allowed** for a free app that identifies itself, credits OpenStreetMap, links to "fix the map", asks one thing at a time at most once a second, reads the server's address from a file it fetches rather than only from its code, and stays small. Doubts: whether the app's advertisement slot makes it "commercial", whether routing is "a substantial part" of it, and whether many phones together count as "high traffic". |
| OSRM project's demonstration page [O1] (edited 17 December 2020) | "restricted to reasonable, non-commercial use-cases", "Do not exceed 1 request per second", no guarantees; points to the FOSSGIS terms above. The older policy page [O2] adds a valid User-Agent, attribution of the data licence and of OSRM, and that a commercial product using it must be publicly accessible and not behind a paywall. | The same servers as the FOSSGIS row. |

FOSSGIS's privacy policy could not be read: `https://www.fossgis.de/datenschutzerklaerung/` returned "Not Found" and
no other address for it was found (NOT READ). How long the routing logs are kept is therefore not known.

### 3.2 Hosted services with a free allowance

| Service | Free allowance | Terms that matter | Table of travel times | Usable today? |
|---|---|---|---|---|
| openrouteservice (HeiGIT) [O3][O4][O5] | Standard plan, 0 EUR, "Free to use for everyone": Directions 2,000 a day and 40 a minute; Matrix 500 a day and 40 a minute | Commercial use allowed on Standard (FAQ). One account per person; "a public application must not integrate an API key into the client", so requests go through our own server or each user brings a key (FAQ). Prohibited conduct includes "Transmit personal data (apart from the data required by the HeiGIT account management)" [O4]. Results under CC-BY-SA 4.0; credit "© openrouteservice by HeiGIT \| Data from OpenStreetMap" [O4]. Caching: allowed in effect, results may go stale (FAQ). | 3,500 origin-destination pairs a request; 50 waypoints and 6,000 km per route [O5] | No: needs the owner's account and our server to be live (it is not: requirements reading 3); the daily allowance is shared by every user; a trip's two ends may be personal data, which its terms forbid sending. |
| Geoapify [O6] | 3,000 credits a day, up to 5 requests a second | Free plan allowed for commercial apps "including in production"; Geoapify and OpenStreetMap attribution required [O6]; no caching rule found in its terms | Matrix up to 1,000 elements; cost `max(sources, targets) × min(sources, targets, 10)` credits | Needs an account of the owner's. A possible later fallback. |
| GraphHopper [O7] | 500 credits a day | "The Free Plan is for non-commercial use only"; 5 locations a request | Not stated for the free plan | No (non-commercial only; the slot shows advertisements). |
| Stadia Maps [O8] | 200,000 credits a month | "Commercial use not allowed" on the free plan; matrix 10 credits an element | Yes | No. |
| Mapbox [O9] | Directions 100,000 requests and Matrix 100,000 elements a month free | Product terms 2.10.1: "Customer shall not export, download, cache or store results from any request to a Navigation API." | Yes | No: a saved trip for use with no signal would break 2.10.1; needs an account. |

### 3.3 Hosting a router ourselves (Great Britain and Northern Ireland)

The machine: 2 cores, about 3 GB of memory to spare, under 30 GB of free disk, shared. Preparing data can be done
elsewhere and copied over.

Input: Geofabrik's `britain-and-ireland-latest.osm.pbf` is 2.5 GB; `great-britain` alone is 2.1 GB and
`ireland-and-northern-ireland` 400 MB [O10]. Northern Ireland is only offered inside the Ireland file, so the Britain and
Ireland file is the one to use (it also lets a Belfast trip cross the border).

| Router | Prepare | Serve | Fits the shared machine? |
|---|---|---|---|
| OSRM [O11] (planet figures only, "scale roughly linear with input data size"; edited 24 November 2021) | Planet 61 GiB input: car `extract` 415 GiB, `contract` (CH) 230 GiB, or MLD `partition` 220 GiB and `customize` 174 GiB; 300 GB of output files. Scaled to 2.5 GB: about 17 GB to extract, 9 GB to contract, 12 GB of files. | Planet car "around 123 GiB of RAM"; rule: memory is about the size of the prepared files. Scaled: about 5 GB. | No: about 5 GB to serve against 3 GB spare. |
| Valhalla [O12][O13][O14] | No official figures. The maintainer recommends 16 GB of memory "even for "smaller" extracts like germany" (30 August 2021) [O13]; a Germany build takes about 20 to 30 minutes [O14]. | Germany: "the `valhalla_tiles.tar` of Germany is about 4.6 GB"; memory-mapped; "around 1.15 GB under "Mapped" for a single and two threads"; tile cache default 1 GB (`max_cache_size`, can be lowered); "1.6 GB per thread in idle usage" and "an additional 0.8 GB per thread" at peak on 100 to 400-location tables (25 July 2024 to 6 March 2026) [O12]. Germany's extract is about 4.3 GB, so Britain and Ireland's tiles would be about 2.7 GB. | Yes, tightly: one worker thread, the tile cache lowered to 256 MB, tables kept to 50 locations: about 1.5 to 2.5 GB of memory (an estimate from [O12], to be measured). Disk about 3 GB per tile set, 6 GB while a new set replaces the old. |
| GraphHopper | Not researched in figures. | | |

Licences: OpenStreetMap data is under the Open Database Licence 1.0; a route worked out from it is a "produced work"
that needs the OpenStreetMap credit ("© OpenStreetMap contributors") where it is shown. OSRM is BSD-2-Clause
(`LICENSE.TXT` [O18]) and Valhalla MIT (`COPYING` [O18]); running either on our server puts no licence duty on the
app. openrouteservice results are CC-BY-SA 4.0 [O4].

The FOSSGIS terms themselves point people who need more to host OSRM or Valhalla themselves [F1].

## 4. Is the open router's route the one Google Maps will take? (c)

What is known:

- No published study compares OSRM or Valhalla with Google Maps on British roads (searched 9 December 2026, nothing
  found).
- Lagos, 385 emergency journeys, BMJ Global Health 2021: median actual drive 50 to 52 minutes; OSRM's median estimate
  11 minutes, Google Maps' 40; mean errors over 45 minutes for OSRM and 14 for Google Maps [Q1]. A congested city with
  poor map data; the worst case.
- United States, 10,000 pairs, ISPRS 2023: OSRM judged "a low-cost, accurate, and efficient solution" among six methods
  including Google Maps [Q2] (abstract only; no head-to-head figures on the page).
- Why: open routers use fixed speeds by road type with no traffic; Google Maps uses traffic now and as it usually is
  at that time. On a long rural or motorway trip the road chosen is usually the same, because the fastest road is
  obvious; where two roads are close in time (A1 or A19, M6 or A6, through a town or round it) the choice can differ.
- Measured: York to Newcastle on FOSSGIS Valhalla: 148 km, 1 h 59 min, by the A1(M), with one alternative of 157 km
  and 2 h 29 min (section 8). Not compared with Google here (that would mean using Google's service outside its
  terms, or by hand: left to the "one real route checked by hand" test of REQ-21).

What the design should do about the difference:

1. Draw the route on the map before the list, so the person sees which road it is.
2. Ask for the router's alternative routes and let the person pick the one that matches the way they mean to go
   (Valhalla offers up to `alternates` for two-location routes [O15]).
3. Say "about" on every time, and call the router's whole-journey time "without traffic".
4. Hand the chosen places to Google Maps as stops: Google then routes and times the real journey with traffic.
5. A detour is the extra time compared with the router's own route; it does not depend on Google's route being the
   same, only on the place being near the road the person actually takes, which point 2 lets them check.

## 5. Working out "within a certain detour time" (d)

Measured candidate counts (York to Newcastle, 147.6 km of route, the real points file):

| Within this distance of the route | Every place | Highlights only | Highlights in the alert layers (the alert default: 13 layers, no listed buildings, plaques, milestones, war memorials or museums) |
|---|---|---|---|
| 500 m | 612 | 271 | 20 |
| 1 km | 845 | 388 | 23 |
| 2 km | 1,115 | 459 | 26 |
| 3.9 km | 1,584 | 650 | 47 |
| 6.1 km | 1,966 | 793 | 59 |
| 12.8 km | 2,965 | 1,293 | 100 |

A 200-mile (322 km) route has about 2.2 times these. With the alert layers that is about 100 to 220 candidates;
with every layer on, a few thousand. The phone found all the distances in 0.65 s in Python on a desktop; the points
file's grid index makes it cheap.

### 5.1 Method 1: distance from the route line, on the phone

For each place in the grid cells along the route, the shortest distance to the route line (segment by segment in a
local flat projection) and how far along the route that nearest point is.

- Requests: none. Size: the route's shape (about 1,900 points for 148 km, measured; about 4,000 for 200 miles).
- Time: tens of milliseconds on a phone (to be measured).
- How wrong: distance is not time. A place 1 km from a motorway with no junction for 10 km is 20 minutes away; a place
  2 km across a river or an estuary may have no bridge for miles; a dead-end valley doubles the way back.
- Wording: a distance, never a time.

### 5.2 Method 2: an estimate from distance and typical speed, on the phone

`estimate = exitPenalty + 2 × distanceOff × roadFactor / sideSpeed`, with starting values `exitPenalty` 120 s (slow
down, turn off, rejoin), `roadFactor` 1.35 (roads are longer than a straight line), `sideSpeed` 13.4 m/s (30 mph).
These are guesses, not published figures, and are tuned against the router on the golden routes.

- Requests: none. Time: as method 1.
- Examples: 1 km off is `120 + 2 × 1000 × 1.35 / 13.4` = 321 s, about 5 minutes; 3.9 km off is 900 s, 15 minutes.
- How wrong: as method 1, in both directions. Too kind next to motorways and across water; too harsh for a place
  beside a fast road with a junction close by. It never knows a place is unreachable by road.
- Wording: "about", to the nearest 5 minutes (never under 5), and marked as a guess.

### 5.3 Method 3: real travel times from the router

For a place P whose nearest point on the route is at distance `a` along it: pick a point A on the route well before
`a` and a point B well after; the detour is `time(A to P) + time(P to B) - (routeTime(B) - routeTime(A))`, where
`routeTime` is the router's own time along its route. Because the router finds the best way from A to P, it finds
where to leave the route by itself; A and B only need to be far enough out (10 km or more) to include the junctions
the best way would use. A and B carry the route's heading so the router does not put them on the opposite
carriageway (Valhalla locations take `heading` and `heading_tolerance` [O15]).

Batching: Valhalla's `sources_to_targets` takes one source and many targets, or many sources and one target, in one
request [O16]; its default limit is 2,500 pairs and 400 km for cars (`max_matrix_location_pairs`,
`max_matrix_distance`, read from `valhalla_build_config` today) [O17]; FOSSGIS does not publish its own limits. Cut
the route into 20 km stretches; for each stretch with candidates, one request "A to every candidate" and one "every
candidate to B", at most 49 candidates a request.

| Route and places | Requests | Size of each | Time at one a second |
|---|---|---|---|
| 200 miles, alert layers, about 100 to 200 candidates in 17 stretches | about 34 | about 2 to 4 KB out, under 1 KB back | about 35 to 50 s |
| 200 miles, every layer, capped at the 300 best estimates | about 40 | the same | about 45 s |
| openrouteservice instead (500 tables a day for the whole app) | the same 34 | | a dozen trips a day for everyone |

Measured: one table of 1 source and 3 targets took 0.14 s on FOSSGIS Valhalla (section 8).

- How wrong: traffic-free times (section 4); the router reaches the nearest road it can drive to, not the place (a
  stone in a field 400 m from the lane counts as the lane); stops and parking are not counted; a place on a road the
  router cannot reach comes back as no route (`null` [O16]). Motorways, rivers and dead ends are handled correctly
  because the times are by road.
- Wording: "about", rounded up to the minute.

### 5.4 What the design should do

Method 2 at once, with no network, so the list is useful immediately and with no signal; method 3 afterwards, stretch
by stretch in route order, replacing each guess with the router's time and dropping places the roads put out of
reach. Method 1's distance is the corridor that decides which places are considered at all: the distance at which the
method 2 estimate reaches one and a half times the chosen detour.

## 6. Privacy (e)

| Option | What leaves the phone | To whom | Kept? |
|---|---|---|---|
| FOSSGIS Valhalla, called by the phone | The phone's internet address, the app's User-Agent, the trip's start and end (precise), the router's own points along the route (A and B points), the positions of the candidate places (public places, but together they trace the corridor), the time | FOSSGIS e.V., Germany | "saved in the server log file" [F2]; for how long is not known (privacy policy NOT READ) |
| Through our own server (proxy or our own Valhalla) | To us: the same, unless the app sends it without its address | Us; and onward to the router if we only pass it on | Our server must not log the coordinates, must not keep them after the answer, and must keep the address only in the short-lived logs the notice already names |
| openrouteservice through our server | As above, plus onward to HeiGIT | HeiGIT gGmbH, Germany | Its terms forbid sending personal data [O4] |
| Google Maps link | The start (or none: Google uses the phone's position), the end and the stops | Google, when the person taps and the Google Maps app or site opens | Google's own terms; the app sends nothing itself |

The start is the most personal point: a trip from home is a home address. The router needs it to within a road or
so; rounding it to 3 decimal places (about 110 m by 70 m) would leave it identifying a street and could start the route
on the wrong road. The honest course is to say plainly, at the point of asking, that the start and the end go to the
route service, and to make typing a town instead of "My location" easy.

Play's Data safety form [P1]: data sent off the phone is "collected" even if a third party receives it; a transfer
"based on a specific user-initiated action, where the user reasonably expects the data to be shared" is not "sharing";
"ephemeral" processing must still be declared and may only be hidden if it is held in memory and not kept, which
FOSSGIS's logging rules out. So: precise location, collected, optional, for app functionality, not ephemeral; not
shared (user-initiated). Handing stops to Google Maps is an on-device transfer to another app started by the person,
which is also not "sharing".

What the privacy notice must say (REQ-14): that planning a trip sends the start, the end and the positions of places
near the route to the named route service (today FOSSGIS e.V. in Germany) with the phone's internet address, that the
service keeps them in its logs, that nothing about the trip goes to our server, that the last trip is kept on the phone
only and forgotten after 30 days or when cleared, and that "Open in Google Maps" hands the end and the stops to Google.

## 7. Driving and walking for the alerts (f)

### 7.1 The engine now

From `core/src/alerts/engine.ts` (`onFix`, steps 5 and 10) and `policy.ts`, as built:

- Speed per fix: the fix's own speed when the phone gives one, else distance over time when the fixes are 1 to 120 s
  apart. Smoothed: `speedSmooth = 0.5 × new + 0.5 × old`; reset to the new value after a gap of more than 120 s; reset
  to unknown when a jump is accepted.
- The gate: when `includeVehicles` is false (the default) and `speedSmooth > 6.0` m/s (13.4 mph, 21.6 km/h), the fix
  is answered `none('speed')`, every streak is cleared, and nothing is marked told, so the places passed can still be
  told later.
- The words today: "Buzz when I am travelling fast", off; "Off: alerts stop above about 13 mph, so a car passing
  milestones does nothing" (ux.md S-16).
- What it misses: there is no memory. Two fixes at 0 m/s at traffic lights bring `speedSmooth` from 13 to about 3 m/s
  within 10 s, below the gate, and a place within 100 m of the lights can be told; the same in a queue, a car park, or a
  slow village street. Cycling at 4 to 7 m/s goes in and out of the gate.

### 7.2 What Android offers

- Activity Recognition Transition API [A1]: `IN_VEHICLE`, `ON_BICYCLE`, `RUNNING`, `STILL`, `WALKING`, entering and
  leaving, delivered to a `PendingIntent`; needs `com.google.android.gms:play-services-location` and the permission;
  "The latency of event detection might vary by device."
- `android.permission.ACTIVITY_RECOGNITION` is "dangerous" (asked at run time) [A2], shown as "Physical activity".
- Play: the permission is listed as "in scope of health related sensitive data"; apps using it "must prominently
  disclose how user data will be used, describe the type of data being accessed" and have "affirmative consent"; some
  developers must also complete the Health apps declaration [A3]. For Data safety it maps to "Health and fitness,
  Fitness info" [A4] (not collected while it stays on the phone).
- `CarConnection` (androidx.car.app, from 1.1.0) [A5]: tells an app whether the phone is projecting to a car head unit
  (`CONNECTION_TYPE_PROJECTION`, Android Auto) or running on one; no permission is named on the page. Only helps people
  who use Android Auto.

### 7.3 Is anything beyond the speed gate worth having?

A latch on speed: once the smoothed speed has gone above a speed only vehicles sustain (11 m/s, about 25 mph), count
the person as driving until the speed has stayed at walking pace (2.5 m/s or less) for two minutes, or the phone has
had no fix for two minutes and the next is slow. This fixes the lights, the queue and the car park without a
permission. Cycling stays on the existing gate (quiet only while above 13 mph) unless a long fast descent passes
25 mph. Activity recognition would be more accurate in queues but costs a dangerous permission, Play services in the
alert path, the health-data disclosure and possibly a declaration; not worth it for this version. `CarConnection` is
cheap but narrow; later, if wanted.

## 8. What was measured here

All on 9 December 2026 from this machine, User-Agent `routing-terms-research/1.0`, at least two seconds apart:

1. `GET https://valhalla1.openstreetmap.de/status`: version 3.9.3; actions include `route` and `sources_to_targets`;
   tiles last modified 2026-12-09 06:14 UTC; `access-control-allow-origin: *` sent to an `Origin: https://localhost`
   request.
2. `POST /route` with `Content-Type: text/plain`, York (53.9599, -1.0873) to Newcastle (54.9783, -1.6178), `costing`
   `auto`, `directions_type` `maneuvers`, `alternates` 2: HTTP 200, CORS header present, 148 km and 7,146 s, 26
   maneuvers each with `time`, `length`, `begin_shape_index`, `end_shape_index` and `highway`; a 1,905-point shape
   (8,695 characters of polyline6); one alternative of 157 km and 8,963 s. So a POST of type `text/plain` (which a
   browser sends without a preflight request) is accepted.
3. `POST /sources_to_targets`, one source with a heading and three targets, `verbose: false`: HTTP 200 in 0.14 s;
   `durations` and `distances` as nested arrays, `algorithm: costmatrix`, a warning code 215 with no text.

Corridor counts: section 5, from `build/app-data/data/raw/places-2026-11-30.1.c6cc8640.pts`.

## 9. Sources (all read 9 December 2026)

| Tag | What | Address |
|---|---|---|
| G1 | Google Maps Platform Service Specific Terms (last modified 24 November 2026) | https://cloud.google.com/maps-platform/terms/maps-service-terms |
| G2 | Google Maps Platform Terms of Service (last modified 26 August 2026), 3.2.3 | https://cloud.google.com/maps-platform/terms |
| G3 | Google Maps Platform EEA Service Specific Terms (last modified 28 October 2026) | https://cloud.google.com/terms/maps-platform/eea/maps-service-terms |
| G4 | Maps URLs, Get started (last updated 2 December 2026) | https://developers.google.com/maps/documentation/urls/get-started |
| G5 | Google Maps Platform pricing (last updated 19 November 2026) | https://developers.google.com/maps/billing-and-pricing/pricing |
| F1 | FOSSGIS e.V., terms of use of its OSM servers (German and English; no date shown) | https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (read in headless Chromium; plain fetch was blocked by a bot check) |
| F2 | About routing.openstreetmap.de (no date shown) | https://routing.openstreetmap.de/about.html |
| O1 | OSRM wiki, Demo server (edited 17 December 2020) | https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server |
| O2 | OSRM wiki, API usage policy (edited 17 December 2020) | https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy |
| O3 | HeiGIT plans (no date shown) | https://account.heigit.org/info/plans |
| O4 | HeiGIT terms of service (no date shown) and FAQ | https://account.heigit.org/info/tos and https://account.heigit.org/info/contact |
| O5 | openrouteservice hosted API restrictions (docs 10.1.2) | https://giscience.github.io/openrouteservice/hosted-api-restrictions |
| O6 | Geoapify pricing, pricing details, terms | https://www.geoapify.com/pricing/, https://www.geoapify.com/pricing-details/, https://www.geoapify.com/terms-and-conditions/ |
| O7 | GraphHopper pricing | https://www.graphhopper.com/pricing/ |
| O8 | Stadia Maps pricing | https://stadiamaps.com/pricing/ |
| O9 | Mapbox pricing, and Mapbox Product Terms (October 20, 2026), 2.10.1 | https://www.mapbox.com/pricing and the PDF linked from https://www.mapbox.com/legal/product-terms |
| O10 | Geofabrik, Europe and United Kingdom downloads | https://download.geofabrik.de/europe.html, https://download.geofabrik.de/europe/united-kingdom.html |
| O11 | OSRM wiki, Disk and Memory Requirements (edited 24 November 2021) | https://github.com/Project-OSRM/osrm-backend/wiki/Disk-and-Memory-Requirements |
| O12 | Valhalla discussion 4816, memory when serving Germany | https://github.com/valhalla/valhalla/discussions/4816 |
| O13 | docker-valhalla issue 30, memory to build tiles | https://github.com/nilsnolde/docker-valhalla/issues/30 |
| O14 | Valhalla discussion 5309 (Germany build time, from a search summary; the page itself was not opened) | https://github.com/valhalla/valhalla/discussions/5309 |
| O15 | Valhalla route API reference | https://valhalla.github.io/valhalla/api/route/api-reference/ |
| O16 | Valhalla matrix API reference | https://valhalla.github.io/valhalla/api/matrix/ |
| O17 | Valhalla default configuration (`service_limits`) | https://raw.githubusercontent.com/valhalla/valhalla/master/scripts/valhalla_build_config |
| O18 | OSRM and Valhalla licence files | https://github.com/Project-OSRM/osrm-backend/blob/master/LICENSE.TXT, https://github.com/valhalla/valhalla/blob/master/COPYING |
| Q1 | "In cities, it's not far, but it takes long", BMJ Global Health 2021;6(1):e004318 (abstract) | https://pmc.ncbi.nlm.nih.gov/articles/PMC7839900/ |
| Q2 | "A comparative study of methods for drive time estimation on geospatial big data", ISPRS Archives XLVIII-4/W7-2023, 53-60 (abstract) | https://par.nsf.gov/biblio/10492127-comparative-study-methods-drive-time-estimation-geospatial-big-data-case-study-usa |
| P1 | Play Console Help, Data safety section | https://support.google.com/googleplay/android-developer/answer/10787469 |
| A1 | Detect when users start or end an activity (Transition API) | https://developer.android.com/develop/sensors-and-location/location/transitions |
| A2 | Manifest.permission, ACTIVITY_RECOGNITION | https://developer.android.com/reference/android/Manifest.permission#ACTIVITY_RECOGNITION |
| A3 | Play Console Help, Health apps | https://support.google.com/googleplay/android-developer/answer/13996367 |
| A4 | Declare your app's data use (version history to 13 December 2022) | https://developer.android.com/privacy-and-security/declare-data-use |
| A5 | CarConnection reference | https://developer.android.com/reference/androidx/car/app/connection/CarConnection |

Not read: FOSSGIS's privacy policy (`https://www.fossgis.de/datenschutzerklaerung/`, "Not Found"; no other address
found).
