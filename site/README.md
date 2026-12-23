# The Interesting Rocks website

The public site at https://interesting-rocks.org (requirement REQ-19, reading 12 in
`docs/app/requirements.md`). Its whole message is: get the app. It has

- a **home page** with the calls to install (the Android app in beta testing, or on Google Play once that address is
  set; the iPhone app to follow, or its TestFlight beta, or the App Store once those addresses are set), real
  pictures of the app, what the app does today, where the places come from, what is coming, and the owner's own
  account of why he is building it (see "Why I'm building this");
- a **reduced web map** at `/map/`, with a bar that stays on screen steering to the app;
- a **credits and licences page** at `/credits/`;
- a **help and support page** at `/support/` (the support address given on the App Store listing): the contact
  address, deleting an account, the privacy notice, where the places come from; linked from the footer;
- a page not found (`404.html`), favicons, a social-card picture, `robots.txt` and `sitemap.xml`.

It is a Nuxt site generated to static files (no server code runs). There is no analytics, no cookie, no third-party
font or script: the fonts are the app's own, bundled. The page requests only go to the site itself, and the map page adds
the OpenStreetMap tile server, the Wikimedia Commons photo hosts and, for the Milestone Society's records, Geograph's
photo API and picture server.

The site's own files are in `site/` and `scripts/site/`. The full web map (`index.html`, `style.css`, `js/`) and the data
(`data/`) are not changed by it.

## What is where

