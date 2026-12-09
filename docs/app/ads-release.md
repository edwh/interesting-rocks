# Switching Google's adverts on

How the Android app goes from the owner's own advertisements (decision I-21) to Google AdMob banners in the same slot
(decision I-38). The code is ready on branch `ads-admob`; until the steps below are done every release is built without
the AdMob ids and carries no advertising kit at all, so the store declarations made on 9 December 2026 stay true. The
iPhone and iPad app is not touched by any of this: it never shows Google's adverts.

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

## Switching them off again

Build the next release without the two variables: it carries no kit. Then set the Advertising ID declaration back to
No and the Data safety rows back to section 9 of `play-declarations.md`, and take the "Advertisements from Google"
section out of the privacy notice once no version with the kit is offered any more.

## Notes

- A debug build always carries the kit, under Google's published sample application id, and asks only for Google's
  test banner, which can only show test adverts. In the UK, Google's consent form may appear on a debug build's map
  screen after the Welcome sheet and the offer of alerts; a scripted emulator run that does not expect it has to
  answer it or use a release-style build.
- Nothing about the person is ever handed to Google's kit by the app (decision I-38). What the kit collects by itself
  is in the privacy notice and in `play-declarations.md` section 18.
