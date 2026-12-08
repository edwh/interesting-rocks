# Reporting model: research notes

Research done on 8 December 2026 for the reporting side of the app (REQ-08, REQ-10, REQ-11, REQ-14).
The researcher could not write its long notes file, so this is its returned summary, facts and
recommendations, written out in full. Legal points rest partly on secondary sources and are not legal advice.

## Summary

Research done on 8 Dec 2026.

Design: one "Log a visit" sheet that produces one idempotent Report with a required outcome (found / couldn't find it / just passing) and optional structured parts: condition (Good, Fair, Poor, Very poor, Can't tell, with per-layer glosses; land art decays by design), maintenance reason chips with a hand-off to the right outside body (council, Historic England, 999/101) because there is no cache owner to fix things, gone (needs standing at the place), access (open/limited/restricted), corrected position (lat, lon, accuracy, method, standing), wrong details, and a 500-character note. Geocaching keeps find, DNF, maintenance and escalation as separate logs, publishes no DNF threshold, and never archives automatically; I copy the separation, not invented numbers.

Signed out: visited, wishlist and private edits stay local; reports can be composed offline as drafts; sending needs a magic-link account. Queue: UUIDv7 client_id as Idempotency-Key, unique (user_id, client_id), any 2xx means sent, 4xx never retried. Roll-up counts distinct accounts (account at least 48 hours old), latest report per person per place, only when at/near the place; a fresh found resets a run of not-founds; pins never change without the owner. Public at once: counts, dates, condition, chips, never names. Reviewed first: positions, gone-to-pin, details, free text.

Review: one admin page, ordered queue (corroborated moves first), approve/reject/mute, 300-item back-pressure cap, stale after 90 days. Export is a Go subcommand writing exactly today's apply-corrections format, approved parts only, once, with no user data. apply-corrections needs seven small fixes (note overwrite, no un-gone, from overwritten, no name/hide/access, no distance cap, id-collision keys, no tests).

Privacy: contract plus legitimate interests, consent only for optional contact; the phone sends derived at_place/distance/accuracy, not the person's coordinates; day-level dates; no photos, FCM or analytics. Deletion in app and on the web, 30-day hard delete; merged place facts carry no user link but cannot be recalled from public git, so warn before submitting. Also flagged: UK complaints duty since 19 June 2026, Online Safety Act risk assessment, ICO fee.

## Facts

