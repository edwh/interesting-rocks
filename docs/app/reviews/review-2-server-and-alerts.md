# Review 2: the server and nearby alerts (9 December 2026, cut short)

Six reviewers were started, each with its own lens and each required to demonstrate every finding; an
independent second agent was then to try to refute each finding before anything was fixed. The token pool
the build draws on ran out about twenty minutes in. This file records what had been reported by then.
**Nothing below has been fixed yet.** A finding marked "second opinion pending" has been demonstrated by
its reviewer but not yet independently confirmed.

| Lens | State |
|---|---|
| Server: who can do what (sign-in, sessions, authorisation) | still running when this was written |
| Server: hostile content and requests (injection, the path to the public website, privacy, limits) | 10 findings reported; second opinion pending |
| Server: right answers, also under load | stopped part way to save the remaining tokens; to be run again from the start |
| Alerts: the native Android side | stopped part way to save the remaining tokens; to be run again from the start |
| Alerts in the app; privacy and usage rights of the whole app | 8 findings reported; second opinion pending |
| Can the tests fail? (24 rules broken one at a time) | stopped part way to save the remaining tokens; to be run again from the start |

## Server: hostile content and requests (injection, the path to the public website, privacy, limits)

### SD-1 (major) A reviewer-approved move can relocate a real place by hundreds of km, and the reviewer cannot see which record is being changed

