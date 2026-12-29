# Handover: where the app build stands

Kept up to date as the build goes, so that it is true whenever the build stops. Last updated:
11 December 2026, 09:08 (all times here are UTC, which is the UK's time in December). Read "Where it stands now"
first; the sections after it are the day's history and say when each was true.

## In one paragraph

The app is public on both stores, free, in every country (the App Store all but mainland China). Version 0.4.0
(photos from people on a visit log, checked by the owner before anyone else sees them) has been live on Google
Play since 12:11 and on the App Store since 15:38 on 10 December 2026. Version 0.5.0 (50000), with which a
signed-in person can add a place the map does not have (REQ-23), has been live on Google Play since 16:54 and
on the App Store since 19:25 on 10 December. Version 0.6.0 (60000), cut at 20:33 on 10 December (commit
377a752), has been live on Google Play since 21:34 and on the App Store since 23:25: comments on a place
(REQ-22's second stage), and what the owner asked for that evening after trying 0.5.0 on his phone (the note of
an added place is published and may be edited first; the layer rows of Add a place). The server is
live at https://interesting-rocks.org at 0.6.0 (since 20:38) with photos, adding places and, since 20:54,
comments switched on, and serves place data
`2026-11-30.3.0b88d728` (119,573 places, 18 layers); it mails the reviewers when something new waits for review,
at most once an hour. An added place is checked by the owner on the review pages and joins the map for everyone
only with the next data update, which the operator runs ("Adding a place" below). The source is this branch,
pushed as `main` of the private repository (remote `app`). No advertisement is served yet: Google has not
approved the firm's advertising account, and until it does its consent kit offers no form for the app, so the app
asks Google for nothing and the strip shows the app's own line.

## Where it stands now (13 December, 05:30)

**Version 0.8.0 is on Google Play since 05:38 UTC and with App Review** (decision I-70; the owner, 12 December: "Mark as visited should flow
into log, not a separate button. First mark, then add photos, then add more info, upsell, skip option" and "Mark as
visited needs to hit server so we keep stats"; then "Commit and release to prod"). "Mark as visited" marks today and
opens the visit flow: Add photos, then Add more info, each with Skip; however it is left, one found report goes to the
server. "Log a visit" is now the link "Couldn't find it, or spotted a problem?". Google Play: sent at 05:25 UTC with
the reviewer instructions updated, published at 05:38 (`play-release.md`). App Store: build 80000.382, the seventeenth Mac run, submitted
at 05:26 UTC, released automatically on approval (`ios-release.md`); it also brings iPhones 0.7.2's plain words. The
server and the website have been at 0.8.0 since 04:48 and 04:49 UTC, with the privacy notice dated 12 December
(redeploy 15 in the private `hosting.md`). Purchases are dropped from this app (the owner, 12 December: "Forget
purchase in this app"); the Premium branches are kept, unmerged, and trips stay unreleased until he decides.

## Where it stands now (11 December, 15:02)

**Version 0.7.0 ("Quiet when I am driving") is on Google Play since 07:08 on 11 December and with Apple for
review since 06:59** (item 3b of "Next" below; `requirements.md`, reading 37; decision I-63). Google Play:
production and open testing, all 178 countries, sent at 06:59 and reviewed in 9 minutes, nothing raised
(`play-release.md`). Apple: build 70000.373 (the sixteenth Mac run), to be released automatically
(`ios-release.md`); a read-only watch runs every five minutes. The server is at 0.7.0 since 06:35 (redeploy 13).
The whole local gate passed on its source at 06:29, and its signed Android release passed a seven-step check on
the emulator against the live server (the update over 0.6.1 keeps the stored choice under the new name). No store
answer changed. Until Apple approves, iPhones and iPads have 0.6.1.

**Version 0.6.1 is live on both stores** (the corrections of review 4; item 3a of "Next" below;
`requirements.md`, reading 38): Google Play since 02:19 on 11 December, the App Store since 02:54 (build
60100.370, the fifteenth Mac run; `ios-release.md`). After that update each person is asked the rules and their
credit name once more (decision I-59). What follows was written for 0.6.0 and holds for 0.6.1 and 0.7.0 but for
those changes.

**Live.** Android 0.6.0 on Google Play: production, open testing and internal testing, published at 21:34 on 10
December (0.5.0 at 16:54, 0.4.0 at 12:11, 0.3.2 at 06:34, 0.3.1 at 05:09; `play-release.md`; Google's Deep links page says "All links working"). iPhone and iPad 0.6.0,
build 60000.367, on the App Store since 23:25 on 10 December (0.5.0 at 19:25, 0.4.0 at 15:38; `ios-release.md`, `store/app-store.md`):
`https://apps.apple.com/gb/app/interesting-rocks/id6845099286`. The server at 0.6.0 (redeploys 5 to 10 in the
private `hosting.md`): it answers the two files that let the emailed sign-in link open the app
(`/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association`), it sends the review notice, its
review pages' forms work from a real browser (a fault live until 07:47 on 10 December: every decision was refused
as "expired", because the pages forbade the browser to name its origin; found by the first browser test that acts
as the reviewer, SV-API-27), and it has photos, adding places and comments switched on (below).
The website, whose calls are "Get the app on Google Play" and "Get the app on the App Store"
(`scripts/site/android-store-url.txt`, `ios-store-url.txt`), with the owner's section "Why" in his own words,
since 05:32 on 10 December the new pins for Listed buildings and Museums, and since 21:36 a home page that says
photos on a visit log, adding a place and comments are in the app (journeys are what it lists as coming).

**Every country** (the owner, 10 December, 04:52: "Can you relax countries to worldwide? Not sure there's any
reason not to?"; `requirements.md`, reading 29). The App Store: every country and region but mainland China since
05:01 (`store/app-store.md`, section 6; Apple asks for a Chinese filing number there, and its tick for countries
it adds later cannot be changed through the API). Google Play: all 178 the Console offers (177 and "Rest of
world") on production and open testing, sent at 05:19 and published at 05:28 (`play-release.md`). Outside the
United Kingdom and Europe Google's consent kit shows no form, and the app asks for an advertisement only once that
form has been answered, so no advertisement is shown there at all (`requirements.md`, reading 29; whether to ask
for adverts where no consent is needed is the owner's to decide).

**Version 0.3.1 (30100)**, asked for by the owner on 10 December ("Sign in should open app not Web", "Make sure if
you've hit the centre button then the map pans as you move"; `requirements.md`, decision I-39). What it holds:

- A tap on the emailed sign-in link opens the app, which approves the link itself and is signed in (an Android
  App Link and an iPhone universal link for exactly `/signin`; anywhere else the link opens the web page as
  before). A link is acted on once, however often the phone hands it over.
- After the centre button the map moves with the person. On Android the app had been given a position only every
  20 seconds (the position plugin takes its timeout for the interval when none is given); it now asks every 2
  seconds while it is on screen. A zoom by hand keeps following; a drag, a second tap, opening a cluster or
  sending the map somewhere else ends it (`design/ux.md`, S-04). While the map follows the person the online
  street map stays at the coarser level that the rule about map tiles allows (decision I-18), so a close zoom
  looks soft until following ends.
- What is looked up from the position (the list, Places near me) waits until the person has moved 25 m.
- "No places here" is said once, above the map (it was drawn a second time over the person's own dot).

Where it is:

- **Android.** Live (above). Built from commit a5f52a7 by `scripts/app/release-aab.sh` (every check PASSED) and
  proved on the emulator with the signed release APK before it was sent: a first start by a sign-in link; the
  same link handed over again after the process was reclaimed; following with Android listing the app's request
  at 2 seconds, through zooms, the screen off and on, and a drag that ends it; and the update over the released
  0.3.0, after which Android showed the link as verified.
- **iPhone and iPad.** Live since 07:21 on 10 December (`ios-release.md`): the owner bought CircleCI credits
  ("Circle. Credits bought, retry every 10 minutes for an hour for it to work", 05:32), pipeline 62 on `main`
  (commit 07c957f) built and uploaded build 30100.355 in 9 minutes (the tenth Mac run), it was submitted at
  05:47, taken into review at 06:43 and approved by 07:21, and released by itself. For outside testers it is
  with Beta App Review. The universal link has not been tried on a real iPhone by anyone of this project.
- Two faults were found on the emulator in earlier builds of 0.3.1 and fixed before anything was uploaded (those
  builds are kept beside the release, marked not to be used): an app started by the link stayed on "Signing you
  in"; and after a start by a link every later start came up on "Sign in" with "That sign-in link has expired or
  has already been used", because Android hands the link that started an app to every later start of it.

**Version 0.3.2 (30200)**, cut at commit 9334412 on 10 December at 05:40, not yet released. What it holds:

- For a person far from the places (it follows from "Every country"): with a position outside the area the map
  can show, the centre button and "My location" do not try to go there; the map shows the whole country and says
  "You are a long way from these places. They are in Britain and Northern Ireland."; no offer of alerts is made
  there. Where the view is empty and outside the places' own area, the note reads "No places here. They are in
  Britain and Northern Ireland." with "Show them" (`design/ux.md`, S-03 and S-04). The released app, in New York,
  sent the map to a corner of its limit over open sea and kept "following" there.
- For everybody: the offer "Buzz me when I am near something" now comes when the first position arrives, not
  straight after "Allow".
- New pins (the owner, 10 December: "Icon for listed building looks too much like a museum. Options?", and of six
  drawings mailed to him: "Two old houses and yes to museum change"): Listed buildings are two old houses, and
  Museums and galleries take the classical front (`requirements.md`, reading 30; `design/ux.md`, under the layer
  groups). The place data is not changed, so a phone on an older version keeps the old pins.

Where it is: `make verify` passed in full on that commit (05:52 on 10 December: 1,803 app unit tests, 147 browser
tests); the release was built by `scripts/app/release-aab.sh` (every check PASSED) and proved on the emulator with
the signed release APK at 06:07: the update over 0.3.1; in New York the centre button shows the whole country
with the note and stays idle while positions keep arriving; in Paris the map goes there and the note above it
offers "Show them", which shows the whole country; in Kendal the map follows as before, Museums show the classical
front and a Listed building the two houses; no crash. Google Play published it at 06:34 on all three tracks
(`play-release.md`). The commit is also the branch `release/0.3.2` of the private repository:
the iPhone and iPad build was made from it at 06:59 (pipeline 65, the eleventh Mac run, 7 minutes): build
30200.358, processed by Apple, with the internal testers, and sent to Beta App Review for outside testers. Its
App Store version was made and submitted at 07:22, a minute after Apple approved 0.3.1, and Apple approved it by
08:29: it is on the App Store.

**Photos on a visit log** (the owner, 10 December: "Did you add photo upload for visit logging?", then "Then back
to building photo upload."; REQ-22). Designed in `design/photos.md` (decisions I-29, I-41 to I-43): up to four
photos on a visit log, taken or chosen, made small on the phone, uploaded once with Uppy, checked by the owner
before anyone else sees them, shown on the place with credit under CC BY-SA 4.0, with reporting and hiding as the
stores require, all behind a switch on the server. Its build plan is section 16 of that file; its section 17
lists ten choices made for the owner. Where it stands (10 December, 12:15):

- **Built, by the plan's steps 1 to 12,** and merged here: the server side; the words; the phone's queue and
  upload; the camera and the picker; the agreement; own photos in every state; other people's photos with credit,
  "Report this photo" and hiding; the rules; the browser tests BE-PHOTO-01 to 06 (the browser suite of 153 passes
  with photos on); the emulator scenarios EM-PHOTO-01 to 04 (the system camera with no permission, the picker, a
  HEIC, offline then sent once). `make verify` passed in full on commit cdcfa2d at 09:29 on 10 December.
- **The server** has run 0.4.0 with `PHOTOS_ENABLED=1` since 08:24 (redeploy 8 in the private `hosting.md`, with
  the web server's entry changed so that an upload of up to 9 MB gets through). To switch photos off: take the
  line out of the server's settings and restart the unit; the apps then hide photos.
- **Android:** the signed release was checked on the emulator against the live server as the store-reviewer test
  account at 11:52 (the update over 0.3.2, a photo taken and one chosen, both stored and shown as waiting to be
  checked, removed again), sent to Google at 11:53 with the declarations of `store/play-declarations.md` section
  19, and published at 12:11 on production and open testing (`play-release.md`). Every rating stayed as it was.
- **iPhone and iPad:** live since 15:38 on 10 December (`ios-release.md`; `store/app-store.md` section 13):
  build 40000.361 (pipeline 70, the twelfth Mac run), submitted at 14:36, approved by 15:38, released by itself;
  the reviewer raised nothing. What it had waited for: the App Privacy answers ("Photos or Videos", "Name"),
  which exist only on Apple's website: the owner, travelling, had the lead session sign in for him (he gave his
  password and the code Apple texted him: 14:25), and they were published at 14:32; and a published photo from a
  person for the reviewer to find: one was put on the Angel of the North by the operator at his word
  (`requirements.md`, reading 33). NOT tried on a real iPhone or iPad by anyone of this project: the camera
  question and its refusal, the picker with a real HEIC photo, an upload on a mobile connection. Apple's website
  session in the visible browser ends about eight hours after 14:25; nothing known still needs it.
- **Comments** (stage B of `design/photos.md`) are not built; the owner was told that adding places comes first.

**Adding a place the map does not have** (the owner, 9 December: "For later: submit a new place. User should
always see their own submissions even if rejected but need review before public"; 10 December: "Does it let you
add places yet?"; REQ-23). Designed in `design/new-places.md` (decisions I-32, I-44 to I-46): a signed-in person
puts a place on the map (at the phone's position when that is good to 50 m, or by moving the map under a cross),
chooses a layer or "I am not sure", and gives a name and a note; it is on their own map at once as a square pin
and under Your places, "Added by you", in every state; the owner checks it on the review pages (the tab "New
places"); an accepted place joins the map for everyone with the next data update, credited "Added through
Interesting Rocks" under CC0 with no name; all behind a switch on the server. Its section 10 lists ten choices
made for the owner. Where it stands (10 December, 16:45):

- **Built, by the plan's steps 1 to 9,** and merged here (merge a278114): the words and fixtures; the server
  (migration 0006, E39 to E44, the review tab, the notice, the export and the data build's new source); the
  phone's storage, queue and screens; the browser tests BE-PLACE-01 to 05; the emulator scenarios EM-PLACE-01 to
  03 on the full database (the last whole emulator run passed 27 of 27). `make verify` passed in full on the
  0.5.0 commit 6d27448 at 16:26 on 10 December (1,959 app unit tests; 158 browser tests with photos and places
  on).
- **The server** has run 0.5.0 since 16:13 and with `PLACES_ENABLED=1` since 16:26 (redeploy 9 in the private
  `hosting.md`); the privacy notice's section "Places you add" went live with it. One proposal was sent through
  the live server as the store-reviewer test account and removed again. To switch adding places off: take the
  line out of the server's settings and restart the unit; the apps then hide it.
- **Android:** the signed release was checked on the emulator against the live server as the store-reviewer test
  account at 16:35 (the update over 0.4.0; signed out, "Add a place" leads to Sign in and carries on after it; a
  place put by hand, stored by the server as waiting, drawn as a square pin, listed, and removed again; photos
  as before; no crash), and sent to Google at 16:37 with no declaration changed (`store/play-declarations.md`,
  section 20; `play-release.md`). Google published it at 16:54 on production and open testing, in all 178
  countries; nothing was raised.
- **iPhone and iPad:** build 50000.364 was made and uploaded at 16:34 (pipeline 76, the thirteenth Mac run, 7
  minutes), processed by Apple by 16:41, and its App Store version was submitted for review at 16:43, taken
  into review by 19:03 and approved by 19:25: it is on the App Store (`ios-release.md`); the reviewer raised
  nothing. No App Privacy answer changes, so Apple's
  website was not needed; the review notes gained a paragraph (`store/app-store.md`, section 14). Apple refused
  the build for outside testers' Beta App Review ("Submission limit has been reached"). NOT tried on a real
  iPhone or iPad by anyone of this project: the form with the keyboard, and "Use my position" outdoors.
- **When the owner accepts a place** it is public only after a data update, which is the operator's to run
  (`design/new-places.md`, section 5.2). Nobody has done it with a real place yet. The steps, rehearsed on 10
  December at 16:47 in a throwaway checkout with a made-up place (nothing of it published):
  1. On the server, as the unit's user with its settings: `rocks-server export-corrections --dry-run` to look,
     then `--out FILE` (this marks the accepted places as exported, in one transaction). Bring the file here.
  2. In the main checkout, which has the fetched sources the layer build reads (`scripts/work/layers` and
     `scripts/work/raw`, not in git): `node scripts/layers/apply-corrections.mjs FILE` to look, then with
     `--write`: it writes the place into `scripts/layers/app-places.json`. Run it after a fresh `node
     scripts/build-layers.mjs`, so that `data/layers` holds every record (the Milestone Society's included): since
     decision I-80 it skips a correction whose `src` belongs to another record, and a move of a place it cannot find
     there (`--unchecked-moves` applies such a move, with its distance taken from the file and not checked).
  3. `node scripts/build-layers.mjs` (seconds). With nothing added it reproduces the committed layers exactly;
     with one place it changed only the layer's own file, `data/layers.json` (the count, and the attribution
     gains "Places added through Interesting Rocks (CC0).") and `scripts/layers/SOURCES.md`. If it prints `!! app
     place <id> is now <other id>`, a source now lists the place: add the alias line it names.
  4. Raise `scripts/app/data-revision.txt` by one (the data build refuses changed content under the same
     revision, F-16), then `make data` and `make data-verify`. In the rehearsal: `2026-11-30.4.f323f2ed`,
     119,574 places, the place in its layer as a highlight under its `ir-` id.
  5. Publish as "Data revision 3 published" of 9 December in the private `hosting.md`: the two data files
     first, the manifest last, no restart; `/v1/health` then names the new data version and phones take it at
     their next check. The sender's square pin gives way to the ordinary pin (AU-PLACE-04, BE-PLACE-04).
  6. Build and publish the website again, whose map reads the same layers, and commit the changed files by path.
- **Changed on the evening of 10 December, after the owner tried 0.5.0 on his phone** (`requirements.md`,
  readings 35 and 36; decision I-53; in version 0.6.0). "Terms for adding a place say your note itself is not
  shown, unclear what this means", then "Note when adding will be public, may be edited.": the note is now the
  place's description, published under CC0 with the name and the position; the review page fills "Description
  for the map" with the note for the reviewer to edit or clear; the rules for places are version 2 and say so, as
  do the hint under the note, the line on one's own card and the privacy notice; an updated phone shows the rules
  once more. The released 0.5.0 said the note itself would never be published, so the server still takes its
  version 1 (`PLACE_AGREEMENT_MIN`) and keeps that promise: for such a place the description is left empty and
  the review page says why. "Icon and select are not vertically centred" and "The text here doesn't make sense.
  If you are adding, you don't need source info for the existing ones.": each layer row of the form now says what
  belongs in the layer (thirteen lines of its own, `propose.what.<key>`), and its round button and pin share one
  middle line (measured in a browser). Pictures: `build/places/terms-and-layer-rows-20261210.png` (not in git).
- **Not built:** photos with a proposal, and changing a proposal after it is sent (the design's stage two).

**CircleCI is for the iPhone and iPad build only** (the owner, 10 December: "Android should be testable locally,
don't need that. CI is only for IOS test and build."). A push starts nothing there. The gate for everything else
is `make verify` on this machine: it passed in full on the commit that holds the released 0.3.1 app and the
server with the review notice (10 December, 05:05), on the 0.3.2 commit (05:52), on the photos commit (09:29)
on the 0.5.0 commit (16:26) and on the 0.6.0 commit (20:53). Mac runs so far: 14 of the `ios-testflight`
workflow.

**The review notice** (the owner, 10 December: "Add email review notification, no more than once per hour";
decision I-40, `design/server.md` 8.6). Live since 04:46 on 10 December. One mail to each reviewer's address when
something new has come into the review queue or the suggested sources; no other for an hour; none while nothing
new has come in. It holds counts and the link to the review page, nothing from the reports. Nothing was waiting
when it went live, so no mail has gone yet: the first real report is its proof on the live server (the rule
itself is covered by server tests SV-NOTICE-01 to 14). `REVIEW_NOTICE_MINUTES=0` in the server's settings switches
it off.

**TestFlight.** The internal testers have 30000.208. For outside testers Apple's Beta App Review approved 0.2.0
(20000.40) at 00:26 on 10 December, then 0.2.1 (20100.70), then 0.3.0's build 30000.202 at 02:07, so the public
link gives testers 0.3.0. That build is the same source as the App Store's 30000.208, made with the pre-release
Xcode; 30000.208 itself cannot be sent to Beta App Review any more ("This version and prior versions are closed
for beta review submission. Please create a new version"): Apple closes a version for outside testing once it is
on the App Store, so the next build for outside testers is the next version's. The link's address stays in
`scripts/site/ios-beta-url.txt`; the website does not show it while the store address is set. The outside tester
the owner named was sent the mail she had been promised at 01:56 on 10 December (the App Store link first,
TestFlight as the other way): nothing more is owed to her.

**The advertising account** (`ads-release.md`, its Notes; ids and every action in the private `admob.md` and
`admob-log.md`). Its home page says "Your account isn't approved yet" (resubmitted at about 21:00 on 9 December;
"typically up to 24 hours"). Both apps of this project are in the published European consent message, and each is
linked to its store listing (Android at 23:52 on 9 December, iPhone at 02:00 on 10 December). Each reads "App
verification: Not verified" and "Requires review, limited ad serving, verify app to lift limit", as do the firm's
other app's two: `app-ads.txt` is right (one line, served as text at the website both listings name), AdMob's own
page says its crawler may take up to 7 days to learn a listing's website, and "Verify app" keeps answering "We
couldn't verify" until then; the home page says that verifying an app is what prompts its review. Until the
account is approved Google's consent kit gives no form for the real ids (seen for both of the firm's apps), and
since commit "Adverts are asked for only once Google's consent form has been answered" the app then asks for no
advert.

**The advertising account's browser is signed out** (10 December): Google ended its session between about 16:49
and 16:57, with the keep-alive running; the account chooser shows both logins "Signed out" and gives no reason.
That is about a day after the session began (the session of the owner's other app, which shares the browser,
says its profile was made from another browser's at about 17:00 on 9 December; it did nothing there either), so
a limit of a day on that login is the likeliest cause, not proved. The owner was told at once. Only he can sign in again (his password and
Google's own checks). Until he does, nobody of this project can read the account's home page, so its approval
cannot be watched there (Google mails him when it is approved), and "Verify app" and the policy centre wait.
Another way to see that the account has been approved, with no browser: the release build on the emulator in the
UK is then offered Google's consent form (item 4 of "Next"). Apple's browser was signed out by Apple at 22:26
on 10 December (eight hours after the owner's sign-in); the Play Console's is still signed in.

**Something changed at the advertising account on 11 December and nobody of this project can see what.** The
session of the owner's other app, which shares the account, saw Google's answer to its released app's advert
requests change between 23:35 and 00:35 from "Account not approved yet" to "Publisher data not found", and it was
still so at 01:35. Google's help gives three meanings: a new advert unit not yet known (up to an hour), a problem
with the account or its policy state, or a disabled account. This app, started on the emulator in the UK at
00:49, was still offered no consent form, so it asks for no advert and shows its own line, as before. The owner
was told by both sessions that only he can look: the AdMob home page after signing in to that browser, or the
mail Google sends to the admin address. Nothing in the app depends on it.

**Watching, as background commands of the lead session** (they end with it; start them again from the private
notes' folder): `node keepalive/keepalive.mjs` (a page every seven minutes in the Play Console's and the
advertising account's browsers, the second signed out since 16:57 on 10 December; Apple's website ends a session in the visible browser about eight hours after
a sign-in whatever is done to keep it, the last sign-in was the owner's at 14:25 on 10 December, and only he can
give another; only the App Privacy answers have needed the website, everything else goes through Apple's API); `node admob/wait-approval.mjs 10`
(stops when the home page no longer says the account is not approved; it stopped at 17:01 on 10 December because
the browser was signed out, and is not to be started again until the owner has signed in). A look at Google Play's state:
`node play/review-state.mjs`; at the App Store's: `node ios/store-state.mjs`; at the App Store's countries:
`node ios/store/avail-state.mjs`.

**Next, in this order.**

1. (Done: versions 0.5.0, adding a place, and 0.6.0, comments, are live on both stores and the website says so.)
2. Download figures: the owner asked "How many downloads so far?" at about 20:10 on 10 December and was told
   that neither store had any yet (Google Play: "Data is not yet available"; Apple's sales reports ended on 9
   December, the day before the app went on sale, and App Analytics said "Not Enough Data"), with what the
   server could say meanwhile (7 real Android phone models and 27 iPhone or iPad registrations, test runs and
   the stores' reviewers among them). He was promised the first real figures when they appear: read them with
   the private `node play/stats-look.mjs` (the Play Console's browser) and `node ios/store/downloads-look.mjs`
   or `store/trends-look.mjs` (Apple's website, which needs a sign-in of his that is not more than eight hours
   old), and tell him. Apple's website session ended at 22:26 on 10 December, so since 23:30 that day Apple
   also makes its analytics reports for the app for the API (an ongoing report request made with the team key;
   it changes nothing about the app; the private `ios-log.md` has its id and undo): `node
   ios/store/downloads-api.mjs` reads them with no sign-in once Apple has made the first, a day or two later
   (Apple leaves out rows it thinks too small, so an empty answer does not mean no downloads). Apple's exact
   count of units is in its sales reports, which the API gives only with the firm's vendor number: read that
   number from the Sales and Trends page the next time the owner is signed in to Apple's website. Google Play
   still showed no figures at 23:27.
2b. Watch the review page and the notice mail for the first real photo and the first real place. An accepted
   place needs a data update to be public ("Adding a place" above). The owner has not yet tried either feature
   on a real iPhone.
3. Comments on a place (stage B of REQ-22; the owner, 9 December: "Third wave should allow upload of photos,
   comments, with server side review."): designed on 10 December in `design/comments.md` (decisions I-47 to I-52;
   `requirements.md`, reading 34; merged here at 607aac7), which has its build plan (section 9) and ten lines
   for the owner (section 11). Its step 1 was done by 17:19 on 10 December on the branch `comments` (checkout
   `../goldsworthy-map-photos`): 153 new texts and 11 changed ones in `ux.md`'s tables, the privacy notice's
   section "Comments you write", and the shared records `core/fixtures/comments/`; the two new error codes were
   added for both sides at 346b975. NOT merged here: the branch changes words of the released screens (for
   example "Rules for photos, comments and places"), so it joins the main line only when comments are ready to
   release. Steps 1 to 8 are done and merged here (merges 2d01ca2 and 5f69b8d): the words and shared records; the
   server (migration 0007, E45 to E52, the review tab "Comments", mute, the notice's two kinds, the prune, account
   deletion); the phone's record, storage and `comments` job; the screens (the card's Comments section, Add a
   comment, the agreement with the one credit name, Report this comment, My reports' two tabs); the browser tests
   BE-COMMENT-01 to 05 (the browser suite of 163 passed with comments on); the emulator scenarios EM-COMMENT-01
   to 03, which found one fault, mended: after a start with no connection the app had forgotten which features the
   server has on, so a comment written offline vanished from the card (the app now remembers the server's last
   answer). The last whole emulator run passed 28 of 30: EM-ALERT-10 failed as before on Android's recent-apps
   screen, and EM-ALERT-05 failed once and passed alone; neither touches comments. Pictures of the screens:
   `build/comments/` (not in git). Step 9, the release as version 0.6.0 (21:11): `make verify` passed in full on
   commit 377a752 at 20:53 (2,039 app unit tests; 163 browser tests with photos, places and comments on); the
   server has run 0.6.0 since 20:38 and with `COMMENTS_ENABLED=1` since 20:54 (redeploy 10 in the private
   `hosting.md`), the privacy notice's section "Comments you write" live with it; one comment went through the
   live server as the stores' test account and was removed; one example comment, saying that it is one and
   credited "Interesting Rocks team", is on Angel of the North for the stores' reviewers (`store/app-store.md`,
   section 15; to take it away: the private `hosting.md`); the signed Android release was checked on the emulator
   against the live server at 21:09 (nine steps, all passed: the update over 0.5.0, the example comment and its
   report screen, a comment added, kept across a restart with no connection and removed, the changed rules and
   layer rows of adding a place, photos, no crash), sent to Google at 21:10 and published at 21:34 on
   production and open testing in all 178 countries (nothing raised; `play-release.md`); the website's home page
   says so since 21:36; the iPhone and iPad build
   60000.367 (pipeline 94, the fourteenth Mac run) was submitted to App Review at 21:10, taken into review by
   23:08 and approved by 23:25: it is on the App Store (`ios-release.md`); the reviewer raised nothing. To
   switch comments off: take the line out of the server's settings and restart the unit; the apps then hide
   them. Seen in the release check: when "Add a comment" sends a signed-out person to sign in, the comment is
   saved after it but 0.6.0 goes back to the map, not to the place's card (mended in the source for the next
   version: the card is opened again under the form, CT-COMMENT-02). NOT
   tried on a real iPhone or iPad: the comment form with its keyboard.
3a. Review 4 (REQ-16): the three features released on 10 December (photos, adding a place, comments) went out
   unreviewed by the owner's rule of shipping first, and were reviewed that night by three independent reviewers
   on the released source. The record is `reviews/review-4-content-from-people.md`: 25 findings, each checked by
   the lead session, 8 serious, with the commit and the tests of each fix. Nobody is known to have been harmed
   (five accounts, three of them the operator's). Decisions taken for the fixes: I-58 to I-62. Where it stands
   (02:06 on 11 December):
   - **Live since 00:27 on 11 December** (redeploy 11 in the private `hosting.md`): the two faults by which one
     small picture could stop the server (S1, S2), proved on the live server with the stores' test account; and
     the corrected privacy notice.
   - **Live since 01:27 on 11 December** (redeploy 12; no migration; undo in `hosting.md`), proved there with the
     stores' test account (a photo, a comment and a place sent and removed; a stalled upload ended after 15.0 s
     with nothing left; the public photo list no longer gives the day): every other fix on the server. Its first
     clean-up, a minute after the start, cleared the credit name on the removed rows of the test accounts and
     changed nothing else. On the server: an upload is received before it takes a slot,
     and ended when it stalls (S5); an item is hidden only by the reports of three different signed-in accounts and
     never again once kept (S3, S4, decision I-58); no report stays open on an item that is not shown (S6);
     clean-up runs whatever the feature switches say (P6); the download of one's data lists the reports one made
     (P7); a released place keeps only the place (P8); removing clears the credit name (P9).
   - **In version 0.6.1, on Google Play since 02:19 and on the App Store since 02:54 on 11 December:** the agreements and the credit name belong to the account (A2), so every person is asked the
     rules and their name once more after the update (I-59); a kept visit log belongs to the account that kept
     it (A3, I-60); Save report can no longer lose the photos of a visit log (A1); a removal of a photo is never
     overtaken by its upload, and five smaller faults (A4 to A7, P4, P5).
   - **Done:** nothing of review 4 is left to do. No store declaration changed (`store/play-declarations.md`,
     section 22; `store/app-store.md`, section 16).
   - **Seen in the release check and left** (decision I-36): signed out, My reports still lists the last
     account's sent visit logs with "Withdraw this report"; a withdrawal made there waits on the phone for that
     account's next sign-in.
   - **Left as they are and said** (I-62): an added place's public id shows when it was sent (S7); removing a
     waiting place frees its place in the limits (S8).
   - **Small things the fixes left:** when photos cannot go with a report, the visit log kept for them shows its
     fields but ignores changes to them (its report has gone); taking a photo down and closing its reports are two
     steps on the server, so for an instant a photo can carry the old mark (the daily prune would put right
     anything a crash left between them).
3b. Journeys (REQ-21): `design/trips.md` (decisions I-54 to I-57 and I-63; `requirements.md`, reading 37), in two
   slices.
   - **"Quiet when I am driving" is version 0.7.0, being released** (as of 06:38 on 11 December). The rule is in
     its fourth form after three rounds of independent review in one night (`reviews/review-5-quiet-when-driving.md`;
     decision I-63; `trips.md` 6.2 is the rule and lists, with measured figures, what it cannot know): driving begins
     after 20 seconds of real travel above 25 mph; the quiet ends once the person is 80 m from where a walk could
     have begun, or five minutes after the car last passed 13 mph. It does NOT mend a slow car park (a car at walking
     pace cannot be told from a walker; three ways were measured and refused), and the words on the screen promise
     "most traffic lights" only. The last reviewer's verdict: fit to release. The walk EM-ALERT-16 passed through the
     real Android service on the emulator in every part (wobbling walks told at 81, 83 and 89 m). Merged at af0e461;
     the whole local gate passed on aa07929 at 06:29; the server is at 0.7.0 since 06:35 (redeploy 13, private
     `hosting.md`); the signed Android release is built (`build/releases/0.7.0/`); its check on the emulator against
     the live server passed (seven steps); Google Play published it at 07:08; Apple has had it for review since
     06:59. No store answer changes (`store/play-declarations.md`
     section 23, `store/app-store.md` section 17). What a first real drive should show: whether the latch lets go
     between lights on Android in town; what speed a phone states on Wi-Fi and cell positions in a car; how long the
     line stays after parking.
   - **TRIPS ARE NOT TO BE RELEASED FREE** (the owner, 11 December, about 08:00: "That would be subscription
     feature"; `requirements.md`, REQ-25 and reading 39). The release of trips as 0.8.0 is held. A paid feature
     cannot lean on FOSSGIS's free public route server (its terms; decision I-54), so the route service changes
     too. As of 08:10: the trips code stays on its branch (built, reviewed twice, the whole gate green on it at
     07:59, the emulator pass running); a design for the subscription and for a route service that may be paid
     for is being written (`design/subscription.md`, on a branch); nothing paid is created in either store and
     nothing rented without his word. At 08:40 he answered three of the design's questions: "Free trial for a week,
     monthly sub, subs lose ads" (`requirements.md`, reading 40). Still his: the price, a rented server if needed,
     Apple's Small Business Program, and the stores' paperwork. A minute later: "But only need to sub for
     premium features, of which trip planning is the first" (reading 41): one general subscription, "Premium",
     with trips as its first feature; everything free today stays free. At 08:42: "Don't build route
     service for now, will discuss more later." (reading 42): NOTHING of a route service is to be built, installed,
     rented or measured on a server until he has discussed it; the design's section 4 is material for that talk.
   - **Premium is being built, without a route service** (as of 09:08 on 11 December). The design is
     `design/subscription.md` on the branch `subscription-design` (backed up to the private repository): one
     subscription, "Premium", monthly, a free week as each store's own trial offer, no advertisements while entitled;
     trip planning is its first feature; sold only through each store's billing with the plugin
     `capacitor-plugin-cdv-purchase` (MIT, version 13.20.0; the lead session read its published package: a Swift
     package for the iPhone, Google's billing library 9.0.0) behind a port of our own; our server checks each
     purchase with its store and is the one judge. Its section 4 compares route services and RECOMMENDS a server
     of our own, which the owner has NOT taken (reading 42): section 4.7 is the short list for the talk with him.
     Its build plan has three parts: A (Premium itself, built now), R (the route service, held), C (after his
     price, his agreements with both stores and the route service). The build's branch is `premium` (the trips
     line with the design merged; checkout `goldsworthy-map-trips-fix`); running now: `premium-words` (step 1:
     the words, the terms page, the notice's sentences) there, and `premium-server` (step 3: the purchase checks;
     branch `premium-server`, checkout `goldsworthy-map-places-server`). Then step 2 (the core), 4 (the plugin on
     Android), 5 (the plugin on the iPhone: one Mac run, the seventeenth), 6 (the screens), 7 and 8 (browser and
     emulator), each followed by the gate, then adversarial review of the purchase checks and of the offer's
     words. NOTHING OF IT CAN BE RELEASED until the route service is settled (trip planning needs one that a paid
     feature may use) and he has given the price and done the stores' paperwork (the design's 7.4, in order).
     Nothing paid is created in either store; the live server is not touched by any of this.
   - **The trips emulator pass (step 11) found faults that only a touch screen shows** (09:08): choosing a spot
     on the map cannot move the map (the hidden sheet's focus trap keeps the map inert); the first tap on a chosen
     end's field is lost; the first two table requests after the route reached the stand-in 0.5 s apart though the
     queue started them 1.1 s apart (it counts from its own start, not from the end of the request before); a pass
     stopped by a failed table left no words. What it proved: the native call's headers and bodies, the refused
     redirect, the hand-off to Google Maps with the network off, the kept trip across a kill, sign-out. Its
     scenarios are `scripts/app/emulator/em-trip.mjs` on the branch `trips-fix2`; `trips-fix-phone` is mending the
     faults there (mended at 09:20: five commits to eca669d on `trips-fix2`; the emulator scenarios are still to be
     run again). TalkBack could not be shown on the emulator and is left for a real phone.
   - **Version 0.7.2: every word in natural English** (the owner, 11 December, about 12:35: "Review for natural English -
     easy for the hand sounds like Google translate. Clunky language throughout"; "easy for the hand" was dictation for
     "Placed by hand", a phrase the app used). Review 9 (`reviews/review-9-plain-words.md` and `-docs.md`): 377 app
     texts, most of the privacy notice, the website, the server's emails and pages and both store descriptions
     reworded by two builders and then read aloud by a third; no meaning changed; the store descriptions also
     corrected (they said a position is sent only with a visit, untrue since photos and added places). Live: the
     server since 14:22 (redeploy 14), the website since 14:23, **Google Play 0.7.2 and the new listing since 15:01**.
     iPhone: build 70200.379 (the eighteenth Mac run) with the TestFlight testers; it goes to the App Store in place
     of 0.7.1 once Apple has finished with 0.7.0 (still waiting for review at 15:02, submitted 06:59). The emulator
     check found five small layout faults (a long address runs off Settings; "10 yd" splits; a pick-bar button
     wraps; a lone word; "10 yd" beside "the same spot"): `layout-fix` is mending them for the next update.
   - **Review 7's mend is version 0.7.1** (`reviews/review-7-choose-on-the-map.md`): the fault was real. In "Choose
     on the map" from Log a visit (since 0.3.0 in production, from the card and from Which way?) and from Add a
     place's "Change" (since 0.5.0) the map could not be moved. Proved on the emulator (EM-PICK-01), mended at the
     root (every layer under pick mode steps aside until it closes), with browser tests that drag the map. The whole
     gate passed on f0ca34f at 10:31; the signed release passed a five-step check on the emulator; **Google Play
     published 0.7.1 at 11:01 on 11 December** (production and open testing, 178 countries; nothing raised;
     `play-release.md`). iPhone: build 70100.376 (the seventeenth Mac run) is with the TestFlight testers and Apple's
     beta review; it goes to the App Store once Apple has finished with 0.7.0 (still waiting for review at 11:03).
     The live server stays at 0.7.0: nothing of the server changed. Seen in the screenshots, not new: at pick mode's
     close zoom the map first draws blurry overzoomed tiles until it is moved.
   - **Trips proper** are built on the branch `trips-fix` (a checkout of its own; it holds the branch `trips-build`
     and the fixes; nothing of it ships before the trips release): steps 4 to 10 of the plan are done (words and
     recorded routes, the rules, the router's queue and `routing.json`, the kept trip and controller, the screens,
     eight browser tests). **Review 6** (`reviews/review-6-trips.md` on that branch) read the whole through three
     lenses: 35 findings, four serious, all confirmed, a decision for each; the arithmetic was found sound against
     the reviewer's own code. The first fixer has mended the core, the queue, `routing.json`, the words and the
     notice; the second (`trips-fix-phone`) is mending the store and the screens. Then: the lead session looks at
     the pictures, a check of the fixes by the reviewers, the merge of the released slice into that branch, step 11
     (the emulator: the native call's headers, the hand-off to Google Maps, the kept trip across a kill) and step 12
     (release as 0.8.0: the server's step 7 is already live; `routing.json` into the data folder; the notice;
     the stores' new sections). Step 7 is merged here and live since 06:35.
3c. After those: photos with a proposal (`design/new-places.md`, stage two).
4. When the advertising account is approved: start the newest release build on the emulator in the UK and check
   that Google's form appears, that Settings then has "Advertising choices", and that an advert fills; press
   "Verify app" for each app in its AdMob settings (the button is live although its row is marked as switched
   off, so a scripted click has to be forced); read the policy centre. If the form still does not come, read the
   consent message's list of apps (tell the other app's session before and after any change under Privacy &
   messaging). The same check on an iPhone or iPad needs a real device: the owner's, added as a test device first.
5. Whatever either store or the advertising account raises about a released version: read it, fix what it
   names, answer. Nothing was raised by either store's review so far.
6. Not holding anything: Google Play's warning that release builds are not optimised or obfuscated ("DEX code
   optimisation is below our threshold ... Obfuscation (0%)", to be fixed by February 2027: switch R8 on for the
   release build, with keep rules for the Capacitor plugins, and prove it on the emulator); Google's own badge for
   the store link on the website (`site/README.md`, "Google's badge rules") and Apple's for the App Store link; a
   released Xcode 27 before April 2027 (`.circleci/config.yml`, `ios_xcode`).

**The follow-up on the emulator finished at 03:15 on 10 December** (the agent "emulator-followup"; its notes are
the private `play/followup-030-notes.md`). It found nothing wrong in the released app. The four red scenarios
had one cause outside the app: Google's test consent form, which the debug build shows in the UK, lay over the
screen; the scenarios now answer it where they start the app (`scripts/app/emulator/lib/adconsent.mjs`). Its last
whole run passed all 20 scenarios. New: EM-ADS-01 (the form, the test advert in the slot, no click), and two
alert scenarios that run only when asked (`run-all.mjs --long`): EM-ALERT-14, coarse positions from one spot
(no alert, as designed), and EM-ALERT-15, the silence timer with the phone idle (late by up to 90 seconds, never
missing). The release script's licence check now passes for a release with adverts (`ads-release.md`, Notes).

**Small flaws seen and left as they are:** on a first start by a sign-in link the Welcome sheet opens over the
Sign in page; a phone that opens a link asked for on another device is told "That sign-in link has expired or has
already been used", which is not quite what happened; with a place card open while the map follows the person,
the person's dot can sit under the card; under the "Show where you are" dialog the advertisement slot folds away
beneath the dimmed layer and the map moves; the slot is not dimmed under the app's own dialogs; Back from Your
places goes to the Menu, not to the map; on a place card the "Marked as visited" message covers the Log a visit
and Want to visit row for a few seconds, which invites a stray tap; with the default quiet hours (22:00 to
07:00) nobody testing alerts at night sees one, which is the app's rule and not a fault; in the released 0.5.0, while a search "Within 10 miles of ..." is on,
its panel stays over the top of the map in pick mode (placing a new place or correcting a position), so part of
the map is covered until the person closes it (mended in the source for the next version: the panel is not drawn
in pick mode, CT-FROM-13); a new place put with "Use my position" while a mock-location app feeds the phone is
recorded as put at the phone's position (the rule for a report's own position refuses a mock; the rule for a
place's position does not ask), which the reviewer cannot tell from a real one.

**For the owner.** Nothing holds work up (the CircleCI credits were bought on 10 December). None of this is
blocking: the ten choices made for him in the design of photos (`design/photos.md`, section 17: the licence, what
deleting an account does to photos, the limits, where photo files are backed up); the ten made for him in the
design of adding a place (`design/new-places.md`, section 10: public only at a data update, CC0 with no name,
which layers are open, the limits); whether "Do not consent" should mean no Google advertisements at all
(today Google's kit then allows its limited ones, and the app shows them; the privacy notice allows that);
whether adverts should be asked for outside the United Kingdom and Europe, where the app asks for none today
(reading 29; it would need the rule, the privacy notice's sentence and, for some American states, Google's
ready-made message in the advertising account that is shared with the firm's other app); mainland China on the App Store,
which needs a filing number only he could obtain, and Apple's tick for countries it adds later; whether the App
Store version should be called 1.0 rather than 0.3.x; the Apple Admin invitation for his own address (it lapses
on 12 December); signing in again to the visible Apple browser, or closing it; and the open decisions listed
further down.

## The road to production (the owner's instruction, 9 December, about 19:50)

"I'm away. Progress this. Keep sessions active so they don't time out. Wait for ad approval and resolve any
issues. Get ad serving releases into prod on play and ios." and "Coordinate with [his other app's] session". This is
his go for what waited on him: the firm's advertising account used for this app, `app-ads.txt` (live since
20:00), a production release on Google Play and a release on the App Store, both with adverts. What stays his
alone: passwords, codes, robot checks, agreements. The private notes (outside git, under
`scripts/work/private/app-research/`: `admob.md`, `admob-ios.md`, `admob-log.md`, `ios-log.md`, `ios-notes.md`,
`play/`, `hosting.md`, `keepalive/`) hold the ids, the logs of every action in the three accounts, and what was
agreed with the other app's session, which shares the advertising account.

**At 20:32 the advertising account was refused** ("Your account wasn't approved ... Close your other account ...
click Resubmit"): Google holds it to be a duplicate of an older account the owner has. Nothing serves for any app
of the firm until the owner himself settles it on that page (which account is kept, the tick box, Resubmit): no
session touches that page. Until then the account's pages cannot be opened, so the app's two entries (made at
20:25, with a banner unit each; ids in the private note) are in no consent message. Decided by the lead session:
carry on to production with builds that carry the advertising kit and those ids. With no consent message for the
app, Google's consent kit gives no form in the United Kingdom and Ireland, the app never starts the advertising
kit, and the slot shows its placeholder; if the owner keeps this account, adverts start without another release
once it is approved and the app is added to the consent message (tell the other app's session before and after
that change) and linked to its store listing in the advertising account. If the publisher changes: new ids in the
private note, `site/public/app-ads.txt`, the CircleCI context `interesting-rocks-ads`, the Android build
variables, and a rebuild.

Proved at 20:41 on a Mac (a trial, nothing uploaded): the iPhone and iPad build with adverts from branch
`ads-admob`: the kit at the version that has the location switch, the switch off in the simulator's log, Google's
test banner in the slot.

Done at 20:45: the App Store listing entered in App Store Connect (`store/app-store.md`), short of a build and a
version number; the App Privacy answers published; `/support/` live on the website.

**At about 21:00 the owner settled the duplicate** (he closed the older account himself; the account was
resubmitted and is back in Google's review, its publisher id unchanged, so the ids and `app-ads.txt` stand). At
21:16 the app's two entries were added to the published European consent message (the other app's session told
before and after). (Written at the time: "So a build with the kit now shows Google's consent form in the United
Kingdom and Ireland". It does not, until Google approves the account: see "Where it stands now".)

**At 21:50 version 0.3.0 was cut** (commit "Version 0.3.0 (30000)"; `ads-admob` is merged into `places-app`) and
four agents were started together (workflow "places-app-0-3-0-to-production"; their gate files are under the
private notes, `play/RELEASE-030-OK` or `-BLOCKED`, `SERVER-030-OK`, `play/SHOTS-030-READY`):

- the server redeployed at 0.3.0 with the privacy notice that covers adverts;
- the Android release built with the advertising ids and proved on the emulator: the upgrade from the 0.2.1
  store build first (signed in as the store reviewer on the live server, with marks and a waiting report), then
  the consent form and the slot, a test banner in a debug build, the signed-in path, new store screenshots;
- Google Play: the declarations adverts change, the listing's words and screenshots, 0.3.0 to internal, open
  testing and production (the United Kingdom and Ireland), sent for review only after the proof passes;
- the iPhone and iPad build with adverts through CircleCI to TestFlight, the App Store version given the number
  0.3.0 and that build, submitted for App Review only after the proof passes; release automatic on approval.

After that, for whoever carries on: when Google approves production, commit `scripts/site/android-store-url.txt`
(one line, the app's Play address) and publish the site; when Apple approves, `scripts/site/ios-store-url.txt`
(`site/README.md`); then, in the advertising account, link each app to its store listing (Apps, the app, App
settings, App store details) so that "limited ad serving" can lift, and read what its review asks; answer what
either store's review raises.

The order of work, and where each piece stood at 20:10:

1. **Keep the sign-ins alive**: a loop (`keepalive/keepalive.mjs`) loads a page every seven minutes in a tab of
   its own in each of the three signed-in browsers (Apple, the Play Console, the advertising account). If it has
   stopped, start it again; if a browser has signed out, only the owner can sign in again: do what the APIs allow.
2. **Green before production** (running): the visit marked from a notification that does not reach the user
   database when signed in (found by EM-ALERT-05, after the account-bound marks of I-36); every check green here
   and in CircleCI (its `e2e` and `android-debug` jobs fail there); the upgrade from 0.2.1 on the emulator; the
   new alert scenarios. Nothing goes to production before its verdict is "ready".
3. **The advertising account** (running): the app for Android and for iPhone and iPad, a banner unit each, ids
   into the private note. Then, after telling the other app's session before and after: both apps added to the
   published European consent message. Then watch the account's and the apps' approval (the account was still
   being verified on 9 December; nothing is served until then) and deal with what it raises.
4. **Adverts on iPhone and iPad** (running, branch `ads-admob` in its own checkout): the kit only in a build
   given the ids, no tracking permission asked, the kit kept from taking the phone's position.
5. **The App Store listing** (running): words, screenshots, age rating, price and countries, review details and
   the privacy answers entered in App Store Connect, short of choosing a build; a `/support/` page for the site.
6. **Then:** merge `ads-admob` into `places-app`; redeploy the server (the privacy notice with its adverts
   section) and the site (`/support/`); the store's declarations on Play (advertising ID, data safety; the
   listing's words without "beta"); version 0.3.0 built with the Android ids (`docs/app/ads-release.md`), tried
   on the emulator, to internal testing, then open testing, then PRODUCTION for the United Kingdom and Ireland;
   the iPhone and iPad build with the iOS ids through CircleCI, to TestFlight, chosen for the App Store version,
   submitted for review, released automatically when approved. Then wait for each review and answer what comes.
   Found on the way (20:40) and fixed on the branch: online map detail was fetched but never seen in any build so
   far, because the offline overview was laid over it (commit "Map: the online tiles go on after the offline
   overview"; tests CU-BASE-17b and BE-TILES-01). The store screenshots on Play and for the App Store were taken
   before the fix and show the plain map: retake the place-card one when 0.3.0 is built.
7. **Still owed from before:** when Apple approves a beta build, the TestFlight link on the website and the mail
   promised to the outside tester (item 2 of the list below).

## Right now (9 December, 19:20)

Live:

- **Android 0.2.1** (20100) on Google Play, on internal testing and on open testing for the United Kingdom and
  Ireland (Google approved it at 17:35), with the owner's simpler logo on the listing.
- **iPhone and iPad** on TestFlight for internal testing: 0.2.1, build 20100.106, one universal build with the
  wide-window layout, made with Xcode 27.3.0 (`ios-release.md`). A public TestFlight link exists (an external
  group); two earlier builds wait for Apple's beta review, and the newest joins the queue when they are through.
- **The server** at 0.2.1 with review round 3's fixes; place data revision 3 served, and
  `scripts/app/baseline.json` names it (a release that carries data counts as publishing it: `play-release.md`).
- **The website** with the Play link by default, the simpler logo and the fixed map page.
- **The source checker** (`scripts/checker/`) with its weekly timer, Sundays at about 03:30.
- **The code** is `main` of the app's own private GitHub repository (the git remote `app`); CircleCI runs the
  ordinary checks on every push and the iPhone pipeline on request. Nothing of the app goes to the two public
  remotes.

In hand, most important first:

1. **Version 0.2.2.** One agent is still finishing: the map's own position watch stopping when the app is not
   on screen (a battery fault: with exploring on, GPS stayed on), the search results under the map's controls,
   the resume rule of decision I-34, the offer's words, `make verify-emulator` as one command. Already on the
   branch for 0.2.2: review round 3's fixes in the app (what a person writes belongs to their account: migration
   3 of the phone's user database, decision I-36; the alert engines no longer hold precise positioning for a
   phone lying still, and their silence timer counts sleep, decision I-35), and the wide-window layout
   (`design/ux.md` 1.5). Before 0.2.2 is released: on the emulator, an upgrade from 0.2.1 with real marks and a
   queued report (migration 3), EM-ALERT-12, and the two new scenarios the alerts fixer described (coarse
   positions from one spot; the alarm while the phone is idle). Then internal testing, then open testing, then
   an iPhone build of the same commit.
   *State at 21:45, 9 December:* proved: the lost notification visit is fixed (a sign-in restored during start-up
   was skipped; visits now carry the account that tapped them, plugin store version 2) and EM-ALERT-05, 06, 07, 12
   and 13 pass on the emulator; `make verify` passes here and CircleCI's Linux jobs pass on `ci-green` (2b35e8f).
   Not yet proved: the upgrade from the 0.2.1 store build (migration 3 and plugin store version 2 with real data),
   the two new alert scenarios, a full `make verify-emulator` run, EM-ALERT-10's recent-apps step under load.
2. **When Apple approves a beta build:** put the public TestFlight link in `scripts/site/ios-beta-url.txt` (one
   line; the link is in the private iPhone notes), commit, build the site without `--test`, deploy; send the
   mail that was promised to the outside tester the owner added (the private iPhone notes say what was
   promised); submit the newest build if Apple still wants that.
3. **Adverts:** branch `ads-admob`, in a checkout of its own, finished and not merged; `docs/app/ads-release.md`
   on that branch lists the steps. It waits for the owner's word: the app and banner unit in the advertising
   account, `app-ads.txt` on the website, and a build that carries the kit (the store's declarations change
   first). The advertising plugin must stay out of the iPhone build.
4. **The source checker's first runs** wait for a person to accept them (`scripts/work/checker/latest/report.md`;
   the caves and follies run changes nine ids once and lists the aliases to add). Nothing has been accepted.
5. **The old public map** (the Pages site) still has the flaw review 3 found on the website's map (WS-01); the
   fix is in `js/main.js` and `js/modal.js` here, and publishing it is a push to the public remote, which needs
   the owner's word.

For the owner to settle, none of it holding work up: the judgement calls in `store/play-declarations.md` section
14 (the content rating answered "nudity: yes" for photographs of sculpture; location declared as shared with the
map-tile service); whether a switch "buzz even when the phone is on silent" is wanted; the permission for the London ghost signs before any advert
(review 3, PC-1); whether the checker's AI step stays on for the timer and whether a failed check should send
mail; the questions at the end of `docs/research/sources-poland-lithuania.md`.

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
- (Settled at 14:28 that day: the app's website address is now https://interesting-rocks.org/.) The app still
  carried the old website address (`mobile/app-identity.json`), so its share links led to the old map.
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

(This table and the sections after it were written before the first release and are kept as they were, except
where a line gives a later date. Since then the server was deployed, sign-in and reports were joined to it, an
iPhone and iPad build was made, and the app was released on both stores: "Where it stands now" is the present
state.)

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

As of 10 December 2026, 05:45. None holds work up at present.

| Needed for | What | Meanwhile |
|---|---|---|
| The iPhone and iPad build of every version | Credits on the project's CircleCI plan (it ran out on 10 December; he bought more the same morning) | Android is released from this machine |
| Things Apple's API cannot do (the tick for countries Apple adds later, anything Apple asks of the account holder) | His sign-in in the visible Apple browser, which Apple signed out on 9 December | Everything so far went through the API |
| Mainland China on the App Store | A filing number from the Chinese authorities | The app is offered everywhere else |
| Adverts being served at all | Nothing of his: Google's approval of the advertising account, asked for again on 9 December | The strip shows the app's own line |
| The open decisions | His word on each ("For the owner" above, and `requirements.md`) | A default is taken and written down |

## Things decided without asking

They are listed in `requirements.md` ("Readings taken") and `design/decisions.md`. The ones most worth a
second look: the app's name and id; alerts as a mode that is switched on rather than a permanent background
permission; reports reviewed before they change the map.

## The token pool

The build draws on a token pool that other work shares. If the pool runs out, the build
stops where it is. Everything finished is committed. To carry on, start a session in this folder and say
"continue the app build": the memory note `places-app-build`, this file and `design/decisions.md` say
where it stands and what comes next.

## Known gaps and risks

- The design documents (about 10,000 lines) were written by five designers in parallel and reconciled by
  hand in `design/decisions.md`; they have not had their own adversarial review. Each milestone's code is
  reviewed instead.
- (10 December.) The released app runs on real phones, but the build has measured nothing on one: the battery
  cost of alerts and behaviour under phone makers' battery savers can only be measured there.
- (10 December.) The iPhone and iPad build is on the App Store; the sign-in link opening the app (0.3.1) is
  untried on a real iPhone.
