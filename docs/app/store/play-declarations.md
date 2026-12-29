# Google Play declarations for Interesting Rocks (open testing)

Written 9 December 2026 for the build after 0.1.0 (the one with sign-in, reports, the advertisement slot and the new
icon). Every answer below is a statement of fact made in the owner's company's name. Each has its reason, and each
reason names the file or the merged Android manifest that was checked. **Sent to Google for review on 9 December 2026 at
14:05 UTC**, with the open-testing release of 0.2.0 (see section 17 for what was added on the day it was sent).

Reading the "Basis" lines: the owner approved on 9 December 2026 "the same declarations as we made for" his other app,
published from the same developer account. Each answer is marked either **as the owner's other app** (the facts behind the
question are the same, so the answer is the same) or **differs: <why>** (this app's own truthful answer). The other app is
never named in this repository. The marks in section 13 are the record of what was read and where.

## 1. What the build does (the facts every answer rests on)

Checked 9 December 2026 against the code, `docs/app/design/decisions.md` (I-13, I-18, I-21, I-25, I-27, I-28),
`docs/app/requirements.md`, `core/text/privacy.en-GB.md` and the merged release manifest.

| # | Fact | Where it is checked |
|---|---|---|
| F1 | A map of about 120,000 places in Britain and Northern Ireland (119,573 in 18 layers today: public art, listed buildings, plaques, war memorials, ghost signs, museums, caves, stone circles and more), kept on the phone and usable with no signal. | `data/layers.json`; `docs/app/requirements.md` REQ-03, REQ-05 |
| F2 | Looking around needs no account. A free account (sign-in by an emailed link, no password) is needed to mark places visited, keep a want-to-visit list, log a visit or send a report (decision I-25, `canWrite`). | `docs/app/design/decisions.md` I-25; `core/src/auth/` |
| F3 | On first start the app registers an anonymous device with our server: a random device id, the platform, the app version and the phone model name. This happens for everyone, signed in or not. | `core/src/auth/device.ts` (`register`); `mobile/app/lib/account/side.ts` ("The very first start of an install registers the device"); `docs/app/api.md` E02 |
| F4 | Signed in, the server holds the email address, the account's devices, visited and wishlist rows (place id, day, place name, layer and the place's own position), reports and data-source suggestions, until the account is deleted. It stores the phone's position only as the fix of a found or not-found report (latitude and longitude to 5 decimals, about 1 m, and the accuracy in whole metres), sent by default and left out when the person unticks it (decision I-31); it never stores a track, the client address, photos, analytics or an advertising id. | `docs/app/design/server.md` section 10.1 |
| F5 | A report says whether the person was at the place (`at`, `near`, `away` or `unknown`), and for `at` and `near` a distance rounded up to 25 m (at most 500 m) and the GPS accuracy rounded up to 5 m. A found or not-found report also carries, by default, where the phone was when it was written (`fix`: 5 decimals, about 1 m, with its accuracy, at most 100 m), unless the person unticks "Send my phone's position with this report" on the Log a visit screen (decision I-31, `docs/app/api.md` 8.0.4); only the owner sees it, on the review pages. A report can also carry a note (optional) and a corrected position for the place: a position chosen on the map or, if the person says "it is actually here", the phone's GPS fix, to 5 decimals (about 1 m) with its accuracy. | `docs/app/api.md` 8.0, 8.0.2; `core/text/privacy.en-GB.md` |
| F6 | Notes and moved positions are not shown to anyone until the owner has read and accepted them; once accepted they can appear on the public map and cannot be taken back. Counts and dates ("found on...") may be shown at once. | `docs/app/api.md` 8.0.1; privacy notice "Notes you write" |
| F7 | Nearby alerts: a foreground service of type `location` (`ExploreService`) that the person starts ("While I am out exploring"). It keeps watching the phone's position with the screen off, shows a notice with a Stop button the whole time, and buzzes with a notification near a place. It runs until the person stops it. There is no background-location permission and no geofencing API. After a phone restart or app update it never starts itself: it shows a "tap to resume" notice. Position is used on the phone only. | merged manifest; `mobile/plugins/ir-alerts/android/src/main/AndroidManifest.xml`; `.../platform/ExploreService.kt`, `Receivers.kt` (`BootReceiver`: "this never touches the service"); decisions I-27, I-28; `core/text/en-GB.json` `alerts.mode.exploring_hint` |
| F8 | Map pictures: when "online map detail" is on (the default, and switchable off in Settings) the map asks `tile.openstreetmap.org` for the tiles of the area on screen. While the map follows the person, or the app has just centred it on them, it asks for no tile finer than zoom 14, so the server learns the area to about 1.5 to 2.5 km across, not the spot. If the person moves the map by hand to where they are and zooms in, the tiles are street-fine. OpenStreetMap's servers also see the phone's internet address. | decision I-18; `core/src/config/resolve.ts` (`DEFAULT_TILE_URL`); `mobile/app/lib/map/MapController.ts`; privacy notice |
| F9 | Photos: when a place card opens, its photos load from Wikimedia Commons or Geograph (or, for a few, our own website, interesting-rocks.org: GitHub Pages until 19 Dec 2026), each credited. Whoever serves a photo sees the internet address and which photo. | `core/src/places/photos.ts`; privacy notice |
| F10 | Town and postcode look-ups: the typed text is sent to `api.postcodes.io` only when the person taps to look it up, never per keystroke. | `mobile/app/lib/adapters/geocoder/postcodes.ts` (header comment) |
| F11 | Data updates: the app asks our server or the data host for newer places and for what other people have said about the places on a card. It says which places, never where the person is. | privacy notice |
| F12 | Advertisements: one slot at the bottom of content screens showing an advertisement from the owner's own list (`ads.json` beside the data files: words, perhaps a small picture, a link), or a placeholder. No advertising network, no advertising identifier, no personalisation. The phone picks the advertisement from the date and time alone. Showing one sends nothing; a tap opens the advertiser's page in the phone's browser. **From the first Android build made with the AdMob ids (decision I-38) this changes: the slot also shows Google AdMob banners, the build carries Google's Mobile Ads and consent kits and the advertising-ID permission, and section 18 gives every answer that changes.** A build made without the ids is as described here. | decision I-21; privacy notice "Advertisements"; merged manifest has no AD_ID permission and no ad SDK (`check-merged-manifest.mjs release` refuses them in a release made without the ids) |
| F13 | No analytics, no crash reporting, no push service, no camera, no microphone, no contacts, no purchases, no subscriptions, no in-app browser. | merged manifest; `mobile/package.json` dependencies; privacy notice "We run no analytics and send no crash reports" |
| F14 | Everything leaves the phone over HTTPS; release builds forbid cleartext. | `mobile/android/app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="false"`) |
| F15 | A person can download their data and delete their account in the app (Menu, Account) or without the app at https://interesting-rocks.org/account/delete. Deletion removes the account and reports within 30 days (in practice at once); counts and corrections already used on the map stay, unlinked. Logs are kept 14 days. | privacy notice "Keeping and deleting"; `docs/app/design/server.md` 10.2 |
| F16 | For people 13 and over. | privacy notice "Age" |
| F17 | Android's backup may keep the user database (visited, want-to-visit, reports) and nothing else. | `res/xml/backup_rules.xml`, `data_extraction_rules.xml` |
| F18 | Trip planning (REQ-21: a route to a destination, sent to a public router) is designed (decision I-23, `docs/app/design/trips.md`) but is not in the code at the time of writing. If it is built before the app is sent for review, section 9 (location) and the privacy notice must be revisited: a route's two ends would go to the router's operator. | `grep` of `core/`, `mobile/` for the router: no code |

The merged release manifest was read from `mobile/android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml`
(rebuilt with `./gradlew --no-daemon :app:processReleaseMainManifest` on 9 December 2026: up to date; `node
scripts/app/check-merged-manifest.mjs release` passes). It declares: INTERNET, ACCESS_FINE_LOCATION,
ACCESS_COARSE_LOCATION, POST_NOTIFICATIONS, VIBRATE, ACCESS_NETWORK_STATE, FOREGROUND_SERVICE,
FOREGROUND_SERVICE_LOCATION, RECEIVE_BOOT_COMPLETED, USE_BIOMETRIC, USE_FINGERPRINT and the app's own
DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION; one service `ExploreService` with `foregroundServiceType="location"`; no
ACCESS_BACKGROUND_LOCATION (removed by `tools:node="remove"` and refused by the check script); no
`com.google.android.gms.permission.AD_ID`; no CAMERA, RECORD_AUDIO, READ_CONTACTS, storage or SMS permission. If the next
build's manifest differs, re-run the check and correct section 11.

## 2. Privacy policy

| Question | Answer | Reason |
|---|---|---|
| Privacy policy address | `https://interesting-rocks.org/privacy` | Served by our server from `core/text/privacy.en-GB.md`; a standard HTML page, no login, valid certificate, reachable worldwide (checked 9 December 2026: 200, `text/html`). Google's rule (https://support.google.com/googleplay/android-developer/answer/9859455, read 9 December 2026): active, public, `https://`, not a PDF, specific to the app, says how data is collected, used and shared. The same address is shown in the app (Menu, welcome screen). |

Basis: **as the owner's other app** (a page of its own on its own domain).

