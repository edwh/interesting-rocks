# Interesting Rocks app: requirements

The phone app version of the Interesting Rocks map. This file is the fixed list every design decision,
task and review is checked against. Each requirement has an id that the design, the plan, the tests and
the reviews cite.

## What the owner asked for (8 December 2026)

> An app version of interesting places. This should use the same technology stack as [the owner's other
> app]. I want you to build it properly, i.e. with a test suite. And lots of phases of adversarial review.
> The idea is that I should be able to install it and see stuff, filter stuff like I can on the web, and
> then sign in via magic email link and report the status of things, whether they're visited or there's
> something wrong with them, whether the location's wrong, I couldn't find it, or it's wrong, here it is,
> what condition it's in, whether it needs maintenance. Think of geocaching as a model for this. Also, the
> ability tucked away to suggest new data sources. The thing should work offline but with a GPS, which
> means that it should download a cached copy of the DB, but not the images.

> Phone needs to track location and buzz when near something. Rich notifs [like the owner's other app].

> Don't just plan, build the whole app. No human intervention.

> App needs slot on screen for ads, we will have some. (9 December 2026)

> Ad slot should be stick at the bottom, set up if you can else have a placeholder. (9 December 2026)

> Build a placeholder website very similar to [the owner's other app's site]. Fold in the web map we had but
> limit function (you decide how), heavy steer towards installing the app, iOS app to follow. (9 December 2026)

> Your email sign in mail is lame, look at [the owner's other app's], MJML. (9 December 2026)

> Once you've done round 2, build the iOS release - CircleCI as [the owner's other app] does, get it on
> TestFlight. (9 December 2026)

> What alerts to get depends very much on what I'm doing. If I'm walking, I will want alerts within a
> certain distance. If I'm driving, I'm generally not going to want alerts because I'm driving. But
> ideally, I would be able to put in a destination, see the Google Maps route that I'm likely to take, and
> identify anything within a certain detour time of my route, but no buzzing alerts. (9 December 2026)

> When get location, zoom in. Read only unless account, i.e. no check in. (9 December 2026, after trying the
> first build on a phone)

> Hadn't asked for continuous location tracking, push notifications. (9 December 2026, of the same build)

> Ask for alerts by default. (9 December 2026)

> Also when [you] adjust the setting it's not clear that you need to click to enable notifs; needs to happen
> automatically. (9 December 2026)

> Website needs updating, say we're in beta testing. Play you can put on testing with a preview link, is
> that right? [...] Open track then. (9 December 2026)

> Adapt and use this logo on Play, app icon. (9 December 2026, with a picture)

