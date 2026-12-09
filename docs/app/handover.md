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

## Right now (9 December, 15:25)

Live: Android 0.2.0 on Google Play, on internal testing and on open testing for the United Kingdom and Ireland
(approved at 14:15); the server at 0.2.0; the website with the owner's simpler logo, the Play link and the film.
The code is `main` of the app's own private GitHub repository (the git remote `app`); nothing of the app goes to
the two public remotes.

In hand, most important first. The token pool was nearly spent when this was written: if the work stopped, this
is where to pick each piece up.

1. **Version 0.2.1** (the first round of improvements). On the branch already: the flaws found in 0.2.0 (the
   Welcome words, a search result as a starting point, the menu rows, a long address, the status bar, the sea
   colour north-east of Britain, "right here", the new website address, places with very long names, Back to
   the menu); the silence rule for alerts (`design/alerts.md`, D-ALERT-26: when no position comes for a while the
   phone is asked for precise positions for a bounded time); the simpler logo everywhere; a line on the alerts
   screen about a phone on silent. Still running: the emulator scenarios brought back to green
   (`make verify-emulator`), then the release build and its roll-out to internal testing. If that was cut off:
   give the scenarios an hour at most, then cut 0.2.1 as `play-release.md` says (VERSION, `make sync-version`,
   the release checkout, the release script, a quick try on the emulator over 0.2.0) and put it on internal
   testing. Then, in the Play Console: the new store icon and feature graphic (`store/play/icon-512.png`,
   `store/play/feature-1024x500.png`; the Console still shows the first logo), the same version code added from
   the library to open testing, and the changes sent for review.
2. **The iPhone build** (REQ-20, decision I-22, `ios-release.md`). At Apple the app's identifier and its App
   Store profile exist under the firm's team. CircleCI: the project is set up for the private repository under
   the owner's own CircleCI organisation, with the context `interesting-rocks-ios`. The branch `ios-first-run`
   (pushed) holds commits that are not yet on `places-app`: a parameter `ios_mac` that runs the Linux jobs alone,
   a fix for a race between the test fixtures on a fresh checkout, the `data` job installing the packages the
   licence check needs, and the notes. Merge them when the Linux jobs are green. No Mac run has been used (the
   owner agreed to at most five for the first build). Waiting for the owner: he must sign in to App Store Connect
   in the Chrome that is driven for him before the app record can be made (Apple has no API for that). Then: the
   trial with the Mac (`ios_upload=false`), its fixes, the upload, and TestFlight internal testing with the owner
   as the tester. Nothing is submitted for Apple's review.
3. **The source checker** (`scripts/checker/`, asked for on 9 December): being built; after the build an
   adversarial review, fixes, then its weekly timer is installed. If cut off: carry on from
   `git log -- scripts/checker` and the tool's own README.
4. **The website's default**: the Play address is given to the site build by hand
   (`NUXT_PUBLIC_ANDROID_BETA_URL`, `site/README.md`). Make it the site's default and bring the four tests that
   expect "Ask to join by email" into line, so that a plain build cannot take the Play link away.

