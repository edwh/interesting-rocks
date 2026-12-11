# Review 9: plain words in the app (11 December 2026)

The owner's words, 11 December 2026: "Review for natural English - easy for the hand sounds like Google translate.
Clunky language throughout".

Read as: the app's words read stilted and over-literal, as if machine-translated, everywhere; he wants them plain and
natural. This review covers every text of the app's catalogue (`core/text/en-GB.json`, generated from the word tables
of `design/ux.md`), the Android notification strings generated from it, the iPhone's location reason in `Info.plist`,
and the two alert engines' copies of the notice words. The privacy notice, the website, the server's pages and mails
and the store listings were reviewed separately.

"Easy for the hand" is most likely "placed by hand", heard by dictation: Add a place said "Placed by hand on the map."
under "Where it is" when the person had chosen the spot with the cross, and the same phrase stood on the person's own
card ("Placed by hand"), in the place agreement ("If you put the place by hand") and as a source on the card.

## What was wrong

The house style (section 0, section D) was not the trouble: short sentences, no jargon, British spelling. The
phrasing it produced was.

- **No contractions anywhere.** Only "Can't tell" had one. "You are offline", "It has not been sent", "That did not
  work" read like a form. People write "You're offline", "It hasn't been sent", "That didn't work".
- **Literal turns of phrase.** "From where the map has it", "It goes from this phone", "Counts come off the places",
  "Placed by hand", "plaques that remember a person".
- **Nouns and labels where a sentence was wanted.** "Off: only the simple offline map.", "A tick means shown.",
  "No dated evidence yet", "Your position sent".
- **Odd word order and stacked clauses.** "Whether you were at the place and how good the GPS was are sent with every
  report."; "buzzes while it is open when you are near one".
- **The passive where "we" or "you" is plain.** "Notes are read by the person who looks after the map", "Your position
  is sent only with a report you write".

Six of the changes:

| Before | After |
|---|---|
| That is 40 m from where the map has it. | That's 40 m from the current pin. |
| It has not been sent. It goes from this phone. | It hasn't been sent, so it's simply deleted from this phone. |
| A report that you did not look for never carries your position. | If you didn't look for it, your position is never sent with the report. |
| 3 of 120 places shown visited | Visited 3 of the 120 places shown |
| Placed by hand on the map. | Chosen on the map. |
| The counts from it come off the place. Anything already used to correct the map stays. | Its counts will be taken off the place. Anything already used to correct the map stays. |

## What changed

319 of the 1,401 texts of the app (the catalogue less the server's pages and mails) were rewritten; 1,082 were left,
because they already read naturally (most are button names, headings and short labels: "Mark as visited", "Which
way?", "Directions"). No key, placeholder or plural pair changed; every text keeps its meaning, its facts, its promises
and its warnings. Where a text says what happens to what a person sends, it still says so.

Left alone on purpose:

- The mode names "While I am out exploring" and "Quiet when I am driving", and the titles and bodies of the two
  location disclosures: the store declarations quote them word for word, and the disclosure is Google Play's
  prominent disclosure.
- The notification words the two alert engines build themselves (`notify.single.approx`, `notify.single.wanted`,
  the lock-screen words, the status lines), except "No alert places within 1 mile", now "No places to watch within
  1 mile" in the app, the notice, `core/src/alerts/texts.ts` and the Kotlin `Texts.kt`, with their tests.
- The Developer corner, and the small format words of `core/text/format-words.md`.
- `page.rules.*`, which the app shows under About, belong to the server's pages and were reviewed with them.

The buttons other texts quote were kept in step: "Reset the filters" (was "Back to the usual filters"), "I'm not
sure" (quoted by "Choose a layer, or "I'm not sure"."), "Check for updates" (was "Check for news"), "Restore the
places" (was "Get the places again"), "Appearance" (was "Look").

## Rule changed

The text lint's sentence-case rule allowed "I" but not "I'm", "I've", "I'll" or "I'd", so "Forget which places I've
been alerted to" failed. Those four now count as "I" (`scripts/app/lint-text.mjs`, with a test; section D says so).
No other rule stood in the way: the lint never banned contractions, "OK" or any common word.

## Checks

`extract-text --check`, `lint-text`, `gen-native-text --check`, `gen-server-text --check`, `check-matrix`, then
`make verify-core verify-data verify-mobile verify-e2e`. Tests that quoted the old words now quote the new ones.
