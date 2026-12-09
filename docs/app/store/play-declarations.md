# Google Play declarations for Interesting Rocks (open testing)

Written 9 December 2026 for the build after 0.1.0 (the one with sign-in, reports, the advertisement slot and the new
icon). Every answer below is a statement of fact made in the owner's company's name. Each has its reason, and each
reason names the file or the merged Android manifest that was checked. Nothing here has been sent to Google for review.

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
| F4 | Signed in, the server holds the email address, the account's devices, visited and wishlist rows (place id, day, place name, layer and the place's own position), reports and data-source suggestions, until the account is deleted. It never stores the phone's position or track, the client address, photos, analytics or an advertising id. | `docs/app/design/server.md` section 10.1 |
| F5 | A report says whether the person was at the place (`at`, `near`, `away` or `unknown`), and for `at` and `near` a distance rounded up to 25 m (at most 500 m) and the GPS accuracy rounded up to 5 m. It does not carry where the person is. A report can also carry a note (optional) and a corrected position for the place: a position chosen on the map or, if the person says "it is actually here", the phone's GPS fix, to 5 decimals (about 1 m) with its accuracy. | `docs/app/api.md` 8.0, 8.0.2; `core/text/privacy.en-GB.md` |
| F6 | Notes and moved positions are not shown to anyone until the owner has read and accepted them; once accepted they can appear on the public map and cannot be taken back. Counts and dates ("found on...") may be shown at once. | `docs/app/api.md` 8.0.1; privacy notice "Notes you write" |
| F7 | Nearby alerts: a foreground service of type `location` (`ExploreService`) that the person starts ("While I am out exploring"). It keeps watching the phone's position with the screen off, shows a notice with a Stop button the whole time, and buzzes with a notification near a place. It runs until the person stops it. There is no background-location permission and no geofencing API. After a phone restart or app update it never starts itself: it shows a "tap to resume" notice. Position is used on the phone only. | merged manifest; `mobile/plugins/ir-alerts/android/src/main/AndroidManifest.xml`; `.../platform/ExploreService.kt`, `Receivers.kt` (`BootReceiver`: "this never touches the service"); decisions I-27, I-28; `core/text/en-GB.json` `alerts.mode.exploring_hint` |
| F8 | Map pictures: when "online map detail" is on (the default, and switchable off in Settings) the map asks `tile.openstreetmap.org` for the tiles of the area on screen. While the map follows the person, or the app has just centred it on them, it asks for no tile finer than zoom 14, so the server learns the area to about 1.5 to 2.5 km across, not the spot. If the person moves the map by hand to where they are and zooms in, the tiles are street-fine. OpenStreetMap's servers also see the phone's internet address. | decision I-18; `core/src/config/resolve.ts` (`DEFAULT_TILE_URL`); `mobile/app/lib/map/MapController.ts`; privacy notice |
| F9 | Photos: when a place card opens, its photos load from Wikimedia Commons or Geograph (or, for a few, GitHub Pages), each credited. Whoever serves a photo sees the internet address and which photo. | `core/src/places/photos.ts`; privacy notice |
| F10 | Town and postcode look-ups: the typed text is sent to `api.postcodes.io` only when the person taps to look it up, never per keystroke. | `mobile/app/lib/adapters/geocoder/postcodes.ts` (header comment) |
| F11 | Data updates: the app asks our server or the data host for newer places and for what other people have said about the places on a card. It says which places, never where the person is. | privacy notice |
| F12 | Advertisements: one slot at the bottom of content screens showing an advertisement from the owner's own list (`ads.json` beside the data files: words, perhaps a small picture, a link), or a placeholder. No advertising network, no advertising identifier, no personalisation. The phone picks the advertisement from the date and time alone. Showing one sends nothing; a tap opens the advertiser's page in the phone's browser. | decision I-21; privacy notice "Advertisements"; merged manifest has no AD_ID permission and no ad SDK |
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

## 4. Advertisements

| Question | Answer | Reason |
|---|---|---|
| Does your app contain ads? | **Yes** | F12 and decision I-21: a slot on every content screen showing the owner's own advertisements or a placeholder. Google: answer Yes for "ad SDK banners or interstitials, native ads ... and house ads"; misdeclaring "can result in the suspension of your app" (https://support.google.com/googleplay/android-developer/answer/9859455, read 9 December 2026). The slot is always present, so the answer is Yes from the first build that has it, even when only the placeholder is showing. |
| Ads policy facts to be able to defend | Ads sit inside the app, are labelled "Advertisement" with the advertiser's name, are never full-screen, never cover content, are not shown on first start, permission, sign-in, account or error screens. No advertising identifier, no location used for ads. | decision I-21; Ads policy (https://support.google.com/googleplay/android-developer/answer/9857753, read 9 December 2026): ads inside the serving app, clear which app serves them, "may not request device location permissions solely for the use of ads". The location permissions are requested for the map and alerts only. |