For the owner now, not only before a network (review 3, PC-1): the 1,196 London ghost signs rest on one email
("If you want to grab a KML file from our map, please feel free", quoted in `scripts/layers/ghostsigns/london.py`),
which says nothing of commercial use or of passing the data on. The app already carries the advertisement slot
(I-21: Play's "contains ads" is yes, and the publisher is a trader), and the data is passed on as downloadable
files (the places database at `/data/` and the website's map JSON). Write to him saying the app is free with
advertisements, that the app and website make the data downloadable, and that a subscription may come; ask for a
licence (CC BY 4.0 would fit) or a permission naming those uses; record his exact words in `london.py` and the
README row. Until then the credits page's "Every place ... comes from a source whose licence allows reuse" is not
strictly true of this layer. If he says no, rebuild the layer without the `london.py` merge (filtering the London
records out would also drop the openly licensed Commons and Geograph pins merged into them).

Before any advertising network or subscription goes live (the owner asked on 9 December whether they change the
terms of the data): settle the ghost signs as above; move the online map pictures off OpenStreetMap's own tile servers to a paid or self-hosted service; give
trips a router of our own or a paid one; add any advertising or billing library to
`LICENSE-ADDITIONAL-PERMISSIONS.md`. Everything else in the usage table allows commercial use as it stands.

For the owner to settle, none of it holding work up: whether a sign-in link opened in a browser should need a
short code the asking phone shows (review 3, WS-02: today, as S-18 and D-API-12 specify, a person who taps the
button in a sign-in mail they did not ask for signs a stranger's phone into their account, which then reads their
reports' positions; the App Links path, which carries the phone's own bearer, would need no code); the judgement calls in `store/play-declarations.md`
section 14 (the content rating answered "nudity: yes" for photographs of sculpture; location declared as shared
with the map-tile service); whether a switch "buzz even when the phone is on silent" is wanted; the questions
at the end of `docs/research/sources-poland-lithuania.md`.

## Where it stood earlier (9 December, 14:00)

The owner's steer at 13:00: "Don't get bogged down in detail, get a public testing version out, keep improving.
Don't let best be enemy of the good." Since then the release comes first and the wider proof follows it.

**Version 0.2.0** (version code 20000) was built and signed from commit 884ac9f in the release checkout and
passed the release script's checks (`play-release.md`). It has sign-in, marks, visit reports (a found or
not-found report carries the phone's position, I-31), the offer of nearby alerts on first start and the one-tap
set-up (I-27, I-28), zoom to me (I-26), read only while signed out (I-25), the advertisement slot with its
placeholder, and the new icon. What was tried:

- In a browser against the real server: sign in by the emailed link, mark, two visit reports, sign out and in,
  the marks arriving on a new install (`mobile/e2e/signedin.e2e.ts`).
- On the emulator, the release build, signed out: first start, the offer, both permission questions, exploring,
  the map, Locate, filters, search, a place card, an alert and its tap, the menu pages.
- Running now: an upgrade from 0.1.0 and the signed-in path on the emulator against the live server, with the
  store reviewer's account.

**Google Play:** 0.2.0 is live on internal testing and, since 14:15 on 9 December, on open testing for the
United Kingdom and Ireland (Google approved it ten minutes after it was sent): anyone can install it from the
app's Play page. Later releases: upload once to internal testing, then add the same version code from the
library to open testing and send (`play-release.md`). The website links to the Play page: build it with
`NUXT_PUBLIC_ANDROID_BETA_URL` set to that address (`site/README.md`) until that is made the site's default.

**The server** is live at commit 48b4184 (version 0.2.0) with every fix of review round 2 and the current
privacy and deletion pages. **The website** is live with the logo, the licence wording and the film.

**Review round 2** is finished and in the record (`reviews/review-2-server-and-alerts.md`): 43 findings,
38 confirmed, all fixed.

Also running: a checker that re-reads the map's sources and reports places added, removed and changed
(`scripts/checker/`, asked for on 9 December; build, then an adversarial review, then fixes and its weekly timer).
Done: research on sources for four cities abroad (`docs/research/sources-poland-lithuania.md`), with questions
for the owner at its end.

After the release, in this order:

1. What the release left: the flaws listed below; the emulator scenarios changed for the new first start but
   never run (`make verify-emulator` is not green); the signed-in browser tests beyond the main path (expired and
   reused links, a lost answer, two phones, deleting an account, downloading one's data, the review pages and the
   export); what was left over from review round 2 (the end of its record: the app still refuses a report on the
   74 places with very long names; lines of `api.md`, `server.md` and `alerts.md` to bring up to date); `make
   verify` end to end.
2. A review round for milestone 4, the slot, the website, the mails and today's changes, and its fixes.
3. The iPhone build through CircleCI to TestFlight (REQ-20, decision I-22). The branch is pushed as `main` of
   the app's own private GitHub repository (the remote named `app`); push again after each milestone. The
   groundwork (the iOS project, the pipeline, the checklist of what must exist at Apple and in CircleCI) is
   being written in `ios-release.md`.
4. The third wave: trips (REQ-21: researched and designed in `research/trips.md` and `design/trips.md`,
   decision I-23; nothing built); photos and comments from people, reviewed on the server, with position and
   accuracy (REQ-22, decision I-29; not yet designed). Later still: a person submits a new place, theirs to see at
   once and public only after review (REQ-23, decision I-32; not yet designed).

Fixed on the branch after 0.2.0 (9 December, in the next build; proved in unit, component and browser tests, not on
a device): the Welcome sheet's account words; a start point chosen while following; the menu's alerts and My reports
lines; Back from a screen opened from the Menu returns to the Menu; long email addresses fit; the black status bar
(the running theme's window background is the page colour again; to be looked at on a phone); the grey area of the
overview (missing tiles are painted as sea); "about 30 yards" at the place itself (now "right here"); the website
address (interesting-rocks.org, place links to /map/#id, old links still open); reports on the 74 places with very
long names; the api.md and server.md lines left over from review round 2.

Flaws known in 0.2.0, none blocking a testing release:

- The Welcome sheet says no account is needed to keep a list; a list needs one (I-25).
- Choosing a search result as a starting point while the map follows the person leaves the map on the person.
- The menu row reads "Nearby alerts: Exploring" while exploring is stopped (it names the chosen mode).
- A grey area where the overview map has no pictures, north-east of Britain at the whole-country zoom (it shows in
  the first store screenshot).
- Exploring between 300 m and 1 km from a place asks for a coarse position, which the emulator cannot give; to
  be confirmed on a real phone.
- The app still carries the old website address (`mobile/app-identity.json`), so its share links lead to the old
  map, which still answers.
- The place data in the build and on the server have the same version but different bytes (the licence
  sentence inside changed, I-30). The app never compares them; the next data refresh ends it.
- At most 5 new installs may register from one internet address at a time (then one every two minutes): several
  testers behind one connection may meet "Too many tries" at sign-in for a few minutes.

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

The build draws on a token pool that other work shares. If the pool runs out, the build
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
