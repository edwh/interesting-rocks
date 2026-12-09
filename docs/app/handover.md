# Handover: where the app build stands

Kept up to date as the build goes, so that it is true whenever the build stops. Last updated:
9 December 2026, 11:19. See "Where it stands".

## In one paragraph

The phone app is being built on branch `places-app` (local commits only; nothing has been pushed,
published, deployed or emailed). The debug APK, on the project's emulator with the network off, shows all
119,573 places over a built-in overview map with the website's layers, filters, search, places near, list
and place card, the person's position, and visited and wishlist kept across restarts. Nearby alerts work
on the emulator: with exploring switched on, walking past a place gives one notification with the place's
name, layer, distance and direction, a credited picture when one can be fetched, and the buttons Mark
visited, Directions and Not now. The server (sign-in by emailed link, reports, sync, community status,
review pages, export to the corrections file, download and delete my data, deployment files) is built and
its tests pass, but it is not deployed anywhere. Sign-in and reports in the app are being built and
proved against that server now.

## Where it stands (9 December, 12:50)

Done today, beyond the milestones in the table below:

- **Google Play:** version 0.1.0 (the map and nearby alerts, no sign-in) is on the internal testing track of
  the owner's Play developer account. How a release is made: `play-release.md`. The store listing holds the
  new icon and feature graphic as a draft; its descriptions (drafted in `store/play/listing.md`) and
  screenshots are not entered yet. The owner has asked for the open testing track next, with the same
  declarations as his other app wherever the facts are the same (`store/play-declarations.md`, being written).
- **The server is live** at the app's own web address, on the owner's host, with mail for the domain. It was
  redeployed at 11:13 with the fixes of review round 2 part one and the redesigned mails (commit e5738dd).
  It must be redeployed after part two's fixes and the change to reports below.
- **Review round 2:** part one, all 21 confirmed findings fixed (`reviews/review-2-server-and-alerts.md`).
  Part two (the server under load, the native side of alerts, whether the tests can fail): reviewed and
  checked; the server and test fixes are in; the alerts fixes are running. Part two's findings are not yet
  written into the review file.
- **The advertisement slot** (REQ-18): built, with its placeholder; no advertising network fitted.
- **The website** (REQ-19): built in `site/` with 84 tests and live at the app's address. It says the Android
  app is in beta testing and asks people to join by email; republished at 12:45 with the logo and the licence
  wording. When the open-testing link exists, rebuild it with that address (`site/README.md`).
- **Mail** (decision I-24): all four mails use one MJML layout compiled into the server.
- **Read only unless signed in** (I-25) and **zoom to me** (I-26): built, with unit, component and browser
  tests of the signed-out side. The signed-in browser tests wait for the sign-in proof (below).
- **The logo:** the owner's logo is the launcher icon (with a themed layer), the splash screen, the Play icon
  and feature graphic, the App Store icon and the website's icons, all made by `scripts/app/brand/make-icons.py`.
  Compiled into a debug build; not yet seen on a device.
- **The licence** (I-30): the code is under the GNU AGPL version 3 only, with an additional permission for
  Google Play services. The source address the app and website give must hold the running version's source:
  the branch has not been pushed yet.

Running now:

1. The alerts fixes of review round 2, part two (the last of its three fix agents).
2. Two changes for the next build: the app offers nearby alerts itself on first start and choosing a mode runs
   the whole set-up (I-27, I-28); a found or not-found report carries the phone's position and its accuracy,
   for the reviewer only (I-31).
3. The store forms for open testing: the declarations document, then the Console.
4. Research, apart from the app: openly licensed sources of places for four cities abroad
   (`docs/research/sources-poland-lithuania.md`).

Queued, in this order:

1. The proof of milestone 4, held until 2 above lands so that it proves the final flows: the sign-in, report
   and data-update screens joined to the real server, in a browser and on the emulator; the signed-in browser
   tests; the two failing browser tests put right; the emulator scenarios changed to the new alert set-up, and
   to a signed-in phone wherever a notification's Mark visited is used.