| Path | What |
|---|---|
| `app/pages/index.vue` | the home page |
| `app/pages/map.vue` | the reduced map and its place card |
| `app/pages/credits.vue` | credits and licences, made from `data/layers.json` |
| `app/pages/support.vue` | help and support |
| `app/pages/not-found.vue`, `app/error.vue` | the page not found (written out as `404.html`) |
| `app/components/` | header, footer, the calls to install (`InstallCalls.vue`), the bar on the map page (`AppBar.vue`), pins |
| `app/lib/store.ts` | the Android call and its three states (ask to join the beta, join link, store link), the iPhone call and its three (to follow, TestFlight link, App Store link), and the lines that name both |
| `app/lib/map/` | pins, the source links and licence links (the full map's wording), Geograph photos for the Milestone Society's records (`geograph.ts`), types |
| `app/lib/society.ts`, `society-count.ts` | the Milestone Society's credit, its record numbers, and how many places come from its records |
| `app/assets/site.css` | the look: the app's colours and fonts, the shapes of the web map |
| `public/images/app-*.webp` | pictures of the app (see "Pictures") |
| `public/images/edward.webp` | the owner's picture, beside "Why I'm building this" on the home page |
| `public/app-ads.txt` | the one line Google's AdMob reads at the root of the developer website named on the store listing, saying which advertising account may sell the app's advertising space (decision I-38, `docs/app/ads-release.md`) |
| `scripts/prepare-data.mjs` | copies the data, fonts, icon drawings and colours from the rest of the repository |
| `scripts/after-generate.mjs` | writes the page not found out in full as `404.html` |
| `e2e/` | the tests; the Milestone Society's cards are tested with two made-up records (`helpers.ts`), as its own data is never in the repository |
| `../scripts/site/` | `build-site.sh`, `deploy-site.sh` |

Nothing from the rest of the repository is kept twice in git. `scripts/prepare-data.mjs` copies, on every build:

- `data/layers.json`, the **tier 1** layer files (`data/layers/<key>-1.json`) and `data/photos` into
  `public/map/data/` (so `/map/data/...`, not `/data/...`, which the web server hands to the app's server);
- `mobile/app/assets/fonts` into `public/fonts/`, and `tokens.json` into a colour stylesheet;
- `core/src/icons/website-svg.json` (the project's icon drawings) for the pins and the logo.

These copies are ignored by git (`site/.gitignore`).

## Build

```
scripts/site/build-site.sh            # install from the lockfile if needed, generate, copy to build/site/
scripts/site/build-site.sh --test     # the same, running the tests on the generated files first
scripts/site/build-site.sh --dry-run  # only says which values the calls to install would use; builds nothing
```

With `SITE_OUT_DIR` set (a folder, relative to `site/` unless it starts with `/`), the script generates the files there
and leaves `build/site/` as it was (the tests use this). Its closing lines say which state each call is in.

Or by hand, inside `site/`:

```
npm ci                 # exact versions from package-lock.json (see "Packages")
npm run generate       # copies the data, generates .output/public, writes 404.html
```

`build/site/` is what to copy to a web server. `build/` is ignored by git.

## Test

```
npm test               # = npm run generate, then playwright test
npx playwright test    # on the files already generated
```

The tests (Playwright, headless Chromium, nothing from the internet: the tests answer the tile and photo hosts
themselves) check, in `e2e/`:

- `generate.pw.ts`: the site generates; every page and picture is there; the data is copied from the repository
  byte for byte and holds only tier 1; no font service, script host or analytics address is anywhere in the output; the
  Android call's three states, and that the two Google Play values count only as Google Play addresses;
- `home.pw.ts`: the calls to install: the Android beta by invitation (the email, its subject, and the sentence beside
  it), the iPhone app to follow; the page is honest about Google Play; the numbers are the data's; logging a visit and
  reporting are said to be in the app, with the position a report carries, and what is still coming says it is coming
  (LOG-01); the owner's own account of why he is building it, with his picture and the header's link to it
  (WHY-01); no exclamation marks; a `/#place-id` link goes on to the map; and, in two more builds, the Android call with
  a public join link for the beta, and with the store address set (with the beta link too: the store link wins); and in
  two more, the TestFlight link set beside the Android beta link (TF-03) and beside the store address (TF-04); in two
  more, the App Store address set beside the Google Play address, with both beta links too (AS-02: both calls link to
  the stores, and no page, place card or page description speaks of a beta or of testing), and beside the Android beta
  link (AS-03); and a build by `scripts/site/build-site.sh` itself from both store address files (AS-05);
- `ios.pw.ts`: the iPhone call's rules and the lines for every pair of states (TF-01, and AS-01 for the App Store
  address), and with no TestFlight link the iPhone call says to follow and nothing speaks of TestFlight (TF-02);
- `build-script.pw.ts`: how `scripts/site/build-site.sh` chooses the store addresses from their files, present, absent
  and invalid, with an address in the environment and with `--test` (AS-04; `--dry-run`, in a scratch copy of the
  script outside the repository);
- `network.pw.ts`: no request goes to any host but the site itself on the home, credits and not-found pages; the map page
  adds only the tile host and the photo hosts; Geograph photos come from the site; no cookie and no local storage;
- `map.pw.ts`: the reduced map draws places from the real tier 1 data; none of the removed controls are there; the
  pointers are; the place card has its photo credit; `/map/#place-id` opens a place, including one of a layer that is
  off at the start;
- `credits.pw.ts`: every layer is named with its source, licence and credit;
- `support.pw.ts`: the support page gives the contact address, how to delete an account (in the app and at
  `/account/delete`), the privacy notice and the credits page, says what is true of the app, and every page with the
  footer links to it (SUP-01 to SUP-05);
- `links.pw.ts`: every internal link and every file a page uses resolves; the page not found is a 404;
- `a11y.pw.ts`: a name for every control, text contrast (light and dark colours), no sideways scroll at 360 by 740 and at
  1280 by 800, the layers panel on a phone, and the keyboard.

Preview and test servers use ports 7480 to 7489 only (`e2e/serve.mjs` refuses any other).

## Preview

```
npm run generate
PORT=7482 node e2e/serve.mjs          # http://127.0.0.1:7482/
```

`e2e/serve.mjs` serves the generated files the way the web server will: a file, a folder's `index.html`, and `404.html`
with a 404 status for anything else. `npm run dev` runs Nuxt's own dev server on port 7482.

## Publish

Publishing is a separate, later step. `scripts/site/deploy-site.sh` prints what it would do and touches nothing:

```
scripts/site/build-site.sh
scripts/site/deploy-site.sh            # only prints: the files, the commands, and the Caddy entry
IR_SITE_HOST=<ssh name of the web host> scripts/site/deploy-site.sh --apply    # copies the files to /var/www/interesting-rocks there (rsync over ssh)
```

When a store approves the app, commit its address file (`scripts/site/android-store-url.txt` or
`scripts/site/ios-store-url.txt`, see "The Android call" and "The iPhone call"), then build without `--test`, read the
closing lines (each call's state), and publish as above.

`--apply` copies the files and checks they arrived. It does not change the web server. The copy uses
`rsync --no-owner --no-group`, so the files belong to the receiving user (root on the host) and not to the sender's user
id. The web server (Caddy on the host) needs the entry that the script prints: the paths that belong to the app's server
(`/v1/`, `/signin`, `/account/`, `/privacy`, `/review`, `/data/`, `/.well-known/`) go to it on `127.0.0.1:8480`, and
everything else is served from `/var/www/interesting-rocks`. The server's own `GET /` and `GET /robots.txt` are
deliberately not sent to it: the site owns those two. Only a 404 is answered with the site's `404.html` (with the
static pages' headers); any other error, such as a 502 from the app's server, is passed on as it is. `/_nuxt/` files,
whose names are fingerprinted, are cached for a year; `/fonts/`, whose names are not, for a day. Put the entry in
`/etc/caddy/Caddyfile` in place of the current one for the domain, keeping the current entry's log block word for word
at the top of the new site block (it then logs the site's own pages with the same filtering), then validate as the
caddy user (`sudo -u caddy caddy validate --config /etc/caddy/Caddyfile`) and reload.

## Why I'm building this

The home page's section `#section-why` (requirement REQ-24, reading 23 in `docs/app/requirements.md`) is the owner
speaking for himself, in the manner of the same section on the site of his other app: his picture
(`public/images/edward.webp`, the one he publishes there), a heading and five short paragraphs, before the closing
call to install. The header links to it ("Why", a plain link to `/#section-why`; hidden up to 480 px wide, where three
links do not fit beside the name). The owner read the words on 10 December 2026 and changed them (his list of things
to find, a paragraph cut down to his thanks to the people who did the mapping and an invitation to people with a
dataset to write to him, a sentence added): they are his. Change them only at his word, and add nothing about
him that he has not said.

## The Android call

The Android app is in beta testing on Google Play, by invitation (Play's internal testing: a tester's Google account
address is added to the list of testers, and that person can then install the app from a link). The Android call has
three states, chosen by **two values**, `runtimeConfig.public.androidBetaUrl` and `runtimeConfig.public.androidStoreUrl`
in `nuxt.config.ts`, which the build reads from the environment:

| State | Set | The call (home page, map card) | The bar on the map page |
|---|---|---|---|
| By invitation (today) | neither | "Android beta / Ask to join by email": an email to `hello@interesting-rocks.org` with the subject "Please add me to the Interesting Rocks Android beta". Beside it on the home page: "To join the beta, email us the Google account address your Android phone uses. We will add you to the testers and send you a link to install the app. We use your address for nothing else." | "Android beta: ask to join", to the home page's "Get Interesting Rocks" section (so the person reads what to send first) |
| A public join link | `NUXT_PUBLIC_ANDROID_BETA_URL` | "Join the Android beta", linking there. Beside it: "Join the beta on Google Play, then install the app from there." | "Join the Android beta", linking there |
| Public on Google Play | `NUXT_PUBLIC_ANDROID_STORE_URL`; a build made to be published takes it from `scripts/site/android-store-url.txt` (see below) | "Android / Get the app on Google Play", the store link; no sentence beside it | "Get it on Google Play" |

```
NUXT_PUBLIC_ANDROID_BETA_URL='https://play.google.com/apps/testing/io.github.edwh.interestingrocks' scripts/site/build-site.sh
NUXT_PUBLIC_ANDROID_STORE_URL='https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks' \
  scripts/site/build-site.sh
```

(or put the address in `nuxt.config.ts` in place of `''`). `scripts/site/build-site.sh` without `--test` sets the beta value to the app's Google Play page by itself (open testing, since 9 December 2026), and `scripts/site/deploy-site.sh --apply` refuses a build that still asks people to join by email. The beta value counts only if it is an
`https://play.google.com/...` address, and the store value only if it is of the form
`https://play.google.com/store/apps/details?id=...`; anything else is ignored. If both are set, the store link wins. In
the first two states the hero line says "A phone app and a map, in beta testing on Android" and the closing section
says "The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow."; with
the store address set they say "A phone app and a map" and "The Android app is on Google Play. The iPhone app will
follow." (With the TestFlight link or the App Store address set these lines change: see "The iPhone call".) The build
script says which state it built.

**When Google approves the app for production.** Commit `scripts/site/android-store-url.txt` holding the one line
`https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks`. `scripts/site/build-site.sh` without
`--test` then sets the store value from it by itself, in place of the beta link, unless either Android value is set in
the environment (that wins). The file counts only if it holds one address of the store form above (spaces and the line
end are ignored); a file holding anything else is named, said to be not used, and the build carries on as if it were
not there. To go back to the beta link, delete the file. A `--test` build never reads it.

The address `hello@interesting-rocks.org` must be a mailbox someone reads; the email is the whole of the by-invitation
process (add the address to the internal testers list in the Play Console, then reply with the opt-in link).

**Google's badge rules.** The wording and shapes here are the site's own and imitate no badge. When the app is public,
Google asks that the link to the store listing use its official "Get it on Google Play" badge, so before launch:

- take the badge from Google's badge generator (the Google Play brand guidelines), in the language of the page, and use it
  as supplied: do not redraw, recolour, crop, animate, add effects or change its text;
- keep the clear space around it that the guidelines give, and do not make it smaller than they allow;
- link it to the app's store listing only after the listing is live;
- say "Google Play and the Google Play logo are trademarks of Google LLC." beside it (the footer is the place);
- do not use the badge, or the words "Get it on Google Play", before then, as the site does not.

Then replace the text call in `app/components/InstallCalls.vue` (and the pill in `app/components/AppBar.vue`) with the
badge image. The terms change, so read the guidelines at that time.

## The iPhone call

The iPhone and iPad app (one universal build) is in beta testing on TestFlight, with a public join link. The iPhone
call has three states, chosen by **two values**, `runtimeConfig.public.iosBetaUrl` (`NUXT_PUBLIC_IOS_BETA_URL`) and
`runtimeConfig.public.iosStoreUrl` (`NUXT_PUBLIC_IOS_STORE_URL`), and is independent of the Android call: every pair of
states reads correctly.

| State | Set | The call (home page, map card) | The bar on the map page |
|---|---|---|---|
| To follow | neither, or neither a valid address | "iPhone / iPhone app to follow", not a link | "iPhone app to follow" |
| The beta | `NUXT_PUBLIC_IOS_BETA_URL`; a build made to be published takes it from `scripts/site/ios-beta-url.txt` | "iPhone and iPad beta / Join the iPhone and iPad beta", linking there. Beside it on the home page: "To join the iPhone and iPad beta on TestFlight, install Apple's TestFlight app, then open the link on your iPhone or iPad." | "Join the iPhone and iPad beta", linking there |
| On the App Store | `NUXT_PUBLIC_IOS_STORE_URL`; a build made to be published takes it from `scripts/site/ios-store-url.txt` | "iPhone and iPad / Get the app on the App Store", the store link; no sentence beside it | "Get it on the App Store" |

The beta value counts only if it is `https://testflight.apple.com/join/` followed by letters and digits, and the store
value only if it is an App Store address of an app: `https://apps.apple.com/`, an optional two-letter country code and
`/`, then `app/`, an optional name and `/`, then `id` and digits, and nothing else (no query, no closing `/`), as in
`https://apps.apple.com/gb/app/interesting-rocks/id1234567890`. Anything else is ignored. If both are set, the store
link wins.

With the store address set:

- the hero line does not name iPhone or iPad ("A phone app and a map", or "A phone app and a map, in beta testing on
  Android" while the Android call is not the store link);
- the closing section says "The Android app is on Google Play, and the iPhone and iPad app on the App Store." (with the
  Android call not the store link: "The Android app is in beta testing on Google Play, and you can help test it. The
  iPhone and iPad app is on the App Store.");
- "What is coming" no longer lists an iPhone app, and the nearby alerts card adds "On iPhone and iPad it buzzes only
  while the app is open.", as with the TestFlight link;
- with the Google Play address set too, no page, place card or page description speaks of a beta or of testing.

With the TestFlight link set (and no store address):

- the hero line says "A phone app and a map, in beta testing on Android, iPhone and iPad" (or "..., in beta testing on
  iPhone and iPad" with the Android store address set);
- the closing section says "The Android app is in beta testing on Google Play, and the iPhone and iPad app on
  TestFlight. You can help test them." (with the store address: "The Android app is on Google Play. The iPhone and iPad
  app is in beta testing on TestFlight, and you can help test it.");
- "What is coming" no longer lists an iPhone app;
- the nearby alerts card adds "On iPhone and iPad it buzzes only while the app is open." (alerts with the app closed
  are Android-only for now: `docs/app/ios-release.md`).

**Where the values come from.** `scripts/site/build-site.sh` without `--test` sets them by itself from two committed
files, each one line (spaces and the line end are ignored):

- `scripts/site/ios-beta-url.txt`, a TestFlight join address, read unless `NUXT_PUBLIC_IOS_BETA_URL` is set. It is
  committed when Apple has approved the TestFlight build for external testing, since the link does not work before then;
- `scripts/site/ios-store-url.txt`, the App Store address, read unless either iPhone value is set in the environment
  (that wins). It is committed when Apple approves the app for the App Store, since the address leads nowhere before
  then. The TestFlight file may stay: the store address wins.

With no such file, or one holding anything else (the script names it and says it is not used), a published build is
as it would be without it: "iPhone app to follow" with neither. To take a link down, delete its file. A `--test` build
never reads them. `scripts/site/build-site.sh --dry-run` says which values a build would use.

```
NUXT_PUBLIC_IOS_BETA_URL='https://testflight.apple.com/join/<code>' scripts/site/build-site.sh
NUXT_PUBLIC_IOS_STORE_URL='https://apps.apple.com/gb/app/<name>/id<digits>' scripts/site/build-site.sh
```

**Apple's badge rules.** The wording and shapes here are the site's own and imitate no badge. Apple offers a "Download
on the App Store" badge, with its own rules (Apple's App Store marketing guidelines): to use it, take it from Apple as
supplied, in the language of the page, keep its clear space and smallest size, link it only to the live listing, and
give Apple's trademark line beside it as the guidelines word it. Then replace the text call in
`app/components/InstallCalls.vue` (and the pill in `app/components/AppBar.vue`) with it. Read the guidelines at that
time.

## The reduced map

The full map (`index.html`, `style.css`, `js/`, unchanged) stays as it was. The site has its own reduced copy, written fresh in
`app/pages/map.vue`: Leaflet 1.9.4 and Supercluster 9.1.0 (the versions the app uses), OpenStreetMap tiles used as the full
map uses them (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`, credited), pins drawn from the same icon drawings.

**Kept:** the map and its clusters; the best-known places only (the tier 1 files); the layers, switched on and off, with
the layer's number of places; a search among the places of the layers that are on; the place card (name, layer, where it
is, the photo with its author, licence and source, the description, the facts and the source lines); every source credited
as the full map credits it (the footer for the layers that are on, and each photo).

**Removed**, each with a pointer to the app where it was:

| Removed | Where the pointer is |
|---|---|
| "Places near" a town or postcode, and "use my location" | a note over the map where the search was: "Places near a town or postcode: use the app." |
| Visited list and "Mark as visited", the wishlist ("Want to visit"), hide visited, want-to-visit-only | one note under the layer list, and the card's "In the app" block |
| Your corrections: move a pin, mark as gone, notes; "Share changes" | not offered; the card says reporting a problem is coming to the app |
| Download GPX | in the same note under the layer list |
| The Filters button (highlights only, access) | not needed: the map is highlights only |
| "Directions", "Show on map", "More info" on the card | left to the app (Which way? and Directions) |

**Decisions the request left open** (so they can be corrected in one place):

1. *Layers that start on.* The layers that are on by default in the full map, except any whose tier 1 file holds more than
   5,000 places (listed buildings, plaques), which start off and say "Large: loads when switched on". The first view is
   6,985 places, about 5 MB of data before compression. The two layers that are off by default in the full map (milestones, war memorials)
   also start off. All 18 layers can be switched on. (`BIG_LAYER` in `app/lib/map/types.ts`.)
2. *Nothing is remembered.* Layers, searches and the open card are not kept in the browser. The site sets no cookie and
   uses no storage of its own.
3. *A place link.* `/map/#place-id` (the form the app shares) opens the place. If its layer is not loaded the other layers'
   tier 1 files are fetched one after another, the likeliest first, until it is found; it switches its layer on. A place not
   in tier 1 gets "That place is not on the web map. The app has all 119,573." with a call to install.
   A link of the form `/#place-id` (the site's root, which the app's share link uses if its site address is the root)
   goes on to `/map/#place-id`. Home page anchors begin `section-` so they never clash with a place id.
4. *The photo hosts.* Photos are loaded from Wikimedia Commons (`upload.wikimedia.org`, `thumb.wikimedia.org`) as the
   full map does, and Geograph photos from the site's own `/map/data/photos/geograph/`, as Geograph asks.
5. *The bar.* A bar at the foot of the map page, always on screen (the page is a fixed-height layout, not a floating
   element), says "Get the app", gives the number of places, and carries the Android and iPhone calls.

## Pictures

`public/images/app-*.webp` are screenshots of the app's own browser build (the generated app run with its test data,
phone size, headless Chromium), resized to 480 px wide and compressed. They show the app, with OpenStreetMap map tiles,
and two photos from Wikimedia Commons (the Angel of the North by David Wilson Clarke, CC BY 2.5; Arbor Low by MichaelMaggs,
CC BY-SA 4.0), which the credits page credits. To make new ones: build the app (`mobile/`), serve `mobile/.output/public`
on a port from 7480 to 7489, drive it with the test seam as `mobile/e2e/` does, and resize.

The favicons and the social card (`public/favicon*.{svg,png}`, `apple-touch-icon.png`, `images/og.jpg`) are made from the
owner's logo (`scripts/app/brand/logo-simple-source.jpg`), the app's colours and fonts by `python3 -I scripts/app/brand/make-icons.py`,
which also makes the header mark (`public/images/logo-mark.png`), and are committed.

## Packages

`package.json` pins exact versions, the same as `mobile/package.json` where the same package is used (nuxt 4.6.3, vue 3.5.44,
leaflet 1.9.4, supercluster 9.1.0, @playwright/test 1.64.1, typescript 5.9.3, @types/leaflet 1.9.23, @types/supercluster
7.1.3). `package-lock.json` is committed: use `npm ci`. Two things to know:

- If `npm install` crashes while resolving (`Cannot read properties of null (reading 'edgesOut')`), see
  `docs/app/research/toolchain.md`, section 3.2. It did not crash for this project.
- Nuxt 4.6.3 with the vite that npm resolves today fails its server build on `unctx` unless it is bundled, so
  `nuxt.config.ts` has `build: { transpile: ['unctx'] }`. Remove it if a later Nuxt does not need it.

## Licence

The code is under the GNU Affero General Public License, version 3 only, as the rest of the repository. The data keeps its sources' licences (see `/credits/`).
