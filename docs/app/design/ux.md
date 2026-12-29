# UX design: every screen, flow and word

Section owner: ux. Written 8 December 2026. Works inside `brief.md` and `../requirements.md`. Numbered decisions are
`D-UX-nn`; screens are `S-nn`. Research is cited by id (`WEB-nnn`, `BUG-nnn` from `../research/web-parity.md`).

## 0. How to read this document

- **Words.** Every string the person can see, hear or have read to them is in a table: `key | text`. A table
  header says "prefix `x.`"; the key is the prefix plus the first column. `{name}` is a value put in by code.
  Plurals are two keys, `_one` and `_other` (rule: `n === 1` picks `_one`). Numbers inside text use
  `toLocaleString('en-GB')`. The voice is the website's (`web-parity.md` section 14): plain, warm, short, British,
  sentence case, no exclamation marks, no emoji, no jargon (never "POI", "geofence", "sync", "token").
- **Tests.** Each screen ends with "Tests": lines `- [level] name`. Levels are exactly: core unit, app unit,
  component, server, JVM, Robolectric, data build, browser e2e, emulator. The final Tests section collects them.
- **Sizes** are CSS px, which equal Android dp in the WebView.
- **Cites.** `(REQ-04)` after a decision says which requirement it serves.

### Decisions that hold everywhere

| Id | Decision | Reason |
|---|---|---|
| D-UX-01 | All interface text lives in one flat JSON file, `core/text/en-GB.json` (key to string). TypeScript reads it through `t(key, params)` in `core/src/text.ts`, with the key type taken from the file. The Go server's pages and mails and the Android notification resources are generated from or read from the same file. No other file may contain a user-visible string. | One place for tests to refer to by key; JSON can be read by TypeScript, Go and Kotlin tooling (REQ-15). |
| D-UX-02 | Tests find controls by role and accessible name using `t(key)`, never a literal, and every interactive element and region also has a `data-testid` in kebab case (testing.md). The name is a rule, not a list: a control with a text key takes that key with dots and underscores turned to hyphens (`card.visit.mark` gives `card-visit-mark`); a layer root is `layer-<LAYER value>`, a route page `page-<route constant in kebab case>`; any other region is its component name in kebab case. The few without a key are listed in section C. `mobile/app/lib/testids.ts` is generated from the text file and that list, and a test fails if it is stale. | A reworded string changes in one place only; no hand-kept list of ids to drift. |
| D-UX-03 | Only characters inside the bundled Latin font subset (`U+0000-00FF`, `U+2000-206F`, `U+2212`, `U+20AC`) appear in text. Ticks, stars, arrows and chevrons are drawn as SVG, not typed. Quotes and apostrophes are straight, as in the website's own strings. | Missing glyphs fall back to a system font and break the look (REQ-03). |
| D-UX-04 | Dates read "5 Dec 2026" in lists and tags and "5 December 2026" in sentences; partial dates read "December 2026" or "2026". A date is a local calendar date, never UTC (`BUG-009`). One helper, `fmtDate(value, style)`, in `core/src/format.ts`. | `web-parity.md` section 14, `BUG-009`. |
| D-UX-05 | Distance reads by the Units setting. Miles (default): under 440 yd in yards, rounded to 10 (never below "10 yd"); from 440 yd in miles, one decimal under 10 mi, whole above ("0.3 mi", "12 mi"). Kilometres: under 1 km in metres rounded to 10 (never below "10 m"), then km with one decimal under 10 and whole above. One helper `fmtDistance(metres, units)` in `core/src/format.ts`; the Kotlin plugin has a mirror run against the same golden file `core/fixtures/format/distance.json`. The number and its unit never part at the end of a line ("10 / yd away", found in the release check of 0.7.2): every distance the formatter writes (`fmtDistance`, `fmtAbout`, `fmtNearStep`) joins them with a no-break space, whatever the catalogue's words have there. The notification, built natively, keeps an ordinary space. | The web showed miles only (`WEB-045`); close in, yards and metres are what a person walking needs (REQ-06). |
| D-UX-06 | The phrase used when something is close (alerts, the nearby card, the list opened from a notification) is the alert engine's: "right here" under 15 m; in miles "about {yards} yards" with yards rounded to 10; in kilometres "about {metres} m" with metres rounded to 10 (`fmtAbout`, shared with the Kotlin plugin through the same golden file). Lists, the card and Which way? use `fmtDistance`. | alerts.md 6.3 fixes this phrase for notifications; the card must read the same (REQ-12). |
| D-UX-07 | Bearings read as eight words: north, north-east, east, south-east, south, south-west, west, north-west, from a bearing in degrees (`fmtBearing`). "About 80 m north-east" is the standard phrase. | Plain words work with no compass image (REQ-06). |
| D-UX-08 | A short count word is used for 1 to 10 in community sentences ("Two people could not find it"); 11 and over are digits. Helper `countWord(n)`. | Matches the reporting research's sample sentence. |
| D-UX-09 | The app is English (en-GB) only; `<html lang="en-GB">`. Extra languages are not designed for, but no code may build a sentence by joining fragments (whole sentences with `{values}` only). | Keeps a later translation possible without promising one. |
| D-UX-99 | **An email address** (the release check of 0.7.2: it ran off the Settings row, pushing the chevron off, and broke mid-word, "…invali / d", in the Menu and on Account). In a sentence ("Signed in as {email}", the sign-in and delete-account messages) it is shown whole and may break only after the @ or before a dot (`EmailSentence`). In a row (the Settings row Account, the Menu's Account line) it stays on one line and, when too long, shortens in the middle: the name before the @ is cut with an ellipsis and the @ with the domain stays whole ("interesting.rock… @example.test"; `EmailAddress short`); the row's name and chevron never move. A screen reader reads the whole address in one piece. | The middle, not the end: the start says whose address it is and the domain which account, and both are what a person checks; an end cut loses the domain, which is what tells two of one person's addresses apart. Rows shorten and sentences show it all, so the Account page is where the whole address can always be read. |
| D-UX-100 | No word stands alone on the last line of a text: the app's text wraps with `text-wrap: pretty` (Android's web view and Safari 26 have it; an older web view wraps as before). A control's words that must stay on one line say so in their own style (the pick bar's buttons). | The release check of 0.7.2 found "…where it should / be" in Log a visit. |

## 1. Navigation model (REQ-03, REQ-04, REQ-11)

### 1.1 The shape

```
 MAP (the one route that is home, always underneath)
  |- top bar: [Menu] [Places near... field]       always visible
  |- bottom row: [Filters (n)] [List] [Locate]    always visible
  |- right edge: [+] [-]
  |- layers over the map (a stack; Back closes the top one):
  |     sheets (part of the map stays visible): List | Filters | Place card | Menu | "Which place?"
  |     full-height layers: Log a visit | Which way? | Photo viewer
  |- routes (full screens; Back pops one):
        Your places | My reports | report detail | Sign in | Account | Delete my account
        Nearby alerts (+ layers, help) | Settings (+ data, About, credits, licences, privacy,
        Suggest a data source, Developer corner)
```

| One tap from the map | Two taps | Tucked away (three or more taps) |
|---|---|---|
| Menu, the "Places near" field, Filters, List, Locate, zoom, any pin, Start exploring and Stop exploring | Place card actions (Mark as visited, Want to visit, Directions); Your places; My reports; Nearby alerts; Settings; Sign in | Suggest a data source (Menu, Settings, About, then its last row); Credits; Licences; Privacy notice; Developer corner (About, tap Version seven times); Delete my account (Account, Delete my account, then an emailed code) |

D-UX-10 The map is the only home. There is no tab bar and no drawer (on a wide window the Menu sheet is drawn at the
side, section 1.5). The map fills the screen behind the status
bar and the gesture bar; controls sit inside the safe-area insets. (REQ-03, `WEB-120`)

D-UX-11 Every screen is either a **route** or a **layer**, by the architecture's rule (a route is a destination
with its own scroll and state that a person can return to after the process dies; a layer lies over the current
route and is dismissed to return to exactly what is underneath). Layers are of two kinds: a **sheet** covers part
of the map and leaves it visible (only one sheet is open at a time; opening another replaces it, so opening a
place from the list closes the list, as the web does, `WEB-051`), and a **full-height layer** covers the screen
(Log a visit, Which way?, the photo viewer) but is still dismissed back to the card or map beneath it. The
constants are in section 1.4. (REQ-03)

D-UX-12 "Suggest a data source" appears only as the last row of About (Settings, About). It is not in the Menu,
not on the map and not in any empty state. (REQ-11)

D-UX-13 The thumb zone rule: every control used while walking (Locate, List, Filters, Mark as visited, Which
way?, Stop exploring) is in the lower half of the screen. The top of the screen holds search and read-only
status. (one-handed outdoor use)

### 1.2 Back (Android back button and gesture)

The architecture owns the back-stack code; this table is the order it must follow. Each layer opened pushes one
entry and each close pops it; closing by a control and closing by Back must leave the same state.

| Order | If this is open | Back does |
|---|---|---|
| 1 | A dialog (confirm, permission explainer) | Closes it as if the cancel button was pressed |
| 2 | The suggestion list under the "Places near" field | Closes the list; the text stays |
| 3 | Pick-a-position mode (S-12) | Returns to Log a visit with no change |
| 4 | Log a visit with something entered | Asks "Keep this report for later?" (S-12); with nothing entered, closes |
| 5 | Photo viewer, Which way?, any other layer | Closes it; the layer below shows as before |
| 6 | A route | Pops it, returning to the screen below |
| 7 | The map with nothing open | Sends the app to the background (`App.minimizeApp()`), never exits, so following and alerts carry on |

A swipe down on a sheet's handle, a tap on the dimmed map above a sheet, and the Back button all do the same
as the close button. The keyboard closes first, then rule 1 onwards. (`WEB-080`, the reference app's back-button handling)

### 1.3 Order on screen (z-order, low to high)

Map, map pills, top bar, bottom controls, sheets, full-height layers, routes above the map, snackbar, dialogs. A
snackbar sits 16 px above the bottom controls, or above the footer of the open sheet (CSS variable
`--bottom-clear`, set by `BottomSheet`).

### 1.4 Routes and layers (the constants the code and tests use)

The router is in hash mode (architecture.md); paths below are shown without the `#`.

| Constant `ROUTE.*` | Path | Screen |
|---|---|---|
| `MAP` | `/` | S-03 (with its layers) |
| `PLACES` | `/places` | S-11 |
| `REPORTS` | `/reports` | S-13 |
| `REPORT` | `/reports/:id` | S-13 report detail |
| `SIGNIN` | `/signin` | S-14 |
| `ACCOUNT` | `/account` | S-15 |
| `ACCOUNT_DELETE` | `/account/delete` | S-15 delete flow |
| `ALERTS` | `/alerts` | S-16 |
| `ALERTS_LAYERS` | `/alerts/layers` | S-16 places that buzz |
| `ALERTS_HELP` | `/alerts/help` | S-16 help |
| `SETTINGS` | `/settings` | S-20 |
| `SETTINGS_DATA` | `/settings/data` | S-19 |
| `SETTINGS_ABOUT` | `/settings/about` | S-21 |
| `SETTINGS_CREDITS` | `/settings/credits` | S-21 |
| `SETTINGS_LICENCES` | `/settings/licences` | S-21 |
| `SETTINGS_PRIVACY` | `/settings/privacy` | S-21 |
| `SETTINGS_SUGGEST` | `/settings/suggest` | S-22 |
| `SETTINGS_DEVELOPER` | `/settings/developer` | S-23 |
| `SETTINGS_RULES` | `/settings/rules` | S-21 (the rules for photos, comments and places, `page.rules.*`; its row in About only while photos, places or comments are on, comments.md 4.2) |

| Constant `LAYER.*` | Value | Kind | Screen |
|---|---|---|---|
| `WELCOME` | `welcome` | sheet | S-01 |
| `MENU` | `menu` | sheet | S-02 |
| `LIST` | `list` | sheet | S-07 |
| `FILTERS` | `filters` | sheet | S-05 |
| `CARD` | `card` | sheet | S-08 |
| `CHOOSER` | `chooser` | sheet | S-03 |
| `VIEWER` | `viewer` | full height | S-09 |
| `WAY` | `way` | full height | S-10 |
| `LOG` | `log` | full height | S-12 |
| `PICK` | `pick` | bar over the map | S-12 |
| `DIALOG` | `dialog` | dialog | S-24 |
| `OFFER` | `offer` | full height | S-01 (the nearby alerts offer, decision I-27) |
| `AGREE` | `agree` | full height | S-12 (the photo agreement over Log a visit, photos.md section 8; also the agreements for places, S-26, and for comments, S-27) |
| `FLAG` | `flag` | full height | S-09 (Report this photo, over the photo viewer, photos.md section 9.2; also Report this comment, over the card, comments.md 3.4) |
| `SHARE` | `share` | full height | S-29 (Share your visit, over the card) |

The nearby card (S-17) and snackbars are overlays, not layers: they take no back entry.

Tests:
- [app unit] backAction table returns the right action for each of the seven rows
- [app unit] ROUTE and LAYER constants match this section and every screen is in exactly one
- [component] BottomSheet closes on handle swipe, scrim tap and close button with the same event
- [browser e2e] Back closes card, then list, then leaves the map in background (the minimise call is seen)
- [browser e2e] "Suggest a data source" is found only under Settings, About and nowhere on the map or the Menu

### 1.5 Wide windows: an iPad, a tablet, a phone on its side

Added 9 December 2026 (decision I-37; the owner: "we want the screen layout to adapt").

D-UX-96 The rule. A window is **wide** when it is at least 720 CSS px wide, whatever its height. It is decided from
the size of the app's own window, never from the kind of device: an iPad sharing its screen with another app at half
or a third, and Slide Over, are narrow and get the phone layout unchanged; a phone held on its side (844 by 390) is wide,
because a card beside the map leaves more of the map than a sheet over 62 percent of a short screen. One place decides
it (`isWide` in `core/src/nav/wide.ts`, read by the layout store `mobile/app/stores/layout.ts` on every resize and turn);
the frame puts it on its root (`is-wide`, `data-layout`) and CSS follows. A change of size or a turn redraws what is
open in its new shape at once: the layer stack, the back order and every rule of section 1.4 are the same at every
width. (REQ-03)

D-UX-97 What each thing becomes. On a wide window the map keeps the whole screen and the sheets become panels beside
it. A side panel is 384 px wide (a phone's width, which every sheet is made for) plus the left safe area, from the top
of the frame to its bottom above the advertisement; it is not modal: no scrim, no handle, the map beside it stays
usable (a pin tapped changes the card in the panel, a tap on empty map still closes the card), and the search bar,
the map's controls, its credit and chips, the banners and the snackbar keep clear of it. A place brought into view
(the card's own pin, following) goes to the middle of the part of the map beside the panel. The drawer
and the column are modal and dim the map a little. Nothing a phone shows is hidden. (REQ-03, REQ-04)

| Thing | Narrow (a phone) | Wide |
|---|---|---|
| Place card, List, Layers and filters, "Which place?" | Sheet across the bottom | Side panel at the left, the map usable beside it |
| Menu | Sheet | Drawer at the left, 320 px, modal |
| Welcome sheet | Sheet | Card in the middle, 34rem at most, modal |
| Routes (Settings, About, Nearby alerts, Your places, My reports, Sign in, Account and the rest) | Full screen | Full screen, heading and body a column of 40rem in the middle |
| Log a visit, Which way? | Full height | Full height, a column of 40rem in the middle |
| Photo viewer, pick-a-position cross | Full screen | Full screen (the bar under the cross a column of 34rem) |
| Alerts offer, alerts explanation | Full height | Full height, words and buttons a column of 34rem in the middle |
| Search bar and chips | Across the top | At the top left beside any side panel, 32rem at most |
| Filters, List, Locate row | Across the bottom | Filters and List at the left beside any side panel, Locate at the right |
| Nearby card | Under the top bar, full width | Under the search bar, as wide as it |
| Dialogs, snackbar | As designed | Unchanged sizes; the snackbar over the map beside any side panel |
| Advertisement strip | Along the bottom | Along the bottom; what is in it at most 36rem, in the middle |
| "Places near" suggestions | Under the field | Under the field, as wide as the bar (not otherwise changed) |

D-UX-98 Safe areas on every side. A side panel and the drawer lie over the left safe area and keep their content
inside it; the map's controls beside an open panel do not leave room for it again. The top bar, the controls and the
credit keep inside the left and right insets (a phone on its side with its camera at either side, all four
orientations), and the column and drawer inside the top and bottom ones (an iPad's rounded corners and home bar).
(REQ-03)

Tests:
- [core unit] the rule: 720 px of width and up is wide at any height; a phone upright and an iPad at half or a third are narrow (CU-WIDE-01, 02)
- [core unit] each layer's shape on a wide and a narrow window; a side panel is open only with a side-shaped layer and no pick (CU-WIDE-03 to 05)
- [app unit] the layout store follows the window's size and keeps what is open (AU-WIDE-01 to 03); a pin under a side panel is brought out beside it and a place flown to is centred beside it (AU-WIDE-04 to 07)
- [component] the bottom sheet as side panel, drawer and column, and back, with the map reachable only beside a side panel; the route page and the full-height layer as a column (CT-WIDE-01 to 10); Show on map keeps a side card (CT-WIDE-11)
- [browser e2e] at 1024 by 768, 768 by 1024 and 1366 by 1024: Welcome, map, list, card with the map usable and a pin tapped, filters, menu, Settings (BE-WIDE-01, 02); a card kept through wide, narrow and wide again (BE-WIDE-03); insets on every side (BE-WIDE-04); the phone at 390 by 844 unchanged (BE-WIDE-05)

## S-01. Start-up and first start (REQ-02, REQ-03, REQ-05)

**Purpose.** Show the map as fast as possible, with or without a connection, and say what the app is once.

Start-up order (the architecture owns the mechanism; this is what the person sees):

1. Android's own splash: app icon on the panel colour (`--panel`), no text.
2. If the bundled places are not yet installed (first run only) or the database needs opening: a plain screen
   "Interesting Rocks" with a one-line status and a thin progress bar.
3. The map, with the **Welcome sheet** on top the first time only.
4. On the phone app, when the Welcome sheet closes: the **offer of nearby alerts** (decision I-27), once.

```
 Interesting Rocks                (Newsreader 28)
 Getting the places ready...      (status)
 [=========>                  ]   (progress bar, role=progressbar)
```

| key (prefix `start.`) | text |
|---|---|
| `title` | Interesting Rocks |
| `preparing` | Getting the places ready… |
| `preparing_pct` | Getting the places ready… {pct}% |
| `opening` | Opening the map… |
| `failed_title` | The places couldn't be loaded |
| `failed_body` | Nothing has been lost. Your visits, your list and your reports are stored separately from the places. |
| `failed_retry` | Try again |
| `failed_reinstall` | Restore the places |
| `failed_reinstalling` | Restoring the places… |
| `failed_help` | If this keeps happening, close the app and open it again. |

D-UX-14 The first start never asks for a permission by itself, nor for an account or a connection: the system's
questions come only after a tap on "Turn it on" in the offer below. The Welcome sheet is dismissible by Back, and does
not come back once seen (`prefs.welcomeSeen`). (REQ-03, asking permission only from a tap, after saying why; I-27)

**Welcome sheet** (a bottom sheet over the working map; the map behind is usable once it is closed):

```
 ------ handle ------
 Interesting Rocks
 Land art, sculpture and odd corners of
 Britain. Tap a place for photos and
 directions, and mark it visited.

 (pin)  Works without a signal. The places
        are kept on this phone.
 (dot)  Your position stays on this phone.
 (tick) The map, search, filters and nearby
        alerts need no account. To mark places
        or send reports, sign in with a free
        account.
 [ See the map ]
 How your information is used   (link)
```

| key (prefix `welcome.`) | text |
|---|---|
| `title` | Interesting Rocks |
| `lede` | Land art, sculpture and odd corners of Britain. Tap a place for photos and directions, and to mark it as visited. |
| `offline` | Works without a signal, because the places are stored on this phone. |
| `position` | We only send your location with a report you write, to help pin down where things are, and you can leave it out. When "Online map detail" is on, OpenStreetMap can see roughly which area you're looking at. |
| `account` | You don't need an account for the map, search, filters or nearby alerts. To mark places or send reports, sign in with a free account. |
| `go` | See the map |
| `privacy` | How your information is used |

States: normal; installing (the sheet is shown with `start.preparing_pct` in place of the button, button
disabled, `aria-live=polite`); no connection (no change, the app does not need one). The first start of a phone
with no connection is a pass condition, not an error.

**Offer of nearby alerts** (decision I-27; layer `OFFER`, full height; `components/alerts/OfferLayer.vue`, rules in
`lib/alerts/offer.ts`, the store's `offerActions`):

```
 Buzz me when I am near something         (alerts.disclosure.title)
 Interesting Rocks uses your phone's ...   (alerts.disclosure.body, body2)
 You can change this at any time from the menu.   (alerts.offer.later, small)
 [ Turn it on ]                            (alerts.offer.turn_on; Continue when opened from the card)
 [ Not now ]                               (alerts.disclosure.cancel)
```

The words are the S-16 explanation (`alerts.disclosure.*`) plus `alerts.offer.*` in the S-16 table. The card at Locate
(an overlay in the nearby card's place, `OfferCard.vue`): `alerts.disclosure.title`, `alerts.offer.card_body`,
`alerts.offer.turn_on` and `alerts.offer.card_no`.

| Rule | Value |
|---|---|
| When | Decided once per start, after stage B, at the first moment the Welcome sheet is out of the way: on the bare map (no layer open), only where the phone can explore (`backgroundService`), only while alerts are off. A first start meets it as the Welcome sheet closes; an install from before (no record, the sheet long seen) meets it at its next start. |
| Never | When a link or a notification opened the app or a place in it, on top of another layer, or away from the map: the record stays `new` for a later start. Someone who already chose a mode is recorded `done` and never asked. |
| Turn it on | Agrees to the explanation it shows, closes, and runs the set-up chain for exploring (S-16, I-28): the notification question, then the location question, then exploring starts with its notice, with no other tap. A refusal on the way opens Nearby alerts, whose card says what is missing. Recorded `done`. |
| Not now | Also Back, or the screen leaving unanswered. Recorded `not_now` (Prefs `ir.alerts.offer.v1`); nothing is asked. |
| The card | Once: the first time a tap on Locate finishes (after its own explainer) while the record is `not_now` and alerts are off. Recorded `done` when shown. "Turn it on" runs the chain, first opening the offer again with Continue if the explanation was never agreed to; "No thanks" closes it. It goes when the person leaves the map. The menu row stays the way in. |
| Advertisement | None while the offer is open (`useNoAdvert`). |
| Beacon | `alerts-offer` with `decision` (`offer`, `skip`, `settled`) once per start, for the emulator scripts. |

States: not yet (waiting for the Welcome sheet); shown; answered (`not_now` or `done`); skipped this start.

Tests:
- [component] StartScreen shows preparing text with the percentage and a progressbar role
- [component] WelcomeSheet shows once, stores `welcomeSeen`, and the link opens the privacy page
- [app unit] AU-OFFER-01 to 06: the offer waits for the Welcome sheet, comes once for a new and for an existing install, never after a link or a notification, over a layer or off the map, never where the phone cannot explore; the card is due once after Not now
- [app unit] AU-OFFER-07 to 15: in the store: opened after the sheet, Turn it on asks notifications then location and runs, a refusal opens Nearby alerts, Not now and the one card, the card's Turn it on shows the explanation first
- [component] CT-OFFER-01 to 04: the offer's words and buttons, Not now and leaving remembered, Continue from the card, the card
- [component] CT-PAGE-09: Locate tells the alerts chrome only when its tap has finished
- [browser e2e] First start with the network off shows the map, pins and the Welcome sheet and asks for no permission
- [browser e2e] BE-OFFER-01 to 05 (`first-start.e2e.ts`, with the stand-in plugin): the offer after the Welcome sheet, Turn it on asks notifications then location with no other tap and ends running; Not now brings the card at the first Locate and never the full offer again; the card's Turn it on; a link start has no offer; an existing install meets it once
- [emulator] Fresh install starts, shows the Welcome sheet and the pins, and offers alerts after the sheet (REQ-02)

## S-02. Menu (sheet) (REQ-08, REQ-12)

**Purpose.** The one door to everything that is not the map. Opened by the Menu button (top left).

```
 ------ handle ------           [x]
 Menu
 (bell)  Nearby alerts        Off      >
 (pin)   Your places   12 visited, 5 on your list >
 (note)  My reports       2 waiting     >
 (head)  Sign in                        >
 (cog)   Settings                       >
```

| key (prefix `menu.`) | text |
|---|---|
| `title` | Menu |
| `alerts` | Nearby alerts |
| `alerts_off` | Off |
| `alerts_open` | On while the app is open |
| `alerts_exploring` | Exploring |
| `alerts_ready` | Ready to start |
| `alerts_problem` | Needs your attention |
| `places` | Your places |
| `places_sub` | {visited} visited, {wanted} on your list |
| `add_place` | Add a place |
| `add_place_sub` | Somewhere that isn't on the map yet |
| `reports` | My reports |
| `reports_waiting_one` | 1 waiting to send |
| `reports_waiting_other` | {n} waiting to send |
| `reports_sent_one` | 1 sent |
| `reports_sent_other` | {n} sent |
| `reports_none` | None yet |
| `account_in` | Account |
| `account_in_sub` | {email} |
| `account_out` | Sign in |
| `account_out_sub` | To mark places and send reports |
| `settings` | Settings |
| `open_label` | Open menu |

The alerts row says what is happening now, not the mode chosen (`alertsMenuState` in `menuRows.ts`): `alerts_off`
when nothing is chosen (or exploring cannot run on this phone); `alerts_exploring` only while exploring runs;
`alerts_ready` when exploring is chosen but stopped or its set-up is not finished; `alerts_open` for the while-open
mode; `alerts_problem` when a permission was refused, the position is approximate, location is off or exploring paused.

**Add a place (REQ-23; behaviour in new-places.md section 2).** The row `add_place` with `add_place_sub` comes after
Your places and opens the way to propose a place the map does not have (S-26): sign-in first when signed out, then the
agreement once, then pick mode. It is there only while the server's `features.places` is present; without it the row
is hidden.

Rows are 56 px tall, the whole row is the target, and a row with a problem (alerts needing attention, a report
that failed) shows a small filled dot in `--limited`, with the words as well. Each row opens its full screen;
the Menu closes first, and Back from the screen (the Back button or the screen's arrow) returns to the map with the
Menu open again, as the person left it; Back once more closes the Menu (`lib/menuReturn.ts`: the map's history entry
is marked when a row is chosen; changed 9 December after the 0.2.0 trial, which found Back skipping the Menu).

Tests:
- [component] MenuSheet shows the right subtitle for each alerts state and the waiting-report count
- [component] MenuSheet row for a signed-out person reads "Sign in" and for a signed-in one shows the address

## S-03. The map (REQ-03, REQ-04, REQ-06)

**Purpose.** Show places as pins and clusters, the person's position, and the ways into everything else. The
map component's code design belongs to architecture.md; what the person sees is here.

```
 +------------------------------------+
 | [Menu] [ Places near… town or post |  top bar, 48 px, inset below status bar
 | (Start exploring)         (Offline)|  or (Stop exploring) in its place; pills only when true
 |                                    |
 |               map              [+] |  zoom, 48 px, right edge, lower half
 |                                [-] |
 |        GPS ±12 m                   |  chip, only while following
 | (c) OpenStreetMap contributors     |  attribution, tappable, always shown
 | [Filters 2]   [  List  ]   [Locate]|  bottom row, 48 px, inside the gesture inset
 +------------------------------------+
```

| key (prefix `map.`) | text |
|---|---|
| `label` | Map of places |
| `label_count_one` | Map of places. 1 place in view. Open the list to browse. |
| `label_count_other` | Map of places. {n} places in view. Open the list to browse. |
| `menu` | Menu |
| `filters` | Filters |
| `filters_n` | Filters, {n} on |
| `list` | List |
| `list_n` | List, {n} |
| `zoom_in` | Zoom in |
| `zoom_out` | Zoom out |
| `loading` | Loading places… |
| `empty_hint` | No places here. Zoom out or turn on more layers. |
| `empty_far` | No places here. All the places are in Britain and Northern Ireland. |
| `empty_far_show` | Show them |
| `offline` | Offline |
| `offline_title` | You're offline |
| `offline_body` | Places, your location and distances still work. The map is less detailed, and you need a connection for photos, searching by town or postcode, and signing in. |
| `offline_ok` | OK |
| `attribution` | © OpenStreetMap contributors |
| `search_chip` | Search: {text} |
| `search_chip_clear` | Clear the search |
| `cluster_label_one` | 1 place. Zoom in. |
| `cluster_label_other` | {n} places. Zoom in. |
| `you` | You are here, to within {n} metres |
| `pin_label` | {name}, {layer} |
| `overview_off` | Overview map unavailable |

**Drawings.** All carry over from the website (`WEB-060`, `WEB-061`, `WEB-063`); the map component renders them
once per (layer, variant) to a bitmap and caches them.

| Thing | Rule |
|---|---|
| Pin | 20 px circle, fill `--c` (layer colour), glyph in `--k` (white) 11 px, 2 px white rim, shadow `0 1px 3px rgba(0,0,0,.45)`. 24 px when the place has several parts (`count > 1`). Anchored at its centre. Glyph names the layer, so colour is never the only signal (`WEB-062`). |
| Access `limited` | White rim plus a second 2 px ring in the layer colour. |
| Access `gone` | White fill, glyph and a 2 px dashed border in the layer colour. |
| Access `open` and `unknown` | Plain solid pin (see the unknown-access decision below). |
| Visited badge | 13 px disc `#1d2320`, white tick (SVG), 1.5 px white ring, top right at (-7, -6). Not recoloured in dark mode. |
| Wanted badge | 13 px disc `#eda100`, dark star (SVG), 1.5 px white ring, top left at (-7, -7). Both badges can show together. |
| Selected | The pin drawn 1.3 times larger inside a 3 px `--sand` ring; always drawn, even when a filter would hide the place (a place opened from a link or notification). |
| Mini pin | 16 px, 1.5 px rim, no shadow, no badges: lists, chips and suggestions. 13 px inside toggles. |
| Cluster | Round disc, fill `--panel`, 3 px `--sand` border, count in 13 px bold `--ink`, shadow `0 1px 4px rgba(0,0,0,.3)`. Diameter 30 px under 10 places, 36 under 100, 42 under 1,000, else 48. Counts of 10,000 or more read "33k" (nearest thousand). Not coloured by layer. None from zoom 14 up (`WEB-063`). |
| My position | 16 px disc `--sand`, 3 px white rim; accuracy circle fill `--sand` at 12 % opacity, 1.5 px edge at 50 %, not drawn when under 8 px across; heading cone 40 degrees, 36 px long, `--sand` at 35 %, only when a heading is known. |
| Start point (Places near) | White-rimmed `--sand` dot and a circle of the chosen distance: fill `--sand` at 6 %, 2 px `--sand` edge (`WEB-044`). |
| Tap target | Every pin has a 48 x 48 px target centred on it, whatever its drawn size. |

D-UX-15 A place whose access is `unknown` has no special pin. At 20 px and with 60,511 listed buildings that are
`unknown` by default, any badge would be noise. It has its own words everywhere else: the label "Access not
recorded", its own tick box in Filters and a line on the card (`BUG-001`). (REQ-04)

D-UX-16 The map's light base is kept in dark mode. The overview style is the light flavour and the online OSM
tiles are light, so there is no seam; only the controls turn dark. (outdoor use in bright light, REQ-03)

D-UX-17 The map remembers where it was: centre and zoom are saved when it stops moving and restored at the next
start (`BUG-013`). First ever start, or a deep link, fits Great Britain and Northern Ireland (south-west
49.9, -8.2; north-east 60.9, 1.8) with 16 px padding. (REQ-03)

D-UX-18 Tapping a pin opens its card at once. Tapping where two or more pins' 48 px targets overlap opens the
**"Which place?" chooser** (a small sheet, up to 8 rows, nearest to the touch first) instead of guessing.
Tapping a cluster zooms to fit its places. Tapping empty map closes the card if one is open. Double-tap zooms
in; pinch zooms. The + and - buttons are always shown, so no gesture is needed (one-pointer rule). The web's
spiderfy is not used. (`WEB-063`, accessibility)

| key (prefix `chooser.`) | text |
|---|---|
| `title` | Which place? |
| `hint` | Several places are close together here. |

D-UX-19 Attribution "© OpenStreetMap contributors" is always visible, bottom left, 12 px on a 90 % opaque panel,
and opens Credits when tapped. It is shown with the overview map as well as the online tiles because both are
OpenStreetMap data. Any further notice the map style needs is added after it by the map component, from the map
style's own attribution field. (REQ-13)

**States.**

| State | What shows |
|---|---|
| Starting | S-01 screen, then the map |
| Drawing is slow (over 400 ms) | `map.loading` pill above the bottom row, `role=status` |
| Offline | `map.offline` chip (top right, 32 px tall, tappable, 48 px target) opening a small dialog with `map.offline_title` and `map.offline_body` |
| Nothing in view | `map.empty_hint` chip, centred. When the view's centre is outside the places' area (`GB_BOUNDS`, the data's own box: the near Continent, the open sea, the west of Ireland) the chip reads `map.empty_far` instead, with a `map.empty_far_show` button that fits the first view (the whole country) |
| Text search active | `map.search_chip` under the top bar with a clear button; the map shows only matches |
| Exploring off | The button `alerts.start` ("Start exploring"), filled green, 52 px tall, under the search bar (Edward, 28 December 2026: "The button to start exploring should be visible on the map"). It is there wherever the phone can explore, as soon as the app has read what the phone can do and whether it explores already; it does not wait for the places, whose hand-over takes seconds: tapped before they are ready it says `alerts.status.starting` and starts when they are. A tap runs the set-up of S-16 from where it is: the explanation the first time (the offer's screen, with Continue), the phone's questions, then the start; it reads `alerts.status.starting` meanwhile. A refusal opens Nearby alerts, which says what is missing. An iPhone cannot explore with the app closed yet (I-22): the button turns its while-open mode on |
| Exploring on | The same button in the same place, filled red: `alerts.stop` ("Stop exploring"; the same day: "needs to say 'Stop Exploring' / 'Start Exploring', more prominent"). A tap says `alerts.status.stopping` at once; if the phone would not stop it, `alerts.stop_failed`. On an iPhone it switches the while-open mode off |
| At a place, exploring | The place's card opens by itself, with one buzz (Edward, 28 December 2026: "When I'm this close the modal should pop up"). At a place: it is inside the accuracy circle round the person, or within 25 m when that is smaller (100 m for a place whose position is only roughly known); the fix is good to 50 m, and the person is not going faster than 3 m/s. Only for a place the map is showing, in view and not visited, with nothing open over the map; the nearest when there are several. Once a place's card has been open, by itself or by a tap, closing it is the end of it until the person has been 200 m away (`lib/map/arrival.ts`). |
| A sheet open on a phone | What stands under the search bar steps aside, the exploring button too. A tap on the strip of map above a sheet closes the sheet, so a button there would not do what it says: "stop button on map didn't register click" was that, with a place's card open. With a card, the strip is for the place's pin besides |
| Overview map file missing or broken | The plain background `--map-bg` shows with pins, position and distances; a chip reads `map.overview_off` (once per run, tappable, closes itself after 6 s) |
| Place database failed | S-01 failure screen |

**Deep links and unknown ids.** `https://interesting-rocks.org/place/<id>` (what a shared visit links to, S-29),
`https://interesting-rocks.org/map/#<id>`, the old website's `https://edwh.github.io/interesting-rocks/#<id>` and
`interestingrocks://place/<id>` open that place's card and centre the map at zoom 14 or more. Opening a link never changes the saved layer choices
(`WEB-110`). An id that is not in this copy of the places shows a dialog: `link.unknown` (S-24).

Tests:
- [core unit] clusterDiameter and fmtCount give 30, 36, 42, 48 at 9, 99, 999, 1000 and "33k" at 33,135
- [core unit] pinVariant returns the right class for each access, visited, wanted and count combination
- [component] PlacePin renders limited ring, gone dashes, both badges, and a 48 px target
- [component] MapControls shows the Filters badge, the List count and the right aria-labels
- [component] PlaceChooser lists nearest first, up to 8
- [app unit] map view is saved on move end and restored; first start fits Great Britain
- [browser e2e] Pins and clusters are drawn from the fixture database with the network off
- [browser e2e] Tap on a cluster zooms; tap on a pin opens its card; overlapping pins open the chooser
- [browser e2e] Attribution is visible and opens Credits
- [app unit] an empty view outside the places' area says where they are, with its button; inside it the ordinary note (CU-FAR-02, CT-PILLS-03, CT-PAGE-11; browser: BE-MAP-01c over Paris, BE-MAP-01b over the North Sea)
- [browser e2e] Opening `#<id>` of a place on a layer that is off shows its card and does not change saved layers
- [emulator] Map shows pins on the full database after first start
- [app unit] a place reached while exploring: near enough by the accuracy circle, not at speed, once until 200 m away, the nearest of several (AU-ARRIVE-01 to 07)
- [browser e2e] walking up to a place while exploring opens its card, with Mark as visited in sight; closed, it stays closed (BE-ARRIVE-01)

## S-04. Location permission, position and follow mode (REQ-06, REQ-14)

**Purpose.** Get the person's position, show it, and keep the map on it when asked. Position never leaves the
phone from here.

The **Locate** button (bottom right, 56 px, the only location control on the map) has these states:

| State | Icon | Accessible name | A tap does |
|---|---|---|---|
| `unasked` | outline target | `locate.show` | Opens the explainer dialog below (with the permission already given, starts the watch instead); the first fix then centres on the person at zoom 14, and starts following, with no second tap (I-26) |
| `waiting` (allowed, no fix yet) | target with spinning ring | `locate.finding` | Nothing more to see now: the first fix centres on the person at zoom 14, and starts following (I-26); after 10 s shows `loc.still_looking` |
| `idle` (have a fix, not following) | outline target, dot | `locate.follow` | Centres on the person at zoom 14, starts following |
| `following` | filled target in `--sand` | `locate.stop` | Stops following; the dot stays |
| `denied` | target with a slash | `locate.show` | Opens the "Location is off" dialog |
| `off` (phone's location switched off) | target with a slash | `locate.show` | Shows `loc.off_body` in a snackbar |

Zoom to me (decision I-26). A tap on Locate that has to wait for a position (through the explainer and the
permission, or for the first fix) is finished by the first fix: the map centres on the person at zoom 14
and follows. "Not now" or a refusal leaves the map where it is. When the app starts with location already allowed,
it starts the watch (it still never prompts) and the first fix centres the map on the person at zoom 14 once,
without following, unless the app was opened by a link or a notification tap, a place card or another layer is
open, or the person has already moved the map (a drag, a pinch or the zoom buttons) since the start. Every move the
app makes to the person's own position is held to the coarse tiles of decision I-18 until the person moves the map.

**Zoom 14** is the closest at which the map is sharp under the person: the online tiles there are held to it (I-18), and at 15
they were drawn blown up (Edward, 29 December 2026).

**Coming back after a while** (decision I-86). Opened again after two hours or more, the app forgets what was searched for
(the start point of Places near, typed words, Want to visit only, Visited only), closes the list or the filters if they were open,
and the next position brings the map to the person as at a start. Half an hour is enough when the person is 5 km or more from
where they were and no nearer to what they searched for. An open place or form is left as it was. The layers and the other
filters stay. Until then a searched town keeps the map where it is: the start no longer moves it away from the search.

While following, the map re-centres on each fix, animated unless reduced motion is on (the owner, 10 December 2026:
"if you've hit the centre button then the map pans as you move"). What ends following (`following` to `idle`) is
the person taking the map somewhere else: a drag, a tap on a cluster, a place or a set of places shown on the map
(a list row, a link, a search result, Show on the map), or a second tap on the button. A zoom by hand does not end
it: the person looks closer or wider and the map still moves with them, ending each zoom back on them (a pinch
zooms about the fingers); the online tiles stay coarse for as long as the map follows them, however far in they
zoom (I-18), so the street detail sharpens only once following has ended. My location and the circle of Places
near me keep following. On Android the phone is asked for a position every 2 seconds while the app is on screen
(`lib/adapters/position/phone.ts`; it was every 20, by the plugin's default, and the map moved in jumps); an iPhone
gives positions as they come. A "GPS ±{n} m" chip sits above the button while following; if no fix arrives for
30 s the chip reads `loc.lost`. Accuracy is always in metres.

Far from the places (10 December 2026, after the app was offered in every country). A position outside the map's
area (`MAX_PAN_BOUNDS`, the box the map can be dragged in; `outsideMapArea` in `lib/map/rules.ts`) is one the map
cannot show: sent there, the map's limit would hold it at its nearest corner, in open sea, at every position. So a
tap on Locate with such a position does not go to the person and does not follow: the map shows the whole country
(the first view) and the snackbar `loc.far`; the button stays `idle`, and a later tap does the same. A position
outside the area that arrives while the map follows ends the following, with the same note. A start with location
allowed leaves the map alone (the person asked for nothing). "My location" in Places near (S-06) there sets no start
point (its circle would be empty and out of reach) and shows the same note; the list sorted by nearest is unchanged.
The one-time card offering alerts (I-27) comes when the tap has its first position, and not when that position is
outside the area. A later position inside the area (the person has travelled) and everything works as above. The map
never centres on such a position, whoever asks (`MapController.centreOn`). A person inside the area but outside the
places' area (Paris, Brussels) is followed as anywhere else; the empty map there says where the places are (S-03).

```
 +---------------------------------+
 | Show where you are              |
 | Interesting Rocks shows your    |
 | position on the map and the     |
 | distance to places. Your        |
 | position stays on this phone.   |
 | [ Not now ]   [ Allow location ]|
 +---------------------------------+
```

| key (prefix `loc.`) | text |
|---|---|
| `explain_title` | Show where you are |
| `explain_body` | Interesting Rocks shows where you are on the map and how far away places are. It only sends your location with a report you write, and you can leave it out. With "Online map detail" on, OpenStreetMap can see roughly the area you're viewing. |
| `explain_allow` | Allow location |
| `explain_later` | Not now |
| `denied_title` | Location is off for this app |
| `denied_body` | To see where you are, allow location for Interesting Rocks in your phone's settings. |
| `denied_open` | Open settings |
| `approx_banner` | To show where you are, the app needs your precise location. Allow precise location in your phone's settings. |
| `off_body` | Location is switched off on this phone. Switch it on to see where you are. |
| `waiting` | Finding your position… |
| `still_looking` | Still looking for your position. Going outside helps. |
| `accuracy` | GPS ±{n} m |
| `lost` | Lost your position. Still looking… |
| `far` | You're a long way from these places. They're all in Britain and Northern Ireland. |

On an iPhone the phone's own location question shows the app's reason under it (Info.plist
`NSLocationWhenInUseUsageDescription`, decision I-22; `scripts/app/ios-project.test.mjs` holds the two equal). The app asks
only for location while it is in use: no "Always", no notifications, camera or photos in the first iPhone build.

| key (prefix `ios.`) | text |
|---|---|
| `location_when_in_use` | Interesting Rocks shows where you are on the map and how far away places are. With nearby alerts on, it also buzzes when you're near one while the app is open. It only sends your location with a report you write, and you can leave it out. |

| key (prefix `locate.`) | text |
|---|---|
| `show` | Show where I am |
| `follow` | Follow me |
| `stop` | Stop following me |
| `finding` | Finding your position |

D-UX-20 Location permission is asked only after the explainer, only when the person taps Locate, "Places near
My location", Which way?, or Start exploring; never at install or start-up. After one refusal the explainer is
replaced by the "Location is off" dialog (Android stops showing its own prompt after two). Only precise location
is asked for; if only approximate is granted, a tap on Locate or "My location" shows `loc.approx_banner` in a
snackbar instead of waiting for a position that never comes (23 Dec 2026: before, the tap silently did nothing),
and the alert modes refuse to start (S-16). (REQ-12, REQ-14)

D-UX-21 A live fix is never written to disk and never sent (`WEB-046`, REQ-14). The start point "My location"
is therefore not remembered between runs; a searched start point is.

Heading: from the device compass where the WebView provides it, else the direction of travel once the person is
moving faster than 1 m/s; otherwise no cone is drawn and Which way? shows a north-up compass (S-10).

Tests:
- [app unit] locate state machine moves between the six states on grant, deny, fix, drag and stop
- [app unit] following: a zoom by hand keeps it and ends on the person, the tiles stay coarse meanwhile, and a fly elsewhere, a cluster opened or a fit of other places ends it (CU-POS-06b, CT-MAP-12b, CT-MAP-27, CT-MAP-27e to 27g); the phone's watch asks every 2 s (AU-ADAPT-50); what is looked up from the position waits for 25 m of movement (AU-POS-60, 61)
- [browser e2e] after the centre button the map moves with the person, also after zooming in and out by hand, and a drag stops it (BE-LOCATE-04)
- [app unit] a second refusal chooses the "Location is off" dialog, not the explainer
- [app unit] zoom to me (I-26): asked and waiting, already allowed at the start, opened by a link, the map moved first, a card open (AU-LOCFLOW-06 to 10, AU-LOC-44, CT-MAP-27d)
- [browser e2e] one tap on Locate and the permission: centred at zoom 14 and following; a start with location allowed opens on the position without following (BE-LOCATE-01, 02)
- [app unit] far from the places: Locate shows the whole country with `loc.far` and does not follow, also after waiting for the position; following ends on a position outside the map's area; the start leaves the map alone; the map never centres on such a position; My location sets no start point; no offer of alerts (CU-FAR-01, 03, AU-LOCFLOW-11 to 14, CT-MAP-26b, AU-NEAR-10, CT-PAGE-09, CT-PAGE-10)
- [browser e2e] a person in New York taps Locate: the note, Britain in view, not following, the map still while positions arrive; in Kendal it follows (BE-LOCATE-05); My location there: the note and no circle (BE-NEAR-03)
- [component] LocateButton shows the right accessible name and chip for each state
- [browser e2e] With an injected position and the network off, Locate shows the dot, centres, follows, and stops on drag
- [browser e2e] Permission denied shows the dialog and no console error (`BUG-008`)
- [emulator] Locate with a mock position shows the dot and distances

## S-05. Layers and filters (sheet) (REQ-04)

**Purpose.** Choose what the map and list show. One sheet holds the web's Filters and Layers.

```
 ------ handle ------              [x]
 Layers and filters
 SHOW
 Highlights only                 [ on ]
   Places most worth a trip: ones with a
   photo, a Wikipedia link or a top listing
   grade, and everything in the hand-picked
   layers.
 Hide visited                    [ off]
 Want to visit only (5)          [ off]
 ACCESS   A tick means shown
 [x] (pin) Free public access
           Anyone can see it without paying...
 [x] (pin) Paid entry or booking
 [x] (pin) Lost or unconfirmed
 [x] (pin) Access not recorded
 [ Reset the filters ]
 LAYERS   16 of 18 on     [All on][All off]
 [ Find a layer: wells, plaques, rocks… ]
 v Art in the landscape        4 of 4 on
     (pin) Andy Goldsworthy  Sheepfolds…   87 [on ]
     ...
 > Old Britain                 5 of 6 on
 ----------------------------------------
 33,135 places shown            [ Done ]
```

| key (prefix `filters.`) | text |
|---|---|
| `title` | Layers and filters |
| `show` | Show |
| `highlights` | Highlights only |
| `highlights_hint` | Highlights are the places most worth a trip: ones with a photo, a Wikipedia link or a top listing grade, and everything in the hand-picked layers. |
| `hide_visited` | Hide visited |
| `hide_visited_hint` | Hides places you've marked as visited. |
| `visited` | Visited only |
| `visited_n` | Visited only ({n}) |
| `visited_hint` | Shows only the places you've visited, wherever they are. |
| `wanted` | Want to visit only |
| `wanted_n` | Want to visit only ({n}) |
| `wanted_hint` | Shows only the places on your list, wherever they are. |
| `hide_visited_none` | Nothing is marked as visited yet. |
| `wanted_none` | Nothing is on your list yet. |
| `access` | Access |
| `access_hint` | Ticked ones are shown. |
| `access_open` | Free public access |
| `access_open_hint` | Anyone can see it without paying. Opening hours are not recorded. |
| `access_limited` | Paid entry or booking |
| `access_limited_hint` | You can visit, but you must pay or book. |
| `access_gone` | Lost or unconfirmed |
| `access_gone_hint` | Removed or closed, or its source can't confirm it's still there. |
| `access_unknown` | Access not recorded |
| `access_unknown_hint` | The source doesn't say whether the public can visit. |
| `reset` | Reset the filters |
| `layers` | Layers |
| `layers_sum` | {on} of {total} on |
| `all_on` | All on |
| `all_off` | All off |
| `find` | Find a layer: wells, plaques, rocks… |
| `find_label` | Find a layer |
| `find_none` | No layer matches. Try another word. |
| `group_sum` | {on} of {total} on |
| `layer_count` | {n} |
| `layer_count_done` | {done}/{total} |
| `result_one` | 1 place shown |
| `result_other` | {n} places shown |
| `result_busy` | Counting… |
| `done` | Done |
| `close` | Close |
| `group.art` | Art in the landscape |
| `group.old` | Old Britain |
| `group.listed` | Old Britain |
| `group.nature` | Nature and underground |
| `group.people` | People and streets |
| `group.museums` | Museums and galleries |
| `group.more` | More |

Layer names, descriptions, colours, glyphs and attributions come from the places database (the manifest),
not from the text file. The group is the layer's `family`; `old` and `listed` share one group (`WEB-010`).

Some layers are drawn with another glyph than the one the database names (the owner, 10 December 2026: the
Listed buildings pin "looks too much like a museum"; of six drawings sent to him he chose "Two old houses and
yes to museum change"): **Listed buildings** as two old houses (`houses`, drawn for the app), and **Museums and
galleries** as the classical front (`columns`, the usual sign for a museum, which Listed buildings had) in place
of the picture frame. On 29 December 2026 he chose a third, of three sent to him: **Green Men** as a face of oak
leaves (`greenman`) in place of a plain leaf. The same evening he went through
nine more, choosing from three drawings of each: Goldsworthy as a sheepfold from above (`sheepfold`), public art as a
modern sculpture (`sculpture`) and, redrawn under their old names, toll houses (`sign`, now a house and barrier),
stone circles, holy wells, follies, trees, rocks and plaques, the last in blue ("plaques should be blue"). The choice is a table by layer key, `core/src/icons/layer-glyphs.json`, applied where a
layer's row is read (`layerGlyph`, tests CU-ICON-08 and 09, AU-PLC-23), and the website's build reads the same
file. The database goes on naming the old glyphs on purpose: versions before 0.3.2 draw what it names, and draw
a name they do not know as a star, so a new name there would turn 60,000 pins into stars on a phone that has not
updated the app. No two layers are drawn alike (CU-ICON-09).

**Controls.**

| Control | What it does |
|---|---|
| Highlights only (switch, default on, remembered) | Shows only tier 1 places (`WEB-021`). |
| Hide visited (switch, default off, remembered) | Hides places in the visited list (`WEB-022`). With nothing marked visited its hint is `hide_visited_none` (I-25: signed out nothing can be marked, so it often is). |
| Visited only (switch, never remembered; Edward, 29 December 2026) | Shows only the visited places, whatever their layer, still inside a Places near distance; turning it on fits the map to them as Want to visit only does, and turns that off, as Hide visited turns this off (decision I-85). |
| Want to visit only (switch, never remembered) | Shows only the wishlist, still inside a Places near distance; turning it on fits the map to the list, padding 40, max zoom 12 (`WEB-023`). The count is mono. With an empty list its hint is `wanted_none`. |
| Access (four tick boxes, all ticked, remembered as the unticked set) | A ticked value is shown. Untick to hide that access value. (`WEB-024`; `BUG-018`: one meaning, "ticked means shown", and the heading says so.) |
| Reset the filters | Highlights on, hide visited off, want to visit only off, all access ticked. Layers are not touched. |
| Layers: All on, All off | Disabled when already all on or all off (`WEB-013`). |
| Find a layer | Case-insensitive substring over layer name, description and group label. While it has text, matching groups are forced open (their saved open state is not changed) and other layers and groups are hidden (`WEB-014`). |
| Group row | Name, "N of M on", a chevron; the whole row opens or folds the group, remembered per group (`openFams`). The mini-pin strip is dropped on phones (`WEB-012`). |
| Layer row | A 56 px row: mini pin, name, description in a second line (two lines at most; replaces the web's hover tip, `BUG-024`), count in mono, a switch. The whole row toggles it. Count reads "done/total" once some of the layer is visited (`WEB-011`). |
| Footer | Live count from the database, debounced 150 ms; Done closes. |

**Badge rule (`WEB-020`).** The number on the Filters button = highlights on (1) + hide visited (1) + want to
visit only (1) + the number of unticked access values. A new person sees "1".

D-UX-22 A layer added by a data update takes its own `defaultOn` value; the saved choice stores the layers the
person has seen (`layersSeen`) and the layers they have on, so a layer not in `layersSeen` is on only if
`defaultOn`. (`WEB-015`, `BUG-011`, REQ-04)

D-UX-23 Turning a layer off from a list heading (S-07) shows an Undo snackbar for 12 seconds that survives the
list closing; any other layer change clears a pending Undo (`WEB-016`). Switches inside this sheet are
reversible in place and show no Undo.

D-UX-24 Search text, Places near and the Filters are separate settings. The list's text search is not saved
between runs; a leftover search would hide pins and puzzle people (`WEB-033`).

States: loading (the first count is slow on a cold database: `filters.result_busy`); no layer matches
(`filters.find_none`, `role=status`); everything off ("0 places shown"; the list says what to do).

Tests:
- [core unit] isShown over the full table of layer, access, tier, visited, wishlist and near combinations (`WEB-025`)
- [core unit] filterBadge counts highlights, hide visited, wanted and unticked access values
- [core unit] layer find: "erratic" matches Interesting rocks through its description; group label matches
- [core unit] a layer missing from layersSeen takes defaultOn; others keep the saved choice
- [core unit] layer chip count uses done/total only when done is above zero
- [data build] counts per layer and filter agree with a brute-force filter of the source files
- [component] FilterSheet shows the badge number, disables All on / All off correctly, forces matching groups open, keeps the saved open state
- [component] FilterSheet access tick boxes include "Access not recorded" and the unticked count feeds the badge
- [browser e2e] Each filter changes the pins and the list; reload keeps layers, highlights, hide visited and access, but not want to visit only
- [browser e2e] Layer off from the list shows Undo for 12 s and Undo restores it

## S-06. Places near (top bar) (REQ-04, REQ-06, REQ-14)

**Purpose.** Pick a starting point (a town, a postcode, a place, or my position) and a distance, and see what is
within reach, nearest first. Works offline for "My location" and place names.

```
 [Menu] [ Places near… town or postcode  x]
 +-----------------------------------------+
 | (dot)  My location                      |
 |        Use your phone's position        |
 | (pin)  Angel of the North               |
 |        Antony Gormley · Gateshead       |
 | (mag)  Look up "pr3 2nx" as a town or   |
 |        postcode                         |
 |        Sends what you typed to          |
 |        postcodes.io                     |
 +-----------------------------------------+
 After choosing:
 +-----------------------------------------+
 | Within 10 miles of PR3 2NX          [x] |
 | [-] -------o-------------------- [+]    |
 | 1 mile                       100 miles  |
 +-----------------------------------------+
```

| key (prefix `near.`) | text |
|---|---|
| `placeholder` | Places near… town or postcode |
| `label` | See places near a town, postcode or place |
| `clear_field` | Clear what you typed |
| `mine` | My location |
| `mine_sub` | Use your phone's location |
| `lookup` | Look up "{text}" as a town or postcode |
| `lookup_sub` | Sends what you typed to postcodes.io |
| `lookup_offline_sub` | Needs a connection |
| `looking` | Looking… |
| `results_head` | Towns and postcodes |
| `places_head` | Places |
| `none` | Nothing found. Try a postcode or the name of a town. |
| `failed` | Couldn't look that up. Try again, or choose a place from the list. |
| `within` | Within {distance} of {name} |
| `yours` | your location |
| `waiting` | Waiting for your position… |
| `slider` | How far to look, as the crow flies |
| `nearer` | Nearer |
| `further` | Further |
| `clear` | Clear the starting point |
| `step_mi_one` | 1 mile |
| `step_mi_other` | {n} miles |
| `step_km_one` | 1 kilometre |
| `step_km_other` | {n} kilometres |
| `postcode_district` | Postcode district, {parts} |
| `suggestions` | Starting points |
| `hint` | Type a town, a postcode or the name of a place. |

**Rules.**

| Rule | Value |
|---|---|
| Distance steps | 1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100 (14 steps, index 0 to 13), the same numbers in miles or kilometres (`WEB-045`). Default step index 5 (10). A saved index outside 0 to 13 is ignored (`BUG-014`). |
| Distance | As the crow flies, haversine on a 6,371,000 m sphere, from each place's current position. 1 mile = 1,609.344 m. |
| Local suggestions | From 3 typed characters, up to 4 places whose name contains the text (folded for accents and case), shortest name first, as rows with a mini pin, the name and "layer · place". They appear as the person types and need no connection. |
| Lookup | The lookup row appears from 2 typed characters. It is sent to postcodes.io only when the person taps the lookup row or presses Enter (not on each keystroke), never from a debounce. A full postcode calls `/postcodes/{q}`; an outward code `/outcodes/{q}`; any text then `/places?q={q}&limit=6` (`WEB-041`). The last 20 results are kept in memory for the run. The row is disabled offline with `near.lookup_offline_sub`. |
| Remembered | A searched start point and the step are saved. "My location" and "this phone's position" are not (`WEB-046`). |
| Own location | The circle and list follow the person as they move; the label is `near.yours`; with no fix yet `near.waiting`. |
| Choosing | Draws the start point and circle, fits the map to the circle with 24 px padding, sets the list to Nearest first (S-07). On release of the slider the map refits; the list refreshes 120 ms after each change (`WEB-044`, `WEB-045`). |
| Enter with nothing highlighted | Looks up the typed text, then takes the first result; if there is none shows `near.none` under the field. |
| Hardware keys | Up and Down move through rows (wrapping), Enter takes one, Escape closes. |

Accessibility: the field is a combobox (`role=combobox`, `aria-autocomplete=list`, `aria-controls`,
`aria-expanded`, `aria-activedescendant`); rows are `role=option` with `aria-selected`; the status line is
`aria-live=polite`; the slider has `aria-valuetext` "10 miles" and is paired with Nearer and Further buttons of
48 px so it can be changed without dragging. The suggestion panel stays above the on-screen keyboard.

D-UX-25 The typed text is sent to postcodes.io only on an explicit action, and the row says so in its own
words. The Privacy notice repeats it (S-21). Nothing else about the person is sent (no position). (REQ-14,
brief K; this tightens `WEB-043`, whose suggestions were fetched as the person typed.)

D-UX-26 There is no offline town gazetteer in this version. Offline, "My location" and place names work and the
lookup row says why it cannot. (`WEB-041`)

Tests:
- [core unit] NEAR_STEPS has 14 steps and a saved index out of range falls back to 5
- [core unit] fmtStep reads "1 mile", "10 miles", "1 kilometre", "10 kilometres"
- [core unit] haversine distance from a start point equals the web's value to the metre for ten fixture places
- [app unit] geocoder adapter calls the three postcodes.io paths in order and caches the last 20 results
- [app unit] no network call is made while typing; one call is made on Enter
- [component] FromBar shows My location first, local rows from 3 characters, a lookup row with its note, and disables lookup offline
- [component] DistanceCard shows the label for one mile, many miles and kilometres, and the slider's valuetext
- [component] FromBar does not draw the distance card while pick mode is open, and draws it again after (CT-FROM-13)
- [browser e2e] Places near "PR3 2NX" shows "Within 10 miles of PR3 2NX"; reload restores it; My location is not restored
- [browser e2e] With the network off, My location with an injected position gives a nearest-first list
- [emulator] Places near My location with a mock position lists the nearest place first

## S-07. The list (sheet) (REQ-03, REQ-04, REQ-06)

**Purpose.** Browse what is in view, what matches a search, what is near a start point, or what is on the
wishlist. 72 % of the screen high, draggable to full height.

```
 ------ handle ------              [x]
 42 of 33,135 places shown visited
 [ Search places, artists, writers     ]
 (o) Only what is shown  ( ) Everything     <- only with text
 128 in view         [Near me][Share GPX file]
 ---- (pin) Andy Goldsworthy · 3   [ on ]
 (pin) Sheepfold at Rydal       Visited 5 Dec 2026
       Andy Goldsworthy · Cumbria
 (pin) Arch at Goodwood                  0.4 mi
       Andy Goldsworthy · Sussex
```

| key (prefix `list.`) | text |
|---|---|
| `title` | List |
| `close` | Close the list |
| `handle` | Drag to resize the list |
| `progress` | Visited {n} of the {m} places shown |
| `search` | Search places, artists, writers |
| `search_label` | Search |
| `scope_shown` | Just what's shown |
| `scope_all` | Everything |
| `hidden_more_one` | 1 more place matches but is hidden by your filters. |
| `hidden_more_other` | {n} more places match but are hidden by your filters. |
| `hidden_show` | Search everything |
| `count_view` | {n} in view |
| `count_match_one` | 1 match |
| `count_match_other` | {n} matches |
| `count_near` | {n} within {distance} of {name} |
| `count_visited` | {n} visited |
| `count_visited_near` | {n} visited within {distance} |
| `count_wanted` | {n} on your list |
| `count_wanted_near` | {n} on your list within {distance} |
| `alert_head` | {n} places near you |
| `count_match_near_one` | 1 match within {distance} |
| `count_match_near_other` | {n} matches within {distance} |
| `near_me` | Near me |
| `gpx` | Share GPX file |
| `gpx_busy` | Making the file… |
| `gpx_failed` | The file couldn't be made. Try again. |
| `nearest` | Nearest first |
| `layer_n` | {layer} · {n} |
| `layer_switch` | Show {layer} |
| `layer_off` | {layer} turned off. |
| `undo` | Undo |
| `visited_tag` | Visited {date} |
| `wanted_tag` | On your list |
| `multi_tag` | {n} parts |
| `access_sr` | Access: {label} |
| `loading` | Loading… |
| `error` | The list couldn't be shown. Try again. |
| `retry` | Try again |
| `empty_visited_near` | You haven't visited anywhere within this distance. |
| `empty_visited` | You haven't marked anywhere as visited yet. Open a place and tap "Mark as visited". |
| `empty_wanted_near` | Nothing on your list within this distance. |
| `empty_wanted` | Your list is empty. Open a place and tap "Want to visit" to add it. |
| `empty_near` | Nothing within this distance. Move the slider to look further, or turn on more layers. |
| `empty_search` | No places match. Try another word, or turn on more layers. |
| `empty_view` | No places in view. Zoom out, move the map or turn on more layers. |
| `add_missing` | Know a place that's missing? Add a place |

**Places you added (REQ-23; new-places.md section 2).** In the view and near modes the person's own proposals that
are not yet on the map for everyone are merged in by distance, with the square mini pin, `place_mine.badge` and their
state word (S-08); they are never in search results or the want-to-visit list. Under `empty_view` and `empty_near`,
and at the foot of a list in those modes, the line `add_missing` opens Add a place (S-26). While the server's
`features.places` is absent the line is hidden; places already added stay.

**Modes** (tested in this order, `WEB-050`): wishlist only; search text; Places near; in view. A fifth mode, **alert places**, opens from a tap on a notification or card that named several places: the list shows exactly those places, lead first, headed `list.alert_head`, each row tagged with its distance as of the alert; closing it returns to the map. The count line uses
the first matching `count_*` key. Numbers use thousands separators.

| Rule | Value |
|---|---|
| Rows | Mini pin; name (weight 500); second line "[artist or author] · [place, else kind, else the layer's kind for the grade]"; right tag: "Visited {date}" with a tick, else a star for wanted, else the distance in Places near mode, else "{n} parts". Visited tags use `--visited`. The full row is the target (min 56 px). |
| Order | Grouped under layer headings in manifest order; inside a layer, nearest to the map centre first in "in view", alphabetical (fixed `en-GB` collation) in search; one section "Nearest first" in near mode. No row cap: the list is virtualised and ordered by the database (`WEB-054`, `BUG-006`). |
| Layer headings | "{layer} · {n}" with a switch (`role=switch`, name `list.layer_switch`), sticky; absent in the wishlist view and in near mode, where the same switches sit on a strip of layer chips with counts (`WEB-016`, `WEB-053`). |
| Search | Every typed word must match (any order), folded for accents and case, over name, place, artist, author, group and kind (`WEB-031`, `BUG-027`). From 2 characters one hit zooms there at `max(current, 14)`; several fit the map with 40 px padding, max zoom 14; one character filters without moving the map (`WEB-032`). Clearing returns to "in view" and does not move the map (`WEB-033`). Debounce 300 ms. |
| Search scope | Default "Only what is shown", as the web. "Everything" searches the whole database. In the default scope the line `hidden_more_*` and its link tell the person what filters left out (`BUG-005`). The scope returns to the default when the search is cleared. |
| Near me | Visible when there is a position fix and no start point; sets the start point to My location at the saved distance. |
| Progress line | "N of M places shown visited": M is the shown places that are not `gone`, N those visited; computed in SQL; follows every filter and the near distance (`WEB-056`). N is bold (`tParts`). |
| Share GPX file | Exports the whole match set of the current mode (not a page of it) as GPX 1.1 with the fields of `WEB-100`, type taken from the kind, links to the public site, control characters removed (`BUG-017`); file `interesting-rocks.gpx` or `want-to-visit.gpx`; delivered through the system share sheet. Disabled when the list is empty. The file's description (`metadata/desc`) holds the credit of each layer it has places of, which goes wherever the file goes. |
| Tap a row | Opens the card, centres the map at zoom 14 or more, closes the list. |
| Refresh | The list does not redraw while closed (`BUG-028`); it redraws from the database when opened. Open, it follows map moves after they end (debounce 250 ms). |

States: loading (rows as grey bars after 300 ms; reduced motion: no shimmer); empty (the six strings above); error
(`list.error` with Try again); offline (no change). Screen readers hear the count line politely after it
settles (1 s after the last change).

Tests:
- [core unit] listMode picks wishlist, search, near, view in that order and the right count key
- [core unit] ordering: nearest to centre in view, alphabetical in search, by distance in near; no layer is starved
- [core unit] search matches every word in any order, folds accents, and covers the six fields only
- [core unit] progress counts shown places not gone, and visited among them
- [core unit] GPX golden file for in view, search, near and wishlist, XML-escaped, no control characters, moved pins at their new position
- [data build] list queries return the same rows as a brute-force filter for ten random view boxes
- [component] ListSheet shows each of the five empty messages for its mode
- [component] ListSheet shows the hidden-by-filters line with the right plural and the Search everything link
- [component] PlaceRow accessible name includes the layer, the access text and the visited date
- [browser e2e] Search "angel north" finds the Angel of the North; clearing keeps the map where it is
- [browser e2e] Layer heading switch turns a layer off and Undo brings it back
- [browser e2e] Share GPX file with the network off produces a file whose rows equal the list

## S-08. The place card (sheet) (REQ-03, REQ-09, REQ-13)

**Purpose.** Everything about one place, in the website's order, plus what people have found there and the ways
to act. Opened by a pin, a list row, a link, a search result or a notification.

```
 ------ handle ------
 Sheepfold at Rydal                  [x]
 (dot) ANDY GOLDSWORTHY · SHEEPFOLDS
 Rydal, Cumbria
 [ Mark as visited ] [ * Want to visit ]
 [ Directions   420 yd north-east      ]  <- opens Which way?
 +-------------------------------------+
 |  photo, 3:2                         |
 | (<)                          (>)    |
 |                              2 / 4  |
 +-------------------------------------+
 Photo: Jane Doe, CC BY-SA 2.0, via Geograph
 About text, up to 62 characters wide.
 Note text, smaller and grey.
 RECENT VISITS
 Found on 12 Nov 2026. Two people could not
 find it since.
 Condition: Fair, reported 3 Dec 2026.
 Last checked 8 Dec 2026.
 Artist       Andy Goldsworthy
 Type         Sheepfold (3)
 Access       Free public access
 Last seen    5 Dec 2026, by you
 Grid ref     NY 36556 06226
 Lat, long    54.45123, -2.99871  [Copy]
 Source       Wikidata Q123, OpenStreetMap
 Data: Wikidata (CC0); © OpenStreetMap...
 Photo on Geograph                        <- links, not buttons
 Hide Andy Goldsworthy
 Couldn't find it, or spotted a problem?
 YOUR REPORTS ON THIS PLACE
 Found it · Condition: Fair   Sent
```

Once visited, the two rows of buttons are these, and Hide is gone:

```
 v Visited 5 Dec 2026
 [ Edit my visit ]  [ Share            ]
 [ Directions   420 yd north-east      ]
```

**The buttons come first** (Edward, 28 December 2026: "Mark as visited above fold, add comment should be part of that",
"Too many options", "More info links to same place as source, so no need for that"). They stand under the name, before
the photo, so they show without scrolling on every phone, photo or not. At most four show at once, and what is seldom
wanted is a quiet link at the end of the card, or is not there: Directions is one button that also says how far and
which way, the date and Remove are in Edit my visit (S-12b), Want to visit goes once the place is visited (unless it is
still on the list, so that it can be taken off), and More info is left out when the Source row links to the same page.

D-UX-27 The card opens half-height (about 62 % of the screen) scrolled to the top, the map's pin lifted into the
visible part above it, and can be dragged to full height. With no photo the photo block and credit line are
absent and the close button takes the panel colour (`WEB-070`). The photo is at most 30 % of the screen high at
half height and 42 % at full height. (one-handed use, `WEB-070`)

| key (prefix `card.`) | text |
|---|---|
| `close` | Close |
| `handle` | Drag to resize the card |
| `photo_alt` | {name}: photo by {artist} |
| `photo_count` | {i} / {n} |
| `photo_prev` | Previous photo |
| `photo_next` | Next photo |
| `photo_full` | Show the photo full screen |
| `photo_offline` | Photo available online |
| `photo_loading` | Loading the photo… |
| `photo_failed` | The photo couldn't be loaded. |
| `photo_retry` | Try again |
| `credit` | Photo: {artist}, {licence}, via {host} |
| `host.geograph` | Geograph |
| `host.commons` | Wikimedia Commons |
| `host.app` | Interesting Rocks |
| `eyebrow` | {layer} · {group} |
| `distance_sr` | Directions: {distance} {direction} |
| `hidden` | Your filters hide this place on the map. It's shown here because you opened it. |
| `removed` | This place is no longer on the map. |
| `added_app` | Added through Interesting Rocks. |
| `added_by_you` | You added this place. |
| `fact.artist` | Artist |
| `fact.author` | Writer |
| `fact.type` | Type |
| `fact.date` | Date |
| `fact.listed` | Listed {year} |
| `fact.access` | Access |
| `fact.seen` | Last seen |
| `fact.grid` | Grid ref |
| `fact.latlon` | Lat, long |
| `fact.approx` | {coords} (approx.) |
| `fact.source` | Source |
| `fact.type_n` | {type} ({n}) |
| `data` | Data: {attribution} |
| `society.from` | From the records of {society} |
| `society.record` | Record {id} |
| `society.data` | Data © {society}, revised {date}. Used with permission. |
| `society.data_undated` | Data © {society}. Used with permission. |
| `copy` | Copy |
| `copy_sr` | Copy coordinates |
| `copied` | Coordinates copied. |
| `seen.you` | {date}, by you |
| `seen.photo` | {date}, in a photo by {who} |
| `seen.photo_link` | see photo |
| `seen.osm` | {date}, checked on the ground by an OpenStreetMap mapper |
| `seen.none` | Not recorded yet |
| `seen.stale` | may have changed since |
| `seen.unknown_who` | unknown |
| `src.wikidata` | Wikidata {id} |
| `src.osm` | OpenStreetMap |
| `src.commons` | Wikimedia Commons |
| `src.geograph` | Geograph |
| `src.openplaques` | Open Plaques |
| `src.nhle` | Historic England list entry {id} |
| `src.hes` | Historic Environment Scotland {id} |
| `src.cadw` | Cadw record {id} |
| `src.gcr` | Geological Conservation Review site {id} |
| `src.lpo` | Limestone Pavement Order {id} |
| `src.hand` | Added by the makers of this map |
| `src.repeat` | {label} ({n}) |
| `visit.mark` | Mark as visited |
| `visit.done` | Visited {date} |
| `visit.edit` | Edit my visit |
| `visit.share` | Share |
| `visit.remove` | Remove this visit |
| `visit.date_label` | Date of your visit |
| `visit.marked` | Marked as visited. |
| `visit.removed` | Visit removed. |
| `visit.undo` | Undo |
| `want.add` | Want to visit |
| `want.on` | On your list |
| `want.added` | Added to your list. |
| `want.removed` | Removed from your list. |
| `signin_note` | You need a free account to mark places. These buttons take you to sign in first. |
| `noserver_note` | Marking places isn't switched on in this copy of the app. |
| `log` | Couldn't find it, or spotted a problem? |
| `dir` | Directions |
| `dir_none` | No maps app found, so the coordinates have been copied instead. |
| `more` | More info |
| `more_geograph` | Photo on Geograph |
| `hide` | Hide {layer} |
| `more_offline` | You're offline. This link needs a connection. |
| `mine.head` | Your reports on this place |
| `mine.all` | All my reports |
| `community.head` | Recent visits |
| `community.none` | No visits logged yet. |
| `community.found_on` | One person found it on {date}. |
| `community.found_many` | {Count} people found it, most recently on {date}. |
| `community.since_one` | One person has failed to find it since. |
| `community.since_other` | {Count} people have failed to find it since. |
| `community.lost_one` | One person couldn't find it on {date}. |
| `community.lost_other` | {Count} people couldn't find it, most recently on {date}. |
| `community.condition_one` | Condition: {label}, from 1 report. |
| `community.condition_other` | Condition: {label}, from {of} reports. |
| `community.needs` | Needs attention: {list}. |
| `community.need.repair` | repair ({n}) |
| `community.need.clean` | cleaning ({n}) |
| `community.need.vegetation` | overgrown ({n}) |
| `community.need.safety` | safety ({n}) |
| `community.need.path` | the way in ({n}) |
| `community.need.signage` | signs ({n}) |
| `community.need.other` | something else ({n}) |
| `community.access` | Access reported: {list}. |
| `community.acc.open` | open to all ({n}) |
| `community.acc.limited` | open with conditions ({n}) |
| `community.acc.restricted` | not open to the public now ({n}) |
| `community.may_be_gone` | It may be gone: several people couldn't find it. |
| `community.checked` | Last checked {date}. |
| `community.checking` | Checking… |
| `community.offline` | Visits other people have logged show here when you're online. |

`{Count}` is the capitalised count word (`countWord`, "Two"). The lines are built from the status record api.md section 9 returns (`found {n,last}`, `notFound {n,last}`, `condition {value,n,of}`, `needs {code:n}`, `access {code:n}`, `mayBeGone`, `day`) in this order: found line (`found_on` when `found.n` is 1, `found_many` otherwise), then `since_*` when `notFound.n` is above 0 and there is a find, or `lost_*` when there is no find; then condition, needs, access, may be gone; `{label}` is the condition word of S-12 (`log.cond.*`). The eyebrow is the layer name plus " · group" only when
the group is neither the layer's own name (singular or plural) nor the artist, with a dot in the layer colour
(`WEB-072`).

**Order and content (`WEB-070` to `WEB-078`).** Name (H2, Newsreader 24 px/1.2, 600), eyebrow, place, the buttons, photo
block, credit line, about (62 characters wide), note, the "hidden by filters" line when it applies, Recent visits,
Comments, facts (each only when it has a value, in this order: Artist, Writer, Type, Date, Access, Last seen, Grid ref,
Lat long, Source), the "Data:" line, the links, Your reports. The type is left out when the name begins with it
("Milestone, A56"), as on the website.

**A record of the Milestone Society** (its id starts `mss-`) has the Society's credit where the "Data:" line would be: its
logo, black on white in every look, `society.from`, `society.record` with the Society's own number, `society.data` with the
date it revised its data, and a link to its website, which is what its permission asks for (`core/src/places/society.ts`).
It has no Last seen while nothing but the Society's own note speaks for it. The other places of the milestones layer keep the
"Data:" line without the Society's sentence.

| Rule | Value |
|---|---|
| Access row | The label from S-05, including "Access not recorded". |
| Last seen | Evidence newest first: the person's own visit (wins when it is the same day or later than the data's), a dated photo, an OSM survey date, else "No dated evidence yet"; " · may have changed since" in `--limited-text` when the year is more than 10 below this year (a 2015 date in 2026) (`WEB-075`). |
| Source row | Links built from `src`, `wikidata` and the id; repeats collapse to "OpenStreetMap (2)"; internal strings are cleaned at build; anything else is shown as text (`WEB-077`, `BUG-020`). Links open in the system browser. |
| Recent visits | Words are built from the status record of api.md section 9 (E15, asked for the opened place when online and cached with its date; the phone may also hold the changes feed, data.md and api.md decide). Never names. Shown only when a server address is set. Cached on the phone with its date; when older than a day or offline the line `community.checked` shows. With no cache and no connection only `community.offline` shows. |
| Mark as visited | One tap marks today (local date) and opens the visit flow over the card (S-12a, decision I-70); no snackbar. Once visited, a line says "Visited 5 Dec 2026" and there are two buttons: `visit.edit` opens Edit my visit (S-12b), where the date, the photos, the comment and the report are changed and the visit is removed (`visit.removed` with Undo, `BUG-019`), and `visit.share` opens Share your visit (S-29), then or at any later time. At the end of the card, the link `log` ("Couldn't find it, or spotted a problem?") opens the whole Log a visit form (S-12). Needs the person signed in (decision I-25); signed in it works offline and is also sent in the background. (REQ-09) |
| Want to visit | A toggle (`aria-pressed`), gold border when on, with a snackbar. Signed in only, as Mark as visited. Not shown on a visited place, unless it is on the list. |
| Signed out (I-25) | Mark as visited, Want to visit and Log a visit stay visible, with `signin_note` under the two buttons. A tap on any of them goes to the sign-in screen (S-14) with the reason; when the person comes back signed in, the mark is made (or Log a visit opens); back without signing in, nothing is written. Marks already on the phone from before the rule are shown as usual, and changing one also asks for sign-in. In a copy with no server address the line is `noserver_note` and the buttons do nothing. |
| Directions | One button for every way of getting there (Edward, 24 Dec 2026: "Which way and directions - these feel like the same"), with the distance and direction in it when there is a position fix: "Directions 420 yd north-east". It opens Which way? (S-10), whose button "Open maps app" gives a `geo:` link to the phone's maps app with the place's position and name (`dir_none` when there is none). The card stays underneath. |
| Hide | `hide` with the layer's name mid-sentence ("Hide holy wells"; a name whose second word has a capital keeps its capitals: "Hide Andy Goldsworthy"). Shown while the layer is on. It switches the layer off, closes the card and shows `list.layer_off` with Undo, as the list heading's switch does (Edward, 24 Dec 2026: "decide I'm not interested in that category, I can filter out easily"). A link at the end of the card; not on a visited place. |
| Show on map | Not on the card since 24 December 2026: the card leaves the map and the place's pin in view above it (D-UX-27), or beside it on a wide window ("there's already a map in the modal"). Which way? keeps its own Show on map (S-10), which closes Which way? and the card at any width and centres the map at zoom 15 (`WEB-078`). |
| More info | A link at the end of the card, only when there is a page to open that the Source row does not already link to (`moreUrl`, `lib/place/card-model.ts`); opens the system browser; refuses with `more_offline` when offline. It says `more_geograph` when what opens is a photo's page on Geograph, as for most of the Milestone Society's records: the app links to those photos and does not show them (Edward, 18 Dec 2026). |
| Photos | At most four. Swipe or the arrow buttons move between them and wrap round. Tapping the photo opens the viewer (S-09). Photos load only when online; each is credited with author link, licence link and host (`WEB-071`). Offline the block shows `photo_offline` and the credit text still shows from the database. A slow photo shows `photo_loading`; a failed one `photo_failed` with Try again. Geograph copies resolve against the public site's address. (REQ-03, REQ-13) |
| Layer off | The pin is drawn as "selected" even if its layer is off. |

The old "Your corrections" section is replaced by Log a visit and the "Your reports" list (REQ-08); there is no
private moved-pin or note kept only on the phone (`WEB-079`, `WEB-090` to `WEB-092`).

**Photos from people (REQ-22; behaviour in photos.md sections 2, 7 and 10).** People's accepted photos join the photo
block after the data's own, credited `card.credit` with `host.app`. The person's own photos of the place, in every
state, are a row `photo.mine_head` under "Your reports on this place"; a tap opens one in the viewer (S-09) with its
state, its explanation and Remove. The same state words are used in My reports (S-13). Words:

| key (prefix `photo.`) | text |
|---|---|
| `mine_head` | Your photos of this place |
| `state.waiting` | Waiting to send |
| `state.sending` | Sending… {percent}% |
| `state.failed` | Could not be sent |
| `state.pending` | Waiting to be checked |
| `state.accepted` | Shown on the place |
| `state.rejected` | Not used |
| `state.expired` | Not checked in time |
| `state.taken_down` | Taken down after a report |
| `explain.waiting` | It will be sent when you're online. |
| `explain.pending` | The person who looks after the map will check it before it's shown on the place. |
| `state.shown` | Shown on the place, not yet checked |
| `explain.shown` | Everyone can see it on this place, credited to {name}. The person who looks after the map will check it and may take it down. |
| `explain.accepted` | Everyone can see it on this place, credited to {name}. |
| `explain.rejected` | It wasn't used because {reason}. Only you can see this. |
| `explain.failed` | The server couldn't use this photo: {reason}. |
| `explain.refused` | Our server refused this photo. Remove it and add it again. |
| `explain.missing` | The copy on this phone is gone. Remove it and add it again. |
| `reason.blurry` | it's too dark or blurred to show the place |
| `reason.other_place` | it doesn't show this place |
| `reason.people` | people can be recognised in it |
| `reason.private` | it shows something private, such as a home or a number plate |
| `reason.rules` | it breaks the photo rules |
| `reason.copy` | it may be someone else's photo |
| `reason.duplicate` | the place already has photos like it |
| `remove_title` | Remove this photo? |
| `remove_body` | It's deleted from our server and taken off the place straight away. Anyone who copied it while it was shown may keep their copy, as its licence allows. |
| `remove_yes` | Remove |
| `remove_no` | Keep it |
| `removed` | Photo removed. |

**Places added through the app (REQ-23; behaviour in new-places.md sections 2.6, 2.8, 3.4 and 5.4).** The card of
any place whose id starts `ir-` says `card.added_app` (worked out from the id; the layer's attribution says the rest),
and, when the person added it, `card.added_by_you` as well.

Until it is on the map for everyone, the person's own proposal has a card of its own (`MyPlaceCard`, in the place
card's sheet), opened from its square pin, its list row or its row in Your places: the name; the layer or
`place_mine.layer_none`; `place_mine.badge`; the state line (with the reason, and `place_mine.changed` when the owner
changed something on accepting); `place_mine.added_on`; the position line (`place_mine.pos_gps` or `pos_map`); the
note under `place_mine.note_head` with `place_mine.note_public` (or `place_mine.note_private` for a place sent under the first rules, agreement 1, which said the note would not be published; neither line when the version is not known, as for a place learnt from a list that gives none); Directions and Which way? as on any card; and Remove.
No photos, marks, Log a visit, community status or share. A row that could not be sent shows its words and Remove; one
refused because the rules for places changed shows `propose.send_again` (S-26), which goes through the agreement
first.

The pin (new-places.md 2.6) is a 20 px rounded square, never a circle, named `place_mine.pin_label` with the state
word; drawn above the public pins, never clustered, whatever the filters. Remove asks `place_mine.remove_title` with
the body for its state: `remove_unsent` before it is sent, `remove_sent` once sent and not accepted (waiting, not
accepted, not checked in time, taken off), `remove_accepted` once accepted; `remove_yes` removes it and shows
`place_mine.removed`. In every case the row leaves this phone at once and the person's other phones at the next
refresh. The state words, by state: on this phone `waiting`, `sending`, `failed`; from the server `pending`,
`accepted`, `rejected`, `expired`, `taken_down`; `on_map` once the public data holds the place, when its row opens the
public card instead. `place_mine.changed` lists what changed (`changed_name`, `changed_layer`, `changed_pos`) joined by
`place_mine.and` for two and `place_mine.list` for three. The reasons (`place_mine.reason.*`) are also the words the
reviewer chooses from on the review page (Appendix). Words:

| key (prefix `place_mine.`) | text |
|---|---|
| `badge` | Added by you |
| `pin_label` | {name}, added by you, {state} |
| `state.waiting` | Waiting to send |
| `state.sending` | Sending… |
| `state.failed` | Could not be sent |
| `state.pending` | Waiting to be checked |
| `state.shown` | It goes on the map for everyone the next time the places are updated, and is checked afterwards. |
| `state.accepted` | Accepted. It will be on the map for everyone the next time the places are updated. |
| `state.on_map` | On the map for everyone |
| `state.rejected` | Not accepted: {reason}. Only you can see it. |
| `state.expired` | Not checked in time. Only you can see it. |
| `state.taken_down` | Taken off the map: {reason}. Only you can see it. |
| `reason.exists` | it's already on the map |
| `reason.unconfirmed` | there wasn't enough to be sure it's there |
| `reason.no_layer` | it doesn't fit any of the map's layers |
| `reason.private` | it's a home or on private land |
| `reason.outside` | it's outside the area the map covers |
| `reason.copied` | it seems to be copied from another source |
| `reason.rules` | it breaks the rules for places |
| `changed` | We changed {what} when we accepted it. |
| `changed_name` | the name |
| `changed_layer` | the layer |
| `changed_pos` | the position |
| `and` | {first} and {second} |
| `list` | {items} and {last} |
| `layer_none` | Layer not chosen |
| `added_on` | Added on {date} |
| `pos_gps` | From your phone, GPS ±{n} m |
| `pos_map` | Chosen on the map |
| `note_head` | Your note |
| `note_private` | Only you and the person who checks it can see your note. |
| `note_public` | Once the place is accepted, your note is shown with it. It may be edited first. |
| `note_public_now` | Your note is shown with the place from the next update of the places. It may be edited later. |
| `remove` | Remove this place |
| `remove_title` | Remove this place? |
| `remove_unsent` | It hasn't been sent, so it's simply deleted from this phone. |
| `remove_sent` | It will be deleted from your map and from our server. |
| `remove_accepted` | It stays on the map for everyone, with nothing to link it to you. It will be taken off your list of places you've added. |
| `remove_yes` | Remove |
| `remove_no` | Keep it |
| `removed` | Place removed. |

**Comments (REQ-22 stage B; behaviour in comments.md sections 2 and 3, decisions I-47 to I-52).** A section headed
`comment.head` after Recent visits, drawn only while the server's `features.comments` is present (comments already on
the phone stay, and are listed in My reports, S-13); never on a proposal's own card (`MyPlaceCard`) nor on the card of
a place that has left the map. In order: the person's own comments that are not accepted, and own accepted ones the
server did not return, newest first, each with its text, `byline` (their credit name and the day written), the state
word and its explanation (with the reason when not used) and Remove; then, online, other people's accepted comments,
newest day first, at most 20, each with its text, `byline` and Report this comment (S-09); an own accepted comment is
drawn once, in its place among them, marked `mine`, with Remove and without Report; comments reported on this phone and
those of a hidden person are left out; `more` when the server has more than 20; `licence`, linked to the deed, under any
shown. With nothing to show there is no section. Adding a comment is part of the visit (S-12a, S-27), so the section has
no button of its own (Edward, 28 December 2026). Loading: own comments, then `loading` when there are any. Failed: own comments, then `failed` with `retry`. Offline: own comments in every state, then
`offline`. Every comment is plain text with its line breaks kept and its direction its own (`dir="auto"`), never a
link, never formatted.

The state words, by state: on this phone `waiting`, `sending`, `failed`; from the server `pending`, `accepted`,
`rejected`, `expired`, `taken_down`. Remove asks `remove_title` with `remove_unsent` before it is sent or `remove_sent`
once sent, in any state; `remove_yes` takes it off this phone's card and list at once and shows `removed`, and the
person's other phones lose it at their next refresh. A failed comment shows its words and Remove; one refused because
the rules for comments changed shows `send_again`, which goes through the agreement first. The reasons
(`comment.reason.*`) are also the words the reviewer chooses from on the review page (Appendix). `row_sr` names a
comment's row in My reports (S-13). Words:

| key (prefix `comment.`) | text |
|---|---|
| `head` | Comments |
| `offline` | Comments from other people show here when you're online. |
| `loading` | Loading comments… |
| `failed` | The comments couldn't be loaded. |
| `retry` | Try again |
| `byline` | {name}, {date} |
| `mine` | Yours |
| `licence` | Comments are shared under CC BY-SA 4.0. |
| `more` | Only the newest {n} are shown. |
| `state.waiting` | Waiting to send |
| `state.sending` | Sending… |
| `state.failed` | Could not be sent |
| `state.pending` | Waiting to be checked |
| `state.accepted` | Shown on the place |
| `state.rejected` | Not used |
| `state.expired` | Not checked in time |
| `state.taken_down` | Taken down after a report |
| `explain.waiting` | It will be sent when you're online. |
| `explain.pending` | The person who looks after the map will check it before it's shown on the place. |
| `state.shown` | Shown on the place, not yet checked |
| `explain.shown` | Everyone can see it on this place, credited to {name}. The person who looks after the map will check it and may take it down. |
| `explain.accepted` | Everyone can see it on this place, credited to {name}. |
| `explain.rejected` | It wasn't used because {reason}. Only you can see this. |
| `explain.expired` | Nobody checked it within 90 days. Only you can see this. |
| `explain.taken_down` | It was taken down after a report. Only you can see this. |
| `explain.failed` | The server couldn't accept this comment: {reason}. |
| `reason.personal` | it names people or gives their details |
| `reason.offensive` | it's rude or unkind |
| `reason.advert` | it advertises something |
| `reason.off_topic` | it's not about this place |
| `reason.unsafe` | it encourages something unsafe or unlawful |
| `reason.copied` | it seems to be copied from somewhere else |
| `reason.rules` | it breaks the rules for comments |
| `remove` | Remove this comment |
| `remove_title` | Remove this comment? |
| `remove_unsent` | It hasn't been sent, so it's simply deleted from this phone. |
| `remove_sent` | It's deleted from our server and taken off the place straight away. Anyone who copied it while it was shown may keep their copy, as its licence allows. |
| `remove_yes` | Remove |
| `remove_no` | Keep it |
| `removed` | Comment removed. |
| `send_again` | Send again |
| `row_sr` | {place}, {status}, {date} |

Tests:
- [core unit] lastSeen: every branch of `WEB-075` including partial dates and the 2015 and 2016 edge in 2026
- [core unit] sourceRefs builds the nine recognised sources, collapses repeats, hides leaking strings and rebuilds compact-layer links
- [core unit] licenceUrl maps CC BY, CC BY-SA with a port, CC0 and public domain, and leaves others unlinked
- [core unit] countWord gives "One" to "Ten" and digits above; communityLines builds each sentence from the api.md status record, including no find, find only, find then misses, misses only and may-be-gone
- [core unit] compact records rebuild their link, kind and source as the web does
- [component] PlaceCard shows facts in order, hides empty rows, shows the offline placeholder with the credit, and the filter-hidden line
- [component] VisitButton marks today, shows the date, removes with Undo, and changes the date through the picker
- [component] CommunityStatus shows each sentence, the checked line and the offline line, and nothing when no server is set
- [browser e2e] Card opens from a pin, a list row and a link; Back closes it; photo credit matches `Photo: .+(CC|Public domain)`
- [app unit] signed out, the marks ask for sign-in and are made after it; back without signing in writes nothing (AU-CARDACT-11 to 13)
- [component] the card in both states: signed out the note shows and the buttons lead to sign-in; signed in they mark at once
- [browser e2e] signed out, Mark as visited and Want to visit lead to the sign-in screen and write nothing, Log a visit opens no sheet, Your places and the filters say what is missing (BE-READONLY-01 to 03); marks already on the phone are shown, survive a reload and are listed (BE-MARKS-01); signed in, they work with the network off and survive a reload (waits for the browser sign-in harness)
- [emulator] Opening a place from a link shows its card
- [component] the card's comments: others' with byline and the licence line linked to the deed, Report only on others', own ones in each state with Remove, the offline, loading, failed and none lines; no section while `features.comments` is absent (CT-COMMENT-03)

## S-09. Photo viewer (full-height layer) (REQ-03, REQ-13)

Black full-height layer (`LAYER.VIEWER`) over the card. Pinch to zoom from 1 to 4 times, drag to move when zoomed, double-tap toggles 2
times, swipe sideways for the next photo, Back or the close button leaves. The credit line is always shown at the
foot, with its links. Buttons are 48 px: close (top right), previous, next, zoom in, zoom out.

| key (prefix `viewer.`) | text |
|---|---|
| `close` | Close the photo |
| `zoom_in` | Zoom in |
| `zoom_out` | Zoom out |
| `count` | Photo {i} of {n} |

**Report this photo (REQ-22; photos.md section 9).** Under a person's photo, never under the data's own, a button
opens the report dialog: a reason, an optional note, the tick to hide the author's photos on this phone, and the
contact line. Signed in or not. It is a full-height layer (`LAYER.FLAG`, section 1.4) because of its seven reasons; its
rules link (`photo_agree.rules_link`) opens the server's `/rules`, as the agreement's does. Send hides the photo on this
phone at once whatever the answer; offline the report is kept on the phone and sent when the next place card opens
online (`offline` says so). Words:

| key (prefix `photo_flag.`) | text |
|---|---|
| `button` | Report this photo |
| `title` | Report this photo |
| `why` | What's wrong with it? |
| `person` | It shows a person who can be recognised |
| `offensive` | It's offensive or unpleasant |
| `unlawful` | It may be unlawful |
| `private` | It shows something private |
| `copy` | It's someone else's photo, used without permission |
| `wrong_place` | It shows a different place |
| `other` | Something else |
| `note_label` | Anything to add (optional) |
| `hide` | Also hide photos and comments by this person on this phone |
| `send` | Send report |
| `cancel` | Cancel |
| `sent` | Thank you. The person who looks after the map will check it. It's now hidden on this phone. |
| `offline` | You're offline. The photo is now hidden on this phone, and your report will be sent when you're online. |
| `contact` | You can also write to {contact}. |

**Report this comment (REQ-22 stage B; comments.md section 3.4, decision I-50).** Under each comment on the card
(S-08) that is not the person's own, signed in or not, the button `comment_flag.button` opens the same dialog
(`LAYER.FLAG`, over the card) with the words below: six reasons, an optional note of up to 300 characters, the tick
`hide` and the contact line. Send hides the comment on this phone at once whatever the answer;
offline the report is kept on the phone and sent when the next place card opens online (`offline` says so). Hiding a
person hides both their photos and their comments, by one list on the phone, which is why both ticks name both.
Words:

| key (prefix `comment_flag.`) | text |
|---|---|
| `button` | Report this comment |
| `title` | Report this comment |
| `why` | What's wrong with it? |
| `offensive` | It's offensive or unpleasant |
| `private` | It gives someone's personal details |
| `spam` | It's advertising or spam |
| `misleading` | It's wrong, or could put someone in danger |
| `unlawful` | It may be unlawful |
| `other` | Something else |
| `note_label` | Anything to add (optional) |
| `hide` | Also hide photos and comments by this person on this phone |
| `send` | Send report |
| `cancel` | Cancel |
| `sent` | Thank you. The person who looks after the map will check it. It's now hidden on this phone. |
| `offline` | You're offline. The comment is now hidden on this phone, and your report will be sent when you're online. |
| `contact` | You can also write to {contact}. |

Reduced motion: no zoom animation. Offline: cannot open (there is no photo); the card's placeholder is not a link.

Tests:
- [component] PhotoViewer shows the credit with its links, wraps between photos, and clamps zoom to 1 to 4
- [browser e2e] Pinch is not needed: the buttons zoom and move between photos
- [component] Report this comment: six reasons, the note, the hide tick, the offline line, the contact (CT-COMMENT-04)

## S-10. Which way? (full-height layer) (REQ-06)

**Purpose.** Distance and bearing to a place, from the GPS alone, with a map of the place and the person below
(the owner, 28 December 2026: "the directions which way modal needs to show map in lower half of screen"). The arrow
and the distance need no map and no connection.

```
 [<] Which way?
       To Sheepfold at Rydal
   +---------+
   |    N    |   420 yd
   |    ^    |   north-east
   |  arrow  |   GPS ±8 m
   +---------+
 (notes, if any)
 +--------------------------------+
 |        map: the place's pin    |
 |        in the middle, and      |
 |        your own dot            |
 | © OpenStreetMap contributors   |
 +--------------------------------+
 [ Open maps app ]
```

| key (prefix `way.`) | text |
|---|---|
| `title` | Which way? |
| `to` | To {name} |
| `distance_sr` | {name} is {distance} away, to the {direction}. |
| `waiting` | Finding your position… |
| `slow` | Still looking. Going outside helps. |
| `rough` | GPS is rough here (±{n} m), so the distance may be out. |
| `northup` | No compass found, so north is at the top. Once you start moving, the arrow turns to point the way you're walking. |
| `calibrate` | The compass seems unsure. Move the phone in a figure of eight. |
| `here` | You are here. |
| `here_hint` | Look around. The pin can be a little out. |
| `here_approx` | We only know roughly where this place is, so look a little further around. |
| `off` | Location is switched off on this phone. Switch it on to see the way. |
| `denied` | Location is off for this app. To see the way, allow location for Interesting Rocks in your phone's settings. |
| `approx` | To point the way, the app needs your precise location. Allow precise location in your phone's settings. |
| `map_label` | Map of {name} and where you are |
| `dir` | Open maps app |
| `log` | Log a visit |
| `visit` | Mark as visited |
| `back` | Back |
| `status` | GPS ±{n} m |

| Rule | Value |
|---|---|
| Source | Fixes from the geolocation adapter at high accuracy while the screen is open; the screen asks the phone to keep the display on while open where the WebView allows it (Wake Lock, no permission). |
| Arrow | Rotation = bearing minus heading. With no heading the arrow is drawn on a north-up rose at the true bearing; `way.northup` shows once the compass has had 2 seconds to start (`COMPASS_GRACE_MS`), so it does not flash up while the compass wakes. The heading carries the compass's own accuracy: `low` adds `way.calibrate`; `unreliable` is not used for the arrow and shows `way.northup` and `way.calibrate`. |
| Compass | On Android the readings come from the phone's sensors through the `ir-alerts` plugin (rotation vector, else geomagnetic rotation vector, else accelerometer with magnetometer), right with the phone flat or held upright and with the screen turned; the web view's `deviceorientationabsolute` is the second source when the plugin is missing or silent. The iPhone uses `webkitCompassHeading` (I-22). D-ARCH-07. |
| Layout | The upper part holds the name, the arrow beside the distance, direction word and GPS figure, then the status, hint and notes; the lower part, at least 40 percent of the height and never under 11rem, is the map. Everything fits without scrolling at 360 x 640 and 390 x 844; with large text the upper part scrolls on its own and the map keeps its height. |
| Map | The main map's base layers (plain background, overview, online tiles under the Online map detail setting), the place's pin and the person's dot, cone and accuracy circle, and the credit "© OpenStreetMap contributors" in plain words at its bottom left whenever map pictures show. Centred on the place, at the closest whole zoom (5 to 17) that keeps the person inside it; it zooms out at once when they would leave it and in only when they are well inside the next zoom, so new map pictures are asked for only when the zoom changes. Once the person drags or zooms it, it stays where they put it until the screen opens again. It watches no position of its own, is made when the screen opens and removed when it closes, and if it cannot be made the screen shows no map and works as before. |
| Privacy | The map is centred on the place, not on the person, so its pictures are of normal detail; they cover the ground between the place and the person, which the privacy notice says ("What leaves your phone, and when"). |
| Update | Text updates at most every 2 seconds; the screen reader line (`aria-live=polite`) at most every 5 seconds and only when the distance changed by 10 percent or the direction word changed. |
| Arrived | Distance 25 m or less (100 m or less for an approximate place) with accuracy 50 m or better: `way.here` with `way.here_hint` or `way.here_approx`, one buzz (haptic, with the words as the visible equivalent), and "Mark as visited" becomes the primary button above "Open maps app" (I-70); once visited, "Add photos or a comment" instead. |
| Buttons | "Open maps app" only, besides the arrival button. There is no "Show on map" since 28 December 2026 (I-75): the map is on the screen. |
| Rough | Accuracy worse than 50 m shows `way.rough` in `--limited-text`. |
| Permission | The explainer of S-04 first if location has not been asked for. |

Tests:
- [core unit] bearing, distance and fmtBearing for ten fixed pairs of points
- [core unit] isArrived for exact and approximate places and for poor accuracy
- [component] BearingArrow rotates by bearing minus heading and falls back to north-up
- [app unit] the zoom of the map keeps the person in view, in whole steps, without jumping at the edge
- [JVM] the compass sums for flat, upright, on its side and each compass point
- [browser e2e] the map shows the place and the person, with the credit, at 360 x 640 and 390 x 844 with nothing to scroll
- [emulator] with the emulator's sensors set, the arrow turns and "No compass found" does not show
- [browser e2e] With the network off and an injected position, Which way? shows 420 yd north-east for the fixture place, then "You are here." after the position moves onto it
- [emulator] Which way? with mock positions shows a falling distance

## S-11. Your places: visited and want to visit (route) (REQ-09)

**Purpose.** See and reopen what the person has marked, with or without a connection. Marking needs an account
(I-25); the lists are shown either way.

```
 [<] Your places
 [ Visited (12) | Want to visit (5) ]
 [Show on the map]  [Share GPX file]
 (pin) Sheepfold at Rydal      5 Dec 2026
       Andy Goldsworthy · Cumbria
 ...
 Kept on this phone. Sign in to keep them
 with your account too.
```

| key (prefix `places.`) | text |
|---|---|
| `title` | Your places |
| `tab_visited` | Visited ({n}) |
| `tab_wanted` | Want to visit ({n}) |
| `empty_visited` | You haven't marked any places as visited yet. Open a place and tap "Mark as visited". |
| `empty_wanted` | Your list is empty. Open a place and tap "Want to visit" to add it. |
| `show_map` | Show on the map |
| `gpx` | Share GPX file |
| `removed` | No longer on the map |
| `kept_local` | Saved on this phone. Sign in to save them to your account too. |
| `kept_account` | Saved on this phone and to your account. |
| `kept_waiting` | Saved on this phone. They'll be added to your account when you're online. |
| `account_body` | With a free account you can mark the places you've visited and keep a list of places you want to visit. They're saved on this phone and to your account. |
| `account_signin` | Sign in |
| `noserver` | Marking places isn't switched on in this copy of the app. |
| `tab_added` | Added by you ({n}) |
| `empty_added` | You haven't added any places yet. Tap "Add a place" to add one that isn't on the map. |
| `add` | Add a place |

**Added by you (REQ-23; new-places.md section 2).** A third tab, `tab_added`, lists the places the person proposed,
newest first, each row as in the list (S-07: the square mini pin, `place_mine.badge`, the state word); a row opens the
proposal's card (S-08), or the public card once the place is on the map for everyone. The tab holds the button `add`,
which opens Add a place (S-26); with none yet it shows `empty_added`. Opening the tab refreshes the states from the
server (at most once in 10 minutes). While the server's `features.places` is absent the button is hidden; places
already added stay.

Signed out (decision I-25): above the tabs the page says what an account gives (`account_body`) with a Sign in
button (`account_signin`, to S-14 with the reason, back here after); the tabs, the counts and any marks already on
the phone from before the rule are shown as usual, with `kept_local` under them. In a copy with no server address
the page shows `noserver` instead and no button. Signed in, the page is as before, with `kept_account`.

Visited sorts newest first; the wishlist sorts nearest first when there is a fix, otherwise by date added. "Show
on the map" turns on "Want to visit only" (S-05) and returns to the map. A row of a place that a data update
removed shows its saved name and layer from the phone's own copy and the tag `places.removed`; opening it shows
a short card with `card.removed`, "Want to visit" or "Mark as visited" toggles and no map actions (data.md owns
the reconciliation). Marks made by a build before decision I-25 stay on the phone and are shown; on first sign-in,
the lists on the phone and on the account are joined, never replaced (data.md owns the rule).

Tests:
- [component] YourPlaces shows both tabs with counts, the right empty message and the kept-where line for signed out, signed in and waiting
- [component] YourPlacesPage signed out says what an account gives with Sign in and still lists marks on the phone; with no server it says marking is off; signed in neither shows
- [app unit] marking visited and wanted writes the user database at once with a name, layer and position snapshot and survives a places update that drops the id
- [browser e2e] Visited and wishlist survive a reload; "Show on the map" turns on want to visit only and it is not saved

## S-12a. The visit flow after Mark as visited (full-height layer) (REQ-08, REQ-09; decision I-70)

**Purpose.** Turn a mark into a visit log without a second button. "Mark as visited" (the card, or Which way? on
arrival) marks today, then opens `LAYER.LOG` with `flow: 'visit'`, titled "Visited":

1. **Photos and a comment**, on one screen: the place's name, "Marked as visited today." with a tick; "Add photos", the
   line `visit.photos.pitch` and the photo buttons of S-12 (only while the server has photos on); "Add a comment" with
   its box (S-27; only while the server has comments on). Next once there is a photo or something typed, Skip otherwise.
   Next saves the comment: before the person's first one it asks for the agreement (S-27), and "Not now" comes back here.
2. **Add more info**: the S-12 form without "What happened?" (the outcome is found), without "Change date" (the day
   is the mark's), without "Also mark it as visited" and, while comments are on, without the note, whose place the
   comment has taken (it shows when a kept report already has one). Its heading and the line `visit.info.pitch` come
   first; with photos waiting, `visit.info.photos_go`; with a comment just made, `comment_add.saved`. Nothing entered, the one button is Skip; anything entered, it is
   Send report (or Save report, by S-12's rule).

However the flow is left (Skip, Send, Close or Back), it sends one found report with whatever was added, so every
mark reaches the server and counts in the place's figures. The phone's position (I-31) goes only if the person
reached step 2, where it and its switch are shown. Sent, the snackbar is `visit.sent` with the button `card.visit.share`,
which opens Share your visit (S-29); saved offline or signed out, S-12's words. Closing never asks "Keep this report for
later?"; with a comment typed and not saved it asks `comment_add.discard_title`, and the visit is sent whatever the answer
but "Carry on".

| key (prefix `visit.`) | text |
|---|---|
| `title` | Visited |
| `done_today` | Marked as visited today. |
| `done_on` | Marked as visited on {date}. |
| `photos.head` | Add photos |
| `photos.pitch` | A recent photo shows the next visitor what to look for, and helps keep the map up to date. |
| `info.head` | Add more info |
| `info.pitch` | How does it look now? Is anything wrong? A few taps help the next person and keep the map right. |
| `info.photos_go` | Your photos are sent either way. |
| `next` | Next |
| `skip` | Skip |
| `sent` | Thanks. Your visit is saved. |

## S-12b. Edit my visit (full-height layer) (REQ-08, REQ-09, REQ-22; decision I-76)

**Purpose.** Change a visit already made, or add to it later (Edward, 28 December 2026: "If I've already visited something I
should get the option to edit my visit rather than add photos or a comment. Maybe I have photos later or a comment to
change"). `LAYER.LOG` with `flow: 'edit'`, opened by `card.visit.edit` on the card of a visited place and by the same words in
Which way?. One page, filled in with what was sent, and one button, Save, always in sight at its foot:

- the date of the visit, in the phone's own date field, never later than today, and `card.visit.remove`, which takes the mark
  off with Undo and closes the page;
- Photos (while the server has them on): those of the place the person has sent, each with where it has got to ("Waiting to be
  checked", say) and its remove button, then the buttons to add more, up to four in all. One refused or taken down is not shown.
  A photo taken out goes when the page is saved;
- the comment (while comments are on): the newest one of theirs that stands, ready to change. Emptied, it is taken away;
- "How did it look?": the rows of S-12 for a place that was found, as the person last answered them. Neither the position
  check nor its switch is here: the report goes on saying where the person was when they made the visit.

Save sends only what has changed. A report and a comment cannot be changed once sent, so a new one goes and the old one is
withdrawn or removed; new photos on their own join the report the visit has. Then the page closes with `visit.edit.saved` and
Share. Left with something changed, it asks `visit.edit.leave_title`; leaving loses the changes and keeps the visit as it was.
A visit that was shared shows what it says now (server.md section 18).

| key (prefix `visit.edit.`) | text |
|---|---|
| `title` | Your visit |
| `comment` | Your comment |
| `info` | How did it look? |
| `save` | Save |
| `saved` | Your changes are saved. |
| `leave_title` | Leave without saving? |
| `leave_body` | You've changed something about this visit. |
| `leave_drop` | Leave |
| `leave_back` | Carry on |

Tests:
- [core unit] a report read back as a draft makes the same report; two drafts are the same whatever the order of what was ticked (CU-DRAFT-28, 29)
- [app unit] the visit opened to edit is the newest found report of that day, one that says something first, or the kept draft (AU-REPORTS-63, 64)
- [component] the page filled in; Save with nothing changed sends nothing; a changed condition sends one report as from the same spot and withdraws the old one; the comment changed, and emptied; photos taken out and added; the date; removing; leaving (CT-EDITV-01 to 08)
- [browser e2e] a visit marked, then edited, and what the server holds after (BE-SHARE-01, BE-COMMENT-01)

## S-12. Log a visit (full-height layer) (REQ-08, REQ-14)

**Purpose.** Make one report about one place, like a geocacher's log: what happened (required), then anything
else that fits. It needs the person signed in (decision I-25): signed out, every way in (the card's button, the
snackbar after a mark, Which way? on arrival, a draft in My reports, a notification) asks for sign-in first and the
layer opens only once they are back signed in, so no draft is ever kept for a signed-out person. Signed in it works
online and offline as before. It opens over the place card
(`LAYER.LOG`) and closes back to it. The shape of a report is api.md's (section 8.0); this section decides what
the person sees and which parts appear for each outcome.

```
 [x] Log a visit
 Sheepfold at Rydal
 WHAT HAPPENED?
 ( ) I found it
 ( ) I looked but could not find it
 ( ) I did not look for it
     Use this to add a note or report a problem...
 WHEN   Today, 8 December 2026   [Change date]
 You are at the place: about 40 yards away,
 GPS ±10 m.
 [x] Send my phone's position with this report
 Your phone's position (GPS ±8 m) is sent with
 this report. It helps the person who looks
 after the map put the pin in the right place.
 Only they see it.
 MORE, IF YOU LIKE   (rows that fit the outcome)
 > Condition
 > It needs attention
 > Access
 > Position of the pin
 > Something else is wrong
 > Add a note
 [x] Also mark it visited on my list
 ---------------------------------------
 If the person who looks after the map uses
 your note, position or details...
 You are offline. The report is kept on this
 phone and sent when you have a connection.
 [ Save report ]
```

Which parts appear for which outcome (this is api.md's part matrix, D-API-30, drawn as the screen's rows):

| Row | I found it | I could not find it | I did not look |
|---|---|---|---|
| When, and the position check | yes | yes | yes |
| Condition | yes | no | no |
| It needs attention | yes | no | no |
| It has gone | no | yes | no |
| Access | yes | yes | no |
| Position of the pin: "in the wrong place" | yes | yes | yes |
| Position of the pin: "I can show where it is" | yes | no | no |
| Something else is wrong | yes | yes | yes |
| Add a note | yes | yes | yes |
| Also mark it visited | yes | no | no |

A row that does not fit the chosen outcome is not shown. Changing the outcome after filling something in clears
what no longer fits and shows `log.cleared` once. Words:

| key (prefix `log.`) | text |
|---|---|
| `title` | Log a visit |
| `close` | Close |
| `cleared` | Some choices were cleared because they don't fit with what happened. |
| `outcome.head` | What happened? |
| `outcome.found` | I found it |
| `outcome.not_found` | I looked but couldn't find it |
| `outcome.not_looked` | I didn't look for it |
| `outcome.not_looked_hint` | Use this to add a note or report a problem without saying you found it. |
| `outcome.required` | Choose what happened first. |
| `outcome.not_looked_needs` | Add a note or tick what's wrong, so there's something to report. |
| `when.head` | When |
| `when.today` | Today, {date} |
| `when.on` | {date} |
| `when.change` | Change date |
| `when.label` | Date of your visit |
| `pos.at` | You're at the place ({about}, GPS ±{n} m). |
| `pos.near` | You're near the place ({about}, GPS ±{n} m). |
| `pos.away` | You're some way from the place. You can still send a report, but it counts for less. |
| `pos.none` | Your position isn't known. You can still send a report. |
| `pos.past` | Your position is only used for a visit made today. |
| `pos.finding` | Finding your position… |
| `pos.check` | Check my position |
| `pos.note` | Every report says whether you were at the place and how accurate your GPS was. |
| `fix.send` | Send my phone's position with this report |
| `fix.on` | Your phone's position (GPS ±{n} m) is sent with this report. It helps the person who looks after the map put the pin in the right place. Only they see it. |
| `fix.none` | Your phone has no up-to-date position for this visit, so none will be sent. |
| `fix.off` | Your phone's position won't be sent. You can change this here at any time. |
| `fix.not_looked` | If you didn't look for it, the report won't include your position. |
| `more.head` | More, if you like |
| `cond.head` | Condition |
| `cond.hint` | How does it look today? |
| `cond.hint_art` | Some of these works are meant to wear away. Say what you see. |
| `cond.good` | Good |
| `cond.fair` | Fair |
| `cond.poor` | Poor |
| `cond.very_poor` | Very poor |
| `cond.cant_tell` | Can't tell |
| `cond.gloss.good` | Looks well kept |
| `cond.gloss.fair` | Some wear |
| `cond.gloss.poor` | Damaged or run down |
| `cond.gloss.very_poor` | In danger of being lost |
| `cond.gloss.cant_tell` | Couldn't see enough to say |
| `cond.gloss_art.good` | Intact |
| `cond.gloss_art.fair` | Some weathering |
| `cond.gloss_art.poor` | Mostly weathered away |
| `cond.gloss_art.very_poor` | Little left |
| `cond.gloss_art.cant_tell` | Couldn't see enough to say |
| `needs.head` | It needs attention |
| `needs.hint` | Tick what's wrong. This tells the person who looks after the map, but it doesn't get anything repaired. |
| `needs.repair` | Needs repair |
| `needs.clean` | Needs cleaning (graffiti or litter) |
| `needs.vegetation` | Overgrown |
| `needs.safety` | Unsafe to visit |
| `needs.path` | The way in is poor |
| `needs.signage` | Sign or plaque missing or wrong |
| `needs.other` | Something else |
| `needs.help_repair` | This app can't get anything repaired. For damage to a listed building, tell the local council. |
| `needs.help_clean` | If graffiti or damage is happening now, call 101. |
| `needs.help_safety` | If anyone is in danger, call 999. |
| `needs.help_path` | If a path isn't being looked after, the local council or the landowner can deal with it. |
| `gone.head` | It has gone |
| `gone.label` | It's not there any more |
| `gone.hint` | Only tick this if you were at the place and looked. |
| `gone.locked` | You need to be at the place to say it has gone. Your report will still say you couldn't find it. |
| `gone.waiting` | Waiting for your position… |
| `access.head` | Access |
| `access.hint` | This is about whether the public can visit, not opening hours. |
| `access.same` | No change |
| `access.open` | Open to all |
| `access.limited` | Open with conditions: a fee, booking, permission or set times |
| `access.restricted` | Not open to the public now |
| `position.head` | Where the pin is |
| `position.ok` | Nothing to report |
| `position.wrong` | The pin is in the wrong place |
| `position.fixed` | The pin is wrong and I can show where it should be |
| `position.use_mine` | Use my position (±{n} m) |
| `position.pick` | Choose on the map |
| `position.set` | New position: {lat}, {lon} |
| `position.set_far` | That's {distance} from the current pin. |
| `position.far_warn` | That's {distance} from the current pin. Check it before you send. |
| `position.far_title` | That's a long way off |
| `position.far_body` | The new position is {distance} from the current pin. Is that right? |
| `position.far_yes` | Yes, that's right |
| `position.far_no` | Choose again |
| `position.rough` | GPS is rough here (±{n} m). Wait for a better position, or choose on the map. |
| `position.too_small` | That's the same spot as the current pin. Move the cross to where the place really is. |
| `position.too_far` | That's more than 50 km from the current pin. Choose again. |
| `position.clear` | Clear |
| `details.head` | Something else is wrong |
| `details.hint` | Tick what's wrong, then say what the problem is. |
| `details.name` | The name |
| `details.kind` | The type |
| `details.year` | The date |
| `details.artist` | The artist |
| `details.description` | The description |
| `details.layer` | The layer |
| `details.other` | Something else |
| `details.text` | {field}: what's wrong? |
| `details.text_left` | {n} left |
| `details.need_text` | Say what's wrong. |
| `details.max` | You can report up to five things. |
| `note.head` | Add a note |
| `note.label` | Note |
| `note.placeholder` | What you found, how to get to it, what state it's in… |
| `note.left` | {n} left |
| `note.over` | {n} too many |
| `note.warn` | The person who looks after the map reads your note. Don't include names, phone numbers or addresses. |
| `photo.head` | Photos |
| `photo.hint` | Add up to four photos of the place. They're shown on it straight away and checked afterwards. |
| `photo.take` | Take a photo |
| `photo.choose` | Choose from your phone |
| `photo.remove` | Remove this photo |
| `photo.max` | You can add up to four photos to one visit. |
| `photo.public_warn` | If a photo is used, everyone will see it on the place with your name, under CC BY-SA 4.0. |
| `public_warn` | If the person who looks after the map uses your note, position or details to correct the map for everyone, that information becomes public and can't be taken back. |
| `also_visited` | Also mark it as visited |
| `send` | Send report |
| `save` | Save report |
| `sending` | Sending… |
| `hint_offline` | You're offline. The report will be saved on this phone and sent when you have a connection. |
| `hint_signedout` | You're not signed in. The report will be saved on this phone until you sign in. |
| `hint_noserver` | Sending isn't switched on in this copy of the app yet. The report will be saved on this phone. |
| `discard_title` | Keep this report for later? |
| `discard_body` | You haven't sent it yet. |
| `discard_keep` | Keep draft |
| `discard_drop` | Throw it away |
| `discard_back` | Carry on writing |
| `sent` | Report sent. Thank you. |
| `saved` | Report saved. It will be sent when you're online. |
| `saved_signin_title` | Report saved |
| `saved_signin_body` | Sign in to send it. It stays on this phone until then. |
| `saved_signin_go` | Sign in |
| `saved_signin_later` | Not now |
| `signin_needed` | Sign in to log a visit. Nothing has been saved. |
| `draft_kept` | Draft saved. |
| `photos_kept` | Your photos couldn't be sent with this report. They're saved on this phone with the visit: open it from "My reports" to send them. |
| `err.too_many_for_place` | You've already sent five reports about this place today. |
| `err.report_limit` | You have 2,000 reports on your account. Withdraw some to send more. |
| `err.invalid` | This report couldn't be sent: {reason}. |

| key (prefix `pick.`) | text |
|---|---|
| `text` | Move the map so the cross sits on {name}. |
| `moved` | {distance} from the current pin. |
| `use` | Use this position |
| `mine` | Use my position |
| `cancel` | Cancel |
| `cross` | The place is under the cross |
| `new_text` | Move the map so the cross sits on the place. |
| `out_of_area` | The map covers Britain and Ireland only. Move the cross onto a place there. |

Pick mode also places a new place (S-26): there `new_text` replaces `text`, and with the cross outside the map's box
(lat 49.8 to 61, lon -10.7 to 2) the bar shows `out_of_area` and Use this position is disabled.

While pick mode is open, the distance card of Places near (S-06) is not drawn: it lay over the top of the map the
person is moving (seen on the emulator with the 0.5.0 release build, 10 December 2026). The field stays, the start
point and its distance are kept, and the card is back when pick mode closes (CT-FROM-13).

**Photos (REQ-22; behaviour in photos.md sections 2, 3 and 4).** The Photos row (`log.photo.*` above) comes after
"Add a note" for every outcome, with one line under each photo about its position (`pos.*`), the camera and picture
problems, and what the limits say. Words:

| key (prefix `photo.`) | text |
|---|---|
| `pos.camera` | The spot where it was taken is sent with it (GPS ±{n} m). |
| `pos.file` | The spot where it was taken, saved in the photo itself, is sent with it. |
| `pos.none` | No position is sent with this photo. |
| `pos.off` | The spot where it was taken won't be sent. |
| `pos.switch` | Send where it was taken |
| `pos.why` | It helps the person who looks after the map put the pin in the right place. Only they see it. |
| `camera_off_title` | The camera is off for Interesting Rocks |
| `camera_off_body` | You can still choose a photo from your phone, or allow the camera in your phone's settings. |
| `camera_settings` | Open settings |
| `camera_none` | This phone has no camera the app can use. |
| `bad_format` | This picture can't be sent. Try another one. |
| `too_small` | This picture is too small to show the place. Try another one. |
| `read_failed` | The picture couldn't be read. Try again. |
| `limit.day` | You've sent 20 photos today. The rest will stay on this phone and be sent tomorrow. |
| `limit.total` | You have 200 photos on your account. Remove some to send more. |
| `limit.pending` | You have 30 photos waiting to be checked. The rest will be sent once some have been checked. |
| `limit.server` | Our server has no room for new photos just now. Yours will stay on this phone and be sent later. |

**The agreement (photos.md section 8).** Opened by the first tap on "Take a photo" or "Choose from your phone", and
again when the photo rules change. The tap on "I agree" is the act of agreeing; there is no box to tick. Words:

| key (prefix `photo_agree.`) | text |
|---|---|
| `title` | Before your first photo |
| `check` | Your photo is shown on the place as soon as it's sent. The person who looks after the map checks it afterwards and takes down anything that breaks the rules. |
| `licence` | Everyone will see your photo on the place with your name, under the licence "Creative Commons Attribution-ShareAlike 4.0" (CC BY-SA 4.0). |
| `means` | Anyone can then copy and use it, even to make money, as long as they credit you and share what they make from it under the same licence. This can't be undone for copies already made. |
| `remove` | You can remove your photo from Interesting Rocks at any time. |
| `promise_head` | By sending a photo you confirm that: |
| `promise_own` | you took it yourself; |
| `promise_people` | nobody can be recognised in it unless they agreed, and no child can be recognised at all; |
| `promise_rules` | it follows the photo rules. |
| `rules_link` | Read the photo rules |
| `licence_link` | Read the licence |
| `name_label` | Name to credit you with |
| `name_hint` | Shown with every photo and comment you send. Any name you like, but not your email address. |
| `name_bad` | Use 2 to 40 letters, numbers or spaces, and no email or web address. |
| `agree` | I agree |
| `later` | Not now |
| `changed` | The photo rules have changed: photos now go on the place straight away and are checked afterwards. Please read them again before your next photo. |

**Rules.**

| Rule | Value |
|---|---|
| Required | Only the outcome. Send or Save is disabled until it is chosen; pressing it anyway shows `outcome.required` under the group and moves focus to it. |
| Details | Up to five ticked; each ticked item opens a one-line box, 1 to 200 characters, labelled `details.text` with the item's name; empty boxes show `details.need_text` on Send. At most one "Something else" (api.md allows two; one is enough). |
| Note | 1 to 500 characters when present, counted as typed; `note.left` under 100 left, `note.over` in `--limited-text` when over and Send disabled. |
| Presence | The position check is the `derivePresence` band of api.md (section 8.0.2) from a fix no older than 120 seconds when Save is tapped, and only for a visit dated today (`pos.past` otherwise). `at` and `near` show `pos.at` and `pos.near` with `{about}` from `fmtAbout`, except that the first 25 m step (the distance is rounded up to it from anything between 0 and 25 m) reads "right here", never "about 30 yards"; `away` shows `pos.away`; `unknown` shows `pos.none`, with `pos.check` as a button which runs the S-04 explainer if location has not been allowed. The report carries the band, the accuracy and the distance rounded as api.md says. |
| Where the phone was (decision I-31) | For "I found it" and "I looked but could not find it", the report also carries the phone's position and its accuracy (api.md 8.0.4, `fix`), so that the person who looks after the map can place or move things. It is taken by the same rule as the position check (`reportFix`: a fix no older than 120 seconds, a visit dated today, 100 m or better), when Send or Save is tapped. Under the position check, a box `fix.send` (ticked by default; the choice is kept on the phone and used for the next report) and one line: `fix.on` with the fix's accuracy when it will be sent, `fix.none` when there is no fix to send, `fix.off` when the box is cleared. "I did not look for it" shows `fix.not_looked` and no box. Only the person who looks after the map sees the position (on the review pages), never other people; it is in the person's download of their data, and goes when the report is withdrawn or the account deleted. This replaces the earlier rule that a report never carries coordinates except a corrected position. |
| It has gone | Shown only for "I looked but could not find it", and enabled only when the band is `at`; otherwise `gone.locked` (no fix: `gone.waiting`). |
| Corrected position | Two buttons: "Use my position" (needs a fix of 50 m or better, as api.md requires `accuracyM` 1 to 50; otherwise `position.rough`) and "Choose on the map", which opens pick mode (`LAYER.PICK`): a fixed cross at the centre of the map, the map moves under it (Log a visit, the card and Which way? step aside meanwhile, section B "Choose on the map"; review 7), `pick.moved` updates live, Use this position and Cancel, and "Use my position" as a shortcut. A move under 5 m shows `position.too_small` and no `pick.moved` line (the line's least distance, "10 yd", beside "the same spot" read as a contradiction in the release check of 0.7.2); over 50 km `position.too_far` (both refuse). The bar's buttons (here and for a new place, S-26) each keep their words on one line: what does not fit beside the others goes to a row of its own, Use this position last and as wide as the row ("Use this / position" beside "Use my position (±5 m)" in the release check of 0.7.2). The two buttons under the choice stand a little below its words and in line with them. Over 500 m shows `position.far_warn`; over 5 km asks `position.far_title` first. A proposed position is a claim about the place, and is reviewed; the phone's own position (the row above) is evidence only. |
| Also mark visited | For "I found it" when the place is not already visited; ticked by default; sets the report's date. |
| Date | Defaults to today (local); the native picker, not after today, not more than a year back (api.md allows 400 days). Sent as a day only. |
| Warning | `public_warn` shows above the send button whenever a note, a corrected position, a "pin wrong" or a detail is present (api.md asked for this warning). |
| Closing | Back or Close with anything entered asks `discard_title`: Keep draft, Throw it away, Carry on writing. A draft is kept per place in the user database and reopens here. |
| Sending | One tap writes the report to the outbox with a client-made UUID version 7 id and sends it if signed in and online. The button is disabled for the whole send; a retry reuses the id, so the server counts it once (api.md D-API-35). |
| Result | Signed in and sent: `log.sent`, snackbar, back to the card. Signed in, offline or the server cannot be reached: `log.saved`. Signed out: the `saved_signin_*` dialog. No server address: `log.saved`, and the report stays in My reports as "Kept on this phone". Refusals map as in S-24 (`err.*` above for the two limits). |
| Free text | Goes to the server as typed; no text is shown to other people until the owner accepts it (S-13). |

D-UX-28 The three outcomes are exactly api.md's: `found` ("I found it", which is also a visit), `not_found`
("I looked but could not find it") and `not_looked` ("I did not look for it"). "Did not look" exists so someone
can report something about a place (a note, a wrong detail) without claiming a find or a failed search. (REQ-08)

D-UX-29 (superseded by decision I-25 on 9 December 2026) ~~A signed-out person can fill in and save a report on the
phone; sending needs an account.~~ Now: Log a visit asks for sign-in before it opens, the reports service keeps no
draft and writes no report for a signed-out person (it answers `needs_signin`, shown as `signin_needed`, if anything
gets that far), and reports already saved on a phone by an earlier build stay and are sent after sign-in as before.
"Sign in to send it" (`saved_signin_*`) is left for those. (REQ-08, REQ-09)

D-UX-30 The condition glosses depend on the layer: Goldsworthy and land art use the "weathering" set (`gloss_art`),
every other layer the default set. (reporting-model, REQ-08)

Tests:
- [core unit] reportDraftValid: outcome required; details need text of 1 to 200 characters; at most five details; note 1 to 500; gone only with not_found and band at; parts outside the outcome's matrix dropped
- [core unit] derivePresence bands for the cases in `core/fixtures/reports/presence-cases.json` and the sentence chosen for each band
- [core unit] reportSummary builds the one-line summary for each part combination
- [core unit] report golden fixtures `core/fixtures/reports/*.json` give the same JSON in TypeScript as the Go and Kotlin tests read
- [core unit] position proposals: under 5 m and over 50 km refused; 500 m and 5 km warn
- [app unit] outbox: one id per report, a retry sends the same id, a second tap does nothing, 401 keeps the draft
- [app unit] saved draft reopens with every field and is discarded on Throw it away
- [component] LogVisitSheet shows exactly the rows of the matrix for each outcome and clears the rest with `log.cleared`
- [component] LogVisitSheet shows the right button word and hint for signed in, signed out, offline and no server
- [component] LogVisitSheet shows the art glosses on goldsworthy and land art and the default glosses elsewhere
- [component] LogVisitSheet disables It has gone away from the place and shows gone.locked
- [component] LogVisitSheet shows the public warning only when a note, position or detail is present
- [component] PickPositionBar shows the live distance and the warnings at 500 m and 5 km
- [core unit] reportFix gives a fix exactly when the position check would use one; buildReport carries it for found and not found unless switched off, never for did not look or a notification
- [component] LogVisitSheet says the phone's position is sent with its accuracy, that none will be sent, or that it is switched off, and emits the switch
- [app unit] the switch is kept on the phone for the next report, and a report sent with it off carries no position
- [browser e2e] Log a visit offline, signed in: saved, then sent once when the network returns, no duplicate after a dropped answer
- [browser e2e] Log a visit signed out: saved, sign-in dialog, report sent after signing in
- [emulator] Log a visit with a mock position at the place records presence band `at`

## S-13. My reports (route) (REQ-08)

**Purpose.** See what has been written, what is waiting, and what the owner did with it; withdraw one.

```
 [<] My reports                  [Check for news]
 (banner, signed out) Sign in to send your
 reports and see what happened to them. [Sign in]
 WAITING TO SEND
 Sheepfold at Rydal             Waiting to send
 Found it · Condition: Fair             8 Dec 2026
 [Send now]
 SENT
 Angel of the North             Accepted
 Position wrong · Note                 3 Dec 2026
```

| key (prefix `reports.`) | text |
|---|---|
| `title` | My reports |
| `waiting_head` | Waiting to send |
| `sent_head` | Sent |
| `empty` | You haven't logged any visits yet. Open a place and tap "Mark as visited". |
| `signin_banner` | Sign in to send your reports and see what happened to them. |
| `signin` | Sign in |
| `send_now` | Send now |
| `refresh` | Check for updates |
| `refreshing` | Checking… |
| `offline` | You're offline. Showing what's saved on this phone. |
| `last_checked` | Last checked {date}. |
| `open_place` | Open the place |
| `row_sr` | {place}, {summary}, {status}, {date} |
| `show_more` | Show more |
| `withdraw_photos` | Its photos aren't withdrawn with it. Remove them one by one if you want them gone too. |
| `tab_reports` | Visit logs ({n}) |
| `tab_comments` | Comments ({n}) |
| `comments_empty` | You haven't added any comments yet. You can write one when you mark a place as visited. |

**Comments (REQ-22 stage B; comments.md section 2.6).** While the server's `features.comments` is present, or the
phone holds any of the person's comments, the page has two tabs: `tab_reports`, the page exactly as above, and
`tab_comments`, every comment of the person's, newest first. Each row is the place's name (`places.removed` when the
place is no longer in the data, and then the row opens nothing), the first line of the text (at most 80 characters,
then "…"), the state word (`comment.state.*`, S-08) and the day, named `comment.row_sr`; a tap opens the place's card
at its Comments section; each row has Remove (`comment.remove_*`). With none: `comments_empty`. Opening the tab asks
the server for news (at most once a minute).

| key (prefix `report.`) | text |
|---|---|
| `status.draft` | Draft |
| `status.waiting` | Waiting to send |
| `status.waiting_signin` | Waiting for you to sign in |
| `status.waiting_server` | Kept on this phone |
| `status.sending` | Sending… |
| `status.sent` | Sent |
| `status.checking` | Sent, waiting to be checked |
| `status.accepted` | Accepted |
| `status.partly` | Partly accepted |
| `status.rejected` | Not accepted |
| `status.withdrawn` | Withdrawn |
| `status.failed` | Could not be sent |
| `explain.draft` | You haven't finished this one yet. |
| `explain.waiting` | It will be sent when you're online. |
| `explain.waiting_signin` | It will be sent once you sign in. |
| `explain.waiting_server` | Sending isn't switched on in this copy of the app yet. |
| `explain.sent` | The counts and dates from this report already show on the place. |
| `explain.checking` | The person who looks after the map still has to check the position, details or note before anyone else sees them. |
| `explain.accepted` | This was used to correct the map. |
| `explain.partly` | Some of it was used, but not all. |
| `explain.rejected` | The person who looks after the map didn't use this. Its counts still show on the place. |
| `explain.withdrawn` | You withdrew this report, so it no longer counts. |
| `explain.failed` | The server couldn't use this report: {reason}. |
| `explain.update_needed` | This version of the app is too old to send this report. Update the app and it will be sent. |
| `reason.missing` | something needed was left out |
| `reason.wrong_type` | some of it wasn't in a form the server can read |
| `reason.bad_value` | one of the choices wasn't recognised |
| `reason.bad_format` | something wasn't in the expected format |
| `reason.bad_length` | something was too short or too long |
| `reason.out_of_range` | a value was outside what's allowed |
| `reason.in_future` | a date was in the future |
| `reason.too_old` | the visit was too long ago |
| `reason.duplicate` | something was listed twice |
| `reason.too_many` | there was too much of something |
| `reason.too_many_lines` | the note has too many lines |
| `reason.control_char` | the text has a character that can't be sent |
| `reason.part_not_allowed` | part of it doesn't fit with what happened |
| `reason.accuracy_required` | the position was sent without its accuracy |
| `reason.accuracy_not_allowed` | a position chosen on the map can't have a GPS accuracy |
| `reason.move_too_small` | the new position is the same spot as the current pin |
| `reason.move_too_far` | the new position is more than 50 km from the current pin |
| `reason.presence_inconsistent` | where you were doesn't add up |
| `reason.report_version_unsupported` | this app is too old for this report |
| `reason.other` | the server couldn't accept it |
| `sum.found` | Found it |
| `sum.not_found` | Couldn't find it |
| `sum.not_looked` | Didn't look |
| `sum.cond` | Condition: {label} |
| `sum.needs` | Needs attention |
| `sum.gone` | Gone |
| `sum.position_wrong` | Position wrong |
| `sum.position_new` | New position |
| `sum.details` | Details wrong |
| `sum.access` | Access: {label} |
| `sum.acc_open` | open to all |
| `sum.acc_limited` | with conditions |
| `sum.acc_restricted` | not open |
| `sum.note` | Note |
| `sum.fix` | Position sent |
| `sum.photos_one` | 1 photo |
| `sum.photos_other` | {n} photos |
| `part.pending` | Waiting to be checked |
| `part.accepted` | Accepted |
| `part.rejected` | Not accepted |
| `part.stale` | Not used |
| `part.shown` | Shown now |
| `detail.title` | Report |
| `detail.place` | Place |
| `detail.when` | Visit date |
| `detail.written` | Written |
| `detail.sent_on` | Sent |
| `detail.parts` | What it says |
| `withdraw` | Withdraw this report |
| `withdraw_title` | Withdraw this report? |
| `withdraw_body` | Its counts will be taken off the place. Anything already used to correct the map stays. |
| `withdraw_yes` | Withdraw |
| `withdraw_no` | Keep it |
| `withdrawn` | Report withdrawn. |
| `delete` | Delete this report |
| `delete_title` | Delete this report? |
| `delete_body` | It hasn't been sent, so no one else is affected. |
| `delete_yes` | Delete |
| `deleted` | Report deleted. |

Rules: the "Waiting to send" group holds drafts, queued, failed and sending reports (newest first); "Sent" holds
sent, checking, accepted, partly, rejected and withdrawn (newest first, 50 at a time, "Show more" at the end).
Status words are chosen by `reportStatus(report, signedIn, serverSet)` from the report's local state and what api.md returns (`status` `active` or `withdrawn`, and for each part `review` of `pending`, `accepted`, `rejected` or `stale`; the parts are `position`, `gone`, `access`, `detail:n` and `note`, and `outcome`, `condition`, `needs` and `presence` are never reviewed). Rule: no reviewable parts, or only stale ones: Sent; any part pending: Sent, waiting to be checked; every reviewable part accepted: Accepted; some accepted and the rest rejected or stale: Partly accepted; none accepted and at least one rejected: Not accepted; `withdrawn`: Withdrawn. The screen asks the server for news when opened, on return to the app
and on Check for updates; it never loops faster than once a minute. A queued report shows "Send now" when online.
A report the server refused for good (a 4xx that is not a rate limit) shows `status.failed` with its reason
and only Delete. A sent report cannot be edited; it can be withdrawn. A sending report has no buttons.
A report that carries the phone's position (S-12, decision I-31) ends its summary with `sum.fix`, so the person can
see which of their reports did; one without it says nothing about position. Withdrawing a sent report also takes the
position off the server.

Tests:
- [core unit] reportStatus gives each status for every combination of local state, sign-in, server set and review states
- [app unit] withdraw posts once, marks withdrawn locally, and a repeat does nothing; delete removes only unsent reports and Undo restores for 12 s
- [component] ReportRow and MyReports show both groups, the banner when signed out, the explanation line and Send now only when online
- [component] ReportDetail shows each part's review state and the right button for each status
- [browser e2e] Sent report moves from Waiting to Sent; withdraw shows the dialog, then "Withdrawn"
- [server] report list returns per-part review and withdrawn state for the signed-in person only
- [component] My reports' Comments tab; Settings' hidden row; Account's name row; About's rules row while only comments are on (CT-COMMENT-05)

## S-14. Sign in (route) (REQ-07)

**Purpose.** Sign in with an email address and a link, no password, on this phone, whichever device opens the link.
Reached from the Menu, My reports, a saved report, Account and Suggest a data source; returns the person to where
they started.

```
 [<] Sign in
 No password. We email you a link; tap it
 and you are signed in.
 Email address
 [ name@example.com                    ]
 We use your address only to sign you in and
 to write about your reports. See the privacy
 notice.
 [ Email me a link ]

 --- waiting ---
 Check your email
 We've emailed a sign-in link to
 a@example.com. Open it on this phone and
 you're signed in. The link lasts 15 minutes.
 +--------------------------------------+
 | If it opens a web page, or you open  |
 | it on another device, type this code |
 | there:                               |
 | 4 8 2 1                              |
 | Only type it on our page. Don't give |
 | it to anyone.                        |
 +--------------------------------------+
 Waiting for you to open the link…
 [ Send the link again ]   (after 60 s)
 [ Change email address ]
```

| key (prefix `signin.`) | text |
|---|---|
| `title` | Sign in |
| `lede` | No password needed. We'll email you a link: tap it and you're signed in. |
| `email_label` | Email address |
| `email_placeholder` | name@example.com |
| `email_hint` | We only use your address to sign you in and to email you about your reports. See the privacy notice. |
| `privacy` | Privacy notice |
| `send` | Email me a link |
| `sending` | Sending… |
| `waiting_title` | Check your email |
| `waiting_body` | We've emailed a sign-in link to {email}. Open it on this phone and you're signed in. The link lasts 15 minutes. |
| `code_intro` | If it opens a web page, or you open it on another device, type this code there: |
| `code_keep` | Only type it on our page. Don't give it to anyone. |
| `waiting_status` | Waiting for you to open the link… |
| `again` | Send the link again |
| `again_in` | Send again in {s} s |
| `again_sent` | Sent again. Check your junk folder too. |
| `change` | Change email address |
| `change_note` | If you ask for a link at another address, the first link stops working. |
| `signing` | Signing you in… |
| `done_title` | You're signed in |
| `done_body` | Signed in as {email}. |
| `done_lists` | Your visited places and list are now saved to your account too. |
| `done_send` | Your waiting reports are being sent. |
| `done_go` | Done |
| `expired` | The link has expired. Send another. |
| `err.email` | Enter an email address like name@example.com. |
| `err.offline` | You need a connection to sign in. Your reports will stay on this phone until then. |
| `err.unreachable` | Couldn't reach the server. Try again in a minute. |
| `err.rate_one` | Too many tries. Wait a minute and try again. |
| `err.rate_other` | Too many tries. Wait about {n} minutes and try again. |
| `err.mail` | We couldn't send the email. Try again in a minute. |
| `err.bad_email` | That address wasn't accepted. Check it and try again. |
| `err.link_elsewhere` | That link was asked for on another phone or tablet, so it hasn't signed anyone in. To sign that one in, open the email on it. If you didn't ask for the link, ignore it. |
| `err.link_bad` | That sign-in link has expired or has already been used. Send another. |
| `err.noserver` | Signing in isn't switched on in this copy of the app yet. |
| `err.generic` | That didn't work. Try again. |
| `out` | Sign out |
| `out_title` | Sign out of this phone? |
| `out_body` | Your visited places, list and saved reports stay on this phone. |
| `out_unsent_one` | Something you removed hasn't been taken off the server yet. If you sign out now, others may still see it until you next sign in on this phone. |
| `out_unsent_other` | {n} things you removed haven't been taken off the server yet. If you sign out now, others may still see them until you next sign in on this phone. |
| `out_yes` | Sign out |
| `out_no` | Stay signed in |
| `out_done` | Signed out. |

**State machine** (`signInState`; the architecture owns the store, the transitions are fixed here):

| State | Shown | Leaves by |
|---|---|---|
| `idle` | Field and `send` | Valid address and `send` pressed gives `sending`; an invalid one shows `err.email` under the field and sends nothing |
| `sending` | Field disabled, `sending` | Server accepts gives `waiting`; any error gives `error` with its text |
| `waiting` | `waiting_*`, then `again` after 30 s | Poll says approved gives `done`; expired, unknown or 15 minutes gives `expired`; Change email address gives `idle` |
| `signing` | `signing` | A link opened in this app: approve call succeeds gives `done`, fails gives `error` with `err.link_bad`, or `err.link_elsewhere` when another phone asked for it (I-78). A phone already signed in stays signed in, and `done` says the same line above its title |
| `done` | `done_*` | Done returns to where the person came from, and queued reports start to send |
| `expired` | `expired` and `send` | `send` gives `sending` |
| `error` | The error text above the field, field editable | `send` |

Rules:
- The app asks the server for the link, then polls for approval every 3 seconds for up to 15 minutes (15 s per
  call, a failed call is ignored and polling goes on). A link opened on another device signs this phone in only once
  the code shown here has been typed there (decision I-78; api.md owns the protocol). The code is the same after
  "Send the link again", so either email works.
- "Change email address" does not cancel anything: it stops waiting and returns to the field, because the link
  may still be opened. Every wait has its own number, so a stopped wait can never speak over a new one
  (a pattern from the reference app).
- The app re-reads sign-in state whenever it returns to the front, so a link opened in the browser while the app
  was in the background is noticed.
- The answer is the same words whether or not the address has an account; nothing here says "no account found".
- The field is `type=email`, `inputmode=email`, `autocomplete=email`, `autocapitalize=off`, label always visible.
- With no server address set the screen shows only `err.noserver` and a Back button.
- Opening a verified link `https://<server>/signin?t=...` in the app goes straight to `signing`; the same link in
  a browser shows the server's page (the Appendix).

D-UX-31 Signing out needs one confirmation and never deletes anything on the phone. A person who signs out keeps
their visited places, list and saved reports and can sign in again. (REQ-07, REQ-09)

Before the dialog opens, anything the person has removed that has not reached the server yet (a visit taken off the
visited list, a photo, a comment or an added place) is sent first (decision I-79). If some of it still cannot be sent,
the dialog says so with `out_unsent_one` or `out_unsent_other` under `out_body`, and the person chooses: `out_yes` signs
out and leaves those removals queued for that account on this phone (never dropped, not even by the 90-day rule of I-36),
`out_no` keeps them signed in so the removals can go. With nothing left to send the dialog is as before.

Tests:
- [app unit] sign-in store: every transition above, the per-wait number, and a stale wait cannot overwrite a new one
- [app unit] signing out sends queued removals first, and the dialog says how many are left when some cannot be sent (I-79)
- [app unit] poll loop: 3 s interval, ignores a failed poll, stops at 15 minutes, re-reads on resume
- [component] SignInForm shows each state's words, disables the field while sending and shows the 30-second countdown on `again`
- [component] SignInForm never contains the words "account found" or "no account"
- [browser e2e] Whole flow with captured mail: ask, link opened on a second page and the code typed there, the first page signs in; a stranger's request opened by the owner of the address signs nobody in; second ask with another address withdraws the first; expired link shows `signin.expired`
- [browser e2e] Offline shows `signin.err.offline` and keeps the typed address
- [app unit] errors map: `bad_email` to `err.bad_email`, `rate_limited` with `retryAfterS` to `err.rate_*`, `mail_failed` to `err.mail`, `link_invalid` to `err.link_bad`, no network to `err.offline`
- [server] sign-in answers are identical for known and unknown addresses; rate limits give a retry delay the client maps to `err.rate_*` (api.md owns)

## S-15. Account (route) and deleting it (REQ-07, REQ-14)

**Purpose.** See who is signed in, manage devices, take a copy of the data, delete the account. Reached from the
Menu and Settings. Signed out, the screen is a short sign-in prompt. Shapes are api.md's (E03, E08, E09, E19, E20, E21).

```
 [<] Account
 Signed in as a@example.com
 YOUR DEVICES
 This phone (Pixel 8)       Signed in 8 Dec 2026
 Pixel 6                     Last used 20 Nov 2026
                                  [Sign out]
 [ Download my data ]
 A file with your account, reports and lists.
 [ Sign out ]
 [ Delete my account ]   (destructive colour)
```

| key (prefix `account.`) | text |
|---|---|
| `title` | Account |
| `out_title` | You're not signed in |
| `out_body` | You don't need an account for the map, search, filters or nearby alerts. To mark places or send reports, sign in with a free account. |
| `signed_in_as` | Signed in as {email} |
| `devices` | Your devices |
| `this_device` | This phone |
| `device_in` | Signed in {date} |
| `device_used` | Last used {date} |
| `device_unnamed` | Unnamed device |
| `device_out` | Sign out of {label} |
| `device_out_done` | {label} signed out. |
| `download` | Download my data |
| `download_hint` | A file with your account, reports and lists. |
| `download_busy` | Preparing your file… |
| `download_failed` | The file couldn't be made. Try again. |
| `download_offline` | You need a connection to download your data. |
| `delete` | Delete my account |
| `delete_hint` | Deletes your account, reports, photos and comments from our server. |
| `credit_name` | Name on your photos and comments: {name} |
| `credit_change` | Change |
| `credit_hint` | A new name only applies to photos and comments you send from now on. |

| key (prefix `delete.`) | text |
|---|---|
| `title` | Delete my account |
| `body` | This deletes your account from our server straight away, with the reports, photos, comments and places you sent. The reports stop counting towards places within a day. Accepted places and corrections stay, no longer linked to you. |
| `phone` | This phone keeps its own copy of your visited places and list unless you tick the box below. |
| `clear_phone` | Also clear my visited places and list on this phone |
| `send_code` | Send me a code |
| `code_sent` | We've emailed a code to {email}. It lasts 30 minutes. |
| `code_label` | Code from the email |
| `confirm` | Delete my account |
| `final_title` | Delete your account? |
| `final_body` | This can't be undone. |
| `final_yes` | Delete |
| `final_no` | Keep my account |
| `done` | Your account has been deleted and you've been signed out. |
| `err_code` | That code is wrong or has expired. Check it, or send a new one. |
| `err_rate` | Too many tries. Wait a while and try again. |
| `offline` | You need a connection to delete your account. |
| `web` | You can also delete your account without the app, at {url}. |

Rules: the devices list is `GET /v1/me/devices` (label chosen by the app from the phone model, never a name; signed-in
day; last-used day; `current` marks this phone, listed first); signing out another device ends only that device.
"Download my data" fetches the JSON file (`interesting-rocks-data.json`) and hands it to the system share sheet;
nothing is written to shared storage. Deleting has four steps: the explanation, `send_code` (an email with a
6-digit code, 30 minutes, at most three a hour), the code field (five wrong tries kill the code), and the final
confirmation. Deleting is immediate for what the server holds; it signs the phone out at once, shows `delete.done`
and clears the local lists only if the box was ticked. `delete.web` shows the server's own deletion page address.

Tests:
- [component] AccountPage lists this phone first, other devices with a sign-out button, an unnamed device as `device_unnamed`, and the signed-out prompt when signed out
- [component] DeleteAccountFlow goes explanation, code, final dialog; shows the offline, wrong-code and rate messages
- [app unit] deleting clears the local lists only when ticked, always signs out, and keeps the places database
- [browser e2e] Download my data offers a file with the account's reports; Delete my account with the code from captured mail signs out
- [server] export contains the person's account, devices, reports and lists and nothing from anyone else

## S-16. Nearby alerts (route) (REQ-12, REQ-14)

**Purpose.** Switch on buzzing when near something, choose where, how near and how it tells the person, and see
what is running and why it is not. The engine, the plugin and the setup states are alerts.md's (D-ALERT-01 to 25,
section 8.2); this section gives each state its words and the person's controls their places. Settings are
alerts.md's `AlertSettings`.

```
 [<] Nearby alerts
 +-----------------------------------------+
 | Exploring                               |
 | Watching 12 places within 1 mile.       |
 | Since 10:12                             |
 | [ Stop exploring ]                      |
 +-----------------------------------------+
 WHEN TO BUZZ
 ( ) Off
 ( ) While the app is open
 (o) While I am out exploring
     Keeps watching your position, even with
     the screen off... A notice stays on screen...
 WHAT BUZZES
 Places that buzz            13 of 18 layers >
 [x] Highlights only
 [x] Only places I have not visited
 Places on your list always buzz, unless
 you have visited them.
 How near   [ Close | Normal | Wide ]
            About 110 yards
 HOW IT TELLS YOU
 (o) Buzz  ( ) Buzz and sound  ( ) Quiet
 Quiet hours                  [ on ]
   From 22:00  To 07:00
 [x] Quiet when I am driving
 [x] Show place names on the lock screen
 [x] Show a picture if there is one
 Stop exploring by itself   [ Never v ]
 [ Forget which places I have been told about ]
 Notification settings                   >
 If exploring keeps stopping             >
```

| key (prefix `alerts.`) | text |
|---|---|
| `title` | Nearby alerts |
| `mode.head` | When to buzz |
| `mode.off` | Off |
| `mode.off_hint` | Nothing buzzes. |
| `mode.open` | While the app is open |
| `mode.open_hint` | Buzzes when you're near something and Interesting Rocks is on screen. No notifications needed. |
| `mode.exploring` | While I am out exploring |
| `mode.exploring_hint` | Keeps checking your position, even with the screen off, and sends you a notification. A notice stays on screen the whole time, with a Stop button. |
| `mode.unavailable` | Exploring needs an Android phone. "While the app is open" works here. |
| `mode.unavailable_ios` | On iPhone, alerts with the app closed come in a later version. "While the app is open" works now. |
| `mode.silent_note` | Your phone won't buzz on silent or "Do not disturb". Set it to vibrate, or let Interesting Rocks through "Do not disturb". |
| `status.off` | Nearby alerts are off. |
| `status.open` | Buzzes while the app is open. |
| `status.ready` | Exploring is ready to start. |
| `status.running` | Exploring |
| `status.watching_one` | Watching 1 place within {radius}. |
| `status.watching_other` | Watching {n} places within {radius}. |
| `status.watching_none` | No places to watch within {radius}. |
| `status.nearest` | Nearest: {name}, {distance} {direction}. |
| `status.radius_mi` | 1 mile |
| `status.radius_km` | 2 km |
| `status.since` | Since {time} |
| `status.starting` | Starting… |
| `status.stopping` | Stopping… |
| `status.needs_notifications` | Alerts arrive as notifications, so exploring needs them switched on. |
| `status.notifications_refused` | Notifications are off for this app. Allow them in your phone's settings, then try again. |
| `status.needs_location` | Exploring needs your phone's location. |
| `status.location_refused` | Location is off for this app. Allow it in your phone's settings, then try again. |
| `status.approx` | The app is only allowed your approximate location. Alerts need your precise location. |
| `status.services_off` | Location is switched off on this phone. Switch it on to get alerts. |
| `status.needs_data` | The places aren't ready, so exploring can't start. Open Settings, then Places on this phone. |
| `status.paused_restarted` | Exploring paused after the phone restarted. |
| `status.paused_updated` | Exploring paused because Interesting Rocks was updated. |
| `status.paused_killed` | Your phone stopped exploring. |
| `status.paused_location_off` | Exploring stopped because location was off for an hour. |
| `status.paused_location_permission` | Exploring stopped because location permission was removed. |
| `status.paused_notifications_permission` | Exploring stopped because notifications were switched off. |
| `status.paused_notifications_blocked` | Alerts are off because notifications for Interesting Rocks are turned off. |
| `status.paused_channel_blocked` | The alert notifications are switched off in your phone's settings. |
| `status.paused_data_missing` | The places aren't ready. Open Settings, then Places on this phone. |
| `status.paused_auto` | Exploring stopped at the time limit you chose. |
| `status.user_stopped` | Exploring stopped when Interesting Rocks was closed from your phone's list of recent apps. |
| `status.stopped_at` | Exploring stopped at {time}. |
| `warn.location_off` | Location is off. |
| `warn.battery_saver` | Battery Saver is limiting location while the screen is off. |
| `warn.no_play_services` | This phone has no Google Play services, so your position may be less accurate. |
| `warn.no_fix_yet` | Still finding your position. |
| `warn.notification_dismissed` | You swiped the notice away, but exploring is still on. |
| `start` | Start exploring |
| `stop` | Stop exploring |
| `stop_failed` | Exploring didn't stop. Try again, or press Stop on its notification. |
| `resume` | Carry on exploring |
| `fix` | Open settings |
| `fix_channel` | Open notification settings |
| `help` | If exploring keeps stopping |
| `what.head` | What buzzes |
| `what.layers` | Places that buzz |
| `what.layers_sum` | {on} of {total} layers |
| `what.highlights` | Highlights only |
| `what.highlights_hint` | Highlights are the places most worth a trip: ones with a photo, a Wikipedia link or a top listing grade, and everything in the hand-picked layers. |
| `what.unvisited` | Only places I haven't visited |
| `what.wanted` | Places on your list always buzz, unless you've visited them. |
| `what.near` | How near |
| `near.close` | Close |
| `near.normal` | Normal |
| `near.wide` | Wide |
| `near_hint.close_mi` | About 80 yards |
| `near_hint.normal_mi` | About 110 yards |
| `near_hint.wide_mi` | About 160 yards |
| `near_hint.close_km` | About 75 metres |
| `near_hint.normal_km` | About 100 metres |
| `near_hint.wide_km` | About 150 metres |
| `near_note` | Big sites such as stone circles, follies, trees and caves count from further out. |
| `how.head` | How it tells you |
| `how.buzz` | Buzz |
| `how.buzz_hint` | A short buzz and a notification. |
| `how.sound` | Buzz and sound |
| `how.sound_hint` | The same, with your phone's notification sound. |
| `how.quiet` | Quiet |
| `how.quiet_hint` | A notification with no buzz and no sound. |
| `silenced` | Your phone has silenced these alerts. Change it in your phone's settings. |
| `quiet_hours` | Quiet hours |
| `quiet_hours_hint` | No alerts at all during these hours. |
| `quiet_from` | From |
| `quiet_to` | To |
| `vehicle` | Quiet when I am driving |
| `vehicle_hint_mi` | No alerts while you're going faster than about 13 mph. After a fast drive, they also wait until you've walked a little way, so they don't go off at most traffic lights. Turn this off to get alerts as a passenger. |
| `vehicle_hint_km` | No alerts while you're going faster than about 22 km/h. After a fast drive, they also wait until you've walked a little way, so they don't go off at most traffic lights. Turn this off to get alerts as a passenger. |
| `status_driving` | Quiet while you seem to be driving. Alerts start again once you've walked a little way. |
| `lock_names` | Show place names on the lock screen |
| `lock_names_hint` | When this is off, the lock screen only says that a place is near you. |
| `pictures` | Show a picture if there is one |
| `pictures_hint` | Downloads one small picture over your connection. Pictures aren't kept. |
| `auto_stop` | Stop exploring automatically |
| `auto_stop_0` | Never |
| `auto_stop_3` | After 3 hours |
| `auto_stop_8` | After 8 hours |
| `auto_stop_24` | After 24 hours |
| `reset` | Forget which places I've been alerted to |
| `reset_hint` | Every place can buzz again. |
| `reset_done` | Done. Every place can buzz again. |
| `system` | Notification settings |
| `system_hint` | Change sounds and buzzing in your phone's settings. |
| `layers.title` | Places that buzz |
| `layers.hint` | These are separate from the layers you see on the map. Busy layers start switched off, because in a town they would buzz every few steps. |
| `disclosure.title` | Buzz me when I am near something |
| `disclosure.body` | Interesting Rocks uses your phone's location to tell you when you are near a place you have chosen, even when the app is closed or the screen is off, while exploring is switched on. A notice stays on screen the whole time and you can stop it at any time. Your location is checked on your phone and is not sent anywhere. |
| `disclosure.body2` | An alert never marks a place as visited for you. |
| `disclosure_open.title` | Buzz me when I am near something |
| `disclosure_open.body` | While Interesting Rocks is open, it uses your phone's location to tell you when you are near a place you have chosen. Your location is checked on your phone and is not sent anywhere. |
| `disclosure.continue` | Continue |
| `disclosure.cancel` | Not now |
| `notify.title` | Allow notifications |
| `notify.body` | Alerts arrive as notifications. Without them, Interesting Rocks can't tell you anything. |
| `notify.allow` | Allow notifications |
| `status.notifications_once` | Exploring needs notifications, but they weren't allowed. |
| `status.location_once` | Alerts need your phone's location, but it wasn't allowed. |
| `ask_again` | Ask again |
| `offer.turn_on` | Turn it on |
| `offer.later` | You can change this at any time from the menu. |
| `offer.card_body` | Interesting Rocks can buzz when you're near a place, even with the screen off. |
| `offer.card_body_open` | Interesting Rocks can buzz when you're near a place while it's open on your screen. |
| `offer.ios_later` | On iPhone, alerts with the app closed come in a later version. |
| `offer.card_no` | No thanks |
| `help.title` | If exploring keeps stopping |
| `help.body` | Some phones stop apps that run in the background to save power. If exploring stops on its own, tell your phone to let Interesting Rocks run without limits. |
| `help.open` | Open battery settings |
| `help.note` | Interesting Rocks never asks your phone to lift its battery limits: that's up to you. |
| `diag.head` | What happened recently |
| `diag.empty` | Nothing to show. |
| `diag.copy` | Copy |
| `diag.note` | This list doesn't include any positions. |

**Choosing a mode does the whole set-up** (decision I-28, `lib/alerts/chain.ts`): choosing "While I am out exploring" (or
"While the app is open") is the only tap. Each step still missing follows by itself as the one before finishes: the
disclosure if it has not been agreed to (its one Continue), the phone's notification question (exploring only), the
phone's location question, then exploring starts (the while-open mode is on as soon as location is allowed). The card
shows the step in hand while its question is up. A refusal stops there with the radio left on the chosen mode, and the
card says in one sentence what is missing; its one button asks again (refused once) or opens the phone's settings
(refused for good), and coming back from those settings carries on by itself. If the app leaves the screen in the
middle, nothing more is asked or started until the next tap (the card's button carries on). The first-start offer
(S-01, I-27) runs the same chain.

**The setup states** (alerts.md section 8.2, evaluated in its order; the first that holds is shown):

| State (alerts.md) | The card says | The button does |
|---|---|---|
| `unavailable` | `mode.unavailable` | none; the "While the app is open" radio is offered |
| `needs_disclosure` | the disclosure screen (`disclosure.*`, or `disclosure_open.*` for the while-open mode) | Continue stores acceptance and the chain carries on; Not now returns to off |
| `needs_notifications` | `notify.title` and `notify.body` while the question is up or before it is asked; after one refusal `status.notifications_once` | `notify.allow`, or `ask_again` after one refusal: asks Android, and the chain carries on |
| `notifications_refused` | `status.notifications_refused` | `fix` opens the app's notification settings; on return the chain carries on |
| `needs_location` | the S-04 explainer while the question is up or before it is asked; after one refusal `status.location_once` | Allow location, or `ask_again` after one refusal: asks Android, and the chain carries on |
| `location_refused` | `status.location_refused` | `fix` opens the app's settings; on return the chain carries on |
| `location_approximate` | `status.approx` | `fix` opens the app's settings |
| `location_services_off` | `status.services_off` | `fix` opens the phone's location settings |
| `channel_silenced` (a warning, never blocks) | `silenced` under the style radios | `fix_channel` opens that channel's settings |
| `needs_data` | `status.needs_data` | none |
| `ready` | `status.ready` (or `status.off` and `status.open`; under `status.open`, `status_driving` while the while-open mode is quiet for speed) | `start` |
| `running` | `status.running`, `status.watching_*`, `status_driving` while the status says `quietForSpeed`, `status.since`, and each warning in `warn.*` | `stop` |
| `paused` | the `status.paused_*` line for the reason; `status.user_stopped` after a stop from the phone's list | `resume`, and `help` for a kill |

**Rules.**

| Rule | Value |
|---|---|
| Start | Only while the app is visible, as the last step of the chain or from a tap on `start` or `resume`. Permissions are asked in the order of the table, only after the disclosure, never at install, and only as the result of a tap (a mode, Continue, the card's button, "Turn it on") or of the step before finishing. |
| Precise only | Approximate location counts as refused in both modes (alerts.md 8.2). |
| Modes | Exactly one radio. Changing away from exploring stops the service. |
| Stop | One tap, no confirmation, here, from the map pill, and from the notification's Stop button. |
| After a restart or kill | Opening the app (a start, or coming back to it) restarts exploring without a question when the plugin says it paused because the phone restarted, the app was updated or the phone stopped it, and the permissions are still there (I-27). A stop by the person (Stop, the time limit, the phone's list of active apps) and a pause for a problem are not resumed. The "tap to resume" notice after a restart of the phone stays; `resume` on the card also restarts it. Nothing restarts it while the app is not on screen. |
| Status freshness | The card reads the plugin's status on open, on every `statusChanged` event and on return to the app. |
| Places that buzz | `what.layers` opens `ROUTE.ALERTS_LAYERS`: the S-05 layer groups with their own saved set. The 13 defaults on: Andy Goldsworthy, Antony Gormley, land art, public art, stone circles, holy wells, Green Men, follies, notable trees, caves, interesting rocks, writers' places and ghost signs; off: listed buildings, plaques, war memorials, milestones, museums. |
| Highlights and unvisited | Both on by default, as alerts.md. |
| Nearness | Close, Normal (default), Wide: ordinary places count from 75, 100 and 150 m; big sites from 110, 150 and 225 m; approximate places add 100 m (alerts.md 4.6). The hint shows the ordinary radius in the person's units. |
| Style | Chooses the channel. The card reads each channel's health and shows `silenced` when the phone has muted the one in use. |
| Quiet hours | Default on, 22:00 to 07:00 local; no alert at all inside them (alerts.md D-ALERT-09). Times use the phone's 24-hour picker. |
| Quiet when I am driving | Default on; quiet above 6 m/s, and after a faster drive (20 s of net travel over 11 m/s, confirmed) until the person is 80 m from where a walk could begin, at a walker's pace, or 5 minutes after the car last went faster than 6 m/s (trips.md 6.2). The switch shows the stored `includeVehicles` inverted: on when it is false, so nobody's setting changed when the words did. Off means alerts at any speed (a passenger, a bus). `status_driving` shows on the card exactly while the engine would answer `speed` now (alerts.md 2.2, `quietForSpeed`). |
| Lock screen, pictures, auto stop | Defaults on, on, never. |
| Forget | Calls `clearHistory`; no confirmation. |
| Diagnostics | `ROUTE.ALERTS_HELP` shows `getDiagnostics()` entries (time and code, no positions) with Copy. |
| Writing settings | Every change is sent to the plugin (`configure`) at once; the plugin is the source of truth while exploring runs. |

D-UX-32 The disclosure is its own full-height screen shown before any system permission prompt for alerts, in the
normal flow (not buried in a menu), naming the data (location), how it is used and the words "even when the app
is closed or the screen is off". It has Continue and Not now only. (REQ-12, REQ-14, brief G)

D-UX-33 The notification accent colour (`notificationAccent`, alerts.md) is `#a5442b`, the website's accent:
6.07:1 against white. (alerts.md asked for one hex value)

Tests:
- [core unit] alertsSetupState gives each of the thirteen states for the input combinations of alerts.md section 8.2 (owned by alerts.md); the words table here has one entry per state
- [app unit] AU-ALERT-95 to 104 (`chain.test.ts`, the fake plugin): choosing a mode runs disclosure, notifications, location, start with no other tap; notifications refused; location refused once and for good; back from settings carries on; the while-open mode; the app leaving the screen in the middle; a failed start; waiting for the places; "Turn it on"
- [app unit] AU-ALERT-105 to 107: exploring paused by a restart, an update or a kill resumes on opening; a stop by the person, the time limit or a lost permission does not; nothing resumes off screen
- [app unit] settings are written to the plugin on change and read back on open
- [component] AlertsPage shows the right card text and button for every state and every paused reason; a question refused once says what is missing with Ask again (CT-ALERT-53, 55); choosing exploring runs to Exploring after one Continue (CT-ALERT-40)
- [component] AlertsPage shows each warning, the units-aware hints and `silenced` under the style radios
- [component] AlertLayerPicker starts with the dense layers off and the 13 defaults on
- [component] DisclosureScreen contains the data, "closed or the screen is off", Continue and Not now; the while-open variant leaves out the background words
- [JVM] settings mapping: nearness to radii, style to channel, quiet hours to a suppression window (alerts.md owns)
- [browser e2e] With the fake plugin: choosing exploring and Continue asks notifications then location and shows Exploring with no other tap, Stop turns it off; a refusal for good keeps the mode and coming back from settings carries on to Exploring; a paused plugin shows the right line and Carry on exploring (BE-ALERT-40 to 42); in a browser the while-open mode asks the browser at Continue (BE-ALERT-01)
- [emulator] Choosing exploring on a fresh install shows the disclosure, then after Continue the notification and the location prompts come by themselves, Ask again after one refusal, back from settings exploring starts, and the ongoing notification appears with a Stop button (EM-ALERT-01)

## S-17. The in-app nearby card (REQ-12)

**Purpose.** The visible side of an alert while the app is on screen: the same model, the same words as the
notification, drawn in the app. It is also the visible equivalent of the buzz for people who cannot feel or hear it.
It is an overlay, not a layer (no back entry).

```
 +---------------------------------------+
 | Holy well at Rydal                    |
 | Holy wells, about 90 yards north-east |
 | [ photo, when online ]                |
 | Photo: Jane Doe, CC BY-SA 2.0, via ... |
 | [Mark visited] [Directions] [Not now] |
 +---------------------------------------+
```

The title and lines are the notification's (alerts.md builds one `AlertModel` for both and the `notify.*` keys of S-18
are their words). Card-only keys:

| key (prefix `nearby.`) | text |
|---|---|
| `open_label` | Open {name} |
| `dismiss` | Dismiss |
| `photo_loading` | Loading the photo… |
| `visited_done` | Marked {name} as visited. |

Rules: it slides in under the top bar, a polite live region, and replaces any earlier card (never more than one).
One place shows its title, text and, online, its first photo with the credit line of the place card (never without
it); several places show the title `notify.many.title` and up to five lines. Tapping the card opens the place (one)
or the alert-places list (several, S-07). Mark visited writes the visit through the app's own path, shows
`nearby.visited_done` and closes the card; it is shown only while the person is signed in (decision I-25), and
signed out the card has Directions, Not now and the close button only; Directions opens the Which way? layer for that place (the app's
equivalent of the notification's maps link); Not now applies the snooze (alerts.md D-ALERT-08). It buzzes once with the same pattern as the
notification when the style is Buzz or Buzz and sound, and not at all for Quiet; inside quiet hours there is no
card (the engine returns no alert). It stays until acted on or swiped away; it never covers the bottom controls.
While exploring runs and the app is on screen, this card replaces the notification (alerts.md D-ALERT-15).
It is not shown for a place whose own card is open, and goes when that card opens, by a tap or by itself (S-03 "At a
place"): the same place would be on the screen twice, one over the other (Edward's screenshot, 28 December 2026).

Tests:
- [component] NearbyCard shows one place with and without a photo (the credit always with the photo), several places with up to five lines, and each button's event
- [app unit] Mark visited from the card writes the visit and the suppression; Not now snoozes; a second alert replaces the card
- [browser e2e] With the fake plugin and injected positions, walking toward a place shows the card once and not again for that place
- [component] the card never shows a picture without its credit

## S-18. The words of notifications (REQ-12)

**Purpose.** The words of the native notifications. alerts.md section 6.3 fixes them; this section holds them as
keys so there is one source. They are built by the plugin with no WebView, so `scripts/app/gen-native-text.mjs`
writes the Android `strings.xml` entries and the Kotlin builder's templates from the `notify.*` keys of
`core/text/en-GB.json` (alerts.md's own copy of these strings becomes generated). A test fails if the generated
file is out of date and another that the strings equal alerts.md 6.3 as quoted here. Nothing in this table differs
from alerts.md 6.3.

```
 [icon] Holy well at Rydal                 now
 Holy wells, about 90 yards north-east
 (picture, when one could be fetched in a few seconds)
 [Mark visited] [Directions] [Not now]
```

| key (prefix `notify.`) | text |
|---|---|
| `ch.status` | Exploring is on |
| `ch.status_desc` | Shows while exploring is on, with a Stop button. |
| `ch.buzz` | Places near you |
| `ch.buzz_desc` | Tells you when you're near a place, with a short buzz. |
| `ch.sound` | Places near you, with sound |
| `ch.sound_desc` | The same, with a sound. |
| `ch.quiet` | Places near you, quiet |
| `ch.quiet_desc` | The same, with no buzz and no sound. |
| `ch.attention` | Exploring stopped or needs you |
| `ch.attention_desc` | Tells you when exploring can't carry on. |
| `phrase.here` | right here |
| `phrase.mi` | about {n} yards |
| `phrase.km` | about {n} m |
| `single.text` | {layer}, {phrase} {direction} |
| `single.text_here` | {layer}, right here |
| `single.kind_line` | {kind} |
| `single.approx` | The position is approximate, so look around. |
| `single.wanted` | On your list. |
| `many.title` | {n} places near you |
| `many.two` | {a} and {b} |
| `many.more_names` | {a} and {n} more |
| `many.line` | {name}, {layer}, {phrase} {direction} |
| `many.more` | +{n} more |
| `summary.title` | {k} alerts near you |
| `credit` | Photo: {artist}, {licence}, via {host} |
| `host.geograph` | Geograph |
| `host.commons` | Wikimedia Commons |
| `act.visited` | Mark visited |
| `act.directions` | Directions |
| `act.not_now` | Not now |
| `act.stop` | Stop |
| `lock.title` | A place is near you |
| `lock.text` | Unlock your phone to see which. |
| `status.title` | Exploring |
| `status.waiting_fix` | Finding your position… |
| `status.nearest` | {name}, {where} |
| `status.nearest_one` | The only place within {radius} |
| `status.nearest_other` | The nearest of {n} places within {radius} |
| `status.watching_one` | Watching 1 place within {radius} |
| `status.watching_other` | Watching {n} places within {radius} |
| `status.none` | No places to watch within {radius} |
| `status.radius_mi` | 1 mile |
| `status.radius_km` | 2 km |
| `status.location_off` | Location is off. Tap to turn it on |
| `status.battery_saver` | Battery Saver is limiting location while the screen is off |
| `paused.title` | Exploring paused |
| `paused.text` | {why}. Tap to resume. |
| `paused.why_restarted` | Your phone restarted |
| `paused.why_updated` | Interesting Rocks was updated |
| `paused.why_killed` | Your phone stopped exploring |
| `problem.location_off.title` | Location is off |
| `problem.location_off.text` | Turn it on to get alerts. Tap to open settings. |
| `problem.permission_location.title` | Location permission removed |
| `problem.permission_location.text` | Alerts need precise location. Tap to fix it. |
| `problem.data_missing.title` | The places need downloading |
| `problem.data_missing.text` | Open Interesting Rocks to download them, then start exploring again. |
| `problem.stopped_auto.title` | Exploring stopped |
| `problem.stopped_auto.text` | The time limit you chose has passed. |
| `problem.notifications_blocked.title` | Alerts are switched off |
| `problem.notifications_blocked.text` | Notifications for Interesting Rocks are turned off. Tap to fix it. |
| `visited_done.title` | Marked visited |

Rules (all from alerts.md 6.3 to 6.6, repeated only so the words can be checked): the title of a single place is
its name cut at 60 characters with an ellipsis; the compass word is one of the eight words of D-UX-06 and is
left out with "right here"; the credit line is always shown with a picture and is also drawn on the picture; a
cluster has one action, Not now; "Mark visited" needs the phone unlocked, and is there only while the person is
signed in in the app (decision I-25: the app tells the plugin `canMarkVisited` with its settings at every
`configure` and whenever the person signs in or out; the plugin reads a missing value as not allowed, leaves the
action out, and an action that still arrives from an older notification writes nothing and leaves that
notification as it is); the confirmation uses `visited_done.title`
with the place name as its text and goes after 5 seconds. Tapping the resume prompt starts exploring again. The
words use the Units setting through `fmtAbout`.

Tests:
- [JVM] `phrase.*` rounding and "right here" under 15 m match `core/fixtures/format/distance.json`; all eight compass words
- [JVM] notification text builder: single, approximate, wanted, several (five lines, "+N more"), status with each text, paused with each reason, problems
- [Robolectric] notification shows the title, text, credit summary and three actions with the right labels; the lock-screen public version
- [Robolectric] grouped notification has at most five lines and one action
- [app unit] generated Android strings equal the `notify.*` keys and alerts.md 6.3 (fails when out of date)
- [emulator] Injected positions raise a notification whose title and text are read back; Mark visited records the visit and shows "Marked visited"

## S-19. Data updates and places that left the map (REQ-05)

**Purpose.** Keep the phone's places current without surprises and without losing the person's own lists. The
state machine is data.md's (D-DATA-25: `Idle`, `NoSource`, `Checking`, `UpToDate`, `Available`, `Incompatible`,
`Staging`, `Reconciling`, `Switching`, `Cleaning`, `Failed`); this section gives each state its words.

| Moment | What the person sees |
|---|---|
| App start and return to the front after 24 hours | Nothing, unless there is news |
| `Available`, choice "Automatically on Wi-Fi", unmetered connection | The download starts by itself; the data page shows progress; on `Switching` the map redraws and the snackbar `data.done` appears |
| `Available`, on mobile data or choice "Ask me first" | A snackbar `data.available` with "Update now" (12 s); the Settings row and the data page keep the offer with its size |
| `Staging` cut by the connection becoming metered | Back to the offer; partial files are kept |
| `Failed` | `data.failed_*` for the cause, current places unchanged, a "Try again" |
| `Incompatible` | `data.incompatible`: the installed places keep working |
| Reconcile finds saved places that left the map | The notice `data.removed_*` once, and the rows appear in Your places with the tag and choices below |
| The new places have layers the old ones did not | A note over the map, above its bottom row: the heading `data.new_layers`, one layer to a line, and Close. While any of them is switched off it adds `data.new_layers_on_*`, as a new layer may start off. It stays until Close is tapped, and is there again at the next start if it was not. A phone in use before the note existed gets it once for the seven layers of 0.10.0, whose message went by too fast. It is not a snackbar (Edward, 26 Dec 2026: "needs to be dismissible, I didn't have time to read it") |

The data page (Settings, Places on this phone, `ROUTE.SETTINGS_DATA`):

```
 [<] Places on this phone
 119,573 places
 From 6 December 2026 · 31 MB
 [ Check for updates ]
 You have the latest places.
 UPDATE PLACES
 (o) Automatically on Wi-Fi
 ( ) Ask me first
```

| key (prefix `data.`) | text |
|---|---|
| `title` | Places on this phone |
| `count` | {n} places |
| `version` | From {date} |
| `size` | {size} on this phone |
| `check` | Check for updates |
| `checking` | Checking… |
| `latest` | You have the latest places. |
| `available` | New places are ready to download ({size}). |
| `update` | Update now |
| `later` | Not now |
| `downloading` | Downloading… {pct}% |
| `verifying` | Checking the download… |
| `unpacking` | Unpacking… |
| `checking_files` | Checking the new places… |
| `reconciling` | Moving your lists across… |
| `switching` | Switching to the new places… |
| `done` | Places updated: {n} places, from {date}. |
| `no_source` | There's nowhere set to download new places from. |
| `offline` | You need a connection to check for updates. |
| `incompatible` | The new places need a newer version of this app. Update the app to get them. The places you have will keep working. |
| `failed_offline` | The connection was lost. The download will carry on when you're back online. |
| `failed_timeout` | The connection was too slow. Try again. |
| `failed_http` | The download server didn't respond properly. Try again later. |
| `failed_size` | The download was the wrong size, so it wasn't used. Try again. |
| `failed_hash` | The download was damaged, so it wasn't used. Your current places haven't changed. |
| `failed_no_space` | There isn't enough space on this phone for the new places. |
| `failed_invalid` | The new places didn't pass their checks, so they weren't used. Your current places haven't changed. |
| `failed_cancelled` | The update was stopped. |
| `failed_io` | Your phone couldn't save the new places. Your current places haven't changed. |
| `failed_check` | Couldn't check for new places. Try again later. |
| `retry` | Try again |
| `mode` | Update places |
| `mode_auto` | Automatically on Wi-Fi |
| `mode_ask` | Ask me first |
| `mode_hint` | On mobile data the app always asks first. |
| `new_layers` | New on the map |
| `new_layers_on_one` | Tap "Filters" to turn it on. |
| `new_layers_on_other` | Tap "Filters" to turn on the ones you want. |
| `removed_one` | 1 place on your lists is no longer on the map. |
| `removed_other` | {n} places on your lists are no longer on the map. |
| `gone.head` | No longer on the map |
| `gone.hint` | These saved places aren't in the latest update. They're still on your lists. |
| `gone.keep` | Keep |
| `gone.find` | Find it |
| `gone.relink` | Choose the new one |
| `gone.confirm_head` | Is this the same place? |
| `gone.confirm_body` | {old} may now be listed as {new}. |
| `gone.confirm_yes` | Yes, it is |
| `gone.confirm_no` | No, choose another |
| `gone.relink_pick` | Choose the place it is now |
| `gone.relink_none` | There are no places within 2 km of where it was. |
| `gone.relinked` | Changed to {name} on your lists. |

InstallErrorCode (data.md) maps to the words as: `offline` to `failed_offline`; `timeout` to `failed_timeout`; `http`
to `failed_http`; `size` to `failed_size`; `hash-gzip` and `hash-raw` to `failed_hash`; `no-space` to
`failed_no_space`; `db-invalid` and `points-invalid` to `failed_invalid`; `cancelled` to `failed_cancelled`; `io`
to `failed_io`; a manifest check that fails to `failed_check`.

**Places that left the map** (data.md section 7.3). A saved place whose id is no longer in the places appears in
Your places (S-11) from its saved name, layer and position, tagged `data.gone.head`. Its row offers: **Keep**
(hides it from the notice, never from the lists), **Find it** (opens the map at its saved position), **Choose the new one**
(the person picks a nearby place; the lists move to it), and, when the app has made a guess it is not sure of, the
question `gone.confirm_head` with Yes, it is, and No, choose another. Such a place never shows as a pin and never
buzzes. Nothing is deleted.

D-UX-34 The swap never interrupts: it happens between screens, takes under a second, and the person sees only
the snackbar. An open card or list is redrawn from the new places; an open Log a visit layer is left alone and
its place keeps the saved snapshot. A person who chooses "Ask me first" is never downloaded to automatically.
(REQ-05, data.md D-DATA-26)

Tests:
- [component] DataPage shows the text for each state of the updater, the progress bar, the size, and the two choices
- [component] InstallError maps every InstallErrorCode to one of the `failed_*` strings
- [component] GonePlaceRow shows Keep, Find it and Relink, and the confirm question for an uncertain link
- [component] the note about new layers lists them one to a line, says how to turn them on only while one is off, and has Close
- [app unit] the layers an update added are kept until the note is closed, also over a restart, and are no snackbar
- [app unit] the update snackbar and dialog follow the choice and the connection: auto on unmetered, offer on metered, never automatic on "ask"
- [app unit] places update keeps visited, list and drafts; dropped ids appear under "No longer on the map"
- [browser e2e] Update with a newer fixture manifest: snackbar, new count; corrupt download shows `data.failed_hash` and the old places still work; offline check shows `data.offline`; a too-new manifest shows `data.incompatible`
- [browser e2e] the note about new layers stays past every snackbar's time and over a restart, and Close puts it away for good
- [emulator] Update from the bundled snapshot to a served newer one

## S-20. Settings (route) (REQ-04, REQ-12, REQ-14)

```
 [<] Settings
 DISTANCES
 ( Miles | Kilometres )
 MAP
 Online map detail                  [ on ]
   Shows streets and names from OpenStreetMap...
 DISPLAY
 Appearance ( Match my phone | Light | Dark )
 Stronger contrast                  [ off]
 Text size ( Normal | Larger | Largest )
 Nearby alerts            Off              >
 Account                  Not signed in    >
 Places on this phone     119,573 places   >
 About                                     >
```

| key (prefix `settings.`) | text |
|---|---|
| `title` | Settings |
| `units` | Distances |
| `units_mi` | Miles |
| `units_km` | Kilometres |
| `map` | Map |
| `online` | Online map detail |
| `online_hint` | Shows streets and names from OpenStreetMap when you're online. OpenStreetMap can then see the area you're viewing, and when the map follows you, roughly where you are (to about a mile). When it's off, you get only the simple offline map. |
| `display` | Display |
| `theme` | Appearance |
| `theme_system` | Match my phone |
| `theme_light` | Light |
| `theme_dark` | Dark |
| `contrast` | Stronger contrast |
| `contrast_hint` | Darker text and edges, easier to read in bright sun. |
| `text_size` | Text size |
| `text_normal` | Normal |
| `text_larger` | Larger |
| `text_largest` | Largest |
| `text_hint` | This adds to your phone's own text size. |
| `alerts` | Nearby alerts |
| `account` | Account |
| `account_out` | Not signed in |
| `data` | Places on this phone |
| `hidden_people_one` | You've hidden photos and comments by 1 person |
| `hidden_people_other` | You've hidden photos and comments by {n} people |
| `unhide` | Show them again |
| `about` | About |
| `ad_choices` | Advertising choices |
| `ad_choices_summary` | Google's form |
| `ad_choices_failed` | The advertising choices couldn't be opened. Try again later. |

The "Advertising choices" row (decision I-38) stands before About, and only in an Android build with Google's
advertising kit where Google's consent kit says the person must be able to change their choice (in the UK and the
European Economic Area, for example). It opens Google's own form; whatever is chosen there applies at once.

The row `hidden_people_one` / `_other` with the button `unhide` (photos.md 9.2) stands after "Places on this phone", only
while the server has photos on and the person has hidden somebody's photos (the tick `photo_flag.hide` in the report
of a photo). "Show them again" brings every hidden person's photos back; the photos the person
reported stay hidden. The lists are kept on the phone only (`ir.photos.hidden.v1`).
Comments (comments.md 3.4, decision I-50): hiding a person hides their comments too, by the same list, so the row
counts the people hidden from either kind ("Also hide photos and comments by this person on this phone" in the report
of a photo or of a comment), and "Show them again" brings back both their photos and their comments.

Rules: every control applies at once and is remembered; Units and Online map detail change the map and list
without a restart; "Online map detail" off removes the OpenStreetMap tiles and shows only the overview map
(brief E, `WEB-064`). The Menu is not repeated here. Text size multiplies the root size by 1, 1.15 and 1.3 on top
of the phone's own scale. "Appearance" and "Stronger contrast" set `data-theme` and `data-contrast` on `<html>` (section A).

Tests:
- [component] SettingsPage shows the segmented controls, switches and rows with the right summaries
- [app unit] each setting is saved, restored, and has a default; unknown saved keys are ignored
- [browser e2e] Switching to kilometres changes the list tags and the slider labels; Online map detail off removes the tile layer

## S-21. About, credits, licences and privacy (REQ-13, REQ-14)

```
 [<] About
 Interesting Rocks            Version 1.0.0
 Places from 30 November 2026
 Land art, sculpture and odd corners of Britain...
 Credits and sources                    >
 Open-source licences                   >
 Privacy notice                         >
 Source code and corrections            >
 Suggest a data source                  >
```

| key (prefix `about.`) | text |
|---|---|
| `title` | About |
| `lede` | Land art, sculpture and odd corners of Britain. Tap a place for photos and directions, and to mark it as visited. |
| `version` | Version {v} |
| `data` | Places from {date} |
| `credits` | Credits and sources |
| `licences` | Open-source licences |
| `privacy` | Privacy notice |
| `source` | Source code and corrections |
| `suggest` | Suggest a data source |
| `dev_on` | Developer corner is on. |
| `dev` | Developer corner |

Tapping the version row seven times in a row turns on the developer corner (S-23) and says `dev_on`. It is also on
in debug builds. The "Suggest a data source" row is last and nothing else leads to it (section 1).

While the server has photos on, a row `page.rules.title` ("Rules for photos") follows "Privacy notice" and opens the
rules (`SETTINGS_RULES`): the words `page.rules.*` of the appendix, the same as the server's `/rules`, with the owner's
contact (photos.md 9.3). With comments (comments.md 4.2 and 6) the row and `/rules` are there while photos, places or
comments are on, and the page gains the part for comments (`page.rules.comments_*`).

**Credits and sources** (REQ-13): one scrolling page.

| key (prefix `credits.`) | text |
|---|---|
| `title` | Credits and sources |
| `places_head` | Place data |
| `places_body` | Positions come from OS grid references, Wikidata, OpenStreetMap and photo locations; approximate ones are marked. Place data is from Wikidata (CC0), OpenStreetMap contributors (ODbL) and the open government lists named below. |
| `society_head` | With thanks to {society} |
| `society_what` | Most of the milestones and fingerposts on the map, and all of its boundary stones, wayside crosses and toll houses, come from the records of {society}. |
| `society_work` | Its members record these across Britain and Ireland, have surveyed and photographed many of them, and keep the records up to date. The society kindly lets us show its records here and on our website. |
| `society_more` | It works to find, record, research and look after milestones and other old waymarkers. To see its records for yourself, or to join, visit its website. Registered charity {charity}. |
| `layers_head` | By layer |
| `layer_line` | {layer}: {attribution} |
| `fetched` | Fetched {date} |
| `source_line` | Sources: {source} |
| `photos_head` | Photos |
| `photos_body` | Photos are from Wikimedia Commons and Geograph. Each one is credited with its author and licence on its place. They aren't stored on your phone. |
| `map_head` | Map |
| `map_body` | Map © OpenStreetMap contributors. The online detail uses OpenStreetMap's standard map; the simple map that works offline is drawn from OpenStreetMap data too. |
| `search_head` | Town and postcode search |
| `search_body` | Done by postcodes.io, and only when you ask. Contains OS data © Crown copyright and database right; Royal Mail data © Royal Mail copyright and database right; National Statistics data © Crown copyright and database right. |
| `source` | Source and corrections |

When the places hold the Milestone Society's records, its thanks come before the layers: `society_head`, its logo, the
three `society_*` paragraphs, and its copyright with the date it revised its data and a link to its website, as it asks
(`core/src/places/society.ts`). Data without its records has no such part.

Each layer's attribution, sources and fetch date come from the places database (so they are right after an update);
every layer is listed, whether it is on or off, with its licence line and its `source_line` (the layer's source
column, as given; review 2, AP-08). The place card also shows its own layer's
"Data:" line. The attribution of each layer is also shown on the map when that layer is on, through the
attribution strip (S-03).

**Open-source licences.** `licences.title` "Open-source licences"; `licences.app` "Interesting Rocks is free software under the GNU AGPL, version 3. These are the parts it is built from."; then one row per package (name, version, licence) read from a file generated at build from the lockfile and the font packages (`mobile/app/assets/licences.json`); fonts are listed as OFL 1.1 with the licence text. Rows open the licence text. A test fails if any package's licence is outside the allowed list of the brief.

The native libraries of the APK (AndroidX, Kotlin, SQLCipher, Cordova, the Android halves of the plugins, Google Play
services) are rows of the same list, from `scripts/app/android-licences.json` (review 2, AP-04). A native row has no
single version when it covers several libraries; open, it shows the holder and the libraries it covers before the
text. Google Play services is not open source (decision I-13): its row says so and links Google's terms. The rows of
the advertising kit (decision I-38: Google Mobile Ads and Google's consent kit, also not open source, and the
libraries only they bring) say `ads_only` under their licence: they are in the list of every copy, but only a build
with adverts carries them (an Android build, or an iPhone and iPad build made with adverts, which carries the iOS
versions of the same two kits and the same engine).

| key (prefix `licences.`) | text |
|---|---|
| `title` | Open-source licences |
| `app` | Interesting Rocks is free software under the GNU AGPL, version 3. These are the parts it is built from. |
| `holder` | © {holder} |
| `includes` | Includes |
| `terms` | Not open source: used under its maker's own terms. |
| `terms_link` | Read the terms |
| `ads_only` | Only in versions that show Google's advertisements. |

**Privacy notice.** Plain words, one page, rendered from `core/text/privacy.en-GB.md`; the server serves the same
file at its privacy page (the Appendix). `{owner}` and `{contact}` come from the build's owner configuration and
must be filled before any store release (REQ-17).

```
Privacy notice

Who we are
Interesting Rocks is run by {owner}. You can write to {contact}.

What stays on your phone
The places themselves, your position, the places you have visited or want to visit, and your alert settings all stay
on your phone. Two things can give away where you are, and you control both: the map pictures fetched when online map
detail is on (see below), and your reports (marking a place as visited sends one). A report says whether you were at the place, how far away you were
(rounded up to the next 25 metres, and never more than 500 metres) and how accurate the GPS was. If you report that
you found the place, or that you looked and could not find it, the report also includes where your phone was when you
wrote it (to within about a metre) and how accurate that was. To leave this out, untick "Send my phone's position with
this report" on the Log a visit screen; the app remembers your choice. Your phone's position is only sent with a report
if the visit is today and the phone has found its position in the last two minutes. If you give a new position for a
place, that is sent too. Apart from reports, and photos and places you add, the app does not send your position to
anyone. Photos you take in the app are kept in the app's own storage, not added to your phone's photos, and once a
photo has been checked only a small copy of it is kept.

What leaves your phone, and when
- When you search for a town or postcode and ask it to look it up, the text you typed goes to postcodes.io.
- When online map detail is on, your phone asks OpenStreetMap for the map pictures of the area you are looking
  at. If you have the map following you, that area is where you are: the pictures asked for then are no finer
  than squares about 2.5 kilometres across (about 1.5 kilometres in the north of Britain). If you move the map
  by hand to where you are and zoom in, the pictures are as fine as the street, and the address of each one says
  roughly where you are. OpenStreetMap's servers can see your phone's internet address and those addresses.
  Online map detail is on until you switch it off in Settings; with it off, no position or map area is sent.
- When a place card opens, its photos are fetched from Wikimedia Commons or Geograph, or, for a few Geograph
  photos that we keep a copy of, from our website. Whoever serves a photo can see your internet address and which
  photo you asked for.
- The app asks our server, or the data host we use, whether there are newer places, and for what other people have
  said about the places on a card. It does this without you signing in, and it says which places, never where you
  are. They see your internet address for that moment and do not keep it beyond the short-lived logs below.
- If you sign in: your email address, and the reports, visited places and list you send, go to our server.
  A report says which day you were there and when the app made it, and our server notes when it arrives.
- When you suggest a data source, what you write goes to our server.
We run no analytics and no advertising, and send no crash reports.

Your account
We use your email address to sign you in and, if you tick the box, to write about a suggestion. {mailer}
sends the sign-in emails for us. Our reasons for holding what you send: to run your account and your reports
(a contract with you), and to keep the map fair and free from abuse (our legitimate interest).

Where your phone was, in a report
We ask for it because it helps the person who looks after the map put a pin in the right place, or see that it is
already right. Only that person sees it, on our review pages, as a distance and direction from the pin. It is never
shown to other people, never part of what the app says about a place and never put on the map. It is in the download
of your data. It goes from our server when you withdraw the report or delete your account. Our reason for holding
it is to keep the map right (our legitimate interest), and you can leave it out of any report.

Notes you write
A note is read by the person who looks after the map. If it is used to correct the map for everyone it becomes
public, and public notes cannot be taken back. Please leave out names, phone numbers and addresses.

Keeping and deleting
You can download your data and delete your account in the app (Menu, Account) or without the app at {delete_url}.
We delete your account and reports within 30 days. Counts and corrections already used on the map stay, with
nothing linking them to you. Short-lived logs are kept for {log_days} days.

Your rights and complaints
You can ask to see, correct or delete what we hold, and to complain. Write to {contact}. You can also complain to
the Information Commissioner's Office.

Age
Interesting Rocks is for people aged 13 and over.

Backups
Android's backup can keep your lists and reports. It leaves out the places and your sign-in.

Changes to this notice
This version is dated 9 December 2026. The privacy page of our website always has the latest version.
```

The block above is the notice as of review 2 (decision I-18); `core/text/privacy.en-GB.md` is the text that
ships, and a test (AU-PRIV-07) fails when its first section is not the one shown here.

Tests:
- [data build] every layer in the manifest has an attribution, a licence line and a fetch date
- [component] CreditsPage lists every layer with its attribution whether on or off, plus the photo, map and search credits
- [app unit] licences file contains only allowed licences; every bundled package appears in it
- [browser e2e] Credits opens from the attribution strip; the privacy notice mentions postcodes.io, OpenStreetMap and Wikimedia Commons
- [component] About shows the version row and opens the developer corner after seven taps

## S-22. Suggest a data source (route) (REQ-11)

**Purpose.** Let a person tell the map's owner about a good source of places. Only under Settings, About.

```
 [<] Suggest a data source
 Know a good list of interesting places?
 Tell us where to find it. We can only use
 sources that allow reuse...
 What is it called?        [            ]
 Where can it be found?    [            ]
   A web address, if there is one.
 What does it cover?       [            ]
 Which layer would it add to?  [ Not sure v ]
 Roughly how many places?  [            ]
 What form is it in?       [ Not sure v ]
 What licence does it have? [ Not sure v ]
 Why is it interesting?    [            ] 500
 [ ] I run this source
 [ ] You may email me about this suggestion
 [ Send suggestion ]
```

| key (prefix `suggest.`) | text |
|---|---|
| `title` | Suggest a data source |
| `lede` | Know a good list of interesting places? Tell us where to find it. We can only use sources that allow reuse, and every source we use is credited in the app. |
| `name` | What is it called? |
| `url` | Where can it be found? |
| `url_hint` | A web address, if there is one. |
| `covers` | What does it cover? |
| `covers_hint` | For example: public sculpture in Devon. |
| `layer` | Which layer would it add to? |
| `layer_none` | Not sure |
| `layer_new` | A new kind of place |
| `size` | Roughly how many places? |
| `size_hint` | For example: about 300. |
| `format` | What format is it in? |
| `format_csv` | A spreadsheet (CSV) |
| `format_geojson` | A GeoJSON or map file |
| `format_api` | A feed other programs can read |
| `format_web_page` | A web page |
| `format_else` | Something else |
| `format_unknown` | Not sure |
| `licence` | What licence does it have? |
| `licence_ogl` | Open Government Licence |
| `licence_cc0` | CC0 (no rights reserved) |
| `licence_cc_by` | CC BY |
| `licence_cc_by_sa` | CC BY-SA |
| `licence_odbl` | Open Database Licence (ODbL) |
| `licence_public_domain` | Public domain |
| `licence_another` | Another licence |
| `licence_unknown` | Not sure |
| `why` | Why is it interesting? |
| `why_left` | {n} left |
| `run` | I run this source |
| `contact` | You can email me about this suggestion |
| `contact_hint` | We'll only use it to talk about this suggestion. |
| `send` | Send suggestion |
| `sending` | Sending… |
| `thanks` | Thank you. The person who looks after the map reads suggestions about once a week. |
| `need_signin` | Sign in to send a suggestion. |
| `signin` | Sign in |
| `offline` | You need a connection to send a suggestion. What you've written is saved on this phone. |
| `required` | Please fill this in. |
| `noserver` | Sending isn't switched on in this copy of the app yet. What you've written is saved on this phone. |

Rules (fields and limits are api.md's E17): name (1 to 120 characters) and "What does it cover?" (1 to 200) are required (inline `required`, focus to the first); the web address is optional, at most 300 characters, `http` or `https`, stored as text and never opened by the app; "Roughly how many" is free text of at most 60 characters; the form and licence boxes send the codes `csv`, `geojson`, `api`, `web_page`, `other`, `unknown` and `ogl`, `cc0`, `cc_by`, `cc_by_sa`, `odbl`, `public_domain`, `other`, `unknown`; the layer box lists every layer, then "A new kind of place" (`new`) and "Not sure" (left out); the request has a client-made id so a retry never doubles it; the form is kept as a draft if closed; sending needs an account, a connection and a
server address, and the button explains which is missing (`need_signin`, `offline`, `noserver`) instead of
disappearing; `contact` is off by default. After sending the form clears and shows `thanks`.

Tests:
- [component] SuggestForm requires name and what it covers, counts the 500-character box, defaults contact off and explains a missing sign-in, connection or server
- [app unit] the draft is saved on leaving and restored
- [browser e2e] Reach the form through Settings, About only; send it signed in against the test server
- [server] suggestion is stored with the account; a second one within the rate limit is refused politely

## S-23. Developer corner (route) (REQ-17)

Hidden until the version row is tapped seven times or the build is a debug build.

| key (prefix `dev.`) | text |
|---|---|
| `title` | Developer corner |
| `explain` | These settings are for people building or testing the app. |
| `server` | Server address |
| `server_hint` | Where sign-in, reports and suggestions go. Leave empty to switch them off. |
| `data` | Places data address |
| `data_hint` | Where new places come from. Empty means the server address plus /data/. |
| `test` | Test the connection |
| `test_ok` | Reached the server (version {v}). |
| `test_fail` | Could not reach {url}. |
| `invalid` | Enter an address that starts with https://. |
| `invalid_debug` | Enter an address that starts with https:// or http://. |
| `reset_places` | Put the bundled places back |
| `reset_done` | The bundled places are back. |
| `copy_log` | Copy diagnostics |
| `copied` | Diagnostics copied. |

Rules: only `https://` is accepted in release builds (Android blocks plain http); debug builds also take
`http://`. The default server address is set at build time and never overwrites what the person typed (REQ-17).
With an empty address, the app behaves as "no server" everywhere (sign-in, reports waiting, community lines
hidden, suggestions kept). "Put the bundled places back" reinstalls the snapshot inside the app and keeps the
user database. Diagnostics hold app version, data version and recent error kinds, never positions or email.

Tests:
- [component] DeveloperPage validates addresses for release and debug builds
- [app unit] an empty server address turns off every server feature and a typed address is not overwritten by the build default
- [browser e2e] Developer corner appears after seven taps and the test button reaches the test server

## S-24. Dialogs, snackbars, errors and links

| Kind | Rule |
|---|---|
| Snackbar | One at a time, queued; bottom, above the controls; 5 seconds, or 12 seconds when it has an action (Undo, Log a visit, Update now), and longer when its words need it: 1.5 seconds and 0.35 a word, so from 11 words up; dismissed early by a swipe; `role=status`. Anything that has to be read before it goes is not a snackbar but a note with Close (S-19, S-28). |
| Dialog | Modal, centred, max 320 px wide; the safe choice is on the left, the destructive one on the right in `--danger`; with three choices (Directions, Keep this report for later?) they stand one above the other at the right, the main choice first and Cancel last, for the eye and for focus alike; Back is cancel; focus starts on the title and returns to what opened it. |
| Error | Plain words, what happened and what to do, never a raw message such as "Failed to fetch"; a "Show details" link reveals the technical text for people who want to copy it. |
| Offline | Never a blocking message. The Offline chip (S-03) explains once; each feature that needs a connection says so where it is used. A snackbar `net.back_online` appears when the connection returns after being lost for over a minute. |

| key | text |
|---|---|
| `common.close` | Close |
| `common.done` | Done |
| `common.cancel` | Cancel |
| `common.ok` | OK |
| `common.back` | Back |
| `common.try_again` | Try again |
| `common.not_now` | Not now |
| `common.continue` | Continue |
| `common.undo` | Undo |
| `common.open_settings` | Open settings |
| `common.loading` | Loading… |
| `net.back_online` | You're back online. |
| `error.unreachable` | Couldn't reach the server. Check your connection and try again. |
| `error.timeout` | The server took too long to answer. Try again. |
| `error.server` | The server had a problem. Try again later. |
| `error.rate_one` | Too many tries. Wait a minute and try again. |
| `error.rate_other` | Too many tries. Wait about {n} minutes and try again. |
| `error.not_signed_in` | Sign in to do this. |
| `error.sync_full` | Your account can't hold any more saved places. |
| `error.too_large` | That's too long to send. |
| `error.upgrade` | This version of the app is too old to do that. Update the app. |
| `error.busy` | The server is busy. Try again in a moment. |
| `error.signed_out` | You were signed out. Sign in again to carry on. Nothing you wrote has been lost. |
| `error.noserver` | This copy of the app has no server address, so this doesn't work yet. |
| `error.storage_full` | There isn't enough space on this phone. |
| `error.bad_input` | Some of what you wrote couldn't be used: {reason}. |
| `error.unknown` | Something went wrong. Try again. |
| `error.details` | Show details |
| `error.details_copy` | Copy details |
| `link.unknown` | That place isn't in this version of the map. |

Server error codes (api.md section 2) are mapped to words in one function `errorText(error, reason, retryAfterS)`;
the raw code and the server's own `message` appear only under "Show details", never as the text. An unmapped code
gives `error.unknown`.

| api.md `error` | Words |
|---|---|
| `bad_email` | `signin.err.bad_email` |
| `link_invalid` | `signin.err.link_bad` |
| `code_invalid` | `delete.err_code` |
| `invalid_token` | `error.signed_out`; the app keeps all local data and registers a new device once |
| `not_signed_in` | `error.not_signed_in`, then the sign-in route is offered |
| `too_many_for_place` | `log.err.too_many_for_place` |
| `report_limit` | `log.err.report_limit` |
| `sync_full` | `error.sync_full` |
| `too_large` | `error.too_large` |
| `invalid` | `log.err.invalid` with the `reason` in plain words where the app has them (`move_too_small`, `move_too_far`, `part_not_allowed`), else `error.bad_input` |
| `upgrade_required` | `error.upgrade`; the outbox stops and keeps everything |
| `rate_limited` | `error.rate_*` from `retryAfterS` rounded up to whole minutes |
| `mail_failed` | `signin.err.mail` |
| `busy`, `internal`, any 5xx | `error.busy` for `busy`, else `error.server` |
| timeout, no connection | `error.timeout`, `error.unreachable` |
| `bad_request`, `forbidden`, `not_found`, `id_conflict`, `method_not_allowed`, `bad_content_type` | `error.unknown` (these are bugs in the app, never the person's fault; the details are logged) |

Tests:
- [app unit] errorText maps every code in api.md's list and never returns a raw message
- [component] Snackbar queues, uses 12 s with an action, stays longer for a long text, and announces politely
- [component] ConfirmDialog puts focus on the title, cancels on Back and returns focus
- [browser e2e] No visible text contains "Failed to fetch", "undefined" or "[object" in any offline flow

## S-25. The advertisement slot (REQ-18)

**Purpose.** One banner-sized place for an advertisement, stuck to the bottom edge of the frame on every screen that
shows content, plainly labelled, never covering anything (decisions.md I-21). It is filled from the owner's own list,
`ads.json` beside the data files, chosen on the phone from the clock alone; with nothing to show it holds a quiet
placeholder, so the layout never jumps when an advertisement arrives or goes.

```
 +------------------------------------+
 | ...the map, a sheet or a page...   |
 | (c) OpenStreetMap contributors     |  credit strip
 | [Filters 2]   [  List  ]   [Locate]|  bottom row
 +------------------------------------+  everything above ends here
 |[pic] ADVERTISEMENT · Dale Walks    |  the slot: 50 px plus the gesture inset
 |      Guided walks  Small groups... |  one link, opens the advertiser's page
 +------------------------------------+

 placeholder:
 +------------------------------------+
 | ADVERTISEMENT                      |
 | Advertisements help keep Interest… |  not a link, not focusable
 +------------------------------------+
```

| key (prefix `ad.`) | text |
|---|---|
| `label` | Advertisement |
| `label_from` | Advertisement · {advertiser} |
| `link_label` | Advertisement from {advertiser}: {title}. Opens in your browser. |
| `placeholder` | Advertisements help keep Interesting Rocks free. |

**Rules.**

- D-UX-90 Where. The slot is the frame's last row: 50 px high plus the bottom safe-area inset, across the full width,
  stuck to the bottom edge. Everything else in the frame (the map with its bottom row of buttons and its credit strip,
  the pills, the sheets, the full-height layers, the route pages, the snackbars and dialogs) ends above it: the frame
  above takes its bottom edge from one CSS variable, `--ad-slot-h`, which is the slot's height when it shows and 0 when
  it does not, and inside that frame the bottom inset is 0 because the slot already clears the gesture bar. So nothing
  can be under the slot or cover it. (REQ-18)
- D-UX-91 When. On every screen that shows content. Not on the start-up and failure screen (S-01), while the Welcome
  sheet is open (first start), while a permission explanation is open (the location explainer of S-04 and the
  Exploring disclosure of S-16), and not on the sign-in and account routes (S-14, S-15). Advertising networks forbid
  advertisements on screens without content, and these screens must have the person's whole attention. (REQ-18)
- D-UX-92 What. With an advertisement: a picture if the entry has one (42 px square, at the left, from the data address,
  so nothing is asked of anyone else until the person taps), the first line `ad.label_from` in label style, the second
  line the title in bold and then the text in muted colour if there is room; both lines are cut with an ellipsis,
  never wrapped. With the placeholder: `ad.label` and `ad.placeholder`, in muted colours. The type of the slot follows
  the Text size setting up to 125 % and no further, so its two lines always fit the 50 px; the whole words are in
  the link's accessible name. (REQ-18, section B)
- D-UX-93 The link. With an advertisement the whole slot is one link named `ad.link_label`. A tap hands exactly the
  list's address to the links port (S-24), which opens it in the browser; nothing is added to it. The placeholder is
  not a link, takes no focus and does nothing when tapped. (REQ-18)
- D-UX-94 Choosing. Among the advertisements whose `from` and `until` days include today (the phone's local day), each
  has an equal turn of one minute in the order of the list. Nothing about the person, their position or the place they
  are looking at takes part. With no connection the slot shows the placeholder (an advertisement could not be opened).
  The list is fetched when the app is first online after it starts and after that at most once a day; the last good
  list is kept on the phone. (REQ-18)
- D-UX-95 Look. Background `--panel`, a 1 px `--rule` line along its top, label in `--muted`, title in `--ink`, text
  in `--muted`; focus ring as section B. No motion: an advertisement replaces another without a transition. (REQ-18,
  section A)
- D-UX-96 Google's banner (decision I-38). In an Android build with Google's advertising kit, a Google AdMob banner
  goes first in the slot, drawn by the phone over it; the slot then shows nothing of its own and keeps its label for
  screen readers. Nothing is asked of Google before the Welcome sheet and the offer of nearby alerts are done with;
  then Google's consent form comes first where the law asks for it. The banner is on the screen only while the slot is
  and nothing is open over the screen: any sheet, full-height layer, the menu or a dialog, a text field with the focus
  (the keyboard), anything else over the slot, offline, the app off the screen. Meanwhile the slot shows the owner's
  advertisement or the placeholder as before. The slot's height above the gesture inset is 50 px, or the adaptive
  banner's height for its width when that is taller (at most 90 px), kept from start to start so it does not jump.
  A failed banner leaves the slot as before and is asked for again a minute later; a turn of the phone or a new
  window width brings one of the new width. In a browser, on an iPhone or iPad and in an Android release without the
  kit none of this exists. Settings offers "Advertising choices" when Google says the choice must be changeable (S-20).
  (REQ-18)

**States.**

| State | What shows |
|---|---|
| An advertisement for today | The advertisement, as a link |
| Several for today | Each in turn, one minute each |
| No list, a list taken away (404), nothing for today | The placeholder |
| Offline | The placeholder, at the same height and place |
| No data address in this copy of the app | The placeholder; nothing is fetched |
| The picture fails to load | The advertisement without its picture |
| Start-up, Welcome, a permission explanation, sign-in, account | No slot; the frame reaches the bottom edge |
| Google's banner on the screen (Android with the kit, D-UX-96) | The banner over the slot; the slot shows nothing of its own |
| Google's banner held off (a layer, the keyboard, offline, before the first-start screens are done) or failed | The advertisement or the placeholder, as without the kit |

Tests:
- [core unit] ads.json is read with at most 20 entries; each rule drops a bad entry and keeps the others; unknown fields are ignored
- [core unit] only advertisements for today's local day take part, each with an equal turn of the clock; offline or none gives the placeholder
- [core unit] the ads job fetches at the first online run after start and then at most once a day
- [app unit] the ads port keeps the last good list, keeps it through a failure and removes it on a 404
- [app unit] the ads store shows the kept list, the placeholder offline and with no data address, and registers its job once
- [component] AdSlot with an advertisement: one link named `ad.link_label`, the label, the title, the text and the picture; it hands exactly the list's address to the links port
- [component] AdSlot with the placeholder: the same height, `ad.label` and `ad.placeholder`, no link, nothing focusable
- [browser e2e] with a list, the advertisement shows at the bottom of the map and the bottom row and the credit strip are wholly above it; a tap opens exactly the list's address
- [browser e2e] with no list (404) and with the network off the placeholder is in the same place at the same height
- [browser e2e] the slot is uncovered with the list sheet, the place card, the photo viewer and Settings open, and absent on first start and on sign-in
- [app unit] Google's banner (I-38): the consent order in every path, shown, hidden under each kind of cover, failed and retried after a minute, renewed on a new width, gone with the slot, nothing at all with the kit absent
- [component] AdSlot with Google's banner: nothing asked before the first-start screens are done; the network fill; hidden under a layer, a dialog, the keyboard and anything over the slot; the owner's advertisement after a failure

## S-26. Add a place (full-height layer) (REQ-23)

**Purpose.** Propose a place the map does not have: where it is, which layer, a name, a note and the day it was
seen. It is the person's at once, offline too, and nobody else sees it until the person who looks after the map has
accepted it. The behaviour is new-places.md's (sections 2 and 3, decisions I-32, I-44 to I-46); this section is the
screen and its words. The form is `LAYER.PROPOSE`, full height, over the map.

```
 [x] Add a place
 WHERE IT IS
 Your phone's position, GPS ±6 m.  [Change]
 ALREADY ON THE MAP NEARBY
 Is it one of these? If so, log a visit there
 instead, where you can also say its pin is in
 the wrong place.
 (pin) Harbour lamp, Public art, 40 yd away
                           [This is the one]
 WHICH LAYER
 Choose the best fit. The person who checks it
 can change this.
 ( ) (glyph) Public art    one-line description
 ( ) (glyph) Plaques       one-line description
 ...
 ( ) I'm not sure
 Some layers come from a single collection...
 Name [                                    ]
 As written on the place, or what people call it.
 What it is, and how to find it
 [                                         ]
 Seen on   Today, 10 December 2026  [Change date]
 Only write what you saw yourself. Don't copy
 from other maps, books or websites.
 [x] Mark it as visited once it's on the map
 [ Send ]
```

**The way in** (new-places.md 2.1 to 2.4). From the Menu row `menu.add_place` (S-02), the button `places.add` on Your
places, tab Added by you (S-11), or the list's line `list.add_missing` (S-07); all three are hidden while the server's
`features.places` is absent. Signed out, every way in goes to sign-in (S-14) with `signin_needed` and carries on after
(I-25); a copy with no server address shows `noserver` and nothing else. Before the first proposal, and whenever the
server's agreement version for places rises, the agreement opens (`LAYER.AGREE`, the photo agreement's component with
the `place_agree.*` words below, headed by `place_agree.changed` when the version rose): "I agree" is the act of
agreeing, records the version and the time on the phone and carries on; "Not now" goes back with nothing made. No name
is asked: places carry no personal credit. Then pick mode (`LAYER.PICK`, S-12) places it, with `pick.new_text` in place
of `pick.text`: the map starts on the person's last fix of the last two minutes at zoom 17, else where it is; the bar
has Use this position, Use my position (±n m; it needs a fix of 50 m or better, else `log.position.rough`) and Cancel.
Use my position gives a position taken by GPS with its accuracy; the cross gives one placed by hand. Outside the map's
box the bar shows `pick.out_of_area` and Use this position is disabled. Back from pick mode cancels the whole proposal
(nothing typed yet).

| key (prefix `propose.`) | text |
|---|---|
| `title` | Add a place |
| `where_head` | Where it is |
| `where_gps` | Your phone's position, GPS ±{n} m. |
| `where_map` | Chosen on the map. |
| `where_change` | Change |
| `near_head` | Already on the map nearby |
| `near_hint` | Is it one of these? If so, log a visit to it instead. There you can also say if its pin is in the wrong place. |
| `near_row` | {name}, {layer}, {distance} away |
| `near_same` | This is the one |
| `near_mine` | You added this |
| `near_none` | Nothing on the map within {distance}. |
| `same_snack` | If its pin is in the wrong place, tap "Couldn't find it, or spotted a problem?" to let us know. |
| `layer_head` | Which layer |
| `layer_hint` | Choose the best fit. The person who checks it can change this. |
| `layer_unsure` | I'm not sure |
| `layer_closed` | Some layers come from a single collection, such as listed buildings or one artist's works, so you can't add places to them. |
| `what.artwork` | Sculptures, statues and installations in public places. Not murals. |
| `what.prehistoric` | Stone circles, henges, dolmens and standing stones. |
| `what.wells` | Holy wells, healing springs and saints' wells. |
| `what.greenman` | A Green Man carving, in a church or on another building. |
| `what.follies` | Follies, garden grottoes and chalk or turf hill figures. |
| `what.milestones` | Milestones, mileposts and old guide posts by a road. |
| `what.mills` | Windmills and watermills, working, restored or ruined. |
| `what.lighthouses` | Lighthouses on the coast, a river or a harbour, lit or not. |
| `what.estate` | Dovecotes, ice houses and lime kilns. |
| `what.street` | Post boxes from before 1952, old drinking fountains, horse troughs and sundials. |
| `what.village` | Village pounds and pinfolds, lock-ups, stocks, old village pumps, holloways and turf mazes. |
| `what.trees` | Named, ancient or otherwise notable trees. |
| `what.caves` | Show caves and show mines, and named caves and potholes. |
| `what.rocks` | Glacial erratics, tors, natural arches, sea stacks, limestone pavements, fossil sites and other geology worth a look. |
| `what.plaques` | Blue, green and other plaques commemorating a person or an event. |
| `what.warmemorials` | Cenotaphs, crosses, statues, plaques and rolls of honour to those who died in war. |
| `what.ghostsigns` | Faded hand-painted advertisements on walls. |
| `what.museums` | Museums and public galleries. |
| `layer_need` | Choose a layer, or "I'm not sure". |
| `name_label` | Name |
| `name_hint` | As written on the place, or what people call it. |
| `name_bad` | Use 2 to 120 characters, with no web or email address. |
| `note_label` | What it is, and how to find it |
| `note_placeholder` | What you saw, what it looks like, exactly where it is… |
| `note_short` | Please write a bit more (at least 10 characters). |
| `note_left` | {n} left |
| `note_warn` | Your note is shown with the place, and it may be edited later. Don't include names, phone numbers or addresses. |
| `day_label` | Seen on |
| `fix_send` | Send my phone's position with this place |
| `fix_hint` | Your phone's position (GPS ±{n} m) helps the person who checks it. Only they see it. |
| `fix_none` | Your phone doesn't have a recent position, so none will be sent. |
| `own_line` | Only write what you saw yourself. Don't copy from other maps, books or websites. |
| `also_visited` | Mark it as visited once it's on the map |
| `send` | Send |
| `saved` | Place saved. It's on your map now, and goes on everyone's with the next update of the places. |
| `saved_offline` | Place saved. It will be sent when you have a connection. |
| `discard_title` | Throw this place away? |
| `discard_body` | You haven't sent it yet. |
| `discard_drop` | Throw it away |
| `discard_back` | Carry on |
| `signin_needed` | Sign in to add a place. |
| `noserver` | Adding places isn't switched on in this copy of the app. |
| `limit.day` | You've sent 10 places today. This one will be saved and sent tomorrow. |
| `limit.pending` | You have 20 places waiting to be checked. This one will be saved and sent once some have been checked. |
| `limit.total` | You've added 500 places. Remove some to send more. |
| `err.exists` | You've already added a place with this name here. |
| `err.invalid` | This place couldn't be sent: {reason}. |
| `send_again` | Send again |

**The agreement for places** (new-places.md section 6; I-44). Words:

| key (prefix `place_agree.`) | text |
|---|---|
| `title` | Before you add a place |
| `check` | Your place goes on the map for everyone the next time the places are updated. The person who looks after the map checks it afterwards and takes it off if it breaks the rules. |
| `public` | It goes on the map for everyone, marked as added through Interesting Rocks. Your name isn't shown. |
| `licence` | Its name, its position and your note are published under "Creative Commons Zero" (CC0): anyone can use them for anything. This can't be undone for copies already made. |
| `means` | Your note says what the place is and how to find it, and is shown with the place. The person who checks the place may edit your note later. If you choose the spot on the map, your phone's own position is never published. |
| `promise_head` | By sending a place you confirm that: |
| `promise_own` | you have seen it yourself; |
| `promise_copy` | nothing you send is copied from another map, book or website; |
| `promise_rules` | it follows the rules for places. |
| `rules_link` | Read the rules |
| `licence_link` | Read about CC0 |
| `agree` | I agree |
| `later` | Not now |
| `changed` | The rules for places have changed: new places now go on the map with the next update and are checked afterwards. Please read them again before you add the next one. |

**Rules** (new-places.md 2.5, 2.7 and 2.9).

| Rule | Value |
|---|---|
| Where | `where_gps` with the accuracy, or `where_map`, with `where_change`, which goes back into pick mode and keeps the form (stepped aside meanwhile, section B "Choose on the map"; review 7). |
| Already on the map nearby | The places within 150 m of the position (every layer, whatever the filters) and the person's own proposals within 150 m, nearest first, at most five, each with its mini pin, name, layer and distance (`near_row`). `near_same` throws the form away (asking first if anything was typed), opens that place's card and shows the snackbar `same_snack`. An own proposal reads `near_mine` and opens its own card (S-08). With none: `near_none`, the distance 150 m. The list the person saw is sent with the place. |
| Which layer | Rows of the 13 layers open to proposals (`core/fixtures/places/open-layers.json`), grouped by family in the data's order, each with its round button and its pin glyph on one line, centred on the row, its name, and a line saying what belongs in it (`what.<key>`, written for someone adding a place: never the data's description of the layer, which says where the map's existing places came from; a layer with no such line shows its name alone); last `layer_unsure`. Under them `layer_closed`. One must be chosen ("I am not sure" counts), else `layer_need`. |
| Name | 2 to 120 characters after trimming, at least one letter, no control characters, no `://`, `www.` or `@`; else `name_bad`. |
| Note | Required: 10 to 500 characters by the rules of a report's note (S-12): `note_short` under 10, `note_left` near the end, and `note_warn`. |
| Seen on | `day_label`: today, or a date by the native picker, up to 400 days back. |
| The phone's position | Only when the place was put by hand: the tick `fix_send` (on by default, remembered with the report's tick, which it shares) with `fix_hint`, or `fix_none` when there is no fix to send; the fix by the rule of a report's (`reportFix`, api.md 8.0.4). With a position from the phone's own GPS no separate fix is sent: the position is the fix. |
| Before Send | `own_line`, then the tick `also_visited` (on): the place is marked visited, on the day seen, once it is on the map for everyone. |
| Send | Saves the proposal on the phone and closes the form onto the map, centred on the new square pin, with `saved` (or `saved_offline`). Sending happens in the background, signed in and online. |
| Closing | Back or Close with anything typed asks `discard_title`: `discard_drop` or `discard_back`; with nothing typed it closes. There are no drafts. |
| Offline | Everything works from the moment it is made: the row, the pin, the card and the list; it is sent when there is a connection. |
| Limits and refusals | `limit.day`: kept, sent later. `limit.pending`: kept, tried again every 6 hours. `limit.total`: failed, the person removes some. `err.exists`: failed. `err.invalid` with the reason for any other rule broken. A failed row shows its words and Remove (S-08); one refused because the agreement changed shows `send_again`, which goes through the agreement first. |

Tests (named in new-places.md section 8):
- [component] the agreement: "I agree" records the version and the time, "Not now" makes nothing, a raised version asks again (CT-PLACE-01)
- [component] pick mode for a new place: Use my position needs 50 m; outside the box refused (CT-PLACE-02)
- [component] the form: the nearby list and "This is the one"; the open layers and "I am not sure", the closed line; the name and note rules; the fix tick only by hand (CT-PLACE-03)
- [component] the Menu row and the list's line hidden while `features.places` is absent (CT-PLACE-06)

## S-27. Add a comment (part of the visit flow, S-12a) (REQ-22)

**Purpose.** Write a short plain text about a place: what it is like now, how to find it, what to look out for. It is
the person's at once, offline too, and nobody else sees it until the person who looks after the map has accepted it,
as written or not at all. The behaviour is comments.md's (sections 2 and 3, decisions I-47 to I-52); this section is the
box and its words. Until 28 December 2026 it was a screen of its own, opened by a button on the card; now it is a box in the
first step of the visit flow (Edward: "Mark as visited above fold, add comment should be part of that").

```
 Add a comment
 [ What it's like now, how to find it,     ]
 [ what to look out for…                   ]
                     (counter, under 100 left)
 It's checked before anyone else sees it. Leave
 out names, phone numbers, and email or web
 addresses. If it's used, everyone will see it
 on this place with your name (Jo) and the date,
 under CC BY-SA 4.0.
```

**The way in.** "Mark as visited", and on a visited place "Edit my visit" (S-08, S-12b), where the one written before is in the box. Both are for a person who is
signed in (I-25). The box is there only while the server's `features.comments` is present. The line `public` shows once the
credit name is known; before the first comment the agreement asks for it.
Before the first comment, and whenever the server's agreement version for comments (`COMMENT_AGREEMENT`) rises, Next opens
the agreement (`LAYER.AGREE`, the photo agreement's component with the `comment_agree.*` words below, headed by
`comment_agree.changed` when the version rose). It has the photo agreement's name field (`name_label`, `name_hint`,
the rule words `photo_agree.name_bad`), filled in with the name of the photo agreement when there is one, empty and
required otherwise. "I agree" records the version, the time and the name on the phone (`ir.comments.agreement`),
writes the name into the photo agreement's record too when that exists, and saves the comment; "Not now" goes back
with nothing made and the text still in the box. One name serves both: Account's row (`account.credit_name`, Change, S-15)
writes both, and the photo agreement, when it is next shown, is filled in from this one. The name is frozen with each
comment.

| key (prefix `comment_add.`) | text |
|---|---|
| `title` | Add a comment |
| `placeholder` | What it's like now, how to find it, what to look out for… |
| `hint` | It's shown on the place straight away and checked afterwards. Leave out names, phone numbers, and email or web addresses. |
| `left` | {n} left |
| `over` | {n} too many |
| `short` | Please write a bit more. |
| `public` | Everyone will see it on this place with your name ({name}) and the date, under CC BY-SA 4.0. |
| `saved` | Comment saved. It goes on the place once it's sent, and is checked afterwards. |
| `saved_offline` | Comment saved. It will be sent when you have a connection. |
| `discard_title` | Throw this comment away? |
| `discard_body` | You haven't sent it yet. Your visit is saved either way. |
| `discard_drop` | Throw it away |
| `discard_back` | Carry on |
| `limit.day` | You've sent 10 comments today. This one will be saved and sent tomorrow. |
| `limit.pending` | You have 20 comments waiting to be checked. This one will be saved and sent once some have been checked. |
| `limit.per_place` | You have 5 comments on this place. Remove one to add another. |
| `limit.total` | You have 500 comments on your account. Remove some to send more. |
| `err.exists` | You've already sent this comment on this place. |
| `err.invalid` | This comment couldn't be sent: {reason}. |

**The agreement for comments** (comments.md sections 2.3, 5 and 6; I-48, I-49). The name's rule words are
`photo_agree.name_bad`. Words:

| key (prefix `comment_agree.`) | text |
|---|---|
| `title` | Before your first comment |
| `check` | Your comment is shown on the place as soon as it's sent. It's checked afterwards, and anything that breaks the rules is taken down. |
| `licence` | Everyone will see your comment on the place with your name and the date, under the licence "Creative Commons Attribution-ShareAlike 4.0" (CC BY-SA 4.0). |
| `means` | Anyone can then copy and use it, as long as they credit you and share what they make from it under the same licence. This can't be undone for copies already made. |
| `remove` | You can remove your comment from Interesting Rocks at any time. |
| `promise_head` | By sending a comment you confirm that: |
| `promise_own` | the words are your own, not copied from somewhere else; |
| `promise_people` | it doesn't give anyone's name, address or other details without their agreement; |
| `promise_rules` | it follows the rules for comments. |
| `rules_link` | Read the rules |
| `licence_link` | Read the licence |
| `name_label` | Name to credit you with |
| `name_hint` | Shown with every comment and photo you send. Any name you like, but not your email address. |
| `agree` | I agree |
| `later` | Not now |
| `changed` | The rules for comments have changed: comments now go on the place straight away and are checked afterwards. Please read them again before your next comment. |

**Rules** (comments.md 1, 2.4 to 2.9 and 4.5).

| Rule | Value |
|---|---|
| Order | `title`, which labels the field; one multi-line text field with `placeholder`; the counter; `hint`; `public` with the credit name, once there is one; then the step's Next (S-12a). |
| The text | Plain text, 2 to 500 characters after trimming, with at least one letter or digit; else `short` (under 2, or no letter or digit). The counter shows `left` when under 100 are left and `over` when over, and Next then goes nowhere. The server's further rules (no control, direction-changing or invisible characters, at most 8 line feeds) are checked on Next as the server will check them (comments.md 4.5). The text is never shown with links, mentions or any formatting, here or anywhere. |
| Next | Checks the record as the server will, saves it on the phone under the account signed in now (I-36) and goes on to the flow's second step, which says `saved` (or `saved_offline`). The comment stands at the top of the card's Comments section with its state. Sending happens in the background, signed in and online. |
| Closing | Leaving the flow with a comment typed and not saved asks `discard_title` with `discard_body`: `discard_drop` or `discard_back`; with nothing typed it closes. There are no drafts: the text lives only while the flow is open. |
| Offline | Everything works from the moment it is made: the comment, its state and Remove on the card and in My reports; it is sent when there is a connection. |
| Limits and refusals | `limit.day`: kept, sent later. `limit.pending`: kept, tried again every 6 hours. `limit.per_place`: failed, the person removes one. `limit.total`: failed. `err.exists` (the same words on the same place again): failed. `err.invalid` with the reason in the words of `report.reason.*` for any other rule broken. A failed comment shows its words and Remove (S-08); one refused because the agreement changed shows `comment.send_again`, which goes through the agreement first and sends a new record with a new id. |

Tests (named in comments.md section 8):
- [component] the agreement: the name filled in or asked, "I agree" records the version, the time and the name, "Not now" makes nothing, a raised version asks again (CT-COMMENT-01)
- [component] The comment in the visit flow: the counter, 2 to 500, the public line with the name, discard asked only with text, Next saves it and says so (CT-COMMENT-02)

## S-28. Update the app (full screen) (REQ-26)

**Purpose.** The server can refuse versions of the app older than a minimum it keeps per platform
(`docs/app/app-versions.md`). An app that has been refused shows this screen and nothing else until it is updated:
there is nothing to do in it but go to the store. It also says that nothing is lost, because nothing is: what waits
to be sent waits for the new version.

```
            [icon]
   Update Interesting Rocks
 This version of the app no longer
 works with our server. Update it to
 carry on. Everything saved on your
 phone is kept.
          [ Update ]
```

**When it shows.** When the server answers any request with 426 `upgrade_required`, or its answer to E53
(`GET /v1/app-version`, asked at start, on coming back to the foreground and on coming back online, at most every six
hours) says this version must update. It is kept on the phone for the installed version (`ir.upgrade`), so the app
opens on it again, with no connection too, until that version is replaced; an answer that lets the version through
takes it down. It covers the start-up screen, the map, every layer and the advertisement slot, which is not drawn; the
app under it is inert and hidden from screen readers, and the back button sends the app to the background.

**Update** opens the store's page for the app at its https address, which the phone hands to its store app: Google
Play on Android (`https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks`), the App Store on
iPhone and iPad (`https://apps.apple.com/app/id6845099286`).

**The line.** Below the version the server recommends (and not refused), one line over the map among the start-up
notes (S-01's banners): `update.newer`, with Update (the same store page) and Close. Close puts it away for that
version; a later recommended version brings it back.

| key (prefix `update.`) | text |
|---|---|
| `title` | Update Interesting Rocks |
| `body` | This version of the app no longer works with our server. Update it to carry on. Everything saved on your phone is kept. |
| `button` | Update |
| `newer` | A newer version of Interesting Rocks is available. |

## S-29. Share your visit (full-height layer) (REQ-09, REQ-13)

**Purpose.** Tell other people about a visit, in a Facebook group say, in words worth reading, with the person's own photo
where they added one, and bring readers to the website and the app (Edward, 28 December 2026: "After marking as visited I need
an option to share the visit with detailed text and social preview, eg on Facebook milestones group, credit the website as a
recruitment method", "Need to be able to share visit later too", "Image where added"). `LAYER.SHARE`, over the card.

```
 [<] Share your visit
 [photo] [photo]
 Your photo goes with it. Tap it to leave it out.
 Your text
 [ Visited today: Milestone, A56                    ]
 [ Chester, Cheshire. Grid reference SJ 4123 6712   ]
 [                                                  ]
 [ On the verge opposite the inn.                   ]
 [                                                  ]
 [ Found with interesting-rocks.org, a free app... ]
 A link to your visit goes at the end. Anyone who has
 it can see your name, photo and comment.
 Facebook leaves out words sent from other apps, so
 yours are copied too: paste them into your post.
 [ Share ]
```

**The way in.** `card.visit.share` on the card of a visited place, then or at any later time (S-08), and the same word on the
note that a visit is saved (S-12a). Not for a place that has left the map, nor for one only the person can see.

| key (prefix `share.`) | text |
|---|---|
| `title` | Share your visit |
| `today` | Visited today: {name} |
| `on` | Visited on {date}: {name} |
| `where` | {place}. Grid reference {grid} |
| `grid` | Grid reference {grid} |
| `society` | Details: {society}, record {id}. |
| `found` | Found with interesting-rocks.org, a free app and map of Britain's odd corners, from milestones to holy wells. Come and add your own visits: |
| `label` | Your text |
| `photo` | Send photo {n} |
| `photo_single` | Your photo goes with it. Tap it to leave it out. |
| `photo_choose` | Tap the photo you want to send. |
| `link` | A link to your visit goes at the end. |
| `link_both` | A link to your visit goes at the end. Anyone who has it can see your name, photo and comment. |
| `link_photo` | A link to your visit goes at the end. Anyone who has it can see your name and photo. |
| `link_comment` | A link to your visit goes at the end. Anyone who has it can see your name and comment. |
| `link_place` | A link to the place goes at the end. |
| `facebook` | Facebook leaves out words sent from other apps, so yours are copied too: paste them into your post. |
| `go` | Share |
| `sending_photo` | Sending your photo… |
| `making` | Getting your link… |
| `place_only` | We couldn't make the page for your visit just now, so the link goes to the place instead. |
| `copied` | Copied. You can paste it anywhere. |
| `failed` | This phone couldn't share it. |

| Rule | Value |
|---|---|
| The words | `today`, or `on` with the visit's date; where it is, with the National Grid reference worked out from its position (none for a position only roughly known, nor in Ireland); the artist or writer and the date, when known; its about text, at most 500 characters, ended at a sentence; the person's own newest comment on the place, when there is one that was not refused; `society` for a record of the Milestone Society; last `found`. The person can change any of it: what is in the box is what goes, with the address put after it (`lib/place/shareVisit.ts`). |
| The photo | Those the person added on the last day they added any, at most four, as long as this phone has them; one leads the visit's page, the first unless they tap another; a tap on the chosen one leaves it out. |
| Share | Asks the server for the address of the visit's own page (E54, `lib/place/visitLink.ts`), copies the words with it, and opens the phone's own share sheet with both. The post shows the page's preview, which is the photo. A photo still on the phone is sent first, for up to 45 seconds (`sending_photo`, then `making` on the button), because Facebook reads the preview the moment the address is pasted. Shared, the screen closes; cancelled, it stays. Where there is no share sheet it says `copied`. |
| Without the visit's page | Signed out or with no connection (`link_place` says so before), or when the server cannot make it (`place_only` says so after), the address is the website's page of the place, and the photo itself goes with the words. |
| Facebook | It takes a link or a picture from other apps and leaves the words out, as its rules for apps say, so they are on the clipboard and `facebook` says so before the person gets there. |
| The link | `https://interesting-rocks.org/visit/<key>` (server.md section 18): the photo, whose visit it was, their comment, the condition they found, and the way to the map, the place and the two stores. The same address each time the visit is shared; it shows what the visit says now, and is gone when the visit is removed. |

Tests:
- [app unit] the words of a visit today and on another day, with and without a place, a comment, a Society record; long text ends at a sentence; the address after them (AU-SHARE-01 to 06); the visit's address, a photo sent first, and why there is none (AU-SHARE-07 to 09)
- [component] the photo that goes and leaving it out; the visit's page asked for and shared; the place's page and the photo when there is none; the words copied first; cancelled stays open (CT-SHARE-01 to 08)
- [browser e2e] from Mark as visited to the share sheet and the visit's page as a stranger sees it; the visit edited, shared again and removed, and the page following (BE-SHARE-01)

## A. Design tokens (REQ-03, REQ-13)

Carried over from the website (`style.css:2-16`, `WEB-016`). The single source is the machine-readable file
`mobile/app/assets/tokens.json` (themes, and the foreground and background pairs with their minimum ratios; shape
below). `scripts/app/gen-tokens.mjs` writes `_tokens.scss` from it (Sass, so the dark block is written once and
used twice) and the CSS custom properties on `:root`; the block below is what that produces.
Light is the default; dark applies when the phone is dark and `data-theme` is not `light`, or when `data-theme="dark"`.
`data-contrast="high"` replaces the colour tokens with the stronger set below. No component may use a literal
colour; the only literals are the pin and badge colours in S-03 (which are tokens too, listed here).

```css
:root {
  color-scheme: light;
  /* surfaces and text */
  --bg: #eceeea;        --panel: #f7f8f5;     --ink: #1d2320;
  --muted: #5d665f;     --rule: #d3d8d0;      --edge: #757e77;   /* edge: borders of controls */
  /* actions and accents */
  --open: #3f6b35;      --on-open: #ffffff;   /* primary button, "free access" */
  --sand: #a5442b;      --on-sand: #ffffff;   /* links, focus, selected toggles, clusters, my position */
  --visited: #a5442b;                         /* visited text and the done button */
  --limited: #b07a17;   --limited-text: #8a5f0c; /* ring colour; amber text */
  --gone: #6a716b;                            /* dashed borders and "lost" marks */
  --danger: #a32619;    --on-danger: #ffffff; /* delete, destructive dialogs */
  --wanted: #eda100;    --on-wanted: #1d2320; /* star badge */
  --visited-badge: #1d2320; --on-visited-badge: #ffffff;
  --snack-bg: #2f3632;  --snack-ink: #f7f8f5; --snack-action: #ffb49e;
  --scrim: rgba(15, 20, 17, .55);
  /* layers (family colours; the manifest's own colours win and must match these) */
  --layer-art: #e34948; --layer-old: #6250d6; --layer-listed: #5b6770;
  --layer-nature: #008300; --layer-people: #eb6834; --layer-museums: #2a6fb0;
  --layer-plaques: #17449e;                    /* in the people family, but blue as the plaques are */
  --pin-ink: #ffffff;   --pin-rim: #ffffff;
  --map-bg: #e4e8e1;                          /* plain map background when the overview map is missing; same in both themes */
  /* shape, size, space */
  --r-ctl: 5px; --r-panel: 6px; --r-dialog: 8px; --r-sheet: 12px; --r-pill: 999px;
  --target: 48px; --row: 56px; --page-pad: 16px;
  --logo-ground: #ffffff;                     /* under another body's logo, in every look (the Milestone Society's policy) */
  --s-1: 4px; --s-2: 6px; --s-3: 8px; --s-4: 10px; --s-5: 14px; --s-6: 16px; --s-7: 20px; --s-8: 24px; --s-9: 32px;
  --shadow-float: 0 1px 6px rgba(0,0,0,.2);
  --shadow-dialog: 0 12px 40px rgba(0,0,0,.35);
  --shadow-sheet: 0 -8px 30px rgba(0,0,0,.25);
  --dur-fast: 120ms; --dur-sheet: 250ms;
  /* type */
  --serif: "Newsreader", Georgia, "Times New Roman", serif;
  --sans: "IBM Plex Sans", system-ui, sans-serif;
  --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
  --text-scale: 1;
}
/* dark values: one Sass mixin, used by both dark selectors named above */
@mixin dark-tokens {
  color-scheme: dark;
  --bg: #151917;        --panel: #1c211e;     --ink: #e3e7e1;
  --muted: #9aa49c;     --rule: #2e3631;      --edge: #7d877f;
  --open: #7fb36f;      --on-open: #151917;
  --sand: #e07a5c;      --on-sand: #151917;   --visited: #e07a5c;
  --limited: #e0a84a;   --limited-text: #e0a84a;
  --gone: #8d968f;
  --danger: #ff8f80;    --on-danger: #151917;
  /* wanted, visited-badge, snack-*, layer-*, pin-* keep their light values */
}
/* stronger contrast, light */
:root[data-contrast="high"] {
  --bg: #f0f2ee; --panel: #ffffff; --ink: #000000; --muted: #33403a; --rule: #4f5a53; --edge: #4f5a53;
  --open: #2b5223; --sand: #7a2a14; --visited: #7a2a14; --limited-text: #6b4a00; --gone: #4f5a53;
}
/* stronger contrast, dark */
:root[data-contrast="high"][data-theme="dark"] {
  --bg: #000000; --panel: #0b0e0c; --ink: #ffffff; --muted: #c9d1cb; --rule: #aab4ad; --edge: #aab4ad;
  --open: #9fd18f; --sand: #ff9a7e; --visited: #ff9a7e; --limited-text: #ffc864; --gone: #aab4ad;
}
```

D-UX-35 **Contrast fixes.** The website's two dark-mode failures are fixed with `--on-sand` and `--on-open`:
white on the dark accent was 2.95:1 and white on the dark green 2.45:1; dark ink on them is 6.01:1 and 7.25:1.
Checking every pair the app uses found more failures, also fixed: amber text on the panel was 3.49:1
(now `--limited-text`, 5.29:1), grey "gone" text 3.02:1 (now 4.70:1 on the panel as `--gone`), dark grey "gone"
4.13:1 (now 5.36:1), and the control border `--rule` 1.36:1 (controls now use `--edge`, 3.93:1; `--rule` is
only for hairlines between rows, which carry no meaning). (REQ-03, `WEB-015`, `BUG-002`)

**Ratios (WCAG 2, computed 9 December 2026 from the values above).** Needed: 4.5 for text, 3 for control edges,
focus rings and meaningful graphics.

| Pair | Light | Dark |
|---|---|---|
| `--ink` on `--panel` | 15.00 | 13.05 |
| `--ink` on `--bg` | 13.69 | 14.18 |
| `--muted` on `--panel` | 5.58 | 6.35 |
| `--muted` on `--bg` | 5.09 | 6.90 |
| `--sand` (links, focus) on `--panel` | 5.69 | 5.53 |
| `--sand` on `--bg` | 5.20 | 6.01 |
| `--on-sand` on `--sand` (pressed toggle, done button) | 6.07 | 6.01 |
| `--on-open` on `--open` (primary button) | 6.24 | 7.25 |
| `--open` text on `--panel` | 5.85 | 6.67 |
| `--limited-text` on `--panel` | 5.29 | 7.68 |
| `--limited-text` on `--bg` | 4.83 | 8.34 |
| `--gone` on `--panel` | 4.70 | 5.36 |
| `--danger` on `--panel` | 6.92 | 7.38 |
| `--on-danger` on `--danger` | 7.37 | 8.02 |
| `--edge` on `--panel` (control borders, switch track) | 3.93 | 4.39 |
| `--edge` on `--bg` | 3.59 | 4.77 |
| `--snack-ink` on `--snack-bg` | 11.63 | 11.63 |
| `--snack-action` on `--snack-bg` | 7.24 | 7.24 |
| `--on-wanted` on `--wanted` (star) | 7.38 | 7.38 |
| `--on-visited-badge` on `--visited-badge` (tick) | 15.99 | 15.99 |
| Pin glyph `--pin-ink` on art red `#e34948` | 3.95 | 3.95 |
| on old Britain `#6250d6` | 5.77 | 5.77 |
| on listed `#5b6770` | 5.80 | 5.80 |
| on nature `#008300` | 4.95 | 4.95 |
| on people `#eb6834` | 3.20 | 3.20 |
| on museums `#2a6fb0` | 5.25 | 5.25 |
| on plaques `#17449e` | 8.91 | 8.91 |
| Stronger contrast: `--ink` on `--panel` | 21.00 | 19.40 |
| `--muted` on `--panel` | 10.85 | 12.44 |
| `--sand` on `--panel` | 9.68 | 9.40 |
| `--edge` on `--panel` | 7.19 | 9.09 |
| `--limited-text` on `--panel` | 8.06 | 12.66 |

The pin glyph is a graphic with a 2 px white rim around it; its 3:1 minimum is met on every layer colour
(lowest 3.20). Layer is also told by glyph shape and access by ring or dash, never by colour alone.

D-UX-36 `tokens.json` holds the table above in machine form, and `contrastRatio` in `core/src/a11y/` (WCAG
relative luminance) checks every pair in all four themes (light, dark, light strong, dark strong): 4.5 for text,
3 for control edges and graphics (testing.md CU-A11Y-01). No third-party accessibility checker is added: the
usual one is MPL-licensed, which the brief forbids. (REQ-15)

```json
{ "version": 1,
  "themes": { "light": { "bg": "#eceeea", "panel": "#f7f8f5", "ink": "#1d2320" },
              "dark": { }, "light-strong": { }, "dark-strong": { } },
  "pairs": [ { "fg": "ink", "bg": "panel", "min": 4.5, "use": "body text" },
             { "fg": "on-sand", "bg": "sand", "min": 4.5, "use": "pressed toggle" },
             { "fg": "edge", "bg": "panel", "min": 3, "use": "control border" } ],
  "overImages": [ { "element": "photo-count", "reason": "white on a 55 percent black plate; worst case over white is 4.74" } ] }
```

`overImages` is the reviewed list that browser test BE-A11Y-03 needs for text that sits over a picture, with the
reason it is allowed: `photo-count` (white 12 px mono on `rgba(0,0,0,.55)`, 4.74:1 over white at worst), `viewer-credit`
(white on black), `map-attribution` and the map chips (text on a 90 percent opaque `--panel` plate, 12.4:1 or better), and
`cluster-count` (on its own `--panel` disc). Pin glyphs and photo arrows are graphics, not text.

**Type scale** (`rem` with `html { font-size: 16px * var(--text-scale) }`; px shown at scale 1). Sizes are never
set in px in components.

| Role | Face | Size / line | Weight |
|---|---|---|---|
| App title, welcome | Newsreader | 28 / 1.1, -0.01em | 600 |
| Page title (phone) | Newsreader | 22 / 1.15 | 600 |
| Place name (card H2) | Newsreader | 24 / 1.2 | 600 |
| Progress count | Newsreader | 20 / 1.2, tabular | 600 |
| Body | IBM Plex Sans | 15 / 1.5 | 400 |
| Body strong, buttons, row names | IBM Plex Sans | 15 / 1.3 | 500 |
| Small (hints, row second line, facts) | IBM Plex Sans | 13 / 1.45 | 400 |
| Caption (credits, attribution) | IBM Plex Sans | 12 / 1.4 | 400 |
| Section label (eyebrow, group heading) | IBM Plex Sans | 12 / 1.3, uppercase, +0.08em | 500 |
| Numbers, dates, grid refs, coordinates, counts | IBM Plex Mono | 12.5 / 1.4 | 400, 500 |
| Input text | IBM Plex Sans | 16 / 1.4 | 400 |

The web's 11 px labels and 11.5 px credit line are raised to 12 px: nothing in the app is under 12 px. Buttons
are 15 px (the web's were 14).

**Spacing and shape.** Page padding 16 px plus the safe-area inset; gaps 4, 6, 8, 10, 14, 16, 20, 24, 32;
hairlines `1px solid var(--rule)` between rows; control borders `1px solid var(--edge)` (2 px for a focused one);
radii 5 (buttons, inputs), 6 (panels), 8 (dialogs, the pick bar), 12 (sheet top), 999 (pills, switches).

**Fonts to bundle** (all SIL Open Font Licence 1.1; vendored under `mobile/app/assets/fonts/` with their licence
texts in `LICENSES/`; none loaded from the network, so the web's Google Fonts links go (`WEB-017`, REQ-13).
Files are the Fontsource woff2 builds, npm package versions checked with `npm view` on 9 December 2026).

| Face | Package and version | Files (bytes) |
|---|---|---|
| Newsreader, optical size and weight axes, normal | `@fontsource-variable/newsreader` 5.3.1 | `latin-opsz-normal` 132,000; `latin-ext-opsz-normal` 86,608 |
| IBM Plex Sans 400, 500, 600, normal | `@fontsource/ibm-plex-sans` 5.3.1 | latin 22,588, 24,184, 24,252; latin-ext 15,980, 16,456, 16,448 |
| IBM Plex Mono 400, 500, normal | `@fontsource/ibm-plex-mono` 5.3.2 | latin 14,648, 14,904; latin-ext 13,356, 13,400 |

Total 394,824 bytes (budget 420,000). Declared with `@font-face`, `font-display: swap`, the packages'
`unicode-range` lines, so Latin-extended files load only when a name needs them (Welsh names such as those with
w or y with a circumflex, which are outside Latin). No italics. The interface text itself stays inside the Latin
file (section 0, characters).

Tests:
- [core unit] every pair in `tokens.json` meets its minimum in all four themes (CU-A11Y-01)
- [app unit] `tokens.json` has every variable in all four themes, the generated CSS matches it, and no component CSS contains a hex colour
- [app unit] fonts: the twelve font files (six Latin, six Latin-extended) and the licence texts are present, total size under 420,000 bytes, no CSS refers to a network font address
- [component] PlacePin drawn at 20, 24 and 16 px has the rim, glyph and ring; the 48 px target is present
- [core unit] icon data: 18 glyphs used by the manifest exist in `core/src/icons.ts` and an unknown name falls back to the star (`WEB-062`)

## B. Accessibility (REQ-03, `WEB-015`)

| Area | Rule |
|---|---|
| Contrast | Section A: 4.5:1 for text, 3:1 for control edges, focus rings and meaningful graphics, in all four themes. "Stronger contrast" setting for bright sun. Nothing is told by colour alone: layer by glyph, access by ring or dash and by words in lists, visited by a tick, wanted by a star, errors by text and an icon. |
| Targets | At least 48 x 48 px for every control, including pins (a transparent 48 px target around a 20 px pin), switches (38 x 22 drawn, 48 px target), the slider thumb, close buttons and chips (drawn 36 px, target 48 px). Targets do not overlap except pins, which use the chooser. Rows are at least 56 px. |
| Names for screen readers | Every control has a visible text or an `aria-label` from the text file (`a11y` keys are the `*.label`, `*.sr` and `*_sr` keys). Icons have `aria-hidden`. Pins that are DOM markers are `role=button` named `map.pin_label` plus distance; pins drawn on canvas cannot be focused, and the **list is their equivalent**: the map is labelled `map.label_count_*` and the List button follows the top bar in the focus order. Clusters are `map.cluster_label_*`. My position is `map.you`. |
| Roles | Sheets: `role=dialog`, `aria-modal=true`, `aria-labelledby` the heading. Toggles: `aria-pressed`. Layer switches: `role=switch`, `aria-checked`. Access boxes: native checkboxes. Radios: native radio groups with a `fieldset` and `legend`. Combobox as `WEB-015`. Progress: `role=progressbar` with values. Live regions: counts (`polite`, settled), snackbars (`status`), nearby card (`polite`), errors (`alert`). |
| Focus order in sheets | On open, focus goes to the sheet's heading (`tabindex=-1`); the map behind is `inert` and hidden from readers while a modal sheet or screen is open. Order inside: heading, close button, then content top to bottom, then the footer actions. Tab and TalkBack swipes stay inside; Back closes. On close, focus returns to the control that opened it (the List button, the Filters button, the Menu button), or to the map for a pin or link. After a destructive confirm, focus goes to the item above. Dialogs: focus on the title, then the safe button first. |
| Choose on the map (pick mode) | One rule, in one place, for every screen that asks a person to move the map (review 7): while pick mode (`LAYER.PICK`) is open, every layer under it steps aside. It is hidden, still open with all it holds (the layer host), and it holds nothing `inert` and traps no focus (`useModalFocus`), so the map moves under the cross for a finger, a mouse, the keyboard (the map's arrow keys) and a screen reader. Focus goes to the bar's words, which say what to do; the map comes before them and the bar's buttons after them in the order. When pick mode closes the layers come back, the map is held again, and focus returns to the control that opened pick mode ("Choose on the map", "Change"), unless a question raised as it closed has taken it. A layer opened while pick mode is open is above it and is modal as usual. No screen hides itself for pick mode on its own. |
| Focus ring | 3 px `--sand`, 2 px offset, on `:focus-visible` (the web used 2 px). |
| Reduced motion | When the phone's "remove animations" or `prefers-reduced-motion` is on: sheets appear without sliding, map moves use `animate:false`, cluster zoom jumps, no shimmer, no switch slide, the Locate spinner becomes a static ring with the words "Finding your position". Nothing relies on motion to say something. |
| Large text | Everything is in `rem`. Layouts reflow, never clip, at 200 % (phone setting plus the in-app Text size): fixed heights are `min-height`, chips wrap, rows grow, sheets scroll, the bottom row of map buttons shows icons with labels hidden at 150 % and above (names stay for readers), and the top bar stays one line. Tested at font scale 2.0. |
| One-handed, outdoors, bright light | Everything used while walking is in the lower half of the screen (section 1); no control needs two fingers (the +/- buttons, handle buttons, photo arrows and slider steppers replace pinch, drag and swipe); the map controls have solid panel backgrounds and 1 px edges; the map is light in dark mode; "Stronger contrast" is one tap in Settings; text on the map is at least 12 px; Which way? uses large type (distance at 40 px) and a high-contrast arrow; snackbars with actions last 12 s so a glance away does not lose Undo. |
| Haptic and sound | A buzz or sound is never the only signal: the nearby card, the arrival line in Which way? and the notification itself carry the words. |
| Time | No action disappears in under 5 seconds; Undo lasts 12 seconds. |
| Forms | Visible labels; the error text is tied to its field (`aria-describedby`, `aria-invalid`) and focus moves to the first one on submit; required parts say so in words. |
| Language and direction | `lang="en-GB"`, left to right. |
| Gestures | Each gesture has a button equivalent (sheet drag, photo swipe, pinch, long-press is not used). |

Tests:
- [component] every interactive element in each sheet has an accessible name and a target of at least 48 px (checked from computed style)
- [component] BottomSheet moves focus to its heading, traps focus, makes the map inert, and returns focus on close
- [component] a layer open when pick mode opens lets go of the map and traps no focus until it closes, then holds the map again and gives focus back to the control that opened pick mode; one opened above pick mode stays modal (CT-MODAL-01, CU-NAV-20, CT-LOGL-12, CT-PLACE-03, CT-PICK-04)
- [browser e2e] pick mode from Log a visit (card, Which way?) and from Add a place's form: a real drag and the arrow keys move the map under the cross (BE-PICK-01..03); on the emulator a real swipe (EM-PICK-01)
- [component] MapView and PlaceRow expose the names and roles above; the map has the count label
- [browser e2e] Under `prefers-reduced-motion: reduce` no transition or animation runs on opening a sheet
- [browser e2e] At root font size 200 % on a 360 by 740 viewport there is no horizontal scroll on the map, list, card, Log a visit and Settings, and each screen's primary button is reachable
- [browser e2e] Keyboard only: Tab reaches every control in the Filters sheet in reading order; Escape closes
- [emulator] At system font scale 2.0 the map, List and card are usable (screenshots checked for clipping)

## C. Component inventory (REQ-15)

Vue single-file components under `mobile/app/components/` (pages under `mobile/app/pages/`). "Events" are the
component's emitted events with their payloads; components emit and never call stores except the page-level
ones (marked P). Names are in PascalCase; a test file sits beside each one.

| Component | Shows | Events raised |
|---|---|---|
| `MapView` | The map, pins, clusters, my position, start point, selected pin, attribution | `select-place(id)`, `select-cluster(bounds)`, `choose-place(ids[])`, `map-moved({center,zoom,bounds})`, `map-tapped`, `pick-moved({lat,lon})`, `follow-stopped` |
| `MapControls` | Zoom buttons, Filters, List, Locate, accuracy chip | `zoom-in`, `zoom-out`, `open-filters`, `open-list`, `locate` |
| `MapTopBar` | Menu button and the Places near field | `open-menu` |
| `MapPills` | The button to start and stop exploring, Offline chip, search chip, empty hint, "Overview map unavailable" (the loading pill is MapView's) | `stop-exploring`, `open-offline-info`, `clear-search`, `dismiss-overview`, `show-places` |
| `PlacePin` | A pin or mini pin drawn from layer, access, visited, wanted, count, size, selected | none (the map handles taps) |
| `ClusterBadge` | A cluster disc | none |
| `BottomSheet` | Handle, title, close, slot; snap states | `close`, `snap(state)` |
| `ConfirmDialog` | Title, body, two or three buttons | `confirm`, `cancel`, `third` |
| `SnackbarHost` | The queue of snackbars | `action(id)`, `dismiss(id)` |
| `WelcomeSheet` | S-01 Welcome | `done`, `open-privacy` |
| `StartScreen` | S-01 start and failure | `retry`, `reinstall` |
| `MenuSheet` | S-02 rows with summaries | `go(route)`, `close` |
| `FilterSheet` | S-05 | `close`, `reset` |
| `FilterToggles` | Highlights, hide visited, want to visit only | `change({key,value})` |
| `AccessChecks` | Four access tick boxes | `change({access,shown})` |
| `LayerGroups` | Accordion of groups of `LayerRow` plus All on/off and find | `toggle-layer(key,on)`, `all(on)`, `fold(group,open)` |
| `LayerRow` | Mini pin, name, description, count, switch | `toggle(key,on)` |
| `FromBar` | The field, `SuggestionList`, `DistanceCard` | `pick-start(point)` (a named point, or "mine"), `lookup(text)`, `clear`, `step(i)` |
| `SuggestionList` | Rows for my location, lookup results, local places | `choose(row)`, `lookup` |
| `DistanceCard` | Label, slider, steppers, clear | `step(i)`, `commit(i)`, `clear` |
| `ListSheet` | S-07 header, progress, search, scope, count line, list | `open-place(id)`, `near-me`, `share-gpx`, `search(text)`, `scope(value)`, `toggle-layer(key,on)`, `close` |
| `PlaceRow` | A row in any list | `open(id)` |
| `LayerHeading` | Sticky heading with its switch | `toggle(key,on)` |
| `NearChips` | The chip strip of layers in near mode | `toggle(key,on)` |
| `EmptyState` | An empty or error message with an optional button | `action` |
| `PlaceChooser` | "Which place?" rows | `open-place(id)`, `close` |
| `PlaceCard` | S-08 | `close`, `show-on-map(id)`, `open-log(id)`, `open-way(id)`, `open-photos(i)`, `visit(id,date)` (date empty to remove), `want(id,on)` |
| `PhotoCarousel` | The photo block, counter, arrows, placeholder | `open-viewer(i)`, `index(i)` |
| `CreditLine` | Photo credit with links | none |
| `FactsTable` | Facts in order | `copy-coordinates` |
| `CommunityStatus` | Recent visits lines | none |
| `ActionGrid` | The seven action buttons | forwards the card's events |
| `VisitButton` | Mark as visited, done state, change date | `mark`, `unmark`, `change-date(date)` |
| `PhotoViewer` | S-09 | `close`, `index(i)` |
| `WhichWayLayer` (P) | S-10 | `back`, `log`, `visit`, `show-on-map` |
| `BearingArrow` | The arrow or north-up rose | none |
| `YourPlacesPage` (P) | S-11 | `open-place(id)`, `show-on-map`, `share-gpx` |
| `LogVisitSheet` (P) | S-12 (a full-height layer) | `sent`, `saved`, `closed` |
| `OutcomePicker`, `ConditionPicker`, `NeedsPicker`, `GonePicker`, `AccessPicker`, `PositionPicker`, `DetailsPicker`, `NoteField`, `VisitDateRow`, `PositionCheck` | The parts of the form | `change(value)` each |
| `PickPositionBar` | S-12 pick mode bar | `use`, `use-mine`, `cancel` |
| `MyReportsPage` (P) | S-13 | `open-report(id)`, `send-now(id)`, `refresh`, `sign-in` |
| `ReportRow` | One report with status | `open(id)` |
| `ReportDetailPage` (P) | Report detail | `withdraw(id)`, `delete(id)`, `open-place(id)` |
| `SignInPage` (P) | S-14 | `done` |
| `SignInForm` | The states of the sign-in flow | `submit(email)`, `again`, `change`, `done` |
| `AccountPage` (P), `DeviceRow`, `DeleteAccountFlow` | S-15 | `sign-out`, `sign-out-device(id)`, `download`, `delete(code)` |
| `AlertsPage` (P) | S-16 | `start`, `stop`, `resume`, `mode(value)`, `setting(key,value)`, `reset` |
| `AlertStatusCard`, `ModeRadios`, `AlertLayerPicker`, `QuietHours`, `DisclosureScreen`, `NotifyExplainer`, `KilledHelp` | Parts of S-16 | `change`, `continue`, `cancel` |
| `NearbyCard` | S-17 | `open(id)`, `visited(id)`, `not-now(id)`, `dismiss` |
| `DataPage` (P) | S-19 | `check`, `update`, `mode(value)` |
| `GonePlaceRow` | A saved place that left the map, with Keep, Find it, Relink and the confirm question | `keep(id)`, `find(id)`, `relink(id)`, `confirm(id,yes)` |
| `InstallError` | The words for an install error code | `retry` |
| `SettingsPage` (P), `SettingRow`, `SegmentedControl`, `SwitchRow` | S-20 | `change({key,value})` |
| `AboutPage`, `CreditsPage`, `LicencesPage`, `PrivacyPage` (P) | S-21 | `open(route)` |
| `SuggestSourcePage` (P) | S-22 | `sent`, `closed` |
| `DeveloperPage` (P) | S-23 | `test`, `reset-places`, `copy-log` |
| `LocateExplainer` | The permission explainer and denied dialog | `allow`, `later`, `open-settings` |
| `OfflineInfoDialog` | `map.offline_title` dialog | `close` |
| `Icon` | A layer glyph or a UI icon by name | none |
| `Spinner` | Busy ring (static with reduced motion) | none |
| `AdSlot` | S-25: an advertisement as one link, or the placeholder (P) | none |

**Test ids that have no text key** (the rule is in section 0; these are the exceptions, constants in `testids.ts`):

| Test id | Element |
|---|---|
| `map-view`, `map-canvas` | the map and its drawing surface |
| `map-pin-<place id>`, `map-cluster` | a DOM pin, a cluster disc |
| `map-locate` | the Locate button (its name changes with state, so its id does not) |
| `near-slider` | the distance slider |
| `place-row-<place id>` | a list row |
| `layer-switch-<layer key>` | a layer switch |
| `sheet-handle`, `sheet-close` | a sheet's handle and close button |
| `card-photo`, `card-photo-count` | the card's photo and its counter |
| `bearing-arrow` | the Which way? arrow |
| `snackbar`, `dialog` | the current snackbar and dialog |
| `page-<route>`, `layer-<value>` | route pages and layer roots (section 1.4) |

Rows marked (P) are containers (pages and layers) and own the store calls: they read stores, give the component its props and turn its events into store
calls. Components under test therefore need no stores.

## D. Where the words live, and how tests refer to them (REQ-15)

| Item | Rule |
|---|---|
| File | `core/text/en-GB.json`: one flat object, `"area.name": "text"`; keys in this document are the keys in the file (a table header's prefix plus the first column). |
| Access | `core/src/text.ts` exports `t(key, params?)`, `tn(key, n, params?)` (picks `_one` or `_other`), `tParts(key, params)` (for bold values) and the type `TextKey`. A key that does not exist is a type error. |
| Params | `{name}` placeholders; a missing param throws in tests and prints nothing in production; `{Count}` is a capitalised count word. Numbers are formatted by the caller with `fmtNumber`. |
| Other readers | Go (embedded, for `page.*` and `mail.*`), the Android resources generator (for `notify.*`), the privacy notice (`core/text/privacy.en-GB.md`), and the tests. |
| Not in the file | Layer names, descriptions, attributions, place text and photo credits (data); server error messages (mapped to keys by `errorText`). |
| Tests refer by key | `getByRole('button', { name: t('card.visit.mark') })`. A test may not contain a literal string that exists in the file. |
| Text lint | A test over the whole file checks: no key unused by any component; no component uses a missing key; `_one` and `_other` come in pairs; placeholders in `_one` and `_other` match; no "!" and no emoji; only characters of the Latin file; sentence case (no word after the first capitalised except names, "OK" and "I", with its contractions "I'm", "I've", "I'll" and "I'd": review 9); the British-English word list (no "color", "center", "gray", "neighbor", "favorite", "organize"); the jargon list (no "geofence", "POI", "token", "sync", "backend", "API" and no "database" except in the legal phrase "database right", outside the Developer corner); and no string longer than 240 characters except the privacy notice and the disclosure. |

Tests:
- [app unit] text lint as above
- [app unit] `t` and `tn` fill params, pick plurals, throw on a missing param and `tParts` marks the bold value
- [core unit] fmtDate, fmtDistance, fmtBearing, fmtNumber and countWord against golden files (shared with Kotlin where marked in S-18)
- [app unit] every key used in a component exists and every key is used somewhere

## E. Web parity map: which control meets which row (REQ-04)

Rows marked MATCH or ADAPT in `web-parity.md` that concern the interface, with where this document meets them.

| WEB row | Where | | WEB row | Where |
|---|---|---|---|---|
| 010 groups and labels | S-05 `LayerGroups`, `filters.group.*` | | 060 pin look | S-03 table |
| 011 layer chip, count | S-05 `LayerRow`, `filters.layer_count*` | | 061 variants, badges | S-03 table |
| 012 group summary | S-05 group row | | 062 glyphs | Section A tests, `core/src/icons.ts` |
| 013 All on / All off | S-05 | | 063 clusters | S-03 table |
| 014 find a layer | S-05 | | 064 tiles | S-03 attribution, S-20 online detail |
| 015 defaults, remembered | S-05 `layersSeen` | | 070 photo block | S-08 |
| 016 layer off and Undo | S-07 headings, S-05 | | 071 credit line | S-08 |
| 017 data credit | S-08 `data`, S-21 credits | | 072 eyebrow, name | S-08 |
| 020 badge | S-05 badge rule | | 073 about and note | S-08 |
| 021 highlights only | S-05 | | 074 facts order | S-08 |
| 022 hide visited | S-05 | | 075 last seen | S-08 |
| 023 want to visit only | S-05 | | 076 directions, more info | S-08 |
| 024 access filter | S-05 (four values) | | 077 source row | S-08 |
| 025 predicate | core test in S-05 | | 078 actions | S-08 (order kept, three added) |
| 030 box and debounce | S-07 | | 079 corrections | S-08 note; replaced by S-12 |
| 031 fields | S-07 | | 080 dialog behaviour | Section 1.2 back table, S-08 |
| 032 bring into view | S-07 | | 090 move pin | S-12 pick mode |
| 033 clearing | S-07 | | 091 mark as gone | S-12 "It has gone" |
| 040 search bar | S-06 | | 092 notes | S-12 note |
| 041 geocoding | S-06 | | 093 share changes | Not in this version (server export) |
| 043 suggestions | S-06 | | 094 apply-corrections | server.md and api.md |
| 044 starting point | S-06 | | 100 GPX | S-07 `list.gpx` |
| 045 slider, steps | S-06 | | 110 `#id` links | S-03 deep links |
| 046 remembered | S-06 | | 120 phone layout | Section 1, S-03, S-07 |
| 047 clearing | S-06 | | web-parity section 14, wording | Section 0 voice rule; D tests |
| 048 own location | S-04, S-06 | | section 15, accessibility | Section B |
| 050 list modes | S-07 | | section 16, visual language | Section A |
| 051 row | S-07 | | section 18, phone additions | S-04, S-10, S-16, S-12, S-14 |
| 052, 053 grouping, near | S-07 | | section 19, bugs | cited where fixed (BUG-001 S-03, 005 S-07, 009 S-08, 011 S-05, 013 S-03, 014 S-06, 017 S-07, 018 S-05, 019 S-08, 024 S-05, 027 S-07, 028 S-07) |
| 054 cap | S-07 (virtualised, no cap) | | | |
| 055 empty states | S-07 exact words | | | |
| 056 progress | S-07 | | | |
| 058 footer credits | S-21 | | | |

## Appendix: words for server pages and mails

The Go server renders these from the same file (`page.*` and `mail.*`). The pages and their behaviour are api.md
section 16 and server.md's; the words below are the ones api.md already quotes, kept here so tests refer to them by
key. They follow the same voice rules. The owner-only review pages are written for one reader and their words are
server.md's.

| key | text |
|---|---|
| `mail.signin.subject` | Your Interesting Rocks sign-in link |
| `mail.signin.body` | Tap this link to sign in to Interesting Rocks:\n{link}\n\nOn any other device it asks for the code shown in the app.\n\nIt can be used once, within 15 minutes. If you didn't ask for this, ignore it. Never type in a code someone sends you. |
| `mail.name` | Interesting Rocks |
| `mail.fallback` | Or paste this address into your browser: |
| `mail.unasked` | If you did not ask for this, you can safely ignore this email. |
| `mail.footer.run` | Interesting Rocks is run by {operator}. |
| `mail.signin.preview` | Here is your sign-in link. It can be used once, within 15 minutes. |
| `mail.signin.heading` | Sign in to Interesting Rocks |
| `mail.signin.intro` | Tap the button below. On the phone you're signing in, it opens the app. Anywhere else, it asks for the code shown in the app on that phone. |
| `mail.signin.button` | Sign in |
| `mail.signin.lasts` | The link can be used once, within 15 minutes. |
| `mail.signin.unasked` | If you didn't ask for this, ignore this email. If someone sends you a code to type in, don't: it would let them into your account. |
| `mail.delete.subject` | Deleting your Interesting Rocks account |
| `mail.delete.preview` | Here is your code to delete your account. It works for 30 minutes. |
| `mail.delete.heading` | Delete your account |
| `mail.delete.intro` | To delete your account in the app, enter this code: |
| `mail.delete.link_intro` | Or open the deletion page in your browser and confirm there: |
| `mail.delete.button` | Open the deletion page |
| `mail.delete.lasts` | The code and the link work once, within 30 minutes. |
| `mail.delete.unasked` | If you did not ask for this, ignore this email: your account stays as it is. |
| `mail.delete.body` | To delete your Interesting Rocks account, enter this code in the app: {code}\nOr open this link and tap the button on the page: {link}\n\nBoth work for 30 minutes. If you did not ask for this, ignore this email: your account stays as it is. |
| `page.home.body` | This is the server behind the Interesting Rocks app. |
| `page.home.privacy` | Privacy notice |
| `page.home.delete` | Delete my account |
| `page.signin.title` | Sign in to Interesting Rocks |
| `page.signin.body` | This signs in the phone where you asked for the link. Look at the app on that phone: it's showing a 4-digit code. |
| `page.signin.code` | Code from your phone |
| `page.signin.button` | Sign in that phone |
| `page.signin.unasked` | Didn't ask to sign in? Close this page. If someone sent you a code, don't type it here: it would let them into your account. |
| `page.signin.no_code` | No code in the app? Open the email on that phone instead, or update the app and ask for a new link. |
| `page.signin.code_missing` | Type the code shown in the app. |
| `page.signin.code_wrong` | That code isn't right. Check the app and try again. |
| `page.signin.incomplete` | This link is incomplete. Ask for a new one in the app. |
| `page.signin.done` | Done. Your phone is signed in now, so you can go back to the app. |
| `page.signin.failed` | This link has expired or has already been used. Ask for a new one in the app. |
| `page.delete.title` | Delete your Interesting Rocks account |
| `page.delete.body` | This deletes your account at once, with your reports, photos, comments and places not yet accepted. The reports stop counting within a day. Accepted places and corrections stay, no longer linked to you. Backups and logs go within 14 days. |
| `page.delete.email` | Email address |
| `page.delete.send` | Send me a link |
| `page.delete.neutral` | If that address has an account, we have sent it a link. The link works for 30 minutes. |
| `page.delete.confirm_title` | Delete your account? |
| `page.delete.confirm_button` | Delete my account and data |
| `page.delete.done` | Your account and data have been deleted. |
| `page.delete.failed` | This link has expired or has already been used. Start again from the deletion page. |
| `page.privacy.title` | Privacy notice |
| `mail.review.subject` | Your Interesting Rocks review sign-in link |
| `mail.review.preview` | Here is your link to start reviewing. It works for 15 minutes. |
| `mail.review.heading` | Sign in to review reports |
| `mail.review.intro` | This link signs you in and opens the reviews. |
| `mail.review.button` | Start reviewing |
| `mail.review.lasts` | The link works for 15 minutes. |
| `mail.review.body` | To review reports, open this link in the browser you want to use:\n{link}\n\nThe link works for 15 minutes. If you did not ask for it, you can safely ignore this email. |
| `mail.notice.subject_one` | Interesting Rocks: 1 new item to review |
| `mail.notice.subject_other` | Interesting Rocks: {n} new items to review |
| `mail.notice.preview` | Something new is waiting on the review page. |
| `mail.notice.heading` | New things to review |
| `mail.notice.new` | New: {what}. |
| `mail.notice.total` | Waiting in total: {what}. |
| `mail.notice.items_one` | 1 item from a report |
| `mail.notice.items_other` | {n} items from reports |
| `mail.notice.suggestions_one` | 1 suggested data source |
| `mail.notice.suggestions_other` | {n} suggested data sources |
| `mail.notice.and` | {first} and {second} |
| `mail.notice.photos_one` | 1 photo |
| `mail.notice.photos_other` | {n} photos |
| `mail.notice.flags_one` | 1 reported photo |
| `mail.notice.flags_other` | {n} reported photos |
| `mail.notice.list` | {items} and {last} |
| `mail.notice.places_one` | 1 new place |
| `mail.notice.places_other` | {n} new places |
| `mail.notice.comments_one` | 1 comment |
| `mail.notice.comments_other` | {n} comments |
| `mail.notice.comment_flags_one` | 1 reported comment |
| `mail.notice.comment_flags_other` | {n} reported comments |
| `mail.notice.button` | Sign in and review |
| `mail.notice.lasts` | The button signs you in and works for 7 days. These emails come at most once an hour, and only when something new has come in. |
| `mail.storage.disk_subject` | Interesting Rocks: the server's disk is {percent}% full |
| `mail.storage.files_subject` | Interesting Rocks: the server's disk has used {percent}% of the files it can hold |
| `mail.storage.photos_subject` | Interesting Rocks: the space for photos is {percent}% full |
| `mail.storage.preview` | Storage is running low on the server. |
| `mail.storage.heading` | Storage is running low |
| `mail.storage.full_preview` | The server has run out of storage and is turning things away. |
| `mail.storage.full_heading` | Storage has run out |
| `mail.storage.disk` | The disk that holds {where} is {percent}% full, with {left} left. |
| `mail.storage.disk_next` | If it fills up, people won't be able to send reports, photos or comments, or save their lists to their account. |
| `mail.storage.disk_full` | Reports, photos, comments and saved lists are being turned away until there is more room. Everything already saved is safe. |
| `mail.storage.files` | The disk that holds {where} has used {percent}% of the files it can hold, with room for {left} more. |
| `mail.storage.files_next` | If it runs out, the server won't be able to save anything new, however much space is left. |
| `mail.storage.files_full` | The server may already be unable to save anything new, however much space is left. |
| `mail.storage.photos` | The space set aside for photos is {percent}% full, with {left} left. |
| `mail.storage.photos_next` | When it is full, nobody will be able to add a photo. To make it bigger, raise PHOTO_BUDGET_MB in the server's settings and restart. |
| `mail.storage.photos_full` | Nobody can add a photo now. To make more room, raise PHOTO_BUDGET_MB in the server's settings and restart. |
| `mail.storage.lasts` | You get this email at 80% full, at 90% and when space runs out. It repeats weekly from 80% and daily from 90%. |
| `mail.storage.unasked` | This email goes only to the people who run Interesting Rocks. |
| `mail.storage.test_subject` | Interesting Rocks: test of the storage alert |
| `mail.storage.test_preview` | This is only a test. |
| `mail.storage.test_heading` | Storage alerts are working |
| `mail.storage.test_intro` | This is a test: nothing is wrong. |
| `mail.notice.unasked` | This email goes only to the people who review Interesting Rocks. Please don't forward it: its button signs in as you. It gives counts only, and nothing from the reports themselves. |
| `page.review.title` | Review reports |
| `page.review.signin_title` | Sign in to review |
| `page.review.signin_body` | Enter the email address you review with. If it is allowed to review, we will email it a link. |
| `page.review.email` | Email address |
| `page.review.send` | Send me a link |
| `page.review.neutral` | If this address is allowed to review, we have sent it a link. |
| `page.review.session_open` | You're signed in. The reviews will open in a moment. |
| `page.review.session_go` | Go to the reviews |
| `page.review.session_failed` | That link has expired. Enter your email address and we'll send you a new one. |
| `page.review.expired` | This form has expired. Reload the review page and try again. |
| `page.review.empty` | Nothing is waiting for review. |
| `page.review.empty_here` | Nothing is waiting on this page. The numbers above show where something is. |
| `page.review.tab_count` | {tab} ({n}) |
| `page.review.here` | Waiting here: {what}. |
| `page.review.held` | {n} more are not shown yet. |
| `page.review.show` | Show |
| `page.review.all` | All kinds |
| `page.review.kind.position` | Moved pin |
| `page.review.kind.gone` | Gone |
| `page.review.kind.access` | Access |
| `page.review.kind.detail` | Wrong detail |
| `page.review.kind.note` | Note |
| `page.review.meta` | Visited {day} by {author}, {band}. Sent {created}. |
| `page.review.band.at` | at the place |
| `page.review.band.near` | near the place |
| `page.review.band.away` | away from the place |
| `page.review.band.unknown` | position not known |
| `page.review.move` | Says the pin should move {moved} m, from {from} to {to}. {method} |
| `page.review.method.gps` | The new spot is where the phone stood. |
| `page.review.method.map` | The new spot was chosen on the map. |
| `page.review.gone` | Says the place is gone. |
| `page.review.access` | Access: {value} |
| `page.review.access.open` | open to all |
| `page.review.access.limited` | open with conditions |
| `page.review.access.restricted` | not open to the public |
| `page.review.detail` | {field}: {text} |
| `page.review.field.name` | Name |
| `page.review.field.kind` | Kind |
| `page.review.field.year` | Year |
| `page.review.field.artist` | Artist |
| `page.review.field.description` | Description |
| `page.review.field.layer` | Layer |
| `page.review.field.position` | Position |
| `page.review.field.other` | Other |
| `page.review.place_ref` | Place id: {id}. |
| `page.review.place_ref_src` | Place id: {id}. Source: {src}. |
| `page.review.check.none` | This server has no copy of the places data, so the name and pin are as the phone sent them. |
| `page.review.check.unknown` | This place id is not in our data, so the name and pin are as the phone sent them. Check it before you accept. |
| `page.review.check.name` | The phone called it "{name}", which is not its name in our data. |
| `page.review.check.layer` | The phone put it under {layer}, but our data has it under {ours}. |
| `page.review.check.pos` | The phone showed the pin {distance} m {direction} of where our data has it. |
| `page.review.check.src` | The phone gave the source {src}, but our data has {ours}. |
| `page.review.agree` | {n} other people say the same. |
| `page.review.fix` | The phone was {distance} m {direction} of the pin, accurate to {accuracy} m. |
| `page.review.fix_at` | The phone was at the pin, accurate to {accuracy} m. |
| `page.review.fix_map` | Open on a map |
| `page.review.fixes_head` | Where phones were when people found it |
| `page.review.fixes_count` | Of the people who found it, {n} sent their position. Allowing for accuracy, {agree} of them stood within 30 m of the pin. |
| `page.review.fixes_middle` | Taken together, they centre on a spot {distance} m {direction} of the pin. |
| `page.review.fixes_middle_at` | Taken together, they centre on the pin. |
| `page.review.fixes_item` | {day}: {distance} m {direction} of the pin, accurate to {accuracy} m. |
| `page.review.fixes_item_at` | {day}: at the pin, accurate to {accuracy} m. |
| `page.review.fixes_more` | Only the newest {n} are listed. |
| `page.review.dir.n` | north |
| `page.review.dir.ne` | north-east |
| `page.review.dir.e` | east |
| `page.review.dir.se` | south-east |
| `page.review.dir.s` | south |
| `page.review.dir.sw` | south-west |
| `page.review.dir.w` | west |
| `page.review.dir.nw` | north-west |
| `page.review.flags` | The text contains: {flags} |
| `page.review.flag.url` | a web address |
| `page.review.flag.email` | an email address |
| `page.review.flag.phone` | a phone number |
| `page.review.name_change` | A name change here would change the place's id, so it is left out of the export. |
| `page.review.text` | Wording for the map |
| `page.review.accept` | Accept |
| `page.review.reject` | Reject |
| `page.review.publish` | Publish |
| `page.review.keep` | Keep private |
| `page.review.mute` | Mute this author |
| `page.review.live.shown` | People can already see this. |
| `page.review.live.waiting` | Only the sender can see this until you accept it. |
| `page.review.live.hidden` | Hidden after a report. People will see it again if you accept it. |
| `page.review.live.reports_one` | Reported once: {reasons}. |
| `page.review.live.reports_other` | Reported {n} times: {reasons}. |
| `page.review.visit.who` | Visited {day} by {author}. |
| `page.review.visit.who_band` | Visited {day} by {author}, {band}. |
| `page.review.visit.source.camera` | Taken with the camera in the app. |
| `page.review.visit.source.library` | Chosen from the phone's photos. |
| `page.review.visit.accept` | Accept |
| `page.review.visit.each` | Refuse something, or decide one at a time |
| `page.review.visit.map` | Accepting this changes the map, as described above. |
| `page.review.visit.some` | Saved, apart from something that had already been decided or has gone. That was left as it was. |
| `page.review.visit.none` | Nothing was changed. It had all been decided already, or has gone. |
| `page.review.unmute` | Unmute |
| `page.review.author` | Author handle |
| `page.review.next` | Next page |
| `page.review.signout` | Sign out |
| `page.review.saved` | Saved. |
| `page.review.undone` | Undone. The item is back in the list. |
| `page.review.error.not_found` | That item is no longer here. Its report may have been deleted. |
| `page.review.error.not_pending` | That item has already been decided, or its report was withdrawn, or its author was muted. |
| `page.review.error.bad_decision` | That choice does not apply to this kind of item. |
| `page.review.error.already_exported` | That decision is already in an exported corrections file, so it cannot be undone. |
| `page.review.error.bad_text` | The wording must be 1 to 200 characters for a detail and 1 to 500 for a note. |
| `page.review.error.ambiguous` | Two people's reports share that report number, and the form did not say which one was meant, so nothing was changed. Reload the list and decide again. |
| `page.review.recent` | Your recent decisions |
| `page.review.recent_body` | A decision can be undone until it is exported. |
| `page.review.recent_item` | {kind} at {place}: {decision} on {day}. |
| `page.review.decision.accepted` | accepted |
| `page.review.decision.rejected` | rejected |
| `page.review.decision.published` | published |
| `page.review.decision.kept` | kept private |
| `page.review.undo` | Undo |
| `page.review.to_suggestions` | Data source suggestions |
| `page.review.to_queue` | Reports waiting for review |
| `page.review.suggestions.title` | Data source suggestions |
| `page.review.suggestions.empty` | No suggestions with this status. |
| `page.review.suggestions.status.new` | New |
| `page.review.suggestions.status.seen` | Seen |
| `page.review.suggestions.status.accepted` | Accepted |
| `page.review.suggestions.status.declined` | Declined |
| `page.review.suggestions.status.done` | Done |
| `page.review.suggestions.meta` | Sent {day} by {author}. Status: {status}. |
| `page.review.suggestions.covers` | Covers: {covers} |
| `page.review.suggestions.url` | Address (not checked, not a link): {url} |
| `page.review.suggestions.layer` | Layer: {layer} |
| `page.review.suggestions.size` | Size: {size} |
| `page.review.suggestions.format` | Format: {format}. Licence: {licence}. |
| `page.review.suggestions.why` | Why: {why} |
| `page.review.suggestions.runs_it` | The sender runs this source. |
| `page.review.suggestions.contact` | The sender is happy to be emailed about it at {contact}. |
| `page.review.suggestions.no_contact` | The sender did not ask to be contacted. |
| `page.review.suggestions.gone` | The sender has deleted their account. |
| `page.review.suggestions.set.seen` | Mark seen |
| `page.review.suggestions.set.accepted` | Accept |
| `page.review.suggestions.set.declined` | Decline |
| `page.review.suggestions.set.done` | Mark done |
| `page.review.suggestions.error` | That suggestion is no longer here. |
| `page.review.photo.title` | Photos waiting for review |
| `page.review.photo.to_photos` | Photos |
| `page.review.photo.to_flags` | Reported photos |
| `page.review.photo.empty` | No photos are waiting. |
| `page.review.photo.meta` | Sent {created} by {author} for {place}, taken {day}, {source}. |
| `page.review.photo.source.camera` | with the camera in the app |
| `page.review.photo.source.library` | chosen from the phone |
| `page.review.photo.credit` | Credit: {credit} |
| `page.review.photo.visit` | Visit log: {outcome}. |
| `page.review.photo.no_visit` | It came without a visit log. |
| `page.review.photo.pos_phone` | Taken {distance} m {direction} of the pin, going by the phone's position (accurate to {accuracy} m). |
| `page.review.photo.pos_file` | Taken {distance} m {direction} of the pin, going by the position saved in the photo. |
| `page.review.photo.pos_none` | No position came with it. |
| `page.review.photo.check_head` | Before you accept |
| `page.review.photo.check_place` | It shows this place. |
| `page.review.photo.check_faces` | No one's face can be recognised, unless it is small and there by chance, and never a child's. |
| `page.review.photo.check_plates` | No number plate can be read. |
| `page.review.photo.check_private` | Its subject is not a home, a garden or a window. |
| `page.review.photo.check_content` | Nothing sexual, violent, hateful or unlawful, and no advertising. |
| `page.review.photo.check_copy` | It does not look copied: no watermark, print or screenshot. |
| `page.review.photo.check_abuse` | If it might show the abuse of a child, do not use it (it breaks the rules), keep no copy, and report it to the "Internet Watch Foundation". |
| `page.review.photo.accept` | Accept |
| `page.review.photo.reject` | Do not use |
| `page.review.photo.reason` | Why not |
| `page.review.photo.flag_meta` | Reported by {count} phones, most recently on {day}: {reasons}. |
| `page.review.photo.flag_note` | Note with a report: {note} |
| `page.review.photo.keep` | Keep it shown |
| `page.review.photo.take_down` | Take it down |
| `page.review.photo.hidden` | Hidden until you decide: three accounts reported it. |
| `page.review.photo.space` | Photo space: {used} MB of {budget} MB. |
| `page.review.photo.space_low` | Photo space is nearly full. New photos are refused at {budget} MB. |
| `page.review.photo.counts_one` | 1 photo waiting for review. |
| `page.review.photo.counts_other` | {n} photos waiting for review. |
| `page.review.photo.flag_counts_one` | 1 reported photo waiting for a decision. |
| `page.review.photo.flag_counts_other` | {n} reported photos waiting for a decision. |
| `page.review.photo.flag_empty` | No reported photos are waiting. |
| `page.review.photo.alt` | The photo sent for {place} |
| `page.review.photo.kind` | Photo |
| `page.review.photo.decision.kept` | kept shown |
| `page.review.photo.recent_body` | You can undo an accept or a keep for 24 hours. A photo you did not use or took down cannot be brought back: its files are gone. |
| `page.review.photo.undone` | Undone. |
| `page.review.photo.error.not_found` | That photo is no longer here. Its sender may have removed it or deleted their account. |
| `page.review.photo.error.not_pending` | That photo has already been decided, or its sender removed it. |
| `page.review.photo.error.bad_decision` | That choice does not apply to this photo. |
| `page.review.photo.error.bad_reason` | Choose why the photo is not used, then press the button again. |
| `page.review.photo.error.cannot_undo` | That decision can no longer be undone: only an accept or a keep can, for 24 hours. |
| `page.review.photo.no_reason` | Choose a reason |
| `page.review.photo.flag.person` | a person can be recognised |
| `page.review.photo.flag.offensive` | offensive or unpleasant |
| `page.review.photo.flag.unlawful` | may be unlawful |
| `page.review.photo.flag.private` | something private |
| `page.review.photo.flag.copy` | someone else's photo |
| `page.review.photo.flag.wrong_place` | not this place |
| `page.review.photo.flag.other` | something else |
| `page.review.photo.outcome.found` | found it |
| `page.review.photo.outcome.not_found` | did not find it |
| `page.review.photo.outcome.not_looked` | did not look for it |
| `page.review.place.tab` | New places |
| `page.review.place.title` | New places to check |
| `page.review.place.waiting` | Waiting |
| `page.review.place.accepted_tab` | Accepted |
| `page.review.place.empty` | No new places are waiting. |
| `page.review.place.counts` | {n} waiting to be checked. |
| `page.review.place.meta` | Seen {day}, sent {created} by {author}. |
| `page.review.place.history` | {author}: {accepted} accepted, {rejected} not accepted, {pending} waiting; {reports} reports; account {days} days old. |
| `page.review.place.layer` | Layer chosen: {layer} |
| `page.review.place.layer_unsure` | Layer: not sure |
| `page.review.place.pos_gps` | Where the phone stood, accurate to {accuracy} m: {lat}, {lon}. |
| `page.review.place.pos_map` | Chosen on the map: {lat}, {lon}. |
| `page.review.place.fix` | The phone was {distance} m {direction} of it, accurate to {accuracy} m. |
| `page.review.place.near_head` | On the map nearby, as the phone showed it (data {version}) |
| `page.review.place.near_row` | {name} ({layer}), {distance} m {direction} |
| `page.review.place.near_none` | The phone showed nothing on the map within 150 m. |
| `page.review.place.others_head` | Other places sent nearby |
| `page.review.place.others_row` | {name} ({layer}), {distance} m {direction}, {state}, from {author} |
| `page.review.place.note` | Note: {text} |
| `page.review.place.live.on_map` | Already on the map for everyone. |
| `page.review.place.live.goes` | Goes on the map for everyone with the next update, unless you refuse it. |
| `page.review.place.live.held` | Waits for you: this person has sent more than {n} places that aren't on the map yet and haven't been checked. |
| `page.review.place.held_account` | {author} has sent more than {max} places that aren't on the map yet: {n} of them wait for you before they go on it. |
| `page.review.places_held` | {n} new places wait for you, because their senders sent more than {max} each. |
| `page.review.place.live.waits` | Waits for you: sent under the old rules, or without a layer. |
| `page.review.place.note_first_rules` | Sent under the first rules, which said the note would not be published: write the description yourself. |
| `page.review.place.field_name` | Name |
| `page.review.place.field_layer` | Layer |
| `page.review.place.field_lat` | Latitude |
| `page.review.place.field_lon` | Longitude |
| `page.review.place.field_about` | Description for the map (the sender's note, which you can edit; leave it empty for no description) |
| `page.review.place.accept` | Accept |
| `page.review.place.reject` | Do not accept |
| `page.review.place.reason` | Reason |
| `page.review.place.take_down` | Take off the map |
| `page.review.place.undo` | Undo |
| `page.review.place.exported` | Accepted {day}; published in export {batch}. |
| `page.review.place.not_exported` | Accepted {day}; not exported yet. |
| `page.review.place.err_layer` | Choose a layer before accepting. |
| `page.review.place.err_far` | That position is more than 5 km from where it was sent. |
| `page.review.place.err_outside` | That position is outside the map's area. |
| `page.review.place.err_name` | The name must be 2 to 120 characters. |
| `page.review.place.err_undo` | This can no longer be undone. Take it off the map instead. |
| `page.review.place.err_gone` | That place is no longer here, or has already been decided. Its sender may have removed it. |
| `page.review.place.err_reason` | Choose a reason, then press the button again. |
| `page.review.place.err_about` | The description must be at most 1,000 characters, on one line. |
| `page.review.place.err_choice` | That choice does not apply to this place. |
| `page.review.place.undone` | Undone. The place is waiting again. |
| `page.review.place.no_reason` | Choose a reason |
| `page.review.place.accepted_empty` | No accepted places to show. |
| `page.review.place.released` | Its sender removed it from their list or deleted their account: nothing links it to anyone now. |
| `page.review.place.near_row_far` | {name} ({layer}), {distance} m away |
| `page.review.place.layer_none` | not sure |
| `page.review.place.state_pending` | waiting |
| `page.review.place.state_accepted` | accepted |
| `page.review.place.kind` | New place |
| `page.review.place.about` | Description: {text} |
| `page.review.data.tab` | Data changes |
| `page.review.data.title` | Data changes to check |
| `page.review.data.intro` | The weekly check of the sources held these changes back for you. Nothing here changes on the map until you say yes. |
| `page.review.data.empty` | Nothing is waiting for an answer. |
| `page.review.data.yes` | Yes |
| `page.review.data.no` | No |
| `page.review.data.change_yes` | Change to yes |
| `page.review.data.change_no` | Change to no |
| `page.review.data.all_yes` | Yes to all |
| `page.review.data.all_no` | No to all |
| `page.review.data.yes_changed` | Yes: the map takes the source's new details by tomorrow morning. |
| `page.review.data.yes_removed` | Yes: it comes off the map by tomorrow morning. |
| `page.review.data.yes_merged` | Yes: the map shows them as one place by tomorrow morning. |
| `page.review.data.yes_reidentified` | Yes: the map follows the source's new entry for it by tomorrow morning. |
| `page.review.data.yes_layer` | Yes: the whole layer is updated from the source by tomorrow morning. |
| `page.review.data.no_does` | No: the map keeps what it has, and we won't ask again unless the source offers something different. |
| `page.review.data.group_head` | {n} changes held back for the same reason |
| `page.review.data.group_yes` | Yes: all {n} go on the map by tomorrow morning. |
| `page.review.data.group_no` | No: the map keeps what it has for all of them, and we won't ask again unless the source offers something different. |
| `page.review.data.member_now` | {name}, now called {now} |
| `page.review.data.more` | and {n} more |
| `page.review.data.whole_layer` | The whole {layer} layer |
| `page.review.data.no_name` | A place with no name |
| `page.review.data.now_called` | Now called {name} |
| `page.review.data.suggestion` | Our suggestion: {suggestion} |
| `page.review.data.moved` | It has moved {m} m. |
| `page.review.data.moved_some` | It has moved. |
| `page.review.data.map` | See it on a map |
| `page.review.data.map_was` | Where it was |
| `page.review.data.map_now` | Where it is now |
| `page.review.data.source` | The source's page |
| `page.review.data.said_yes` | You said yes on {day}. |
| `page.review.data.said_no` | You said no on {day}. |
| `page.review.data.said_mixed` | You gave different answers to these. |
| `page.review.data.answered` | Answered ({n}) |
| `page.review.data.done_yes` | Saved: yes. It goes on the map by tomorrow morning. You can change your mind until the next check picks it up. |
| `page.review.data.done_no` | Saved: no. The map keeps what it has. You can change your mind until the next check picks it up. |
| `page.review.data.done_stale` | The list has changed since this page opened, so nothing was saved. Have another look and answer what is there now. |
| `page.review.data.done_error` | That didn't save. Please try again. |
| `page.review.comment.tab` | Comments |
| `page.review.comment.title` | Comments to check |
| `page.review.comment.waiting` | Waiting |
| `page.review.comment.reported_tab` | Reported |
| `page.review.comment.empty` | No comments are waiting. |
| `page.review.comment.flag_empty` | No reported comments are waiting. |
| `page.review.comment.counts_one` | 1 comment waiting for review. |
| `page.review.comment.counts_other` | {n} comments waiting for review. |
| `page.review.comment.flag_counts_one` | 1 reported comment waiting for a decision. |
| `page.review.comment.flag_counts_other` | {n} reported comments waiting for a decision. |
| `page.review.comment.meta` | Written {day}, sent {created} by {author}, on {place}. |
| `page.review.comment.credit` | Credit: {credit} |
| `page.review.comment.check_head` | Before you accept |
| `page.review.comment.check_place` | It is about this place. |
| `page.review.comment.check_people` | It gives no one's name, address or other personal details. |
| `page.review.comment.check_content` | Nothing rude, hateful, threatening, sexual or unlawful, and no advertising. |
| `page.review.comment.check_safe` | It does not urge anyone onto private land or into danger. |
| `page.review.comment.check_copy` | It does not look copied from a book or a website. |
| `page.review.comment.accept` | Accept |
| `page.review.comment.reject` | Do not use |
| `page.review.comment.reason` | Why not |
| `page.review.comment.no_reason` | Choose a reason |
| `page.review.comment.flag_meta` | Reported by {count} phones, most recently on {day}: {reasons}. |
| `page.review.comment.flag_note` | Note with a report: {note} |
| `page.review.comment.keep` | Keep it shown |
| `page.review.comment.take_down` | Take it down |
| `page.review.comment.hidden` | Hidden until you decide: three accounts reported it. |
| `page.review.comment.kind` | Comment |
| `page.review.comment.decision.kept` | kept shown |
| `page.review.comment.recent_body` | You can undo an accept, a keep or a decision not to use it for 24 hours, but not a take-down. |
| `page.review.comment.undone` | Undone. |
| `page.review.comment.error.not_found` | That comment is no longer here. Its writer may have removed it or deleted their account. |
| `page.review.comment.error.not_pending` | That comment has already been decided, or its writer removed it. |
| `page.review.comment.error.bad_decision` | That choice does not apply to this comment. |
| `page.review.comment.error.bad_reason` | Choose why the comment is not used, then press the button again. |
| `page.review.comment.error.cannot_undo` | That decision can no longer be undone: only the last 24 hours' decisions can, and never a take-down. |
| `page.review.comment.flag.offensive` | offensive or unpleasant |
| `page.review.comment.flag.private` | personal details |
| `page.review.comment.flag.spam` | advertising or spam |
| `page.review.comment.flag.misleading` | wrong or dangerous |
| `page.review.comment.flag.unlawful` | may be unlawful |
| `page.review.comment.flag.other` | something else |
| `page.rules.title` | Rules for photos, comments and places |
| `page.rules.own` | Send only photos you took yourself. |
| `page.rules.place` | Show the place: what it is, what state it is in, how to find it. |
| `page.rules.people` | Nobody should be recognisable unless they agreed, and never a child. |
| `page.rules.private` | Leave out number plates, the inside of homes and gardens, and anything else private. |
| `page.rules.content` | Nothing sexual, violent, hateful, threatening or unlawful, and no advertising. |
| `page.rules.name` | The name you are credited with follows the same rules. |
| `page.rules.enforce` | Photos that break these rules are not used, or are taken down when reported. Breaking the rules can stop you sending more. |
| `page.rules.report` | To report a photo, tap "Report this photo" under it, or write to {contact}. |
| `page.rules.places_head` | Places |
| `page.rules.places_seen` | Add only places you have seen yourself and that anyone can see from a public place. |
| `page.rules.places_private` | No homes, private gardens, or anything that would lead people onto private land. |
| `page.rules.places_copy` | Do not copy names or descriptions from other maps, books or websites. |
| `page.rules.places_enforce` | Places that break these rules are not added. Breaking the rules can stop you sending more. |
| `page.rules.places_report` | To say a place on the map is wrong or gone, open it and tap "Couldn't find it, or spotted a problem?". |
| `page.rules.comments_head` | Comments |
| `page.rules.comments_own` | Write only your own words, about the place: what it is like, how to find it, what to look out for. |
| `page.rules.comments_people` | Leave out names, addresses, phone numbers and anything else about other people. |
| `page.rules.comments_safe` | Do not urge anyone onto private land or into danger. |
| `page.rules.comments_content` | Nothing rude, hateful, threatening, sexual or unlawful, and no advertising. The name you are credited with follows the same rules. |
| `page.rules.comments_enforce` | Comments that break these rules are not used, or are taken down when reported. Breaking the rules can stop you sending more. |
| `page.rules.comments_report` | To report a comment, tap "Report this comment" under it, or write to {contact}. |
| `page.export.restricted_note` | No public access when reported. |
| `page.export.notes` | Everything our server holds about your account: your email address, your devices, the places you marked, what you sent, and the photos and comments you reported. A report, photo or place includes where it was made, unless you left it out. |
| `page.home.title` | Interesting Rocks |
| `page.place.near` | near {place} |
| `page.place.og_site` | One of {n} places on interesting-rocks.org, a free map and app. |
| `page.place.card_alt` | {name}, with a small map showing where it is. |
| `page.place.photo_alt` | {name}: photo by {credit} |
| `page.place.photo_credit` | Photo: {credit}, {licence} |
| `page.place.skip` | Skip to the content |
| `page.place.nav` | Main |
| `page.place.nav_map` | Map |
| `page.place.nav_credits` | Credits |
| `page.place.map` | See it on the map |
| `page.place.map_osm` | See where it is on OpenStreetMap |
| `page.place.only_app` | The map on this website shows only the best-known places. This one is in the app. |
| `page.place.map_alt` | A small map of Britain and Ireland, with a pin where the place is. |
| `page.place.geograph` | See a photo of it on Geograph |
| `page.place.geo_credit` | Photo: {title} by {name}, {licence}, via {site} |
| `page.place.geo_untitled` | untitled |
| `page.place.geo_text` | From the photo's description on Geograph |
| `page.place.society_credit` | Data © {society} |
| `page.place.what_head` | What is interesting-rocks.org? |
| `page.place.what_body` | Interesting Rocks is a free map of {n} places in Britain, from milestones and standing stones to holy wells and follies. The app shows what's near you, keeps a list of where you've been, and can buzz when you walk close to a place. |
| `page.place.get_apple` | Download on the App Store |
| `page.place.get_google` | Get it on Google Play |
| `page.place.missing_title` | We couldn't find that place |
| `page.place.missing_body` | It may have been taken off the map, or there may be a mistake in the link. |
| `page.place.missing_map` | Open the map |
| `page.place.busy_title` | This page isn't available just now |
| `page.place.busy_body` | Please try again in a few minutes. |
| `page.place.foot_nav` | More |
| `page.place.foot_credits` | Credits and licences |
| `page.place.foot_support` | Help and support |
| `page.place.foot_privacy` | Privacy |
| `page.visit.who` | {name} visited |
| `page.visit.visited` | Visited |
| `page.visit.og_site` | Shared from interesting-rocks.org, a free app and map of Britain's odd corners. |
| `page.visit.condition` | Condition: {condition} |
| `page.visit.place` | More about this place |
| `page.visit.what_head` | What's near you? |
| `page.visit.missing_title` | This visit isn't shared any more |
| `page.visit.missing_body` | The person who shared it may have taken it down, or there may be a mistake in the link. |
| `list.partial` | Showing the {n} places nearest the middle of the map. |
| `card.seen.osm_link` | see the map entry |

The visit words (decision I-90): `page.review.visit.*` are the one card of a visit on the review page. `who` (or
`who_band`, from a report, with where the phone was) heads it and says once who visited and when, so each thing on the
card leaves out its own line that says the same; a photo then says only how it was taken (`source.*`). `accept` (the
word the photo and comment pages already use) accepts everything on the card; there is no button that refuses it all,
since a refusal is told to the sender with its reason. `map` stands before the button when a part would change the
map; `each` folds away each thing's own form, where it can be refused with its real reason; `some` and `none` are the
notices when part or all of it had already been decided.

The photo words (REQ-22, photos.md): `mail.notice.photos_*` and `mail.notice.flags_*` are the two new kinds the review
notice counts, joined by `mail.notice.and` or, for three kinds, `mail.notice.list`; `page.review.photo.*` are the
"Photos" and "Reported photos" review pages; `page.rules.*` are the photo rules, served at `/rules` and shown by the
app from the same keys (About, and the links from the agreement and the report dialog). The reasons the reviewer
chooses from when a photo is not used are the app's own `photo.reason.*`, the words its sender reads ("It was not used
because {reason}."), which the server also copies and shows with a capital letter: one key, so the reviewer chooses
exactly what the sender will be told. `page.review.photo.flag.*` are the reasons of a report of a photo, shortened from
the app's `photo_flag.*`; `page.review.photo.outcome.*` fill `page.review.photo.visit`.

The words for new places (REQ-23, new-places.md sections 4.2 and 4.5): `mail.notice.places_*` is one more kind the
review notice counts, joined as the others; `page.review.place.*` are the "New places" review page (`tab` is the tab
on every review page, `waiting` and `accepted_tab` its two tabs, `exported` and `not_exported` the state of an
accepted one); `page.rules.places_*` are the part of the rules for places under `page.rules.places_head`, served at
`/rules` and shown by the app with the photo rules, whose title now names both. The reasons the reviewer chooses from
when a place is not accepted or is taken off the map are the app's own `place_mine.reason.*` (S-08), the words its
sender reads, as for photos: one key, so the reviewer chooses exactly what the sender will be told.

The words for comments (REQ-22 stage B, comments.md sections 4.2, 4.6 and 6): `mail.notice.comments_*` and
`mail.notice.comment_flags_*` are two more kinds the review notice counts, joined as the others; `page.review.comment.*`
are the "Comments" review page (`tab` is the tab on every review page while comments are on, `waiting` and
`reported_tab` its two tabs, `check_*` the checklist, `flag.*` the reasons of a report of a comment, shortened from the
app's `comment_flag.*`); its text flags reuse `page.review.flags` and `page.review.flag.*`, and Mute and Undo reuse
`page.review.mute` and `page.review.undo`. `page.rules.comments_*` are the part of the rules for comments under
`page.rules.comments_head`, served at `/rules` and shown by the app with the others, whose title now names all three.
The reasons the reviewer chooses from when a comment is not used are the app's own `comment.reason.*` (S-08), the words
its writer reads ("It was not used because {reason}."), as for photos and places: one key, so the reviewer chooses
exactly what the writer will be told.

The words for a shared visit (server.md section 18): `page.visit.*` are the page at `/visit/<key>`. `who` (or `visited`, for
somebody who gives no name) runs on into the place's name, which is the heading under it and the rest of the title; `og_site` ends
the description shown with the link. `condition` is a small line under the person's words, with the app's own `log.cond.*` in lower
case and then `log.needs.*` for each thing the visitor ticked. People are told `interesting-rocks.org`, not "Interesting Rocks", on this page and on a
place's page: a search for the name does not find the website yet (Edward, 28 December 2026).

The words for a place's page (server.md section 17): `page.place.*` are the page at `/place/<id>` that a shared link
opens, and the picture shown with the link on Facebook, WhatsApp and the like. The page's job is to bring people in, so
it says what the place is, where, and what Interesting Rocks is, in that order, and nothing else. `near` goes before a town
when the place's own record names none; `og_site` ends a short description; `card_alt` and `photo_alt` describe the
picture; `photo_credit` is drawn on it and stands under the photo on the page; `geo_credit` stands under a photo on Geograph, its title,
the licence and the site each a link, and `geo_text` over the photographer's description, as on the website's map; `society_credit` is the Milestone Society's credit on the picture; `only_app` is for places the website's
smaller map leaves out, which get `map_osm` instead of `map`; `busy_*` show while the places can't be read. The facts,
sources, access and the Milestone Society's data line are the app's own `card.fact.*`, `card.src.*`, `filters.access_*`,
`card.data` and `card.society.*`, which the server also copies, so the page and the card say the same.

Tests:
- [server] approve, delete and privacy pages and both mails use exactly these words (read from the shared file)
- [server] the sign-in page changes nothing on a GET and only its button approves (REQ-07)

## Section list of screens, for reviewers

S-01 start-up and first start; S-02 menu; S-03 map; S-04 location; S-05 layers and filters; S-06 places near;
S-07 list; S-08 place card; S-09 photo viewer; S-10 which way; S-11 your places; S-12 log a visit; S-13 my
reports; S-14 sign in; S-15 account and delete; S-16 nearby alerts; S-17 nearby card; S-18 notifications; S-19
data updates; S-20 settings; S-21 about, credits, licences, privacy; S-22 suggest a data source; S-23 developer
corner; S-24 dialogs, snackbars, errors, links; S-25 the advertisement slot; S-26 add a place; S-27 add a comment; S-28 update the app; S-29 share your visit.

## Tests

Every test named in this document, by level (section in brackets). Names are the names the test files use for their cases. "Core unit" runs in `core/`; "app unit" and "component" run in `mobile/` under Vitest; "server" is Go; "JVM" and "Robolectric" are the native plugin; "data build" is Node's runner; "browser e2e" is Playwright against the real server and the fixture database with the network switched off where stated; "emulator" is the `places-e2e` virtual device.

### core unit (33)

- the wide rule: 720 px of width and up is wide at any height, and each layer's shape on a wide and a narrow window [1.5]
- clusterDiameter and fmtCount give 30, 36, 42, 48 at 9, 99, 999, 1000 and "33k" at 33,135 [S-03]
- pinVariant returns the right class for each access, visited, wanted and count combination [S-03]
- isShown over the full table of layer, access, tier, visited, wishlist and near combinations (`WEB-025`) [S-05]
- filterBadge counts highlights, hide visited, wanted and unticked access values [S-05]
- layer find: "erratic" matches Interesting rocks through its description; group label matches [S-05]
- a layer missing from layersSeen takes defaultOn; others keep the saved choice [S-05]
- layer chip count uses done/total only when done is above zero [S-05]
- NEAR_STEPS has 14 steps and a saved index out of range falls back to 5 [S-06]
- fmtStep reads "1 mile", "10 miles", "1 kilometre", "10 kilometres" [S-06]
- haversine distance from a start point equals the web's value to the metre for ten fixture places [S-06]
- listMode picks wishlist, search, near, view in that order and the right count key [S-07]
- ordering: nearest to centre in view, alphabetical in search, by distance in near; no layer is starved [S-07]
- search matches every word in any order, folds accents, and covers the six fields only [S-07]
- progress counts shown places not gone, and visited among them [S-07]
- GPX golden file for in view, search, near and wishlist, XML-escaped, no control characters, moved pins at their new position [S-07]
- lastSeen: every branch of `WEB-075` including partial dates and the 2015 and 2016 edge in 2026 [S-08]
- sourceRefs builds the nine recognised sources, collapses repeats, hides leaking strings and rebuilds compact-layer links [S-08]
- licenceUrl maps CC BY, CC BY-SA with a port, CC0 and public domain, and leaves others unlinked [S-08]
- countWord gives "One" to "Ten" and digits above; communityLines builds each sentence from the api.md status record, including no find, find only, find then misses, misses only and may-be-gone [S-08]
- compact records rebuild their link, kind and source as the web does [S-08]
- bearing, distance and fmtBearing for ten fixed pairs of points [S-10]
- isArrived for exact and approximate places and for poor accuracy [S-10]
- reportDraftValid: outcome required; details need text of 1 to 200 characters; at most five details; note 1 to 500; gone only with not_found and band at; parts outside the outcome's matrix dropped [S-12]
- derivePresence bands for the cases in `core/fixtures/reports/presence-cases.json` and the sentence chosen for each band [S-12]
- reportSummary builds the one-line summary for each part combination [S-12]
- report golden fixtures `core/fixtures/reports/*.json` give the same JSON in TypeScript as the Go and Kotlin tests read [S-12]
- position proposals: under 5 m and over 50 km refused; 500 m and 5 km warn [S-12]
- reportStatus gives each status for every combination of local state, sign-in, server set and review states [S-13]
- alertsSetupState gives each of the thirteen states for the input combinations of alerts.md section 8.2 (owned by alerts.md); the words table here has one entry per state [S-16]
- every pair in `tokens.json` meets its minimum in all four themes (CU-A11Y-01) [A]
- icon data: 18 glyphs used by the manifest exist in `core/src/icons.ts` and an unknown name falls back to the star (`WEB-062`) [A]
- fmtDate, fmtDistance, fmtBearing, fmtNumber and countWord against golden files (shared with Kotlin where marked in S-18) [D]

### app unit (32)

- backAction table returns the right action for each of the seven rows [1]
- the layout store follows the window's size and turns and keeps what is open; a place is brought into the map beside a side panel [1.5]
- ROUTE and LAYER constants match this section and every screen is in exactly one [1]
- map view is saved on move end and restored; first start fits Great Britain [S-03]
- locate state machine moves between the six states on grant, deny, fix, drag and stop [S-04]
- a second refusal chooses the "Location is off" dialog, not the explainer [S-04]
- geocoder adapter calls the three postcodes.io paths in order and caches the last 20 results [S-06]
- no network call is made while typing; one call is made on Enter [S-06]
- marking visited and wanted writes the user database at once with a name, layer and position snapshot and survives a places update that drops the id [S-11]
- outbox: one id per report, a retry sends the same id, a second tap does nothing, 401 keeps the draft [S-12]
- saved draft reopens with every field and is discarded on Throw it away [S-12]
- withdraw posts once, marks withdrawn locally, and a repeat does nothing; delete removes only unsent reports and Undo restores for 12 s [S-13]
- sign-in store: every transition above, the per-wait number, and a stale wait cannot overwrite a new one [S-14]
- poll loop: 3 s interval, ignores a failed poll, stops at 15 minutes, re-reads on resume [S-14]
- errors map: `bad_email` to `err.bad_email`, `rate_limited` with `retryAfterS` to `err.rate_*`, `mail_failed` to `err.mail`, `link_invalid` to `err.link_bad`, no network to `err.offline` [S-14]
- deleting clears the local lists only when ticked, always signs out, and keeps the places database [S-15]
- start flow asks in order: disclosure, notifications, location, start, and stops cleanly at each refusal with the right line [S-16]
- settings are written to the plugin on change and read back on open [S-16]
- Mark visited from the card writes the visit and the suppression; Not now snoozes; a second alert replaces the card [S-17]
- generated Android strings equal the `notify.*` keys and alerts.md 6.3 (fails when out of date) [S-18]
- the update snackbar and dialog follow the choice and the connection: auto on unmetered, offer on metered, never automatic on "ask" [S-19]
- places update keeps visited, list and drafts; dropped ids appear under "No longer on the map" [S-19]
- each setting is saved, restored, and has a default; unknown saved keys are ignored [S-20]
- licences file contains only allowed licences; every bundled package appears in it [S-21]
- the draft is saved on leaving and restored [S-22]
- an empty server address turns off every server feature and a typed address is not overwritten by the build default [S-23]
- errorText maps every code in api.md's list and never returns a raw message [S-24]
- `tokens.json` has every variable in all four themes, the generated CSS matches it, and no component CSS contains a hex colour [A]
- fonts: the twelve font files (six Latin, six Latin-extended) and the licence texts are present, total size under 420,000 bytes, no CSS refers to a network font address [A]
- text lint as above [D]
- `t` and `tn` fill params, pick plurals, throw on a missing param and `tParts` marks the bold value [D]
- every key used in a component exists and every key is used somewhere [D]

### component (59)

- BottomSheet closes on handle swipe, scrim tap and close button with the same event [1]
- BottomSheet as side panel (map reachable), drawer and column (modal) on a wide window and back to a sheet; RoutePage and FullLayer as a column [1.5]
- StartScreen shows preparing text with the percentage and a progressbar role [S-01]
- WelcomeSheet shows once, stores `welcomeSeen`, and the link opens the privacy page [S-01]
- MenuSheet shows the right subtitle for each alerts state and the waiting-report count [S-02]
- MenuSheet row for a signed-out person reads "Sign in" and for a signed-in one shows the address [S-02]
- PlacePin renders limited ring, gone dashes, both badges, and a 48 px target [S-03]
- MapControls shows the Filters badge, the List count and the right aria-labels [S-03]
- PlaceChooser lists nearest first, up to 8 [S-03]
- LocateButton shows the right accessible name and chip for each state [S-04]
- FilterSheet shows the badge number, disables All on / All off correctly, forces matching groups open, keeps the saved open state [S-05]
- FilterSheet access tick boxes include "Access not recorded" and the unticked count feeds the badge [S-05]
- FromBar shows My location first, local rows from 3 characters, a lookup row with its note, and disables lookup offline [S-06]
- DistanceCard shows the label for one mile, many miles and kilometres, and the slider's valuetext [S-06]
- FromBar does not draw the distance card while pick mode is open, and draws it again after [S-06]
- ListSheet shows each of the five empty messages for its mode [S-07]
- ListSheet shows the hidden-by-filters line with the right plural and the Search everything link [S-07]
- PlaceRow accessible name includes the layer, the access text and the visited date [S-07]
- PlaceCard shows facts in order, hides empty rows, shows the offline placeholder with the credit, and the filter-hidden line [S-08]
- VisitButton marks today, shows the date, removes with Undo, and changes the date through the picker [S-08]
- CommunityStatus shows each sentence, the checked line and the offline line, and nothing when no server is set [S-08]
- PhotoViewer shows the credit with its links, wraps between photos, and clamps zoom to 1 to 4 [S-09]
- BearingArrow rotates by bearing minus heading and falls back to north-up [S-10]
- YourPlaces shows both tabs with counts, the right empty message and the kept-where line for signed out, signed in and waiting [S-11]
- LogVisitSheet shows exactly the rows of the matrix for each outcome and clears the rest with `log.cleared` [S-12]
- LogVisitSheet shows the right button word and hint for signed in, signed out, offline and no server [S-12]
- LogVisitSheet shows the art glosses on goldsworthy and land art and the default glosses elsewhere [S-12]
- LogVisitSheet disables It has gone away from the place and shows gone.locked [S-12]
- LogVisitSheet shows the public warning only when a note, position or detail is present [S-12]
- PickPositionBar shows the live distance and the warnings at 500 m and 5 km [S-12]
- ReportRow and MyReports show both groups, the banner when signed out, the explanation line and Send now only when online [S-13]
- ReportDetail shows each part's review state and the right button for each status [S-13]
- SignInForm shows each state's words, disables the field while sending and shows the 30-second countdown on `again` [S-14]
- SignInForm never contains the words "account found" or "no account" [S-14]
- AccountPage lists this phone first, other devices with a sign-out button, an unnamed device as `device_unnamed`, and the signed-out prompt when signed out [S-15]
- DeleteAccountFlow goes explanation, code, final dialog; shows the offline, wrong-code and rate messages [S-15]
- AlertsPage shows the right card text and button for every state and every paused reason [S-16]
- AlertsPage shows each warning, the units-aware hints and `silenced` under the style radios [S-16]
- AlertLayerPicker starts with the dense layers off and the 13 defaults on [S-16]
- DisclosureScreen contains the data, "closed or the screen is off", Continue and Not now; the while-open variant leaves out the background words [S-16]
- NearbyCard shows one place with and without a photo (the credit always with the photo), several places with up to five lines, and each button's event [S-17]
- the card never shows a picture without its credit [S-17]
- DataPage shows the text for each state of the updater, the progress bar, the size, and the two choices [S-19]
- InstallError maps every InstallErrorCode to one of the `failed_*` strings [S-19]
- GonePlaceRow shows Keep, Find it and Relink, and the confirm question for an uncertain link [S-19]
- SettingsPage shows the segmented controls, switches and rows with the right summaries [S-20]
- CreditsPage lists every layer with its attribution whether on or off, plus the photo, map and search credits [S-21]
- About shows the version row and opens the developer corner after seven taps [S-21]
- SuggestForm requires name and what it covers, counts the 500-character box, defaults contact off and explains a missing sign-in, connection or server [S-22]
- DeveloperPage validates addresses for release and debug builds [S-23]
- Snackbar queues, uses 12 s with an action, stays longer for a long text, and announces politely [S-24]
- ConfirmDialog puts focus on the title, cancels on Back and returns focus [S-24]
- PlacePin drawn at 20, 24 and 16 px has the rim, glyph and ring; the 48 px target is present [A]
- every interactive element in each sheet has an accessible name and a target of at least 48 px (checked from computed style) [B]
- BottomSheet moves focus to its heading, traps focus, makes the map inert, and returns focus on close [B]
- MapView and PlaceRow expose the names and roles above; the map has the count label [B]
- the agreement: "I agree" records the version and the time, "Not now" makes nothing, a raised version asks again (CT-PLACE-01) [S-26]
- pick mode for a new place: Use my position needs 50 m; outside the box refused (CT-PLACE-02) [S-26]
- the form: the nearby list and "This is the one"; the open layers and "I am not sure", the closed line; the name and note rules; the fix tick only by hand (CT-PLACE-03) [S-26]
- the Menu row and the list's line hidden while `features.places` is absent (CT-PLACE-06) [S-26]
- the card's comments: others' with byline and the licence line linked to the deed, Report only on others', own ones in each state with Remove, the offline, loading, failed and none lines; no section while `features.comments` is absent (CT-COMMENT-03) [S-08]
- Report this comment: six reasons, the note, the hide tick, the offline line, the contact (CT-COMMENT-04) [S-09]
- My reports' Comments tab; Settings' hidden row; Account's name row; About's rules row while only comments are on (CT-COMMENT-05) [S-13]
- the agreement for comments: the name filled in or asked, "I agree" records the version, the time and the name, "Not now" makes nothing, a raised version asks again (CT-COMMENT-01) [S-27]
- Add a comment: the counter, 2 to 500, the public line with the name, discard asked only with text, Send saves and scrolls to the comment (CT-COMMENT-02) [S-27]

### browser e2e (39)

- At 1024 by 768, 768 by 1024 and 1366 by 1024 the sheets are panels beside a usable map, the menu a drawer, Welcome and Settings columns; a card survives wide to narrow and back; the phone at 390 by 844 is unchanged [1.5]
- Back closes card, then list, then leaves the map in background (the minimise call is seen) [1]
- "Suggest a data source" is found only under Settings, About and nowhere on the map or the Menu [1]
- First start with the network off shows the map, pins and the Welcome sheet and asks for no permission [S-01]
- Pins and clusters are drawn from the fixture database with the network off [S-03]
- Tap on a cluster zooms; tap on a pin opens its card; overlapping pins open the chooser [S-03]
- Attribution is visible and opens Credits [S-03]
- Opening `#<id>` of a place on a layer that is off shows its card and does not change saved layers [S-03]
- With an injected position and the network off, Locate shows the dot, centres, follows, and stops on drag [S-04]
- Permission denied shows the dialog and no console error (`BUG-008`) [S-04]
- Each filter changes the pins and the list; reload keeps layers, highlights, hide visited and access, but not want to visit only [S-05]
- Layer off from the list shows Undo for 12 s and Undo restores it [S-05]
- Places near "PR3 2NX" shows "Within 10 miles of PR3 2NX"; reload restores it; My location is not restored [S-06]
- With the network off, My location with an injected position gives a nearest-first list [S-06]
- Search "angel north" finds the Angel of the North; clearing keeps the map where it is [S-07]
- Layer heading switch turns a layer off and Undo brings it back [S-07]
- Share GPX file with the network off produces a file whose rows equal the list [S-07]
- Card opens from a pin, a list row and a link; Back closes it; photo credit matches `Photo: .+(CC|Public domain)` [S-08]
- Mark as visited and Want to visit work signed out with the network off and survive a reload [S-08]
- Pinch is not needed: the buttons zoom and move between photos [S-09]
- With the network off and an injected position, Which way? shows 420 yd north-east for the fixture place, then "You are here." after the position moves onto it [S-10]
- Visited and wishlist survive a reload; "Show on the map" turns on want to visit only and it is not saved [S-11]
- Log a visit offline, signed in: saved, then sent once when the network returns, no duplicate after a dropped answer [S-12]
- Log a visit signed out: saved, sign-in dialog, report sent after signing in [S-12]
- Sent report moves from Waiting to Sent; withdraw shows the dialog, then "Withdrawn" [S-13]
- Whole flow with captured mail: ask, link opened on a second page and the code typed there, the first page signs in; a stranger's request opened by the owner of the address signs nobody in; second ask with another address withdraws the first; expired link shows `signin.expired` [S-14]
- Offline shows `signin.err.offline` and keeps the typed address [S-14]
- Download my data offers a file with the account's reports; Delete my account with the code from captured mail signs out [S-15]
- With the fake plugin: Start exploring runs the permission path, shows Exploring, Stop turns it off; a paused plugin shows the right line and Carry on exploring [S-16]
- With the fake plugin and injected positions, walking toward a place shows the card once and not again for that place [S-17]
- Update with a newer fixture manifest: snackbar, new count; corrupt download shows `data.failed_hash` and the old places still work; offline check shows `data.offline`; a too-new manifest shows `data.incompatible` [S-19]
- Switching to kilometres changes the list tags and the slider labels; Online map detail off removes the tile layer [S-20]
- Credits opens from the attribution strip; the privacy notice mentions postcodes.io, OpenStreetMap and Wikimedia Commons [S-21]
- Reach the form through Settings, About only; send it signed in against the test server [S-22]
- Developer corner appears after seven taps and the test button reaches the test server [S-23]
- No visible text contains "Failed to fetch", "undefined" or "[object" in any offline flow [S-24]
- Under `prefers-reduced-motion: reduce` no transition or animation runs on opening a sheet [B]
- At root font size 200 % on a 360 by 740 viewport there is no horizontal scroll on the map, list, card, Log a visit and Settings, and each screen's primary button is reachable [B]
- Keyboard only: Tab reaches every control in the Filters sheet in reading order; Escape closes [B]

### emulator (11)

- Fresh install starts, shows the Welcome sheet and the pins (REQ-02) [S-01]
- Map shows pins on the full database after first start [S-03]
- Locate with a mock position shows the dot and distances [S-04]
- Places near My location with a mock position lists the nearest place first [S-06]
- Opening a place from a link shows its card [S-08]
- Which way? with mock positions shows a falling distance [S-10]
- Log a visit with a mock position at the place records presence band `at` [S-12]
- Start exploring on a fresh install shows the disclosure, then the notification, then the location prompt, and the ongoing notification appears with a Stop button [S-16]
- Injected positions raise a notification whose title and text are read back; Mark visited records the visit and shows "Marked visited" [S-18]
- Update from the bundled snapshot to a served newer one [S-19]
- At system font scale 2.0 the map, List and card are usable (screenshots checked for clipping) [B]

### JVM (3)

- settings mapping: nearness to radii, style to channel, quiet hours to a suppression window (alerts.md owns) [S-16]
- `phrase.*` rounding and "right here" under 15 m match `core/fixtures/format/distance.json`; all eight compass words [S-18]
- notification text builder: single, approximate, wanted, several (five lines, "+N more"), status with each text, paused with each reason, problems [S-18]

### Robolectric (2)

- notification shows the title, text, credit summary and three actions with the right labels; the lock-screen public version [S-18]
- grouped notification has at most five lines and one action [S-18]

### data build (3)

- counts per layer and filter agree with a brute-force filter of the source files [S-05]
- list queries return the same rows as a brute-force filter for ten random view boxes [S-07]
- every layer in the manifest has an attribution, a licence line and a fetch date [S-21]

### server (6)

- report list returns per-part review and withdrawn state for the signed-in person only [S-13]
- sign-in answers are identical for known and unknown addresses; rate limits give a retry delay the client maps to `err.rate_*` (api.md owns) [S-14]
- export contains the person's account, devices, reports and lists and nothing from anyone else [S-15]
- suggestion is stored with the account; a second one within the rate limit is refused politely [S-22]
- approve, delete and privacy pages and both mails use exactly these words (read from the shared file) [Appendix]
- the sign-in page changes nothing on a GET and only its button approves (REQ-07) [Appendix]

Total: 180 named tests.

## What this section needs from the others

Each item is a contract owned by the named section. This document was written against api.md, data.md, alerts.md,
architecture.md, server.md and testing.md as they stand and follows them (outcome codes, needs codes, detail
fields, presence bands, the status record, the setup states, the notification words, the update states); what is
listed here is what it still asks for.

**data.md**

1. Queries, fast on 119,573 places: the places in a map box and filter set; counts per layer and for the whole
   filter set (the Filters footer; layer counts as "done/total"); the progress pair (shown places not gone, and
   those visited); search by words with accents folded over name, place, artist, author, group and kind, with a
   scope of "shown" or "everything" and the number hidden by filters; rows by distance from a point within a
   radius; the full match set for GPX; rows for an explicit list of ids (the alert-places list).
2. Place fields as `WEB-004` with `access` `unknown` preserved, `id` never null, artist text tidied and `src`
   cleaned at build; the manifest's layer fields readable at run time (name, description, colour, glyph, family,
   `defaultOn`, kinds, attribution, licence, fetched).
3. Update events and states for S-19 (the `Idle` to `Failed` machine, progress with phase, bytes, size and the
   `InstallErrorCode`), the first-run install progress, `data.autoDownload` of `unmetered` or `ask`, and the
   reconcile summary and orphan operations (Keep, Find it, Relink, confirm).
4. A settings namespace `ui.*` for this document's settings (units, theme, contrast, text size, online map detail,
   welcome seen, saved map view, layers seen, filters, open groups, near step and start point).

**api.md**

1. The list of `reason` codes that can come with a 422 `invalid` (at least `part_not_allowed`, `move_too_small`,
   `move_too_far`, `presence_inconsistent`, `report_version_unsupported`) so `errorText` can word each.
2. Nothing else: the report, status, sign-in, devices, export, deletion and suggestion shapes are used as written.

**server.md**

1. The pages and mails use the words of the Appendix from `core/text/en-GB.json`; the privacy page uses
   `core/text/privacy.en-GB.md`.
2. The owner configuration that fills the privacy notice (`OWNER_NAME`, `OWNER_CONTACT_EMAIL`, the mail provider's
   name, the deletion page address, log retention days) shared with the app's build.

**alerts.md**

1. `strings.xml` entries and the Kotlin text templates are generated from the `notify.*` keys of `core/text/en-GB.json`
   (the words are alerts.md 6.3, unchanged), and the fixtures `core/fixtures/format/distance.json` cover both
   `fmtDistance` and the `phrase.*` rules.
2. The one `AlertModel` feeds the notification and the in-app card; `alertShown`, `getDiagnostics`, `clearHistory`
   and `configure` are used as written; the setup state function is the source of the S-16 states.
3. Accent colour `#a5442b` (S-16).

**architecture.md**

1. The back-stack of section 1.2 and the `ROUTE.*` and `LAYER.*` constants of section 1.4 in `lib/routes.ts` and
   `lib/layers.ts`.
2. The map component meets S-03: light base in both themes, a plain `--map-bg` when the overview is missing, bottom
   padding equal to the open sheet's height so a lifted pin stays visible, 48 px pin targets, overlap detection for
   the chooser, a selected pin always drawn, view saved and restored, an attribution strip that is a button,
   `animate:false` under reduced motion, bitmap pins from `core/src/icons.ts` data and the rules of S-03.
3. Adapters: geocoder (explicit trigger only, 20-result memory), share, haptics, wake lock (optional), clipboard,
   `geo:` link opener, browser opener, native date input, and `window.__IR_TEST__` to shorten the sign-in poll, the
   snackbar times and the data check interval.
4. `core/src/text.ts`, `core/src/format.ts`, `core/src/icons.ts`, `core/src/a11y/`, `tokens.json` with
   `scripts/app/gen-tokens.mjs`, the vendored fonts, `scripts/app/gen-native-text.mjs`, `testids.ts` generation and
   the text lint wired into `make verify`.

**testing.md**

1. A browser baseline viewport of 360 by 740 with insets simulated, a 200 percent root font run, a reduced-motion
   run and the emulator run at font scale 2.0 with screenshots kept.
2. The fixture database contains at least one place of each access value, one with no photo, one with four photos,
   an approximate one, a compact-layer one, a place with a Welsh name and a place whose id is later dropped.
3. `BE-A11Y-03` reads the `overImages` list of `tokens.json`; no third-party accessibility checker is used (MPL).

## Objections to the brief

1. **"The two dark-mode contrast failures" understates the problem.** Computed ratios (section A) show more failures in the carried-over tokens: amber text on the panel 3.49:1, "gone" grey text 3.02:1 (light) and 4.13:1 (dark), and control borders at 1.36:1 against a 3:1 minimum. All are fixed in the tokens; the brief's two are fixed as it asks. Evidence: `web-parity.md` section 15 and the table in section A.
2. **Canvas pins cannot be read by a screen reader.** Brief E draws DOM markers up to a few hundred and canvas beyond. A canvas pin has no focus and no name. This design treats the list as the equivalent and labels the map with the count, which meets the requirement, but it would be better if the 50 pins nearest the map centre stayed DOM markers at every zoom. Designed to the brief regardless.
3. **Notification buttons.** The brief lists three notification buttons (Mark visited, Directions, Not now) where the research proposed two. Designed to the brief (and alerts.md); the single-place notification and card use all three.

No decision of the brief makes a requirement impossible.

## Open issues

Each with the default taken.

| # | Issue | Default taken |
|---|---|---|
| 1 | Should the text search and Places near be one field? The web has two; a single field would be easier to find outdoors. | Two, as the web (`WEB-030`, `WEB-040`); the text search lives in the list. |
| 2 | `unknown` access has no pin treatment, though `BUG-001` suggests one. | None on the map; a label everywhere else (S-03). |
| 3 | Should a community "found" date feed "Last seen" on the card? | No: "Last seen" keeps the web's evidence (`WEB-075`); the community line is separate. |
| 4 | Update choice "Never" for places data. | Not offered: data.md has only `unmetered` and `ask`; a person who never wants downloads picks "Ask me first" and ignores the offer. |
| 5 | Does the Android WebView follow the phone's font scale? | Everything is in `rem`; an in-app Text size setting is added; the emulator test at scale 2.0 decides whether the setting is needed. |
| 6 | Which layers use the "weathering" condition glosses? | Goldsworthy and land art only; others use the default glosses. |
| 7 | Owner name, contact address, mail sender and log retention for the privacy notice. | Placeholders `{owner}`, `{contact}`, `{mailer}`, `{log_days}` read from build configuration; listed in the handover as owner-supplied (REQ-17). |
| 8 | Whether the hand-off sentences for "It needs attention" (council, 101, 999) are right for each layer. | The four short sentences in S-12; no names of bodies beyond the local council. |
| 9 | Accuracy is shown in metres even in Miles mode. | Yes: GPS accuracy is quoted in metres. |
| 10 | Status of "restricted" access in the exported corrections. | The UI offers it; the mapping to `limited` plus a note is api.md and server.md's (reporting research default). |
| 11 | Snackbar position over sheets. | Above the open sheet's footer or the bottom row, via `--bottom-clear`. |
| 12 | A local-name gazetteer for offline town search. | None (S-06). |
| 13 | Resend timing for the sign-in link. | The button appears after 30 seconds, matching the server's refill; the server's limits still apply. |
| 14 | Whether "Which way?" asks the phone to keep the screen on. | Yes where the WebView supports it, with no permission. |
| 15 | Whether to remember the list's last mode. | No: it opens in "in view" unless a search, start point or want-to-visit is active. |

## Not in this version

- Photo uploads, photos kept on the phone, and report photos (requirement 7).
- Importing visits or lists from the website, and the web's "Share changes" file (the server's export replaces it). Brief: not in this version.
- Private moved pins and private notes kept only on the phone (replaced by reports).
- Offline town and postcode search; offline OpenStreetMap tiles; offline area packs.
- An always-on alert mode, geofences, and any server push (brief G).
- iPhone screens and iOS-specific patterns.
- Languages other than British English; right-to-left layouts.
- Map rotation and a compass-mode map (the Which way? screen is the compass).
- Long-press on the map to start a search from that spot.
- Comments, names or any public view of other people's reports.
- An in-app help centre or tour beyond the Welcome sheet and the alert help page.
- Sound settings beyond Buzz, Buzz and sound, and Quiet; custom vibration patterns.
- Home-screen widgets and app shortcuts.

## As built (milestone 1)

Recorded after milestone 1 was built. Where this list and the sections above disagree, this list says what
the app does; the sections above are kept as designed.

**Text and tokens.**
- The text helpers are `core/src/text/text.ts` and `core/src/format/format.ts` behind their `index.ts`, not
  `core/src/text.ts` and `format.ts`.
- The formatting words (units, the eight compass words, One to Ten, month names, date patterns) are `fmt.*`
  keys listed in `core/text/format-words.md`; `scripts/app/extract-text.mjs` reads this file after ux.md.
- `gen-tokens.mjs` writes plain `mobile/app/assets/tokens.css` (every theme block sets every colour token), not
  `_tokens.scss`. It adds a rule so stronger contrast on a dark phone with no `data-theme` stays dark.
- The `_one`/`_other` rule allows one extra value (the count) in `_other`. Sentence case allows a list of names,
  the quoted screen names Settings, Places and Stop, and abbreviations such as GPS.
- Distance thresholds are on the raw value (435 to 439 yards read "440 yd"); short months use "Sep".
- `tParts` marks every value bold unless the caller lists which.

**Search and filters (S-06, S-07).**
- Search needs 2 characters (data.md 13.2), not 1 as S-07 says, so the SQL and the list agree.
- Find a layer folds accents as well as case. The empty-list message follows the list mode (wanted, search,
  near, view): in search plus near it says "No places match".
- The list is windowed and virtualised, but a box returns at most 5,000 rows and nearest at most 500; the count
  line gives the true number from `countBox`. There is no text yet for "showing the first 5,000".
- List rows read the artist or author from the card for the rows in view, because the places row has neither.
- Layer-off Undo is in the filters store. The Locate explainer and "Location is off" use `ui.confirm`; the
  denied dialog has no Open settings action (no port opens the phone's settings).
- The Places near field and the top bar pieces are in `components/menu/` (FromBar, MapTopBar, MapControls,
  MapPills). The sheets read their data through one seam, `BrowseSource` (`lib/list/browse.ts`), because
  sheets drawn by the layer host are outside the page tree.

**Map (S-03, S-04, D-UX-17 to 19).** See architecture.md 19: the chooser opens when several pins are under a
tap and shows the first 8; first start fits Great Britain and Northern Ireland; the attribution is bottom left;
the overview map is the light flavour in both themes; the "You are here" label is left off when accuracy is
unknown.

**Place card and Your places (S-08 to S-11).**
- The place name is the sheet's heading, above the photo (BottomSheet has no header slot).
- No Share button on the card: S-08 has none and the catalogue has no word for it; the logic exists.
- Log a visit, recent visits, community status lines and Your reports were empty named slots until milestone 4
  filled them; the card's words that no screen shows yet are declared in `mobile/app/lib/place/seams.ts`.
- A failed mark shows `error.unknown` (no key for a failed save). Show on map flies to at least zoom 15 and
  does not zoom out a map that is closer.
- Which way? asks for permission with the loc.explain words through `ui.confirm`, keeps the screen on through
  `navigator.wakeLock` where it exists, and cannot show "The compass seems unsure" because the location store
  does not expose heading accuracy. `isArrived` and `arrowAngles` are in `mobile/app/lib/place/way.ts`.
- Test ids on the card's controls are readable names, not generated from keys (`testids.ts` is not built).

**Settings, About and data (S-19 to S-21).**
- No haptics row (S-20 has none; the setting is kept). "Download updates on mobile data" is S-19's choice
  between Automatically on Wi-Fi and Ask first.
- Check for updates only checks; an available update shows its size with no Update button (downloads are M4).
- Nearby alerts, Account and Suggest a data source go to stand-in pages under `/settings/later/` with existing
  words, until their screens exist.
- The Licences page uses `about.licences` as its title and has no intro line (`licences.title` and
  `licences.app` are not in the catalogue). Sizes use a literal "MB".
- The developer corner shows where each address came from as code names, and Copy diagnostics is the one
  button for diagnostics and the redacted log. Put the bundled places back only writes a log line.
- Snackbars last 5 s, or 12 s with an action, and longer for a long text (S-24).

**Wide windows (section 1.5, 9 December 2026).** "A tablet or landscape-specific layout (the phone layout scales;
nothing is locked)" was listed under Not in this version; the layout now adapts to a wide window as section 1.5 says.
Still not built: larger type or larger controls on a tablet (every size is the phone's), two columns of rows in a page,
and a wide shape for the "Places near" suggestions, which were being changed at the time and are only as wide as the
search bar.