- Google Play (read 8 Dec 2026, support.google.com/googleplay/android-developer/answer/13327111): any app with account creation needs deletion startable in-app AND a web deletion URL that works without the app; the URL goes in the Data safety form; retention for security/fraud allowed if disclosed; no fixed deadline.
- Apple Guideline 5.1.1(v) (developer.apple.com, 8 Dec 2026): in-app deletion initiation, full deletion not deactivation, user-generated content included, no support-flow-only route; manual processing OK if the user is told how long it takes and when it finishes.
- Google Play Data safety: 'collected' means transmitted off the device; on-device processing is not collection; email, user IDs, other user-generated content and precise location are separate data types; a privacy policy URL is mandatory; the form can claim deletion support.
- Geocaching log types (geocaching.com help and blog, 8 Dec 2026): Found it, Didn't find it, Write note, Owner attention requested (formerly Needs Maintenance, notifies owner, adds an attribute until Owner Maintenance clears it), Reviewer attention requested (formerly Needs Archived, notifies owner and a volunteer reviewer, never archives automatically). No official DNF threshold is published; escalation is 'several DNFs with no owner response'.
- OSM Notes: anonymous creation allowed, plain text only, resolved notes vanish after 7 days but are kept, report-this is for abusive/illegal content only, everything else is closed with a comment. FixMyStreet: name and email required, email never published, users cannot edit sent reports, admins scrub personal data on erasure but keep the report.
- ICO (8 Dec 2026): no lawful basis is better than another; you can't usually swap from consent to another basis; erasure must be answered within one month (extendable two months if complex); privacy information must include controller contact, purposes, basis, retention, rights, right to complain to ICO.
- Contract basis means no right to object but data portability applies, so a JSON 'download my data' is needed.
- Data (Use and Access) Act 2025: controllers must have a complaints procedure from 19 June 2026 (s164A DPA 2018: easy to complain, acknowledge in 30 days). Source is law-firm summaries; ICO text not reached.
- Ofcom: no exemption from the illegal-content risk assessment for small or low-risk user-to-user services (V2.0 guidance, 25 June 2026); whether a pre-moderated, name-free note feature is in scope is unconfirmed.
- Repo: apply-corrections.mjs reads {app, site, exported, changes:[{id, layer, name, from, to?, moved?, gone?, notes?[{d,text}]}]}; sets ll, approx=false, from, access='gone', addNote. js/main.js:567-571 builds the same file. overrides.json is currently {}. build-layers.mjs:193-203 strips addNote, by, date, from and merges every other override field, so name, access and hide already work.
- apply-corrections.mjs gaps: addNote is overwritten not appended (line 28), gone cannot be reversed, from is overwritten on a second move (line 24), no name/hide/access paths, no distance cap, id collisions in build-layers.mjs:236-240 rename ids so id-only keys can miss, no tests.
- Access values: open, limited, gone (js/modal.js:11). 'private' in the build drops the place entirely, so a temporary closure should map to limited plus a dated note, not private.
- Data: 119,573 records in 18 layers (25 for gormley to 60,511 for listed); approx on 4,069 records; src kept only on 8,455 curated records, so reports should carry the app id plus src/wikidata when present.
- overrides.json is public and committed: approved notes copied there are effectively permanent in git history, so the notice and the note box must say so, and exported files must contain no email, name or user id.
- Apple privacy: Historic England uses a four-step building condition scale (good, fair, poor, very bad) and a longer area scale ending in 'unknown'; I could not read the 2025 method statement (HTTP 403).

## Recommendations

### Report shape (confidence: high)

One Report per visit sheet: required outcome (found / not_found / passing) plus optional condition, maintenance[], gone, access, position, details[], note. Moderate per part, not per report.

Why: Matches geocaching's separation of find, attention request and escalation, keeps the offline queue to one idempotent unit, and lets the owner approve harmless parts while rejecting risky ones.

### Condition scale (confidence: medium)

Good / Fair / Poor / Very poor / Can't tell with a per-layer gloss table in core/; land art gets 'weathered away as intended'.

Why: Heritage bodies use a four-step scale; Goldsworthy-type works are meant to decay so 'neglected' would be wrong.

### Exactly-once send (confidence: high)

UUIDv7 client_id as Idempotency-Key, unique (user_id, client_id), 201 new / 200 replay, any 2xx marks sent, 429 honours Retry-After, 4xx validation errors never retried, 401 keeps the draft and prompts sign-in. Shared golden JSON fixtures run by both Vitest and go test.

Why: Offline sends are retried by definition; a lost response must not double-count.

### What is public at once (confidence: high)

Counts, dates, condition, maintenance chips, access count; never names or time of day. Positions, details, gone-to-pin and all free text wait for the owner. Nothing alters a pin or the build without approval.

Why: Structured signals are cheap and harmless; moved pins and text are the abuse and defamation risk.

### Community status rules (confidence: medium)

Latest report per account per place; count only accounts 48 h old with confirmed email and at_place at/near; Found beats earlier not-founds; wording 'Found on 12 Nov 2026. Two people could not find it since.'; 3 distinct not-founds in 24 months gives 'may be gone'. Constants in one tested file.

Why: Geocaching publishes no thresholds, so mine are explicit, tunable and tested.

### Send only derived location (confidence: high)

The phone computes at_place (at: accuracy <=50 m and <=75 m, or <=250 m if approx), distance_m and accuracy_m and sends those; only a proposed place position sends coordinates. Dates to the day.

Why: Minimisation: a position plus timestamp tied to an account is a pattern-of-life record.

### Review and export (confidence: high)

Single admin page behind the same magic link, allowlisted to the owner, ordered queue, 300-item back-pressure cap, 90-day stale rule; 'server export-corrections' writes the existing changes[] format with approved parts only, once, no user data; only notes ticked 'publish in map' are exported.