- Requirement: REQ-10 (export accepted corrections so the map is corrected for everyone); D-API-08 (server holds no places, ids are client-supplied); design server.md 8.1/8.3
- Where: server/internal/web/review.go:225-226 (group heading is only name + layer), server/internal/export/export.go:176-178 (from and src come from the report), scripts/layers/apply-corrections.mjs:86-100 (distance and 'large move' warning use the file's own from)
- What happens: place.id, place.layer, place.src, place.pos and place.name are all written by the client and never checked. The review page shows only 'Name (layer)'; the place id and src are not on it (grep of /review HTML for the id returned 0 hits). The export carries id, src and from exactly as sent. apply-corrections measures the move from the file's own from, so a fake 22 m move of a real record is written without any large-move warning. A report group keyed by (layer,id) also takes src from any row and the name of the last row, so a bogus src can ride along with a legitimate accepted row.
- What should happen: The reviewer should be shown the place id (and src), and apply-corrections should check each change against the built record it is about: warn or skip when the new position is far from the built position, and when the name does not match the record. The exported from should not be trusted.
- Evidence: Real data: data/sites.json has goldsworthy 'stone-house' at [55.906,-3.4275]. Corrections file (build/review/sd/ac/c5.json) with from [52.0,-1.0] to [52.0002,-1.0]. Command: node scripts/layers/apply-corrections.mjs c5.json --overrides ov5.json --layers-dir data/layers --write printed only '+ goldsworthy/stone-house Stone House: moved 22 m', no '!!' line. Then build-layers in a scratch copy: 'built ll [52.0002, -1]' (about 400 km from the real place). Real server: three accepted reports (name 'Nice Pub' on id stone-house with src 'wikidata Q42') were exported as {id:'stone-house', name:'Nice Pub', src:'wikidata Q42'}; the review page HTML (build/review/sd/review.html) contains 'Stone House (goldsworthy)' and no id or src.
- Suggested fix: Show id, src and layer on every review item. In apply-corrections, load the built record (it already reads LAYERS_DIR) and compare: skip or loudly flag a change whose c.to is more than a set distance from the built ll, or whose name differs. Tests: apply-corrections.test where a change has a from far from the built record must not print a plain '+' line; a server review-page test that the place id appears in the item.
- State: not fixed; second opinion pending

### SD-2 (major) Place keys such as 'undefined', 'null', 'constructor' and '__proto__' break or mis-apply the merge into overrides and the site build

- Requirement: REQ-10 (export round trip through apply-corrections.mjs and the existing build); D-API-08 and LayerRE/PlaceIDRE accept these strings
- Where: scripts/layers/apply-corrections.mjs:68-72,134,139 (plain objects used as maps), scripts/build-layers.mjs:241 (fix[raw.src] || fix[raw.id] || fix[stableId(raw)]), server/internal/reports/validate.go:315-330 (place.id and layer regexes allow these words; place.src has only a length check and no control-character check)
- What happens: (a) Layer 'constructor' (matches ^[a-z0-9-]{1,32}$) makes builtKeys() return Object (layer in builtCache is true), so the whole batch crashes with 'TypeError: built.has is not a function' and nothing is written. (b) src '__proto__' reports '+ ... gone' and counts the correction, but it sets the prototype of the layer object, so it never reaches overrides.json (silently lost). (c) A change with id 'undefined' (or 'null') is stored under key 'undefined'; build-layers looks up fix[raw.src] and raw.src is undefined for every record without a src, so one correction is applied to all of them.
- What should happen: Overrides must be kept in Maps or Object.create(null) and checked with hasOwn; ids that are not real built ids (and the words undefined/null) should be refused; a bad change should be skipped with a message, not crash the batch or vanish.
- Evidence: Real server: reports with place ids 'undefined' (layer goldsworthy) and layer 'constructor' were accepted (201), accepted by the reviewer, exported by rocks-server export-corrections to build/review/sd/st/exports/corrections-20261209-065721.json. node scripts/layers/apply-corrections.mjs <that file> --overrides ov2.json --layers-dir data/layers --publish-notes --write -> 'TypeError: built.has is not a function at apply-corrections.mjs:134', ov2.json still {}. Without the constructor change: '+ goldsworthy/undefined Harmless Cairn: gone' (only a '!! not in built data' line), overrides {"goldsworthy":{"undefined":{access:gone}}}; scratch build-layers on a copy: 28 of 58 goldsworthy records changed (moved to [51.5,-0.12] and marked gone with a move change). For src '__proto__' (c4.json): output '+ rocks/b x: gone' and 'Wrote 2 correction(s)' but ov4.json holds only the second entry.
- Suggested fix: In apply-corrections use Object.create(null) or Map, test Object.hasOwn, refuse ids equal to undefined/null and layers not in layers.config.json; in build-layers use Object.hasOwn(fix, key) and skip undefined/null keys. Server: apply the control-character rule to place.src and refuse place ids 'undefined', 'null'. Tests: apply-corrections with layer 'constructor' and src '__proto__' (batch applies the rest, reports the bad ones); build-layers with an 'undefined' override changes nothing.
- State: not fixed; second opinion pending

### SD-3 (major) 32 slow-body requests from one address make every route answer 503 busy

- Requirement: REQ-14/REQ-08 availability; design server.md section 4 (limits, slow senders); MAX_INFLIGHT in server/README.md
- Where: server/internal/api/middleware.go:127-140 (inflightCap runs before the body is read) and server/internal/api/server.go:171-176 (ReadTimeout 15 s)
- What happens: The in-flight slot is taken as soon as headers arrive and held while the handler waits for the body, up to the 15 s read timeout. The per-address limiter counts each such request as one token (bucket 300, 10/s), so one address can keep all 32 slots occupied indefinitely by reconnecting every 15 s. nginx's default request buffering (see deploy/nginx.conf.example) hides this, but the Caddyfile.example has no request buffering and the server itself is exposed whenever it is reached directly.
- What should happen: Slow senders should not consume the global request slots: take the slot only after the body is read, or give small-body routes a short per-route read deadline, and/or cap concurrent connections per address.
- Evidence: Script build/review/sd/slowbody.py opens 28 POST /v1/auth/approve and 4 POST /account/delete connections with Content-Length: 200 and sends 6 bytes. 1 s later: 'GET /v1/health -> 503 {"error":"busy",...}' and 'GET /privacy -> 503'. After 16 s: 'GET /v1/health -> 200'.
- Suggested fix: Read and cap the body (with a short deadline) before acquiring the in-flight slot, or use http.NewResponseController(w).SetReadDeadline(3s) on JSON and form routes. Test: open 40 half-sent POSTs, assert /v1/health still answers 200.
- State: not fixed; second opinion pending

### SD-4 (major) Six stalled downloads from one client block data downloads for everyone for up to 10 minutes

- Requirement: REQ-05 (data files must be installable); design api.md section 14 (MAX_DOWNLOADS)
- Where: server/internal/datafiles/datafiles.go:117-125 (global slot channel, no per-address share) and :139 (10-minute write deadline)
- What happens: A download holds one of 6 global slots until it finishes or the 10-minute deadline passes. A client that requests a large file and does not read keeps its slot. Six such connections from one address (well inside the data_ip bucket of 20) leave every other client with 503 busy.
- What should happen: A single address must not be able to take all slots: limit concurrent downloads per address (for example 1 or 2) and cut a transfer that moves slower than a minimum rate.
- Evidence: build/review/sd/slow.py: 6 sockets with a 4 KB receive buffer each send GET /data/big.db (80 MB) and never read. A 7th request from another client: '503 {"error":"busy","message":"Too many downloads at once...","retryAfterS":30}'.
- Suggested fix: Per-address concurrent-download cap and a minimum-throughput watchdog. Test: 6 stalled connections from one address, then a request from a second address (different X-Forwarded-For) must get 200.
- State: not fixed; second opinion pending

### SD-5 (major) Deleted accounts remain readable in the live database file (email, suggestion text)

- Requirement: REQ-14 (a person can delete their account); privacy notice 'We delete your account and reports within 30 days'; README 'removes all of it at once'
- Where: server/internal/store/store.go:42 (pragmas: no secure_delete) and server/internal/prune/prune.go (no VACUUM; only PRAGMA optimize)
- What happens: Deletion is a set of DELETE statements. SQLite does not overwrite freed pages, the server never sets secure_delete and never vacuums the live file, so the deleted person's address, report bodies, sync names and suggestion text stay in rocks.db and rocks.db-wal with no time limit (until the pages happen to be reused). Only the VACUUM INTO backups are clean.
- What should happen: After deletion the person's address and text should not be recoverable from the live file within the stated 30 days: PRAGMA secure_delete=ON on every connection, and/or a periodic VACUUM.
- Evidence: Account alice@example.org with a report note, a sync row and a suggestion was deleted through POST /v1/me/deletion + /v1/me/delete (200, removed reports 5, syncRows 1, suggestions 1). All table queries then return 0 rows for her. 'strings rocks.db-wal | grep ALICE_' still prints the report JSON ('ALICE_PRIVATE_NOTE_KEEP'), the sync name and the suggestion. After PRAGMA wal_checkpoint(TRUNCATE) (WAL size 0), 'strings rocks.db | grep -c' gives alice@example.org: 1, ALICE_SUGGESTION: 1, ALICE_WHY: 1.
- Suggested fix: Add _pragma=secure_delete(ON) to the connection string for DB.W and run VACUUM (or wal_checkpoint(TRUNCATE) plus VACUUM) in the daily prune. Test: delete an account, checkpoint, read the raw file bytes and assert the address and note text are absent.
- State: not fixed; second opinion pending

### SD-6 (minor) Direction-changing and invisible characters pass validation into notes, names and details, then into the public site text

- Requirement: REQ-10 (free text reaches the map only after review); lens: control and direction-changing characters
- Where: server/internal/reports/validate.go:255-262 (hasControl covers only U+0000-001F and U+007F-009F), server/internal/review/review.go:348-372 (cleanFinal uses the same range), scripts/layers/apply-corrections.mjs:127 (no filtering of notes)
- What happens: U+202E (right-to-left override), U+2066, U+200B, U+2029 and similar are accepted in note, place.name and detail text. They are shown to the reviewer unmarked (the review page heading is 'name (layer)'), are exported, and become part of the public place note ('Reported <date>: <text>'). An unclosed override in one note reverses the rest of that note line, including later notes by other people. The public site uses textContent, so there is no script risk.
- What should happen: Strip or refuse bidi controls (U+202A-202E, U+2066-2069, U+200E/F), zero-width and line/paragraph separators in free text, or at least show them visibly to the reviewer.
- Evidence: Report note 'mark ‮ RLO   PS' returned 201; export file bytes show M-bM-^@M-. (E2 80 AE) in the note text; apply-corrections --publish-notes wrote addNote 'Reported 2026-12-09: ... ‮evil⁦ ​ ...' into overrides. Name 'Cairn‮' also accepted (201).
- Suggested fix: Extend hasControl and cleanFinal to the Unicode format/bidi characters in both Go and core/src/reports/validate.ts (shared fixtures in core/fixtures/reports), and make apply-corrections drop them. Tests: fixture cases for U+202E, U+2066, U+200B, U+2028/9 in note, name and details.
- State: not fixed; second opinion pending

### SD-7 (minor) Person-written text is treated as a template: review lines show it differently from run to run

- Requirement: REQ-10 (the reviewer must see what was written); design server.md 8.1
- Where: server/internal/webtext/webtext.go:60-65 (fill replaces each {name} in map iteration order over the already-filled string)
- What happens: webtext.Format inserts values one after another, so a {field} or {decision} typed inside a note, detail text or place name is itself replaced when its key comes later in the (random) map order. The reviewer sees different text on different page loads than the person wrote.
- What should happen: Substitute all placeholders in one pass over the template (single scan), so values are never re-scanned.
- Evidence: Detail {field:'artist', text:'X {field} Y {text} Z'}: 40 loads of /review rendered 'Artist: X {field} Y {text} Z' 36 times and 'Artist: X Artist Y {text} Z' 4 times.
- Suggested fix: Implement fill with a single regexp.ReplaceAllStringFunc over the template. Test: Format with a value containing another placeholder name, repeated 200 times, always returns the value verbatim.
- State: not fixed; second opinion pending

### SD-8 (minor) Privacy notice says reports keep 'the day, not the time', but the server stores the second and the id holds the millisecond

- Requirement: REQ-14 (least stored; a notice that says it in plain words); D-API-04 (instants only where needed); core/text/privacy.en-GB.md line 'Reports keep the day, not the time'
- Where: server/internal/store/migrations/0002_reports.sql (reports.created_at INTEGER seconds, report_parts.created_at), server/internal/reports/validate.go:IDTimeMs (UUIDv7 id kept and exported)
- What happens: Each report row keeps its creation time to the second, and the report id (stored, listed in the person's data export and in the reviewer's JSON) is a UUIDv7 that encodes the client's millisecond time. The notice's statement is therefore untrue in the sense a person would read it.
- What should happen: Either store only the day and use ids that do not carry a time, or change the notice to say what is kept.
- Evidence: sqlite3 rocks.db 'select id, created_at, datetime(created_at,"unixepoch") from reports' -> '01a25999-dcb9-76ff-bc42-451f84556b94|1796799585|2026-12-09 06:59:45'; the first 12 hex digits of the id decode to the same instant.
- Suggested fix: Reword the notice (generated from core/text) or truncate created_at to the day; test that the notice text and the schema agree.
- State: not fixed; second opinion pending

### SD-9 (minor) The deletion form's timing differs between an address with an account and one without

- Requirement: api.md D-API-15 spirit and the code comment in web/delete.go ('neither the words nor the timing say whether the address has an account')
- Where: server/internal/web/delete.go:36-41 and server/internal/api/privacy.go:157-182 (ask runs synchronously after Flush; the chunked response only ends when the handler returns)
- What happens: The page is flushed first, but the response is chunked, so the client sees the end of the response only after askDeletionByEmail has done its database lookup and write transaction. For an address with an account that takes longer.
- What should happen: Do the lookup and write after the response has completely ended, or do the same work for unknown addresses.
- Evidence: build/review/sd/timing.py, 40 accounts vs 40 unknown addresses, time from sending the form to connection close: existing p10/p50/p90 = 0.34/0.75/5.86 ms; missing = 0.17/0.30/0.91 ms (loopback; XFF used to get past the 5/hour/address limit, which the trusted loopback proxy allows). Network jitter makes this weak but it contradicts the stated design.
- Suggested fix: Hand the address to the mail queue worker (as the review sign-in does) so the handler returns at once; or run a dummy write for unknown addresses. Test: statistical timing test over 200 requests with a bound on the median difference.
- State: not fixed; second opinion pending

### SD-10 (minor) Author handle is 24 bits, so with a few thousand accounts two people share one and Mute hits the first

- Requirement: design server.md 8.1 (author handle the reviewer sees, mute by handle); REQ-10
- Where: server/internal/review/review.go:34-39 (Handle = first 6 hex of HMAC) and :547-570 (UserByHandle returns the first match by scanning all users)
- What happens: Muting an author mutes the lowest-numbered account whose handle matches, which may be an innocent earlier account, and the abusive account stays unmuted. The scan is also O(all users) per mute.
- What should happen: Handles should be unique among accounts (longer, e.g. 12 hex), or the mute form should carry the user id (signed) rather than the handle.
- Evidence: Same construction as the code (HMAC-SHA256 of the decimal user id, first 6 hex) with a random key: first collision at user id 5859 (same handle as id 4926, 'bb2af4'); among 20,000 ids, 20 accounts share a handle.
- Suggested fix: Lengthen the handle or key the mute form by a signed id. Test: create two users with a colliding handle and assert muting one does not mute the other.
- State: not fixed; second opinion pending

### Examined and found sound
- SQL: every query is parameterised; the only concatenations are a fixed column name (auth capPending) and generated '?' placeholders for status ids (capped at 100, each id regex-checked).
- HTML: all pages use html/template with no template.HTML/JS/URL escape hatches; a '"><script>' in /signin?t= came back escaped; review pages escape note/detail text (<img onerror> note was HTML-escaped); CSP is default-src 'none' with frame-ancestors 'none'; review cookie is HttpOnly, SameSite=Strict, path /review; CSRF is an HMAC checked in constant time; Origin/Referer check present; redirects are built only from server result codes.
- Public website (js/modal.js, js/main.js): note, about, name, artist, kind, year are all set with textContent; the only innerHTML uses interpolate layer colours/icons from config, not data. No v-html on data in mobile/ or core/ (only Icon.vue and MiniPin.vue).
- Data files handler: traversal (%2f, ..), dotfiles, uppercase extensions, trailing slash and symlinks all returned 404; suffix, overflow, past-end (416) and multi-range requests behave (sum of ranges capped by Go at the file size; 3000 x '0-0' returned 426 KB, bounded).
- Mail: header-injection defence in mail/build.go, To must equal the parsed address, email normalisation restricts to printable ASCII with a fixed local-part set, HTML part is escaped, links use PUBLIC_URL (never the Host header); SMTP errors report only the server code, not the recipient.
- Logs: after a full sign-in, report, review, export and deletion run, the server log held no bearer token, link token, address, note text or query string (paths contain only the poll request id and report ids); proxy examples log no query string and no client address.
- JSON handling on POST /v1/reports: duplicate keys (last wins, consistent), 1e999, huge integers, 9000-deep and 16000-deep nesting, BOM, lone surrogates, NUL, trailing data, null/array bodies, wrong types all gave 4xx and never 500; body caps hold with Content-Length, a lying Content-Length and chunked bodies (413).
- Hand-written NFC (reports/nfc.go): differential test against Python unicodedata 15.0.0 over 2,284,064 inputs (every code point alone and after 'a', 60,000 random mixes of combining marks, Hangul jamo and decomposables) gave 0 mismatches.
- Download my data: contained only the caller's own rows (no other account's text; devices, sync, reports with parts, suggestions) and is streamed; the suggested data-source URL is only stored and printed as text (no outbound HTTP client or exec anywhere in the server; an http://169.254.169.254 URL was accepted and never fetched).
- Deletion transaction removes users, devices, logins (by account and address), deletion requests, web sessions, sync rows, reports and parts, and non-accepted suggestions; corrections lose their report link; after deletion no table row mentions the account (the leftovers are file-level only, SD-5). Sign-in and deletion links are POST-only so scanners that GET them change nothing.
- Rate limiter memory is bounded (LRU of 10,000 keys hashed to 16 bytes); the IPv6 /64 key and the rightmost-untrusted X-Forwarded-For rule were read and are sound for the documented nginx overwrite setup.
- Parallel writers: 40 concurrent report writes gave only 201/429, no 500, no panic or error lines in the log.
- Plugin ir-data: manifest names are regex-checked and '..' refused; downloads are bounded by the manifest sizes and verified by SHA-256 while streaming.

### Not examined
- The mobile/ app screens and stores for accounts, reports and sync (out of scope), and the Kotlin plugin ir-alerts.
- Whether the Vue app renders server status or notes safely beyond a grep for v-html; scripts/app/build-app-db.mjs and its FTS query handling of hostile note/about text.
- Real SMTP delivery (only the file mailer and a code read of smtp.go); behaviour behind a real nginx or Caddy; TLS and HSTS behaviour.
- Concurrency under the Go race detector for the review/export path (only a 40-way parallel report test); lock contention between export-corrections (one long write transaction) and live traffic.
- Review JSON API (E22-E25) and suggestion review endpoints were read but not driven with hostile input; the E23 batch of up to 50 decisions was not fuzzed.
- Backups and restore (rocks-server backup is stated as unfinished); log rotation and what journald keeps for 14 days.
- Cross-implementation parity of core/src/reports/validate.ts with the Go validator on hostile input beyond the shared fixtures.
- DATA_DIR set to STATE_DIR is accepted by check-config and would then serve rocks.db (.db is an allowed type); I read this in config.go and ran check-config but did not serve it, and did not count it as a finding because it needs an operator mistake.

## Alerts in the app; privacy and usage rights of the whole app

### AP-01 (blocker) Following the person's position with online map detail on (the default) sends their position to OpenStreetMap to within about 35 m, against 'your position is never sent anywhere'

- Requirement: REQ-14 (docs/app/requirements.md line 39: position is never sent anywhere); core/text/privacy.en-GB.md 'What stays on your phone' sentence 2; ux.md S-04 (Locate centres at zoom 15 or more and follows)
- Where: mobile/app/lib/map/baseLayers/OsmLayer.ts:32 (tile layer, maxZoom 19); mobile/app/lib/settings.ts:36 (onlineTiles default true); locate/follow in mobile/app/lib/list/locateFlow.ts
- What happens: Tapping Locate and then zooming in while following makes the WebView request https://tile.openstreetmap.org/{z}/{x}/{y}.png centred on the person. The tile address is the position, to the tile's size: 1.2 km at the zoom 15 that Locate sets, about 76 m at zoom 19. There is no prompt, and no hint at the Locate button or at the switch that the position goes to a third party. The notice's first claim, 'Your position is never sent anywhere', is false for this path, and the only mention (the 'area you are looking at' bullet) does not say the area is where you are.
- What should happen: Position stays on the phone. Either follow mode never asks a third party for tiles finer than a coarse zoom, or online detail is switched off or asked about before it follows the person, and the notice says plainly that following with online detail sends the area around you to OpenStreetMap.
- Evidence: Scripted session build/review/ap/session5.pw.ts, headless Chromium, the generated e2e site, geolocation injected at 54.9712,-1.6123. Output: after Locate twice, 'tiles 12 ... https://tile.openstreetmap.org/15/16237/10368.png'. After four taps on map-zoom-in while following: 'max zoom tiles: 19/259795/165903, 19/259796/165903, 19/259795/165904' and 'tile centre 54.971505 -1.612587 actual 54.9712 -1.6123', i.e. the injected position is recovered to about 35 m from the request addresses alone. Session build/review/ap/session3.pw.ts printed 'after locate {lat:54.9712,lon:-1.6123,zoom:15} tiles 12'. Only the Referer and user agent ride along, but the address is enough.
- Suggested fix: Decide this explicitly in decisions.md. Suggested: while following, cap tile requests at zoom 14 (about 2.4 km) or draw the overview only unless the person opts in with a one-line explanation under Locate; correct the first notice sentence and the 'area' bullet. Test: browser e2e 'BE-PRIV-xx following with online detail never requests a tile finer than the agreed zoom around the injected position (tileZooms(net.answered) all <= cap)', plus a notice test that fails if the sentence and the behaviour disagree.
- State: not fixed; second opinion pending

### AP-02 (blocker) One disclosure version covers both alert modes: accepting the short while-open disclosure lets exploring (background location, screen off) start with no background disclosure

- Requirement: ux.md D-UX-32 (the disclosure is shown before any alert permission, and names 'even when the app is closed or the screen is off'); ux.md S-16 test 'DisclosureScreen ... while-open variant leaves out the background words'; REQ-12, REQ-14; alerts.md 8.2 row 2
- Where: mobile/app/lib/alerts/setup.ts:82 (disclosureVersion < REQUIRED_DISCLOSURE_VERSION, one number for both variants); mobile/app/lib/alerts/controller.ts:acceptDisclosure (stores version 1 whichever variant was on screen); mobile/app/lib/alerts/handover.ts:configurePlugin (sends that 1 to the plugin as the accepted disclosure)
- What happens: A person who picks 'While the app is open' and taps Continue on the short disclosure_open screen (which says nothing about the screen being off) has disclosureVersion = 1 saved. If they then choose 'While I am out exploring', the state goes straight to needs_notifications: the background disclosure is never shown, and the plugin is configured with disclosureVersion 1, so its own start-time guard passes too. The system notification and location prompts for a background service follow without the required explanation.
- What should happen: Each variant has its own accepted version (or the exploring acceptance is recorded separately). Choosing exploring after accepting only the while-open text must show the exploring disclosure before any permission is asked, and the plugin must only be told disclosure 1 after the exploring text was accepted.
- Evidence: Scratch test build/review/ap/a.test.ts (the repo's own FakeAlerts and AlertsController): setMode('whileOpen'); state needs_disclosure, variant whileOpen; acceptDisclosure(); setMode('exploring'). Output: 'STATE after switching to exploring: needs_notifications exploring'. Expected needs_disclosure; the assertion fails with "expected 'needs_notifications' to be 'needs_disclosure'". Run: cd mobile && npx vitest run --config ../build/review/ap/vitest.config.ts a.test
- Suggested fix: Keep two acceptance fields (for example disclosureOpen and disclosureExploring) or make acceptance carry its variant; alertsSetupState tests the field of the wanted mode; configure sends the exploring field only. Test: controller.test 'accepting the while-open disclosure does not satisfy exploring: needs_disclosure with variant exploring, and configure still sends disclosureVersion 0'.
- State: not fixed; second opinion pending

### AP-03 (major) The privacy notice leaves out contacts the app makes and names the wrong photo host for some photos

- Requirement: REQ-14 ('a privacy notice says all this in plain words'); server.md section 11 outline items 2 and 8 ('Every item must be on the page'); the task rule that every sentence of core/text/privacy.en-GB.md matches the code
- Where: core/text/privacy.en-GB.md 'What leaves your phone, and when' and 'What stays on your phone'
- What happens: (1) The shipped database (mobile/public/data/snapshot/places-2026-11-30.1...db.gz) has meta photo_base = https://edwh.github.io/interesting-rocks/ and 19 photo rows with relative src such as 'data/photos/geograph/1995331.jpg'. core/src/places/photos.ts photoUrl() resolves these against photoBase, so those photos come from GitHub Pages, not 'Wikimedia Commons or Geograph'. The notice names neither GitHub nor that its servers see the phone's address. (2) The notice does not say the app asks our own server or data host for the places files (server.md 11 item 2 says it must, and the DataUpdateJob in core/src/sync/dataUpdateJob.ts checks automatically, needsSignIn=false). (3) 'When you open a photo, it is fetched' is wrong: the photo is requested as soon as a place card opens (session 1: step F, thumb.wikimedia.org request on opening the card, before any tap on the photo). (4) 'Reports ... do not say where you are' while api.md lines 459-463 and core/src/reports/presence.ts:56 send distanceM (rounded up to 25 m, up to 500 m) from the place with accuracyM. (5) The notice does not list the upload.wikimedia.org host or t0.geograph.org.uk, which 6,801 and a few photos use, only the brand names.
- What should happen: Every host and trigger is in the notice: our server or data host (data checks), GitHub Pages for the copied Geograph photos (or those photos moved), OpenStreetMap, Wikimedia, Geograph, postcodes.io, with 'when a place card opens' for photos, and the report distance band stated.
- Evidence: python over the shipped db: photos src hosts {'https://thumb.wikimedia.org': 10629, 'https://upload.wikimedia.org': 6801, 'relative': 19}; meta photo_base 'https://edwh.github.io/interesting-rocks/'; example relative src 'data/photos/geograph/1995331.jpg'. Browser session build/review/ap/session.pw.ts log: '[F open card with photos] GET https://thumb.wikimedia.org/.../1280px-Fly-Angel.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail' at the moment the card opened. docs/app/design/server.md:649 versus the notice text (no mention of the server's data file).
- Suggested fix: Rewrite the bullets and keep the server's generated copy in step (node scripts/app/gen-server-privacy.mjs). Test: a notice test that lists every host the app can contact (a table in core/src/config) and fails when the notice lacks any of their names, plus a data build check that every photo src is an absolute Commons or Geograph address or the hosted copy is named.
- State: not fixed; second opinion pending

### AP-04 (major) The native libraries shipped in the APK are not in the licences list, and the design's android-licences.json and check-apk do not exist

- Requirement: REQ-13 (every source credited, licences of shipped packages listed); architecture.md section 12 item 3 (scripts/app/android-licences.json, checked by check-apk); O-ARCH-01 (play-services-location 'listed with its real terms')
- Where: mobile/app/assets/licences.json; mobile/modules/licences/index.ts; mobile/plugins/ir-alerts/android/build.gradle:48; mobile/android/app/build.gradle:57-64
- What happens: licences.json is made only from the JavaScript bundle. It has no entry for androidx.appcompat, androidx.coordinatorlayout, androidx.core:core-splashscreen, the Capacitor Android runtime, org.apache.cordova:framework, or com.google.android.gms:play-services-location:21.3.0, all of which the Gradle files pull into the APK. play-services-location is under Google's terms, not an open licence, and the Apache-2.0 libraries need their licence text shipped.
- What should happen: The licences screen lists these native libraries with their licence and text; a build check fails when a Gradle dependency has no entry.
- Evidence: grep -c -i 'androidx\|play-services\|cordova\|google' mobile/app/assets/licences.json prints 0; find . -name android-licences.json (excluding node_modules) finds nothing outside the docs; ls scripts/app | grep -i apk prints nothing (only check-licences.mjs exists, which covers npm packages); grep -rn 'android-licences' finds only architecture.md. Gradle: 'implementation "com.google.android.gms:play-services-location:21.3.0"', 'androidx.appcompat:appcompat', 'org.apache.cordova:framework'.
- Suggested fix: Add scripts/app/android-licences.json and merge it in mobile/modules/licences/index.ts; add the check-apk comparison against the resolved Gradle dependency list. Test: check-licences.test.mjs 'a Gradle dependency with no android-licences entry fails the check'.
- State: not fixed; second opinion pending

### AP-05 (minor) The outbox is not drained when the app comes back to the front

- Requirement: alerts.md 7.3 step 5 ('The page also drains at start and on every resume'); ux.md S-16 'Status freshness'
- Where: mobile/app/stores/alerts.ts:187-188 (appLife.onForeground only calls controller.setVisible(true)); mobile/app/lib/alerts/controller.ts setVisible
- What happens: Draining happens in stage B (handOver) and on the 'outboxChanged' event. A 'Mark visited' tapped on a notification while the page cannot take the event (WebView paused or process reloaded) is applied only at the next full start. Resume refreshes permissions and status and nothing else; takeTaps is also not read on resume.
- What should happen: On every foreground the page drains the outbox (apply, then ack, then setMarks) and takes any unconsumed taps.
- Evidence: grep -rn 'drainOutbox\|applyOutbox\|takeTaps' mobile/app --include=*.ts --include=*.vue (non-test) shows callers only in lib/alerts/handover.ts (stage B and data change) and the outboxChanged listener in stores/alerts.ts:132-144; appLife.onForeground (stores/alerts.ts:187) calls only setVisible, whose body (controller.ts) is refresh(): getCapabilities, checkPermissions, getStatus.
- Suggested fix: In onForeground call applyOutbox() and read takeTaps through the TapHandler. Test: store test 'a row left in the fake plugin's outbox while hidden is applied and acknowledged on foreground, and its place appears in marks.visitedIds'.
- State: not fixed; second opinion pending

### AP-06 (minor) Applying notification visits is not idempotent by row id (the design's applied_native_outbox table is absent), so a replayed row re-marks a place the person has since un-marked

- Requirement: alerts.md 7.3 steps 2 and 4 (record row.id in applied_native_outbox in the same transaction; a repeated row does nothing); the task's 'no second visited mark'
- Where: mobile/app/lib/alerts/outbox.ts createVisitedApplier (dedupes on 'place already visited' only)
- What happens: Applying only skips a row whose place is currently visited. If the acknowledgement fails (the ackOutbox call rejects) after the apply, the row stays native; if the person then un-marks the place, the next drain writes the visit again, with a day taken from the old atMs.
- What should happen: A row id once applied is never applied again, whatever the person did to the mark afterwards.
- Evidence: Scratch test build/review/ap/c.test.ts using the real drainOutbox and createVisitedApplier with FakeAlerts: first drain applies and ackOutbox throws; the place is removed from the visited set; second drain. Output: 'writes [ "p1", "p1" ] visited now [ "p1" ]'; expected the place to stay un-visited. grep -rn applied_native_outbox over code finds it only in alerts.md.
- Suggested fix: Add applied_native_outbox to the user database (with 30-day pruning) and make the apply one transaction with the visit. Test: outbox.test 'a row replayed after an un-mark writes nothing'.
- State: not fixed; second opinion pending

### AP-07 (minor) The in-app log's redaction of coordinates only covers numbers with four or more decimals

- Requirement: architecture.md section 10 / D-ARCH-27 and the privacy notice ('Your position is never sent'; the log is shareable from the developer corner)
- Where: core/src/log/redact.ts:6-8 (NUMBER = /-?\d{1,3}\.\d{4,}/g) and redactData
- What happens: A position written to the log with 3 or fewer decimals (about 100 m), or in the app's own integer form (lat5/lon5 micro-degrees), is kept as it is. I found no call that logs a position today (grep of log.* calls), so this is a gap in the guard rather than a leak in current code.
- What should happen: Anything that looks like a coordinate of the person is replaced, including integer 1e5 forms, or position-like keys are dropped by name.
- Evidence: Scratch test build/review/ap/d.test.ts: REDACT "fix 54.971,-1.612" -> "fix 54.971,-1.612"; "at 54.97 -1.61" unchanged; "lat5=5497120 lon5=-161230" unchanged; redactData({lat:54.971,lat5:5497120}) unchanged; only "fix 54.9712,-1.6123" -> "fix [num],[num]".
- Suggested fix: Redact by key name (lat, lon, lat5, lon5, position, fix) as well as by pattern and widen the pattern to two or more decimals next to a comma; test in core/src/log/log.test.ts with the inputs above.
- State: not fixed; second opinion pending

### AP-08 (minor) A used source is neither credited in the app nor in the README usage table (sheepfoldscumbria.co.uk, Goldsworthy layer, licence given as 'MIT (this project)')

- Requirement: REQ-13 ('every source is credited in the app'); README 'Usage rights' table (the compared list)
- Where: layers row 0 of the shipped database; mobile/app/components/about/CreditsView.vue (renders attribution and licence only, not `source`); README.md lines 91-102
- What happens: Layer goldsworthy has source 'sheepfoldscumbria.co.uk grid references, Wikimedia Commons, hand placement', licence 'MIT (this project)' and attribution 'Photos credited individually (Wikimedia Commons, Geograph).' The credits page shows the attribution and licence but never the `source` column, so sheepfoldscumbria.co.uk is not credited. The README table does not list it either. Ghost signs and other layers' sources are in the table, so this one is the exception.
- What should happen: Either the source is credited (and in the README table with the permission or licence it is used under) or its use is removed.
- Evidence: python over the shipped db: layers idx 0 -> ('goldsworthy', ..., source 'sheepfoldscumbria.co.uk grid references, Wikimedia Commons, hand placement', licence 'MIT (this project)', attribution 'Photos credited individually (Wikimedia Commons, Geograph).'). Scratch test build/review/ap/b.test.ts (buildCredits over all 18 real layers): 'problems []', every attribution and licence equals the manifest value, but the goldsworthy line has no link and no mention of the source. grep -n -i sheepfolds README.md prints nothing.
- Suggested fix: Add the source and its terms to the README table, show `source` (or put it in the layer attribution) on the credits page. Test: credits test 'every source named in a layer's source column appears in the README table and on the credits page'.
- State: not fixed; second opinion pending

### Examined and found sound
- Request inventory, static: grepped mobile/app, core/src, plugins and the Android main folders for fetch, XMLHttpRequest, new Image, CapacitorHttp, WebSocket, @font-face, url(), link and import. Hosts that can be contacted: tile.openstreetmap.org (OsmLayer), thumb/upload.wikimedia.org, t0.geograph.org.uk and the photo_base host (photos), api.postcodes.io (geocoder, GET only), and the app's own origin. Fonts are bundled woff2 files (fonts.css), no network font, script or style host, no analytics, no remote style or glyph files (overview.pmtiles is bundled).
- Request inventory, live: headless Chromium (DISPLAY empty) on the generated e2e site, every request logged with headers (build/review/ap/session.pw.ts, session2, session4). Nothing third-party was requested at start, on the Welcome sheet, at the first map view, or while zooming 6, 8 and 9. First tile requests came at zoom 10 (15 tiles). Postcodes.io was asked once, on Enter, and not while typing. Alerts in while-open mode made only the lead place's photo request when the card appeared.
- Tile rules: no tile below zoom 10 (zoom 6, 8, 9 gave none); with online detail switched off no tile at zoom 13 or 15 (session4: 'tiles with detail off 0'); tile layer asks only for the viewport (3 by 5 tiles), no prefetch, no offline store in OsmLayer; app user-agent token set by appendUserAgent in capacitor.config.json; the map attribution '© OpenStreetMap contributors' showed at zoom 5, with tiles on and with detail off.
- Alerts set-up state machine (setup.ts) against alerts.md 8.2: order of rules, refused-for-good routes to the phone's settings, approximate counted as refused, permission asks only from the explainer buttons in AlertsPage/SetupCard (grep of requestPermissions callers), refresh on resume; the existing 130 alert unit and component tests pass.
- Hand-over order (configure, setDataFiles, drainOutbox, setMarks, takeTaps, getStatus) is as designed in handover.ts; apply-then-ack order is right; a row for an already visited place is acknowledged without a second write; native replace keeps visits with unacknowledged rows (AlertStore.kt:156).
- Taps: TapHandler de-duplicates by tapId across cold (takeTaps) and warm (event) routes, handles taps one after another, and acknowledges even when the action fails.
- While-open engine: one card at a time (controller.showCard), card cleared when the app is hidden outside exploring, Not now goes through engine.onAction in the while-open path, buzz suppressed for quiet; card draws a photo only with a credit (NearbyCard.photo computed, creditFor).
- Default layers that buzz are exactly the 13 listed in ux.md S-16 (core/src/alerts/defaults.ts); quiet hours 22:00 to 07:00 on; highlights and unvisited on.
- Usage rights: all 18 layers appear on the credits page with the manifest attribution and licence, licence links for ODbL, CC0, OGL and PDDL (buildCredits over the shipped layers, no problems); 17,449 shipped photo rows all have artist, licence and page; none of Atlas Obscura, Megalithic Portal, Woodland Trust Ancient Tree Inventory, Street View or the Milestone Society database appears in code, scripts or data as a source (only incidental words in photo titles and notes); fonts (Newsreader, IBM Plex Sans and Mono, OFL-1.1) and JS packages are listed with texts.
- Position kept on the phone: the told-places store keeps place coordinates and times, not the person's; no logging call writes a position; backup rules include only the user database (meSQLite.db), so the alerts database, preferences and the places stay out, as the notice says; network security config forbids cleartext in release.
- Debug commands are parsed only when the build is not release (links.ts debug hook, DebugCommands header).

### Not examined
- The Kotlin plugin itself beyond the outbox and marks (ExploreService, FusedLocationSource, Notifier, PictureFetcher): no emulator or Robolectric run, so notification pictures and their credit on the lock screen, the real Android permission dialogs and the 'asked_' flag logic were not exercised.
- Whether CapacitorHttp (postcodes.io lookups on a phone) sends the app's user-agent token; only the browser adapter was run.
- The real first-run automatic data update request to the data or server address: the e2e site's check did not fire within a 35 s session, so its timing and headers are not inventoried.
- Community status requests (stores/reports.ts watchPlace sends the open place's id to the server with a device identity): the function exists but no screen calls it yet, so nothing was observed; once wired, the place being looked at goes to our server without sign-in and the notice does not say so.
- Tap handling with a real Android intent (FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, Recents, rotation) and a tap arriving between takeTaps and addListener in stageB (the listeners are added after the hand-over; a tap in that gap is replayed only at the next start).
- The notification's own credit rule for pictures (alerts.md 6.5) on the native side, and the server's own privacy page and delete flow.
- Photo viewer credit on the phone with real data; only the fixture build was driven, plus a data check that every shipped photo row has artist, licence and page.

