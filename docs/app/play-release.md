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
   Its last lines are the counts of places we state (`scripts/app/check-counts.mjs --live`): the website and its social card,
   our store texts and the two live store pages. The owner's rule (29 December 2026): any that is 1% out or more is updated
   with that release, and so is any word that has stopped being true ("beta", "to follow").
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
- Version 0.3.0, version code 30000, the first **production** release and the first with Google's adverts, 9 December
  2026. Built with the Android AdMob ids in the environment (`docs/app/ads-release.md`) from commit 4b6465d (5ba3d8e plus
  the fix that asks for adverts only once Google's consent form has been answered); bundle SHA-256
  `1b49d1298e6f8be0b4066fb0be4ddcded5b91d7f72b58422642747cf60d3f037`, checked before upload; it carries the advertising-ID
  permission. Before the upload, the declarations of `docs/app/store/play-declarations.md` section 18 were entered
  (Advertising ID Yes; the Data safety rows for Google's kit) and the listing's full description became the words of
  `store/play/listing.md` (no "beta"); after it, the six phone screenshots were replaced by the ones retaken from the
  release build (commit 47b230e). Internal testing: "0.3.0 (30000)" rolled out at 22:36 (not reviewed). Its review page
  showed an error, because the old 0.2.1 build still active on open testing has no advertising-ID permission while the
  declaration now says Yes; "Release without permission" marks it "ignored for this release" and changes nothing else.
  Open testing and production did not show it. Open testing: a new release with the same bundle from the library, full
  roll-out. Production: countries United Kingdom and Ireland only (the open track keeps its own, equal list; the closed
  track, which has no release, shares production's), a release with the same bundle from the library; a first production
  release has no roll-out percentage (everyone in those countries). The Console asked for nothing before production (no
  closed-testing period or tester count for this account). Release notes (en-GB) on all three: "Advertisements now help
  to keep the app free, after a choice about your data. What you mark and report stays with your own account on a shared
  phone. Online map detail now shows. Gentler on the battery, and a layout for tablets." Warnings: the same two as before
  (no deobfuscation file, no native debug symbols), and on the production track "DEX code optimisation is below our
  threshold" (obfuscation 0%; "may impact your visibility and publishing capabilities", to be fixed by February 2027).
  **Sent to Google for review at 23:16 UTC**: six changes (the production release and its countries, the open-testing
  release, the full description, the phone screenshots, Data safety) with the Advertising ID declaration; the quick checks
  passed two minutes later. Managed publishing is off, so each part goes live by itself once approved.
  **Approved and published at 23:25 the same evening**, nine minutes after it was sent: production is live in the United
  Kingdom and Ireland ("Active, latest release 0.3.0 (30000), 2 countries/regions"), open testers get 0.3.0, and the
  public store page shows the new description, the new screenshots and "Contains ads", with no word of early access.
  The website's Android call was switched from the beta to the store listing at 23:49
  (`scripts/site/android-store-url.txt`, `site/README.md`).
- Version 0.3.1, version code 30100, 10 December 2026: the emailed sign-in link opens the app (below), and after the
  centre button the map moves with the person, also when they zoom. Built from commit a5f52a7; bundle SHA-256
  `8258326a54a365552823840ee9c0e4913f3e24fd5cbb3b6575959b05073f786d`, checked before upload (three earlier builds of the
  same version code had faults and were never uploaded). Uploaded once, to internal testing, and rolled out there at
  04:46 UTC; then added from the library to open testing (full roll-out) and production. Release name "0.3.1 (30100)",
  notes (en-GB) on all three: "A tap on the emailed sign-in link now opens the app and signs you in. After the centre
  button the map moves with you as you walk, also when you zoom. Smaller fixes." No errors; the same two warnings as
  before (no deobfuscation file, no native debug symbols); the advertising-ID error of 0.3.0 did not come back. A second
  production release, unlike the first, has a staged roll-out percentage (the Console proposed 100%, kept) and "Available
  in all targeted countries" (kept); the countries stay the United Kingdom and Ireland. **Sent to Google for review at
  04:49 UTC**: exactly two changes, the production and open-testing releases, nothing else; quick checks passed by
  04:56. **Approved and published at 05:09**, twenty minutes after it was sent: production "Available on Google Play"
  and open testing on 0.3.1. The Console's Deep links page for version code 30100 says "All links working": the web link
  `/signin` (exact path) on interesting-rocks.org over https is "Deep linked", the domain interesting-rocks.org shows "No
  issues found", and the `interestingrocks://` scheme is "Deep linked".
- Worldwide, 10 December 2026. The owner, at 04:52 UTC: "Can you relax countries to worldwide? Not sure there's any reason
  not to?" Production's countries went from 2 (the United Kingdom and Ireland) to all 178 the Console offers (177
  countries and regions and "Rest of world"); none came with a condition, and the only notice was "If you sell
  subscriptions, make sure you set prices for the countries / regions you want to add" (the app sells nothing). Open
  testing now uses the Console's "Sync" with production ("Synced with production", 178), so its list no longer needs
  keeping apart; the closed track, which has no release, shares production's list as before. The release had already
  been sent, so this went as a second set: **sent at 05:19 UTC**, three changes (add 175 countries and regions, add rest
  of world, open testing synced with production), quick checks passed a minute later, **published at 05:28**.
- Version 0.3.2, version code 30200, 10 December 2026: far from the places the app says so and shows where they are
  (decided after the worldwide change), and new pins for listed buildings (two old houses) and for museums and galleries
  (the owner at 05:23 UTC: "Two old houses and yes to museum change"). Built from commit 9334412; bundle SHA-256
  `63738120049456d13481e770d23d32865df6ba367c076f15bda4c7dfac850b8a`, checked before upload. Uploaded once, to internal
  testing, rolled out at 06:12 UTC; added from the library to open testing and production, each at 100% (production
  "Available in all targeted countries", all 178, checked and not changed). Release name "0.3.2 (30200)", notes (en-GB):
  "If you are a long way from the places, the app now says so and shows you where they are (Britain and Northern
  Ireland), instead of an empty map. New pins for listed buildings and for museums and galleries." No errors; the same
  two warnings (no deobfuscation file, no native debug symbols). **Sent to Google for review at 06:16 UTC**: exactly the
  two releases; quick checks passed by 06:21; **approved and published at 06:34**, eighteen minutes after it was sent.
- Version 0.4.0, version code 40000, 10 December 2026: the first with photos from people (the owner, 9 December:
  "Third wave should allow upload of photos, comments, with server side review"). Bundle SHA-256
  `c2cc0044419b63140aa46014b56fd8a7f0ad3282afe1cc34ac4198058297f782`, checked before upload; the same permissions as
  0.3.2 (no camera, no media permission), and the Console asked for no permission declaration. Uploaded once, to internal
  testing, rolled out at 10:24 UTC; added from the library to open testing and production at 100% (production
  "Available in all targeted countries", all 178, unchanged). Release name "0.4.0 (40000)", notes (en-GB): "New: add
  photos to a visit log. Take a photo or choose one from your phone. Each photo is checked before anyone else sees it,
  then shown on the place with your name. You can report a photo, or hide one person's photos." No errors; the same two
  warnings. With it, the declarations of `store/play-declarations.md` section 19: Data safety gained Photos and Name;
  the content rating questionnaire was redone with block and report Yes (ratings unchanged); the reviewer's sign-in
  instructions gained the photo steps (reworded to fit the form's 500 characters). Held until the release build had
  been checked on the emulator against the live server, then **sent to Google for review at 11:53 UTC**: the two
  releases, the content rating and Data safety, with the sign-in instructions under "What you've told us"; quick checks
  passed within a minute; **approved and published at 12:11**, nineteen minutes after it was sent.
- Version 0.5.0, version code 50000, 10 December 2026: a person can add a place the map does not have (the owner, 9
  December: "For later: submit a new place. User should always see their own submissions even if rejected but need
  review before public."). Bundle SHA-256 `1f649deda3adef736ca53611c61d0f534a6dd0b43764eaccb96c10a77faf3bd5`, checked
  before upload; the same permissions as 0.4.0, and nothing declared changed (a new place's name, note and position are
  the "Other user-generated content" and "Precise location" declared since 9 December); the Console asked for no
  declaration. Uploaded once, to internal testing, rolled out at 16:32 UTC; added from the library to open testing and
  production at 100% (production "Available in all targeted countries", all 178, unchanged). Release name "0.5.0
  (50000)", notes (en-GB): "New: add a place the map is missing. In the Menu, tap Add a place: put it on the map, name
  it and say what it is. It is on your own map at once, and joins the map for everyone once it has been checked." No
  errors; the same two warnings. Held until the release build had been checked on the emulator against the live
  server, then **sent to Google for review at 16:37 UTC**: exactly the two releases; quick checks passed by 16:40;
  **approved and published at 16:54**, seventeen minutes after it was sent.
- Version 0.6.0, version code 60000, 10 December 2026: comments on a place (the owner, 9 December: "Third wave should
  allow upload of photos, comments, with server side review"), and three changes to adding a place asked for by the
  owner that evening (the note is shown with an accepted place; the layer list says what belongs in each; the icon and
  choice are centred). Bundle SHA-256 `ddd17a016d50e2b53173d9464bef5937b5bb7a770d16a438d1c36930865bc993`, checked
  before upload; the same permissions as 0.5.0, and nothing declared changed (a comment is "Other user-generated
  content" shown with the chosen name, both declared; it is checked before it is shown and can be reported, as the
  content rating already says); the Console asked for no declaration. Uploaded once, to internal testing, rolled out
  at 21:00 UTC; added from the library to open testing and production at 100% (production "Available in all targeted
  countries", all 178, unchanged). Release name "0.6.0 (60000)", notes (en-GB): "New: comments. Open a place and tap
  Add a comment to say what it is like now or how to find it. Each comment is checked before anyone else sees it.
  Also: when you add a place, your note is now shown with the place once it is accepted, and the list of layers says
  what belongs in each." No errors; the same two warnings. Held until the release build had been checked on the
  emulator against the live server, then **sent to Google for review at 21:10 UTC**: exactly the two releases; quick
  checks passed by 21:11; **approved and published at 21:34**, twenty-three minutes after it was sent.
- Version 0.6.1, version code 60100, 11 December 2026: a correction release carrying the app's fixes from the review
  of content from people (`docs/app/reviews/review-4-content-from-people.md`). Bundle SHA-256
  `9658ea62efbb69a76529c28b8a8e78fd8e51b85aa34bfac678bf3cceebb7296a`, checked before upload; the same permissions as
  0.6.0, and nothing declared changed; the Console asked for no declaration. Uploaded once, to internal testing, rolled
  out at 01:48 UTC; added from the library to open testing and production at 100% (production "Available in all
  targeted countries", all 178, unchanged). Release name "0.6.1 (60100)", notes (en-GB): "Corrections. On a phone that
  more than one person uses, each person now has their own credit name and their own visit logs kept for later. Photos
  added to a visit log are no longer lost if the app closes while saving. After this update the app asks you for the
  rules and your credit name once more." No errors; the same two warnings. Held until the release build had been
  checked on the emulator against the live server, then **sent to Google for review at 02:05 UTC**: exactly the two
  releases; quick checks passed by 02:06; **approved and published at 02:19**, fourteen minutes after it was sent.
  Install figures that night: the dashboard showed a dash for installs, install base, device acquisitions, first opens
  and monthly active devices ("Data is not yet available. It will be ready soon."), Statistics said "Data unavailable"
  for the last 28 days, and the production track "0 installs".
- Version 0.7.0, version code 70000, 11 December 2026: "Quiet when I am driving", the first slice of the owner's
  requirement of 9 December (REQ-21: "If I'm driving, I'm generally not going to want alerts because I'm driving"):
  after a drive, alerts wait until the person has walked a little way. Bundle SHA-256
  `80d36029a21d2f35b68233733e702fed65b8246ae36c747c1b37084848a5f4b3`, checked before upload; the same permissions as
  0.6.1 (no activity recognition), and nothing declared changed (`store/play-declarations.md` section 23); the Console
  asked for no declaration. Uploaded once, to internal testing, rolled out at 06:42 UTC; added from the library to open
  testing and production at 100% (production "Available in all targeted countries", all 178, unchanged). Release name
  "0.7.0 (70000)", notes (en-GB): "New: Quiet when I am driving. After a drive, alerts wait until you are walking again,
  so most traffic lights stay quiet. It is on by default, under Menu, Nearby alerts; turn it off to get alerts as a
  passenger." No errors; the same two warnings. Held until the release build had been checked on the emulator against
  the live server, then **sent to Google for review at 06:59 UTC**: exactly the two releases; quick checks passed by
  07:00; **approved and published at 07:08**, nine minutes after it was sent. Install figures still none: every
  dashboard figure a dash ("Data is not yet available. It will be ready soon."), Statistics (13 November to 10
  December) "Data unavailable", the production track "0 installs".
- Version 0.7.1, version code 70100, 11 December 2026: the mend of review 7 (`docs/app/reviews/review-7-choose-on-the-map.md`):
  in "Choose on the map", opened from Log a visit and from Add a place's "Change", the map could not be moved; now it
  moves under the cross. Bundle SHA-256 `80ea7c367a48b5eed46fe30ae44660dc5d1dc75ffd7f45261d82ecf71fcd927f`, checked
  before upload; the same permissions as 0.7.0, and nothing declared changed (`store/play-declarations.md` section 24);
  the Console asked for no declaration. Uploaded once, to internal testing, rolled out at 10:39 UTC; added from the
  library to open testing and production at 100% (production "Available in all targeted countries", all 178,
  unchanged). Release name "0.7.1 (70100)", notes (en-GB): "Choosing a spot on the map works again: when you correct a
  visit's position or change where a new place is, the map now moves under the cross." No errors; the same two
  warnings. Held until the signed release had been checked on the emulator, then **sent to Google for review at 10:53
  UTC**: exactly the two releases; quick checks passed by 10:54; **approved and published at 11:01** by the Console's
  "Released on 11 Dec 11:01" (seen at 11:02), eight minutes after it was sent.
- Version 0.7.2, version code 70200, 11 December 2026: every text reworded into natural English, nothing else (the
  owner, 11 December: "Review for natural English ... Clunky language throughout"; `docs/app/reviews/review-9-plain-words.md`).
  Bundle SHA-256 `516d005b083b9cb829e378255f4d9e076381a4edda8d7b48e16dea1772fc4ca5`, checked before upload; the same
  permissions as 0.7.1; the Console asked for no declaration. Uploaded once, to internal testing, rolled out at 14:29
  UTC; added from the library to open testing and production at 100% (production "Available in all targeted
  countries", all 178, unchanged). Release name "0.7.2 (70200)", notes (en-GB): "Clearer, plainer wording throughout
  the app." No errors; the same two warnings. With it, the default store listing's short and full descriptions became
  those of `store/play/listing.md` at commit 4ad9851 (75 and 1,259 characters; the app name, graphics and the AI
  labels unchanged). Its position sentence had said the position is sent "only with a visit you choose to log", untrue
  since photos and added places; it now reads "The app uses your position on your phone. It only sends it to us when
  you log a visit or add a photo (and you can leave it out), or when you add a new place, to help put places in the
  right spot." Held until the signed release had been checked on the emulator, then **sent to Google for review at
  14:41 UTC**: four changes (the two releases, "Change short description", "Change full description"); quick checks
  passed by 14:42; **approved and published at 15:01** by the Console's "Released on 11 Dec 15:01", twenty minutes
  after it was sent; the listing shows "Live".
- Version 0.8.0, version code 80000, 13 December 2026: Mark as visited leads into logging the visit, and every mark
  sends a found report (decision I-70; the owner, 12 December: "Mark as visited should flow into log, not a separate
  button" and "Mark as visited needs to hit server so we keep stats"), with the layout mends found in 0.7.2's release
  check. Built with the advertising kit (the Android ids in the build's environment only), from 4ddf080, on which the
  whole local gate had passed. Bundle SHA-256 `56112fa612a5e29c2b1c6b332014772a02326acab0b7c9b8a68d8b0c2ea46728`; the
  same permissions as 0.7.2. On the emulator the signed APK updated 0.7.2 in place, kept its mark, opened on the map
  and the card showed the new link, with no fatal exception. Uploaded once, to internal testing, rolled out at 05:17
  UTC; added from the library to open testing and production at 100% (all 178 countries, unchanged). Release name
  "0.8.0 (80000)", notes (en-GB): "Mark as visited now leads straight on to adding photos and saying how the place
  looks. You can skip any step. Also tidier layout in a few places." No errors; the same two warnings. With it, the
  Sign-in details instructions (493 to 499 characters): "marking visited, want-to-visit, Log a visit and My reports"
  became "Mark as visited, Want to visit and My reports", and "Photos: open a place, Log a visit, Photos." became
  "Photos: open a place, tap Mark as visited, then Take a photo." **Sent to Google for review at 05:25 UTC**: the two
  releases and the sign-in details; quick checks passed by 05:27; **approved and published at 05:38** ("Released on
  13 Dec 05:38"), about thirteen minutes after it was sent.

- Version 0.9.0, version code 90000, 23 December 2026: **testing tracks only; production held** until the Milestone
  Society has reviewed our use of its data (the owner, 19 December). The minimum app version and the Update screen
  (REQ-26), approximate location explained on Locate and Which way?, the photos note when withdrawing a visit log, smaller
  mends. Built with the advertising kit from e57a485 on which every suite had passed; bundle SHA-256
  `21eab2fe20ada231c94f8dbf11bdf7a8680eaa45c3b13201d6150522f0048a8f`; the same place data as 0.8.0 (18 layers). On the
  emulator the signed APK updated 0.8.0 in place, kept its mark and opened on the map, no fatal exception. Uploaded to
  internal testing, rolled out at 10:09 UTC; added from the library to open testing and **sent to Google for review at
  about 10:12 UTC** (one change only). Notes (en-GB): "If this version ever stops working with our server, the app now
  says so and offers an update. With only approximate location allowed, Locate and Which way? now explain what to
  change. Also tidier layout in a few places." The same two warnings, no devices lost.

- Version 0.10.0, version code 100000, 24 December 2026 (the owner: "Deploy apps too now"): the seven new layers (bench
  marks, memorial benches, mills, lighthouses, estate buildings, old street furniture, village curiosities; data revision
  5, 25 layers and 210,363 places, without the Milestone Society's records), and the place card's Hide <layer>, one
  Directions button and no Show on map. Built with the advertising kit from 351d108; bundle SHA-256
  `a0c0e45568d4cef08d56b7621da64a9111a68c4ba482f1a8c60a240a6d716cea` (49 MB; the APK 107 MB, the database 69.7 MB). On the
  emulator it updated 0.9.0 in place, kept its mark, opened on the map with "16 of 25" layers on, no fatal exception.
  **First release through the Play Developer API** (scripts in the private notes): one edit, internal testing, open
  testing (beta) and production at 100%, the same name and notes, committed and so sent to Google at 14:21 UTC. Notes
  (en-GB): "Seven new layers: Ordnance Survey bench marks, memorial benches, windmills and watermills, lighthouses,
  dovecotes and ice houses, old post boxes and street furniture, and village pounds, lock-ups and stocks. A place card can
  now hide its layer, and Directions offers the arrow or your maps app."

- Version 0.10.1, version code 100100, 26 December 2026 (the owner, of 0.10.0's message about the new layers: "needs to be
  dismissible, I didn't have time to read it"; test builds are allowed, production waits for his word): "New on the map"
  is a note that stays until it is closed, shown once more on phones that had 0.10.0, and long snackbars stay as long as
  their words need. The same place data as 0.10.0. Built with the advertising kit from 6ac7907, on which every suite had
  passed (app 2,133, core 1,329, browser 177); bundle SHA-256
  `e1d8fa2d2f294ff51af90781232f52904d31e093465c19633d7090f589261882` (49 MB; the APK 107 MB). On the emulator it updated
  0.10.0 in place, showed the note, still showed it after a restart, and no longer once Close had been tapped and the app
  started again; the mark was kept, no fatal exception. Through the Play Developer API to internal and open testing,
  committed at 08:55 UTC; the iPhone and iPad build 100100.391 went to TestFlight at 09:05 UTC, the public group waiting for
  Apple's beta review. Notes (en-GB): "What's new on the map now stays on screen until you close it, so you have time
  to read it. Longer messages stay up for longer too. Also new since version 0.10: seven layers to turn on in Filters.
  They are windmills and watermills, lighthouses, dovecotes and ice houses, old street furniture, village pounds and
  lock-ups, bench marks, and memorial benches."

- Version 0.11.0, version code 110000, 28 December 2026 (the owner: "put it live", of the Milestone Society's records): the
  Society's 39,567 records in the milestones layer and three layers of their own, credited on each record and in Credits;
  marks and visits follow the milestones the Society's records replace, and the places that changed id in 0.10.0; the note
  "New on the map" and the longer messages of 0.10.1. Data 2026-12-28.6.ec32f245: 28 layers, 245,148 places, built from data
  that is not in the repository (`society-data.md`). Built with the advertising kit from 116003f, on which every suite had
  passed (app 2,139, core 1,337, browser 179, server 25 packages, website 139); bundle SHA-256
  `07e9aed332cd1a977f49f1c8d1b012ebbb0213c56c6a8a5d6a667ecd50238daa` (53 MB; the APK 121 MB, the database 83.2 MB). On the
  emulator it updated 0.10.1 in place: four marks put on places whose ids have changed moved to the right records, none was
  lost, no fatal exception. Through the Play Developer API to internal testing, open testing and production at 100%,
  committed at 11:36 UTC. Notes (en-GB): "Over 39,000 records from The Milestone Society, shown with the Society's kind
  permission: milestones, fingerposts, canal mileposts, boundary stones, wayside crosses and toll houses. Turn them on in
  Filters. Most link to a photo on Geograph. Our thanks to the Society and its members. News of what's new on the map now
  stays on screen until you close it." The store page still says "about 120,000 places" and does not name the Society among
  the sources: the API account may not change store pages, so that waits for the Console.

- **0.12.0 (120000)**, 28 December 2026, built at ddfbf62 with the data of 0.11.0 (2026-12-28.6.ec32f245): what Edward asked for
  while out with the app that day (decision I-71): one button on the map to start and stop exploring, the notice naming the
  nearest place, a shorter card with Mark as visited in sight, the comment as part of the visit, the card opening by itself at a
  place, and sharing a visit with the website's page of the place. Bundle SHA-256
  d255a6b46766dea6278b4cdf1637be06fd1655a8e1b1e60cd4e1d49f23501e59. Tests on this commit: app 2,166, core 1,343, phone (JVM)
  765, browser 185, server 33 packages, scripts 294. On the emulator it updated 0.11.0 in place with every mark kept; the card
  opened by itself at a stone; a link to the website's page opened the place (Android: domain verified); the phone's share sheet
  took the words; exploring stopped 0.26 s after the tap; EM-COMMENT-01 passed with the phone's keyboard. Through the Play
  Developer API to internal testing and open testing at 100%, committed at 13:12 UTC, with Google's review of 0.11.0 already over
  (it was on the public page by 13:10). Not production: that is the owner's word. Notes (en-GB): "One button on the map starts and
  stops exploring, and the notice while it runs now names the nearest place. When you reach a place while exploring, its card
  opens by itself, with Mark as visited at the top. Add photos and a comment as you mark a visit, then share it, straight away or
  later, with your own words, your photo and a link. The card has fewer buttons." iPhone: pipeline
  205, Xcode 26.6, build 120000.397 VALID at Apple, in the public TestFlight group and with Beta App Review from 13:23 UTC.
- **0.13.0 (130000)**, 28 December 2026, built at 3c73caa with the same data (2026-12-28.6.ec32f245): "Edit my visit" in place of
  adding photos or a comment (decision I-76), Share giving out the page of the visit itself (I-72, I-74), a map in the lower half
  of Which way? and the phone's own compass read by the plugin (I-75), and the newer places that come with an update tried again
  each time the app comes back to the screen. Bundle SHA-256
  d65d446eef7482c1118f222de665b421e346fed91d82e1ef3d03f130314ccb18. Tests on this commit: app 2,191 (AU-ADAPT-100 failed once with
  every suite running side by side and passed three times out of three by itself), core 1,345, phone (JVM) 770, browser 189,
  the whole server suite, scripts 294. On the emulator: the visited card, Which way? with its map and an arrow that turned with the
  emulator's compass, and Edit my visit leading a signed-out person to Sign in. Not tried on the Galaxy S24 Ultra on which the
  compass was not found. Through the Play Developer API to internal testing and open testing at 100%, committed at 14:54 UTC.
  To everyone (production) on the owner's word ("Put both live"): the same bundle at 100%, committed at 15:29 UTC in place of the
  review of the test release that was under way; its notes also tell what 0.12.0 brought, since people had 0.11.0. On Google Play's
  public page by 15:47 UTC. Notes of the
  test release (en-GB): "Edit my visit: change the date, photos, comment or condition of a
  visit you've made, or add to it later. Share a visit: friends get a link to a page of your own visit, with your photo first.
  Which way? now has a map showing you and the place, and finds the compass on more phones. After an update, the app tries again
  for the newest places if they didn't go in at first." iPhone: pipeline 211, the first with Xcode 27.3, build 130000.400 VALID
  at Apple, in the public TestFlight group and with Beta App Review from 14:55 UTC. App Store: it took the place of 0.11.0, which
  had been waiting for review since that morning, at 15:35 UTC, with what is new since 0.8.0 and the reviewers' notes written again
  (`store/app-store.md`, section 5); released by itself once approved.
- **0.13.1 (130100)**, 29 December 2026, built at cb917c6 with the same data (2026-12-28.6.ec32f245): the fixes of that day's
  security scan (decisions I-78 to I-83). In the app: the 4-digit code for a sign-in link opened on another device, removals that
  keep trying until the server has done them, and place names kept off a lock screen that hides sensitive notifications. The
  server went first, at 16:12 UTC. Bundle SHA-256 7c1dbf176850f283d1ada7c3b70ca6f8630fdab942d398edc895d67f5cd6047d. Tests: app
  2,204, core 1,349, the alerts plugin on the JVM 785, browser 190, the whole server suite with the race detector, scripts 294 and
  57. On the emulator: installed over 0.13.0 with its visit kept, a sign-in with the code at a test server (EM-COMMENT-01, which
  then stopped at a letter the emulator's keyboard dropped), an alert with the version for a lock screen that hides names
  (EM-ALERT-02). EM-ALERT-01 fails on the order in which the page asks the plugin at the start, which has been different since the
  map's Start exploring button of 0.12.0: the scenario is out of date. Not tried on a real phone. Through the Play Developer API
  to internal testing, open testing and production at 100% on the owner's word ("Everything else can go live now"), committed at
  16:43 UTC. Notes: `build/releases/0.13.1/notes-en-GB.txt` on the build machine. iPhone: pipeline 219, build 130100.403,
  uploaded at 16:21 UTC. It goes to App Review once Apple has finished with 0.13.0, which keeps its place in the queue.
- **0.14.0 (140000)**, 29 December 2026, built at eeb177c with new data (2026-12-29.6.68835bad: 248,538 places in 29 layers):
  hillforts (I-88), Visited only (I-85), the app opens where the person is after a while, at the closest sharp zoom (I-86), and the
  fuller of two records of a place (I-87). Bundle SHA-256 d09cb74079d424b5da634377c285d5b27f412c821772bd68c0b5c3c86a84f436.
  Tests: app 2,210, core 1,349, browser 192 (two offline tests failed while everything ran side by side, on requests that crossed
  the line, and passed by themselves), website 139, the checker's own suite, scripts 361. On the emulator over 0.13.1: the visit
  kept, "New on the map: Hillforts", Old Sarum's card, Visited only showing the one place. Not tried on a real phone. Through the
  Play Developer API to internal testing, open testing and production at 100%, under the standing rule (0.13.1 was public by 17:27
  UTC), committed at 18:15 UTC. Server and website first, at 17:59 UTC. iPhone: pipeline 223, build 140000.406. It goes to App
  Review once Apple has finished with 0.13.0, in place of 0.13.1.

## The sign-in link opens the app (decision I-39, from version 0.3.1)

A tap on the emailed link `https://interesting-rocks.org/signin?t=...` on an Android phone that has the app opens the
app, which signs in at once (an Android App Link). `scripts/app/release-aab.sh` gives the build its host
(`IR_LINK_HOST`, the release server's), the manifest then claims exactly `https://<host>/signin` with `autoVerify`, and
Android verifies the claim against `https://<host>/.well-known/assetlinks.json` when the app is installed or updated.
That file is the server's (`ASSETLINKS_FINGERPRINTS`) and must name BOTH certificates: the upload key's, which signs
what this machine builds, and Google Play's app signing key's, which signs what Play hands to people (Play Console,
Test and release, App signing). Both have been there since 9 December 2026. From 0.12.0 the app claims the pages of places,
`https://<host>/place/`, in the same way (ux.md S-29). The release script checks the built APK's
claims and that the file names the certificate the APK is signed with. On a phone:
`adb shell pm get-app-links io.github.edwh.interestingrocks` shows the host as `verified`. If it does not, the link
opens the browser and the server's page, whose button still signs the waiting app in.

## Later releases

Raise `VERSION`, build and check as above, then upload the bundle **once**, to Internal testing (Create new release,
name "x.y.z (code)", release notes, Save as draft, Next, Save and publish). For open testing use Create new release, then
**Add from library** to pick the same version code, the same name and notes, Save, then read the list in Publishing
overview and send it for review. Since 0.3.0 the same goes for **Production** (Create new release, Add from library,
the same name and notes, Save); its countries are every one the Console offers, with "Rest of world", since 10 December 2026, and open testing is
synced with it. Play refuses a second
upload of the same version code. A build without the advertising kit must not be released while the Advertising ID
declaration says Yes (`docs/app/ads-release.md`, "Switching them off again").

### Uploading through the Play Developer API (from 23 December 2026)

The firm's Play API service account (the one the owner's other app uses; its key is outside this repository) has had
release permissions for this app since 23 December 2026 (the owner: "Can you set up the app permissions too"): view app
information and quality, release to production and to testing tracks, manage testing tracks, policy declarations and deep
links. So a bundle can go up with `edits.insert`, `edits.bundles.upload`, `edits.tracks.update` and `edits.commit`
(https://developers.google.com/android-publisher/edits) instead of the Console in a browser.

### When a version goes to everyone

Every version goes to the testers first; that needs no word from the owner. For everyone, the owner's standing rule of 28
December 2026 ("Once approved submit next if available") holds here as on the App Store (`ios-release.md`): once Google has
approved a version, the newest later one that is ready goes to production without asking, as the bundle the testers have.
Ready means that every suite has passed on it, the testers have it, and nothing in it is known to be broken. A review under
way is left to finish. Anything that changes what is declared to Google (a permission, a Data safety answer, a price) still
needs the owner's word.

- 0.16.1, version code 160100, 1 January 2027: the offline map for everyone (decision I-99), after the owner had tried 0.16.0
  on his phone ("maps are good", "yes, push this out to prod"). Without the sharing to Facebook groups, which stays with the
  testers. Commit 37d9876 (the app is that of 920d6bc; the later commit changes tests only). Bundle SHA-256
  `02c70d90f3e26b7be070...`, 432 MB (limit 500). All 193 browser tests passed, one of them (BE-LIST-06) only when run alone: on a machine
  with both halves of the suite and a build running it took more than its ten seconds. Updated over 0.14.0 on the emulator in
  flight mode. Production and open testing, sent 16:32 UTC. Public on Google Play by 17:12 UTC. The store page's words (`store/play/listing.md`) wait for a signed-in
  Console: the release account may not change them.
- 0.16.2, version code 160200, 2 January 2027, iPhone and iPad only (nothing changes on Android): Apple turned down 0.13.0 that
  day under guideline 5.1.1(iv), for the "Not now" on the nearby alerts offer before its location question; decision I-100 is
  the answer. Commit db6e6b3, data 2026-12-30.7.b41a0294. Tests: app 2,244, core 1,349, scripts 297, browser 193. CircleCI
  pipeline 249, build 160200.415, started on the simulator; the changed screens were not seen on a device. In the public
  TestFlight group and sent to Beta App Review. App Store: 0.13.0 became 0.16.2 in the same submission, with new words and
  review notes (`store/app-store.md`, section 22), sent to App Review at 14:27 UTC, released by itself once approved.
