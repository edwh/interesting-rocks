# Making a Play release

How a signed release of Interesting Rocks is built and where the signing key lives. Nothing secret is in the
repository: the key and its passwords are outside it, and only their paths are written here.

## The upload key

- Keystore: `~/interesting-rocks-keys/upload.jks` (PKCS12, RSA 2048, alias `upload`, valid 10000 days from
  9 December 2026). The folder is mode 700 and its files mode 600.
- Properties file: `~/interesting-rocks-keys/upload.properties` (`storeFile`, `storePassword`, `keyAlias`,
  `keyPassword`). The password is random, was generated on the build machine and is stored only there.
- This is only the **upload** key. Play App Signing holds the real app signing key (Google makes and keeps it).
  Losing the upload key is recoverable through Play Console support, but back the folder up somewhere private.
- Never copy either file into the repository, a log or a message.

## Signing in the build

`mobile/android/app/build.gradle` reads the properties file named by the environment variable
`IR_UPLOAD_PROPERTIES`. With it set, the release build type is signed with the upload key; with it unset the
release is built unsigned and Gradle says so.

## Building

1. Make a clean checkout of exactly the commit to release (not a working tree with other work in it), for
   example `git worktree add -b release/<version> ~/goldsworthy-map-release <commit>`, then `npm ci` in `core/`
   and `mobile/` of that checkout only.
2. Raise `VERSION` for a new upload (`versionCode = MAJOR*1000000 + MINOR*10000 + PATCH*100 + RESPIN`, so 0.1.0 is
   10000; Play will not take the same code twice, so use RESPIN for a rebuild of the same version).
   The place data the build carries counts as published the moment the build is released. So before a release: if
   `make data` gives other content than `scripts/app/baseline.json` names under the same date and revision, raise
   `scripts/app/data-revision.txt` first (the build refuses otherwise); and after the release, when that data is also
   put on the server, write the baseline (`node --disable-warning=ExperimentalWarning scripts/app/build-app-db.mjs
   --write-baseline`) and commit it. On 9 December 0.2.1 went out carrying revision 2 while the baseline still named
   revision 1, so a later change to photo credits built as a second, different revision 2 unnoticed; revision 3
   put that right.
3. Run `scripts/app/release-aab.sh`. It runs `make data`, the web build with `IR_BUILD=release` and the live
   server's address and data address (`https://interesting-rocks.org`; version 0.1.0 was built with neither),
   `npx cap sync android`, and `./gradlew --no-daemon :app:bundleRelease :app:assembleRelease`, then
   checks the results: signed by the upload key, package exactly `io.github.edwh.interestingrocks`, `versionName`,
   target SDK 36, not debuggable, no cleartext traffic, no `ACCESS_BACKGROUND_LOCATION`, the server's address in
   the web build, and the data snapshot, points file and overview map inside.
4. Smoke-test the APK on the project's emulator before uploading (`scripts/app/emulator.sh`, with
   `IR_APP_ID=io.github.edwh.interestingrocks`, serial `emulator-5580` only), with the network off: the map with
   clusters over Britain must appear and the log must show no fatal exception.
5. Upload `mobile/android/app/build/outputs/bundle/release/app-release.aab` to the Internal testing track of the
   app in the Play Console.

## Facts about the first release

- Version 0.1.0, version code 10000, built from commit 6f1da2d with no server address (the account screens stay
  quiet).
- The package name is permanent after the first upload.
- Version 0.2.0, version code 20000, the first build for open testing, built on 9 December 2026 from commit 884ac9f
  with the live server's address and data address and the owner's values in the privacy notice; every check of the
  script passed and it was walked signed out on the emulator. The signed-in path was left for a later check.
- 0.2.0 in the Console, 9 December 2026: bundle SHA-256 `4a75ad0e17cf8c31675017ff45fd9e6d67179dfadefa5d97307d633edb45b6fc`
  checked before upload. Internal testing: release "0.2.0 (20000)" rolled out at 13:51 (internal testing is not
  reviewed). Open testing: the same bundle added from the library (not uploaded twice), countries United Kingdom and
  Ireland only, anyone may join, feedback to hello@interesting-rocks.org. The signed-in check on the emulator passed, and
  the open-testing release went to Google for review at 14:05 UTC with the app's set-up forms and listing (14 changes).
  Managed publishing is off, so it goes live by itself once approved. The Console warned, for both releases, that there
  is no deobfuscation file and no native debug symbols (crash reports are harder to read; nothing blocks).
- Version 0.2.1, version code 20100, the first round of improvements, built on 9 December 2026 from commit d421d68 in
  the release checkout (only `mobile/` needed `npm ci`); every check of the script passed (signed by the upload key,
  target SDK 36, not debuggable, no cleartext, no background location, the server address, the data snapshot of
  119,573 places, the points file and the overview map inside). Bundle SHA-256
  `15930f66425f609191c1fbd9c66703732978b98da07fedb5e15db68883f1223c`. On the emulator: installed over 0.2.0 (whose offer
  of alerts was answered Not now) with no crash, the map and places there and no offer again; then a fresh install for
  the Welcome words, the menu rows, a town as a starting point while following, the status bar, the sea at the
  whole-country zoom, and exploring left alone on a walk at 2 m/s from 900 m towards a lone holy well (told at 82 m).
  Internal testing: release "0.2.1 (20100)" with three sentences of notes (en-GB), rolled out at 16:18 (not
  reviewed); the same two warnings as 0.2.0, nothing else.
- 0.2.1 to open testing, 9 December 2026: a new open-testing release "0.2.1 (20100)" with the same bundle added from the
  library (not uploaded again), 0.2.0 not carried over, notes (en-GB) "Alerts now arrive when your phone has trouble
  finding its position in open country. Tidier menus and search, and a clearer welcome. New icon.", full roll-out. The
  Console gave the same two warnings (no deobfuscation file, no native debug symbols) and no errors. In the same
  submission the store listing's app icon and feature graphic were replaced with the owner's simpler logo
  (`store/play/icon-512.png`, `store/play/feature-1024x500.png`), labelled as made with AI as before, and the old ones
  taken off the listing. Sent to Google for review at 16:30 UTC: exactly three changes (the open-testing release, the
  app icon, the feature graphic); the quick checks passed a minute later ("Your changes are now in review"). The
  Console's estimate: "Reviews are typically completed within seven days but may take longer." Until it is approved,
  open testers keep 0.2.0 (20000) and the store shows the old images; managed publishing is off, so it goes live by
  itself once approved.

## Later releases

Raise `VERSION`, build and check as above, then upload the bundle **once**, to Internal testing (Create new release,
name "x.y.z (code)", release notes, Save as draft, Next, Save and publish). For open testing use Create new release, then
**Add from library** to pick the same version code, the same name and notes, Save, then read the list in Publishing
overview and send it for review. Play refuses a second upload of the same version code.
