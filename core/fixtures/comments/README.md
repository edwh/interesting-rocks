# Comment fixtures

Shared by the Go server tests (`server/internal/comments/`, and the E45 tests in `server/internal/api/`, SV-COMMENT-03)
and the TypeScript record builder and validation and their tests (`core/src/comments/`, CU-COMMENT-01). The design is
`docs/app/design/comments.md` sections 2.5, 4.2 and 4.5 (decisions I-47 to I-52).

## `records.json`: the comment record of E45, one file for both sides

Written by hand, never produced by the code that reads it; its `about` field holds the order of the checks, the instant
they are judged at (2026-12-08T12:00:00Z, the clock of `../reports/README.md`) and the rules fixed where `comments.md`
is silent, following the report, photo and place records. Both suites read it: every valid case must be accepted, its
canonical form must be exactly its `canonical` and the SHA-256 of that its `sha256`; every invalid case must be refused
with exactly its `status`, `error`, `field` and `reason`. `flags` on a valid case are the text flags the server stores
for the reviewer (`url`, `email`, `phone`); the phone does not work them out.

The canonical texts and hashes were worked out by a separate script (Python, not part of the repository), which first
reproduced every canonical form and hash of `../places/proposals.json`; the same script held an independent validator
that refused every invalid case with exactly its answer. A change here changes both suites at once: edit by hand, work
out any new canonical form and hash the same way, say why in the commit, and run both.

| Cases | What they cover |
|---|---|
| 9 valid | the base record; unknown fields at every level (a `client` block too: E45's record has none) dropped, accents composed, padding trimmed, a position rounded; every limit at its edge (id time, day, a text of 2 and of 500 code points with 8 line feeds and characters outside the Basic Multilingual Plane, a credit of 2 and of 40, a place name of 1 and of 200, the box's corners); a grid reference and web and email addresses, flagged but accepted; digits only; letters of other scripts; an emoji sequence with its joiners |
| 73 invalid | every field missing, of the wrong type, or breaking one rule: `v`, `id`, `place` (id, layer, name, pos), `day`, `text` (length after trimming, no letter or digit, control, direction-changing and invisible characters, line feeds), `credit`, `licence`, `agreement` (an outdated version is `agreement_outdated`) |

What a record cannot show is not here: the limits per day, waiting, per place and in all, and the duplicate of one's own
comment by folded text, depend on the rows already stored (SV-COMMENT-04).
