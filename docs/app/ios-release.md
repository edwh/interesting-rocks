# The iPhone build and TestFlight

Decision I-22 (`design/decisions.md`). Written 9 December 2026. There is no Mac in this project: the iPhone project,
the pipeline and the iPhone paths of the app were written by reading, and are proved by CircleCI on a Mac and by
TestFlight on a real iPhone.

## When the next version goes to App Review

The owner's standing rule, 28 December 2026: "Once approved submit next if available." As soon as Apple approves a version,
the newest later one is submitted without asking, provided every suite has passed on it and the testers have it. A version
that is waiting keeps its place: a newer one is not put in instead, because that starts the wait again. Anything that changes
what is declared to Apple (a permission, an App Privacy answer, a price) still needs the owner's word. The same
rule holds on Google Play. Versions after 0.8.0 are recorded in `play-release.md`, with both stores together.

## 0.8.0 is with App Review (13 December 2026, 05:26 UTC)

Version **0.8.0, build 80000.382**: Mark as visited leads into logging the visit, and every mark sends a found report
(decision I-70); with it the plain words of 0.7.2 (built, never sent to the App Store) and the layout mends found in
0.7.2's release check. Built by pipeline 180 on `main` (commit 4ddf080, on which `make verify` had passed) in about
eight minutes, the seventeenth Mac run, finished at 04:52 UTC; processed by Apple by 05:20. 0.7.0 had been approved
and released before (READY_FOR_SALE). Then, through the API: the App Store version 0.8.0, "What's new" ("New: Mark as
visited now leads straight on to adding photos and saying how the place looks. You can skip any step. Also clearer,
plainer wording throughout the app, and tidier layout in a few places."), the build, and the review notes (private
`store/notes-080.mjs`): the way to photos now reads "open a place, tap Mark as visited, then Take a photo or Choose
from your phone", and the sentence about 0.7.0 gives way to one about 0.8.0 (3,968 characters). Apple found nothing
missing; **submitted for review at 05:26:22 UTC**, to be released automatically. No App Privacy answer changes: a
mark's report holds what a report already held. NOT tried on a real iPhone or iPad.

## 0.7.0 is with App Review (11 December 2026, 06:59 UTC)

