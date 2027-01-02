# App Store Connect answers for Interesting Rocks (iPhone and iPad)

Written 9 December 2026 for the first App Store version of the universal iPhone and iPad app (bundle id
`io.github.edwh.interestingrocks`, primary language English (U.K.)). It gives every question App Store Connect asks
before a version can be submitted, the answer entered and the reason, in the manner of `play-declarations.md`. Every
answer is a statement of fact made in the name of the owner's company. Section 11 says what was entered on the day and
what was read back; section 12 lists the judgement calls for the owner.

**The build these answers describe** is the one that will be submitted: the app as on `places-app` (0.2.x) plus the
adverts of decision I-38 brought to the iPhone and iPad (branch `ads-admob`, finished for Android; the iPhone part is the
lead session's work in progress on 9 December): Google AdMob banners in the slot at the bottom of the screen, shown only
after Google's consent step, **no tracking permission asked** (no `NSUserTrackingUsageDescription`, no App Tracking
Transparency prompt), and the kit kept from taking the phone's position. If the submitted build differs from that
(no adverts, or Apple's tracking question asked), sections 7 and 9 change before submission.

## 1. The facts every answer rests on

The facts of `play-declarations.md` section 1 hold for the iPhone and iPad app except where this table says otherwise.
Checked 9 December 2026 against the code on `places-app`, `mobile/ios/App/App/Info.plist`, `core/text/privacy.en-GB.md`,
decisions I-22, I-25, I-31, I-37 and I-38.

| # | Fact | Where it is checked |
|---|---|---|
| A1 | The same map and data as on Android: about 120,000 places (119,573 in 18 layers, data revision 3) in Britain and Northern Ireland, kept on the device, usable with no signal (F1). | `data/layers.json`; `build/app-data` manifest |
| A2 | Looking around needs no account; marking visited, the want-to-visit list and Log a visit need a free account by emailed link, no password (F2, I-25). | decision I-25 |
| A3 | First start registers an anonymous device with our server: a random device id, the platform, the app version, the model (F3). | `core/src/auth/device.ts` |
| A4 | Signed in, our server holds the email address, the account's devices, visited and wishlist rows, reports with their optional phone position (about 1 m) and notes, until the account is deleted (F4, F5, I-31). | `docs/app/design/server.md` 10.1 |
| A5 | Notes and moved positions are read by the owner before anyone else sees them; accepted ones can become public (F6). | `docs/app/api.md` 8.0.1 |
| A6 | **Nearby alerts on iPhone and iPad work only while the app is open**: the browser engine's while-open mode with the phone's position plugin and a buzz; no background location, no region monitoring, no notifications of our own. The "While I am out exploring" choice says "On iPhone, alerts with the app closed come in a later version." | `mobile/app/lib/adapters/alerts/ios.ts`; decision I-22; `core/text/en-GB.json` `alerts.mode.unavailable_ios` |
| A7 | Location permission: "when in use" only. `Info.plist` also carries `NSLocationAlwaysAndWhenInUseUsageDescription` because Apple asks for it whenever code can reach the "always" API (ITMS-90683); the app never asks for "always". | `Info.plist`; `docs/app/ios-release.md` |
| A8 | Map pictures from `tile.openstreetmap.org` when online map detail is on, held to zoom 14 while the map follows the person (F8); photos from Wikimedia Commons, Geograph and, for a few, our own website (GitHub Pages until 19 Dec 2026) (F9); town and postcode look-ups to postcodes.io on a tap (F10); data updates name places, never where the person is (F11). | privacy notice |
| A9 | **Adverts**: Google AdMob banners in the slot at the bottom of content screens (Google Mobile Ads kit and Google's consent kit, the User Messaging Platform); Google's consent form first where the law asks (the UK and the EEA); no advert is asked for before the Welcome sheet and the offer of alerts are done; "Advertising choices" in Settings when Google says the person must be able to change the choice; when Google's adverts may not be shown, the slot shows the owner's own advertisements or the placeholder "Advertisements help keep Interesting Rocks free." No tracking permission is asked, so iOS gives the kit no advertising identifier (IDFA); the app hands the kit nothing about the person (no position, search, account or place). | decision I-38 (branch `ads-admob`); the lead session's iPhone adverts work |
| A10 | What the kit collects by itself, per Google's iOS page (https://developers.google.com/admob/ios/privacy/data-disclosure, "as of 13.12.0", page last updated 8 December 2026, read 9 December 2026): "Non-user related crash logs"; "User-associated performance data such as app launch time, hang rate, or energy usage"; "A Device ID, such as the device's advertising identifier or other app- or developer-bounded device identifiers, which may be used for the purpose of third-party advertising and analytics"; "Advertising data, such as advertisements the user has seen"; "Coarse location, including location derived from IP address or collected from the Approximate Location Services API, if allowed by users"; "Other user product interactions like app launch taps, and interaction information, like video views". The kit's own privacy manifest (`PrivacyInfo.xcprivacy` in Google's `googlemobileadsios-spm-13.11.0.zip`, the version `@capacitor-community/admob` 8.5.1 pins, read 9 December 2026) marks: Device ID linked and **tracking**; coarse location, advertising data and product interaction linked, not tracking; crash data, performance data and other diagnostic data not linked, not tracking; purposes third-party advertising, developer's advertising and analytics (crash data: analytics only). | Google's page and manifest as quoted |
| A11 | No analytics of our own, no crash reporting of our own, no camera, microphone, contacts, photos library, purchases or subscriptions, no in-app browser (links open Safari) (F13). | `mobile/package.json`; `Info.plist` has no camera, microphone, photo or contacts key |
| A12 | Everything leaves the device over HTTPS. `ITSAppUsesNonExemptEncryption` is `false` in `Info.plist`: the app uses only the encryption built into iOS for HTTPS. | `Info.plist` |
| A13 | Deleting an account: in the app (Menu, Account) or at https://interesting-rocks.org/account/delete (F15). For people 13 and over (F16). | privacy notice |

## 2. App information (shared by every version)

| Question | Answer | Reason |
|---|---|---|
| Name (30 characters) | **Interesting Rocks** (17) | The app's name on the website and on Google Play. Fixed when the record was made. |
| Subtitle (30 characters) | **Offline map of curious Britain** (30) | Says what it is and the one thing that sets it apart (A1). No superlative. |
| Primary category | **Travel** | A guide to places to visit; the Play category is Travel and local. |
| Secondary category | **Navigation** | An offline map with directions and "Which way?"; Apple's Navigation is "apps that help a user get to a physical location". Reference was the other candidate (section 12). |
| Privacy policy address | **https://interesting-rocks.org/privacy** | Served by our server from `core/text/privacy.en-GB.md`; the same address the app shows. |
| Privacy choices address | Left empty | Optional. The consent choice is made in the app (Settings, Advertising choices). |
| Content rights: does the app contain, show or access third-party content? | **Yes, it contains, shows or accesses third-party content, and I have the necessary rights to use it** (API value `USES_THIRD_PARTY_CONTENT`) | Places from Wikidata (CC0), OpenStreetMap (ODbL), open government lists; photos from Wikimedia Commons and Geograph under CC BY, CC BY-SA, CC0 or public domain; each credited on its place and on the credits page; sources whose terms forbid reuse are not used (`docs/app/research` usage-rights rules). |
| Age rating | Section 4 | |
| Made for kids | No (`isOrEverWasMadeForKids` false, set when the record was made) | For 13 and over (A13). |

## 3. The version (0.3.0, submitted for review on 9 December 2026, approved and released on 10 December)

| Question | Answer | Reason |
|---|---|---|
| Promotional text (170) | "Land art, sculpture, standing stones, holy wells, follies and plaques: about 120,000 places across Britain on a map that works with no signal." (142) | Can be changed without a new version. |
| Description (4,000) | Below | True of the iPhone and iPad app as it will ship: no Android, Google Play, beta or testing; alerts only while the app is open (A6); the adverts (A9); sources in the closing line; no superlatives. |
| Keywords (100, comma separated) | `offline map,land art,sculpture,standing stones,stone circle,holy well,folly,plaque,ghost sign,walks` (98) | No word of the name ("interesting", "rocks"): Apple indexes the name already. Singular forms; Apple matches plurals. |
| Support address | **https://interesting-rocks.org/support/** | The page added for this (`site/app/pages/support.vue`): the contact address, deleting an account, the privacy notice, where the places come from. It must be deployed before submission. |
| Marketing address | **https://interesting-rocks.org** | The website. |
| Copyright | **2026 Hibbert IT Services Limited** | The company that publishes the app; the form the owner's other app uses. |
| What's new | Not asked for a first version. | |
| Version string | **0.3.0** (set 9 December 2026; App Store Connect had made it 1.0) | The build's version. |
| Build | **0.3.0 (30000.208)**, built with Google's adverts by Xcode 26.6 (iOS 26.5 SDK) | 30000.202, built by the pre-release Xcode 27.3, was refused for the App Store ("Build SDK build is not yet supported."; `docs/app/ios-release.md`). |
| Export compliance | Answered by the build: `ITSAppUsesNonExemptEncryption` = false (A12), so App Store Connect asks nothing. | |
| Release | **Automatically release this version** after approval (`releaseType` AFTER_APPROVAL); no phased release. | The owner's instruction: "Get ad serving releases into prod". |
| Sign-in required for review | Yes, a demo account (section 5) | Marking and logging need an account (A2). |

### Description as entered

```
Interesting Rocks is a map of about 120,000 interesting places across Britain and Northern Ireland: land art and sculpture, standing stones and stone circles, holy wells, follies, caves, ghost signs, plaques, war memorials, listed buildings, museums and more.

The places are kept on your iPhone or iPad, so the map works where there is no signal, on a hillside or a coast path.

- Layers and filters show the kinds of place you want, near you or anywhere on the map.
- Tap a place for its photographs, what it is, whether you can get in, and directions.
- Places near: type a town or postcode, or use your location, and see what is within a few miles, nearest first.
- Nearby alerts: while the app is open, your device buzzes when you come near a place of the kinds you have chosen.
- With a free account (a link sent to your email address, no password) you can mark places as visited, keep a list of places to visit and log a visit. You do not need an account to look around.

Your position stays on your device. The app sends it only with a report of a visit that you write, and you can leave it out. With online map detail on, OpenStreetMap is asked for the map pictures of the area you are looking at; you can switch it off in Settings.

The app is free. A strip at the bottom of the screen shows advertisements. Where the law asks, Google's form asks for your choice before any advertisement is shown, and you can change it later in Settings. The app does not ask to track you.

Some places are only approximately positioned, and those are marked.

Place data: Wikidata (CC0), OpenStreetMap contributors (ODbL) and open government lists. Photos: Wikimedia Commons and Geograph, each credited on its place. Map: © OpenStreetMap contributors.
```

Checked against the facts: about 120,000 places (A1); offline (A1); layers, filters, card with photos, access and
directions; Places near with "My location"; alerts only while open (A6); account by emailed link, optional (A2);
position only in a report, can be left out (I-31; privacy notice); online map detail (A8); adverts and Google's form
(A9); approximate positions are marked (`credits.places_body`); data credits (`data/layers.json`). Not claimed: trips,
routes, alerts with the app closed, Android. The sentence "you can change it later in Settings" holds where Google says
the choice must be changeable, which it does in the UK and Ireland (I-38).

## 4. Age rating

Apple's questionnaire (the 2025 form, as the API's `ageRatingDeclarations` fields have it). The judgement calls of the
Play questionnaire (`play-declarations.md` section 5) are made the same way where the facts are the same.

| Question (API field) | Answer | Reason |
|---|---|---|
| Parental controls (`parentalControls`) | No | None in the app. |
| Age assurance (`ageAssurance`) | No | The app does not check age; the notice says 13 and over. |
| Unrestricted web access (`unrestrictedWebAccess`) | **No** | No in-app browser; links open Safari, outside the app (A11). |
| User-generated content (`userGeneratedContent`) | **Yes** | Notes can become public on the map after the owner has read and accepted them (A5); Play answered "users interact" the same way. |
| Messaging and chat (`messagingAndChat`) | No | People cannot write to each other. |
| Advertising (`advertising`) | **Yes** | A9. |
| Social media (`socialMedia`, `socialMediaAgeRestricted`) | No | Not a social network. |
| Dating and relationships (`datingAndRelationships`) | No | |
| Shared location (`sharedLocation`) | No | A person's position is never shown to other people: the fix in a report is seen only by the owner (I-31). |
| Health or wellness topics (`healthOrWellnessTopics`) | No | |
| Medical or treatment information (`medicalOrTreatmentInformation`) | None | |
| Gambling (`gambling`), simulated gambling (`gamblingSimulated`), contests (`contests`), loot boxes (`lootBox`) | No / None / None / No | Nothing is sold, won or drawn. |
| Cartoon or fantasy violence (`violenceCartoonOrFantasy`) | None | |
| Realistic violence (`violenceRealistic`) | None | A war memorial is a monument, not a depiction of violence (Play: No). |
| Prolonged graphic or sadistic realistic violence (`violenceRealisticProlongedGraphicOrSadistic`) | None | |
| Guns or other weapons (`gunsOrOtherWeapons`) | **Infrequent or mild** (cautious) | Photos of war memorials and of forts can show soldiers' statues with rifles, swords and cannon. Not depicted in use. The Play form had no such question. |
| Horror or fear themes (`horrorOrFearThemes`) | None | |
| Mature or suggestive themes (`matureOrSuggestiveThemes`) | None | |
| Profanity or crude humour (`profanityOrCrudeHumor`) | None | Play: No (place names from open data; nothing chosen for offence). |
| Alcohol, tobacco or drug use or references (`alcoholTobaccoOrDrugUseOrReferences`) | **Infrequent or mild** (cautious) | Apple's question includes alcohol and tobacco, unlike Play's ("illegal or recreational drugs", answered No): historic ghost signs advertise beer and tobacco, and some listed buildings are inns and breweries. |
| Sexual content or nudity (`sexualContentOrNudity`) | **Infrequent or mild** | The literal truth, as on Play: photos of public sculpture can show nude figures (for example Antony Gormley's figures). |
| Graphic sexual content and nudity (`sexualContentGraphicAndNudity`) | None | |
| Kids age band | Not set | Not a Kids category app. |
| Age rating override | None | The calculated rating fits the notice's 13 and over. |

Result, as App Store Connect calculated it on 9 December 2026 (App Information, Age Ratings): **13+** in 172 countries
or regions (the United Kingdom and Ireland among them), 12+ in Vietnam and in the Republic of Korea, A14 in Brazil
(the API: `appStoreAgeRating` TWELVE_PLUS, `brazilAgeRatingV2` SELF_RATED_FOURTEEN); on systems earlier than version 26,
"Global rating of 12+ with regional exceptions". That fits the notice's 13 and over and Play's Teen and PEGI parental
guidance.

## 5. App Review information

| Field | Answer | Reason |
|---|---|---|
| Contact first name, last name, phone, email | The firm's contact, copied through the API from this app's TestFlight review details (never printed or stored in the repository). | The same contact person Apple already has for TestFlight. |
| Sign-in required | Yes | A2. |
| User name | The server's store-reviewer address (`REVIEW_EMAIL`, read on the server; kept out of the repository and the private notes) | `docs/app/design/server.md` S-35: signs in at once with no mail, emptied at each sign-in. |
| Password | A placeholder (`none-needed`), as for TestFlight | The form asks for one; there is none. |
| Notes | The TestFlight notes plus one sentence on the adverts (below) | |
| Attachment | None | |

Notes as entered for 0.13.0 on 28 December 2026 (3,428 characters; Apple takes 4,000):

```
Interesting Rocks is a map of about 245,000 interesting places in Britain that works offline. No account is needed for the map, search, filters or nearby alerts.
SIGNING IN: open the menu (top left), choose Sign in, type the demo address given as the user name, and tap "Email me a link". You are signed in at once: no email is sent and there is no password or code (the password field here is a placeholder). It is a test account that the server empties at each sign-in.
LOCATION: asked for while in use, to show where you are on the map and to buzz when you are near a place while the app is open.
ADVERTS: after the welcome screen and the offer of nearby alerts, Google's consent form appears in the UK and the EEA before any advert is requested; the banner then shows in the strip at the bottom of the map. The app does not ask to track (no App Tracking Transparency prompt, so no advertising identifier is used). Menu, Settings, Advertising choices reopens Google's form. Until Google has approved the app's advertising account, and outside the UK and the EEA, no advert is requested and the strip shows only the app's own line "Advertisements help keep Interesting Rocks free."
VISITS, PHOTOS, COMMENTS: signed in, open a place and tap Mark as visited. On the next screen tap Take a photo or Choose from your phone, and type a comment; the first time, the app shows its terms and asks for a name to credit. The place then has Edit my visit and Share. The owner checks every photo and comment before it is shown on a place; until then only its sender sees it there, marked "Waiting to be checked". Nothing from the demo account is ever shown on a place. No camera or photo permission is asked until a photo button is tapped.
SHARING A VISIT: Share opens the share sheet with a link to a web page about that visit, with the person's own photo, name and comment. Only people given the link can find it: no page lists it and search engines are told to leave it out. It shows the photo and comment before the owner has checked them (the app says "Anyone who has it can see your name and photo"); if the owner refuses one, it goes from the page at once. This works with the demo account too, until its next sign-in.
REPORTING AND HIDING: tap List, type Angel in its search box and open Angel of the North. Swipe to the last photo (credited "via Interesting Rocks") and tap it: "Report this photo" is under it. Under Comments, "Report this comment" is under the comment. Either report can also hide everything by that person. The rules are in Menu, Settings, About, Rules for photos, comments and places.
NEW PLACES: signed in, open the menu and tap Add a place; the first time, the app shows its terms. Move the map so the cross sits on the spot and tap Use this position, then choose a layer, type a name and a note of at least 10 characters, and tap Send. It is on its sender's own map at once, marked "Waiting to be checked". The owner checks every place before anyone else can see it; places from the demo account are never published. Its sender can remove it from its card (Remove this place).
New in 0.13.0 (the last version approved was 0.8.0): The Milestone Society's records, used with its written permission and credited on each record and in Credits; seven more open-data layers; one button on the map starts and stops exploring; Edit my visit; sharing a visit; a map under the arrow on Which way?. No new permission.
```

## 6. Pricing and availability

| Question | Answer | Reason |
|---|---|---|
| Price | **Free** (base territory United Kingdom, price tier 0) | A11: no purchases. |
| Countries and regions | **Every country and region but mainland China** (174 of Apple's 175), since 10 December 2026, 05:01 UTC. Until then the United Kingdom and Ireland only. | The owner, 10 December: "Can you relax countries to worldwide? Not sure there's any reason not to?" (`requirements.md`, reading 29). The two had been a default, because the places are in Britain and Northern Ireland. Mainland China is left out: Apple offers an app there only with an ICP filing number from the Chinese authorities (the territory's status would read `ICP_NUMBER_MISSING`), which only the owner could obtain. |
| Available in new countries Apple adds later | No, still | It was entered as No with the first list and Apple's API has no request that changes it (there is a request to create the record and one to change a territory, none for this field). It is a tick on the Pricing and Availability page of App Store Connect, for the owner if he wants it. |
| Pre-order | No | |
| Distribution | Public on the App Store | |
| iPhone and iPad apps on Apple silicon Macs; on Apple Vision Pro | Left at Apple's default: **available** (the page says version 1.0 is not compatible with Vision Pro, so it is not offered there) | Not asked for; section 12. |
| Tax category | App Store software (Apple's default) | |

## 7. App Privacy

Definitions (Apple, https://developer.apple.com/app-store/app-privacy-details/, read 9 December 2026): data is
**collected** when it is transmitted off the device in a way that lets the developer or its third-party partners keep
it longer than needed to service the request in real time; data collected by third-party code in the app (here Google's
kits) counts as collected by the app. **Linked** means tied to the person's identity (account, device id and the like).
**Tracking** means linking data from this app with data from other companies' apps or websites for targeted advertising
or measurement, or sharing it with data brokers. Purposes: Third-Party Advertising; Developer's Advertising or
Marketing; Analytics; Product Personalisation; App Functionality; Other Purposes.

Top question, "Do you or your third-party partners collect data from this app?": **Yes**.

**Tracking: No for every type.** The app never asks Apple's tracking question, so iOS gives no advertising identifier
to Google's kit, and the app hands the kit nothing about the person (A9). Apple: an app that has not been given
permission may not track. Google's own manifest marks the kit's Device ID "used for tracking" (A10); that is the first
item of section 12.

| Data type | Collected | Linked to the person | Tracking | Purposes | Reason |
|---|---|---|---|---|---|
| Contact info: Email address | **Yes** | Yes | No | App Functionality | The sign-in address (A2, A4); also used, if the person ticks the box, to write about a suggestion (App Functionality). Only our server and our mail server have it. |
| Contact info: Name, Phone number, Physical address, Other contact info | No | | | | Not asked. |
| Health and fitness; Financial info; Sensitive info; Contacts | No | | | | A11. |
| Location: Precise location | **Yes** | Yes | No | App Functionality | A report carries by default where the phone was, to about 1 m, unless the person unticks it (I-31), and a corrected position for a place can be the GPS fix (F5). Sent only with a report, which needs an account. |
| Location: Coarse location | **Yes** | Yes | No | App Functionality; Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Ours: a report's presence band, rounded distance and accuracy within 500 m of a known place (F5). Google's kit: "location derived from IP address" (A10), linked and for advertising and analytics in its manifest; the kit is kept from the phone's own position (A9). Map tiles: OpenStreetMap sees the area on screen (A8), declared here too, as on Play. |
| User content: Emails or text messages, Photos or videos, Audio, Gameplay content, Customer support | No | | | | No such content leaves the app (A11). |
| User content: Other user content | **Yes** | Yes | No | App Functionality | Notes in reports and the text of data-source suggestions (A4, A5). |
| Browsing history | No | | | | No in-app browser (A11). |
| Search history | **Yes** | No | No | App Functionality | A town or postcode the person asks to look up goes to postcodes.io (A8), with no identifier of the person. Declared as on Play (in-app search history, collected). |
| Identifiers: User ID | **Yes** | Yes | No | App Functionality | The account's id on our server, after sign-in (A4). |
| Identifiers: Device ID | **Yes** | Yes | No | App Functionality; Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Ours: the random device id registered at first start for everyone (A3). Google's kit: "A Device ID, such as the device's advertising identifier or other app- or developer-bounded device identifiers" (A10); without the tracking permission iOS gives it no advertising identifier, so it is the vendor or app-bound id. |
| Purchases | No | | | | A11. |
| Usage data: Product interaction | **Yes** | Yes | No | App Functionality; Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Ours: visited and want-to-visit marks and the outcome of a report, kept with the account (A4; Play's "app interactions"). Google's kit: "app launch taps, and interaction information, like video views" (A10). |
| Usage data: Advertising data | **Yes** | Yes | No | Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Google's kit: "advertisements the user has seen" (A10). |
| Usage data: Other usage data | No | | | | |
| Diagnostics: Crash data | **Yes** | No | No | Analytics | Google's kit only: "Non-user related crash logs" (A10). We run no crash reporting. |
| Diagnostics: Performance data | **Yes** | No | No | Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Google's kit only: "app launch time, hang rate, or energy usage" (A10; its manifest says not linked). |
| Diagnostics: Other diagnostic data | **Yes** | No | No | Third-Party Advertising; Developer's Advertising or Marketing; Analytics | Google's kit's manifest lists it (A10). Our server's 14-day request logs hold nothing beyond the device id declared above. |
| Surroundings: Environment scanning; Body: Hands, Head | No | | | | |
| Other data | No | | | | |

What the store page will then show: "Data Used to Track You": none; "Data Linked to You": contact info, location,
user content, identifiers, usage data; "Data Not Linked to You": search history, diagnostics.

What is not declared, and why:

- Photos' hosts (Wikimedia, Geograph; a few photos come from our own website) see the internet address and which photo: part of the coarse
  location line, as on Play.
- The anonymous device's platform, app version and model name (A3): sent with the device id and covered by its line;
  Apple has no separate type for them.
- Server request logs (14 days, for fault finding): no type beyond the device id.

## 8. Screenshots

Made from the app's own web build (`IR_BUILD=e2e`, the real data of revision 3 built by `build-app-db.mjs`, served on
this machine with a local copy of our server; signed out; the online map pictures from OpenStreetMap) in headless
Chromium at each display's own size in points and scale. The one line of the bundle that reports the platform was made
to say "ios" in the browser, so the alerts screen reads as on an iPhone (the iPhone app runs the same browser alerts
port with platform "ios": `ios.ts`). No status bar is drawn. The advertisement slot shows its ordinary placeholder
("Advertisements help keep Interesting Rocks free."): Google's adverts cannot be shown in a screenshot made here.

Display types, from the API (9 December 2026: the screenshot set types it accepts include `APP_IPHONE_67`,
`APP_IPHONE_65`, `APP_IPHONE_61`, `APP_IPAD_PRO_3GEN_129` and others; there is no separate 6.9-inch type) and Apple's
screenshot specifications (https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications,
read 9 December 2026): the 6.9-inch iPhone display ("iPhone with Dynamic Island (large display)", type `APP_IPHONE_67`)
accepts 1320 by 2868, 1290 by 2796 and 1260 by 2736 in portrait; the 6.5-inch set is required only if the 6.9-inch one
is missing; the 13-inch iPad display (`APP_IPAD_PRO_3GEN_129`) accepts 2064 by 2752 or 2048 by 2732 and is "Required if
app runs on iPad". Smaller displays use these scaled down: after the upload the version page showed the iPhone slot
it now lists first, "iPhone with Dynamic Island (medium display)" (1206 by 2622), as "Using Existing Assets", the
6.9-inch set scaled, so no 6.3-inch or 6.5-inch set is needed. "iPhone Duo" and a header asset are offered, not required.

iPhone, 6.9-inch (440 by 956 points at 3x = **1320 by 2868**), `store/ios/screenshots/`:

1. `iphone-69-01-map.png`: the map of Britain and Northern Ireland with the places in numbered clusters, Filters and
   List at the foot, the advertisement placeholder below.
2. `iphone-69-02-card.png`: the place card of the Angel of the North, its photograph with the credit "Photo: David
   Wilson Clarke, CC BY 2.5, via Wikimedia Commons", its layer (Antony Gormley), where it is and what it is.
3. `iphone-69-03-filters.png`: the layers and filters sheet: Highlights only, Hide visited, Want to visit only and the
   access filters, "33,135 places shown".
4. `iphone-69-04-near.png`: Places near Avebury: "Within 10 miles of Avebury" with its distance slider, and the list,
   "138 within 10 miles of Avebury", by layer.
5. `iphone-69-05-alerts.png`: Nearby alerts set to "While the app is open" ("Buzzes while the app is open."), with
   "On iPhone, alerts with the app closed come in a later version" under the exploring choice, and what buzzes.

iPad, 13-inch (1032 by 1376 points at 2x = **2064 by 2752**), the wide layout of I-37:

1. `ipad-13-01-map.png`: the map of Britain and Ireland with its clusters.
2. `ipad-13-02-card.png`: the Angel of the North's card as a panel at the left (photo and credit, facts, source,
   the buttons that lead to sign-in) with the map beside it.
3. `ipad-13-03-filters.png`: layers and filters as a panel beside the map, down to the layer list.
4. `ipad-13-04-near.png`: Places near Avebury: the list as a panel (by layer, then nearest first: Avebury 10 yd, Great
   Barn 230 yd and on) beside the map with the places within 10 miles.
5. `ipad-13-05-alerts.png`: Nearby alerts set to "While the app is open", in a column of reading width, down to quiet
   hours (22:00 to 07:00).

Retaken on 9 December 2026 (evening) from the web build of 5ba3d8e (0.3.0) with the same script, subjects and sizes,
because the first set was taken before online map detail was drawn above the overview: the card, filters and Places near
pictures of both sets now show OpenStreetMap's street detail behind the card and where the map is close in (the map of
Britain and the alerts screen came out byte for byte the same). Looked at, every one: nothing cut off, no test artefact,
no "beta", "testing", Android or Google Play wording, signed out, no personal data, the placeholder in the slot. Both sets
in App Store Connect were replaced with them, in the same order, all processed by Apple as COMPLETE.

## 9. What must be true before this version is submitted

All met on 9 December 2026 before the submission at 23:02 UTC: the notice with the iPhone and iPad adverts is live
(server 5ba3d8e, 21:52 UTC; https://interesting-rocks.org/privacy answered with its section "Advertisements from
Google"), https://interesting-rocks.org/support/ answered, the build is 0.3.0 (30000.208) with the adverts, and the version
string is 0.3.0. Item 5 is the owner's (the consent message covers the app, per the handover). The list as it was:

1. The privacy notice says what Google's kits collect **on iPhone and iPad** too. The text on branch `ads-admob` says
   "The iPhone and iPad app has neither and shows no advertisements from Google" and speaks of Android's advertising ID
   and settings; with the iPhone adverts that is false. It must be changed and the server redeployed before the build
   goes to review. **Changed on `ads-admob`** (9 December, the iPhone adverts' step 4): the notice now says the iPhone
   and iPad app carries the kits in the versions made with them, asks no tracking permission, switches off the kit's
   own reading of the phone's location, and what the kit collects there; the redeploy is still to do.
2. https://interesting-rocks.org/support/ is deployed (the site's `/support/` page).
3. The build: chosen by the lead session, with the AdMob ids, Google's `SKAdNetworkItems` and `GADApplicationIdentifier`
   in `Info.plist`, no `NSUserTrackingUsageDescription`, the kit's coarse location from the phone switched off.
4. The version string set to the build's version.
5. The AdMob app for iOS added to the published European consent message (else the consent form cannot show).

## 10. Sources (read 9 December 2026)

- Google, App Store data disclosure (iOS): https://developers.google.com/admob/ios/privacy/data-disclosure
- Google Mobile Ads iOS kit 13.11.0, `PrivacyInfo.xcprivacy`, from https://github.com/googleads/swift-package-manager-google-mobile-ads (tag 13.11.0, its binary download)
- Apple, App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Apple, Screenshot specifications: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications
- Apple, App Store Connect API (the attribute names and the accepted screenshot set types, as the API answered)

## 11. Entered in App Store Connect, 9 December 2026, and read back

Through the App Store Connect API (the firm's team key), every call logged in the private iPhone log:

- App information (en-GB): subtitle and privacy policy address; categories Travel and Navigation; content rights
  "uses third-party content"; the age rating answers of section 4.
- The version (en-GB): description, keywords, promotional text, support and marketing addresses; copyright; release
  automatically after approval (no phased release). The version string stays 1.0 and no build is chosen.
- App Review information: contact copied from TestFlight, the demo account, the placeholder password, the notes of
  section 5.
- Price free from the United Kingdom's free price point; availability: United Kingdom and Ireland available, the other
  173 territories not, not in new territories (Apple wants every territory named in one request).
  Changed on 10 December 2026 between 04:57 and 05:01 UTC, at the owner's word (section 6): one request for each of
  172 territories (`PATCH /v1/territoryAvailabilities/{id}`, available true), every one answered 200. Read back at
  05:01: 174 of 175 territories available, 143 with the status AVAILABLE and 31 still PROCESSING_TO_AVAILABLE;
  mainland China not available. By 05:18 all 174 read AVAILABLE, and the app's public page answered in the United
  States, France, Germany, Australia, Japan, Brazil and India. To take a territory off again: the same request with
  available false.
- Screenshots: the five of each set, in the order of section 8, all processed by Apple as COMPLETE at 1320 by 2868 and
  2064 by 2752.

In the owner's signed-in Chrome (team "Hibbert IT Services Ltd" shown at the top right), one tab of our own: App
Privacy, "Get Started", Yes, the twelve data types of section 7, each type's purposes, linked and tracking answers, then
**Publish** ("Publish Your App Privacy Responses? This privacy information will appear on your app's product page. By
publishing, you agree that your responses are accurate, in compliance with App Store Review Guidelines and applicable
law, and that you will promptly update your responses if your data practices change."). Screenshots before and after
each step are in `build/ios/store/` (not in git).

Read back after entry: every field through the API matched this document (`readback.mjs` in the private notes:
"same" for content rights, name, subtitle, privacy policy, both categories, description, keywords, promotional text,
support and marketing addresses, copyright, release type, phased release, review notes, price, base territory, new
territories, available territories); the App Privacy page reads "Data Linked to You: Identifiers, Usage Data, Location,
User Content, Contact Info; Data Not Linked to You: Diagnostics, Search History", no "Data Used to Track You", and each
type's purposes as section 7; App Information shows Travel and Navigation and the ratings of section 4; Pricing and
Availability shows "2 Available, 173 Not Available", base United Kingdom (GBP).

What App Store Connect still shows or needs (the API has no check short of creating a review submission, which was not
done, so this is from the pages and the API's records): the build; the version string; the "China mainland" banners
(Security Assessment, AIGC declaration), which do not apply while the app is not offered in China; App Compliance's
"Regulated Medical Devices" (not a medical app: nothing to declare) and the Digital Services Act trader status, already
set for the team; App Accessibility labels (optional, not entered).

### Submitted for App Review, 9 December 2026, 23:02 UTC

Read back first through the API: every field above still the same (21 compared, none different), the demo account
present, the same store-reviewer address as TestFlight's review details, with the placeholder password and the notes.
Then, through the API:

- The version string set from 1.0 to 0.3.0; build 0.3.0 (30000.208) chosen.
- The review notes given one more sentence (section 5): since 4b6465d no advert is asked for until Google's consent form
  has been answered, so a reviewer outside the UK and the EEA, or anyone before Google approves the advertising account,
  sees only the app's own line in the strip.
- A review submission for the app (iOS), the version added to it (Apple reported nothing missing or invalid with build
  30000.208; with 30000.202 it had refused the build's pre-release Xcode and SDK), then marked submitted at
  **2026-12-09 23:02:41 UTC**. State read back: submission **Waiting for Review**, version 0.3.0 **Waiting for Review**,
  release automatically after approval.

### Approved and released, 10 December 2026, 01:53 UTC

Apple took the version into review at 01:47 and approved it at 01:53, under three hours after it was submitted; the
reviewer raised nothing. Read back through the API: version 0.3.0 **Ready for Distribution**, build 30000.208, the
review submission complete, no phased release, available in the United Kingdom and Ireland. The public pages
`https://apps.apple.com/gb/app/interesting-rocks/id6845099286` and the same under `/ie/` answered a minute later; their
"Developer Website" link is https://interesting-rocks.org and their privacy link the notice. The website's iPhone call
links to the store listing since 01:54 (`scripts/site/ios-store-url.txt`), and the app is linked to this listing in
the advertising account (`ads-release.md`, Notes).

## 12. For the owner to look at

1. **Tracking: No, while Google's own manifest says Device ID is used for tracking.** The kit's `PrivacyInfo.xcprivacy`
   (13.11.0) marks Device ID "tracking: true"; Apple counts as tracking "placing a third-party SDK in your app that
   combines user data from your app with user data from other developers' apps to target advertising or measure
   advertising efficiency, even if you don't use the SDK for these purposes". The app asks no tracking permission, so
   iOS gives the kit no advertising identifier; whether Google's kit then joins anything about this device with other
   apps' data (for example through its own app-bound ids or the internet address) is not stated by Google. The answers
   say No, as the lead session's design has it. If Apple's review or the privacy report questions it, the two ways out
   are: ask Apple's tracking question (as the owner's other app does) and declare Device ID "used for tracking", or ask
   Google's kit for non-personalised adverts only and keep No. The manifest of the kit version actually shipped must be
   read again (the plan moves to 13.12.0 or later for the coarse-location switch).
2. **The privacy notice must be changed before the build goes to review** (section 9, item 1): today's text on the
   adverts branch says the iPhone and iPad app carries no Google kit.
3. **Linked or not linked for Google's data.** Coarse location, advertising data and product interaction are declared
   linked, as Google's manifest says; diagnostics not linked. With no account sent to Google, "not linked" could be
   argued; linked is the cautious answer and matches Google.
4. **Age rating cautions**: sexual content or nudity "infrequent or mild" (sculpture), alcohol and tobacco references
   "infrequent or mild" (ghost signs, inns), guns or other weapons "infrequent or mild" (memorials, forts). The result is
   13+, which matches the notice's 13 and over. Any of the three set to None would not lower it below 13+ while the
   nudity answer stands.
5. **Search history to postcodes.io declared as collected, not linked**, as on Play; and OpenStreetMap's view of the
   map area counted under coarse location. Both are cautious: Apple's "collect" excludes data not kept beyond the
   request, which neither service promises.
6. **Secondary category Navigation** (not Reference). Either fits; Navigation puts the app next to offline maps.
7. **Mac and Vision Pro availability left at Apple's default (on).** The iPad app will be offered to Apple silicon Macs
   wherever the app is offered, untried there. Untick "Make this app available" under Pricing and Availability if it should
   not be.
8. **Copyright "2026 Hibbert IT Services Limited"** (the company's registered name; the team shows "Ltd").
9. **The screenshots show the app's own placeholder in the advertisement slot**, not a Google advert. Since the retake
   of 9 December evening they show street detail at close zoom.
10. **Accessibility labels** (VoiceOver, larger text, dark interface and so on) can be declared on the App
    Accessibility page; they are optional and were not entered.

## 13. With photos from people (decision I-29), written 10 December 2026, entered the same day for 0.4.0

Entered in App Store Connect with the first build that has photos (version 0.4.0); what was entered and when is at
the end of this section. The new
answers and their reasons are the table "App Store" in `design/photos.md`, section 13, kept there once; this
section records what was entered and when. In short:

- **App Privacy** (section 7). "User Content, Photos or Videos" and "Contact Info, Name" (the name a person chooses
  to be credited with): each collected, linked to the person, not used for tracking, for app functionality.
  "Location, Precise" and "User Content, Other User Content" stay as they are; their reasons gain photos. The
  build's own privacy manifest says the same since 10 December (IOS-PROJ-05). Both answers were entered and published
  in App Store Connect on 10 December 2026 (Name at 14:31 UTC, Photos or Videos at 14:32 UTC), and the site's product
  page preview then read: "Data Linked to You": Usage Data (Product Interaction, Advertising Data), Identifiers (Device
  ID, User ID), Location (Precise Location, Coarse Location), Contact Info (Name, Email Address), User Content (Other
  User Content, Photos or Videos); "Data Not Linked to You": Diagnostics (Performance Data, Other Diagnostic Data,
  Crash Data), Search History; no "Data Used to Track You".
- **Purpose strings** in the build (IOS-PHOTO-01): the camera, asked at the first "Take a photo"; the photo
  library, for "Choose from phone"; and saving to the library, which the app never does but the camera library's
  code refers to.
- **Age rating** (section 4). Unchanged: user-generated content was already Yes for notes; every photo is checked
  by a person before it is shown, and the rules forbid what the other questions ask about.
- **App Review notes** (section 5), a paragraph added, which must name a place that has an accepted photo from a
  person at the time (Guideline 1.2 asks for a way to filter, to report, to block and to reach the owner, and a
  reviewer has to be able to find the report): "Photos (new in this version): signed in with the demo account,
  open a place, tap Log a visit, then Take a photo or Choose from phone; the first time, the app shows its terms
  and asks for a name to credit. Every photo is checked by the owner before anyone else can see it; until then
  only its sender sees it, marked Waiting to be checked, and photos from the demo account are never published. To
  see a published photo from another person, and how to report it or hide that person's photos: search for
  (place), open it, swipe to the photo credited via Interesting Rocks, tap it, and Report this photo is under
  it. The rules are in Menu, Settings, About, Rules for photos."

**The published photo the notes point to** (10 December 2026, 13:55 UTC; the owner: "Find a second photo of
somewhere, with suitable rights, and do it yourself"; `requirements.md`, reading 33). Place: **Angel of the North**
(layer Antony Gormley, id `angel-of-the-north`), which has three photos of the data's own; the person's photo is
the fourth and last in its row of photos. The photo: "Angel of The North.jpg" by Nadia Wahab, taken 15 August
2015, licence CC BY-SA 4.0, from Wikimedia Commons,
https://commons.wikimedia.org/wiki/File:Angel_of_The_North.jpg, fetched 10 December 2026 at 2048 px wide; the
server made its two copies from that (2048 by 1536 and a small one), with no metadata. It is shown as "Photo:
Nadia Wahab, CC BY-SA 4.0, via Interesting Rocks", and the website's Credits page gives the source with a link and
says it was made smaller. It was sent through the app's upload route under an account of the operator's own
(`example-photos@` at the app's domain, which receives no mail) and accepted; how, and how to take it away
again, is in the private `hosting.md`. So the notes' "(place)" is: tap List, search for Angel, open Angel of the
North, swipe to the last photo.

Entered, 10 December 2026: the two App Privacy answers on the website at 14:31 and 14:32 UTC (above), in a browser
session the owner opened for it that day (his password and the texted code were his to give, and he gave them:
"You trigger the text, I'll give you the code."); the paragraph on photos added to the App Review notes through the
API at 14:34, with the place filled in ("tap List, type Angel in its search box, open Angel of the North, swipe to
the last photo") and a sentence that no camera or photo-library permission is asked before "Take a photo" or
"Choose from phone" is tapped; the age rating read and left as it was (Apple's new questions on shared location,
social media for under-13s and dating are each answered No). Version 0.4.0 with build 40000.361 was submitted for
review at 14:36:45 UTC, to be released automatically (`ios-release.md`). Not entered, because the app is not
offered there: Apple's two new declarations for mainland China (a security assessment, and AI-generated content),
which the App Compliance page shows as "Missing Info".

## 14. With places added by people (decision I-32), written 10 December 2026: only the review notes change for 0.5.0

Version 0.5.0 lets a signed-in person add a place the map does not have (`design/new-places.md`, whose section 6
goes through what the stores ask). In App Store Connect:

- **App Privacy** (section 7). No answer changes, so nothing on Apple's website was needed. What a person sends with
  a place (its name, its layer, a note, the day, where it is and, when it was put by hand, the phone's own position
  unless they untick that) is "User Content, Other User Content" and "Location, Precise Location", both already
  collected, linked to the person, not used for tracking, for app functionality. The build's privacy manifest
  already names both (IOS-PROJ-05) and is unchanged.
- **Purpose strings and permissions.** None is new: the position is the one the app already asks for while in use.
- **Age rating** (section 4). Unchanged: user-generated content was already Yes; every place is checked by a person
  before anyone else sees it, and an added place carries no name of its sender.
- **Guideline 1.2** (content from users): terms accepted before the first place (the agreement); the rules page
  now has a part for places; filtering before anything is public (the review pages); reporting (any public place,
  an added one included, takes a visit log with "it has gone" or "something else is wrong"); no user to block, since
  an added place shows nothing of its sender (the owner can mute a sender); the published contact as before.
- **App Review notes** (section 5), brought into line through the API at 16:42 UTC on 10 December (2,936
  characters): "Photos (new in this version)" became "Photos"; the About row is named "Rules for photos and
  places"; and this paragraph was added: "New places (new in this version): signed in with the demo account, open
  the menu and tap Add a place; the first time, the app shows its terms. Move the map so the cross sits on the spot
  and tap Use this position, then choose a layer, type a name and a note of at least 10 characters, and tap Send.
  The place is on its sender's own map at once, as a square pin, and under Your places, Added by you, marked
  "Waiting to be checked". The owner checks every place before anyone else can see it; an accepted place joins the
  map for everyone with the next update of the place data, with no name of its sender, and places from the demo
  account are never published. Its sender can remove it from its card (Remove this place)."
- **What's new**: "New: add a place the map is missing. In the Menu, tap Add a place: put it on the map, name it
  and say what it is. It is on your own map at once, and joins the map for everyone once it has been checked."

Version 0.5.0 with build 50000.364 was submitted for review at 16:43:05 UTC on 10 December 2026, to be released
automatically (`ios-release.md`). Apple found nothing missing when the version was added to the submission, took
it into review by 19:03 and approved it by 19:25; the reviewer raised nothing.

## 15. With comments from people (decision I-47), written 10 December 2026: only the review notes change for 0.6.0

Version 0.6.0 lets a signed-in person write a comment on a place (`design/comments.md`, whose section 6 goes
through what the stores ask) and publishes the note of an added place as its description (decision I-53). In App
Store Connect:

- **App Privacy** (section 7). No answer changes, so nothing on Apple's website was needed. A comment is "User
  Content, Other User Content"; the name it is shown with is "Contact Info, Name" (entered with photos, section
  13). Both are collected, linked to the person, not used for tracking, for app functionality. The build's privacy
  manifest already names both and is unchanged.
- **Purpose strings and permissions.** None is new.
- **Age rating** (section 4). Unchanged: user-generated content was already Yes; every comment is checked by a
  person before anyone else sees it.
- **Guideline 1.2** (content from users): terms accepted before the first comment (the agreement); the rules page
  has a part for comments; filtering before anything is public (the review pages); reporting ("Report this
  comment" under every comment that is not one's own); blocking (the report can hide all photos and comments by
  that person on the phone; the owner can mute a writer); the published contact as before.
- **The published comment the notes point to** (10 December 2026, 20:55 UTC; `design/comments.md`, build step 9).
  A reviewer has to be able to find "Report this comment", and no visitor had written one. So one comment was put
  on **Angel of the North** by the operator, saying plainly what it is: "An example comment, to show where
  comments appear. Comments from visitors are checked before anyone sees them.", credited "Interesting Rocks
  team". It was sent through the app's own route under an account of the operator's own (a second one, not the
  account that sent the example photo of section 13, so that hiding its writer does not also hide that photo) and
  accepted; how, and how to take it away again, is in the private `hosting.md`. It is not presented as a
  visitor's, and can be taken away once real comments exist or whenever the owner says.
- **App Review notes** (section 5), brought into line through the API at 21:05 UTC on 10 December (3,706
  characters): "New places (new in this version)" became "New places"; the About row is named "Rules for photos,
  comments and places"; and this paragraph was added: "Comments (new in this version): signed in with the demo
  account, open a place, scroll to Comments and tap Add a comment; the first time, the app shows its terms with
  the name to credit. Type a comment and tap Send. It is its writer's own at once, marked "Waiting to be checked",
  on the place and under Menu, My reports, Comments. The owner checks every comment before anyone else can see it,
  and comments from the demo account are never published. To see a published comment and how to report it or hide
  its writer: tap List, type Angel in its search box, open Angel of the North and scroll to Comments; "Report this
  comment" is under the comment, and the report can also hide all photos and comments by that person. A writer can
  remove a comment at any time (Remove this comment)."
- **What's new**: as quoted in `ios-release.md`.

Version 0.6.0 with build 60000.367 was submitted for review at 21:10:36 UTC on 10 December 2026, to be released
automatically (`ios-release.md`). Apple found nothing missing when the version was added to the submission, took
it into review by 23:08 and approved it by 23:25; the reviewer raised nothing.

## 16. The corrections of review 4 (decisions I-58 to I-61), written 11 December 2026: only the review notes change for 0.6.1

Version 0.6.1 carries the app's part of the corrections of review 4 (`reviews/review-4-content-from-people.md`);
the server's part has been live since 01:27 UTC on 11 December 2026. It adds no feature and no kind of data. In
App Store Connect:

- **App Privacy** (section 7). No answer changes, so nothing on Apple's website was needed. The name a person
  chose to be credited with ("Contact Info, Name", section 13) and their agreement to the rules now belong to
  their account and not to the phone (decision I-59), so the app asks each person once more after the update.
  The build's privacy manifest is unchanged.
- **Purpose strings and permissions.** None is new. Nothing native changed but the version numbers.
- **Age rating** (section 4). Unchanged.
- **Guideline 1.2** (content from users): as in sections 13 to 15. Every photo, place and comment is still checked
  by a person before anyone else sees it, and can be reported and its writer hidden as before. What changed is on
  the server: an item already shown is hidden from everyone only while three different signed-in accounts have
  reported it, and never again once the owner has kept it (decision I-58).
- **App Review notes** (section 5): "Comments (new in this version):" became "Comments:", and one sentence was
  added at the end: "This version (0.6.1) is a correction release: after the update the app asks each person for
  the terms of photos, comments and places, and for the name to credit, once more, because that name is now kept
  for each account and not for the phone."
- **What's new**: as quoted in `ios-release.md`.

Version 0.6.1 with build 60100.370 was submitted for review at 02:05:01 UTC on 11 December 2026, to be released
automatically (`ios-release.md`). Apple found nothing missing when the version was added to the submission, and
approved it by 02:54; the reviewer raised nothing. The review notes are 3,927 characters of the 4,000 allowed: the
next paragraph added to them needs room made first.

## 17. "Quiet when I am driving" (decisions I-55 and I-63), written 11 December 2026: only the review notes change for 0.7.0

Version 0.7.0 adds one thing: the alerts setting shown as "Quiet when I am driving" (`design/trips.md`, section 6).
After a drive, alerts wait until the person has walked a little way. On an iPhone and iPad alerts work while the
app is open, and the rule runs there in the page, on the positions the alerts already use. In App Store Connect:

- **App Privacy** (section 7). No answer changes: nothing new is collected or sent, and the build's privacy
  manifest is unchanged.
- **Purpose strings and permissions.** None is new. Nothing native changed but the version numbers.
- **Age rating, Guideline 1.2.** Unchanged.
- **App Review notes** (section 5): the sentence that was about 0.6.1 only is taken out, and one is added: "New in
  0.7.0: the alerts setting "Quiet when I am driving" (Menu, Nearby alerts), on by default: after a drive, alerts
  wait until the person has walked a little way. It uses no new permission and sends nothing anywhere."
- **What's new**: as quoted in `ios-release.md`.

Version 0.7.0 with build 70000.373 was submitted for review at 06:59:18 UTC on 11 December 2026, to be released
automatically (`ios-release.md`). Apple found nothing missing when the version was added to the submission. The
review notes are 3,904 characters of the 4,000 allowed.

## 18. The mend of review 7, "Choose on the map" (written 11 December 2026): only the review notes change for 0.7.1

Version 0.7.1 mends one fault (`reviews/review-7-choose-on-the-map.md`): in "Choose on the map" opened from Log a visit
and from Add a place's "Change", the map could not be moved. In App Store Connect:

- **App Privacy** (section 7). No answer changes; the build's privacy manifest is unchanged.
- **Purpose strings and permissions.** None is new. Nothing native changed but the version numbers.
- **Age rating, Guideline 1.2.** Unchanged.
- **App Review notes** (section 5): the sentence about 0.7.0 is kept (0.7.0 was never released on its own if 0.7.1
  replaces it in review), and one is added: "New in 0.7.1: a mend. In "Choose on the map" (Log a visit, "Choose on the
  map"; Add a place, "Change") the map now moves under the cross."
- **What's new**: as quoted in `ios-release.md`.

## 19. Plain words (review 9, written 11 December 2026): the listing reworded, the same meaning

The owner on 11 December 2026: "Review for natural English ... Clunky language throughout". The listing's texts were
reworded to read naturally; what they say is unchanged (`reviews/review-9-plain-words-docs.md` has the old and new
side by side). The promotional text and the description can be changed without a new version; the subtitle is
shared by every version. Entered in App Store Connect only on 28 December 2026, with 0.11.0 (section 20): until then the
store showed the older text, whose sentence about the position had been untrue since 0.4.0.

| Field | Text |
|---|---|
| Subtitle (30 characters) | **Offline map of curious Britain** (30): unchanged, it already reads naturally. |
| Promotional text (170) | "Land art, sculpture, standing stones, holy wells, follies and plaques: about 120,000 places across Britain, on a map that works with no signal." (143) |
| Description (4,000) | Below (1,759) |

```
Interesting Rocks is a map of about 120,000 interesting places across Britain and Northern Ireland: land art and sculpture, standing stones and stone circles, holy wells, follies, caves, ghost signs, plaques, war memorials, listed buildings, museums and more.

The map is fully offline. It and the places are stored on your iPhone or iPad, so they work with no signal, on a hillside or a coast path. Zoom in for the walls, gates, stiles and paths around a place.

- Layers and filters show the kinds of place you want, near you or anywhere on the map.
- Tap a place for its photos, what it is, whether you can get in, and directions.
- Places near: type a town or postcode, or use your location, to see what is within a few miles, nearest first.
- Nearby alerts: while the app is open, your device buzzes when you get near the kinds of place you have chosen.
- With a free account you can mark places as visited, keep a list of places to visit and log your visits. You sign in with a link sent to your email, so there is no password. You do not need an account to look around.

Your position stays on your device. The app only sends it when you log a visit or add a photo (and you can leave it out), or when you add a new place. The map is in the app, so no map service sees which area you are looking at.

The app is free, with advertisements in a strip at the bottom of the screen. Where the law requires it, Google's form asks for your choice before any advertisement is shown, and you can change it later in Settings. The app does not ask to track you.

Some places have only an approximate position, and these are marked.

Place data: Wikidata (CC0), OpenStreetMap contributors (ODbL) and open government lists. Photos: Wikimedia Commons and Geograph, each credited on its place. Map: © OpenStreetMap contributors.
```

**Corrected by the lead session on 11 December 2026, because it had become untrue**: "Your position stays on your
device. The app only sends it with a visit you log" was true when it was written (0.3.0), but since 0.4.0 a photo can
carry where it was taken, and since 0.5.0 a place added by a person carries its position (privacy notice, "What leaves
your phone"). Both listings now name all three, as the notice does.

## 20. With the Milestone Society's records (28 December 2026): 0.11.0

The owner on 28 December 2026: "put it live", and for Apple "go straight to that release". Version 0.10.0, waiting for review
since 24 December, was withdrawn and its version renamed 0.11.0, with build 110000.394; sent to App Review the same day, released
by itself after approval. What changed on the page:

- the description is section 19's, with "about 245,000" places, "milestones" in the list of what there is, and the sources ending
  "open government lists and, with its permission, The Milestone Society (milestonesociety.co.uk)";
- the promotional text: "Land art, sculpture, standing stones, holy wells, follies, plaques and milestones: about 245,000 places
  across Britain, on a map that works with no signal.";
- What's New covers everything since 0.8.0, the version people have: the Society's records, the seven layers of 0.10.0, Hide, and
  the one Directions button;
- the review notes say that the Society's records are used with its written permission and credited on each record.

## 21. Photos and comments shown before they are checked (decision I-92), written 29 December 2026: what to change before the build that has it goes to review

Nothing is entered yet. These sentences given to Apple stop being true once a build with post-review is public; each
is to be replaced, in the next submission, by the text after it. History above is left as it was.

- Review notes (section 5, VISITS, PHOTOS, COMMENTS): "The owner checks every photo and comment before it is shown on
  a place; until then only its sender sees it there, marked "Waiting to be checked"." Replace with: "A photo or comment
  is shown on its place as soon as it is sent and checked by the owner afterwards; the first report from a signed-in
  account hides it until he decides; a comment holding a phone number or an address comes first in his list.
  Its sender sees it marked "Shown on the place, not yet checked"."
- Age rating and Guideline 1.2 (sections 13, 15 and 16, the same words in each): "every photo is checked before it
  is shown", "Every photo, place and comment is still checked by a person before anyone else sees it", "filtering
  before anything is public (the review pages)". Replace with: "Places, map corrections and notes are checked by a
  person before anyone else sees them. Photos and comments are shown at once and checked by a person afterwards;
  filtering: the server puts comments with contact details first for the owner, and one report from a signed-in account hides an
  unchecked photo or comment until the owner decides; reporting and hiding a person as before."
- Section 15's review note: "Comments from visitors are checked before anyone sees them." Replace with: "Comments
  from visitors are checked by a person, and anyone can report one."

New places, with the same decision (a second change, kept apart so that it can follow later):

- Review notes (section 5, NEW PLACES): "It is on its sender's own map at once, marked "Waiting to be checked". The
  owner checks every place before anyone else can see it; places from the demo account are never published." Replace
  with: "It is on its sender's own map at once, and on everyone's with the next update of the places unless the owner
  refuses it; he checks it afterwards, and a refused place is taken off at the next update. Places from the demo
  account are never published."
- Section 14, Age rating and Guideline 1.2: "every place is checked by a person" and "The owner checks every place
  before anyone else can see it". Replace with: "Every new place is checked by a person, after it goes on the map; a
  refused one is taken off at the next update."

## 22. 0.16.2, sent again after Apple turned down 0.13.0 (2 January 2027)

Apple's message: guideline 5.1.1(iv), "A custom message appears before the permission request, and the user can close the
message and delay the permission request with the Not now button. The user should always proceed to the permission request
after the message." Review device: iPad Air 11-inch (M3). The answer is decision I-100. The message reached the owner by
email from App Store Connect; the API gives only the state REJECTED.

Entered through the API: the description and promotional text (over 248,000 places, the fully offline map, no map service),
what is new since 0.8.0, and the review notes below, which replace those of section 5 and take in the changes of section 21
for the notes. No age rating or App Privacy answer was changed. The App Privacy answers still say that map areas go to
OpenStreetMap, which has not been so since 0.16; they can be changed only on Apple's website, with the owner's word.

```
Interesting Rocks is a map of over 248,000 interesting places in Britain that works offline. No account is needed for the map, search, filters or nearby alerts.
SIGNING IN: open the menu (top left), choose Sign in, type the demo address given as the user name, and tap "Email me a link". You are signed in at once: no email is sent and there is no password or code (the password field here is a placeholder). It is a test account that the server empties at each sign-in.
LOCATION (guideline 5.1.1(iv), your message of 2 January 2027 about 0.13.0): fixed. No message with a "Not now" comes before the location request any more. The first-start screen about nearby alerts has one button, Continue, which always leads to the system's request. The location button on the map, Which way? and "Use my position" bring the system's request at once. If the person declines, the app does not ask again and goes on working. Location is used only while the app is in use: to show where you are and to buzz when you are near a place.
ADVERTS: after the welcome screen and the offer of nearby alerts, Google's consent form appears in the UK and the EEA before any advert is requested; the banner then shows in the strip at the bottom of the map. The app does not ask to track (no App Tracking Transparency prompt, so no advertising identifier is used). Menu, Settings, Advertising choices reopens Google's form. Until Google has approved the app's advertising account, and outside the UK and the EEA, no advert is requested and the strip shows only the app's own line "Advertisements help keep Interesting Rocks free."
VISITS, PHOTOS, COMMENTS: signed in, open a place and tap Mark as visited. On the next screen tap Take a photo or Choose from your phone, and type a comment; the first time, the app shows its terms and asks for a name to credit. The place then has Edit my visit and Share. A photo or comment is shown on its place as soon as it is sent, and the owner checks it afterwards; the first report from a signed-in account hides an unchecked one until the owner decides. Nothing from the demo account is ever shown to others on a place. No camera or photo permission is asked until a photo button is tapped.
SHARING A VISIT: Share opens the share sheet with a link to a web page about that visit, with the person's own photo, name and comment. Only people given the link can find it: no page lists it and search engines are told to leave it out. It shows the photo and comment before the owner has checked them (the app says "Anyone who has it can see your name and photo"); if the owner refuses one, it goes from the page at once. This works with the demo account too, until its next sign-in.
REPORTING AND HIDING: tap List, type Angel in its search box and open Angel of the North. Swipe to the last photo (credited "via Interesting Rocks") and tap it: "Report this photo" is under it. Under Comments, "Report this comment" is under the comment. Either report can also hide everything by that person. The rules are in Menu, Settings, About, Rules for photos, comments and places.
NEW PLACES: signed in, open the menu and tap Add a place; the first time, the app shows its terms. Move the map so the cross sits on the spot and tap Use this position, then choose a layer, type a name and a note of at least 10 characters, and tap Send. It is on its sender's own map at once, and on everyone's with the next update of the places; the owner checks it afterwards, and a refused one is taken off. Places from the demo account are never published. Its sender can remove it from its card (Remove this place).
New in 0.16.2 (the last version approved was 0.8.0): the whole map is in the app and works with no connection; The Milestone Society's records, used with its written permission and credited; more open-data layers; Edit my visit; sharing a visit. No new permission.
```
