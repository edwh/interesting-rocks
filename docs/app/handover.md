# Handover: where the app build stands

Kept up to date as the build goes, so that it is true whenever the build stops. Last updated:
9 December 2026, 04:20. Milestone 1 works and has had one review round; milestone 2 is being proved on the emulator; the server is being built.

## In one paragraph

The phone app is being built on branch `places-app` (local commits only; nothing has been pushed,
published, deployed or emailed). Milestone 1 works: the debug APK, on the project's emulator with the
network off, installs the map data it carries and shows all 119,573 places as pins and clusters over a
built-in overview map, with layers, filters, search, places near, the list, the place card with its
credits, the person's position, and visited and wishlist kept across restarts. Nearby alerts (milestone 2)
are part built: the deciding engine exists and is tested in both TypeScript and Kotlin, and the native
service, notifications and the alerts screens are being written. The server, sign-in and reports
(milestones 3 and 4) have not started beyond the design.

## Milestones

| Milestone | State |
|---|---|
| Research (`docs/app/research/`) | done |
| Requirements and readings (`docs/app/requirements.md`) | done |
| Design (`docs/app/design/`, `docs/app/api.md`) | written; not yet through an adversarial review of its own |
| Skeleton: `core/`, `mobile/`, `server/`, two native plugin shells, `make verify` | done; builds a debug APK |
| M1 The map in your pocket | works in a browser and on the emulator. One adversarial review round done: two reviewers demonstrated 14 defects (one blocker, six major), all fixed with tests, plus eight known loose ends; see `reviews/review-1-milestone-1.md` |
| M2 Nearby alerts | built: the engine in TypeScript and Kotlin (identical on 28 recorded walks), the native store, notifications, foreground service and plugin (666 JVM tests), the alerts screens and the in-app card (browser tests against a stand-in plugin). Being wired to the real plugin and proved on the emulator now; not yet reviewed |
| M3 The server | being built now: sign-in spine first, then reports, community status, sync, review and export, privacy, data files and the deployment files. The shared sign-in and report logic for the app (`core/`) is being built alongside |
| M4 Accounts and reports in the app | not started |
| M5 Proof: end-to-end tests, emulator walks, review rounds | not started |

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
