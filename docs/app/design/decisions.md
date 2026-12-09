# Integration decisions and build order

The five design sections were written at the same time. Where they disagree, this file decides. The
order of authority is: this file, then the section that owns the contract (the list is at the end),
then the brief.

## Decisions

| # | Question | Decision |
|---|---|---|
| I-01 | Error body from the server | As `api.md`: `{error, message, field?, reason?, retryAfterS?}`. `error` is the code. `architecture.md`'s `ServerClient` maps from that. |
| I-02 | Storage port names | As `data.md` section 8: `SqlDb`, `SqlTx`, `PlacesStore`, `UserStore`, `StorageFactory`, `DataInstaller`. Where `architecture.md` asks for a query by another name (`byRow`, `namesForRows`, `rowsForIds`, `searchRows`, `countSearch`, viewport and nearest), the storage implementer adds it to `PlacesStore` and records it in `data.md`. |
| I-03 | Native plugins | Two local plugins: `mobile/plugins/ir-data` (install and update of the data files, `data.md` section 11) and `mobile/plugins/ir-alerts` (`alerts.md`). |
| I-04 | CORS | The server sends the headers `api.md` lists. The phone build does not depend on them (it calls through the native HTTP layer) and the browser tests reach the server through the static host's proxy. |
| I-05 | Interface text | One catalogue, `core/text/en-GB.json`, as `ux.md` section D. The server cannot embed a file outside its module, so `make text` copies the keys the server and the native code need into `server/internal/webtext/en-GB.json` and the plugin's `strings.xml`, and a test in each fails when the copy is stale. |
| I-06 | Mail in tests | The browser tests run the real SMTP mailer against a small sink on the `smtp` port (`testing.md` section 4). The file mailer of `server.md` stays for local development. |
| I-07 | Ports | As `testing.md`: for the main checkout 7410 web, 7411 server, 7412 mail sink, 7413 spare, 7414 emulator server, 7415 emulator mail; other checkouts 7420 + 6 x slot. The scaffold's two-port scheme is replaced by `scripts/app/ports.mjs`. |
| I-08 | When a new account's reports count | Revised after review 2 (SA-02): `MinAccountAge` defaults to 48 hours, and an account whose address is on the reviewer allow-list is exempt. So the owner's own first report rolls up at once, and a stranger cannot change a place's public status with accounts made that minute. It stays one setting. |
| I-09 | A notification's "Mark visited" | Writes a visited mark (kept on the phone, synced when signed in). It is not a report and carries no position. |
| I-10 | "Not now" | Shortens that place's 14-day silence to 24 hours, as `alerts.md`. |
| I-11 | Exploring mode end | No automatic stop by default; `autoStopHours` exists as a setting. |
| I-12 | Pins and screen readers | DOM pins up to the threshold, canvas beyond; the list is the accessible equivalent. Keeping the nearest pins as DOM at every zoom is left for later. |
| I-13 | Play services | `play-services-location` is used under Google's terms with the framework location source as the fallback; listed in the handover for the owner to confirm. |
| I-14 | Licences of build-only tools | The allow-list applies to what ships in the app. Build-only tools under other licences are named in an exceptions file with the reason. |
| I-15 | Skipped parts of `make verify` | Exit 0 with "SKIPPED (not a pass)" on a developer machine; `STRICT=1` in CI makes a skip a failure. |
| I-16 | Dependencies | New npm, Go or Gradle dependencies are added only by the person running the build between waves, never by a task in the middle of one (two installs at once corrupt the tree). A task that needs one says so in its result. |
| I-17 | `core/src/index.ts` | Exports each area's `index.ts`. A task owns the area folders it is given and nothing else in `core/`. |
| I-18 | Online map detail and the person's position (review 2, AP-01) | Online detail stays on by default, as on the website. Any online map tells its tile server which area it is showing. While the map follows the person, the app asks for no tile finer than zoom 14, so the tile server learns the area to about a mile and not the spot. The setting's hint and the privacy notice say this in plain words, and nothing the app shows may claim that nothing about position leaves the phone. Whether the default should be off is the owner's to decide; it is one setting. |
| I-19 | One ceiling for all mail (review 2, SA-01) | The hourly ceiling on outgoing mail stays, but sign-in mail may use at most 80% of it (`RATE_MAIL_SIGNIN_SHARE`), so a flood of sign-in requests cannot hold back account-deletion and review mail. |
| I-20 | The sign-in limit per address (review 2, SA-03) | Kept as designed: six links an hour for one address, however many devices ask. A stranger who knows an address can use up its hour; the person is mailed each time, and devices already signed in are not affected. |
| I-21 | The advertisement slot (REQ-18; the owner on 9 December: "should be stick at the bottom, set up if you can else have a placeholder") | One slot stuck to the bottom edge of the app's frame, 50 px high plus the bottom inset, on every screen that shows content. It is not on first start and the permission explanations, the sign-in and account screens, or the start-up failure screen (advertising networks forbid advertisements on screens without content). Sheets and layers end above it, and nothing is ever covered by it. It is always there: with no advertisement it shows a quiet placeholder. What fills it, in this order: (1) a network banner, when a build is given the network's ids and the person's consent choice allows it. This is read as Google AdMob and is fitted after the slot exists; the AdMob account itself is the owner's to open, because opening it means accepting Google's agreement. (2) An advertisement from the owner's own list, `ads.json` beside the data files, chosen on the phone without position or any identifier, labelled "Advertisement" with the advertiser's name, and opened in the browser through the links port with nothing added to the address. (3) The placeholder. Play's "contains ads" answer becomes yes from the first build with the slot. |
| I-22 | The iPhone build (REQ-20, asked 9 December, to start after review round 2) | Capacitor's iOS project is added to `mobile/ios` and committed. Bundle id `io.github.edwh.interestingrocks`, the same string as the Android package. Built, tested on a simulator and uploaded to TestFlight by CircleCI on a Mac runner, with signing done by an App Store Connect API key held in CircleCI, never in the repository. CircleCI builds from GitHub, so the branch `places-app` is pushed to the map's own public repository for it; before the first push the tree is searched for anything private. First build: everything that needs no native iPhone code of ours (the map, offline data through the SQLite plugin, filters, place card, visited and wishlist, sign-in and reports when those are proved, alerts while the app is open). Alerts with the app closed need Swift for region monitoring and notifications and follow in a later build; the app says so on its alerts screen. Nothing here can be tried on this machine: the simulator tests in CircleCI and TestFlight on a real iPhone are the proof. |
| I-23 | Trips and alerts by activity (REQ-21, asked 9 December) | Alerts are for walking: the engine already stays quiet above a speed limit; the setting is named and shown ("Quiet when I am driving", on). A trip is a separate, quiet screen: destination, the likely route, and the places within a chosen detour time of it, in route order, from the places on the phone. The route comes from an open router, not from Google (its terms forbid drawing its routes on another map); "Open in Google Maps" hands over the journey with the chosen places as stops. Which router (a public service used within its terms, or one we host), how detour time is worked out and what is sent where are being researched before this is built. **Settled by `trips.md` (9 December):** the route and the road-checked detour times come from the FOSSGIS public Valhalla server, asked directly by the phone, within its rules (credit OpenStreetMap with a fix-the-map link, identify the app, at most one request a second, no heavy or substantially commercial use). Its address is not built into the code: it comes from `routing.json` beside the data files, so the router can be changed or trips switched off without a new release. A distance-based estimate is shown at once and works offline; each is then replaced by a road-checked time. Stops go to Google Maps by a link (9 stops a link in its app). The last trip is kept on the phone for 30 days. For alerts: quiet above 13 mph as now, and once past 25 mph quiet until two minutes at walking pace. Before the app is opened to the public, or if network advertising is switched on, routing moves to a router we host. |
| I-24 | Mail design (asked 9 December) | Every mail the server sends (sign-in, review sign-in, the deletion code and link) uses one MJML layout in the app's look, compiled to HTML at build time and embedded in the server; the compiled file is committed and a check fails when it is stale. MJML is a build-time tool only. A plain-text part is always sent. No remote pictures, no tracking links, nothing fetched when the mail is opened; a logo, if any, travels inside the mail. |

