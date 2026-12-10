# Comments on a place (REQ-22 stage B, decisions I-29, I-47 to I-52)

Owner: this file. It settles stage B of `photos.md` (its section 1 and build step 15), which was left there in a few
lines. Where it changes another design file (`server.md`, `api.md`, `ux.md`, `data.md`, `architecture.md`,
`testing.md`, the privacy notice, the store files), the build step that does the work brings that file into line; until
then this file wins for comments. Written 10 December 2026, on paper only: nothing here is built.

The owner's words: "Third wave should allow upload of photos, comments, with server side review. So will need camera
perms." (9 December 2026). How he works: "Don't get bogged down in detail, get a public testing version out, keep
improving. Don't let best be enemy of the good." So this is the smallest thing that can ship and that meets both stores'
rules for text from users, at the scale the app has (four accounts, one small server). It reuses the photo machinery
of stage A (built and released on 10 December as version 0.4.0) almost part for part: the agreement layer, the outbox
pattern, `photos` and `photo_flags` as the tables' model, the report dialog, hiding a person, mute, the review notice.

## 1. Scope and stages

| Stage | What is in it | Why |
|---|---|---|
| **B: comments** (this file) | Signed in, a person writes a short plain text about a place on its card ("Add a comment"). It is theirs at once, offline too, on the card and in a list of their own, in every state, on every phone they sign in on. The owner accepts it as written or does not, with a reason, on a new review tab "Comments". An accepted comment is shown on the place to everyone, with the writer's chosen name and the day, under CC BY-SA 4.0. Anybody can report a shown comment and hide one person's photos and comments on their phone; three phones' reports hide it until decided; the owner can take it down and mute its writer. The writer can remove any of theirs at any time. | It is what REQ-22 still owes, and each part already exists for photos, so it ships as one version (0.6.0) without a new permission or a new store answer. |
| **Later, if asked** | Replies and threads, likes, editing after sending, the reviewer editing a comment, a comment with a photo, comments on a proposed place, comments on the website's map, more than the newest 20 on a card. | Unasked, or each a feature of its own. |

**What a comment is.** Plain text, 2 to 500 characters, nothing else: no formatting, no links made clickable, no
mentions, no pictures. 500 is the limit of a report's note, so one rule the person and the code already know; a few
sentences is what a place card can show without a "more" button, and what one reviewer can read for each. Several per
person per place are allowed (a person may come back on another visit), up to 5 held there at once. No editing after
sending in this stage: remove it and write it again. The reviewer accepts it exactly as written or not at all: it goes
out under the writer's name, so nobody else's words may be put in it.

## 2. The person's side

1. **Where "Add a comment" is.** On the place card (S-08) only, in a new section "Comments" after "Recent visits" (both
   say what people found there), at the section's foot: the button `comment.add`. Not on `MyPlaceCard` (a proposal is
   not public), not on the card of a place that has left the map (`card.removed`), not in the website. While the
   server's `features.comments` is absent the whole section is not drawn (comments already on the phone stay, section
   3.1, and are still listed in My reports).
2. **Account.** Signed out, `comment.add` goes to sign-in (S-14) with `comment_add.signin_needed` and, signed in,
   opens the form (I-25). A copy with no server address never shows the section (it never learns of the feature).
3. **The agreement, once** (decision I-49). Before the first comment, and whenever `COMMENT_AGREEMENT` rises, the
   agreement layer (`LAYER.AGREE`, the photo agreement's component with the `comment_agree.*` words, headed by
   `comment_agree.changed` when the version rose). It has the name field of the photo agreement, prefilled with the name
   of `ir.photos.agreement` when there is one (so a person who sends photos is not asked to type it again, only to see
   it), empty and required otherwise. "I agree" records `ir.comments.agreement` `{version, atMs, name}` and carries on
   to the form; "Not now" goes back with nothing made. **One name for both**: "I agree" here also writes the name into
   `ir.photos.agreement.name` when that record exists, and the photo agreement, when it is next shown, prefills from
   this one; Account's row (`account.credit_name`, Change) writes both. The name is frozen per comment, as per photo.
4. **The form** (`LAYER.COMMENT`, a new full-height layer over the card, so the keyboard never covers it; S-27):
   `comment_add.title`, `comment_add.about` with the place's name, one multi-line text field (`label`, `placeholder`),
   the counter (`left` under 100 left, `over` when over, Send disabled), `hint` under the field, `public` with the
   credit name above Send, and Send. Under 2 characters after trimming, or no letter or digit at all: `short`. Back or
   Close with anything typed asks `discard_*`; with nothing typed it closes. No drafts: the text lives only while the
   layer is open. The text is never shown with links, mentions or any formatting, here or anywhere.
5. **Send** checks the record as the server will (section 4.2, E45), saves it on the phone under the account signed in
   now (I-36), closes the layer onto the card, scrolled to the section, where the comment now stands at the top with
   its state, and shows `comment_add.saved` (or `saved_offline`). Sending happens in the background (section 3.2).
6. **The person's own comments**, in every state, shown only to them:
   - *On the card*, at the top of the section, newest first: the text, `comment.byline` (their credit name and the day
     written), the state word and its explanation (`comment.state.*`, `comment.explain.*`, with the reason when not
     used), and Remove. An own comment that is accepted is drawn once, in its place among the others (section 3.3),
     marked `comment.mine`, with Remove and without Report.
   - *In a list of their own*: My reports (S-13) gains two tabs while comments are on or the phone holds any: `reports.tab_reports`
     (the page exactly as now) and `reports.tab_comments`: every own comment, newest first, each row the place's name,
     the first line of the text (at most 80 characters, then "…"), the state word and the day; a tap opens the place's
     card at its Comments section (a place no longer in the data opens nothing; the row says `places.removed`); each row
     has Remove. Empty: `reports.comments_empty`. Opening the tab asks for news (section 3.2).
7. **Offline** from the moment it is made: the own comment, its state and Remove work with no connection; it is sent
   when there is one. Other people's comments need a connection (section 3.3).
8. **Removing.** Remove on the card or the row asks `comment.remove_title` with `remove_unsent` (not sent yet: deleted
   from the phone) or `remove_sent` (sent, in any server state: queued as a removal, E48, and gone from the server and
   the place when it goes). In every case the comment leaves this phone's card and list at once, and the person's other
   phones at their next refresh. `remove_yes` shows `comment.removed`.