> Third wave should allow upload of photos, comments, with server side review. So will need camera perms.
> Uppy for upload as [the owner's other app does]. (9 December 2026)

> Position data is desirable to include along with accuracy, can help place things. (9 December 2026)

> Code should be AGPL, or whatever [the owner's other app] is. (9 December 2026)

> Yes. (9 December 2026, to: should every "found it" report carry the phone's position too?)

> For later: submit a new place. User should always see their own submissions even if rejected but need
> review before public. (9 December 2026)

> Yes, put on GitHub, this is the master/main branch, private repo. (9 December 2026, to: the iPhone build
> needs the code on GitHub)

> You need to have an iPad version. (9 December 2026, after the first TestFlight build)

> You need a section like [his other app's] about me and why I'm building it, in the website. (10 December 2026,
> once both stores had the app)

> Sign in should open app not Web, as [his other app] does. (10 December 2026)

> Make sure that is efficient - only local data, no repeat queries unless moved enough. (10 December 2026, of
> following the phone's position while the app is not on screen)

> Add email review notification, no more than once per hour. (10 December 2026)

> Android should be testable locally, don't need that. CI is only for IOS test and build. (10 December 2026, on
> seeing failed CircleCI runs: the check suite had run there on every push and used the plan's credits)

> Make sure if you've hit the centre button then the map pans as you move. (10 December 2026)

> Can you relax countries to worldwide? Not sure there's any reason not to? (10 December 2026, of the two
> countries in which the stores offered the app)

> No need to worry about tile load until we have actual users. (10 December 2026, on being told that more
> people means more load on OpenStreetMap's tile servers)

> Icon for listed building looks too much like a museum. Options? (10 December 2026) ... Two old houses and yes
> to museum change. (the same morning, on being sent six drawings and the thought that the classical front could
> move to Museums and galleries)

> Did you add photo upload for visit logging? (10 December 2026)

> I'm outside the UK and I can't take a photo. Find a second photo of somewhere, with suitable rights, and do it
> yourself. (10 December 2026, on being asked to send one photo of his own and accept it, so that the stores'
> reviewers can find a published photo from a person)

> Does it let you add places yet? (10 December 2026, as the version with photos went to the stores)
>
> Terms for adding a place say your note itself is not shown, unclear what this means (10 December 2026, reading the
> terms of version 0.5.0 on his phone)
>
> Note when adding will be public, may be edited. (10 December 2026, a few minutes later)
>
> Looks. Like. Icon and select are not vertically centred (10 December 2026, with a picture of the layer rows of Add
> a place)
>
> The text here doesn't make sense. If you are adding, you don't need source info for the existing ones. (10 December
> 2026, of the same rows, which showed each layer's description from the data)

> If planning trips explain routing logic. That would be subscription feature (11 December 2026, after a summary of
> the night's work in which trips were about to be released free)

> Free trial for a week, monthly sub, subs lose ads (11 December 2026, in answer to the lead session's list of the
> subscription's open decisions)

> But only need to sub for premium features, of which trip planning is the first (11 December 2026, a minute later)

> Don't build route service for now, will discuss more later. (11 December 2026, after the lead session said the
> design's route service would be a server of our own)

## Requirements

| Id | Requirement | How we know it is met |
|---|---|---|
| REQ-01 Stack | Nuxt 4 single-page app wrapped by Capacitor 8, Android first; Pinia; shared framework-free TypeScript in `core/`; a Go HTTP server with SQLite in `server/`; Vitest, vue-tsc and Playwright; a CircleCI configuration. | The repository builds with those tools and no others do the same job. |
| REQ-02 Installable | A debug APK is produced by one command and installs on an Android phone with nothing else set up. | The APK installs and starts on an emulator in the test run; the command and the file's path are in the handover. |
| REQ-03 See places | On first start, with or without a connection, the map shows places as pins and clusters, a list shows what is in view or nearest, and a place card shows the name, layer, where it is, what it is, the facts the web card shows, where the facts came from, "last seen", directions and more-info links. Photos load only when online, each credited with author, licence and source. | Browser tests on the fixture database; emulator test on the full database. |
| REQ-04 Filter like the web | Layers in folded groups with all on, all off and "find a layer"; highlights only; hide visited; want to visit only; access; text search; "places near" a searched place or my position with a distance slider and a nearest-first list. Choices are remembered. Every row of `research/web-parity.md` marked "match" or "adapt" is met. | Unit tests of the filter logic against the web's rules; browser tests per filter. |
| REQ-05 Offline database | The app carries a copy of the whole place database (no images) and works from it with no connection. When online it checks for a newer copy, downloads it, verifies it and swaps it in without losing the person's own data. | Tests with the network switched off; update tests including a corrupt or interrupted download. |
| REQ-06 GPS offline | When the app gets the person's position because they asked for it, the map goes to them and zooms in. With no connection the app shows the person's position, the distance and direction to places, and a nearest-first list; a place can be navigated to by distance and bearing alone. | Browser tests with an injected position and the network off; emulator test with injected positions. |
| REQ-07 Sign in by email link | A person signs in by typing their email address and opening the link sent to it; no password. Signing out, expiry, a second request, a link opened on another device and rate limits behave sensibly. | Server tests for every edge case in the design; browser test of the whole flow with captured mail. |
| REQ-08 Reports | Signed in, a person can report on a place, in the manner of geocaching logs: visited it (found it); could not find it; the location is wrong; the location is wrong and it is actually here (a corrected position); something else about it is wrong; what condition it is in; that it needs maintenance; that it has gone. A note can be added. Reports made offline are kept and sent once when a connection returns. A person can see and withdraw their own reports. | Unit tests of the outbox; server tests; browser tests online and offline; no duplicate after a retry. |
| REQ-09 Visited and wishlist | Without an account the app is for looking: nothing can be marked or logged. Signed in, marking a place visited or wanted works at once, offline or not, and is kept on the phone and with the account. (Changed on 9 December 2026: until then marking needed no account.) | Unit and browser tests: signed out, the marking buttons lead to sign-in and write nothing; signed in, a mark survives a restart and reaches the account. |
| REQ-10 Review | The owner can see what has been reported, accept or reject it, and export accepted corrections in the form `scripts/layers/apply-corrections.mjs` already reads, so the map is corrected for everyone by the existing build. Free text and moved pins are not shown to other people until accepted. | Server tests; an export round-trip test through `apply-corrections.mjs`. |
| REQ-11 Suggest a data source | Tucked away (not on a main screen), a person can suggest a new source of places: what it is, where it is, what it covers and its licence if known. | Browser test; server test. |
| REQ-12 Nearby alerts | The phone can follow its position while the app is not on screen and buzz when the person comes near a place they would care about, with a rich notification: the place's name, layer and distance, a picture when one can be fetched (with its credit), and actions that work from the notification. A place buzzes once, not every time. The person chooses whether alerts are on, for which places and how near. The app offers alerts on first start, with a plain explanation before the phone's own questions, and does not wait to be found in a menu. Alerts are for when the person is on foot: at driving speed the phone stays quiet (REQ-21). | JVM unit tests of the choosing and cool-down logic; emulator test with injected positions that reads the notification back. |
| REQ-13 Usage rights | Only the licensed sources already in the map are used. Every source is credited in the app, every photo with its author and licence, and each record's source id and fetch date stay available. Map tiles are used within their provider's terms. Nothing from sources the README lists as not allowed. | A review pass against the README's usage table; a test that every layer's attribution is shown. |
| REQ-14 Privacy | Position is used on the phone. It is never sent to our server, except with a report: a visit report carries the phone's position and its accuracy unless the person switches that off, for the owner's eyes only, to help place things. With online map detail on, the map's tile server can tell which area the map is showing, as with any online map; the app limits this while it follows the person and says so plainly. Planning a trip sends its two ends to the routing service, which the notice also says. The server stores the least it can. A person can delete their account and get a copy of their data. A privacy notice says all this in plain words. | Server tests; review pass. |
| REQ-15 Tests | Automated tests at every level: shared logic, app logic and components, server, native plugin logic, browser end to end against the real server, and a start-up test on an Android emulator. One command runs them all. | `make verify` passes from a clean checkout. |
| REQ-16 Review | Several rounds of adversarial review by independent reviewers, each finding checked before it is acted on, each fix with a test that failed before it. | The review log in `docs/app/reviews/`. |
| REQ-17 Unattended | Decisions are taken and written down rather than asked; anything only the owner can supply (a public server address, mail sending, store accounts, signing keys) is listed in the handover with the default taken. | `docs/app/handover.md`. |
| REQ-18 Advertisements | The app has one place on screen where an advertisement can be shown. It is stuck to the bottom of the screen, never covers the map's credits or controls, is plainly labelled as an advertisement, and shows a placeholder when there is nothing to show. | Component and browser tests of the slot with and without an advertisement; the privacy notice says what an advertisement can and cannot learn. |
| REQ-19 Website | A placeholder website at the app's own address whose main message is to install the app (Android first, iPhone to follow). It includes the web map at reduced function, credits every source as the map does, and links to the privacy notice. | The site's own tests: it loads, the reduced map draws places and has none of the removed functions, the calls to install are present, every source is credited. |
| REQ-20 iPhone | An iPhone build of the app, made by CircleCI on a Mac runner, delivered to TestFlight. | The CircleCI pipeline builds, tests and uploads it; the build appears in TestFlight. |
| REQ-21 Alerts by what you are doing, and trips | On foot, the phone buzzes within a chosen distance of a place (REQ-12). Driving, it stays quiet. For a journey, the person puts in a destination, sees the likely route, and gets a list of the places within a chosen detour time of it, with no buzzing; chosen places can be handed to the phone's navigation app as stops. | Engine tests for quiet at driving speed; unit tests of the detour rules against recorded routes; browser tests of the trip screens with a stand-in router; one real route checked by hand. |
| REQ-22 Photos and comments (third wave) | Signed in, a person can add photos and comments to a place, taking a photo with the phone's camera or choosing one. Uploads use Uppy and survive a poor connection. Nothing a person sends is shown to anyone else until the owner has reviewed it on the server. Every photo shown is credited, under a licence its taker agreed to. | Server tests of the upload, the review queue and what is public; app tests of taking, choosing, queuing offline and sending once; a browser test end to end; the store declarations updated for the camera and for photos. |
| REQ-23 Submit a new place (later) | Signed in, a person can propose a place the map does not have: where it is, which layer it belongs in, a name and a note. From the moment they send it, it is on their own map and lists, on every phone they sign in on, marked as theirs with its state (waiting, accepted, not accepted), and it stays there whatever the owner decides. Nobody else sees it until the owner has reviewed and accepted it on the server; an accepted place joins the public data at the next data update. | Server tests of the review queue and of who can see what (the sender always; others only after acceptance; a place not accepted never public but still its sender's); app tests of proposing offline and sending once, and of the person's own places on the map in each state; a browser test end to end; the export that carries accepted places into the map's data, credited. |
| REQ-24 About the owner, on the website | The home page has a section, "Why I'm building this", in the owner's own voice and with his picture, in the manner of the same section on the site of his other app; the header links to it. It says only what he has said himself. | The site's test WHY-01: the heading, his name, the things he likes to find in the words he chose, how the map began, what the app is for, his picture drawn with a name, the link to his other project as he words it, its place on the page, and the header's link from another page. |
| REQ-25 Premium, a subscription | One subscription, "Premium", is needed only for premium features; everything the app does today stays free. Trip planning (REQ-21's second part: a destination, the route, the places within a detour of it, stops handed to Google Maps) is the first premium feature; others may follow under the same subscription. It is paid monthly, with a free trial of a week; a subscriber sees no advertisements. "Quiet when I am driving" stays free. The route and the travel times come from a route service that may be used for a paid feature. | Not built. The design is `design/subscription.md`; the price, and the owner's agreements with both stores, are still his to give. |
| REQ-26 The server can make an old app update | The owner can set, per platform, the oldest version of the app the server works with, and a version people are told to update to, on the server itself, with no new release and no restart. An app older than its platform's minimum shows one full screen, Update Interesting Rocks, whose button opens the app's page in the store, and nothing else can be used until it is updated; nothing the person has saved on the phone is lost. An app older than the recommended version shows one line that can be put away. The app asks at start and when it comes back, so a phone that makes no other request is told too. | Server tests of the rule (SV-APPV), the gate and the endpoint; app unit tests of the check, the block kept across restarts for that version, the store links and the line. `docs/app/app-versions.md` says how to set a minimum and when not to. |

## Readings taken where the request was open

These are decisions, written here so they can be corrected in one place.

1. **Name and id.** The app is called Interesting Rocks, like the site. Its application id is
   `io.github.edwh.interestingrocks` (from the site's own address); the name and id live in one place and
   can change before any store release.
2. **Where it lives.** In this repository on branch `places-app`: `core/`, `mobile/`, `server/`,
   `docs/app/`. The website's files are untouched, and nothing is pushed or published by the build.
3. **No public server yet.** The server is built, tested and packaged for a small Linux machine, but
   putting it on the internet needs an address, a certificate and a way to send mail, which are the
   owner's to choose. Until then the app does everything that needs no server; sign-in, sending reports
   and suggestions are proved against a server run by the tests, and reports queue on the phone.
4. **Database updates are static files.** The place database is built by a script beside the existing
   layer build. The app ships with a copy inside it and, when online, looks for a newer one at an address
   that can be the server or any static host.
5. **Android first.** Background location and notifications are native Android code. An iPhone build
   cannot be made on this machine, so iOS is left as a later step and the shared code keeps it possible.
6. **Reports are reviewed before they change the map.** Counts and dates ("found on…", "two people could
   not find it") may be shown to everyone; notes and moved pins wait for the owner.
7. **No photo uploads** in the first version: only the credited photos already in the data are shown. (Photos from people come in the third wave: reading 21.)
8. **Alerts run while they are switched on.** "Track location and buzz when near something" is a mode
   the person starts and can leave on for days: a visible, stoppable background service, which needs no
   permanent background-location permission. After the phone restarts it asks to be resumed with one
   tap. A mode that is on from the moment the phone boots, with no tap, needs that permission and a
   different mechanism, and is left for later.
9. **No server push.** Alerts are made on the phone, so no push service or third-party account is
   needed.
10. **Online map detail and position.** With online map detail on, the tile server can tell which area
    the map is showing. That is true of the website too. While the app follows the person it asks for
    coarser tiles only, and the privacy notice says what the tile server can learn (decision I-18).
11. **Advertisements.** One banner-sized slot stuck to the bottom of every screen that shows content,
    showing a placeholder until there is an advertisement. It can be filled from a short list the owner
    publishes beside the data files (words, perhaps a small picture, and a link), chosen on the phone
    without using anything about the person. "Set up if you can" is read as Google AdMob: the app can be
    fitted with it behind the same slot, but opening the AdMob account means accepting Google's agreement,
    which is the owner's to do, and network advertisements need a consent screen and a changed privacy
    notice (decision I-21).
12. **The website.** interesting-rocks.org gets a placeholder site whose main message is "get the app"
    (Android first, iPhone to follow), with the web map folded in at reduced function: the best-known
    places only, no searching near a place, no visited list or wishlist, no corrections and no GPX, each
    replaced by a pointer to the app (requirement REQ-19).
13. **The iPhone build** starts after review round 2. CircleCI builds what is on GitHub, so the app's branch
    is pushed to the map's own public repository first (the code has been written as public, under the
    map's licence, from the start). Bundle id the same as the Android package. The first iPhone build has
    the map, the offline data, filters, the place card, visited and wishlist, and alerts while the app is
    open; alerts with the app closed need native iPhone code and come after (decision I-22).
14. **Trips.** "The Google Maps route that I'm likely to take" is read as: the likely road route, drawn on
    our own map, with a button that opens the journey in Google Maps with the chosen places as stops.
    Google's terms do not let its routes be drawn on another map, so the route comes from an open router
    whose answer is in nearly every case the same road. Working out a route means sending its two ends to
    the router; the privacy notice says so (decision I-23).
15. **Mail.** The sign-in and other mails are designed properly: laid out with MJML and compiled into the
    server, in the app's look, with no remote pictures and no tracking (decision I-24).
16. **Read only unless signed in.** "No check in" is read as: without an account nothing of the person's own
    can be written: not a visited mark, not a wishlist entry, not a visit log or report. Looking, filtering,
    searching, navigating and nearby alerts need no account. The marking buttons stay visible and lead to
    sign-in. Marks made on a phone before this rule (the first test build) are kept and join the account at
    the first sign-in (decision I-25).
17. **Zoom to me.** Tapping the locate button now ends with the map centred on the person, zoomed in to
    street level and following, as soon as the first position arrives; it no longer needs a second tap. When
    the app starts with location already allowed, it opens on the person's position, unless it was opened by
    a link to a place or the person has already moved the map (decision I-26).
18. **The app asks.** "Hadn't asked for continuous location tracking, push notifications" is read as a fault
    found on the phone: the first build never asked to follow the person's position or to send
    notifications, because it asked only when nearby alerts were switched on from the menu. Now the first
    start offers nearby alerts: one screen of explanation, then the phone's questions about notifications
    and location, then following starts. "Continuous" stays as reading 8 has it: following runs with the
    screen off and the app closed until it is stopped, with a notice that stays on screen, and does not use
    the "allow all the time" permission (decision I-27).
19. **Beta on Google Play's open track.** The owner chose open testing: anyone with the link can join, and
    Google reviews the app first. The store listing and every declaration are filled in from
    `store/play-declarations.md`, where each answer has its reason, and the app is sent for review with the
    build that has sign-in, reports, the advertisement slot and the new icon. The website says the app is in
    beta testing and carries the join link once Google has approved it. Production release is not part of
    this.
20. **The logo.** The owner's picture is used whole on the store listing, and adapted for the phone's icon
    shapes: the rocks and the magnifying glass in the middle on the same green, without the gold frame that
    a round icon would cut through. Later the same day the owner sent a simpler logo ("Simpler logo for
    everywhere but lose some of the margin"): the rocks and the glass on a cream square, with no frame, rays
    or flag. It replaces the first everywhere, the emblem drawn larger than in the picture
    (`scripts/app/brand/README.md`).
21. **Photos and comments** come in the third wave, after the build with sign-in and reports. This replaces
    reading 7 ("no photo uploads"). They follow the same rule as notes and moved pins: held on the server
    until the owner accepts them. Because the map credits every photo with its author and licence, a person
    agrees to a named open licence when they send one. Where a photo was taken, and how accurate that
    position is, is sent with it, because it helps to place things; the person is told and can switch it
    off for a photo. The owner sees it when reviewing; other people never do. The camera permission is asked for at the moment a photo is taken,
    never before (decision I-29).
22. **Submitting a new place** is for a later wave, after photos and comments. A proposed place is its
    sender's own from the moment it is made: they see it on the map and in their lists, on every phone
    they sign in on. "Even if rejected" is read as: a proposal the owner does not accept stays visible to
    its sender, marked as not accepted, until they remove it themselves; it never becomes public. Until the
    owner accepts it nobody else sees it, and it is in no public status, export or data file. The position
    is the phone's fix with its accuracy, or a pin the person places. The sender says it is their own
    observation and agrees to its publication; the app warns of a place already on the map nearby
    (decision I-32).
23. **A section about the owner on the website** (REQ-24). Read as: on the home page, before the closing call to
    install, a section headed "Why I'm building this", written in the first person, with his picture beside it and
    a link to it in the header (not on a phone, where three links do not fit beside the name). The model is the
    section of that name on the site of the owner's other app: the picture is the one he publishes there, and the
    last paragraph (that he builds such things in his spare time, and his other project) is his own published
    wording. The rest says only what he has said in asking for this map and app: that it began as a map of Andy
    Goldsworthy's works for planning days out; that he then wanted the other things of that kind on one map,
    only from collections whose terms allow it, each credited; that the app is to help him stumble across things
    when out, with the map kept on the phone; and that he would like it to grow, with geocaching as the model,
    into people saying whether a thing is still there and what state it is in. Nothing else about him is
    stated: no surname, address or place. The words are his to change, and he changed them the same night:
    "Get moved. Add "Don't we all?". Drop second paragraph, advert should be advertisement, mention milestones
    and manicules." and then "Keep a brief thanks for the patient and generous mapping that many people have done
    over the years, and invite people with datasets to contact me." So the paragraph about where the lists come
    from is cut down to that thanks and that invitation (the project's contact address, which reaches him; the
    credits page lists the sources), milestones and manicules are among the things he likes to find, and the
    sentence is added.
24. **Following the position must be efficient** ("only local data, no repeat queries unless moved enough"; it
    belongs to REQ-12). Checked against the code on 10 December 2026 and found to be so already, so nothing was
    changed: the Android service reads only the points file on the phone (and the phone's own database for the
    name of a place about to be told); it asks the system for a position only after a movement that depends on
    how near the nearest place is (5 m under 300 m, 30 m under 1 km, 75 m under 3 km, 150 m beyond, 50 m once
    the phone has been still for 3 minutes: `alerts.md` 4.7, `Policy.planLevels`), and keeps the wide search for
    the nearest place until the phone has moved 150 m or 2 minutes have passed (test JV-ENGINE-57). The only
    use of the network is the picture of an alert. Left open and said to the owner: while the app is on screen
    every position the system gives is checked (locally), with no gate on movement; a gate there would change
    the rules both engines share and their recorded traces, so it would be a change of its own.
25. **The website says what the app does today** (REQ-19; found on 10 December 2026 while answering the owner's
    "What happens to reports?"). The home page still listed logging a visit and reporting under "What is coming",
    though both have been in the app since reports were built, and it said "Your position stays on your phone",
    which stopped being exactly true when a report began to carry the phone's position (I-31). Now: "Say what you
    found" is among the things the app does, with the sentence "A report says where your phone was, which helps
    to put the pin right. You can untick that."; the account feature is headed "Look around without an account";
    and "What is coming" lists what is still to come (suggesting a place, photos and comments, journeys). Site
    test LOG-01.
26. **What CircleCI is for** ("Android should be testable locally, don't need that. CI is only for IOS test and
    build."). Read as: CircleCI builds and tests the iPhone and iPad app, which needs a Mac, and nothing else;
    nothing runs on a push; every other check is `make verify` on the build machine, run before a release and
    before an iPhone build is asked for. REQ-01's "a CircleCI configuration" is now that pipeline alone.
27. **The map follows the person after the centre button** ("Make sure if you've hit the centre button then the
    map pans as you move"; REQ-06). Following was built and tested, and on the emulator with the release build it
    worked; but three things made it fail in the hand. (a) On Android the app asked for a position only every 20
    seconds (the position plugin takes the timeout for the interval when none is given), so the map moved in
    jumps and its note said the position was lost whenever one came late: now every 2 seconds while the app is on
    screen. (b) A zoom by hand, the + button included, ended following without a word: now it does not, and each
    zoom ends back on the person; the online tiles stay coarse while the map follows (I-18), which is the price
    of not telling the tile server the exact spot. (c) With positions coming often, anything the person sent
    the map to look at (a cluster, a place from the list) would have been pulled back within two seconds: such
    a move now ends following, as a drag does. And, by his rule of the same night ("no repeat queries unless
    moved enough"), what is looked up from the position (the list, Places near me) waits for 25 m of movement,
    and the nearest-place read behind the debug beacon is not made at all in a release build.
28. **The owner is told when there is something to review** ("Add email review notification, no more than once
    per hour"; it belongs to REQ-10). Read as decision I-40 records it (`design/server.md` 8.6): one mail to each
    reviewer's address when something new has come into the review queue or the list of suggested sources; no
    other for an hour, whatever arrives, and what arrives meanwhile is counted in the next; none at all while
    nothing new has come in, however long the queue (it is not a reminder). The mail holds counts and the link to
    the review page, and nothing a person typed, no place and nothing about who reported. The setting
    `REVIEW_NOTICE_MINUTES` (60 unless set; 0 is off; less than 60 is refused). Server tests SV-NOTICE-01 to 14.
29. **The app is offered in every country** ("Can you relax countries to worldwide? Not sure there's any reason
    not to?"). A store setting, not a change to the app. The two countries (the United Kingdom and Ireland) had
    been a default taken for the first release, because the places are in Britain and Northern Ireland; nothing
    in the licences of the data, the privacy notice or the stores' rules ties the app to them. Read as: every
    country and region each store can offer a free app in, on production and on open testing. Left out: mainland
    China on the App Store, where Apple asks for a filing number from the Chinese authorities that only the owner
    could obtain. What a person abroad sees is the whole map on first start and "No places here" around
    themselves; saying plainly where the places are is the follow-up. Outside the United Kingdom and Europe
    Google's consent kit shows no form, and the app asks for an advertisement only once that form has been
    answered (`mayAskForAdverts`, `mobile/app/lib/ads/banner.ts`): so no advertisement is shown there at all, and
    the strip shows the app's own line. (The lead session first told the owner that adverts would show there
    without a form; that was wrong and was put right the same morning.) Whether adverts should be asked for
    where no consent is needed is his to decide: it would change that rule and the privacy notice's sentence
    about the form, and in the American states that give an opt-out Google's ready-made message would then be
    wanted. His second sentence of the same night ("No need to worry about tile load
    until we have actual users") takes the load on OpenStreetMap's tile servers off the list of things to settle
    until the app is in real use. What was done on each store: `play-release.md` and `store/app-store.md`
    section 6.
30. **The Listed buildings pin** ("Icon for listed building looks too much like a museum. Options?", then "Two
    old houses and yes to museum change"; it belongs to REQ-04). Listed buildings are drawn as two old houses,
    and Museums and galleries take the classical front that Listed buildings had, in place of the picture frame:
    in the app from version 0.3.2 and on the website's map at once. Read as a change to how the two layers are
    drawn everywhere a layer's glyph appears (pins, the filter rows, the list, the place card, the website's
    band of pins), not to their names, colours or data. The places database is left naming the old glyphs, so
    that a phone still on an older version of the app goes on drawing them (`design/ux.md`, under the layer
    groups).
31. **Photos on a visit log first, comments second** ("Did you add photo upload for visit logging?"; REQ-22). Not yet:
    it was to start once the release in hand was out. Read as: the third wave's first stage is photos added to a visit
    log on Log a visit, taken with the camera or chosen from the phone, checked by the owner before anyone else sees
    them, then shown on the place credited under CC BY-SA 4.0, with what the stores require of shown user content
    (rules accepted first, reporting by anybody, hiding a person's photos, the owner taking down and muting, a
    published contact); that stage can be released alone. Comments that other people can read come second, through
    the same review. The design is `design/photos.md` (decisions I-29, I-41 to I-43).
32. **Proposing a place comes next** ("Does it let you add places yet?"; REQ-23). Not yet. Read as: proposing a new place
    is built next, before comments (reading 31's second stage), because he asked for it by name and comments he has not
    asked about since. Its first stage, releasable alone: a signed-in person proposes a place (where it is, its layer or
    "not sure", a name and a note), sees it at once as theirs on every phone in every state, the owner checks it on the
    review pages, and an accepted place joins the map for everyone at his next data update, credited "Added through
    Interesting Rocks" with no name, under CC0. Photos with a proposal come a step later. Reading 22 stands, except that this now comes before comments. The design is
    `design/new-places.md` (decisions I-32, I-44 to I-46).
33. **One example photo, put there by the operator** ("Find a second photo of somewhere, with suitable rights,
    and do it yourself"). The stores' reviewers must be able to find a photo from a person, with "Report this
    photo" under it, and the owner could not send one. Read as: one photo by somebody else, under the very
    licence the app's own photos carry (CC BY-SA 4.0, so nothing is relabelled), with a named author, of a place
    that already has photos; sent through the app's own upload route under an account of the operator's own
    (never the owner's, never the stores' test account), accepted, credited to its author in the app, and its
    source given with a link on the website's Credits page (the app's credit line for people's photos has no
    place for one). It is REQ-13's rule applied to one photo: a licensed source, the credit shown, the source
    and the day recorded (`store/app-store.md`, section 13). It can be taken away again at any time.
34. **Comments come next, after adding a place** (REQ-22's second stage; reading 31). Adding a place was built and
    released on 10 December as version 0.5.0 (reading 32), so the stage reading 32 put after it is built next: comments
    from people on a place. Read as: signed in, a person writes a short plain text about a place on its card; it is
    theirs at once, offline too, in every state, until they remove it; the owner checks it on the review pages before
    anyone else sees it and accepts it as written or not, with a reason; an accepted comment is shown on the place to
    everyone with the name the person chose and the day, under the photos' licence (CC BY-SA 4.0), as REQ-13 credits a
    photo; anybody can report a comment and hide a person's photos and comments on their phone, and the owner can take
    one down and mute its writer, as the stores require of shown content from users. "Comments" is read as remarks
    about the place, not a conversation: no replies, likes or editing in this stage. The note of a visit log stays
    private, as reading 31 said. Releasable alone as version 0.6.0. The design is `design/comments.md` (decisions
    I-47 to I-52).
35. **The note of an added place is public, and may be edited** ("Terms for adding a place say your note itself is
    not shown, unclear what this means", then "Note when adding will be public, may be edited."; REQ-23). The design
    had kept the note for the person who checks the place, who could write a description from it; the owner, reading
    the terms on his phone, found that unclear and settled it the other way. Read as: what a person writes about a
    place they add is shown with the place as its description once it is accepted; the person who checks it may edit
    it first, or leave it out; it is published under CC0 with the name and the position, with no name of its sender;
    where the phone was stays private. The terms, the hint under the note, the line on the person's own card and the
    privacy notice say so. The first terms (version 1, in app 0.5.0) said the note itself would never be published,
    so the new terms are version 2: an updated phone shows them once more before the next place, and a place sent
    under version 1 keeps what it was promised (the review page does not offer its note as the description). Decision
    I-53.
36. **The layer rows of Add a place** ("Looks. Like. Icon and select are not vertically centred"; "The text here
    doesn't make sense. If you are adding, you don't need source info for the existing ones."). Read as: in "Which
    layer", the round button and the layer's pin sit on one line, centred on the row; and each row says what belongs
    in that layer, in words written for someone choosing where a new place goes, not the description of where the
    map's existing places came from.
37. **Journeys are built next, as two slices** (REQ-21; reading 14). Comments were built and released on 10 December as
    version 0.6.0 (reading 34), and the website lists journeys as the one thing still coming. Read as: first, released
    alone, "Quiet when I am driving": once the phone has really travelled faster than about 25 mph, alerts stay quiet
    until the person has walked about 80 m (five minutes at most), so most traffic lights no longer buzz (a car at
    walking pace, as in a slow car park, cannot be told from a walker and is not mended); it needs no new permission
    and changes no store answer. (The rule first designed, two minutes at walking
    pace, was reviewed three times before release and is in its fourth form: review 5, decision I-63.) Then trips: a destination, the likely road route drawn on the map, the
    places within a chosen detour time of it in route order, no buzzing, and the chosen places handed to Google Maps as
    stops. The route comes from the free public service of FOSSGIS e.V. in Germany, asked by the phone. Its terms
    permit commercial use where the service is not a substantial part of the offering; a trip is one optional screen
    of a map of places with a handful of users, so the use is read as allowed although the app now shows Google's
    advertisements. One file on our server can switch trip planning off or to another service without an app update,
    and a route service of our own follows if journeys become common or the service objects. The owner may say
    otherwise. The design is `design/trips.md` (decisions I-23, I-54 to I-57).
38. **What the fourth review found is put right and released without asking** (REQ-16: "lots of phases of adversarial
    review"; "get a public testing version out, keep improving"). Photos, adding a place and comments went out on 10
    December before anyone independent had read them, by the owner's rule of shipping first. Read as: the review
    follows at once, and what it finds is corrected and released like any other update he asked for, with a plain
    account of what is in it. Three reviewers read the released source that night: 25 findings, each checked by the
    lead session; 23 corrected, each with a test that failed first; 2 left as they are and said in the privacy notice
    (decision I-62). The server's corrections were live by 01:27 UTC on 11 December; the app's are version 0.6.1.
    Two of the corrections are choices the owner may want otherwise. A photo or comment that is already shown is
    hidden from everyone, before he has looked, only while three different signed-in accounts have reported it
    (decision I-58; before, any three reports did it, and one person could send all three). And the name to credit
    and the agreement to the rules belong to the account, not the phone (decision I-59), so every person is asked for
    both once more after the update. The record is `reviews/review-4-content-from-people.md`.
39. **Trips are to be paid for; their release is held** ("That would be subscription feature"; REQ-25). Said on 11
    December when trips were built, reviewed twice and one step from release as a free version 0.8.0. Read as:
    planning a trip is a feature for subscribers; nothing of trips is released until the subscription exists;
    "Quiet when I am driving", already released free that morning as 0.7.0, stays free, since he said nothing
    against it and it is a setting of the alerts everybody has. Read also as changing the route service: the free
    public server of FOSSGIS e.V. permits commercial use "only … if the use of the services does not constitute a
    substantial part of an online offering" (decision I-54 read a free, optional screen as allowed), and a feature
    people pay for is that substantial part, so a paid trips feature needs a route service of our own or one that
    is paid for. What only the owner can decide or do: the price, the period and any free trial; whether
    subscribers also lose the advertisements; the paid-apps agreements, bank and tax details in both stores; and
    the cost of a route service. Nothing paid is created in either store and nothing is rented without his word.
    The first half of his message ("If planning trips explain routing logic") is read as a question to the lead
    session, answered to him that day: how a trip's route and detours are worked out. If he meant that the app
    should explain it to the person, the trip sheet's words are where that goes.
40. **A week's free trial, a monthly subscription, no advertisements for subscribers** ("Free trial for a week,
    monthly sub, subs lose ads"; REQ-25). His answers to three of the six decisions the design left him
    (`design/subscription.md`, section 14). Read as: one period only, a month (no yearly version); a free trial of
    seven days for a person who has not had one, set up as each store's own trial offer, and said on the offer
    screen before the button ("free for 7 days, then the price a month, until you cancel"); while a person is
    entitled, the trial included, the app shows no advertisement and asks Google's advertising kit for none.
    Still his to give: the price; whether a server may be rented for the route service if the present one lacks
    room; Apple's Small Business Program; and the paid agreements, bank and tax details in both stores, which only
    he can complete.
41. **The subscription is for premium features in general; trip planning is the first** ("But only need to sub for
    premium features, of which trip planning is the first"; REQ-25). Read as: what is sold is not "Trips" but one
    subscription to the app's premium features, of which there is one today; a person needs it only to use a
    premium feature, and everything free today stays free for everybody, with advertisements. So the product, the
    entitlement and the words are general ("Premium": the name is the lead session's, his to change), a premium
    feature is marked as such where a person meets it, the offer lists what Premium gives today (planning trips; no
    advertisements) without promising what is not built, and a later premium feature joins the same subscription
    with no new product in either store.
42. **No route service is built for now** ("Don't build route service for now, will discuss more later."; REQ-25,
    REQ-21). Read as: the design's choice of a route server of our own (`design/subscription.md`, section 4) is a
    recommendation he has not taken; nothing of it is built, installed, rented or measured on a server until he has
    discussed it: not the router itself, not the server's route path in front of it. The comparison of route
    services stays in the design as the material for that talk. Without a route service that a paid feature may
    use, trip planning cannot be released, so Premium has no feature to sell yet and its release waits too. What
    does not depend on the route service may still be built: the subscription itself (the offer, the purchase, the
    server's check of it, no advertisements for a subscriber) and the mends to the trips screens the emulator
    found. He has not asked for that to stop; if he does, it stops.
43. **The server can force an old app to update** ("make sure we have a min app version upgrade forcing code as per
    eg booktastic"; REQ-26). Said on 19 December 2026. Read as Booktastic's minimum app version (its commit b94e181),
    adapted to this app: a minimum and a recommended version per platform, kept in the server's database and changed
    with `rocks-server app-version` on the host, read again within 10 seconds; below the minimum every request but
    health, the account and the rule itself is refused with 426, and the app shows only an Update screen until it is
    updated. What differs from Booktastic, and why: the version and platform travel in the User-Agent this app has
    always sent (D-API-07), not in new headers, so every released version is covered already and the web view's
    photo upload needs no change to what the server allows; for the same reason there is no "hard" minimum for
    apps that name no version, because none do. The app asks the rule at start and on coming back (at most every
    six hours), since many people never sign in and make no other request. The Update button opens the store's
    https listing, which each phone hands to its store app, because the app opens only https links. Built on
    branch `min-app-version`; it reaches people only with the next release, and no minimum should be set until
    that release is the one in use (`docs/app/app-versions.md`).
44. **The Milestone Society's records go into the app** ("put it live"; for Apple, "go straight to that release"; REQ-05,
    REQ-13). Said on 28 December 2026, when he was told that the app had only the open milestones and the website the
    Society's as well. Read as: the next release, 0.11.0, carries the Society's records in both stores, with the credit its
    permission asks for on each record and in Credits; and on the App Store it takes the place of 0.10.0, still waiting for
    review, rather than following it. It ends his hold of 19 December on store releases for the Society's review. Two
    things done with it that he did not ask for: the 162 milestones known only to OpenStreetMap are left out beside the
    Society's, for OpenStreetMap's licence could otherwise ask for the Society's list to be shared; and marks and visits on
    a milestone, or on a place that changed its id in 0.10.0, follow it to its new record. How it is built and released is
    in `society-data.md`.
45. **Five things asked for while out with the app** (28 December 2026; REQ-09, REQ-12, REQ-13): start exploring from the map;
    the lasting notice names the place; Mark as visited in sight on the card, with the comment part of it and fewer buttons;
    the card opens by itself at a place; and a visit can be shared, then or later, with its words, its photo and a preview,
    crediting the website. How each was read is decision I-71. Also his: "Image where added", read as the photo the person
    took going with what they share.