Before sending for review the live page must match the app. On 9 December 2026 the live page was older than the
repository's text: it did not yet say that a free account is needed to mark, keep or log (I-25), nor that the coarse
map pictures also apply when the app brings the map to the person (I-26). The server must be redeployed with the
current `core/text/privacy.en-GB.md` first (see section 15).

## 3. App access (how a reviewer signs in)

| Question | Answer | Reason |
|---|---|---|
| Is all or part of the app restricted by sign-in? | Yes: marking visited, the want-to-visit list, Log a visit and My reports need an account (I-25). The map, search, filters, place cards, Places near and nearby alerts need none. | Google: "If your entire app or parts of your app are restricted based on login credentials, sign in details, memberships, location, or other forms of authentication" give access details (https://support.google.com/googleplay/android-developer/answer/9859455, read 9 December 2026). |
| Instructions | One set, named "Store review account": "Open the menu (top left), choose Sign in, type the review address given in the box below, and tap Send link. You are signed in at once: no email arrives, and no password or code is needed. This is a test account that the server empties at each sign-in, so anything you mark or report is wiped the next time. Marking a place visited, the want-to-visit list and Log a visit now work. Nearby alerts: Menu, Nearby alerts." The address itself is entered in the form's field and is kept in the private notes, not in this repository. | `docs/app/design/server.md` S-35 (`REVIEW_EMAIL`: no mail, signed in at once, emptied at each sign-in, never a reviewer, its reports never count); proved on the live server 9 December 2026 (`scripts/work/private/app-research/hosting.md`). |
| Other instructions | "There is no password, one-time code or second factor. The address ends .invalid so no mail can reach it; the server recognises it." | The form asks for unusual login flows to be flagged. |
| Credentials | An address only; no password. | The address is a credential and is kept out of the repository. |

Basis: **differs: the owner's other app has its own reviewer sign-in; this app uses the server's store-reviewer account
(an address that signs in with no mail).** The form is the same kind, the values are this app's.

As entered in the Console on 9 December 2026 (draft): "Is any part of your app restricted?" Yes; one set named "Store
review account"; the address in the "Username, email address or phone number" field; the password field empty; the
instructions above in "Any other information required to access your app" (437 of 500 characters); the certification
"Sign-in details in this declaration provide full access to all the features and content within this app" ticked (true:
the account can mark, list, log and report); the separate option to let Google use these details for testing on Google
and partner devices left off (the account is emptied at each sign-in, so it could be switched on if the owner wants
Google's extra testing). The Console requires this declaration before the target-audience one can be started.

## 4. Advertisements

| Question | Answer | Reason |
|---|---|---|
| Does your app contain ads? | **Yes** | F12 and decision I-21: a slot on every content screen showing the owner's own advertisements or a placeholder. Google: answer Yes for "ad SDK banners or interstitials, native ads ... and house ads"; misdeclaring "can result in the suspension of your app" (https://support.google.com/googleplay/android-developer/answer/9859455, read 9 December 2026). The slot is always present, so the answer is Yes from the first build that has it, even when only the placeholder is showing. |
| Ads policy facts to be able to defend | Ads sit inside the app, are labelled "Advertisement" with the advertiser's name, are never full-screen, never cover content, are not shown on first start, permission, sign-in, account or error screens. No advertising identifier, no location used for ads. | decision I-21; Ads policy (https://support.google.com/googleplay/android-developer/answer/9857753, read 9 December 2026): ads inside the serving app, clear which app serves them, "may not request device location permissions solely for the use of ads". The location permissions are requested for the map and alerts only. |

Basis: **differs: the owner's other app's Ads declaration reads "No, my app does not contain ads" (read in the Console on
9 December 2026); this app has the advertisement slot, so its truthful answer is Yes.** (The owner's other app marks some
outbound shop links "Ad"; whether that makes its own answer wrong is the owner's to decide, and is noted in section 14.)
Entered in the Console as a draft on 9 December 2026: "Yes, my app contains ads".

**With Google's adverts (decision I-38, section 18):** "Does your app contain ads?" stays **Yes**. The policy facts gain:
Google AdMob banners in the same slot, only on Android, only after Google's consent form where the law asks for one,
never before the Welcome sheet and the offer of alerts are done with, never on a screen without the slot, hidden under
any sheet, layer, dialog or the keyboard; the advertising ID is used by Google's kit (section 8); location is still
never requested for ads and never handed to the kit.

## 5. Content rating (IARC questionnaire)

Email address for the rating authority: `hello@interesting-rocks.org`. Google's rules (https://support.google.com/googleplay/android-developer/answer/9859655,
read 9 December 2026): answer accurately; "Misrepresentation of your app's content may result in its removal or
suspension"; ads "must be appropriate for your app's content rating"; the rating shown may differ from the calculated one.
The questionnaire as the Console put it on 9 December 2026 (category, then five sections), with the answers given:

| Question as the Console words it | Answer | Reason |
|---|---|---|
| Category | **All other app types** (not "Game", not "Social or communication") | A map and directory (F1, F13). The owner's other app chose the same. |
| Does the app contain any ratings-relevant content (e.g. sex, violence, language) downloaded as part of the app package (code, assets)? | No | The shipped places database holds names, facts and positions only; photos are fetched, not packaged (F9). |
| Does the app natively allow users to interact or exchange content with other users through voice communication, text or sharing images or audio? | **Yes** (cautious) | Users cannot talk to each other, but an owner-accepted note can become public on the map (F6). |
| ...follow-ups: is shared user-generated content the primary source of content? Public sharing of nudity? Public sharing of real-world graphic violence? Ability to block users or content? Ability to report users or content? Chat moderation? Interactions limited to invited friends only? | No; No; No; No; No; **Yes**; No | The places are from licensed sources, not users. There is no block or report feature because users do not see each other's content; the owner reads every note before anyone else sees it, which is the closest thing to moderation. There are no friends. |
| Does the app feature or promote content that isn't part of the initial app download, but can be accessed from the app? | **Yes** | Photos from Wikimedia, Geograph and our own website, data updates, and the owner's own advertisements (F9, F11, F12). |
| Can the app contain violent material? | No | Places of interest: sculpture, plaques, buildings, caves. A war memorial is a monument, not a depiction of violence. |
| Can the app contain sexual material or nudity (except in a natural or scientific setting)? | **Yes** (literal truth, see below) | The photos on place cards can show nude figures in public sculpture (for example the Antony Gormley layer). Follow-ups: is accessing it the primary purpose: No; can it be visually depicted: Yes; can the images depict nudity: Yes; can they be pornographic: No; can it be referred to in text or speech: No. |
| Can the app contain any potentially offensive language? | No | Place names and inscriptions come from open data; nothing is selected for offensiveness. A check of the data for common profanity found only surnames and place names (Nigg, Dick, Arsenal). |
| Can the app contain references to or depictions of illegal or recreational drugs? | **No** (after reconsidering) | First answered Yes because historic ghost signs advertise tobacco and beer; the result then carried an "Illegal drugs" descriptor, which is not true. Tobacco and beer signs are not depictions of illegal or recreational drugs, so the answer was changed to No before saving. |
| Does the app focus on promoting or selling items or activities that are typically age-restricted? | No | Nothing is sold; ads are the owner's own. |
| Does the app share the user's current and precise physical location with other users? | **No** | The phone's position is never shown to other users: the fix a report carries is seen only by the owner on the review pages (I-31); others see only counts and dates, and a corrected place position only after the owner accepts it. |
| Digital goods? Cash rewards, gift cards, play-to-earn, crypto or NFTs? Web browser or search engine? Primarily a news or educational product? | No; No; No; No | F13; the place search looks in the app's own places and (for towns and postcodes) postcodes.io; it is not a web search engine. |

Terms: the questionnaire's first page has a box "I agree to the Terms of Use as outlined by the International Age Rating
Coalition (IARC)"; it was ticked, because the questionnaire cannot be saved without it. That is the only agreement made
in the Console on this app's behalf; the owner should know of it.

Result shown by the Console before saving (9 December 2026): Brazil (ClassInd) 14+ with descriptors Nudity and Sexual
content; North America (ESRB) Teen, "Diverse content: Discretion advised"; Europe (PEGI) Parental guidance; Germany
(USK) 16+; the rest of the world (IARC generic), Russia and South Korea 12+; every one carries "Users interact". These
follow from the nudity answer. The owner's other app's ratings are all "3+/Everyone/PEGI 3" (read in the Console).
The ratings fit the 13-and-over audience (section 6); the questionnaire can be redone and the nudity answer changed to
No if the owner reads "nudity" as not including sculpture, at the risk that a rating authority corrects it.

Basis: **as the owner's other app for the category and every question whose facts are the same (no violence, offensive
language, drugs, gambling, purchases); differs: this app has user notes that can become public, photos with
sculpture nudity, and no camera.**

## 6. Target audience and content

| Question | Answer | Reason |
|---|---|---|
| Target age groups | 13-15, 16-17 and 18 and over. Not 12 and under. | F16. Google lists six groups; the first three "are considered to include children in most locales" and the next two "may be considered to include children in some locales" (https://support.google.com/googleplay/android-developer/answer/9867159, read 9 December 2026). The app is for people 13 and over; the privacy notice says so. |
| Does the app appeal to children (e.g. cartoon characters, childish graphics) | No | The icon is a photographic-style logo of rocks and a magnifying glass; the listing text and graphics are written for adults and families who walk; nothing is aimed at under-13s. |
| Does it need to follow the Families policy? | No, because children under 13 are not in the audience. | Google: Families policy applies to apps that "include children in their target audience". 13 to 17 may count as children in some locales: the ads are the owner's own, chosen without personal data, so the Families ad rules are met in substance anyway. |
| Restrict minor access (for 18+ only apps) | Not used | The app is open to 13 and over; the option is for 18+ apps. |

Basis: **differs: the owner's other app targets 18 and over only and restricts minor access; this app is for 13 and over
because it is a free map with no purchases and no unmoderated contact between users.**

As entered (draft, 9 December 2026): 13-15, 16-17 and 18 and over ticked. The Console showed "You can't select age
groups below 13 because your app's Entertainment Software Rating Board (ESRB) rating is set as 'teenager' or higher"
(shown before the content-rating questionnaire had been done, so why it said so is not known; the rating that questionnaire
later produced is Teen) and then went straight to a summary, skipping the under-13 steps (app details, ads for children,
store presence).

## 7. News, health, financial, government and other declarations

| Declaration | Answer | Reason |
|---|---|---|
| News app | Not a news app | Google's scope is latest-news, newspaper, magazine and aggregator apps, or apps with "News" in the title, icon or developer name, or listed in "News and Magazine" (https://support.google.com/googleplay/android-developer/answer/9949730, read 9 December 2026). This app is listed under a travel/maps category, has no "news" in its name, and shows places, not articles. |
| Health | "My app does not have any health features" | No fitness, activity-measurement, medical or health-information features; the app does not record steps, routes or health data. Walking to a place is not a health feature. |
| Financial features | "My app doesn't provide any financial features" | Google: all apps, including those on open testing, must submit the form; apps with none certify none (https://support.google.com/googleplay/android-developer/answer/13849271, read 9 December 2026). No payments, loans, trading, crypto, insurance or advice. |
| Government app | No | Not made by or for a government body; place data is from open licensed sources (the app credits them). |
| COVID-19 contact tracing or status | No | None. |
| Advertising ID | **Does not use** the advertising ID | Section 8. |
| Data safety | Section 9 | |

| App-level trader status (a declaration this Console now lists for every app) | **Yes, my trader status applies to this app** | The developer account is declared a trader (the company, Hibbert IT Services, publishes the app in the course of its business and shows advertisements). The page says users in the EEA and the UK are told consumer-protection law applies unless "No" is chosen. Terms of Service URL: left empty ("if available"): the site has no terms page (`/terms` is 404 on 9 December 2026). |

Basis: **as the owner's other app** for news (not listed there at all), health ("does not have any health features"),
financial ("doesn't provide any financial features"), government ("No") and trader status ("Yes"): all read in the
Console on 9 December 2026. Entered as drafts in this app's Console on the same day. The location-permissions declaration
is section 11.

## 8. Advertising ID

| Question | Answer | Reason |
|---|---|---|
| Does your app use advertising ID? | **No** | The merged release manifest has no `com.google.android.gms.permission.AD_ID` (checked 9 December 2026: the file lists every `uses-permission`; none is AD_ID, and no ad SDK that would add it is in `mobile/package.json` or the Gradle dependencies). Google: the permission is needed when targeting Android 13 or above to use the ID, and an SDK such as the Google Mobile Ads SDK adds it by merging (https://support.google.com/googleplay/android-developer/answer/6048248, read 9 December 2026). The owner's own advertisements use nothing about the person (F12). If an advertising network is added later (decision I-21), this answer and the manifest change together. |

Basis: **as the owner's other app** (its Advertising ID declaration reads "No", read in the Console on 9 December 2026);
the facts behind the question are the same. Entered as a draft: "No".

**With Google's adverts (decision I-38):** the answer becomes **Yes**, before the first build made with the AdMob ids is
uploaded (Play refuses a build whose manifest has the permission while the declaration says No). Purposes:
**Advertising or marketing**, **Analytics**, **Fraud prevention, security and compliance**: Google's own description of
its Mobile Ads kit, which collects the Android advertising ID "for advertising, analytics, and fraud prevention purposes"
(https://developers.google.com/admob/android/privacy/play-data-disclosure, read 9 December 2026). The permission
`com.google.android.gms.permission.AD_ID` comes into the merged manifest with the kit (seen in the debug build's merged
manifest on 9 December 2026, with ACCESS_ADSERVICES_AD_ID, ACCESS_ADSERVICES_ATTRIBUTION and ACCESS_ADSERVICES_TOPICS);
the app's own code never reads the ID.

## 9. Data safety form in full

### 9.1 Definitions used (https://support.google.com/googleplay/android-developer/answer/10787469, read 9 December 2026)

- **Collect**: "transmitting data from your app off a user's device", whether to us or a third-party server, including via
  SDKs and app-controlled webviews. Data processed only on the device is out of scope. Pseudonymous data counts.
- **Share**: "transferring user data collected from your app to a third party", a third party being "any organization
  other than the first party or its service providers". Exempt from sharing: a service provider processing on the
  developer's behalf and instructions; a transfer "based on a specific user-initiated action, where the user reasonably expects the data to be
  shared"; fully anonymised data; legal transfers.
- **Optional**: the user can opt in or out of collection or chooses whether to give the data, and can use the app without it,
  for all users on all devices. If the app's primary functionality needs the data, it is **required**.
- **Approximate location**: location to "an area greater than or equal to 3 square kilometers". **Precise location**:
  "within an area less than 3 square kilometers". Location inferred from an IP address must be disclosed too.
- **Ephemeral processing** (held in memory only, no longer than needed for the request) is still included in the form
  response but not shown on the store page; it cannot be claimed for building profiles.
- Purposes: App functionality; Analytics; Developer communications; Advertising or marketing; Fraud prevention, security
  and compliance; Personalization; Account management.

Who is "first party" here: our own server (Go, at interesting-rocks.org, run by Hibbert IT Services on its host), our
data host, our website (which also serves a few photos) and our own mail server (Postfix on the same host) are first party or
service providers. OpenStreetMap's tile servers, Wikimedia Commons, Geograph and postcodes.io are third parties. (Until 19 Dec
2026 a few photos came from GitHub Pages, a third party; moving them to our website changed no answer below.)

### 9.2 Top-level questions

| Question | Answer | Reason |
|---|---|---|
| Does your app collect or share any of the required user data types? | Yes | Below. |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | F14: release builds forbid cleartext; every host named above is reached over HTTPS. |
| Do you provide a way for users to request that their data is deleted? | **Yes** | F15. In the app (Menu, Account, delete) and at `https://interesting-rocks.org/account/delete` (a web page that needs no app: an emailed link confirms). The Console also asks for a web link for deletion: that address. |
| Which methods of account creation does your app support? | **Other**, described as "Emailed sign-in link (no password); an account is optional" | The same words the owner's other app uses for the same kind of sign-in (F2). |
| Link to request deletion of the account and associated data | `https://interesting-rocks.org/account/delete` | F15. The page names the app, says what is deleted ("your account and the reports you sent ... straight away") and what stays (counts and corrections already used on the map, with nothing linking them to you). It does not yet mention the 14-day backups and logs; see section 14. |
| Can users request deletion of some data without deleting the account? | **No** | A person can withdraw their own reports in the app (My reports), but there is no web link for a partial request, and the Console wants a link if the answer is Yes. The owner's other app answers Yes with a link; this is a difference of fact. |
| Independent security review / Families policy commitment | No | None done; not a Families app. |

### 9.3 Data types

| Data type | Collected | Shared | Required or optional | Purposes | Reason |
|---|---|---|---|---|---|
| **Location: Precise location** | **Yes** | **Yes**, with OpenStreetMap's tile servers (see 9.4) | **Optional** | App functionality | Our server receives, only in a report the person chooses to send, (a) the band and the rounded distance and accuracy from the place, which pins the person within 500 m of a known place (an area under 3 km^2), (b) a corrected position the person proposes, which can be the phone's GPS fix to about 1 m (F5), and (c) by default with every found or not-found report, the phone's position to about 1 m with its accuracy (decision I-31), which the person can untick on the Log a visit screen. None of this is shared: only the owner sees it. When online map detail is on, tile requests reveal the area on screen to OpenStreetMap (F8). Optional: reports are never required and every user can switch online map detail off in Settings and use the app. |
| **Location: Approximate location** | **Yes** | **Yes**, with OpenStreetMap | **Optional** | App functionality | While the map follows the person or the app has just centred it on them, tile requests are held to zoom 14, an area of about 1.5 to 2.5 km across (about 2 km^2 at British latitudes): by Google's thresholds that is under 3 km^2, so it counts as precise as well, and both are declared to be cautious. Our own server also sees an internet address at each request but stores none (F4: `TestPrivacy_NoClientAddressStored`); the third parties' servers see it too, from which a rough location can be inferred. |
| Personal info: **Email address** | **Yes** | No | **Optional** | App functionality; Account management; Fraud prevention, security and compliance | The address typed to sign in (F2, F4) and, if the person ticks the box, used to write about a suggestion. Sent only to our server; our own mail server sends the sign-in mail, so it is a service provider, not a third party. Optional: the whole map works with no account (F2), so account features are not the app's primary function. Fraud prevention: the per-address rate limits and, for a deleted account that was muted, a hash of the address (F4, `server.md` 10.1). |
| Personal info: **User IDs** | **Yes** | No | **Optional** | App functionality; Account management | The account's sync id and the server's account record exist only after sign-in (`syncId` in the sign-in answer). |
| **Device or other IDs** | **Yes** | No | **Required** | App functionality; Account management; Fraud prevention, security and compliance | F3: the app registers a random device id with our server at first start for everyone; its token is how the server knows the phone. Required because the app does it for every user. Not the advertising identifier. Kept until the account is deleted, or 180 days after last use for an anonymous device. |
| App activity: **App interactions** | **Yes** | No | **Optional** | App functionality | Visited and want-to-visit marks (place id, day, place name, layer, the place's position) and the outcome and condition parts of a report, kept with the account so they follow the person to another phone (F4). Only when signed in. |
| App activity: **In-app search history** | **Yes** | No | **Optional** | App functionality | The town or postcode text the person types and asks to look up goes to postcodes.io (F10). It is the person's own explicit action ("a specific user-initiated action, where the user reasonably expects the data to be shared"), so it is not "shared" by Google's definition, but it is collected (it leaves the phone). Our server does not receive it. |
| App activity: **Other user-generated content** | **Yes** | No | **Optional** | App functionality | Notes in reports and the text of data-source suggestions go to our server (F5, F6). Accepted notes can later appear on the public map; the owner publishes them, not a third party. |
| Photos and videos, Audio, Files and docs, Calendar, Contacts, Messages | No | No | n/a | n/a | No access (F13). Photos shown in the app are fetched, not uploaded; the app does not upload photos. |
| Financial info, Health and fitness | No | No | n/a | n/a | F13; section 7. |
| Web browsing | No | No | n/a | n/a | No in-app browser; advertiser links open in the phone's browser and leave the app. |
| App info and performance (crash logs, diagnostics, other performance data) | No | No | n/a | n/a | No crash reporting or analytics (F13). Server request lines (method, path, status, time, device id) are kept 14 days for fault finding; they hold nothing the Device ID row does not already declare. |

**With Google's adverts (decision I-38) the rows Location: Approximate location, App interactions, Crash logs,
Diagnostics and Device or other IDs change, and Advertising or marketing and Analytics are ticked where Google's kit
collects: section 18.2.** The notes below are for a build without them.

Notes on what is not declared and why:

- **Advertising or marketing** is not ticked for any type: the ads use nothing about the person (F12).
- **Analytics** is not ticked: there is none.
- **Photos' hosts**: Wikimedia and Geograph see the internet address and the photo requested (F9). That is part of the
  location line's third-party note (internet address) and not a separate data type; see "For the owner to confirm" 3.
- Android Auto Backup (F17) is the platform's feature and not a collection by the app; the file it may keep is the
  user database only.

### 9.4 Location in detail: what leaves the phone, and when

| What | When | To whom | What it says about where the person is |
|---|---|---|---|
| The phone's position | With a found or not-found report, by default, unless the person unticks it on the Log a visit screen (I-31). Otherwise never as such. | Our server; seen only by the owner on the review pages. | To place or move a pin; never public, never exported to the map; in the person's own download; removed on withdrawal or account deletion. On the phone it is also used for the blue dot, distance and bearing, and nearby alerts (F7). |
| A report's presence band, rounded distance (25 m steps, max 500 m) and accuracy | Only when the person signs in and sends a report. | Our server. | They were within 500 m of that place, on that day. Not where in the circle. |
| A corrected position of a place | Only if the person chooses to give one (on the map or "it is actually here" from the GPS fix). | Our server. | If from GPS, where the person stood to about 1 m; if from a map tap, a place they chose. Reviewed by the owner and shown only when accepted, as the place's position, not as a person's. |
| Map tiles for the area on screen | When online map detail is on (default) and the map is shown with a connection. | `tile.openstreetmap.org`. | The area on screen. While the map follows the person or the app centred it on them: no finer than zoom 14 (squares about 1.5 to 2.5 km across). If the person pans to where they are and zooms in: street-fine. Plus the internet address. With the setting off, nothing. |
| Typed town or postcode | When the person taps to look it up. | `api.postcodes.io`. | The text typed, which may be where they are or are going. |
| Photos | When a place card opens, online. | Wikimedia, Geograph (third parties); a few from our website. | Which photo (so which place the person is looking at) plus the internet address. |
| Data update checks and community status | At start and on resume, online. | Our server or data host. | Which places, never where the person is (F11). |

**Why map pictures for the area on screen are declared.** Google's definition is that "collect" is "transmitting data
from your app off a user's device" and that the app sends the request is enough, to a third party as well as to us.
Tile requests are sent automatically, not by a tap on one action, so the user-initiated exemption from "sharing" is not
claimed for them. The honest position is that any online map tells its tile server which area it shows, and that while the
map follows the person that area is where they are. That is why both location types are declared, as collected and
as shared with OpenStreetMap, optional (it can be switched off), for app functionality. If OpenStreetMap is treated as
a service provider the "shared" answer would be No; this is a judgement and the cautious answer, Yes, is used (see "For the
owner to confirm" 1).

### 9.5 Anything else in the form

- "Data is processed ephemerally": not claimed for anything.
- Data shown on the store page will read (the Console's preview, 9 December 2026): data shared: location (approximate and
  precise), for app functionality; data collected: email address and user ids (optional); location (optional);
  app interactions, in-app search history and other user-generated content (optional); device or other IDs (required);
  data is encrypted in transit; account deletion link; privacy policy link.
- Purposes as entered: email address: App functionality, Fraud prevention, security and compliance, Account management;
  user ids: App functionality, Account management; both location types, app interactions, in-app search history and other
  user-generated content: App functionality; device or other IDs: App functionality, Fraud prevention, security and
  compliance, Account management. "Processed ephemerally" is No everywhere.

Entered in the Console as a draft on 9 December 2026 exactly as above.

Basis: **as the owner's other app: email address (optional; App functionality, Account management), device or other IDs
(required), app interactions, encrypted in transit, the account-creation wording, the deletion link; it also lists photos
and crash logs, which this app does not have. Differs: location (this app uses it), in-app search history and user-generated
content (this app has them), the Fraud-prevention purpose, no partial-deletion link, no analytics purpose (this app has no
analytics, the other has).**

## 10. Foreground service declaration (type: location)

| Field | Answer | Reason |
|---|---|---|
| Service and type | `io.github.edwh.interestingrocks.alerts.platform.ExploreService`, `foregroundServiceType="location"`; permissions FOREGROUND_SERVICE and FOREGROUND_SERVICE_LOCATION | Merged manifest (section 1). Google: declare the type, the matching permission, and "the user must also grant either the ACCESS_COARSE_LOCATION or the ACCESS_FINE_LOCATION permission" (https://support.google.com/googleplay/android-developer/answer/13392821, read 9 December 2026). |
| Which of Google's listed uses fits | The listed uses for location are "Background location updates: user-initiated location sharing", "Background location updates: navigation" and "Geofencing". None is exact: nothing is shared with anyone, it is not navigation, and no geofencing API is used. Choose **"Other"** and enter the use in words; if the form allows only the list, **Geofencing** is the nearest (areas of interest around places that trigger an alert) and the description says what is actually done. | The list is non-exhaustive: "if you do not see your use case listed, you can enter your use case manually". F7: the app compares the phone's position against places on the phone. |
| Description (plain words) | "Interesting Rocks is a map of interesting places in Britain. The person can start 'exploring': the phone then keeps checking its own position, even with the screen off, and shows a notification when they come near a place they would care about, such as a sculpture, plaque or ghost sign. It starts only when the person taps to turn it on, after an explanation and the phone's own notification and location questions. A notice stays on screen the whole time with a Stop button; the person can stop it at any moment, and it stops if they choose 'While the app is open' or Off. The position is used on the phone and is not sent to anyone. It never starts by itself after a restart: the phone shows 'tap to resume'. There is no 'allow all the time' permission." | F7; decisions I-27 and I-28; `core/text/en-GB.json` `alerts.mode.exploring_hint`. Policy: foreground location use "has been initiated as a continuation of an in-app user-initiated action" and ends when the user ends it (https://support.google.com/googleplay/android-developer/answer/9888170, read 9 December 2026). |
| Impact if the system defers it | "The alerts do not start until the person opens the app and taps again. The app shows that exploring needs attention and why." | `ExploreController.foregroundRefused` and `interrupted` show the state to the person. |
| Impact if the system interrupts it | "Alerts stop until exploring is resumed; the status card and the notice say it is paused and one tap resumes it. Nothing is lost: the places are on the phone." | `Receivers.kt`, `ExploreController.kt`. |
| Video | A link to a short video (about 60 seconds) that shows the steps. A later step records it; the link is left empty until then. | Google: "The video should demonstrate the steps the user needs to take in your app in order to trigger the feature" (13392821). |
| What the Console's form actually has (9 December 2026) | The page "Foreground service permissions" lists Location with: Background location updates (User-initiated location sharing; Navigation; Geofencing; **Other**, whose tooltip reads "Any other background location updates. For example, child location tracker.") and "Other tasks: Other". Ticking Other under Background location updates opens only a **Video link** field. "Other tasks: Other" opens a Video link and a "Describe your app's use of this permission, including why the task must start immediately and cannot be paused or restarted" box. The Save button stays disabled until a video link is entered. | So nothing could be saved on this page on 9 December: the page was left untouched. Exploring is "any other background location updates", so the later step ticks that **Other**, pastes the video link and saves. If Google asks for words, use the description above; for the "why it must start immediately and cannot be paused or restarted" question: "The person has just asked for alerts and expects the phone to watch their position from then on; if the system paused or restarted it, a place they walked past would not be announced, and the notice would disappear while they believed alerts were on; the app tells them at once when it was interrupted." |

### Shot list for the video

Record the screen of a phone with the next build installed; show no personal address, email or account. Use an unlisted
video the Console's reviewers can open. About 60 seconds, no sound needed (captions optional).

1. The map is open (icon on the home screen first, then launch). Show the app's title bar.
2. Open the menu (top left), tap **Nearby alerts**. Show its title and the three choices.
3. Tap **While I am out exploring**: read the hint line ("Keeps watching your position, even with the screen off, and sends a notification...") on screen for two seconds.
4. The explanation appears: tap **Continue**.
5. The phone's notification question appears: allow. Then the phone's location question: **While using the app**. Show both prompts.
6. The status card shows exploring is on. Pull down the notification shade: show the persistent notice with its **Stop** button.
7. Press Home and lock the screen; wake it and show the notice is still there.
8. Show a nearby alert: with a test position near a place the notification appears (name, layer, distance). Tap it and show the place card opens.
9. Pull down the shade and tap **Stop**: the notice goes away and the app shows exploring is off.
10. Restart-case caption: "After a restart the app asks 'tap to resume' and never starts by itself" (only if recorded; otherwise leave out).

## 11. Permissions and whether each needs a declaration

Checked against the merged release manifest and Google's permissions policy (https://support.google.com/googleplay/android-developer/answer/9888170, read 9 December 2026), whose list of permissions that need a Play Console declaration is: SMS and Call Log, background location, QUERY_ALL_PACKAGES, READ_MEDIA_IMAGES/VIDEO, MANAGE_EXTERNAL_STORAGE, the accessibility service, REQUEST_INSTALL_PACKAGES, Health Connect and body-sensor permissions, USE_EXACT_ALARM, USE_FULL_SCREEN_INTENT, VpnService.

| Permission | In the manifest | Needs a declaration? | Why it is there |
|---|---|---|---|
| ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION | Yes | **Yes: the Console lists a "Location permissions" declaration for ACCESS_FINE_LOCATION** (found 9 December 2026; the page says "If ACCESS_COARSE_LOCATION or location button do not fully support your app's functionality, let us know why"), filled in as the row "Location permissions declaration" of section 12. Rule: "request the minimum scope necessary (for example, coarse instead of fine, and foreground instead of background)". Google's policy page also announces that from 27 January 2027 apps targeting Android 17 (API 37) must say why the location button is not enough; the app targets 36 and the reason text already covers it. | Blue dot, "zoom to me", distance to places, nearby alerts (F7). Asked in context, after an explanation. |
| ACCESS_BACKGROUND_LOCATION | **No** (removed by `tools:node="remove"`; `check-merged-manifest.mjs` fails if it appears) | None, because it is not requested. | Alerts use a foreground service the person starts. |
| FOREGROUND_SERVICE, FOREGROUND_SERVICE_LOCATION | Yes | **Yes**: the foreground service declaration (section 10). | F7. |
| POST_NOTIFICATIONS | Yes | No. | Alerts and the exploring notice; asked after an explanation. |
| RECEIVE_BOOT_COMPLETED | Yes | No (a normal permission; not on the declaration list). | Only to show "tap to resume" after a restart; `BootReceiver` never starts the service. |
| VIBRATE | Yes | No. | The buzz of an alert. |
| INTERNET, ACCESS_NETWORK_STATE | Yes | No. | Server, tiles, data updates; reading whether there is a connection and whether it is metered. |
| USE_BIOMETRIC, USE_FINGERPRINT | Yes (merged in by `androidx.biometric` 1.1.0, a dependency of the secure-storage plugin that keeps the device token) | No. They are normal permissions and not on the list; the app shows no biometric prompt (nothing in `mobile/app` or `core/src` uses it). They could be removed from the manifest if the owner prefers fewer lines, at the cost of a patch. | Library dependency. |
| DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION | Yes (AndroidX's own signature permission) | No. | Library. |
| `<queries>` for `geo:` | Yes | No (package visibility for opening a place in a map app). | "Open in maps" hand-over. |
| Not present | CAMERA, RECORD_AUDIO, contacts, SMS, call log, storage, AD_ID, QUERY_ALL_PACKAGES, exact alarm, full-screen intent | n/a | |
| `com.google.android.gms.permission.AD_ID`; ACCESS_ADSERVICES_AD_ID, ACCESS_ADSERVICES_ATTRIBUTION, ACCESS_ADSERVICES_TOPICS | **Only in a build made with the AdMob ids** (decision I-38; merged in by Google's Mobile Ads kit; refused by `check-merged-manifest.mjs` in a release made without them) | Not on the permissions list, but AD_ID needs the **Advertising ID declaration** answered Yes first (sections 8 and 18). | Google's kit reads the advertising ID and Android's ad-services for the adverts it shows. |

Basis: **differs: the owner's other app declares camera and purchase-related things and no location service; this app's
permissions follow the table above.**

## 12. Store settings and listing

| Item | Answer | Reason |
|---|---|---|
| App name | Interesting Rocks (17 characters; Play allows 30) | Same as the website and the app. |
| App or game | App | |
| Free or paid | Free (cannot be changed to paid later without a new app) | F13: no purchases. |
| Category | **Travel and local** (the nearest to a map of places to visit; "Maps & navigation" is for navigation apps) | The app is a guide, not turn-by-turn navigation. Saved in the Console as a draft. |
| Tags (up to 5, from Google's fixed list) | **Art & design, Maps & navigation, Travel & local, Travel guide** | The Console's list has no "offline maps" or "outdoors". Pressing Apply in the tags dialog published the change at once (see section 14, item 13). |
| Location permissions declaration (Console lists it for any app with ACCESS_FINE_LOCATION) | User-facing features that need precise location: **Search nearby, Location tagging by user, Live tracking, Geofencing (area-specific actions)**. Reason (1,598 characters) as entered: the nearest-places list and distance and bearing need better than a 3 km area; nearby alerts compare the position with places at the distance the person chose, in a visible foreground service with a Stop button and no background-location permission; the map follows the person on request; a report decides whether the person was at the place (50 m accuracy within 250 m) and, only if the person says "it is actually here", attaches the GPS position of the place; coarse location and the location button cannot do these. | Section 11. Saved as a draft. |
| Contact email | `hello@interesting-rocks.org` | Catch-all forwarding works (hosting.md, 9 December). Public on the store page. **Not entered in the Console yet**: the "Store Listing contact details" dialog has only a "Save and publish" button, which publishes at once; that is outside what the preparation step may press, so the later step enters it. |
| Website | `https://interesting-rocks.org` | Live. |
| Phone number | None (optional) | |
| Countries | **Every country and region** the Console offers (177 and "Rest of world") on production and open testing, since 10 December 2026, 05:28 UTC. Until then the **United Kingdom** and **Ireland**. | The owner, 10 December: "Can you relax countries to worldwide? Not sure there's any reason not to?" (`requirements.md`, reading 29; what was entered and what Google answered: `play-release.md`). The two had been a default taken for the first release: the data covers Britain and Northern Ireland, and Ireland is the near neighbour with a visitor interest. No declaration in this file depends on the countries. |
| Default language | English (United Kingdom), en-GB | |

### Store listing words

The words are in `store/play/listing.md` (written by another agent on 9 December 2026 at 12:34, before this document
was finished; used as they are, with one correction of fact). Entered in the Console's default en-GB listing as a draft
("Save as draft"): name `Interesting Rocks` (17 of 30), short description `Land art, sculpture and odd places of
Britain on a map that works offline.` (74 of 80) and the full description (about 1,200 of 4,000 characters).

The one error of fact corrected in `listing.md`: it said "The app does not send your position anywhere". Decision I-18
says nothing the app shows may claim that nothing about position leaves the phone: a corrected position for a place that
a person chooses to give is sent to our server (F5), and online map detail asks OpenStreetMap for the tiles of the area on
screen (F8). The line now says the position stays on the phone except for that corrected position, and names the map
pictures.

Checked against the facts: about 120,000 places (F1); works offline (F1); layers, filters and search; photos and directions
on the place card; exploring alerts (F7); sign-in by emailed link with no password (F2); no account needed to look around
(F2); beta; approximate positions are marked (`core/text/en-GB.json`, `credits.places_body`); data credits (the layers'
sources in `data/layers.json`). Not claimed: trips, routes, iPhone. It does not mention the advertisement strip; the
"Contains ads" label that Google adds covers that, and a sentence could be added if the owner wants it said in the words
too. The icon (512 px) and the feature graphic (1024 x 500) were uploaded by the icon task; **2 to 8 phone screenshots
are still missing** (the listing cannot be sent without them).

Basis: **differs: this app's listing is its own words; the other app's listing is not copied.**

## 13. Records of the other app's declarations

What was read, where, and when, so the owner can see where each "as the owner's other app" mark comes from. The notes on
this machine (its memory notes, `COMPROMISES.md` entry 206 on adults-only, `reports/push-data-safety.md`, the Play scripts
in `mobile/zz-play*.mjs`) did not hold its form answers, so the Console's pages for that app were read on 9 December 2026
in a tab of its own, by moving between and expanding pages only: nothing was saved, ticked or changed there (its Data
safety form was walked through step by step to its preview and left without saving). No credential was copied.

| Declaration | What the owner's other app has (Console, 9 December 2026) | This app |
|---|---|---|
| Privacy policy | A page on its own domain | Same kind: `https://interesting-rocks.org/privacy` |
| Ads | "No, my app does not contain ads" | **Differs**: Yes |
| Sign-in details | "Yes", one set of instructions (not copied) | Differs: the store-reviewer account |
| Content ratings | Completed 4 November 2026; category "All other app types"; every authority 3+, Everyone, PEGI 3, no descriptors | Same category; **differs** in result (section 5) |
| Target audience and content | 18 and over only, "Restrict users that Google has determined to be minors" ticked | **Differs**: 13-15, 16-17, 18 and over |
| Data safety | Email address (optional), photos (shared, optional), crash logs, app interactions, device or other IDs (required); no location; account creation "Other: Emailed sign-in link (no password); an account is optional"; deletion link and a data-deletion link on its own site; encrypted in transit | Section 9 |
| Advertising ID | No | Same: No |
| Government apps | No | Same: No |
| Financial features | "My app doesn't provide any financial features" | Same |
| Health apps | "My app does not have any health features" | Same |
| Trader status | "Yes, my trader status applies", with a Terms of Service address on its site | Same answer; no terms address |
| News app | Not listed (not a news app) | Not listed |
| Store settings | Category "Books & reference"; tags Books & reference, Productivity; email on its own domain, a website, no phone number; "Advertise my app outside Google Play" left on | Category Travel and local; tags section 12; external marketing left at the default (on) |

## 14. For the owner to confirm

Where a fact could not be fixed from the code or a rule is a judgement, the more cautious answer has been taken.

1. **Location: shared with OpenStreetMap, precise and approximate (9.3, 9.4).** The cautious answer is "shared". If you
   regard OpenStreetMap's tile server as a service provider processing tiles for you, "shared" could be No; if you treat
   the zoom-14 limit as making it approximate only, one type could be dropped. Declaring both as collected and shared
   makes the store page show location shared with third parties.
2. **Online map detail is on by default (decision I-18).** Switching the default off would make the "shared" answer
   conditional on the person turning it on. It is one setting; this document declares the default.
3. **Internet address seen by Wikimedia, Geograph and postcodes.io.** Under Google's wording location inferred
   from an IP address is disclosed under approximate location; this is covered by the location rows but is a stretch of
   the definition.
4. **Email address and device id: optional or required.** Device or other IDs is required (the app registers a device for
   everyone). Email is optional (the map works without it); someone could argue the marking features are primary.
5. **The user's text to postcodes.io as "In-app search history", not shared (user-initiated exemption).** The cautious
   alternative is Yes, shared.
6. **Moderated notes becoming public.** Treated as the owner publishing content, not sharing with a third party. If
   you want to be cautious, mark "Other user-generated content" shared.
7. **Foreground service use case.** None of Google's three listed location uses fits exactly (section 10). The form's own
   "Other: any other background location updates" is the fit; it could not be saved without the video link, so it is
   the later step's. Google may still disagree.
8. **Content rating: nudity and the resulting ratings (section 5).** The literal answer to "sexual material or nudity" is
   Yes, because place photos can show nude sculpture. That produced USK 16+ and Brazil 14+ ("Nudity, Sexual content") and ESRB
   Teen, against the other app's all-3+. If you would answer "No" for statues, redo the questionnaire (about two minutes);
   a rating authority may correct it either way. Also: the "Illegal drugs" answer was reconsidered and set to No (section 5),
   and "chat moderation" was answered Yes because every note is read before anyone else sees it. The questionnaire's
   terms box (IARC Terms of Use) was ticked, since it cannot be saved without it.
9. **Target audience 13 and over.** Free map, owner's own ads, no purchases, no unmoderated chat. Google's note that 13 to 17
   "may be considered to include children in some locales" means a question about age-appropriate handling could follow; the
   ads and the data collected are modest.
10. **Trips (F18).** Not built. If built before review, the privacy notice and the location answers change.
11. **Biometric permissions.** USE_BIOMETRIC and USE_FINGERPRINT arrive from a library; no declaration needed; you may
    want them removed so the store page does not show them.
12. **The owner's contact address on the Console (developer contact).** Not part of this app's declarations; the store
    listing uses hello@interesting-rocks.org.
13. **Tags were published, not drafted.** In Store settings, pressing "Apply" in the Manage tags dialog showed "Change
    published" and the tags (Art & design, Maps & navigation, Travel & local, Travel guide) do not appear among the changes
    waiting in Publishing overview, so they went live at once. The app has no public listing yet (internal testing only), so
    little follows from it, but it was more than a draft; they can be changed in the same dialog. The category was saved as
    a draft ("Send for review in Publishing overview"); the contact-details dialog has only "Save and publish" and was not
    pressed.
14. **Ads: the other app answers "No" while its shop links are marked "Ad".** Not this app's declaration, but the owner's
    notes record the doubt; the Console's wording ("house ads ... promoting your other apps" count as ads) is on the Ads
    help page.
15. **The account deletion page and Google's wording.** Google wants the page to name the app, show the steps and say what is
    deleted or kept "and any additional retention period". It does the first three; it does not mention that backups and
    logs hold data for up to 14 days. One sentence on `/account/delete` (and the privacy notice already says it) would close
    that.
16. **Terms of Service.** The trader-status page has an optional Terms address. The site has none, so it was left empty.
17. **Offensive language.** Answered No; the places come from open data (names such as "Nigg War Memorial" are genuine
    place names) and nothing is selected for offensiveness, but old inscriptions can carry dated terms.
18. **Store listing screenshots.** The listing cannot go to review without 2 to 8 phone screenshots; none were made (no
    emulator was to be used in this step).

## 15. What must be true before the app is sent for review

1. The live privacy notice carries the current text (section 2).
2. The next build is in the Console on the testing track the owner will choose; its merged manifest was re-checked
   (section 1).
3. The foreground service video exists and its link is entered (section 10).
4. The reviewer sign-in still works (section 3; the server holds `REVIEW_EMAIL`).
5. The listing graphics are in place.
6. Before the first build made with the AdMob ids: every answer of section 18 is entered and the live privacy notice
   says what Google's kit collects (`docs/app/ads-release.md` gives the order).

## 16. Sources (all read 9 December 2026)

- Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Foreground services: https://support.google.com/googleplay/android-developer/answer/13392821
- Permissions policy: https://support.google.com/googleplay/android-developer/answer/9888170
- Prepare your app for review (privacy policy, ads, app access, target audience, content rating): https://support.google.com/googleplay/android-developer/answer/9859455
- Ads policy: https://support.google.com/googleplay/android-developer/answer/9857753
- Content rating: https://support.google.com/googleplay/android-developer/answer/9859655
- Target audience and content: https://support.google.com/googleplay/android-developer/answer/9867159
- Advertising ID: https://support.google.com/googleplay/android-developer/answer/6048248
- Financial features: https://support.google.com/googleplay/android-developer/answer/13849271
- News apps: https://support.google.com/googleplay/android-developer/answer/9949730
- Google Mobile Ads kit, Play data disclosure (section 18): https://developers.google.com/admob/android/privacy/play-data-disclosure
- AdMob, discouraged banner implementations (decision I-38): https://support.google.com/admob/answer/6275345

## 17. Completed and sent, 9 December 2026

What the release step added after the sections above, and what it found:

- **Foreground service (section 10).** "Other" under Background location updates, video link
  `https://interesting-rocks.org/media/alerts-demo.mp4` (answered 200, `video/mp4`, before it was entered). The form asked
  only for the link, accepted a link that is not on a video site, and saved. The description words in section 10 were
  not asked for.
- **Store listing (section 12).** Phone screenshots `store/play/screenshots/phone-01.png` to `phone-06.png`, in that order.
  A "Save as draft" does not count as setting up the listing; the listing's own Review step has to be saved. That step asks
  for an **AI asset declaration**. The owner's logo (then `scripts/app/brand/logo-source.jpg`, replaced the same day by
  `logo-simple-source.jpg`, which carries the same record; the icon and the feature graphic are made from it) carries a Google C2PA record whose digital source type is "trainedAlgorithmicMedia" (Google
  generative AI) and a SynthID watermark. So the answer was "Label assets as created or edited using AI", with the **app
  icon and the feature graphic** labelled. The screenshots, which show the app, were not labelled.
- **Contact details (section 12).** `hello@interesting-rocks.org` and `https://interesting-rocks.org`, no phone. They were
  published at once, because the dialog's only button is "Save and publish".
- **Open testing.** Countries United Kingdom and Ireland only (changed on 10 December to follow production, which has every country: section 12). The track's countries are now managed apart from production;
  production itself was not touched. Testers: anyone (Unlimited), with feedback to `hello@interesting-rocks.org`. The new
  track showed "This track is paused" and was resumed, a change that went with the rest.
- **Managed publishing is off**, so changes go live by themselves once approved.
- **Sent:** 14 changes: the open-testing release and its countries, track and testers settings, the store listing, the
  content rating, target audience, privacy policy, ads, data safety, health, trader status and the app category. With them
  went the declarations Google lists as "What you've told us": sign-in details, advertising ID, government, financial,
  foreground services and location permissions. The Console says: "Reviews are typically completed within seven days but
  may take longer."
- **For the owner (adds to section 14).** 19: the icon and the feature graphic are labelled as made with AI (above). If the
  logo was drawn by a person and only touched up, the label can be changed in the listing's Review step. Section 14's
  items 1 to 17 still stand; item 18 (screenshots) is done.

## 18. With Google's adverts (decision I-38), written 9 December 2026, entered in the Console the same evening for 0.3.0

Every answer that changes from the first Android build made with the AdMob ids (`IR_ADMOB_APP_ID` and
`IR_ADMOB_BANNER_ID`; `docs/app/ads-release.md`). They are entered in the Console **before** that build is uploaded,
and the live privacy notice carries the new text first. A build made without the ids keeps every answer above. The
source for what Google's kit collects is Google's own page for its Mobile Ads kit, "Prepare for Google Play's data
disclosure requirements" (https://developers.google.com/admob/android/privacy/play-data-disclosure, read 9 December
2026), which says the kit "collects and shares" four kinds of data automatically, "for advertising, analytics, and
fraud prevention purposes", all "encrypted in transit using the Transport Layer Security (TLS) protocol":
the IP address ("may be used to estimate the general location of a device"), user product interactions ("app launch,
taps, and video views"), diagnostic information (performance of the app and the kit: crash logs, launch time, hang
rate, energy use) and device and account identifiers (the Android advertising ID, the app set ID and, where there are
any, identifiers of accounts signed in on the device). Google's page does not describe its consent kit separately;
what the consent kit sends goes to the same company for the same advertising, and is covered by the rows below.

### 18.1 The answers outside the Data safety form

| Question | Before (as sent 9 December 2026) | With Google's adverts | Reason |
|---|---|---|---|
| Ads: does your app contain ads? | Yes | **Yes** (unchanged) | Section 4. |
| Advertising ID: does your app use it? | No | **Yes**: Advertising or marketing; Analytics; Fraud prevention, security and compliance | Section 8. |
| Target audience | 13-15, 16-17, 18 and over | Unchanged | Children under 13 are still not in the audience, so the Families policy (and its list of certified ad kits) does not apply. Section 6's sentence "the ads are the owner's own" no longer holds for Android; Google's consent kit and its own rules for teen audiences govern its adverts. |
| Privacy policy address | `https://interesting-rocks.org/privacy` | Unchanged; the page carries the new "Advertisements from Google" section first | Section 2. |

### 18.2 Data safety rows that change

| Data type | Before | With Google's adverts | Reason |
|---|---|---|---|
| Location: **Approximate location** | Collected, shared with OpenStreetMap, optional, App functionality | Collected; shared with **OpenStreetMap and Google**; **required**; purposes **App functionality, Advertising or marketing, Analytics, Fraud prevention, security and compliance** | Google's kit collects the IP address, from which it estimates a general location, whenever an advert is asked for; outside the regions with consent rules a person cannot use the Android app without that, so the type is required. |
| App activity: **App interactions** | Collected, not shared, optional, App functionality | Collected; **shared with Google**; **required**; purposes **App functionality, Advertising or marketing, Analytics, Fraud prevention, security and compliance** | The kit collects app launches, taps and views of its adverts. |
| App info and performance: **Crash logs** | Not collected | **Collected, shared with Google, required**; purposes **Analytics, Advertising or marketing, Fraud prevention, security and compliance** | The kit's diagnostic information includes crash logs. We still send none ourselves. |
| App info and performance: **Diagnostics** | Not collected | **Collected, shared with Google, required**; the same purposes | Launch time, hang rate and energy use, per Google's page. |
| **Device or other IDs** | Collected, not shared, required; App functionality, Account management, Fraud prevention | Collected; **shared with Google**; required; purposes add **Advertising or marketing** and **Analytics** | The kit collects the Android advertising ID and the app set ID. Our own random device id is unchanged and goes only to our server. |
| Top-level: encrypted in transit | Yes | **Yes** (unchanged) | Google: TLS for everything its kit collects. |
| Top-level: data shared with third parties | Location only | Location, app interactions, crash logs, diagnostics, device or other IDs | The rows above. |
| "Processed ephemerally" | No everywhere | No everywhere | Not claimed for anything the kit collects. |

**The form's two purpose questions.** For each row the form asks "Why is this user data collected?" and, separately,
"Why is this user data shared?". The table above gives one list per row; as entered in the Console on 9 December 2026
(about 21:55 UTC, a draft sent with release 0.3.0) the collection purposes are the table's list, and the sharing
purposes are only those of whoever the data is shared with, because a purpose ticked under "shared" says what the
third party uses it for:

| Data type | Collected for | Shared for |
|---|---|---|
| Approximate location | App functionality, Advertising or marketing, Analytics, Fraud prevention | the same four (OpenStreetMap: App functionality; Google: the other three) |
| App interactions | App functionality, Advertising or marketing, Analytics, Fraud prevention | Advertising or marketing, Analytics, Fraud prevention (Google only; our own marks are not shared) |
| Crash logs, Diagnostics | Advertising or marketing, Analytics, Fraud prevention | the same three |
| Device or other IDs | App functionality, Account management, Fraud prevention, Advertising or marketing, Analytics | Advertising or marketing, Analytics, Fraud prevention (Google's advertising ID and app set ID; our own random device id goes only to our server) |

In App info and performance only **Crash logs** and **Diagnostics** are ticked; "Other app performance data" is not,
because launch time, hang rate and energy use are what Google's own definition of Diagnostics names ("battery life,
loading time, latency, framerate, or any technical diagnostics"). The questions of step 2 (encrypted in transit,
account creation, deletion link, partial deletion) keep their section 9.2 answers.

Rows that do **not** change: precise location, email address, user IDs, in-app search history, other user-generated
content, photos, files, contacts, messages, financial info, health, web browsing (advertisers' pages open in the phone's
browser, not in the app). The kit's adverts are not personalised by anything the app gives it: no position, search,
account or place is ever handed over (`mobile/app/lib/adapters/adNetwork/phone.ts`).

### 18.3 The privacy notice, sentence by sentence

| Before | With Google's adverts |
|---|---|
| "We run no analytics and send no crash reports." | "We run no analytics of our own and send no crash reports. Google's advertising kit, in the Android app, is described under Advertisements below." |
| (no such section) | A new section, "Advertisements from Google": the Android app carries Google's advertising and consent kits, and Android starts a small part of the advertising kit when the app opens; the iPhone and iPad app has neither. Nothing is asked of the kit before the welcome screen and the offer of nearby alerts are closed; then, where the law asks for consent, Google's form asks first, and with no consent no Google advertisement is asked for. The app never gives Google the position, searches, account, email address or places. What the kit collects, as Google describes it (internet address and the rough location it gives, the advertising ID and the app set ID, interactions with the adverts, crash reports and performance), what Google uses it for, Google's own page. How to change the choice (Menu, Settings, Advertising choices) and how to reset or delete the advertising ID. The reason: to pay for running the app (legitimate interest), with consent where the law asks for it. |

The "Advertisements" section about the owner's own advertisements is unchanged.

## 19. With photos from people (decision I-29), written 10 December 2026, entered in the Console the same day for 0.4.0

To be entered in the Console with the first build that has photos (version 0.4.0), not before: until then every
answer above stands. The new answers and their reasons are the table "Google Play" in `design/photos.md`, section
13, kept there once; this section records what was entered and when. In short:

- **Data safety.** "Photos and videos, Photos": collected, not shared, optional, app functionality. "Personal info,
  Name": collected, not shared, optional, app functionality (the name a person chooses to be credited with).
  "Location, Precise" and "Other user-generated content": the answers stay, their reasons gain photos and reports
  of photos.
- **Content rating.** The follow-up questions on users' content: users can report content and can block content
  (hide a person's photos): Yes to both. Content from users is not the app's main purpose; nudity and graphic
  violence are not shared (the rules forbid them and every photo is checked by a person before it is shown).
- **Permissions.** None is new: the system camera takes the photo and the system picker chooses one, so the app
  declares neither CAMERA nor any media permission (checked in every build by `check-merged-manifest.mjs`,
  ST-PHOTO-01). No "Photo and video permissions" declaration is needed.
- **App access** (how a reviewer signs in, section 3), one sentence added: "Photos: open a place, Log a visit,
  Photos. A photo is checked by the owner before anyone else sees it. Report this photo: under any photo credited
  'via Interesting Rocks' in the photo viewer."
- **Privacy policy.** The notice at the same address gains its section "Photos you send" and is live before the
  build is sent (section 2).

Entered in the Console on 10 December 2026 for version 0.4.0 (40000), sent to Google with the release at 11:53 UTC
and approved and published at 12:11:

- **Data safety** (saved about 10:30): two rows added, nothing else changed. Photos and videos, Photos: collected, not
  shared, not processed ephemerally, optional ("Users can choose whether this data is collected"), App functionality.
  Personal info, Name: the same. The form's preview read before saving showed every other row as in sections 9 and 18.
- **Content rating** (saved 10:34): a new questionnaire with the answers of section 5 except "Does the app include the
  ability to block users or user-generated content?" Yes and "Does the app include the ability to report users or
  user-generated content?" Yes; the IARC terms box ("I agree to the Terms of Use as outlined by the International Age
  Rating Coalition (IARC).") ticked again. The summary now lists "Users or user-generated content can be blocked",
  "can be reported" and "Moderated chat". Ratings unchanged: ClassInd 14+ (Nudity, Sexual content), ESRB Teen (Diverse
  content: Discretion advised), PEGI Parental guidance, USK 16+, IARC generic 12+, Russia 12+, South Korea 12+, each
  with "Users interact"; the IARC certificate id is unchanged.
- **App access** (saved 10:41): the instructions field holds at most 500 characters and already held 437, so the sentence could not
  simply be added; the whole text was replaced (493 characters), keeping every step: "Test account. Open the menu,
  tap Sign in, type the address above, tap Email me a link: you are signed in at once, with no password, email or code.
  The server empties this account at each sign-in. Then marking visited, want-to-visit, Log a visit and My reports
  work. Nearby alerts: Menu, Nearby alerts. Photos: open a place, Log a visit, Photos. A photo is checked by the owner
  before anyone else sees it. Report this photo: under any photo credited 'via Interesting Rocks' in the photo viewer."
  The address, the empty password and the full-access certification are unchanged.
- **Permissions**: none new; the Console asked for no declaration.

## 20. With places added by people (decision I-32), written 10 December 2026: nothing to enter for 0.5.0

Version 0.5.0 (50000) lets a signed-in person add a place the map does not have (`design/new-places.md`). No answer
in the Console changes with it (that file, section 6):

- **Data safety.** What a person sends with a place (its name, its layer, a note, the day, where it is and, when it
  was put by hand, the phone's own position unless they untick that) is "Other user-generated content" and
  "Location, Precise", both declared since 9 December as collected, not shared, optional, app functionality. No row
  is added.
- **Content rating.** The answers of section 19 stand. Every place is checked by a person before anyone else sees
  it; an added place carries no name of its sender; a public place of any source takes a visit log, which is how a
  wrong one is reported.
- **Permissions.** The bundle's permissions are exactly those of 0.4.0 (compared with aapt2 before the upload); the
  Console asked for no declaration.
- **App access.** The design would add "New places: Menu, Add a place; checked on the review pages before anyone
  else sees them." The field holds at most 500 characters and holds 493 (section 19), so the sentence was NOT added.
  The test account can add a place without it (the row is in the Menu in plain sight), and its places are never
  queued for review or published. If Google asks how to reach it, shorten the sentence about photos to make room.
- **Privacy policy.** The notice at the same address gained its section "Places you add" at 16:13 UTC on 10 December
  2026, before the build was sent.

Sent to Google with the release at 16:37 UTC on 10 December 2026 and published at 16:54 on production and open
testing; the Console asked for no declaration and raised nothing (`play-release.md`).

## 21. With comments from people (decision I-47), written 10 December 2026: nothing to enter for 0.6.0

Version 0.6.0 (60000) lets a signed-in person write a comment on a place (`design/comments.md`, whose section 6 goes
through what the stores ask), and publishes the note of an added place as its description (decision I-53). No answer
in the Console changes with it:

- **Data safety.** A comment is text a person writes: "Other user-generated content", declared since 9 December as
  collected, not shared, optional, app functionality. It is shown with the name the person chose: "Personal info,
  Name", declared with photos on 10 December (section 19). The note of an added place was already "Other
  user-generated content"; that it is now published changes no answer (the form asks what is collected and shared
  with other companies, not what the app shows). No row is added.
- **Content rating.** The answers of section 19 stand: users' content can be reported (Report this comment) and
  blocked (hiding a person hides their photos and their comments), and every comment is checked by a person before
  anyone else sees it.
- **Permissions.** The bundle's permissions are exactly those of 0.5.0 (compared with aapt2 before the upload).
- **App access.** Not changed: the field is full (493 of 500 characters, section 19). "Add a comment" is on every
  place's card, and the test account's comments are never queued for review or shown.
- **Privacy policy.** The notice at the same address gained its section "Comments you write", and its words on the
  note of an added place, at 20:38 UTC on 10 December 2026, before the build was sent.

Sent to Google with the release at 21:10 UTC on 10 December 2026 and published at 21:34 on production and open
testing; the Console asked for no declaration and raised nothing (`play-release.md`).

## 22. The corrections of review 4 (decisions I-58 to I-61), written 11 December 2026: nothing to enter for 0.6.1

Version 0.6.1 (60100) carries the app's part of the corrections of review 4
(`reviews/review-4-content-from-people.md`); the server's part has been live since 01:27 UTC on 11 December 2026.
It adds no feature, no permission and no kind of data. No answer in the Console changes with it:

- **Data safety.** Nothing new is collected or shared. The name a person chose to be credited with and their
  agreement to the rules now belong to their account and not to the phone (decision I-59), so the app asks each
  person once more after the update: the same "Personal info, Name" of section 19. A chosen photo that is not a
  plain JPEG is redrawn on the phone before it is sent (decision I-61): the same photo, declared in section 19.
- **Content rating.** The answers of section 19 stand: every photo and comment is checked by a person before
  anyone else sees it, can be reported, and its writer can be blocked. What changed is on the server: an item
  already shown is hidden from everyone only while three different signed-in accounts have reported it, and never
  again once the owner has kept it (decision I-58).
- **Permissions.** The bundle's permissions are exactly those of 0.6.0 (compared with aapt2 before the upload).
- **App access.** Not changed.
- **Privacy policy.** The notice at the same address was made more exact on 11 December 2026 (live at 00:27 and
  01:27 UTC, before the build was sent). It now says: that each shown photo and comment carries a code which is
  the same for everything one account sends; what is kept for 30 days when a photo or comment is removed; that an
  added place's public id shows when it was sent, and that a place put at one's own position is published there;
  what stays hidden on a phone that two people use, and that the credit name and the agreement are each person's
  own; and what Android's backup can keep. Those words describe what the app and server already did and the
  corrections of this version; nothing new is collected.

Sent to Google with the release at 02:05 UTC on 11 December 2026 and published at 02:19 on production and open
testing; the Console asked for no declaration and raised nothing (`play-release.md`).

## 23. "Quiet when I am driving" (decisions I-55 and I-63), written 11 December 2026: nothing to enter for 0.7.0

Version 0.7.0 (70000) adds one thing: the alerts setting shown as "Quiet when I am driving" (`design/trips.md`,
section 6). After a drive, alerts wait until the person has walked a little way. The rule runs on the phone, on
the positions the alerts already use. No answer in the Console changes with it:

- **Data safety.** Nothing new is collected, shared or sent anywhere.
- **Permissions.** The bundle's permissions are exactly those of 0.6.1 (compared with aapt2 before the upload). No
  activity recognition is used or asked for (`trips.md`, D-TRIP-19).
- **Content rating, App access.** Not changed.
- **Privacy policy.** Not changed: the notice already says alerts are worked out on the phone.

Sent to Google with the release at 06:59 UTC on 11 December 2026 and published at 07:08 on production and open
testing; the Console asked for no declaration and raised nothing (`play-release.md`).

## 24. The mend of review 7, "Choose on the map" (written 11 December 2026): nothing to enter for 0.7.1

Version 0.7.1 (70100) mends one fault (`reviews/review-7-choose-on-the-map.md`): in "Choose on the map" opened from
Log a visit (from a place's card or from Which way?) and from Add a place's "Change", the map could not be moved, so a
position could be corrected only to the phone's own. Every layer under pick mode now steps aside until it closes. No
answer in the Console changes with it:

- **Data safety.** Nothing new is collected, shared or sent anywhere.
- **Permissions.** The bundle's permissions are to be exactly those of 0.7.0 (compared with aapt2 before the upload).
- **Content rating, App access, Privacy policy.** Not changed.


## 25. Photos and comments shown before they are checked (decision I-92), written 29 December 2026: what to change with the build that has it

Nothing is entered yet. These sentences given to Google stop being true once a build with post-review is public; each
is to be replaced, when that build is sent, by the text after it. History above is left as it was.

- Content rating (sections 19, 21 and 22): "every photo is checked by a person before it is shown" and "every photo
  and comment is checked by a person before anyone else sees it". Replace with: "Photos and comments are shown at once
  and checked by a person afterwards; comments with contact details come first for the owner, one report from a
  signed-in account hides an unchecked one until the owner decides, and users can report content and hide a person."
  The answers themselves (users can report: Yes; users can block: Yes) do not change.
- App access (section 19): "A photo is checked by the owner before anyone else sees it." Replace with: "A photo is
  shown at once and checked by the owner afterwards." The field stays under 500 characters (it loses 7).
- Section 21's App access note: "the test account's comments are never queued for review or shown" stays true: the
  test account is the store reviewer's, whose photos and comments are never shown.

New places, with the same decision (a second change, kept apart so that it can follow later):

- Content rating (section 20): "Every place is checked by a person before anyone else sees it". Replace with: "Every
  new place is checked by a person after it goes on the map, and a refused one is taken off at the next update."
- App access (section 20, if it was ever entered): "checked on the review pages before anyone else sees them" becomes
  "checked on the review pages after they go on the map".