9. **Limits** (the server's, section 4.4), as the person meets them: 10 a day (`comment_add.limit.day`: kept, sent
   later); 20 waiting to be checked (`limit.pending`: kept, tried again every 6 hours); 5 held on one place
   (`limit.per_place`: failed, the person removes one); 500 held in all (`limit.total`: failed); the same words on the
   same place again (`err.exists`: failed). Any other rule broken (an old app, a bad record): `err.invalid` with the
   reason in the words of `report.reason.*`. A failed comment shows its words and Remove; one failed by
   `agreement_outdated` shows `comment.send_again`, which goes through the agreement first and sends a new record with
   a new id (the old row is deleted).

## 3. Comments on the phone

### 3.1 User database migration 7 (`my_comments`)

```sql
CREATE TABLE my_comments(
  client_id      TEXT PRIMARY KEY NOT NULL,  -- UUIDv7, the record's id
  account        TEXT,                       -- the syncId it was written under (I-36)
  state          TEXT NOT NULL,              -- queued | sending | sent | failed | removing
  body           TEXT NOT NULL,              -- the E45 record as sent
  place_id       TEXT NOT NULL,
  place_snapshot TEXT NOT NULL,              -- JSON {name, layer, pos}: the row is listed even if the place leaves the data
  text           TEXT NOT NULL,              -- as sent; '' once removed on the server
  credit         TEXT NOT NULL,              -- the name it is credited with, frozen
  day            TEXT NOT NULL,              -- the day written
  server_key     TEXT,                       -- E47 key once known: marks the own comment in E46's list
  server_state   TEXT, reason TEXT, decided_day TEXT,    -- from E47
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER, last_error TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX my_comments_account ON my_comments(account, created_at);
CREATE INDEX my_comments_place   ON my_comments(place_id, created_at);
```