Version **0.7.0, build 70000.373**: "Quiet when I am driving", the first slice of journeys (REQ-21; `design/trips.md`
sections 6 and 7; decision I-63). On an iPhone and iPad alerts work while the app is open, and the rule runs there
in the page: after a drive that passed about 25 mph, alerts wait until the person has walked about 80 m. The switch
that read "Buzz when I am travelling fast" now reads "Quiet when I am driving" and shows the same stored choice the
other way round. Nothing native changed for it but the version numbers: no new library, purpose string or
permission, and the privacy manifest is as it was. Built by pipeline 140 on `main` (commit 7d757b8: the source of
aa07929, on which `make verify` had passed at 06:29 UTC, and documents) in 9 minutes, the sixteenth Mac run,
finished at 06:45 UTC; processed by Apple by 06:49; with the internal testers at once; sent to Beta App Review for
outside testers at 06:49. Then, through the API: the App Store version 0.7.0, "What's new" ("New: Quiet when I am
driving. After a drive, alerts wait until you are walking again, so most traffic lights stay quiet. It is on by
default, under Menu, Nearby alerts; turn it off to get alerts as a passenger."), the build, the review notes with
the sentence about 0.6.1 taken out and one about this version put in (`store/app-store.md`, section 17; 3,904
characters); Apple found nothing missing; **submitted for review at 06:59:18 UTC**, to be released automatically.
No App Privacy answer changes. The server had run 0.7.0 since 06:35, and the same source's Android release build
had passed its check against the live server on the emulator just before (seven steps: the update over 0.6.1 keeps
the stored choice and shows the new switch and its hint in both units, light and dark; the line "Quiet while you
seem to be driving" during a drive; photos, comments, My reports and Add a place as before). NOT tried on a real
iPhone or iPad by anyone of this project; and the rule itself has never met a real drive: its thresholds were
tried against models of a phone's noise and a walk through the Android service on the emulator
(`reviews/review-5-quiet-when-driving.md`).

## 0.6.1 is on the App Store (11 December 2026, 02:54 UTC)

Apple approved version 0.6.1 by 02:54 UTC (read every five minutes), 49 minutes after it was submitted; the release
being automatic, it went on the App Store at once, in every country and region but mainland China. The reviewer
raised nothing, reported neither the example comment nor the example photo, and left nothing waiting on the server
(read at 02:54: no waiting photo, comment or place, no report). With it, the corrections of review 4 are in the
released app on both stores (Google Play since 02:19). How it was made and sent:

Version **0.6.1, build 60100.370**: the app's part of the corrections of review 4
(`reviews/review-4-content-from-people.md`; `requirements.md`, reading 38). It adds no feature. What a person
notices: the rules of photos, comments and places and the name to credit are asked once more, because both now
belong to the account and not to the phone (decision I-59); a visit log kept for later belongs to the account that
kept it (I-60); the photos of a visit log are no longer lost when the app closes while it saves. Nothing native
changed for it but the version numbers: no new library, purpose string or permission, and the privacy manifest is
as it was. Built by pipeline 113 on `main` (commit 426e02c: the source of 58012e0, on which `make verify` had
passed at 01:42 UTC, and documents) in 8 minutes, the fifteenth Mac run, finished at 01:51 UTC; processed by Apple
by 01:53; with the internal testers at once; sent to Beta App Review for outside testers at 01:54. Then, through
the API: the App Store version 0.6.1, "What's new" ("Corrections. On a phone that more than one person uses, each
person now has their own credit name and their own visit logs kept for later. Photos added to a visit log are no
longer lost if the app closes while saving. After this update the app asks you for the rules and your credit name
once more."), the build, the review notes with one sentence more (`store/app-store.md`, section 16); Apple found
nothing missing; **submitted for review at 02:05:01 UTC**, to be released automatically. No App Privacy answer
changes. The server had run 0.6.1 with every correction of the review since 01:27, and the same source's Android
release build had passed its check against the live server on the emulator at 02:04 (nine steps: the update over
0.6.0, the rules and the name asked once more, a comment, a photo kept in a draft across a restart, the same with
no connection, removing, a place, other people's photo and comment with their Report, signed out). NOT tried on a
real iPhone or iPad by anyone of this project.

## 0.6.0 is on the App Store (10 December 2026, 23:25 UTC)

Apple took version 0.6.0 into review by 23:08 UTC and approved it by 23:25 (read every five minutes), two and a
quarter hours after it was submitted; the release being automatic, it went on the App Store at once, in every
country and region but mainland China. The reviewer raised nothing, reported neither the example comment nor the
example photo, and left nothing waiting on the server. With it, comments are in the released app on both stores.
How it was made and sent:

Version **0.6.0, build 60000.367**: comments on a place (`design/comments.md`), and the changes to adding a place
that the owner asked for on trying 0.5.0 (the note is published and may be edited first, under rules of version 2;
the layer rows; `handover.md`). Nothing native changed for it: no new library, purpose string or permission, and
the privacy manifest is as it was. Built by pipeline 94 on `main` (commit 9da9c1c: the source of 377a752, on which
`make verify` had passed at 20:53, and documents) in 8 minutes, the fourteenth Mac run, at 20:54 UTC; processed by
Apple by 21:03; with the internal testers at once; and this time Apple took it for outside testers' Beta App Review
(21:04). Then, through the API: the App Store version 0.6.0, "What's new" ("New: comments. Open a place and tap Add
a comment to say what it is like now or how to find it. Each comment is checked before anyone else sees it. Also:
when you add a place, your note is now shown with the place once it is accepted, and the list of layers says what
belongs in each."), the build, the review notes with their paragraph on comments (`store/app-store.md`, section
15); Apple found nothing missing; **submitted for review at 21:10:36 UTC**, to be released automatically. No App
Privacy answer changes. The server had run 0.6.0 with comments switched on since 20:54, one example comment was on
the place the notes name, and the same source's Android release build had been checked against the live server on
the emulator. NOT tried on a real iPhone or iPad by anyone of this project: the comment form with the iPhone's
keyboard. Apple's reviewer is the first to try it; the server's switch turns comments off for every app at once if
they misbehave.

## 0.5.0 is on the App Store (10 December 2026, 19:25 UTC)

Apple took version 0.5.0 into review by 19:03 UTC and approved it by 19:25 (read every five minutes), two hours and
forty minutes after it was submitted; the release being automatic, it went on the App Store at once, in every
country and region but mainland China. The reviewer raised nothing and left nothing on the server. With it, adding
a place is in the released app on both stores. How it was made and sent:

Version **0.5.0, build 50000.364**, the first with which a person can add a place the map does not have
(`design/new-places.md`). Nothing native changed for it: no new library, purpose string or permission, and the
privacy manifest is as it was. Built by pipeline 76 on `main` (commit 6d27448, on which `make verify` had passed at
16:26) in 7 minutes, the thirteenth Mac run, at 16:27 UTC; processed by Apple by 16:41; with the internal testers
at once. For outside testers Apple refused the request for Beta App Review ("Submission limit has been reached"):
the build is in the group "Public beta" but not submitted; the public link matters little now that the app is on
the App Store. Then, through the API: the App Store version 0.5.0, "What's new" ("New: add a place the map is
missing. In the Menu, tap Add a place: put it on the map, name it and say what it is. It is on your own map at
once, and joins the map for everyone once it has been checked."), the build, the review notes with their paragraph
on adding a place (`store/app-store.md`, section 14); Apple found nothing missing; **submitted for review at
16:43:05 UTC**, to be released automatically. No App Privacy answer changes, so Apple's website was not needed.
The server had run 0.5.0 with adding places switched on since 16:26, and the same source's Android release build
had been checked against it on the emulator. NOT tried on a real iPhone or iPad by anyone of this project: the
form with the keyboard, the map under the cross, "Use my position" outdoors. Apple's reviewer is the first to try
them; the server's switch turns adding places off for every app at once if it misbehaves.

## 0.4.0 is on the App Store (10 December 2026, 15:38 UTC)

Apple approved version 0.4.0 by 15:38 UTC (read every five minutes), about an hour after it was submitted; the
release being automatic, it went on the App Store at once, in every country and region but mainland China. The
reviewer raised nothing, reported no photo and left nothing waiting on the server. With it, photos from people
are in the released app on both stores. How it was made and sent:


Version **0.4.0, build 40000.361**, the first with photos from people (`design/photos.md`): the camera library
linked, the three purpose strings, the privacy manifest naming photos and the name a person is credited with.
Built by pipeline 70 on `main` (commit cdcfa2d, on which `make verify` had passed at 09:29) in 7 minutes, the
twelfth Mac run, at 09:30 UTC; processed by 09:41; with the internal testers at once and sent to Beta App Review
for outside testers. Its submission waited for two things the API cannot do or prove. The App Privacy answers
("Photos or Videos", "Name") exist only on the website: the owner, travelling without his own Apple device, had
the lead session sign in for him (his password and the code Apple texted him were his to give; `store/app-store.md`
section 13), and they were published at 14:32. And a published photo from a person, for the reviewer to find
"Report this photo" under: one was put on the Angel of the North by the operator at the owner's word, with its
source and licence recorded (the same section). Then, through the API: the App Store version 0.4.0, "What's new"
("New: add photos to a visit log. Take a photo or choose one from your phone. Each photo is checked before anyone
else sees it, then shown on the place with your name. You can report a photo, or hide one person's photos."), the
build, the review notes with their paragraph on photos; Apple found nothing missing; **submitted for review at
14:36:45 UTC**, to be released automatically. NOT tried on a real iPhone or iPad by anyone of this project: the
camera question and its refusal, the photo picker with a real HEIC photo, an upload on a mobile connection. Apple's
reviewer is the first to try them; the server's switch turns photos off for every app at once if they misbehave.

## 0.3.2 is on the App Store (10 December 2026, 08:29 UTC)


Apple approved version 0.3.2 by 08:29 UTC (read every five minutes), about an hour after it was submitted; the
release being automatic, it went on the App Store at once, in every country and region but mainland China. The
reviewer raised nothing. How it was made and sent:


Version **0.3.2, build 30200.358**: a person far from the places is told where they are, and Listed buildings and
Museums and galleries have new pins (`handover.md`, "Version 0.3.2"). Built by pipeline 65 on the branch
`release/0.3.2` (commit 9334412, on which `make verify` had passed at 05:52; the same pipeline settings as 0.3.1) in
7 minutes, the eleventh Mac run, at 06:59 UTC, while 0.3.1 was still with Apple, so that it could follow at once.
Apple had processed it by 07:08; the internal testers have it; it was sent to Beta App Review for outside testers
at 07:13. When 0.3.1 had been approved (below), the App Store version 0.3.2 was made through the API (texts,
review details and screenshots carried over; "What's new" reads "If you are a long way from the places, the app
now says so and shows you where they are (Britain and Northern Ireland), instead of an empty map. New pins for
listed buildings and for museums and galleries."), the build chosen, nothing found missing, and **submitted for
review at 07:22:37 UTC**, to be released automatically when approved.

## 0.3.1 is on the App Store (10 December 2026, 07:21 UTC)

Apple took version 0.3.1 into review at 06:43 and approved it by 07:21 (read every five minutes: not yet at 07:16),
about an hour and a half after it was submitted; the release being automatic, it went on the App Store at once,
in every country and region but mainland China. The reviewer raised nothing. How it was made and sent:


Version **0.3.1, build 30100.355**: the emailed sign-in link opens the app (the associated domain
`applinks:interesting-rocks.org`, decision I-39), and the map follows the person after the centre button as
`design/ux.md` S-04 now says. Built by pipeline 62 on `main` (commit 07c957f, Xcode 26.6.0, `ios_testflight=true`,
`ios_upload=true`, `ios_ads=on`) in 9 minutes, the tenth Mac run, started at 05:34 UTC on the first try after the
owner bought CircleCI credits (the plan had refused every job since about 02:50 for lack of them). `make verify`
had passed on that commit at 05:05. Apple had processed the build by 05:46 (VALID, no non-exempt encryption) and
the internal testers had it at once. For outside testers it was added to the public group and sent to Beta App
Review at 05:46 ("what to test" says to sign in by the emailed link on the device itself and to walk with the map
following). For the App Store a new version 0.3.1 was made through the API: the texts, the review details and
both sets of screenshots came over from 0.3.0 by themselves; "What's new" reads "A tap on the emailed sign-in link
now opens the app and signs you in. After the centre button the map moves with you as you walk, also when you
zoom. Smaller fixes."; the build was chosen; Apple found nothing missing; **submitted for review at 05:47:45 UTC**,
to be released automatically when approved, in every country and region but mainland China. Not yet tried by
anyone on a real iPhone: the link opening the app.

## 0.3.0 is on the App Store (10 December 2026, 01:53 UTC)

Apple approved version **0.3.0, build 30000.208** at 01:53 UTC on 10 December (In Review from 01:47; submitted the
evening before at 23:02) and, the release being automatic, it went on the App Store at once: iPhone and iPad, free,
the United Kingdom and Ireland (since 05:01 UTC the same day every country and region but mainland China, at the
owner's word: `store/app-store.md` section 6), `https://apps.apple.com/gb/app/interesting-rocks/id6845099286`. The website links to it
(`scripts/site/ios-store-url.txt`). TestFlight for outside testers: Apple's Beta App Review approved its first build
(0.2.0, 20000.40) at 00:26 the same night, and 0.3.0's build 30000.202 at 02:07, so the public TestFlight link gives
testers 0.3.0 (the same source as the App Store's build, made with the pre-release Xcode). Build 30000.208 could not
then be sent to Beta App Review: "This version and prior versions are closed for beta review submission. Please create
a new version to upload a build for external testing." Apple closes a version for outside testing once it is on the
App Store; so for a version meant for outside testers too, submit its build to Beta App Review before, or together
with, the App Store submission.
The next release follows the same steps ("How a TestFlight build is made" below, with `ios_xcode` left at its
default; then the version string, the build and the review submission through the API, as `store/app-store.md`
section 11 records for this one).

## 0.3.0 submitted to the App Store (9 December 2026, 23:02 UTC)

Version **0.3.0, build 30000.208** (branch `main` at 1f27d22, which holds the commit the Android emulator proof passed,
4b6465d), built with Google's adverts (`ios_ads=on`), is in **App Review**: review submission made through the API at
23:02:41 UTC, state **Waiting for Review**, release **automatically after approval**, in the United Kingdom and Ireland.
TestFlight: in the "Public beta" group and given to the internal testers; Beta App Review refused it for now ("Another
build in the same train is already in beta review"), because build 30000.202 of the same version is waiting there.

It took two upload runs:

1. Pipeline 34 (`ios_testflight=true, ios_upload=true, ios_ads=on`): every job passed, the Mac job in 4.8 minutes, and
   Apple processed **30000.202** as valid in under two minutes. It is on TestFlight (internal testers, "Public beta",
   submitted to Beta App Review, Waiting for Review). But App Store Connect would not take it for the App Store: adding
   the version to a review submission answered `BUILD_SDK_NOT_ALLOWED_FOR_APP_STORE_SUBMISSION` ("Build SDK build is not
   yet supported.") and `BUILD_XCODE_NOT_ALLOWED_FOR_APP_STORE_SUBMISSION` ("Build Xcode build is not yet supported.").
   The pipeline's default Xcode at that moment, 27.3.0 (iOS 27.3 SDK), is a pre-release: TestFlight accepts its
   builds, the App Store does not.
2. Pipeline 35, the same with `ios_xcode=26.6.0` (no file changed): every job passed, the Mac job in 5.3 minutes
   (Xcode 26.6, iOS 26.5 SDK), and Apple processed **30000.208** as valid; with it chosen, the version went into the
   review submission with nothing reported missing. Apple's warnings on the upload: the April 2027 SDK notice, and no
   symbols for Google's two frameworks (crash symbols only).

So the pipeline's default Xcode went back to 26.6.0 that evening (the parameter `ios_xcode` in
`.circleci/config.yml`): every build is then one the App Store takes. From April 2027 Apple will want the iOS 27 SDK:
change the default to a released Xcode 27 as soon as CircleCI offers one (a trial with the pre-release 27.3.0 built,
launched and archived the app, so nothing in the project is expected to stand in the way).

In both runs the simulator's log said the kit's own coarse location collection is off, and the screenshot after the
second start shows the app's own line in the slot, not Google's test banner: since 4b6465d no advert is asked for
until Google's consent form has been answered on the phone, and the scripted simulator run does not answer it.

## The first build (9 December 2026, 16:00)

Version 0.2.0, build 20000.40, is on TestFlight for internal testing. It took two runs of the Mac job:

1. A trial with no upload (3.2 minutes): the app built for the simulator, started, was still running after 20
   seconds and had installed the place data (the map with its clusters behind the Welcome sheet, seen in the job's
   screenshots); the unsigned device build compiled.
2. The upload (4.3 minutes): archived with manual signing, uploaded with `xcodebuild -exportArchive`, processed by
   Apple as valid with no export-compliance question.

What had to change to get there: the `data` job installs the packages of `core/` and `mobile/` before
`make verify-data` (the licence check looks at them); each build of a test fixture gets a work folder of its own (a
race on a fresh checkout); a parameter `ios_mac=false` runs the Linux jobs alone. Set up outside the repository: the
bundle id and its App Store profile at Apple (through the API), the app record (in App Store Connect by hand: Apple's
API cannot create one), the CircleCI project for the private repository with the context `interesting-rocks-ios`,
the TestFlight test information and an internal group that is offered every build.

Apple's mail on the second build (0.2.1, 20100.70) raised two things, both dealt with on 9 December: the build must be
made with the iOS 27 SDK from April 2027 (the pipeline's Xcode is now the parameter `ios_xcode`; a trial run with
27.3.0 built, launched and archived the app, but the App Store refuses builds of that pre-release Xcode, so the
default was 26.6.0 until 28 December 2026 and is 27.3.0 since, which is now Apple's release, 27C47), and Info.plist must carry
`NSLocationAlwaysAndWhenInUseUsageDescription` because the position plugin's code can reach that API (added, with the
same words as location while in use; the app never asks for "always").

Not proved yet, because only a real iPhone can show it: location and the compass, links opening the app, the
sign-in link coming back from Safari, haptics, alerts while the app is open. Apple's warning on the upload: from April
2027 an upload must be built with the iOS 27 SDK (a newer Xcode on the Mac executor).

## Where the first build stood before its first run (9 December 2026, afternoon)

No Mac job has run and nothing has been uploaded. Done:

- At Apple, through the App Store Connect API with the team's key (checked first: a team key, not a person's, with
  access to Users and Access, which needs the Admin role; the team has exactly one Apple Distribution certificate and
  it is the one in the `.p12` that CI will import, with the matching private key): the bundle id
  `io.github.edwh.interestingrocks` is registered (explicit, iOS, "Interesting Rocks"; Apple adds In-App Purchase to
  every explicit App ID by itself, nothing else is on it), and the App Store profile **Interesting Rocks App Store** is
  made with that certificate (active; it expires with the certificate, in November 2027, and must then be made again).
  No certificate was made, renewed or revoked; no device registered.
- The pipeline has a third parameter, `ios_mac` (default true): with `ios_testflight=true, ios_mac=false` the
  workflow `ios-linux` runs the Linux jobs of the iPhone pipeline (core, data, server, mobile, ios-web) with no Mac.
- Rehearsed on Linux, as the jobs run them: the data job (except the licence check's Gradle step, which needs the
  Android SDK and is skipped in CI's image too), core, server, the mobile job's typecheck, unit tests and build, the
  two `ios-web` builds and their checks, `cap sync ios` for the simulator build (it leaves the committed
  `Package.swift` unchanged) and for the release build (the release shell check passes), the version step
  (`0.2.0`, version code `20000`), the places count the simulator step compares (the bundled database's `places`
  table holds the manifest's 119,573), and the 1024 px icon (no alpha channel).
- Found and fixed by that rehearsal: on a fresh checkout (always so in CI) the app's unit tests failed, because
  vitest's workers built the same data fixture at once in one shared folder
  (`mobile/app/lib/adapters/storage/testing/fixtures.ts` now gives each build a work folder of its own).

Not done, and why:

- The app record (item 3 below) is made only in App Store Connect's web pages, and the browser used for them was not
  signed in to Apple. It is needed before the upload, not before the trial.
- The CircleCI project (item 7): the CircleCI organisation that has the macOS plan is connected through GitHub OAuth
  to a different GitHub owner from this repository's, so it cannot list this repository. Either the repository moves
  under that GitHub owner, or the project is set up in the CircleCI organisation of this repository's own GitHub
  account (check that its plan offers macOS first). The owner chooses; then the project, the context (item 9) and
  the trial follow.

## What the first iPhone build is

Everything that needs no native iPhone code of ours: the map, the places offline (installed and opened through the
SQLite plugin), search, filters, the place card, visited and want to visit, sign-in, reports, the advertisement slot,
and nearby alerts **while the app is open** (the shared TypeScript engine, the position plugin, Haptics for the buzz).
Not in it: alerts with the app closed (they need Swift for region monitoring and notifications); the alerts screen,
the first-start offer and the card at Locate say so and offer "While the app is open" instead. Bundle id
`io.github.edwh.interestingrocks`; name "Interesting Rocks"; iPhone and iPad (decision I-37: one universal build, the phone's layout scaled; the first build, 20000.40, was iPhone only); iOS 15 or later; version and build number
from `VERSION` (below).

How it differs from Android, and why:

| Part | iPhone | Why |
|---|---|---|
| Installing the place data | `mobile/app/lib/adapters/storage/iosInstaller.ts`: fetched and verified in the web view as in the browser (sizes, both SHA-256 values, gunzip, the database and points checks), then written with the Filesystem plugin to `Library/CapacitorDatabase` (the SQLite plugin's folder, `iosDatabaseLocation` in `capacitor.config.ts`) | `ir-data` is Kotlin only. No resume (an interrupted download starts again), no free-space reading, the pointer replaced by remove then rename (a stop between them leaves `active.json.tmp`, which is read) |
| Backup | The places, the points and the user database are all in `Library/CapacitorDatabase`, which the plugin excludes from iCloud backup | Apple's storage guidelines: 40 MB that can be installed again must not be backed up. The user database goes with them; a signed-in person's marks are with their account (I-25) |
| Sign-in link | Opens in Safari, where the server's page signs the phone in; the app's polling picks it up | No associated domains in the first build (it needs the team id in the server's `apple-app-site-association`) |
| Directions | `https://maps.apple.com/?ll=…&q=…` (Apple Maps) | An iPhone has no handler for `geo:` |
| Compass | `deviceorientation` with `webkitCompassHeading`, after `DeviceOrientationEvent.requestPermission()` | The iPhone web view has no `deviceorientationabsolute` |
| A refused permission | "Open settings" opens the app's page in Settings (`app-settings:`) | The one settings page an iPhone app has |
| Words the system shows | `NSLocationWhenInUseUsageDescription` = `ios.location_when_in_use` in `core/text/en-GB.json` | Location while in use only: no "Always", notifications, camera or photos |

The iPhone project is `mobile/ios` (Capacitor 8.6.0, Swift Package Manager), committed as Capacitor says: the
generated web copy, `capacitor.config.json` and `config.xml` are ignored by `mobile/ios/.gitignore`. Its checks:
`node --test scripts/app/ios-project.test.mjs` (identity, version, words, encryption, privacy manifest, signing
settings) and `node --test scripts/app/brand/brand.test.mjs` (icon and launch screen, made by
`scripts/app/brand/make-icons.py`). The privacy manifest `mobile/ios/App/App/PrivacyInfo.xcprivacy` follows
`store/play-declarations.md` sections 1 and 9: precise location (a report's position, linked), coarse location (map
tiles, not linked), email address, user id, device id and other user content (linked), search history (postcodes.io,
not linked), all for app functionality, no tracking; the required-reason APIs are UserDefaults (CA92.1, Preferences)
and file timestamps (C617.1, Filesystem).

## How a TestFlight build is made

1. `VERSION` holds the version. After changing it run `make sync-version` (it also writes the iPhone project's
   `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` through `scripts/app/ios-version.mjs`) and commit.
2. Run `make verify` on the build machine and see it pass: CircleCI no longer checks the commit (the owner, 10 December
   2026: "CI is only for IOS test and build"; the pipeline's Linux check jobs were taken out that day). Then push the
   branch to the map's repository on GitHub (CircleCI builds from GitHub; a push by itself runs nothing there). Search
   the tree for anything private first (I-22).
3. Start the build, one of:
   - in CircleCI, Trigger Pipeline on the branch with the parameters `ios_testflight` = true and `ios_data` = the version of
     the release's place data, which is not in the repository (`society-data.md` says how it gets there). An upload without
     that data is refused, so a tag `ios-v<VERSION>`, which cannot name it, no longer makes one. Add `ios_upload` = false
     for a trial that builds and runs the simulator but stops before signing (needs none of the Apple items below).
     Add `ios_mac` = false to run only the two Linux jobs of that pipeline (no Mac, no Mac credits).
4. The pipeline runs, on Linux, `data` (the real place data fetched or built, and checked) and
   `ios-web` (the release web build with the live server `https://interesting-rocks.org`, the data address
   `https://interesting-rocks.org/data/` and the owner's values for the privacy notice, as `scripts/app/release-aab.sh`;
   and a copy without a server address for the simulator). Then on a Mac (`ios-build`, Xcode 26.6.0, `m4pro.medium`,
   200 credits a minute): `cap sync ios`, the simulator build, launched, still running after 20 s, and the place data
   checked as installed (the places counted in the database the SQLite plugin opened, screenshots kept as artifacts);
   then the release web build synced, archived with manual signing, and uploaded with `xcodebuild -exportArchive`.
5. Build number: `CURRENT_PROJECT_VERSION` is Android's version code of `VERSION` (0.2.0 is 20000) followed by the
   CircleCI job number (for example `20000.4127`), so a second upload of one version never repeats a build number.
6. Apple processes the upload (minutes to an hour); the build then appears in App Store Connect under TestFlight and
   goes to the internal testers.

Pushes never run the Mac: an ordinary push runs the Linux workflow `verify` only.

## Google's adverts in the iPhone build (decision I-38)

The committed project is the build without adverts. A pipeline builds with them when the context
`interesting-rocks-ads` holds `IR_ADMOB_IOS_APP_ID` and `IR_ADMOB_IOS_BANNER_ID` (the iPhone app's AdMob application id
and banner unit; not secrets, kept out of the repository) and the parameter `ios_ads` allows it: `auto` (the default)
when both are there, `on` to require them, `off` for a build without adverts whatever the context holds. The jobs
`ios-web` and `ios-build` read the same context. `scripts/app/ios-ads.mjs` does each step, and `docs/app/ads-release.md`
section 5 has what must be set up first (AdMob, the consent message without an IDFA explainer, test devices, the App
Privacy answers).

| Step | Without adverts | With adverts |
|---|---|---|
| Web builds (`ios-web`) | no AdMob id in either | release: the iPhone's banner unit and no sample id; simulator: only Google's iOS test unit |
| The advertising plugin | not in the plugin list | in the iPhone's plugin list at `cap sync` (`IR_IOS_ADS=1`, `capacitor.config.ts`); its pin of Google's kit lifted from 13.11.0 to 13.13.0 first (`pin-kit`) |
| `CapApp-SPM/Package.swift` after `cap sync` | exactly the committed file | the committed file plus the plugin's package and product, nothing else |
| Info.plist (the job's copy) | the committed file | plus `GADApplicationIdentifier` (simulator: Google's sample id; release: `IR_ADMOB_IOS_APP_ID`) and `SKAdNetworkItems` (Google's 50, `mobile/ios/ads/skadnetwork.json`); never `NSUserTrackingUsageDescription` |
| Privacy manifest (the job's copy) | the committed file | plus what Google's kit collects (`mobile/ios/ads/privacy-kit.json`), none of it for tracking |
| Resolved Swift packages | none of the kit, its consent kit or the plugin's engine | Google's kit at 13.12.0 or later and `AdsKitLocation.switchOff()` in `AppDelegate.swift` |
| Simulator | as before | the app's log must say "the advertising kit's own coarse location collection is off"; a second start past the first-start screens and `shots/ads.png` |
| Built app (simulator, archive or device build) | no Google key in Info.plist, no file of the kit | the application id it was given and Google's list |

`AppDelegate.swift` is the same in both: with no kit in the app its switch does nothing.

## The sign-in link opens the app (decision I-39, from version 0.3.1)

A tap on the emailed link `https://interesting-rocks.org/signin?t=...` on an iPhone or iPad that has the app opens the
app, which signs in at once (a universal link). Four things make it so, and each must be in place:

1. `mobile/ios/App/App/App.entitlements` names the associated domain `applinks:interesting-rocks.org`, and both build
   configurations sign with it (`CODE_SIGN_ENTITLEMENTS`; test IOS-PROJ-09).
2. The app's identifier has the **Associated Domains** capability, and the App Store provisioning profile was made
   after it was added (rows 2 and 6 below). An archive signed with an older profile fails with "doesn't include the
   com.apple.developer.associated-domains entitlement".
3. The server answers `https://interesting-rocks.org/.well-known/apple-app-site-association` (its setting
   `APPLE_TEAM_ID`; `docs/app/api.md` E27b), naming this app for the path `/signin` only. Apple's own servers fetch
   that file, not the phone, and a phone asks Apple for it when the app is installed or updated: so the file must be
   live before a build with the entitlement reaches people. It has been since 10 December 2026, 03:07 UTC.
4. `SceneDelegate.swift` hands a continued web activity, and the links the app is started with, to Capacitor, whose
   App plugin tells the web side (`appUrlOpen`, `getLaunchUrl`); from there it is the same path as on Android.

Not everything opens a universal link: a link typed or pasted into Safari's address bar stays in Safari, and some mail
apps open links in a browser of their own. For those the server's page with its button remains, and the app, waiting,
is signed in when the button is pressed. Not proved on a real iPhone or iPad from this machine: the first person to
install 0.3.1 and tap a sign-in link in Apple's Mail proves it.

## What must exist before the first run

"Shared" means the owner's other app already has it under the same Apple team and CircleCI organisation, and its
value can be used again here; "new" means it must be made for this app.

| # | What | Who can create it, where | Shared or new |
|---|---|---|---|
| 1 | The Apple developer team the app belongs to (Apple Developer Program, organisation) | The Account Holder, developer.apple.com | Shared: the owner's organisation team, if the app is to be published by the same company as on Play (Hibbert IT Services) |
| 2 | The bundle id `io.github.edwh.interestingrocks`, explicit, with the capability **Associated Domains** (added 10 Dec 2026 for the sign-in link, decision I-39) | Account Holder or Admin: Certificates, Identifiers & Profiles, Identifiers | New; **registered 9 Dec 2026** |
| 3 | The app record: iOS, name "Interesting Rocks" (if taken, a variant such as "Interesting Rocks Map"), the bundle id above, a SKU such as `interesting-rocks-ios`, primary language English (U.K.) | Account Holder, Admin or App Manager: App Store Connect, Apps, + (there is no API for this) | New |
| 4 | An App Store Connect API key (a team key) with the Admin role; its key id, the issuer id and the `.p8` file (downloadable once) | Account Holder or Admin: App Store Connect, Users and Access, Integrations | Shared: a team key serves every app of the team |
| 5 | An Apple Distribution certificate as a `.p12` with its password | Account Holder or Admin: Certificates (or Xcode) | Shared: one per team, it signs every app |
| 6 | An App Store provisioning profile named exactly **Interesting Rocks App Store** for the bundle id and that certificate | Account Holder or Admin: Profiles, + , App Store Connect distribution | New (profiles belong to one app); **made 9 Dec 2026, and made again on 10 Dec 2026** after the Associated Domains capability was added (a profile made before a capability does not carry its entitlement, and Apple marks it invalid; the old one was deleted and a new one made under the same name, and `IOS_PROFILE_BASE64` in the context set again), expires November 2027 |
| 7 | The CircleCI project for the map's GitHub repository | An owner of the GitHub repository: CircleCI, Projects, Set Up Project | New |
| 8 | A CircleCI plan that includes macOS (`m4pro.medium`) | The CircleCI organisation's admin | Shared, if the project is in the same CircleCI organisation |
| 9 | The context `interesting-rocks-ios`, with `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64` (`base64 -i AuthKey_<id>.p8`), `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD`, `IOS_PROFILE_BASE64` (`base64 -i <profile>.mobileprovision`) | A CircleCI organisation admin: Organization Settings, Contexts | The context is new; the same seven names are used by the owner's other app, so items 1, 4 and 5 can be copied; `IOS_PROFILE_BASE64` is new. For a build with Google's adverts, also `IR_ADMOB_IOS_APP_ID` and `IR_ADMOB_IOS_BANNER_ID` (this app's own; `ads-release.md` section 5) |
| 10 | TestFlight Test Information: beta app description, feedback email (hello@interesting-rocks.org), privacy policy URL (https://interesting-rocks.org/privacy), marketing URL | App Manager or Admin: App Store Connect, the app, TestFlight, Test Information | New |
| 11 | Export compliance: answered in the build by `ITSAppUsesNonExemptEncryption` = NO (only the encryption built into iOS, for HTTPS; the SQLite plugin's encryption library is linked but never switched on), so no question per build | Nothing to do unless App Store Connect still asks; then "None of the algorithms mentioned above" | New (per app) |
| 12 | An internal testing group with the testers (each a user of the App Store Connect team) and automatic distribution on | App Manager or Admin: TestFlight, Internal Testing, + | New group; the people may be the same |

External testers (outside the team) need Beta App Review and the App Privacy answers; that is the step after this.

## Unproved, most likely to fail first

1. The first Mac run of anything: the Swift packages resolving (`spm` is cached by `Package.swift`), the simulator
   build, the launch.
2. The data install on the simulator: the web view reading `capacitor://localhost/data/snapshot/*.gz`, sqlite-wasm in
   the iPhone web view, 40 MB written through the Filesystem plugin in 1 MiB slices, the SQLite plugin opening the file
   read-only (with SQLCipher underneath). The pipeline counts the places, so it fails loudly.
3. Signing: the profile's name, the certificate in the job's keychain, the team id passed as `DEVELOPMENT_TEAM`.
4. The upload: App Store Connect's validation (icon, privacy manifest, `UIRequiredDeviceCapabilities` `armv7` left as
   Capacitor's template has it, build number format).
5. On a phone: the location question, the compass permission, Apple Maps links, the `app-settings:` link, the haptics
   pattern, the user agent sent to the tile server.
6. A build with Google's adverts (none has run): the plugin 8.5.1's Swift compiling against Google's kit 13.13.0 (its
   9.0.0 does, with the same banner and consent code); `AdsKitLocation` reaching the kit through the Objective-C runtime
   and finding the switch; where Xcode writes `Package.resolved`; the simulator's preferences written from outside the
   app (for the second start and `shots/ads.png`); Google's consent kit answering for the sample application id.