2. The server redeployed; part two's findings written into the review file.
3. A second build (0.2.0: sign-in, reports, the slot, read only, zoom, the alerts offer, the new icon, the live
   server's address and its links) after `make verify` and an emulator run: to the internal track, then an
   open-testing release with the declarations and the short film Play asks for of the location service.
4. A review round for milestone 4, the slot, the website, the mails and the changes above, and its fixes.
5. The iPhone build through CircleCI to TestFlight (REQ-20, decision I-22: it needs the branch pushed to
   GitHub, which has not been done yet; search the tree for private data before the first push).
6. The third wave: trips (REQ-21: researched and designed in `research/trips.md` and `design/trips.md`,
   decision I-23; nothing built); photos and comments from people, reviewed on the server, with position and
   accuracy (REQ-22, decision I-29; not yet designed). Later still: a person submits a new place, theirs to see at
   once and public only after review (REQ-23, decision I-32; not yet designed).
7. A final `make verify` and emulator run.

Known loose ends: two browser tests fail (BE-CARD-02: the card now has two "Recent visits" headings and the
test's selector matches both; BE-OFFLINE-06, a real fault: a first start offline still asks the server for
`/v1/devices`, `/v1/status` and `/v1/me`). `make verify` has not been run end to end since review round 1.

Private notes on the Play account, the host and the mail set-up are outside git, in
`scripts/work/private/app-research/` (`play/`, `hosting.md`, and the agents' reports).

If the session is lost: say "continue the app build" in a new one; this list is the order of what is left.

Decisions taken because of review round 2, for the owner to confirm (`design/decisions.md`):

- I-18: online map detail stays on by default; while the map follows you it asks for coarse tiles only,
  and the privacy notice says what a tile server can learn. You may prefer the default off.
- I-08 (revised): a new account's reports count towards a place's public status after 48 hours;
  the reviewer's own count at once.
- I-19: sign-in mail may use at most 80% of the hourly mail ceiling, so deletion and review mail always
  get through.
- I-20: a stranger who knows an address can use up its six sign-in links an hour; kept as designed.
- The README's usage table has no row for sheepfoldscumbria.co.uk, whose grid references the Goldsworthy
  layer uses: that row and its terms are yours to add.

## Milestones

| Milestone | State |
|---|---|
| Research (`docs/app/research/`) | done |
| Requirements and readings (`docs/app/requirements.md`) | done |
| Design (`docs/app/design/`, `docs/app/api.md`) | written; not yet through an adversarial review of its own |
| Skeleton: `core/`, `mobile/`, `server/`, two native plugin shells, `make verify` | done; builds a debug APK |
| M1 The map in your pocket | works in a browser and on the emulator. One adversarial review round done: two reviewers demonstrated 14 defects (one blocker, six major), all fixed with tests, plus eight known loose ends; see `reviews/review-1-milestone-1.md` |
| M2 Nearby alerts | works on the emulator: 11 scenarios with real notifications from injected walks (one alert per place, silence for 14 days, Not now, quiet hours, Mark visited with the app closed, taps opening the card, grouped alerts, picture with credit, Stop, no silent restart). 670 JVM tests, 238 engine tests in TypeScript. Not yet through an adversarial review; nothing measured on a real phone (battery, phone makers' battery savers) |
| M3 The server | built: about 300 server tests pass under the race detector; sign-in rules S-01 to S-41 each have a test; the export round trip through `scripts/layers/apply-corrections.mjs` is tested. Not deployed; not yet through an adversarial review |
| M4 Accounts and reports in the app | paused part built: the shared logic (254 tests), the account and sync wiring, the report rules and store and the data-update flow are committed; the screens are unfinished and nothing is joined to the real server yet |
| M5 Proof and review | round 1 (the offline map) done and fixed; round 2 (server and alerts) cut short: 21 confirmed findings, a few fixed, the rest listed in the review record; three lenses still to run; milestone 4 not yet reviewed |

## How to build and try it

```
make install        # npm ci in core/ and mobile/, Go modules
make verify         # every check that exists so far; ends with a summary
make apk            # the debug APK; prints its path
make verify-emulator  # installs it on the project's own emulator and takes a screenshot
```

The debug APK is `mobile/android/app/build/outputs/apk/debug/app-debug.apk`. It installs beside any later
release build because its id ends `.dev`. To put it on a phone: `adb install -r <that file>`.

## What only the owner can supply

None of these blocks the build; each has a default taken.

| Needed for | What | Default taken |
|---|---|---|
| Signing in and sending reports from a real phone | A public address for the server with a certificate, and a way for it to send mail (a local mail server with SPF, DKIM and DMARC, or a relay account) | The server is built and tested but not deployed; reports wait on the phone |
| Data updates over the network | Where `manifest.json` and the data files are published | The app runs from the copy inside it |
| A store release | Confirm the application id `io.github.edwh.interestingrocks` (permanent after the first upload), an upload keystore, the store listing, a privacy policy address, the data-safety answers, the foreground-service declaration | Debug builds need none of these |
| The privacy notice | Who the controller is, a contact address, the mail provider's name | Placeholders |
| Play services | Confirm use of Google's location library under its terms | Used, with the phone's own location source as the fallback |

## Things decided without asking

They are listed in `requirements.md` ("Readings taken") and `design/decisions.md`. The ones most worth a
second look: the app's name and id; alerts as a mode that is switched on rather than a permanent background
permission; no public server yet; reports reviewed before they change the map; Android only.

## The token pool

The build draws on the Migrating Dragons pool, which other work shares. If the pool runs out, the build
stops where it is. Everything finished is committed. To carry on, start a session in this folder and say
"continue the app build": the memory note `places-app-build`, this file and `design/decisions.md` say
where it stands and what comes next.

## Known gaps and risks

- The design documents (about 10,000 lines) were written by five designers in parallel and reconciled by
  hand in `design/decisions.md`; they have not had their own adversarial review. Each milestone's code is
  reviewed instead.
- Nothing has run on a real phone. Battery cost of alerts, behaviour under phone makers' battery savers
  and the system-bar insets can only be checked on one.
- An iPhone build is not attempted.
