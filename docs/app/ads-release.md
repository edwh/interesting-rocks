# Switching Google's adverts on

How the app goes from the owner's own advertisements (decision I-21) to Google AdMob banners in the same slot
(decision I-38): sections 1 to 4 for Android, section 5 for the iPhone and iPad. The code is ready on branch
`ads-admob`; until the steps below are done every release is built without the AdMob ids and carries no advertising
kit at all, so the store declarations made on 9 December 2026 stay true, on Google Play and at Apple.

Who does what: **owner** marks a step only the owner can do (it means accepting Google's terms, or acting in the
firm's Google accounts); **build** marks one for whoever makes the release, after the owner says the adverts may go
out. Do them in this order: the declarations and the privacy notice must be true before the first build with the kit
reaches Google, because that build already carries the advertising-ID permission and Google's kit, whether an advert
is shown or not.

## 1. In the AdMob account (owner)

The firm's AdMob account is one for all its apps; each app is added on its own and gets its own ids. Never reuse
another app's ids.

1. **Apps, Add app**: Android; "Is the app listed on a supported app store?" Yes, and pick Interesting Rocks
   (`io.github.edwh.interestingrocks`) from Google Play. If AdMob cannot find it yet (open testing only), add it as
   not listed and link it to the store later in the app's settings. AdMob gives the **application id**,
   `ca-app-pub-<publisher>~<10 digits>`.
2. **Ad units, Add ad unit, Banner**: name it "Interesting Rocks slot". AdMob gives the **banner unit id**,
   `ca-app-pub-<publisher>/<10 digits>`. Leave every other setting as it is (no rewarded or full-screen units; the app
   uses none).
3. **Privacy & messaging**: add the app to a **European regulations** (GDPR) consent message and publish it, either the
   message the account already has for another app or a new one; add it to the **US states** message too if one is
   kept. Without a published message for this app Google's consent kit has no form to show, and in the UK and the
   European Economic Area no advert may then be asked for (the app asks for none).
4. **Settings, Test devices**: add the phone that will be used to look at the first build, so that its taps on real
   adverts do not count as invalid traffic against the account.
5. Wait for AdMob's own review of the app (it limits adverts until then) and for the payment details to be verified.

## 2. On the website and the server (build, with the owner's word to deploy)

6. **app-ads.txt**: `site/public/app-ads.txt` holds the one line AdMob gives for the firm's publisher account. Deploy
   the website so that `https://interesting-rocks.org/app-ads.txt` answers 200 with that line (the developer website
   named on the store listing is this site). AdMob checks it under the app's **app-ads.txt** tab; it can take a day.
7. **The privacy notice**: deploy the server so that `https://interesting-rocks.org/privacy` carries the section
   "Advertisements from Google" (`core/text/privacy.en-GB.md`, copied to the server by
   `node scripts/app/gen-server-privacy.mjs`). The app carries the same text from this branch on.

## 3. In the Play Console (owner)

`docs/app/store/play-declarations.md` section 18 has every answer, old and new, with its reason.

8. **App content, Advertising ID**: Yes; purposes Advertising or marketing, Analytics, Fraud prevention, security and
   compliance. Play refuses to take a build that asks for the advertising-ID permission while this says No.
9. **App content, Data safety**: the rows of section 18.2 (approximate location, app interactions, crash logs,
   diagnostics, device or other IDs: shared with Google, required, with the advertising purposes). Send for review.
10. **App content, Ads**: stays "Yes, my app contains ads". Target audience and content rating are unchanged.

## 4. The build (build)

11. Merge `ads-admob`. Then, in a clean checkout of the commit to release, with the two ids from steps 1 and 2:

    ```
    IR_ADMOB_APP_ID=ca-app-pub-...~... IR_ADMOB_BANNER_ID=ca-app-pub-.../... scripts/app/release-aab.sh
    ```

    The ids are given only in the environment of that one build, never written into a file of the repository.
    `scripts/app/ad-ids.mjs` refuses one without the other, a malformed id, ids of two publishers and Google's sample
    ids. Gradle puts the application id into the manifest and the plugin into the build; the web build asks for the
    banner unit. The checks then hold that the merged manifest names exactly that application id, that the APK asks
    for the advertising ID, and that the web build holds the banner unit. A release built without the two variables
    is the ordinary one: no kit, and the checks refuse any trace of it.
12. Upload it to **internal testing** first. On the test device of step 4, in the UK: the Welcome sheet and the offer
    of alerts come first; then Google's consent form; after an answer that allows adverts, a banner in the slot at the
    bottom of the map, gone under any sheet, the menu, a dialog or the keyboard, back after; turning the phone brings
    a banner of the new width; Settings has "Advertising choices", which opens Google's form. Do not tap the adverts
    on any phone that is not a test device.
13. Then promote the build to **open testing** as usual (`docs/app/play-release.md`).

## 5. The iPhone and iPad app

The same rules as Android (decision I-38, "On the iPhone and iPad"): consent first in Google's order, nothing asked
before the Welcome sheet and the offer of alerts, the banner in the slot and never over a cover, "Advertising choices"
in Settings when Google says so. What differs: the app never asks Apple's tracking question, and it switches off the
kit's own collection of the phone's location (the app holds location permission, so the kit would otherwise take it).
The build is made by CircleCI on a Mac (`docs/app/ios-release.md`); nothing is built with adverts until the context has
both ids.

### In the AdMob account (owner)

14. **Apps, Add app**: iOS. If the app is not found on the App Store (it is on TestFlight only), add it as **not
    listed** and link it to the App Store listing later in the app's settings. AdMob gives the iPhone app's own
    **application id**, `ca-app-pub-<publisher>~<10 digits>`; never reuse the Android app's or another app's.
15. **Ad units, Add ad unit, Banner** for that app: "Interesting Rocks slot (iOS)". AdMob gives its **banner unit id**,
    `ca-app-pub-<publisher>/<10 digits>`.
16. **Privacy & messaging**: add the iOS app to the **European regulations** (GDPR) consent message, with the privacy
    address `https://interesting-rocks.org/privacy`, and publish it (and the US states message if one is kept). Do
    **not** create or publish an **IDFA explainer** message for it: that message leads into Apple's tracking question,
    which this app never asks (its Info.plist has no `NSUserTrackingUsageDescription`, so asking would fail).
17. **Settings, Test devices**: add the iPhone or iPad that will look at the first TestFlight build. TestFlight builds
    are release builds and ask for real adverts; the public TestFlight group sees them too, so no build with adverts
    goes to that group before the account and the app are approved and the test devices are in.

### In CircleCI (owner, or an organisation admin)

18. In a context of their own, **`interesting-rocks-ads`** (attached to the Linux job `ios-web` and to the Mac job;
    the signing secrets stay in `interesting-rocks-ios`, which only the Mac job reads), add two variables. They are
    not secrets, but they are kept out of the repository:

    | Variable | Holds |
    |---|---|
    | `IR_ADMOB_IOS_APP_ID` | the iPhone app's AdMob application id from step 14 (`ca-app-pub-...~...`), put into the built Info.plist |
    | `IR_ADMOB_IOS_BANNER_ID` | its banner unit id from step 15 (`ca-app-pub-.../...`), put into the iPhone's web build |

    Both or neither: `scripts/app/ios-ads.mjs` stops the build on one without the other, a malformed id, ids of two
    publishers, one of Google's sample ids or the Android app's id. The jobs `ios-web` and `ios-build` both read the
    context. From then on every iPhone pipeline builds with adverts unless started with `ios_ads=off`; `ios_ads=on`
    makes missing ids an error. Taking the variables out of the context goes back to builds without adverts.

### At Apple (owner)

19. **App Store Connect, the app, App Privacy**: as `docs/app/store/app-store.md` section 7, which already counts
    Google's kit (the types from Google's page https://developers.google.com/admob/ios/privacy/data-disclosure, read 9
    December 2026, "as of 13.12.0"; linked and purposes as the kit's own privacy manifest marks them). The build with
    adverts carries the same in its privacy manifest, from `mobile/ios/ads/privacy-kit.json`. In short, what the kit
    adds: **used to track you: none of it** (no tracking question is asked, so the kit never has the advertising
    identifier and the app may not track; the kit's own manifest marks its Device ID as tracking, which is the first
    open item of app-store.md); purposes Third-Party Advertising, Developer's Advertising or Marketing and Analytics.

    | Data type (Apple's) | Linked | Tracking | Purposes from the kit |
    |---|---|---|---|
    | Location, Coarse Location (from the internet address; the kit's own reading of the phone's location is off) | yes | no | Third-Party Advertising, Developer's Advertising, Analytics (App Functionality stays, for our own) |
    | Identifiers, Device ID (an app- or developer-scoped identifier, never the IDFA) | yes | no | Third-Party Advertising, Developer's Advertising, Analytics (App Functionality stays, for the app's own device id) |
    | Usage Data, Product Interaction | yes | no | Third-Party Advertising, Developer's Advertising, Analytics |
    | Usage Data, Advertising Data | yes | no | Third-Party Advertising, Developer's Advertising, Analytics |
    | Diagnostics, Performance Data | no | no | Third-Party Advertising, Developer's Advertising, Analytics |
    | Diagnostics, Other Diagnostic Data | no | no | Third-Party Advertising, Developer's Advertising, Analytics |
    | Diagnostics, Crash Data | no | no | Analytics |

    The rest of the answers are the app's own and unchanged. "Data Used to Track You" stays empty.
20. **Age rating**: if the questionnaire asks whether the app contains advertising, the answer becomes yes for the
    version with adverts (the owner's other app answered "Advertising: yes"; not checked here).
21. **The privacy policy address** stays `https://interesting-rocks.org/privacy`; deploy the notice first (step 7): it
    now says what the kit collects on an iPhone, that no tracking permission is asked and that the kit does not take
    the phone's position.

### The build (build)

22. Start the iPhone pipeline as usual (`docs/app/ios-release.md`); with the two variables in the context it builds with
    adverts. The Mac job then: lifts the advertising plugin's pin of Google's kit from 13.11.0 to 13.13.0 (13.11.0 has
    no switch for the kit's own location collection); adds the plugin at `cap sync` and checks that `Package.swift`
    gained exactly the plugin; puts Google's sample application id (simulator) or the real one (release) and the
    SKAdNetwork list into Info.plist and the kit's data into the privacy manifest, in its own checkout only; checks
    that Xcode resolved the kit at 13.12.0 or later with the switch set at launch; reads "coarse location collection
    is off" in the simulator's log; takes `shots/ads.png` after a second start past the first-start screens (a test
    banner should be at the bottom); and checks that the archived app names the real application id and Google's list.
    A build without the variables is checked to carry no trace of the kit.
23. Before the build goes to any tester: look at `shots/ads.png` and `shots/ads-log.txt` in the job's artifacts, then
    install it from TestFlight on a test device of step 17, in the UK: Welcome and the offer of alerts first; then
    Google's consent form (no tracking question, ever); then a banner at the bottom of the map, gone under any sheet,
    the menu, a dialog or the keyboard and back after; turned, or on an iPad put beside another app, a banner of the
    new width; Settings, Advertising choices opens Google's form.
24. The Google SKAdNetwork list grows: read Google's iOS quick-start page before a release with adverts and bring
    `mobile/ios/ads/skadnetwork.json` up to date (its `read` date says when it was last read).

## Switching them off again

Build the next release without the two variables: it carries no kit. Then set the Advertising ID declaration back to
No and the Data safety rows back to section 9 of `play-declarations.md`, and take the "Advertisements from Google"
section out of the privacy notice once no version with the kit is offered any more. On the iPhone: take the two
variables out of the context (or start the pipeline with `ios_ads=off`), and once no version with the kit is offered,
set the App Privacy answers back (the table above).

## Notes

- A debug build always carries the kit, under Google's published sample application id, and asks only for Google's
  test banner, which can only show test adverts. In the UK, Google's consent form may appear on a debug build's map
  screen after the Welcome sheet and the offer of alerts; a scripted emulator run that does not expect it has to
  answer it or use a release-style build. The emulator scenarios answer it "Consent" where they start the app
  (`scripts/app/emulator/lib/adconsent.mjs`), as a person in the UK would.
- The release checks' licence step (`check-apk.mjs`, which runs `check-licences.mjs` with the environment of
  `release-aab.sh`) failed for 0.3.0 with 17 lines, all because the check assumed a release never carries the kit.
  Since 10 December 2026 a release made with `IR_ADMOB_APP_ID` set must resolve exactly the list of a build with the
  kit (`resolvedWithAds` in `scripts/app/android-licences.json`), which the kit's rules then cover (test ST-LIC-22);
  without the ids nothing changed, and the kit in a release still fails. Seen to pass with Gradle on this checkout
  and on the 0.3.0 release APK with an application id set, and then in the whole of `release-aab.sh` with the firm's
  ids and the upload key: the 0.3.1 release build of 10 December 2026 ended with every check PASSED ("108 native
  dependencies of the release build, which carries the advertising kit ... each covered by a rule").
- Nothing about the person is ever handed to Google's kit by the app (decision I-38). What the kit collects by itself
  is in the privacy notice and in `play-declarations.md` section 18, and for the iPhone in section 5 above.
- **Until AdMob approves the account, Google's consent kit has no form for the real application ids.** Seen on
  9 December 2026 in the UK, for this app an hour after it was added to the published message and for the owner's
  other app six hours after: the kit answers "not required" and says adverts may be requested, while a debug build
  with Google's sample id gets the form on the same device. The app asks for an advert only when the consent status
  is "obtained" (decision I-38, tests AU-ADNET-23 and 24), so until the account is approved a release asks Google for
  nothing and the strip shows the app's own line. When the account is approved: start the release build in the UK
  again and check that the form appears, that "Advertising choices" is in Settings, and that an advert then fills.
- **After a store approves the app, link it in AdMob**: Apps, the app, App settings, App store details, Add; search the
  store for the package name (Android) or the app (iPhone), choose the listing, confirm the package name, Save. Done
  for Android at 23:52 on 9 December 2026, half an hour after Google Play published the production release, and for
  the iPhone app at 02:00 on 10 December, minutes after Apple released it (a search by the bare store id found
  nothing for so new a listing; a search by the listing's address found it at once). The
  wizard's last step, "Verify app", reads the firm's line in `https://interesting-rocks.org/app-ads.txt`. It said
  "We couldn't verify ... your details don't match the information in your AdMob account" straight away, and again
  after "Check for updates", although the web server's log showed that Google had not yet fetched the file: those
  words come before its crawl, so look in the web server's log for a fetch of `/app-ads.txt` before changing
  anything, and press "Verify app" in the app's settings again later. A crawler did fetch the file half an hour
  later and the words stayed the same; the account's own page (Apps, app-ads.txt) explains it: "It may take up to 7
  days before the Google crawler detects changes to domain URLs", and it lists no crawled address for any app until
  then. Until the app is verified and reviewed AdMob shows it as "Requires review" with limited ad serving.
- The iPhone's simulator in CircleCI uses only Google's sample application id and test unit, and simulators are test
  devices to Google, so it never asks for a real advert. A debug iPhone build made by hand has no kit unless it is
  synced with `IR_IOS_ADS=1` and given the sample id in its Info.plist (`node scripts/app/ios-ads.mjs info-plist`).