Shared phone (I-36): rows are written with the signed-in account, sent only under it, shown only for it (signed out:
the last account's), and deleted by `pruneAside` with the other rows of an account not seen on this phone for 90 days.
Deleting the account deletes its rows from the phone. A row whose server state becomes `removed` is deleted.

### 3.2 Sending and refreshing: endpoints of their own

A comment is a record whose state the server decides, so it follows the place and photo pattern, not E10. A new job
`comments`, after `places` (architecture.md 8.3), signed in and online, doing nothing while `features.comments` is off
(`skipped: 'comments_off'`): sends each `queued` row of the signed-in account, oldest first, one at a time (E45, the
client id as the idempotency key; a row found `sending` at start is `queued` again), and each `removing` row (E48; 2xx
or 404 deletes the row). Retries by the one retry policy, except `comment_limit` with `reason: "pending"`, tried again
after 6 hours, and a 429 `rate_limited`, not before its Retry-After (kept as `comments.notBefore` when longer than the
engine's longest wait, as `places.notBefore`). Then, at start, after sign-in, on opening the Comments tab of My reports
or a card of a place that holds own comments, and at most once a minute, it reads E47 to the last page (500 a page, at
most 10 pages) and updates `server_key`, `server_state`, `reason`, `decided_day` (and `text` from the server); a row of
this account in state `sent` that a complete listing does not name was removed on another phone and is deleted; a
listed comment unknown to the phone (written on another phone) is inserted as `sent` from the E47 item.

### 3.3 Other people's comments on the card (decision I-52)

When a place card opens online and `features.comments` is on, the app calls E46 once (with the one retry of community
status, architecture.md 8.2) and keeps the answer in memory for 10 minutes for that place, as E33 for photos
(`usePeopleComments`, beside `usePeoplePhotos`). Nothing about other people's comments is written to the phone's
database or carried in the offline data: comments change by the minute (accept, remove, take down, mute) and the
server is the one gate, as for photos.

| Case | The section shows |
|---|---|
| Online, answered | Own comments not accepted, and own accepted ones E46 did not return (hidden by reports, beyond the newest 20, or of a muted writer, who is not told), newest first; then E46's comments, newest day first, at most 20, each with its text, `comment.byline` and Report (or `comment.mine` and Remove when its key is one of the phone's `server_key`s); comments reported on this phone and those of a hidden person left out; `comment.more` when E46 says `more`; `comment.none` when nothing is left to show; `comment.licence` (linked to the deed) under any shown; `comment.add`. |
| Loading | Own comments, then `comment.loading`. |
| Failed | Own comments, then `comment.failed` with `comment.retry`. |
| Offline | Own comments in every state (an own accepted one from the phone's row), then `comment.offline`. |

Each comment is a plain text node (`white-space: pre-line`, `dir="auto"`), never `v-html`, never scanned for links.
The card's other blocks are unchanged.

### 3.4 Reporting and hiding on the phone (decision I-50)

"Report this comment" (`comment_flag.button`, under each comment that is not the person's own, signed in or not)
opens the report dialog (`LAYER.FLAG`, the photo report's component with the `comment_flag.*` words: six reasons, an
optional note of up to 300 characters, the tick `comment_flag.hide`, the contact line). Send hides the comment on this
phone at once whatever the answer and sends E49; offline, the report is kept and sent when the next place card opens
online, and `comment_flag.offline` says so.

**Hiding a person hides both their photos and their comments**, on that phone, by one list. E46's `author` is the same
value as E33's for the same account (HMAC with the same `"photo-author:"` prefix, section 4.2), so the existing list of
hidden authors in `ir.photos.hidden.v1` applies to comments unchanged. Two people hiding "photos" and "comments"
separately would be two lists, two Settings rows and a question the person cannot answer from a report dialog; one
person, one switch. The tick on both report dialogs therefore reads "Also hide photos and comments by this person on
this phone" (`photo_flag.hide` changes, `comment_flag.hide` is new), and Settings' row becomes "Photos and comments
hidden from {n} people" (`settings.hidden_people_*` change); "Show them again" brings both back. The pref keeps its
key and gains, in a backward-readable way: `comments` (keys of comments reported on this phone, at most 500) and, on
each queued report, `kind` (`photo` when absent, or `comment`). An older value reads as before.

## 4. The server

### 4.1 Migration `0007_comments.sql`

```sql
-- 0007_comments: comments from people on a place and reports of them (docs/app/design/comments.md 4.1, decisions I-47
-- to I-52). Runs whether or not COMMENTS_ENABLED is set.
CREATE TABLE comments (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT    NOT NULL,                      -- client UUIDv7
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT    NOT NULL UNIQUE,               -- 22 random base64url chars: the public id
  place_id   TEXT NOT NULL, layer TEXT NOT NULL, place_name TEXT NOT NULL, place_lat5 INTEGER NOT NULL, place_lon5 INTEGER NOT NULL,
  day        TEXT    NOT NULL,                      -- the day written, on the phone
  body       TEXT    NOT NULL,                      -- the comment's text as cleaned; '' once removed
  credit     TEXT    NOT NULL,                      -- the name, frozen for this comment
  licence    TEXT    NOT NULL CHECK (licence = 'CC-BY-SA-4.0'),
  agreement  INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  body_hash  BLOB    NOT NULL,                      -- of the canonical record, for the idempotency check
  flags      INTEGER NOT NULL DEFAULT 0,            -- 1 url, 2 email, 4 phone in the text, as reports
  state      TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','removed','taken_down','expired')),
  reason     TEXT,                                  -- reject reason code
  hidden     INTEGER NOT NULL DEFAULT 0,            -- 1 while three open reports hide it
  created_at INTEGER NOT NULL, decided_at INTEGER,  -- decided_at is also when a removed row was removed
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, id)
) STRICT;
CREATE INDEX comments_place ON comments(place_id, state, day);
CREATE INDEX comments_queue ON comments(created_at) WHERE state = 'pending';
CREATE INDEX comments_user  ON comments(user_id, seq DESC);
CREATE TABLE comment_flags (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_seq INTEGER NOT NULL REFERENCES comments(seq) ON DELETE CASCADE,
  device_id   TEXT    NOT NULL,                     -- the reporting device; not a foreign key
  reason      TEXT    NOT NULL CHECK (reason IN ('offensive','private','spam','misleading','unlawful','other')),
  note        TEXT,                                 -- 0 to 300 characters
  state       TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open','kept','taken_down')),
  created_at  INTEGER NOT NULL, decided_at INTEGER,
  UNIQUE (comment_seq, device_id)
) STRICT;
CREATE INDEX comment_flags_open ON comment_flags(created_at) WHERE state = 'open';
```

The rejected, expired and taken-down rows keep their text, so the writer sees on every phone what was not used and
why (it is their own words, a few hundred bytes); a removed row's text is cleared at once and the row goes 30 days
later. A new package `internal/comments` holds the rules and the store, in the manner of `internal/photo` and
`internal/places`; the api package decodes, calls and encodes.

### 4.2 Endpoints (api.md gains section 20, written there in build step 2)

| # | Method and path | Who | What |
|---|---|---|---|
| E45 | `POST /v1/comments` | account | JSON, at most 16 KB, limit `comment_user`. Record: `{ v: 1, id, place: {id, layer, name, pos}, day, text, credit, licence: "CC-BY-SA-4.0", agreement: {version, atMs} }`. Rules: `v`, `id`, `place` and `day` as a report's (api.md 8.0); `text` by section 4.5; `credit` as a photo's (2 to 40 characters, letters, digits, spaces and `.-'’`, `photo.CreditOK`); `licence` exactly that; `agreement.version` must be `COMMENT_AGREEMENT` (else 422 `agreement_outdated`), `atMs` a positive integer. Unknown fields dropped; canonical form and SHA-256 as a report's. Same `(account, id)` and hash: 200 with the stored item; same id, other hash: 409 `id_conflict`. Then the limits (4.4), counted in the insert's transaction; the key is 22 random base64url characters. 201 `{ comment: <E47 item> }`. Errors: 400, 401, 403, 409 (`id_conflict`, `comment_limit`, `comment_exists`), 413, 415, 422 (`invalid`, `agreement_outdated`), 426, 429. A muted writer is answered exactly the same. |
| E46 | `GET /v1/places/{placeId}/comments` | device | Accepted, not hidden, of accounts neither muted nor the store reviewer's, newest `day` first then newest number, at most 20: `{ comments: [ { key, text, credit, licence, day, author } ], more, day }`. `author` is E33's: 12 base64url characters of HMAC(server secret, `"photo-author:"` + account number), one helper shared by E33 and E46 so they can never differ. `more` is true when the place has more than 20; `day` the server's date. No id, position, email or handle. A bad place id is 400. |
| E47 | `GET /v1/me/comments?cursor=&limit=` | account | Own comments in every state, newest first, `limit` 1 to 500 (default 100): `{ comments: [ { id, key, placeId, place: {name, layer}, day, text, credit, state, reason, createdDay, decidedDay } ], next }`. `reason` the reject code or `null`; `text` is `""` once removed; a removed comment is listed for 30 days, then its row is deleted. |
| E48 | `DELETE /v1/comments/{id}` | account | The writer removes it, in any state: `removed`, text cleared, out of E46 at once; idempotent, 200 `{ comment: <item> }`; unknown or another account's: 404 (the phone treats it as done). |
| E49 | `POST /v1/comments/{key}/flags` | device (no account needed) | `{ reason, note? }`: `reason` one of `offensive`, `private`, `spam`, `misleading`, `unlawful`, `other` (missing 400, else 422 `bad_value`); `note` as E34's (300 characters, no control characters). One per device and comment (a repeat is 200, unchanged). Limit `flag_device`, the one limiter E34 uses: 10 an hour per device for photos and comments together. When three devices have open reports on a comment it is `hidden` until decided (`HideAt` of the photo package). 200 `{ ok: true }` for any key of an accepted comment, hidden or not; 404 otherwise, the same for every reason. |
| E50 | `GET /v1/review/comments?cursor=&limit=` and `GET /v1/review/comment-flags` | reviewer | The queue: pending comments of accounts neither muted nor the store reviewer's, oldest first, `limit` 1 to 100: `{ comments: [ { key, author, credit, place: {id, layer, name, pos}, day, createdDay, text, flags, hidden } ], next, pending }`, `author` the review handle, `flags` the text flags by name (`url`, `email`, `phone`). The reported list: accepted comments with open reports, grouped, the longest waiting first, at most 100: the item plus `devices`, `reasons`, `notes`, `firstDay`, `latestDay`. |
| E51 | `POST /v1/review/comments/decisions` | reviewer | `{ key, decision, reason? }`. `accept` (pending to accepted, public on the next request); `reject` (pending to rejected; `reason` required: `personal`, `offensive`, `advert`, `off_topic`, `unsafe`, `copied`, `rules`); `keep` (accepted with open reports: reports answered kept, shown again); `take_down` (accepted to taken_down, its open reports answered so); `undo` (the latest accept, keep or reject of that comment, within 24 hours: back to pending, or its reports reopened; a take-down cannot be undone). No editing: there is no field for a changed text. Item errors in a 200 as E37: `not_found`, `not_pending`, `bad_decision`, `bad_reason`, `cannot_undo`. Mute is E24, by handle. |
| E52 | pages | reviewer by cookie, and anyone | `/review/comments` (E50 as HTML, 20 a page: tab Waiting, and `?tab=reported` tab Reported; per comment the place's name, layer and id, the text in a block that keeps its line breaks, the text flags, credit, days written and sent, handle; the checklist `page.review.comment.check_*`; Accept, and Do not use with a reason; Mute; on Reported, how many phones, reasons and words, whether hidden, Keep it shown, Take it down; the reviewer's decisions of the last 24 hours with Undo); `/review/comments/decide` (form post: `key`, `decision`, `reason`, `back`, `csrf`; CSRF, origin and `Referrer-Policy: same-origin` as the other review forms); the tab "Comments" on every review page while comments are on; `/rules` gains the part for comments while comments are on. No page draws an image: `default-src 'none'` as now. |

E45 to E52 exist only while `COMMENTS_ENABLED=1`; otherwise 404. E03 `features` carries `"comments": true` then (beside
`photos` and `places`); with none on there is still no `features` key. `/rules` and the About row "Rules" are shown while
photos, places or comments are on (today the row needs photos: section 11). Ids continue the table: photos.md's sketch
named E39 to E42 for comments, which new places took.

New error codes (api.md 2, `core/src/api/errors.ts`, `error-codes.json`, `server/internal/api/errors.go`):
`comment_limit` (409, `reason` `per_place`, `pending` or `total`) and `comment_exists` (409).

### 4.3 States

`pending` (E45) to `accepted` or `rejected` (E51) or `expired` (90 days undecided, by the daily prune); `accepted` to
`taken_down` (E51 on reports) or back to `pending` (undo, 24 hours); `rejected` back to `pending` (undo, 24 hours); any
state to `removed` (E48). Only `accepted` is ever seen by anyone but the writer and the reviewer.

### 4.4 Limits and duplicates

| Limit | Value | Answer |
|---|---|---|
| Per account per day | 10 rows created in the last 24 hours, removed ones included | 429 `rate_limited`, Retry-After until the oldest is 24 hours old |
| Waiting | 20 `pending` per account | 409 `comment_limit`, `reason: "pending"` |
| On one place | 5 `pending` or `accepted` of the account with the same `place.id` | 409 `comment_limit`, `reason: "per_place"` |
| In all | 500 `pending` or `accepted` per account | 409 `comment_limit`, `reason: "total"` |
| Rate | `comment_user`: bucket 10, 1 a minute, per account | 429 |
| Duplicate of one's own | a `pending` or `accepted` comment of the account on the same place whose text folds to the same (`places.Fold`: lower case, letters and digits only); at most 5 rows to compare | 409 `comment_exists` |
| Reports of comments | `flag_device`, shared with photos: 10 an hour; note 300 characters | 429; 422 |

Duplicates across people are the reviewer's to see and refuse (`rules`).

### 4.5 Text checks

The text is held to the rules of a report's note, by the same Go functions, so nothing new can slip through:
`reports.CleanText` (NFC, then trimmed), 2 to 500 characters (`bad_length`), at least one letter or digit
(`bad_format`), `reports.HasControl(text, true)` refused (`control_char`: control, direction-changing and invisible
characters, which could reverse the comments drawn after it), at most 8 line feeds (`too_many_lines`). Then
`reports.TextFlags` sets `flags` (a web address, an email address, a phone number: seven or more digits), shown to the
reviewer with `page.review.flags`, as for notes and new places. Flagged text is not refused: a grid reference such as
"NY 36556 06226" has ten digits and is flagged as a phone number, and an address of a public website can be useful;
the reviewer decides, the app never makes any of it a link, and the form's hint asks for no names, numbers or addresses.
There is no check for people's names: nothing in the server finds names today, and guessing at them would refuse
place names; the review checklist asks the reviewer to look.

### 4.6 Review, notice, mute, what is public

A tab "Comments" on the review pages, its own queue; the report queue, photo pages and new places are untouched. The
reviewer sees section 4.2 E52's page and decides with the checklist (`page.review.comment.check_*`): about this place;
no one's name, address or other personal details; nothing rude, hateful, threatening, sexual, unlawful or advertising;
nothing urging people onto private land or into danger; not copied. If it may concern the abuse of a child: do not use
it (`rules`) and report it as the photo checklist says.

**The review notice** (I-40) counts two more kinds by the same rules (new since the last notice, decided at the moment
of sending, never a reminder): pending comments of accounts neither muted nor the store reviewer's, numbered above the
`meta` row `review_notice_comment_seq`; and accepted comments with open reports whose newest report is numbered above
`review_notice_comment_flag_seq` (both written only while comments are on, as the photo and place rows). Words
`mail.notice.comments_*` and `mail.notice.comment_flags_*`, joined by `mail.notice.list`; still counts only, nothing
anybody wrote.

**Mute** (E24) keeps the writer's comments stored, takes their accepted ones out of E46 at once and keeps new ones out
of the queue and the notice; unmute restores. The writer is not told; their E47 answer is unchanged.

**What is public, and from where.** Only E46, computed from the database on each request, so a decision, a removal, a
mute or a third report takes effect on the next request. Keys are 128 random bits and not the client's id. Nothing
pending, rejected, hidden or removed is reachable without the writer's bearer or a review session.

### 4.7 Settings, deleting, download, prune, export

- **Settings** (server.md 12): `COMMENTS_ENABLED` (empty: off; E45 to E52 answer 404 and the app hides comments),
  `COMMENT_AGREEMENT` (1; the owner raises it when the rules for comments change, and every phone asks again before the
  next comment). Nothing is refused at start.
- **Deleting an account** (server.md 10.2, a new step 3c after photos): every comment of the account is deleted,
  accepted ones too, and the reports of comments its devices made. Decision I-51: a comment is the person's own words
  under their name, like a photo (I-43), not a fact about the world like an added place (I-45); an anonymous comment
  would need a credit nobody gave, and the notice promises deletion. The deletion screen, page and notice say so.
- **Download of my data** (E19) gains `comments`, by the rule of `photos` and `places` (always while comments are on,
  and whenever the account holds any): every own row with id, key, place (id, layer, name), day, text, credit, licence,
  agreement version and time, state, reason, days created and decided.
- **Prune** (daily): `pending` older than 90 days becomes `expired`; `removed` rows are deleted 30 days after removal;
  decided reports of comments are deleted 180 days after their decision, as reports of photos.
- **The corrections export** says nothing of comments: the file and `apply-corrections.mjs` are byte for byte as now.
  A comment is shown from the server, not part of the map's data; what one says that should change the map reaches it
  as the owner's own correction or through a visit log.

## 5. The licence and the credit (decision I-48)

**CC BY-SA 4.0, credited with the writer's chosen name and the day written.** The least that is honest and workable:
the app needs the right to show a comment to everyone, and a person who writes under their name expects that name on
it. The photo licence does both, and people already agree to it for photos, so one licence and one name cover
everything a person sends that is shown under their name; nothing new to explain, check or store. Weighed: a
permission to Interesting Rocks alone would need terms of our own and would stop the owner using a helpful comment in a
place's description (CC BY-SA allows it, with the credit); CC0 drops the credit people expect; CC BY allows closed
reuse, unlike the photos beside them. Short texts may carry no copyright at all, which the licence does not change. The
reviewer never edits, so the credited words are always the writer's.

**How the credit shows.** Under each comment: "{name}, {date}" (`comment.byline`, the name not a link). Under the list,
once: `comment.licence`, linked to the deed. This is REQ-13's credit, applied to text. **Recorded**: on the phone
(`ir.comments.agreement`: `{version, atMs, name}`), and with every comment in its record and row (`licence`,
`agreement`, `agreed_at`, `credit`), so each comment carries the terms it was sent under.

## 6. Usage rights, the stores and the privacy notice

**The agreement** (`comment_agree.*`, section 7) before the first comment and when `COMMENT_AGREEMENT` rises, through
the photo agreement's mechanism (section 2.3); links to the rules and the deed. **The rules page** (`/rules`, in-app
under About) gains a part for comments (`page.rules.comments_*`); its title becomes "Rules for photos, comments and
places".

**What Google and Apple require**, checked against `photos.md` 9 (Play's User Generated Content policy and App Review
Guideline 1.2, as read for that file on 10 December 2026):

| Required | For comments | Met |
|---|---|---|
| Terms accepted before posting | The agreement; nothing is sent before "I agree". | yes |
| Objectionable content defined and banned | The rules for comments, in the app and at `/rules`. | yes |
| Filtering before posting | Every comment is read by a person before anyone else sees it. | yes |
| Report content, for anybody | "Report this comment" under every other person's comment, signed in or not, offline too. | yes |
| Timely response | A report reaches "Comments, Reported" and the review notice within the hour; three phones' reports hide it until decided. | yes |
| Block users | Hide a person's photos and comments on the phone; the owner mutes a writer for everyone. | yes |
| Published contact | `comment_flag.contact`, `/rules`, `/privacy`, the store listings. | yes |

**Store declarations: no answer changes, on either store.** Google Play: "Other user-generated content" and "Personal
info, Name" are already Yes, collected, not shared, optional, app functionality (since 9 and 10 December); a comment is
other user-generated content and its credit is the same name. The content rating's answers (users interact; users can
report and block users or content: Yes, entered for 0.4.0) stand; nothing in a comment is nudity or violence, which the
rules forbid and the reviewer checks. No permission is new. **App access** (the reviewer's sign-in text): nothing must
be said there. The field holds 493 of its 500 characters (`../store/play-declarations.md` 19 and 20); "Add a comment"
is in plain sight on every place card once signed in with the test account, as Add a place is in the Menu, and the
field is for how to sign in. Nothing is added; if Google asks how to reach comments, shorten the sentence about photos
to make room for "Comments: on any place card." **App Store**: "User Content, Other User Content" and "Contact Info,
Name" are already collected, linked, not tracking, app functionality; the privacy manifest already names both
(IOS-PROJ-05). The age rating's user-generated content answer is already Yes. No purpose string is new. **App Review
notes** gain a paragraph (build step 9), because Guideline 1.2 asks that the reviewer can find report and block: "Comments
(new in this version): signed in with the demo account, open any place and tap Add a comment in its Comments section;
the first time, the app shows its terms and asks for a name to credit. Every comment is checked by the owner before
anyone else can see it, and comments from the demo account are never published. To see a published comment from
another person, report it, or hide that person's photos and comments: tap List, type Angel in its search box, open
Angel of the North, scroll to Comments; Report this comment is under it." That needs one shown comment from another
account (section 9, step 9).

**The privacy notice** (`core/text/privacy.en-GB.md`; final words, entered in build step 1):

In **What leaves your phone, and when**, a new item after the one about places: "- If you add a comment to a place:
your words, which place, the day you wrote it, the name you chose to be credited with and your agreement to the rules
and licence for comments go to our server. A comment carries no position." The item that begins "The app asks our
server, or the data host we use" already says the app asks "for what other people have said about the places on a
card", without signing in and naming only the place: that covers fetching comments, and it is unchanged.

A new section after **Photos you send**:

"## Comments you write

The person who looks after the map checks every comment before anyone else sees it. Until then, and if it is not used,
only you and that person see it, and the app keeps showing it to you, with the reason, until you remove it. An accepted
comment is shown to everyone on its place, with the name you chose, the day you wrote it and the licence you agreed to
(Creative Commons Attribution-ShareAlike 4.0), and anyone may copy it under that licence. Please leave out names,
addresses and anything else about other people. Our reason for holding your comments is to show the places and what
people found there (our legitimate interest), and you choose each comment you send.

You can remove any of your comments in the app at any time: it goes from our server and from the place at once. Copies
that other people made while it was shown, which the licence allows, are outside our control.

Anyone using the app can report a comment. A report sends which comment, the reason chosen, any words typed and the
phone's device id to our server, where the person who looks after the map reads it; it is deleted 180 days after it is
decided. Hiding someone's photos also hides their comments, and that is kept on your phone only."

In **Photos you send**, the last sentence ("Hiding someone's photos is kept on your phone only.") becomes "Hiding
someone's photos also hides their comments, and that is kept on your phone only."

In **Keeping and deleting**, the second sentence becomes: "We delete your account, your reports, your photos and
comments (accepted ones too) and the places you added that were not accepted, within 30 days." The rest stays. The
date line becomes the day the build is released.

## 7. Texts (entered in build step 1)

Every row passes `scripts/app/lint-text.mjs` as written here (checked on 10 December 2026 against the script's rules
with these rows added to the catalogue). New screens and tables, by where they go in `ux.md`:

**S-08, the place card: the Comments section** (new table, prefix `comment.`):

| key | text |
|---|---|
| `head` | Comments |
| `add` | Add a comment |
| `none` | No comments yet. |
| `offline` | Comments from other people show here when you are online. |
| `loading` | Loading comments… |
| `failed` | The comments could not be loaded. |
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
| `explain.waiting` | It will be sent when you are online. |
| `explain.pending` | The person who looks after the map checks every comment before anyone else sees it. |
| `explain.accepted` | Everyone can see it on this place, credited to {name}. |
| `explain.rejected` | It was not used because {reason}. Only you can see this. |
| `explain.expired` | Nobody checked it within 90 days. Only you can see this. |
| `explain.taken_down` | It was taken down after a report. Only you can see this. |
| `explain.failed` | The server could not take this comment: {reason}. |
| `reason.personal` | it gives names or details of people |
| `reason.offensive` | it is rude or unkind |
| `reason.advert` | it advertises something |
| `reason.off_topic` | it is not about this place |
| `reason.unsafe` | it encourages something unsafe or unlawful |
| `reason.copied` | it seems to be copied from somewhere else |
| `reason.rules` | it breaks the rules for comments |
| `remove` | Remove this comment |
| `remove_title` | Remove this comment? |
| `remove_unsent` | It has not been sent. It goes from this phone. |
| `remove_sent` | It goes from our server and from the place at once. Copies others made while it was shown are allowed by its licence. |
| `remove_yes` | Remove |
| `remove_no` | Keep it |
| `removed` | Comment removed. |
| `send_again` | Send again |
| `row_sr` | {place}, {status}, {date} |

The reasons (`comment.reason.*`) are also the words the reviewer chooses from (as `photo.reason.*`): one key, so the
reviewer chooses exactly what the writer will be told.

**S-09 and the card: Report this comment** (new table, prefix `comment_flag.`; the dialog of `photo_flag.*`):

| key | text |
|---|---|
| `button` | Report this comment |
| `title` | Report this comment |
| `why` | What is wrong with it? |
| `offensive` | It is offensive or unpleasant |
| `private` | It gives someone's personal details |
| `spam` | It is advertising or spam |
| `misleading` | It is wrong, or could lead someone into danger |
| `unlawful` | It may be unlawful |
| `other` | Something else |
| `note_label` | Anything to add (optional) |
| `hide` | Also hide photos and comments by this person on this phone |
| `send` | Send report |
| `cancel` | Cancel |
| `sent` | Thank you. The person who looks after the map will look at it. It is hidden on this phone. |
| `offline` | You are offline. The comment is hidden on this phone, and your report will be sent when you are online. |
| `contact` | You can also write to {contact}. |

**S-27, Add a comment** (a new screen, full-height layer `LAYER.COMMENT`; prefix `comment_add.`):

| key | text |
|---|---|
| `title` | Add a comment |
| `about` | On {place} |
| `label` | Your comment |
| `placeholder` | What it is like now, how to find it, what to look out for… |
| `hint` | Checked before anyone else sees it. Leave out names, phone numbers, and email or web addresses. |
| `left` | {n} left |
| `over` | {n} too many |
| `short` | Write a little more. |
| `public` | If it is used, everyone can see it on this place with your name, {name}, and the day, under CC BY-SA 4.0. |
| `send` | Send |
| `saved` | Comment saved. It is checked before anyone else sees it. |
| `saved_offline` | Comment saved. It will be sent when you have a connection. |
| `discard_title` | Throw this comment away? |
| `discard_body` | You have not sent it. |
| `discard_drop` | Throw it away |
| `discard_back` | Carry on |
| `signin_needed` | Sign in to add a comment. |
| `limit.day` | You have sent 10 comments today. This one is kept and sent tomorrow. |
| `limit.pending` | You have 20 comments waiting to be checked. This one is kept and sent when some have been checked. |
| `limit.per_place` | You have 5 comments on this place. Remove one to add another. |
| `limit.total` | Your account holds 500 comments. Remove some to send more. |
| `err.exists` | You have already sent this comment on this place. |
| `err.invalid` | This comment could not be sent: {reason}. |

**S-27, the agreement for comments** (prefix `comment_agree.`; the name's rule words are `photo_agree.name_bad`):

| key | text |
|---|---|
| `title` | Before your first comment |
| `check` | Every comment is checked by the person who looks after the map before anyone else sees it. |
| `licence` | A comment that is used is shown to everyone on its place with your name and the day, under the licence "Creative Commons Attribution-ShareAlike 4.0" (CC BY-SA 4.0). |
| `means` | Anyone may then copy and use it, if they credit you and share what they make from it under the same licence. That cannot be taken back for copies already made. |
| `remove` | You can remove your comment from Interesting Rocks at any time. |
| `promise_head` | By sending a comment you confirm that: |
| `promise_own` | the words are your own, not copied from somewhere else; |
| `promise_people` | it gives no one's name, address or other details without their agreement; |
| `promise_rules` | it follows the rules for comments. |
| `rules_link` | Read the rules |
| `licence_link` | Read the licence |
| `name_label` | Name to credit you with |
| `name_hint` | Shown with every comment and photo you send. Any name you like, but not your email address. |
| `agree` | I agree |
| `later` | Not now |
| `changed` | The rules for comments have changed. Please read them again before your next comment. |

**S-13, My reports** (rows added to the `reports.` table):

| key | text |
|---|---|
| `tab_reports` | Visit logs ({n}) |
| `tab_comments` | Comments ({n}) |
| `comments_empty` | You have not added any comments. Open a place and tap "Add a comment". |

**Changed rows** (key: new text):

| key | text |
|---|---|
| `photo_flag.hide` | Also hide photos and comments by this person on this phone |
| `photo_agree.name_hint` | Shown with every photo and comment you send. Any name you like, but not your email address. |
| `settings.hidden_people_one` | Photos and comments hidden from 1 person |
| `settings.hidden_people_other` | Photos and comments hidden from {n} people |
| `account.credit_name` | Name on your photos and comments: {name} |
| `account.credit_hint` | A new name is used for photos and comments you send from now on. |
| `account.delete_hint` | Removes your account, your reports, your photos and your comments from our server. |
| `delete.body` | This deletes your account and the reports, photos, comments and places you sent from our server, straight away. Counts come off the places. Accepted places and corrections stay on the map, with nothing linking them to you. |
| `page.delete.body` | This deletes your account, reports, photos, comments and places not accepted, straight away. Their counts come off the places. Accepted places and corrections stay, with nothing linking them to you. Backups and logs go within 14 days. |
| `page.export.notes` | Everything our server keeps about your account: your address, your devices, the places you marked, and the reports, photos, comments, places and suggestions you sent. A report, photo or place holds where it was made, unless you said no. |
| `page.rules.title` | Rules for photos, comments and places |

**The appendix: mails, review pages, rules** (new rows):

| key | text |
|---|---|
| `mail.notice.comments_one` | 1 comment |
| `mail.notice.comments_other` | {n} comments |
| `mail.notice.comment_flags_one` | 1 reported comment |
| `mail.notice.comment_flags_other` | {n} reported comments |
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
| `page.review.comment.check_content` | Nothing rude, hateful, threatening, sexual, unlawful or advertising. |
| `page.review.comment.check_safe` | It does not urge anyone onto private land or into danger. |
| `page.review.comment.check_copy` | It does not look copied from a book or a website. |
| `page.review.comment.accept` | Accept |
| `page.review.comment.reject` | Do not use |
| `page.review.comment.reason` | Why not |
| `page.review.comment.no_reason` | Choose a reason |
| `page.review.comment.flag_meta` | Reported by {count} phones. Latest {day}: {reasons}. |
| `page.review.comment.flag_note` | Words with a report: {note} |
| `page.review.comment.keep` | Keep it shown |
| `page.review.comment.take_down` | Take it down |
| `page.review.comment.hidden` | Hidden until you decide: three phones reported it. |
| `page.review.comment.kind` | Comment |
| `page.review.comment.decision.kept` | kept shown |
| `page.review.comment.recent_body` | An accept, a keep or a decision not to use it can be undone for 24 hours. A take-down cannot. |
| `page.review.comment.undone` | Undone. |
| `page.review.comment.error.not_found` | That comment is no longer here. Its writer may have removed it or deleted their account. |
| `page.review.comment.error.not_pending` | That comment was already decided, or was removed by its writer. |
| `page.review.comment.error.bad_decision` | That choice does not fit this comment. |
| `page.review.comment.error.bad_reason` | Choose why the comment is not used, then press the button again. |
| `page.review.comment.error.cannot_undo` | That decision can no longer be undone: only the last 24 hours' decisions can, and never a take-down. |
| `page.review.comment.flag.offensive` | offensive or unpleasant |
| `page.review.comment.flag.private` | personal details |
| `page.review.comment.flag.spam` | advertising or spam |
| `page.review.comment.flag.misleading` | wrong or dangerous |
| `page.review.comment.flag.unlawful` | may be unlawful |
| `page.review.comment.flag.other` | something else |
| `page.rules.comments_head` | Comments |
| `page.rules.comments_own` | Write only your own words, about the place: what it is like, how to find it, what to look out for. |
| `page.rules.comments_people` | Leave out names, addresses, phone numbers and anything else about other people. |
| `page.rules.comments_safe` | Do not urge anyone onto private land or into danger. |
| `page.rules.comments_content` | Nothing rude, hateful, threatening, sexual, unlawful or advertising. The name you are credited with follows the same rules. |
| `page.rules.comments_enforce` | Comments that break these rules are not used, are taken down when reported, and can stop you sending more. |
| `page.rules.comments_report` | To report a comment, tap "Report this comment" under it, or write to {contact}. |

The review page's text flags reuse `page.review.flags` and `page.review.flag.*`; Mute and Undo reuse
`page.review.mute` and `page.review.undo`. 153 rows are new and 11 change; the three longest changed rows are 222,
234 and 236 characters, under the lint's 240.

## 8. Tests planned (tags `[REQ-22]`, plus `[REQ-13]` or `[REQ-14]` where noted)

| Id | Level | Proves (REQ-22's evidence) |
|---|---|---|
| SV-COMMENT-01 | server | Migration 0007 on a database holding rows of every earlier table; every read of the package runs. |
| SV-COMMENT-02 | server | E45: 201; a repeat 200; same id with other content 409; signed out 403; feature off 404 for E45 to E52; a muted writer answered the same and never queued. |
| SV-COMMENT-03 | server | Validation against `core/fixtures/comments/records.json`: text length, a letter or digit, control and direction characters, line feeds, place, day, credit, licence, outdated agreement. |
| SV-COMMENT-04 | server | Limits: 10 a day, 20 pending, 5 on one place, 500 in all, the rate; `comment_exists` by folded text on the same place only. |
| SV-COMMENT-05 | server | E46: accepted only, not hidden, not muted or the store reviewer's, newest day first, at most 20 with `more`; no id, position, email or handle; `author` equals E33's for the same account and differs from the review handle. [REQ-14] |
| SV-COMMENT-06 | server | E47 lists the writer's own in every state with its reason; another account sees none. E48 removes, clears the text, leaves E46 at once; a repeat 200; another's 404; the row goes after 30 days. [REQ-14] |
| SV-COMMENT-07 | server | E49: one per device and comment; three devices hide; 404 for anything not accepted; `flag_device` counts photo and comment reports together. |
| SV-COMMENT-08 | server | E50: queue order, text flags by name, the reported list grouped; non-reviewer 403. |
| SV-COMMENT-09 | server | E51: accept publishes; reject needs a reason; keep shows again; take down; undo of accept, keep and reject within 24 hours, never of a take-down; no way to change the text. |
| SV-COMMENT-10 | server | Mute takes accepted comments out of E46 and pending ones out of the queue and the notice at once; the writer's E47 is unchanged; unmute restores. |
| SV-COMMENT-11 | server | The notice counts new comments and reported comments as two kinds, once, never as a reminder; their watermarks are written only while comments are on (extends SV-NOTICE). |
| SV-COMMENT-12 | server | Account deletion deletes every comment, accepted ones too, and the reports its devices made. [REQ-14] |
| SV-COMMENT-13 | server | E19 lists comments; prune expires 90-day pending ones, deletes removed rows after 30 days and decided reports after 180; the corrections export is byte-identical with and without comments. [REQ-14] |
| SV-COMMENT-14 | server | Pages: a text holding markup and a script tag is shown as text; CSRF and origin on the form; `default-src 'none'`; the tab on every review page; `/rules` has the comments part only while comments are on. |
| CU-COMMENT-01 | core unit | Record builder and validation read the shared fixtures the Go tests read. |
| CU-COMMENT-02 | core unit | State words for every local and server state; `needsCommentAgreement`; the name prefilled from the photo agreement and written to both. |
| CU-COMMENT-03 | core unit | The hidden list: a hidden author's comments and photos both left out; a reported comment left out; queued reports with `kind`; an older value read unchanged. |
| AU-COMMENT-01 | app unit | User migration 7; a comment is saved and shown offline; sent once after a dropped answer, under its own account only. |
| AU-COMMENT-02 | app unit | Every row of `error-codes.json` plus `comment_limit` (pending retried after 6 h; per place and total failed), `comment_exists`, `agreement_outdated` (Send again makes a new id). |
| AU-COMMENT-03 | app unit | E47 refresh: a comment from another phone appears; one removed elsewhere goes; decisions and reasons arrive. |
| AU-COMMENT-04 | app unit | Removal in each state; a removal queued offline is sent. |
| AU-COMMENT-05 | app unit | Shared phone: another account sees none of them; they come back with their account; the 90-day prune. [REQ-14] |
| AU-COMMENT-06 | app unit | The card's comments: E46 once per online opening, kept 10 minutes, hidden people and reported comments left out, the own accepted one drawn once, offline own only, nothing written to the database. |
| CT-COMMENT-01 | component | The agreement: name prefilled or asked, "I agree" records version, time and name, "Not now" makes nothing, a raised version asks again. |
| CT-COMMENT-02 | component | Add a comment: counter, 2 to 500, the public line with the name, discard asked only with text, Send saves and scrolls to the comment. |
| CT-COMMENT-03 | component | The card's section: others' comments with byline and the licence line linked to the deed, Report only on others', own ones in each state with Remove, the offline, loading, failed and none lines; no section while `features.comments` is absent. [REQ-13] |
| CT-COMMENT-04 | component | Report this comment: six reasons, note, the hide tick, the offline line, the contact. |
| CT-COMMENT-05 | component | My reports' Comments tab; Settings' hidden row; Account's name row; About's rules row while only comments are on. |
| BE-COMMENT-01 | browser e2e | Sign in, add a comment, the reviewer accepts it; a second browser context sees it credited with name and day; a comment holding markup shows as text. [REQ-13] |
| BE-COMMENT-02 | browser e2e | Offline: saved and shown as the person's own; sent once when back online. |
| BE-COMMENT-03 | browser e2e | Not used: the writer sees the reason in a second signed-in context; a stranger's context never sees it. |
| BE-COMMENT-04 | browser e2e | A signed-out context reports a comment and hides its writer: their comments and photos go from that context; three reports hide it for everyone; the reviewer takes it down. |
| BE-COMMENT-05 | browser e2e | Deleting the account takes its accepted comment off the card for others. [REQ-14] |
| EM-COMMENT-01 | emulator | Type a comment with the emulator's keyboard: the field and Send stay above the keyboard; it reaches the emulator server. |
| EM-COMMENT-02 | emulator | Network off: kept and shown; network on: sent once. |
| EM-COMMENT-03 | emulator | The app killed with the layer open: nothing half-made is left; a saved comment survives. |

## 9. Build plan

Each step is one agent in one sitting, ends with `make verify` green, and is committed. After step 1, two lines run side
by side: the server (2, 3) and the app (4, 5, 6, one after another); 7 needs both lines; 8 needs 2 and 6; 9 needs all.

1. **Words and fixtures.** Section 7 into `ux.md` (S-08's new table, S-09's report table, a new screen S-27 for the form
   and the agreement, S-13, the changed rows, the appendix; `LAYER.COMMENT` in 1.4), section 6's notice into
   `privacy.en-GB.md`, the generators; `core/fixtures/comments/` (`records.json`: valid records with their canonical
   form and hash, invalid ones with their answer, in the form of `core/fixtures/places/proposals.json`; a README).
   Proved by the text checks and the server's text tests.
2. **Server: comments.** `internal/comments`, migration 0007, settings, E45 to E49, `features.comments`, the shared
   author helper, the two error codes, limits, api.md section 20 and its index rows, server.md brought into line.
   SV-COMMENT-01 to 07.
3. **Server: review.** E50 to E52, the tab on every review page, `/rules`, mute, the notice's two kinds, prune,
   deletion step 3c, E19. SV-COMMENT-08 to 14.
4. **Core and storage.** Record builder and validation, the agreement (`ir.comments.agreement`, the shared name), state
   words, the hidden list's new fields, the error codes; user migration 7 and the `UserStore` calls; data.md brought
   into line. CU-COMMENT-01 to 03.
5. **App: job and data.** `CommentOutbox`, the `comments` job after `places`, E47 refresh, I-36 rules, the card's E46
   store and its 10-minute memory, queued reports of comments sent with the photo ones. AU-COMMENT-01 to 06.
6. **App: screens.** The card's section, Add a comment (`LAYER.COMMENT`), the agreement, the report dialog for
   comments, My reports' tabs, the changed Settings, Account and About rows. CT-COMMENT-01 to 05.
7. **End to end in the browser.** BE-COMMENT-01 to 05 against the real server.
8. **Android emulator.** EM-COMMENT-01 to 03. Must be proved here: the keyboard and the full-height layer; the queue
   across network loss; a kill with the layer open.
9. **Release.** The privacy notice live, then the server with `COMMENTS_ENABLED=1`, then the app as version 0.6.0
   (60000), Android and the next iPhone build (no native change, one Mac run). Before the App Review notes are entered,
   one comment is shown on Angel of the North from an account of the operator's own, a second one beside the account
   that sent the example photo (reading 33), so hiding its writer does not also hide that photo: written by the
   operator, saying plainly that it is an example ("An example comment, to show where comments appear. Comments from
   visitors are checked before anyone sees them."), credited "Interesting Rocks team", sent through the app and
   accepted on the review page; it is not presented as a visitor's and can be removed once real comments exist. Then
   the notes' paragraph (section 6), the store files' new sections recording that no answer changed. Cannot be proved
   without a real phone: the keyboard and the layer on an iPhone and an iPad.

## 10. What is not in this stage

Replies, threads, mentions, likes or votes; editing a comment after sending (remove and write again); the reviewer
editing a comment; formatting or links that open; photos inside a comment; comments on a proposed place or on a place
that has left the map; comments in the offline data, in the corrections export or on the website; more than the newest
20 on a card (no paging); notifications to a writer when a comment is accepted (they see it in the app); automatic
filtering of words; comments following a place whose id changes (as photos, they stay under the old id).

## 11. For the owner

1. Comments are shared under CC BY-SA 4.0 with the writer's chosen name and the day, like photos.
2. You accept or reject a comment as written: there is no editing, by you or by the writer.
3. Deleting an account deletes all its comments, accepted ones too, as for photos.
4. Hiding a person on a phone hides both their photos and their comments.
5. Up to 500 characters; at most 5 per person on one place; 10 a day, 20 waiting, 500 in all.
6. Links, emails and phone numbers are allowed but flagged to you, and never made clickable.
7. Comments waiting 90 days unchecked expire; three phones' reports hide one until you decide.
8. The card shows the newest 20 comments; there are no replies or likes.
9. Apple's reviewers need a shown comment to report: one example comment, saying it is an example, goes on Angel of the North.
10. The Rules row in About will show whenever photos, comments or places are on, not only with photos.

## Sources (as read for `photos.md` on 10 December 2026)

- Google Play, User Generated Content (terms first, reporting and blocking, moderation): https://support.google.com/googleplay/android-developer/answer/9876937
- Apple, App Review Guidelines 1.2 (filtering, reporting, blocking, contact): https://developer.apple.com/app-store/review/guidelines/
- Creative Commons BY-SA 4.0 deed: https://creativecommons.org/licenses/by-sa/4.0/
