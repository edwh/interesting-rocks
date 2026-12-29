# Proposing a new place (REQ-23, decision I-32)

Owner: this file. It settles what I-32 left open. Where it changes another design file (`server.md`, `api.md`, `ux.md`,
`data.md`, `architecture.md`, `testing.md`, the privacy notice, the store files), the build step that does the work
brings that file into line; until then this file wins for proposed places. Written 10 December 2026 and built the
same day by the plan of section 9: steps 1 to 9 are merged, and step 10 (the release, as version 0.5.0) was begun at
16:13 UTC; where it stands is in `../handover.md`. Stage two (step 11) is not built.

The owner's words: "For later: submit a new place. User should always see their own submissions even if rejected but
need review before public." (9 December 2026). "Does it let you add places yet?" (10 December 2026). How he works:
"Don't let best be enemy of the good"; "No need to worry about tile load until we have actual users". So this is the
smallest thing that can ship, at the scale the app has (three accounts, one small server).

## 1. Scope and stages

| Stage | What is in it | Why |
|---|---|---|
| **One: propose, see, review, publish** | Signed in, a person adds a place the map does not have: where (their phone's position or the cross of pick mode), which layer (or "I am not sure"), a name, a note, the day they saw it. It is theirs at once, offline too: on their map as a square pin, in the list, in Your places ("Added by you"), on every phone they sign in on. The owner accepts it (correcting name, layer and position if he likes) or does not, with a reason, on a new review tab. An accepted place reaches everybody at the owner's next data update, credited "Added through Interesting Rocks", under CC0. | It is all REQ-23 asks, and each part reuses something built: pick mode, the agreement screen, the outbox pattern of photos, the review pages, the corrections export. |
| **Two: photos with a proposal** | Up to four photos on the proposal form, through the photo feature as built (E29 with `place.id` the proposal's place id), checked with the place on the same tab. | Photos are tied today to a visit log and a public place; joining them to a place that is not public yet is a step of its own. Stage one ships sooner without it. |
| **Later, if asked** | Editing a proposal after sending (stage one: remove it and add it again); comments (REQ-22 stage B, after this); places outside the map's area. | Small or unasked. |

**Outside Britain and Ireland: refused.** A proposed position must lie in the box every position of the map lies in
(lat 49.8 to 61, lon -10.7 to 2; the build, the report rules and `apply-corrections.mjs` all use it). Outside it the pick
bar says so and Use this position is disabled. Reasons: the build drops any place outside the box; every layer's
sources stop at these coasts; one reviewer cannot check places abroad. Widening it later is the box in those places.

## 2. The person's side

1. **Where "Add a place" is found.** Not on the map: nothing is added there for the many who only look. (a) The
   Menu, a row `menu.add_place` after Your places. (b) Your places, a third tab "Added by you" with an Add a place
   button. (c) The list (S-07): under `empty_view` and `empty_near`, and at the foot of a list in those modes, the line
   `list.add_missing`. While the server's `features.places` is absent all three are hidden (places already made stay).
2. **Account.** Signed out, every way in goes to sign-in with `propose.signin_needed` and carries on after (I-25). A copy
   with no server address shows `propose.noserver` and nothing else.
3. **The agreement, once.** Before the first proposal, and whenever `PLACE_AGREEMENT` rises, the agreement layer
   (`LAYER.AGREE`, the photo agreement's component with the `place_agree.*` words; section 6). "I agree" records
   `ir.places.agreement` `{version, atMs}` on the phone and carries on; "Not now" goes back with nothing made. No name is
   asked: places carry no personal credit.
4. **Placing it: pick mode as built** (`LAYER.PICK`, the "wrong place" report's cross; `pick.new_text` in place of
   `pick.text`). The map starts on the person's last fix of the last two minutes at zoom 17, else where it is. The bar
   has Use this position, Use my position (±n m; needs a fix of 50 m or better, the rule of a report's `position`,
   else `position.rough`) and Cancel. Use my position gives `method: "gps"` with `accuracyM`; the cross gives `method:
   "map"`. Outside the box: `pick.out_of_area`. Back from pick mode cancels the whole proposal (nothing typed yet).
5. **The form** (`LAYER.PROPOSE`, full height, over the map; Back with anything typed asks `propose.discard_*`):
   - **Where**: `propose.where_gps` or `where_map`, with Change (back into pick mode, the form kept).
   - **Already on the map nearby**: the places within 150 m of the position, from `PlacesStore.within` (every layer,
     whatever the filters), and the person's own proposals within 150 m, nearest first, at most five, each with its
     mini pin, name, layer and distance (`near_row`). A tap on "This is the one" (`near_same`) throws the form away
     (asking first if anything was typed), opens that place's card and shows the snackbar `propose.same_snack`: the
     person logs a visit there, where "the pin is in the wrong place" already exists. An own proposal in the list reads
     `near_mine` and opens its own card. With none: `near_none`. The list the person saw is sent as `nearby`.
   - **Which layer**: rows of the 18 open layers (section 3.3), grouped by family in the data's order, each with its
     pin glyph, name and the layer's one-line description from the data, and last "I am not sure" (`layer_unsure`).
     Under them `layer_closed`. One must be chosen (not sure counts).
   - **Name** (2 to 120 characters after trimming, at least one letter, no control characters, no `://`, `www.` or
     `@`: `name_bad`). **Note**, required: 10 to 500 characters by the rules of a report's note (`note_short`,
     `note_left`, `note_warn`). The note is published with the place as its description once it is accepted, edited
     or not by the reviewer (decision I-53, 10 December 2026: the owner's "Note when adding will be public, may be
     edited."; until then this file kept the note for the reviewer alone). **Seen on**: today, or a date by the native picker, up to 400 days back.
   - **The phone's position**, only when the place was put by hand: the tick `fix_send` (on by default, remembered with
     the report's tick, which it shares) and `fix_hint`; the fix by the rule of api.md 8.0.4 (`reportFix`). With
     `method: "gps"` no separate fix is sent: the position is the fix.
   - `own_line` above Send. The tick `also_visited` (on): the place is marked visited, on the day seen, once it is on
     the map (section 3.4).
   - **Send** saves the proposal on the phone and closes the form onto the map, centred on the new square pin, with
     `propose.saved` (or `saved_offline`). Sending happens in the background (section 3.2).
6. **How a proposal looks.** *Pin*: a 20 px rounded square (corner radius 5 px), never a circle, so it differs from every
   public pin at every size; fill the layer colour (not sure: `--muted` with the new glyph `ask`, a question mark drawn
   as SVG); glyph white; 2 px white rim; shadow as a pin. Waiting to send and waiting to be checked: a 2 px dashed
   `--ink` ring outside the rim. Accepted: no ring. Not accepted, not checked in time, taken off the map: white fill,
   glyph in the layer colour, the whole pin at 45 per cent opacity. No visited or wanted badge ever (a proposal cannot
   be marked, section 3.4), which keeps it apart from the marks too. Drawn as DOM markers on a pane of their own above
   the public pins and below the position (z-index 640), never clustered, whatever the filters, with the label
   `place_mine.pin_label`; selected as any pin. *List* (S-07, view and near modes, the accessible equivalent of the map,
   I-12): own proposals in the view or the distance merged in by distance, with the square mini pin and `badge` and the
   state word. Not in search results or the want-to-visit list. *Your places*, tab "Added by you": newest first, the
   same row. *The proposal's card* (`MyPlaceCard`, the place card's sheet): name, layer or `layer_none`, `badge`, the
   state line (with reason, and `changed` when the owner changed something), `added_on`, the position line, the note
   under `note_head` with `note_public` (`note_private` for a place sent under the first rules, agreement 1, and
   neither line when the version is not known; the version is the row's own record's or, for a row learnt from E40, the
   item's `agreement.version`, read again with each listing; review 4, P4),
   Directions and Which way? as on any card, and Remove. No photos, marks, Log
   a visit, community status or share. *My reports* is unchanged: a proposal is not a report. When the place is on the
   map for everyone (section 3.4) the row opens the public card, which says `card.added_by_you`.
7. **Offline** from the moment it is made: the row, the pin, the card and the list work with no connection; it is sent
   when there is one.
8. **Removing.** Remove on its card or row, with `remove_title` and the body for its state: not sent yet, deleted from
   the phone; sent and not accepted (waiting, not accepted, expired, taken off), queued as a removal (E41) and gone
   from the server; accepted, `remove_accepted`: the place stays on the map with nothing linking it to the person,
   and the row goes from their list. In every case the row leaves this phone at once and their other phones at the
   next refresh.
9. **Limits** (the server's, section 4.4): 10 a day (`limit.day`: kept, sent later); 20 waiting to be checked
   (`limit.pending`: kept, tried again every 6 hours); 500 held in all (`limit.total`: failed, the person removes
   some); the same name within 25 m of one of their own waiting or accepted (`err.exists`: failed). Rules broken
   (an old app, a bad record): `err.invalid`. A failed row shows its words and Remove; one failed by
   `agreement_outdated` shows Send again, which goes through the agreement first.

## 3. One's own places on the phone

### 3.1 User database migration 6 (`my_places`)

```sql
CREATE TABLE my_places(
  client_id    TEXT PRIMARY KEY NOT NULL,   -- UUIDv7; the place id is 'ir-' || client_id
  account      TEXT,                        -- the syncId it was written under (I-36)
  state        TEXT NOT NULL,               -- queued | sending | sent | failed | removing
  body         TEXT NOT NULL,               -- the E39 record as sent
  name TEXT NOT NULL, layer TEXT, lat5 INTEGER NOT NULL, lon5 INTEGER NOT NULL,    -- as sent; layer NULL: not sure
  server_state TEXT, reason TEXT, decided_day TEXT,                               -- from E40
  final_name TEXT, final_layer TEXT, final_lat5 INTEGER, final_lon5 INTEGER,       -- as accepted, from E40
  on_map       INTEGER NOT NULL DEFAULT 0,  -- the active places database holds 'ir-' || client_id
  mark_visited TEXT,                        -- day to mark it visited once on the map; NULL when done or not asked
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER, last_error TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX my_places_account ON my_places(account, created_at);
```

Drawn from the final columns when set, else the sent ones. No drafts: an unsent form is kept only while the layer is
open. Shared phone (I-36): rows are written with the signed-in account, sent only under it, shown only for it (signed
out: the last account's), and deleted by `pruneAside` with the other rows of an account not seen on this phone for 90
days. Deleting the account deletes its rows from the phone.

### 3.2 Sending and refreshing: endpoints of their own, not the sync endpoint

E10 carries rows keyed by `(kind, placeId)` decided by last writer; a proposal is a record whose state the server
decides, so it follows the photo pattern. A new job `places`, after `photos` (architecture.md 8.3), signed in and
online: sends each `queued` row of the signed-in account, oldest first, one at a time (E39, the client id as the
idempotency key; a row found `sending` at start is `queued` again), and each `removing` row (E41; 2xx or 404 deletes the
row). A row is marked `sending` by an update that holds only while it is still `queued` as picked, and Remove deletes an
unsent row only while it is as read, so a place removed in between is never sent and one being sent is never deleted
from under the job (review 4, A4). Retries by the one retry policy, except `place_limit` with `reason: "pending"`, tried again after 6 hours. Then,
at start, after sign-in, on opening Your places or a proposal's card, and at most once in 10 minutes, it reads E40 to the
last page and updates `server_state`, `reason`, `decided_day` and the final columns; a row of this account in state
`sent` that a complete listing does not name was removed on another phone and is deleted; a listed proposal unknown to
the phone (made on another phone) is inserted as `sent` with the body E40 returns.

### 3.3 Which layers are open

| Open to proposals (18) | Closed (11), and why |
|---|---|
| `artwork`, `prehistoric`, `wells`, `greenman`, `follies`, `milestones`, `mills`, `lighthouses`, `estate`, `street`, `village` (the last five added 24 Dec 2026), `trees`, `caves`, `rocks`, `plaques`, `warmemorials`, `ghostsigns`, `museums` | `goldsworthy`, `gormley`: one artist's works, kept by hand. `landart`, `writers`: curated collections with their own criteria (a sculpture goes in Public art, a plaque to a writer in Plaques). `listed`: a building is listed by the official register, not by a person. `boundarystones`, `waysidecrosses`, `tollhouses`: the Milestone Society's own records, used by permission (added 19 Dec 2026). `benchmarks`: Ordnance Survey's own archive. `benches`: OpenBenches' records; a new bench is added there and arrives with the next refresh (both added 24 Dec 2026). |

The list is one shared fixture, `core/fixtures/places/open-layers.json`, read by the app and the server; a test fails
when a key is not in `scripts/layers.config.json` or a layer of the config is in neither list. The reviewer may accept
into any of the 29, closed ones included.

### 3.4 Before and after acceptance

| | A proposal not on the map | Once the public data holds its id |
|---|---|---|
| Map | the square pin | the ordinary pin only; the square is no longer drawn |
| List, view and near | merged in, marked | an ordinary row |
| Search, want-to-visit list | not shown | as any place |
| Places near me | shown in the list's near mode | as any place |
| Nearby alerts | never buzz (the native engine reads only the points file; the person was just there) | as any place |
| Visited, want to visit, Log a visit | not offered | as any place; "Mark it visited" written now (below) |
| Card | `MyPlaceCard` | the public card, with `card.added_by_you` |

**The permanent id** is `ir-` followed by the proposal's client id (a lower-case UUIDv7): 39 characters, within the
place id rules of api.md (D-API-08) and data.md 1.5, of a kind no source makes (the build fails if any other record
has an id starting `ir-`). It is fixed when the person presses Send, so phone, server, export and data agree on it from
the start and nothing is matched by name or distance. Decision I-46.

**No duplicate pin, ever.** `on_map` is worked out from the active places database (`numbersForIds` over the
account's rows) at start and by the data installer after it swaps in new data and before it asks the map to rebuild;
the square is drawn only while `on_map` is 0. The phone trusts the data over E40: a place in the data is on the map
whatever the server last said. On the change to 1, if `mark_visited` is set and that account is signed in (`canWrite`),
a visited mark with that day is written (synced as usual) and the column cleared. Marks, logs and photos made on the
public place are keyed by the same id from then on, so nothing has to carry across; and since no mark exists before,
reconciliation (data.md 7) needs no change. A place later taken out of the data becomes an orphan as any removed place.

## 4. The server

### 4.1 Migration `0006_proposals.sql`

```sql
CREATE TABLE proposals (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT    NOT NULL UNIQUE,                 -- client UUIDv7, unique over all accounts; place id 'ir-' || id
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- NULL once released (4.6)
  layer      TEXT,                                    -- NULL: not sure
  name       TEXT    NOT NULL,
  note       TEXT,                                    -- NULL once released
  lat5 INTEGER NOT NULL, lon5 INTEGER NOT NULL,
  method     TEXT    NOT NULL CHECK (method IN ('gps','map')), acc_m INTEGER,
  fix_lat5 INTEGER, fix_lon5 INTEGER, fix_acc_m INTEGER,         -- the phone's position; NULL once released
  seen_day   TEXT    NOT NULL,
  nearby     TEXT    NOT NULL DEFAULT '[]',           -- JSON: what the phone showed
  data_version TEXT,
  agreement  INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  body_hash  BLOB    NOT NULL,
  flags      INTEGER NOT NULL DEFAULT 0,              -- 1 url, 2 email, 4 phone in the note, as reports
  state      TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','expired','taken_down')),
  reason     TEXT,
  final_layer TEXT, final_name TEXT, final_lat5 INTEGER, final_lon5 INTEGER, about TEXT,   -- as accepted
  created_at INTEGER NOT NULL, decided_at INTEGER,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  exported_in INTEGER REFERENCES export_batches(id),  -- the batch that published it
  removed_in  INTEGER REFERENCES export_batches(id)   -- the batch that took it out again
);
CREATE INDEX proposals_queue ON proposals(created_at) WHERE state = 'pending';
CREATE INDEX proposals_user  ON proposals(user_id, seq DESC);
CREATE INDEX proposals_pos   ON proposals(lat5, lon5);
```

`STRICT`, as every table. It runs whether or not `PLACES_ENABLED` is set.

### 4.2 Endpoints (api.md gains section 19, written there in build step 2)

| # | Method and path | Who | What |
|---|---|---|---|
| E39 | `POST /v1/places` | account | Body (16 KB): `{ v: 1, id, layer?, name, note, pos: {lat, lon, method, accuracyM?}, fix?, day, nearby: [{id, name, layer, distM}] (0 to 5), dataVersion?, agreement: {version, atMs}, client }`. Rules: `id` as a report's; `layer` absent or in the open list (422 `invalid`, `reason: "layer_closed"`); `name` and `note` as section 2; `pos` in the box, `accuracyM` 1 to 50 for `gps`, absent for `map`; `fix` only with `map`, by api.md 8.0.4; `day` as a report's; `agreement.version` must be `PLACE_AGREEMENT` (422 `agreement_outdated`). Canonical form and hash as reports. Same id and hash from the same account: 200 with the stored item; any other stored id: 409 `id_conflict`. Then the limits (4.4). 201 `{ place: <E40 item> }`. Errors: 400, 401, 403, 409 (`id_conflict`, `place_limit`, `place_exists`), 413, 415, 422, 426, 429. |
| E40 | `GET /v1/me/places?cursor=&limit=` | account | Own proposals in every state, newest first, `limit` 1 to 500: `{ places: [ { id, placeId, state, reason, layer, name, note, pos, fix, day, createdDay, decidedDay, final, agreement } ], next }`, `final` being `{layer, name, pos}` once accepted, else `null`, and `agreement` `{ version }` the rules it was sent under (added 11 December 2026). Released rows are not listed. |
| E41 | `DELETE /v1/places/{id}` | account | The sender removes it: a row never exported and not accepted is deleted; any other is released (4.6). 200 either way, idempotent; unknown or someone else's: 404 (the phone treats it as done only after reading E03 again and finding `features.places` on: with the feature off the route is missing and also answers 404, so the removal is kept and sent again; decision I-79). The phone sends queued removals before anything new, so a send that keeps failing never holds one back. |
| E42 | `GET /v1/review/places?state=&cursor=&limit=` (`state` `pending` or `accepted`) | reviewer | Pending oldest first (authors neither muted nor sandbox), or accepted newest first: everything of the row but `user_id`, with `author` (the 6-character handle), `history` `{accepted, rejected, pending, reports, accountDays}`, `fix` with `distanceM` and `bearing` from the proposed position, each `nearby` with `bearing`, and `others`: proposals of any account within 150 m, pending or accepted, with name, layer, distance, bearing, state and handle. |
| E43 | `POST /v1/review/places/decisions` | reviewer | `{ item, decision, name?, layer?, lat?, lon?, about?, reason? }`, `decision` one of `accept`, `reject`, `take_down`, `undo`. `accept` needs a layer (any of the 18) and takes the name (2 to 120), position (in the box, within 5 km of the sent one) and `about` (0 to 1,000 characters, the published description) given, else the sent ones; it writes the final columns. `reject` and `take_down` need a reason: `exists`, `unconfirmed`, `no_layer`, `private`, `outside`, `copied`, `rules`. `take_down` is for accepted places. `undo` returns an accepted place to pending while it is not exported and still has its sender, and a rejected one within 24 hours. Item errors as E23. Mute is E24, by handle. |
| E44 | pages | reviewer by cookie | `/review/places` (E42 as HTML: tabs Waiting and Accepted; per place the form of E43 with the fields filled; the reasons as a list; the `geo:` links of I-33 for the position and the fix) and `/review/places/decide` (form post, CSRF field). A tab "New places" on every review page. |

E39 to E44 exist only while `PLACES_ENABLED=1`; otherwise 404. E03 `features` carries `"places": true` then (and
`"photos": true` as now); with neither on there is no `features` key. Comments (photos.md 16 step 15 named E39 to E42 for
them) take the next free numbers when they are built.

### 4.3 States

`pending` (E39) to `accepted` or `rejected` (E43) or `expired` (90 days undecided, by the daily prune); `accepted` to
`taken_down` (E43) or back to `pending` (undo, as above); `rejected` back to `pending` (undo, 24 hours). Removal (E41) is
not a state: the row is deleted or released.

### 4.4 Limits and duplicates

| Limit | Value | Answer |
|---|---|---|
| Per account per day | 10 rows created in the last 24 hours | 429 `rate_limited`, Retry-After to the oldest's 24 h |
| Waiting | 20 `pending` per account | 409 `place_limit`, `reason: "pending"` |
| In all | 500 held per account | 409 `place_limit`, `reason: "total"` |
| Rate | `place_user`: bucket 10, 1 a minute | 429 |
| Duplicate of one's own | a `pending` or `accepted` row of the same account within 25 m whose name folds to the same (lower case, letters and digits only) | 409 `place_exists` |

Duplicates of other people's proposals and of places on the map are the reviewer's to see (E42 `others` and `nearby`)
and the build's to catch (section 5.3). The server holds no copy of the places database and reads none.

### 4.5 Review, notice, what is public

A tab "New places" on the review pages, its own queue; the report queue and its window are untouched. The reviewer sees
the name, the layer chosen or "not sure", the position with its method and accuracy or "placed by hand", where the phone
was (distance, direction, accuracy), the places on the map nearby as the phone showed them (with the data version), other
proposals nearby, the note with its text flags, the day seen and sent, and the sender's handle and history. He accepts
with the power to correct name, layer and position and to edit the description, which the page fills with the sender's
note on one line (I-53; left empty, with a line saying why, for a place sent under the first rules, agreement 1, which
promised that the note would not be published), does not accept with a reason, takes an
accepted place off the map, or mutes the sender (whose proposals then leave the queue; the sender is not told).

**The review notice** (I-40) counts one more kind by the same rules: pending proposals of accounts neither muted nor
sandbox numbered above the `meta` row `review_notice_place_seq` (written with the others while places are on). Words
`mail.notice.places_*`; still counts only.

**What is public, and when.** Nothing on the server is ever public: no endpoint serves another person's proposal. An
accepted place reaches other people only through the owner's next data update (section 5), one source of places for
the map, the website's map and the alerts alike. Serving accepted places from the server at once would give the map a
second source of places with its own drawing, search, alerts and offline rules, and nobody has asked for a place to
appear within the hour. The sender sees "accepted" at once and their own pin stays meanwhile. Decision I-46.

### 4.6 Settings, deleting, download, prune

- **Settings** (server.md 12): `PLACES_ENABLED` (empty: off), `PLACE_AGREEMENT` (1).
- **Released**: `user_id`, `note`, `fix_*` and `nearby` cleared; and since 11 December 2026 (finding P8 of the review of
  10 December) the position as sent replaced by the final one where the reviewer moved it, `acc_m` cleared, `method`
  `map`, `agreed_at` 0 and `created_at` cut to its day; the place itself (sent and final name, layer, final position,
  `about`, days, state, batches) kept with nothing linking it to a person. Released rows are never listed to anyone
  and never undone.
- **Deleting an account** (server.md 10.2, a new step 3b): each of its proposals is deleted if it was never exported
  and is not accepted, otherwise released. Accepted places are facts about the world, not the person's work in the way
  a photo is (I-43 deletes photos): they are in the map's data under CC0 with no name, the notice already says that
  "corrections already used on the map stay, with nothing linking them to you", and the new words say the same of
  places. Decision I-45.
- **Download of my data** (E19) gains `places`: every own row as E40 gives it, `fix` and `note` included.
- **Prune**: `pending` older than 90 days becomes `expired`. Nothing else is deleted by age.

## 5. Into the map's data

### 5.1 Publishing (places-current and places-published, decision I-92)

The server marks a place as published only once the data holding it has gone live, so a failed or undone data run
loses nothing. `export-corrections` holds the corrections only (version 2) and never writes or marks a place. Files of
version 3, written before 29 December 2026, also held `places` and `removed`; `apply-corrections.mjs` still reads them.

`rocks-server places-current` reads and marks nothing. It prints every app-added place that should be on the map now,
published before or not, sorted by id:

```json
{"places":[{"id":"ir-0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f","layer":"plaques","name":"Harbour wall plaque","ll":[54.12345,-3.23456],"about":"Brass plaque left of the harbour steps.","added":"2026-12-12"}]}
```

A place is listed when `places.Goes` holds: accepted (the owner's values, `about` only when written, `added` the day of
acceptance); or waiting, sent under agreement 3 or later (any version with `SHOW_OLD_UNCHECKED`), with a layer chosen,
from an account neither muted nor the store reviewer's (the values sent, the note as `about` under agreement 2 or later,
`added` the day it arrived); or waiting, already published and released by its sender. A refused or taken-down place
is simply absent. The rule of 20 (`places.UnreviewedMax`): when more than 20 of an account's unreviewed places have
never been published, those wait for the owner and are left out; accepted and published places always go. (The
account's own limit of 20 waiting places keeps it at the rule today; the rule holds should that limit rise.) The weekly
run replaces its whole list (`scripts/layers/app-places.json`, keyed by id as `{ layer, name, ll, about?, added }`) with
it at every run. No handle, note of a released place, fix or account is printed (REQ-14).

`rocks-server places-published [--none]` reads `{"ids":["ir-..."]}` on stdin: the app-added places in the data that has
just gone live, called only after the publish has been read back. In one transaction it sets `exported_in` (a new
`export_batches` row, file `places-published`) where it is missing, `removed_in` for a place published before and now
absent, and clears `removed_in` for one that is back; it prints `published N, removed N, back N`. The same list twice
changes nothing. It refuses, changing nothing: input that is not that object (or over 100,000 ids), an id that is not
`ir-` and a UUIDv7, an id this server does not know, and an empty list while places are published unless `--none`.

### 5.2 What the owner runs

`rocks-server export-corrections`, then `node scripts/layers/apply-corrections.mjs FILE --write`, for the corrections;
the places come from `places-current` in the weekly run (scripts/checker), which publishes the data and then calls
`places-published`. `apply-corrections.mjs --app-places PATH` still writes the `places` and `removed` of an older file
(version 3). Corrections to an added place later come in `changes` and go to `overrides.json` by id, as for any place.

### 5.3 How the build takes it in

A source "added through the app" within each layer, not a layer of its own: a place belongs to the layer of what it is,
with its pin and filters. `build-layers.mjs` reads `scripts/layers/app-places.json` and, after a layer's own sources and
claims, adds its entries as records `{ id, name, ll, about, src: "interesting-rocks <id>", fetched: added, photos: [] }`,
each a highlight (tier 1), as a curated layer's places are, since each was checked by hand on the review page. (Built as
tier 2 by the bulk layers' rule, no photo, an accepted place was hidden by "Highlights only", which is on by default:
after the data update its sender's square went and no ordinary pin came, so the sender no longer saw their own place,
and nobody else did either. Found by BE-PLACE-04 on 10 December 2026.)
`stableId` returns the `ir-` id for such a `src` first, and a curated layer's slug of it is the same string, so the id
survives every rebuild. Added places are never claimed by another layer (the reviewer chose). Before adding one, the build
looks for a record of the same layer within 50 m with the same name (its `sameName`): if one exists, a source now lists
the place; the added one is left out and the build prints `!! app place <id> is now <other id>: add "<id>": "<other
id>" to scripts/layers/id-aliases.json`. The owner adds that line, so phones relink marks by alias (data.md 7); without
it, reconciliation's same-name search within 150 m usually relinks them anyway. The build fails if a record from any
other source has an id starting `ir-`. The manifest's attribution of a layer holding added places ends with "Places added
through Interesting Rocks (CC0).", and CC0 is among `dataLicences`.

**Taking a mistake out.** Before export: the reviewer's undo, or Take off the map. After: Take off the map writes it
into the next export's `removed`, `apply-corrections` deletes it, and the next data update takes it from every phone
(an orphan for anyone who marked it, as any removed place). The sender sees `taken_down` with the reason.

### 5.4 Credit and licence

Credit: "Added through Interesting Rocks." on the card of any place whose id starts `ir-` (`card.added_app`, worked
out from the id, so no data column is needed), and the layer attribution above. No proposer's name: a place is a fact,
not a creative work as a photo is; there is no credit name to check for rules; and account deletion then needs no change
to published data. Licence: **CC0 1.0**, the terms of Wikidata, under which the name, position, layer and description are
published; it sits with every licence the layers already carry and lets the owner pass added places on to Wikidata or
OpenStreetMap. The agreement says so and is recorded with each proposal. Decision I-44.

## 6. Usage rights and the stores

**The agreement** (`place_agree.*`, section 7), before the first proposal and when `PLACE_AGREEMENT` rises, through the
photo agreement's mechanism (one layer, "I agree" is the act, version and time recorded on the phone and with each
proposal). On the form, one line (`propose.own_line`): "Only what you saw yourself. Do not copy from other maps, books
or websites." The rules page (`/rules`, in-app) gains a part for places (`page.rules.places_*`).

**What Google and Apple require** (Play's User Generated Content policy, App Review 1.2, as photos.md 9.1): terms
accepted before posting (the agreement); objectionable content defined (the rules); filtering before posting (every
place is checked before anyone else sees it); reporting (any public place, added ones included, takes a visit log: "it
has gone", "something else is wrong", a note); blocking users (an added place carries no name and nothing of its sender,
so there is no user to block; the owner's mute stops a sender); published contact (as now).

**Store declarations: no answer changes.** Play Data safety "Location, Precise" and "Other user-generated content" are
already Yes, collected, not shared, optional, app functionality; their reasons add "and a place the person proposes,
with the phone's position when placed by hand". App Store privacy "Location, Precise" and "User Content, Other User
Content" are already Yes and linked; reasons the same. The content rating's user-content answers (users interact; report
and block Yes) stand. The location permissions declaration already names "Location tagging by user". App Access and App
Review notes add: "New places: Menu, Add a place; checked on the review pages before anyone else sees them." No new
permission or purpose string.

**The privacy notice** (`core/text/privacy.en-GB.md`; final words, entered in build step 1):

In **What leaves your phone, and when**, a new item after the one about photos: "- If you add a place: its name, the layer
you chose, your note, the day you saw it, where you put it and how (from your phone's position with its accuracy, or by
hand on the map), the places the app showed you nearby and your agreement to the rules for places go to our server. If
you put it by hand, your phone's own position and its accuracy go too, unless you untick that."

A new section after **Photos you send**:

"## Places you add

The person who looks after the map checks every place before anyone else sees it. Until then, and if it is not
accepted, only you and that person see it, and the app keeps showing it to you, with the reason, until you remove it. An
accepted place joins the map for everyone at the next update of the places, marked as added through Interesting Rocks
and not with your name. Its name, position and layer, and your note as the description of the place, are then
published under Creative Commons Zero (CC0), so anyone may use them, and copies already made cannot be taken back. The
person who checks the place may edit your note first, or leave it out. Where your phone was and who sent the place are
never published. A place sent from an older version of the app, whose rules said the note would not be published,
keeps that: its note is not published. Our reason for holding them is to keep the map right and add to it (our
legitimate interest), and you choose each place you send.

You can remove a place you added at any time in the app. Before it is accepted, that deletes it from our server. After,
it stays on the map as a fact about the world, and our server keeps only the place itself, with nothing linking it to
you."

In **Keeping and deleting**, the second and third sentences become: "We delete your account, your reports, your photos
(accepted ones too) and the places you added that were not accepted, within 30 days. Counts, corrections and accepted
places already on the map stay, with nothing linking them to you." The date line becomes the day the build is released.

## 7. Texts (entered in build step 1, 10 December 2026)

The words are no longer kept here: they live in `ux.md`'s word tables, beside their screens, from which
`core/text/en-GB.json` and the server's copy are generated. S-02: `menu.add_place`, `menu.add_place_sub`. S-07:
`list.add_missing`. S-08: `card.added_app`, `card.added_by_you`, and the `place_mine.*` table (the proposal's card,
its pin, states, reasons and Remove). S-11: `places.tab_added`, `places.empty_added`, `places.add`. S-12:
`pick.new_text`, `pick.out_of_area` in the `pick.` table. A new screen S-26, Add a place: the `propose.*` table (the
form, limits and refusals) and the `place_agree.*` table (the agreement). S-15: `delete.body` changed. The appendix:
`mail.notice.places_*`, `page.review.place.*`, `page.rules.places_*`; `page.rules.title`, `page.delete.body` and
`page.export.notes` changed. The reasons on the review page are the `place_mine.reason.*` words. All 156 are as first
written here: the text lint asked for no change. The privacy notice's words (section 6) are in
`core/text/privacy.en-GB.md`, which also now says, in What stays on your phone, that apart from reports, photos and
places you add the app does not send your position to anyone (the sentence named only reports and photos).

## 8. Tests planned (tags `[REQ-23]`, plus `[REQ-13]` or `[REQ-14]` where noted)

| Id | Level | Proves (REQ-23's evidence) |
|---|---|---|
| SV-PLACE-01 | server | Migration 0006 on a database holding rows of every earlier table; every read of the package runs. |
| SV-PLACE-02 | server | E39: 201; a repeat 200; same id other content, or another account, 409; signed out 403; feature off 404. |
| SV-PLACE-03 | server | Validation against `core/fixtures/places/` (valid and invalid records): layer closed, name, note, box, method and accuracy, fix only with `map`, outdated agreement. |
| SV-PLACE-04 | server | Limits: 10 a day, 20 pending, 500 in all, the rate; `place_exists` within 25 m by folded name. |
| SV-PLACE-05 | server | Who sees what: E40 lists the sender's own in every state; another account, a device signed out and every public path see nothing of a pending, rejected or accepted proposal. [REQ-14] |
| SV-PLACE-06 | server | E41: a never-exported, not-accepted row is deleted; an accepted one is released (note, fix, nearby, user gone; place kept); repeat 200; other's 404. [REQ-14] |
| SV-PLACE-07 | server | Review: E42 order, `others` within 150 m, history, `fix` distance and bearing; non-reviewer 403; CSRF on the page. |
| SV-PLACE-08 | server | E43: accept with corrections writes the final columns; layer required; 5 km and box refused; reasons; take down; undo rules. |
| SV-PLACE-09 | server | Mute takes a sender's proposals out of the queue and the notice; the sender's E40 answer is unchanged. |
| SV-PLACE-10 | server | The notice counts new places once, never as a reminder (extends SV-NOTICE). |
| SV-PLACE-11 | server | Account deletion deletes unaccepted proposals and releases accepted ones; nothing left refers to the person. [REQ-14] |
| SV-PLACE-12 | server | E19 lists proposals with note and fix; prune expires 90-day pending ones. [REQ-14] |
| SV-PLACE-13 | server | Export: `places` and `removed` as section 5.1, version 3; a file with neither is byte-identical to before; no handle, note or fix in it. [REQ-14] |
| SV-PLACE-14 | server | Round trip: proposals accepted through the API, exported, applied by `apply-corrections.mjs`, built by `build-layers.mjs`: the place is in its layer under its `ir-` id with the CC0 attribution; a take-down then removes it. [REQ-13] |
| DB-PLACE-01 | data build | `apply-corrections` writes `places` into `app-places.json`, idempotent; `removed` deletes; bad id, layer or position skipped. |
| DB-PLACE-02 | data build | The build adds app places to their layer with their `ir-` id, never claimed, tier 1 (changed from tier 2 on 10 December 2026, section 5.3), attribution extended. [REQ-13] |
| DB-PLACE-03 | data build | An app place within 50 m of a same-named record of its layer is left out and the alias line printed. |
| DB-PLACE-04 | data build | An `ir-` id from any other source fails the build. |
| DB-PLACE-05 | data build | `open-layers.json` and `layers.config.json` agree (every key known, every layer in one list). |
| CU-PLACE-01 | core unit | Record builder and validation read the shared fixtures the Go tests read. |
| CU-PLACE-02 | core unit | The fix rule: sent only with `map`, only when ticked and fresh (api.md 8.0.4). [REQ-14] |
| CU-PLACE-03 | core unit | Nearby: within 150 m, every layer whatever the filters, own proposals included, nearest first, at most five. |
| CU-PLACE-04 | core unit | State words for every local and server state, and the changed-on-acceptance line. |
| AU-PLACE-01 | app unit | User migration 6; a proposal is saved, drawn and listed offline; sent once after a dropped answer, under its own account only. |
| AU-PLACE-02 | app unit | Every row of `error-codes.json` plus `place_limit` (pending retried after 6 h), `place_exists`, `agreement_outdated`. |
| AU-PLACE-03 | app unit | E40 refresh: another phone's proposal appears; one removed elsewhere goes; final values replace sent ones. |
| AU-PLACE-04 | app unit | After a data install holding the `ir-` id: `on_map` set before the map rebuilds, the square no longer drawn, the visited mark written once. |
| AU-PLACE-05 | app unit | Removal in each state; a removal queued offline is sent. |
| AU-PLACE-06 | app unit | Shared phone: another account sees none of them; they come back with their account; the 90-day prune. [REQ-14] |
| CT-PLACE-01 | component | Agreement: "I agree" records version and time; "Not now" makes nothing; a raised version asks again. |
| CT-PLACE-02 | component | Pick mode for a new place: Use my position needs 50 m; outside the box refused. |
| CT-PLACE-03 | component | Form: nearby list and "This is the one"; open layers and "I am not sure", closed line; name and note rules; the fix tick only by hand. |
| CT-PLACE-04 | component | The square pin in each state differs from public pins, gone pins and badges; its label. |
| CT-PLACE-05 | component | Your places "Added by you", the list's merge, `MyPlaceCard` in each state with Remove. |
| CT-PLACE-06 | component | Menu row and the list's line hidden while `features.places` is absent. |
| BE-PLACE-01 | browser e2e | Sign in, add a place, the reviewer accepts it with a corrected name; the sender sees "accepted"; a second browser context sees nothing of it before or after. |
| BE-PLACE-02 | browser e2e | Offline: added, on the map at once; sent once when back online. |
| BE-PLACE-03 | browser e2e | Not accepted: the sender sees it with the reason on the map and in Your places on a second signed-in context; removing it clears both. |
| BE-PLACE-04 | browser e2e | Export, apply, build, new fixture data installed: one pin under the `ir-` id, credited, marked visited, the square gone. [REQ-13] |
| BE-PLACE-05 | browser e2e | "This is the one" opens the existing place's card instead. |
| EM-PLACE-01 | emulator | With an injected position: Use my position, send, the square pin on the full database. |
| EM-PLACE-02 | emulator | Network off: kept and drawn; network on: sent once. |
| EM-PLACE-03 | emulator | The app killed in pick mode and in the form: nothing half-made is left; a saved proposal survives. |

## 9. Build plan

Each step is one agent in one sitting, ends with `make verify` green, and is committed. After step 1, three lines run
side by side: the server (2, 3), the data pipeline (4, after 2's migration exists) and the app (5 to 7); 8 needs all.

1. **Words and fixtures.** Section 7 into `ux.md` (S-02, S-07, S-08, S-11, S-12's pick table, a new screen S-26 for the
   form, the appendix), section 6's notice into `privacy.en-GB.md`, the generators; `core/fixtures/places/` (valid,
   invalid, canonical, `open-layers.json`). Proved by the text checks and DB-PLACE-05.
2. **Server: proposals.** Migration 0006, settings, E39 to E41, `features.places`, limits, api.md section 19 and server.md
   brought into line. SV-PLACE-01 to 06.
3. **Server: review.** E42 to E44, the tab, mute, the notice, prune, deletion, E19. SV-PLACE-07 to 12.
4. **Export and data build.** The export's keys; `apply-corrections.mjs --app-places`; `build-layers.mjs` and `stableId`;
   `scripts/layers/app-places.json` as `{}`; README's usage table gains "Interesting Rocks users, CC0 1.0, places added
   through the app". SV-PLACE-13, 14, DB-PLACE-01 to 04.
5. **Core and storage.** Record builder, validation, fix rule, nearby, states; user migration 6 and the `UserStore`
   calls. CU-PLACE-01 to 04.
6. **App: job and data.** The `places` job, E40 refresh, I-36 rules, `on_map` in the installer, the visited intent.
   AU-PLACE-01 to 06.
7. **App: screens.** Menu row, pick mode's new texts, agreement, form, square pins and their pane, list merge, Your
   places tab, `MyPlaceCard`, `card.added_*`. CT-PLACE-01 to 06.
8. **End to end in the browser.** BE-PLACE-01 to 05 against the real server and a fixture data build.
9. **Android emulator.** EM-PLACE-01 to 03. Must be proved here: pick mode and Use my position with an injected fix on
   the full database; the queue across network loss; a kill mid-flow.
10. **Release.** The privacy notice live, then the server with `PLACES_ENABLED=1`, then the app version, with the
    declarations' reasons and review notes of section 6. The first accepted place then goes through steps 5.1 to 5.3
    by the owner's hand. Cannot be proved without a real phone: Use my position outdoors with real GPS; the form and
    the keyboard on an iPhone and an iPad (the next iPhone build carries it; no native change, one Mac run).
    Done on 10 December 2026 as version 0.5.0: the notice and the server at 16:13 UTC, the switch at 16:26, one
    proposal through the live server by the stores' test account, the release build checked on the emulator against
    the live server, then the stores (`../handover.md`). The App access text on Google Play did not gain its sentence:
    the field was full (`../store/play-declarations.md`, section 20).
11. **Stage two: photos with a proposal** (its own follow-up of this file), then editing a waiting proposal if asked.

## 10. For the owner

1. An accepted place appears for others only at your next data update, not at once from the server.
2. Credit "Added through Interesting Rocks", with no proposer's name; published under CC0, like Wikidata.
3. Open: 13 layers. Closed: Goldsworthy, Gormley, land art, writers' places, listed buildings (you can still accept into them).
4. Deleting an account keeps its accepted places, with nothing linking them to the person; the rest goes.
5. Stage one has no photos and no editing after sending; photos with a proposal come next.
6. Only inside the map's box (Britain and Ireland); anywhere else is refused on the phone.
7. Limits: 10 a day, 20 waiting, 500 in all per account; a note of at least 10 characters is required.
8. Proposals waiting 90 days unchecked expire, as photos do.
9. Your own proposals do not buzz and cannot be marked or logged until they are on the map.
10. The server never reads the places data: it shows you what the phone found nearby, and the build catches the rest.
11. Since your word of 10 December ("Note when adding will be public, may be edited."): the note is the place's
    description, which you may edit or clear on the review page before accepting. The rules people agree to are
    version 2 and say so; a place sent from app 0.5.0 under the first rules keeps its note private.

## Sources (read 10 December 2026)

- Google Play, User Generated Content (definition, terms first, reporting and blocking): https://support.google.com/googleplay/android-developer/answer/9876937
- Apple, App Review Guidelines 1.2, as quoted in `photos.md` 9.1: https://developer.apple.com/app-store/review/guidelines/
- Creative Commons CC0 1.0 deed ("You can copy, modify, distribute and perform the work, even for commercial purposes, all without asking permission."): https://creativecommons.org/publicdomain/zero/1.0/
- The layers' sources and licences: `scripts/layers.config.json` and the README's usage table, in this repository.