## Build order

The pool of tokens this build draws on is shared and may run out before the whole app is built, so the
work is ordered by what is useful on its own. Each milestone ends green (`make verify`), committed, with
an APK that installs.

| Milestone | What works when it is done | Requirements |
|---|---|---|
| M1 The map in your pocket | Install the APK. With no connection: the map with every place as pins and clusters over the built-in overview map, layers and filters as on the website, search, places near, the list, the place card with credits, my position, distance and bearing to a place, visited and wishlist kept on the phone. | REQ-01 to 06, 09, 13, 15 |
| M2 Nearby alerts | Exploring mode: the phone buzzes near a place with a rich notification and working buttons; alert settings; the while-open card. | REQ-12 |
| M3 The server | Accounts and sign-in by emailed link, reports, sync of visited and wishlist, community status, review pages, export to the corrections file, delete and download my data, deployment files. | REQ-07, 08, 10, 11, 14 (server side) |
| M4 Accounts and reports in the app | Sign in, Log a visit with the outbox, My reports, community status on the card, suggest a data source, account screens, data updates over the network. | REQ-05, 07, 08, 11, 14 |
| M5 Proof | Browser end-to-end tests of every flow against the real server, emulator walks, the review rounds and their fixes, the handover. | REQ-15, 16, 17 |

Review is not left to M5 alone: each milestone gets an adversarial review of its code before the next
one builds on it.

## Who owns which contract

- `data.md`: places database, points file, manifest, user database, storage ports, install and update.
- `api.md` and `server.md`: every endpoint, the report model, sign-in, community status, the server
  database, review and export.
- `alerts.md`: the alerts plugin interface, engine rules, trace fixtures, native outbox, notifications.
- `ux.md`: every screen, flow and word, and the design tokens.
- `architecture.md` and `testing.md`: module boundaries, the other platform adapters, the map, app state
  and start-up, build and CI, the test strategy and harnesses.