Basis: **as the owner's other app: both contain ads and both answer Yes.** (The owner's other app marks outbound
shop links "Ad"; its form was read in step 3.) Differs only in kind: this app's ads come from the owner's own list, not a network.

## 5. Content rating (IARC questionnaire)

Email address for the rating authority: `hello@interesting-rocks.org`. Google's rules (https://support.google.com/googleplay/android-developer/answer/9859655,
read 9 December 2026): answer accurately; "Misrepresentation of your app's content may result in its removal or
suspension"; ads "must be appropriate for your app's content rating"; the rating shown may differ from the calculated one.
The questionnaire's exact wording is only visible in the Console; the answers below are by topic and are re-checked
against the wording on the day (section 13 records it).

| Topic as the questionnaire puts it | Answer | Reason |
|---|---|---|
| Category | Utility, productivity, communication or other (a map and directory; not a game, not social, not news) | F1, F13. |
| Violence (cartoon, fantasy, realistic, graphic; blood; against people or animals) | No | The app shows places, names, short facts and credited photos of sculpture, plaques, buildings, caves and similar. A war memorial is a monument, not a depiction. |
| Sexuality or nudity | No | Same. |
| Profanity or crude humour | No | Same. Notes are read by the owner before anyone else sees them (F6). |
| Controlled substances (drugs, alcohol, tobacco) | No | Pubs, if any appear, are places only; the app promotes none. |
| Gambling or simulated gambling; contests | No | None. |
| Does the app allow users to communicate with each other, or share content with other users? | Communicate: **No**. Share user-provided content: **Yes, limited and moderated**: people send reports and short notes; only counts and dates are shown to others at once; a note or a moved position is shown only after the owner has read and accepted it. | F6; `docs/app/requirements.md` REQ-10. |
| Does the app share the user's current physical location with other users? | **No** | The phone's position is not shown to other users; a report carries a band and a rounded distance to the place, and a corrected position of the place, chosen by the person (F5). Nothing is published about where a person is. |
| Digital purchases | No | No purchases, no subscriptions (F13). |
| Unrestricted web access or a browser | No | No in-app browser; links open in the phone's own browser (F12, `mobile/package.json`). |
| Contains ads | Yes (if asked) | Section 4. Appropriate for all ages: the owner chooses each advertisement. |
| Other: news content, user-generated content that is not moderated | No | Not a news app (section 7); user content is moderated before it becomes public. |

Expected outcome: a low rating (for everyone or 3+, with the interactive elements "users interact" not applying and
"shares user-provided content" at most noted). If ratings are issued at the end of the questionnaire they are recorded
in the notes next to this file's Console record, not guessed here.

Basis: **as the owner's other app wherever the facts match (no violence, sexual content, language, substances,
gambling); differs: this app has ads, moderated user notes and location use, and no camera, purchases or subscriptions.**

## 6. Target audience and content

