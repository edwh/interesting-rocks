# Review 9, plain words: the notice, the website, the server's words and the store listings

The owner on 11 December 2026: "Review for natural English - easy for the hand sounds like Google translate. Clunky
language throughout". This part covers the longer texts around the app; the texts inside the app are
`review-9-plain-words.md`. Branch `plain-words-docs`, from `places-app` at 2778820. The house style (ux.md section 0
and section D, `scripts/app/lint-text.mjs`) stays: short sentences, no jargon, no exclamation marks, British spelling,
plain about what happens to what people give. What changed is the phrasing: odd word order, nouns where a verb is
natural, stacked clauses, literal turns of phrase. Every fact, list, time limit and right is kept.

## What changed

| Text | Where | Changed | Left as it was |
|---|---|---|---|
| Privacy notice | `core/text/privacy.en-GB.md` (server copy regenerated; ux.md S-21 shows the new first section, which AU-PRIV-07 compares) | 13 of 16 sections reworded; what Google's kit collects is now a four-item list; the heading "Where your phone was, in a report" is now "Your position in a report" | "Who we are", "Age", "Changes to this notice" |
| Website | `site/app` (home, support, credits, map page, page not found, the beta note) | about 40 sentences | The owner's "Why I'm building this" (not touched); the hero line, the wishlist and comment lines, every call to install, the lines naming the stores, the map card's list, the footer, the tiles and fonts paragraphs |
| Server's mails and pages | ux.md's Appendix (`mail.*`, `page.*`), regenerated into `core/text/en-GB.json` and `server/internal/webtext/en-GB.json`; the mail template holds no words of its own | 53 of 364 texts: 21 in the mails, 24 on the review pages, 4 rules, 4 on the sign-in, deletion and export pages | 311 texts, mostly short labels and reviewer facts that already read naturally |
| Store listings | `store/play/listing.md` (Play); `docs/app/store/app-store.md` section 19 (App Store) | Play: the short description and 6 sentences of the full one; App Store: the description (7 sentences) and a comma in the promotional text | The App Store subtitle "Offline map of curious Britain"; the credits lines |

Tests that check exact words follow: `site/e2e/home.pw.ts`, `site/e2e/ios.pw.ts`, and four server tests
(`fix_test.go`, `photo_review_test.go`, `privacy_test.go`, `signin_test.go`). Two server texts were tried and put
back, because the page escapes an apostrophe and the old words were natural anyway: "Where the phone stood".

## Before and after, a sample

| Before | After |
|---|---|
| The places, your position, your visited places and list, and your alert settings. | The places themselves, your position, the places you have visited or want to visit, and your alert settings all stay on your phone. |
| Two things say something about where you are, and both are yours to control | Two things can give away where you are, and you control both |
| rounded up in steps of 25 metres | rounded up to the next 25 metres |
| It is sent only when your phone has a position from the last two minutes and the visit is today. | Your phone's position is only sent with a report if the visit is today and the phone has found its position in the last two minutes. |
| If you add a photo to a visit log: the photo, the day it was taken, ... go to our server. | If you add a photo to a visit log, our server receives the photo, the day it was taken, ... |
| Our reason for holding it is to keep the map right (our legitimate interest) | We hold it to keep the map accurate (our legitimate interest) |
| It is on your own map at once, and joins the map for everyone once it has been checked. | It appears on your own map straight away, and on everyone's once it has been checked. |
| Anything that would change the map is checked before it changes the map for everyone. | Nothing changes on the map for everyone until it has been checked. |
| Your link to sign in is here. It lasts 15 minutes and works once. | Here is your sign-in link. It can be used once, within 15 minutes. |
| Not accept (a button on the review page for new places) | Do not accept |
| {n} found-it positions. {agree} of them are within their accuracy plus 30 m of the pin. | Positions from people who found it: {n}. {agree} of them are within 30 m of the pin once their accuracy is allowed for. |
| Land art, sculpture and odd places of Britain on a map that works offline. | Land art, sculpture and Britain's odd corners, on a map that works offline. |

## Store texts, before and after (to be entered)

- Play, short description: "Land art, sculpture and odd places of Britain on a map that works offline." became
  "Land art, sculpture and Britain's odd corners, on a map that works offline." (75 characters).
- Play, full description: new text in `store/play/listing.md`; the earlier text is in git at 2778820.
- App Store: section 19 of `docs/app/store/app-store.md`; the text as entered for 0.3.0 stays in section 3.

## Left for the owner

- **The position sentence in both store listings** ("Your position stays on your device. The app only sends it
  with a report of a visit you write"; on Play "only sent to us with a visit you choose to log") was true for 0.3.0.
  Since then a photo can carry where it was taken and an added place carries its position (the notice says so).
  Rewording cannot fix that; it is a change of claim, so it was left as it was and is flagged here.
- **The support page's line on deleting an account** said "Your account and your reports are deleted", which had
  fallen behind the notice. It now names what the notice names (reports, photos and comments, places not accepted;
  accepted places stay). That is a correction, not only a rewording.
- The deletion page says backups and logs are cleared "within 14 days"; the notice says the account and the rest are
  deleted "within 30 days". Both were so before; neither was changed.

## "Easy for the hand"

No text in these files or in the app's catalogue says "easy for the hand". The nearest are the "by hand" phrases:
the app's "Placed by hand" and "If you put the place by hand", the notice's "If you move the map by hand to where you
are" (now "If you move the map to where you are yourself") and the review pages' "placed by hand on the map".