Why: Feeds apply-corrections.mjs unchanged, keeps one pipeline, and protects the one volunteer's time.

### Patch apply-corrections.mjs (confidence: high)

Append addNote, support gone:false, keep first from, accept name/hide/access, warn above 500 m or outside UK bounds, key by src/wikidata first, add golden-file tests.

Why: Removes irreversible and silent failures before reports arrive in volume.

### Lawful basis and privacy notice (confidence: medium)

Contract for account and the user's own reports; legitimate interests for aggregation and abuse logs with a written balancing test; consent only for the optional data-source contact tick; no analytics, no FCM, no photos in v1.

Why: Fewest declarations, fewest rights complications, easiest store forms.

### Account deletion and export (confidence: high)

In-app Delete (emailed code), web /account/delete without the app, disable at once and hard-delete in 30 days, roll-ups recomputed, merged place facts survive with no user link and a warning before submission; JSON 'Download my data'.

Why: Meets Play (in-app plus web URL) and Apple (in-app, no support-only flow) and UK erasure and portability.

### Abuse defences (confidence: high)

Per-email and per-IP magic-link limits, token buckets in memory, body cap 16 KB, schema validation, server timeouts and a concurrency semaphore, SQLite WAL, distinct-account counting, regex flags for emails/phones/URLs in notes, mute author. No CAPTCHA, attestation or public comments in v1.

Why: Protects the reviewer's time first and fits one core; avoids third-party processors to declare.

### Data-source suggestion form (confidence: high)

Name, where to find it (URL stored as text, never fetched), covers (layer and area), approximate size, format, licence dropdown, why interesting (500 chars), 'I run this source' checkbox, contact consent (default off). Sign-in required; weekly review.

Why: Gives the owner what the usage-rights rules need and avoids SSRF and spam.

## Risks

- Notes approved into overrides.json are public and permanent in git history, which conflicts with erasure requests unless users are warned and the text is stripped of names before merging.
- Thresholds for at_place and for community status (48 h, 1/2/3 not-founds, 24 months, 50/75/250 m) are my choices with no source; they could mislabel sparse or approximate places.
- Location is trivially spoofed, so 'standing at the place' is evidence by consensus only; a determined brigade can still make a card say 'may be gone'.
- One volunteer reviewer is the bottleneck: without the back-pressure cap and stale rule the queue grows without bound.
- If another design part adds FCM push tokens, crash reporting or analytics, the privacy table, Play Data safety form and lawful-basis rows must be extended.
- Legal items rest on secondary sources (ICO fee tiers and exemptions, DUAA complaints duty, Ofcom scope, ICO access-request period); I did not reach those ICO or Ofcom pages and this is not legal advice.
- The 'restricted' access state and 'missing place' reports do not fit the current overrides pipeline and need a decision.
- Play and Apple UGC rules (reporting, terms, contact) apply even though the app shows no names; a missing 'Report this' control could block review.

## Questions only the owner can settle, with the default taken

- Data protection fee and who is the controller. Default: run the ICO self-assessment before launch, expect the lowest tier unless exempt, and publish the owner's name and a contact email.
- May a signed-out person send a report? Default: no, sign-in required, as the brief says.
- New 'restricted' access value or map to 'limited' plus a dated note? Default: map to limited plus a note.
- Should approved notes be public on the map? Default: private unless the reviewer ticks 'publish in map', with the warning that published notes cannot be fully withdrawn.
- Photo evidence later? Default: none in version 1; visits may keep a photo on the phone only.
- Roll-up thresholds (48 h, 1/2/3 not-founds, 24 months). Default: the values above in one tunable file.
- Email provider and sender domain. Default: a transactional provider as processor with SPF/DKIM/DMARC on the owner's domain, named in the privacy notice.
- Minimum age. Default: 13 and over, stated in the notice and the store audience setting.
- Hosting location. Default: UK or EU; note any safeguard if outside the UK.
- Do sensitive layers (bat caves, rare trees) accept position and gone reports? Default: yes, but reviewer-only visibility.
- Allow a 'missing place' suggestion in version 1? Default: leave it out; data-source suggestions are the route for new places.