| Question | Answer | Reason |
|---|---|---|
| Target age groups | 13-15, 16-17 and 18 and over. Not 12 and under. | F16. Google lists six groups; the first three "are considered to include children in most locales" and the next two "may be considered to include children in some locales" (https://support.google.com/googleplay/android-developer/answer/9867159, read 9 December 2026). The app is for people 13 and over; the privacy notice says so. |
| Does the app appeal to children (e.g. cartoon characters, childish graphics) | No | The icon is a photographic-style logo of rocks and a magnifying glass; the listing text and graphics are written for adults and families who walk; nothing is aimed at under-13s. |
| Does it need to follow the Families policy? | No, because children under 13 are not in the audience. | Google: Families policy applies to apps that "include children in their target audience". 13 to 17 may count as children in some locales: the ads are the owner's own, chosen without personal data, so the Families ad rules are met in substance anyway. |
| Restrict minor access (for 18+ only apps) | Not used | The app is open to 13 and over; the option is for 18+ apps. |

Basis: **differs: the owner's other app targets 18 and over only and restricts minor access; this app is for 13 and over
because it is a free map with no purchases and no unmoderated contact between users.**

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

Basis: **as the owner's other app** for news, health, financial and government (none apply to either).

## 8. Advertising ID

| Question | Answer | Reason |
|---|---|---|
| Does your app use advertising ID? | **No** | The merged release manifest has no `com.google.android.gms.permission.AD_ID` (checked 9 December 2026: the file lists every `uses-permission`; none is AD_ID, and no ad SDK that would add it is in `mobile/package.json` or the Gradle dependencies). Google: the permission is needed when targeting Android 13 or above to use the ID, and an SDK such as the Google Mobile Ads SDK adds it by merging (https://support.google.com/googleplay/android-developer/answer/6048248, read 9 December 2026). The owner's own advertisements use nothing about the person (F12). If an advertising network is added later (decision I-21), this answer and the manifest change together. |

Basis: **as the owner's other app** if its form answers No (read in step 3); the facts behind the question are the same.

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
data host, and our own mail server (Postfix on the same host) are first party or service providers. OpenStreetMap's
tile servers, Wikimedia Commons, Geograph, GitHub Pages (a few photos) and postcodes.io are third parties.

### 9.2 Top-level questions

| Question | Answer | Reason |
|---|---|---|
| Does your app collect or share any of the required user data types? | Yes | Below. |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | F14: release builds forbid cleartext; every host named above is reached over HTTPS. |
| Do you provide a way for users to request that their data is deleted? | **Yes** | F15. In the app (Menu, Account, delete) and at `https://interesting-rocks.org/account/delete` (a web page that needs no app: an emailed link confirms). The Console also asks for a web link for deletion: that address. |
| Independent security review / Families policy commitment | No | None done; not a Families app. |

### 9.3 Data types

| Data type | Collected | Shared | Required or optional | Purposes | Reason |
|---|---|---|---|---|---|
| **Location: Precise location** | **Yes** | **Yes**, with OpenStreetMap's tile servers (see 9.4) | **Optional** | App functionality | Our server receives, only in a report the person chooses to send, (a) the band and the rounded distance and accuracy from the place, which pins the person within 500 m of a known place (an area under 3 km^2), and (b) a corrected position the person proposes, which can be the phone's GPS fix to about 1 m (F5). When online map detail is on, tile requests reveal the area on screen to OpenStreetMap (F8). Optional: reports are never required and every user can switch online map detail off in Settings and use the app. |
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
| The phone's position | Never as such. | Nobody. | Used on the phone for the blue dot, distance and bearing, and nearby alerts (F7). |
| A report's presence band, rounded distance (25 m steps, max 500 m) and accuracy | Only when the person signs in and sends a report. | Our server. | They were within 500 m of that place, on that day. Not where in the circle. |
| A corrected position of a place | Only if the person chooses to give one (on the map or "it is actually here" from the GPS fix). | Our server. | If from GPS, where the person stood to about 1 m; if from a map tap, a place they chose. Reviewed by the owner and shown only when accepted, as the place's position, not as a person's. |
| Map tiles for the area on screen | When online map detail is on (default) and the map is shown with a connection. | `tile.openstreetmap.org`. | The area on screen. While the map follows the person or the app centred it on them: no finer than zoom 14 (squares about 1.5 to 2.5 km across). If the person pans to where they are and zooms in: street-fine. Plus the internet address. With the setting off, nothing. |
| Typed town or postcode | When the person taps to look it up. | `api.postcodes.io`. | The text typed, which may be where they are or are going. |
| Photos | When a place card opens, online. | Wikimedia, Geograph, GitHub Pages. | Which photo (so which place the person is looking at) plus the internet address. |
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
- Data shown on the store page will read: location (precise, approximate) shared with third parties; data collected: location,
  email, user ids, device ids, app activity.

Basis: **differs: the form differs in content because this app uses location and a foreground service and shows ads,
and has no camera, purchases or subscriptions.** The mechanics where the facts are the same follow the owner's other app:
email address, device or other IDs collected, optional where the user has the choice, encrypted in transit, deletion
asked for in the app and on the website (read in step 3; section 13).

## 10. Foreground service declaration (type: location)

| Field | Answer | Reason |
|---|---|---|
| Service and type | `io.github.edwh.interestingrocks.alerts.platform.ExploreService`, `foregroundServiceType="location"`; permissions FOREGROUND_SERVICE and FOREGROUND_SERVICE_LOCATION | Merged manifest (section 1). Google: declare the type, the matching permission, and "the user must also grant either the ACCESS_COARSE_LOCATION or the ACCESS_FINE_LOCATION permission" (https://support.google.com/googleplay/android-developer/answer/13392821, read 9 December 2026). |
| Which of Google's listed uses fits | The listed uses for location are "Background location updates: user-initiated location sharing", "Background location updates: navigation" and "Geofencing". None is exact: nothing is shared with anyone, it is not navigation, and no geofencing API is used. Choose **"Other"** and enter the use in words; if the form allows only the list, **Geofencing** is the nearest (areas of interest around places that trigger an alert) and the description says what is actually done. | The list is non-exhaustive: "if you do not see your use case listed, you can enter your use case manually". F7: the app compares the phone's position against places on the phone. |
| Description (plain words) | "Interesting Rocks is a map of interesting places in Britain. The person can start 'exploring': the phone then keeps checking its own position, even with the screen off, and shows a notification when they come near a place they would care about, such as a sculpture, plaque or ghost sign. It starts only when the person taps to turn it on, after an explanation and the phone's own notification and location questions. A notice stays on screen the whole time with a Stop button; the person can stop it at any moment, and it stops if they choose 'While the app is open' or Off. The position is used on the phone and is not sent to anyone. It never starts by itself after a restart: the phone shows 'tap to resume'. There is no 'allow all the time' permission." | F7; decisions I-27 and I-28; `core/text/en-GB.json` `alerts.mode.exploring_hint`. Policy: foreground location use "has been initiated as a continuation of an in-app user-initiated action" and ends when the user ends it (https://support.google.com/googleplay/android-developer/answer/9888170, read 9 December 2026). |
| Impact if the system defers it | "The alerts do not start until the person opens the app and taps again. The app shows that exploring needs attention and why." | `ExploreController.foregroundRefused` and `interrupted` show the state to the person. |
| Impact if the system interrupts it | "Alerts stop until exploring is resumed; the status card and the notice say it is paused and one tap resumes it. Nothing is lost: the places are on the phone." | `Receivers.kt`, `ExploreController.kt`. |
| Video | A link to a short video (about 60 seconds) that shows the steps. A later step records it; the link is left empty until then. | Google: "The video should demonstrate the steps the user needs to take in your app in order to trigger the feature" (13392821). |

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
| ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION | Yes | No form today. Rule: "request the minimum scope necessary (for example, coarse instead of fine, and foreground instead of background)". Fine location is used for distance and bearing and the walking alerts. **Watch**: an announced change from 27 January 2027 (apps targeting Android 17, API 37) asks for a declaration to justify fine over coarse; the app targets 36. | Blue dot, "zoom to me", distance to places, nearby alerts (F7). Asked in context, after an explanation. |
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

Basis: **differs: the owner's other app declares camera and purchase-related things and no location service; this app's
permissions follow the table above.**

## 12. Store settings and listing

| Item | Answer | Reason |
|---|---|---|
| App name | Interesting Rocks (17 characters; Play allows 30) | Same as the website and the app. |
| App or game | App | |
| Free or paid | Free (cannot be changed to paid later without a new app) | F13: no purchases. |
| Category | **Travel and Local** (the nearest to a map of places to visit; Maps and Navigation is for navigation apps) | The app is a guide, not turn-by-turn navigation. |
| Tags (up to 5, chosen from Google's list in the Console) | Travel guides, Maps, Offline maps, Outdoors, Art or the nearest of Google's list for each | The Console offers a fixed list; choose from it. |
| Contact email | `hello@interesting-rocks.org` | Catch-all forwarding works (hosting.md, 9 December). Public on the store page. |
| Website | `https://interesting-rocks.org` | Live. |
| Phone number | None (optional) | |
| Countries for testing | **United Kingdom** and **Ireland** to begin with | The data covers Britain and Northern Ireland; the privacy notice and the map are written for that area; Ireland is the near neighbour with a visitor interest. Not chosen on a track in this step. |
| Default language | English (United Kingdom), en-GB | |

### Store listing words (nothing else had been written; no `store/play/listing.md` existed on 9 December 2026)

Title (17 of 30): `Interesting Rocks`

Short description (78 of 80): `Offline map of sculpture, land art, ghost signs and odd places across Britain.`

Full description (limit 4,000):

> Interesting Rocks is a map of the odd, old and beautiful things scattered across Britain and Northern Ireland, more
> than 100,000 of them: public sculpture and land art (including Andy Goldsworthy and Antony Gormley), stone circles and
> standing stones, holy wells, caves and show mines, follies, ghost signs, plaques, milestones, notable trees, museums,
> listed buildings, war memorials and writers' places.
>
> The whole map is kept on your phone, so it works with no signal, on a hill or in a lane. Open it, zoom, filter the
> layers you care about, search, and tap a place for what it is, where it is, where the facts came from, when it was
> last seen, and credited photos when you are online. Directions and distance to a place work from your phone's position.
>
> Look around with no account. A free account (you sign in with a link we email you; no password) lets you mark places
> visited, keep a list of places you want to visit, and log a visit: found it, could not find it, it has moved, it is in
> poor condition. Your notes are read by the person who looks after the map before anyone else sees them.
>
> Nearby alerts are optional: turn on "While I am out exploring" and the phone buzzes when you come near a place you might
> like. Your position is used on the phone only; a notice stays on screen while it is on, with a Stop button. There is no
> "allow all the time" permission.
>
> Online map detail (on by default) fetches map pictures from OpenStreetMap for the area you are looking at; switch it off
> in Settings if you prefer. The app has no analytics and sends no crash reports.
>
> The app shows advertisements in a strip at the bottom: from the owner's own list, with nothing taken from you to choose
> them.
>
> This is a beta. Tell us what is wrong at hello@interesting-rocks.org. Map data comes from OpenStreetMap contributors,
> Wikidata, Wikimedia Commons, Geograph, Open Plaques, Historic England, Historic Environment Scotland, Cadw and other
> open sources, each credited in the app. For people 13 and over.

Accuracy of each claim: the layer list from `data/layers.json` (119,573 places in 18 layers); the offline map F1; the free
account and the marks F2; the reports F5 and F6; the alerts F7; online map detail F8; no analytics F13; advertisements
F12; age F16. The data-source list is the app's credits screen: `core/src/credits/credits.ts` (check it against this list before sending).
Not claimed: trips, routes, iPhone. The graphics (icon 512 px, feature graphic 1024 x 500, screenshots) are separate
and are the store-listing agent's work.

Basis: **differs: this app's listing is its own words; the other app's listing is not copied.**

## 13. Records of the other app's declarations

Filled in during step 3 (the Console's read-only pages for it), and kept here so the owner can see where each "as the
owner's other app" mark comes from. Where the notes on this machine already settled it, that is stated; the notes
(its memory notes, `COMPROMISES.md` entry 206, `reports/push-data-safety.md`) did not hold its form answers, which is why
the Console was read.

(See the table at the end of this file once step 3 has been done.)

## 14. For the owner to confirm

Where a fact could not be fixed from the code or a rule is a judgement, the more cautious answer has been taken.

1. **Location: shared with OpenStreetMap, precise and approximate (9.3, 9.4).** The cautious answer is "shared". If you
   regard OpenStreetMap's tile server as a service provider processing tiles for you, "shared" could be No; if you treat
   the zoom-14 limit as making it approximate only, one type could be dropped. Declaring both as collected and shared
   makes the store page show location shared with third parties.
2. **Online map detail is on by default (decision I-18).** Switching the default off would make the "shared" answer
   conditional on the person turning it on. It is one setting; this document declares the default.
3. **Internet address seen by Wikimedia, Geograph, GitHub Pages and postcodes.io.** Under Google's wording location inferred
   from an IP address is disclosed under approximate location; this is covered by the location rows but is a stretch of
   the definition.
4. **Email address and device id: optional or required.** Device or other IDs is required (the app registers a device for
   everyone). Email is optional (the map works without it); someone could argue the marking features are primary.
5. **The user's text to postcodes.io as "In-app search history", not shared (user-initiated exemption).** The cautious
   alternative is Yes, shared.
6. **Moderated notes becoming public.** Treated as the owner publishing content, not sharing with a third party. If
   you want to be cautious, mark "Other user-generated content" shared.
7. **Foreground service use case.** None of Google's three listed location uses fits exactly (section 10). "Other" with the
   description was chosen; Google may ask for the video and may still disagree.
8. **Content rating category.** Chosen as Utility. The result is a rating authority's call.
9. **Target audience 13 and over.** Free map, owner's own ads, no purchases, no unmoderated chat. Google's note that 13 to 17
   "may be considered to include children in some locales" means a question about age-appropriate handling could follow; the
   ads and the data collected are modest.
10. **Trips (F18).** Not built. If built before review, the privacy notice and the location answers change.
11. **Biometric permissions.** USE_BIOMETRIC and USE_FINGERPRINT arrive from a library; no declaration needed; you may
    want them removed so the store page does not show them.
12. **The owner's contact address on the Console (developer contact).** Not part of this app's declarations; the store
    listing uses hello@interesting-rocks.org.

## 15. What must be true before the app is sent for review

1. The live privacy notice carries the current text (section 2).
2. The next build is in the Console on the testing track the owner will choose; its merged manifest was re-checked
   (section 1).
3. The foreground service video exists and its link is entered (section 10).
4. The reviewer sign-in still works (section 3; the server holds `REVIEW_EMAIL`).
5. The listing graphics are in place.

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
