# Handover: where the app build stands

Kept up to date as the build goes, so that it is true whenever the build stops. Last updated:
9 December 2026, 10:26. Five strands are running; see "Where it stands".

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

## Where it stands (9 December, 10:26)

Five strands are running at once, each by its own agents:

1. **Review round 2 and milestone 4** (one run): the open findings of review 2, the server follow-ups and the
   sign-in, report and data-update screens; then the three review lenses that were cut off, second opinions and
   fixes; then milestone 4 joined to the real server and proved. Record: `reviews/review-2-server-and-alerts.md`.
2. **Google Play, internal testing only.** A signed release of the last fully proved state (the map and nearby
   alerts, no sign-in yet) is being built from a separate checkout and taken to the internal testing track of
   the owner's Play developer account, through his own browser. Nothing goes to any other track or to review.
3. **The server on the owner's host**, at the app's own web address (requirement REQ-07 onwards needs it). It
   waits for the new domain to be visible, then installs the service, the web entry and mail for the domain.
4. **The advertisement slot** (REQ-18, decision I-21): stuck to the bottom of the screen, with a placeholder.
5. **The website** (REQ-19): a placeholder site steering to the app, with the web map at reduced function.
   It is built and tested locally; publishing it is a separate step after the server is in place.

Private notes on the Play account, the host and the mail set-up are outside git, in
`scripts/work/private/app-research/` (`play/`, `hosting.md`).

Still to do after these: fit Google AdMob behind the advertisement slot if the owner opens an AdMob account
(that means accepting Google's agreement, which is his to do; network advertisements also need a consent
screen, a changed privacy notice and Play's declarations); publish the website; a second Play build with
sign-in and reports; a review round for milestone 4, the advertisement slot and the website; a final
`make verify` and emulator run.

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
