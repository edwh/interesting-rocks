# Server design

Owner: the server and everything that crosses the wire. The HTTP contract (paths, bodies, errors, the report model, fixtures) is in
`../api.md`; this file says how the server is built and why. Requirement ids are `REQ-nn`; decisions are `D-SRV-nn`; sign-in rules are `S-nn`.
Written 8 December 2026. Brief section J, K and H are the frame.

## 1. What this server is

One Go program, one SQLite file, one core, under 1 GB of memory. It listens on loopback behind a TLS proxy. It does seven jobs: devices and
sign-in, sync of visited and wishlist, reports, community status, review and export, data files, and a few HTML pages.

| Id | Decision | Reason / requirement |
|---|---|---|
| D-SRV-01 | Go 1.26, standard library `net/http` router (method and path patterns), `log/slog` JSON, `database/sql` with `modernc.org/sqlite` (`CGO_ENABLED=0`), `html/template`, `net/smtp`. No other module. | Brief A and J; licences. |
| D-SRV-02 | One writer: all writes go through one `*sql.DB` limited to one connection (`SetMaxOpenConns(1)`); reads use a second `*sql.DB` of up to 4 connections. Each state-changing operation is one transaction in one function of a store package. | `database is locked` never reaches a person; testable with `-race`. |
| D-SRV-03 | The clock is injected (`clock.Clock`); tests use a fake clock; `ROCKS_ENV=test` may read the time from the file in `ROCKS_TEST_CLOCK_FILE` so a browser test can move time. | Expiry and age rules are tested by moving time. |
| D-SRV-04 | The server does not hold the places database. It validates only the shape of place ids and layer keys and stores the snapshot sent with each report. | The phone is the authority; ids can disappear (data design). |
| D-SRV-05 | Everything that decides something (validation, merge, roll-up, state machine) is a function of plain values in its own package with no HTTP in it. Handlers only decode, call and encode. | Unit tests without a server. |
| D-SRV-06 | Removing or demoting is immediate for every check made per request (allow-list, muted, deleted, signed out). Nothing is cached across requests except the rate limiters and the parsed configuration. | No stale permission. |

## 2. Package layout

```
server/
  go.mod                         module interestingrocks
  VERSION is read from ../VERSION at build time (-ldflags -X main.version)
  cmd/rocks-server/main.go       subcommands: serve | migrate | check-config | export-corrections | places-current | places-published | backup | prune
  internal/
    config/       env -> Config; validation; Redacted() for check-config; refusals (section 12)
    clock/        Clock, Real, Fake, FileClock (test only)
    db/           Open (pragmas), RunMigrations, WriterTx helper
      migrations/ 0001_core.sql 0002_reports.sql 0003_sync.sql 0004_suggestions.sql 0005_photos.sql 0006_proposals.sql 0007_comments.sql 0008_visit_shares.sql 0009_visit_share_report.sql 0010_visit_share_comment.sql 0011_login_code.sql   (embedded)
    ids/          random tokens, base64url, SHA-256 and HMAC helpers, UUIDv7 parse and time
    auth/         NormaliseEmail, devices, logins state machine, web sessions, deletion requests, reviewer check, sandbox account
    mail/         Mailer interface; SMTP, File, Log and Fake mailers; MIME builder; templates (embedded); async Queue
    report/       model, Validate, Canonicalise, presence consistency, store (create, list, withdraw)
    syncx/        merge rule, store, cursor
    rollup/       constants.go, Compute (pure), Recompute (store), sweeps
    review/       queue, decisions, mute, corrections table, Export
    suggest/      model, validate, store
    privacy/      ExportAccount, DeleteAccount
    photo/        photos from people (photos.md): the upload record's checks, the JPEG check, pixel limits, the walk of the
                  segments that bounds a decode's memory and scans, EXIF orientation,
                  area-average scaling, the two copies with no metadata (one decode at a time), the photos store, the files,
                  the review queue and decisions, reports of photos, and the photo prune
    places/       new places proposed by people (new-places.md): the proposal record's checks and canonical form, the
                  proposals store, the limits, removal and release, the review queue and decisions, the prune, the export's places
    comments/     comments on a place (comments.md): the comment record's checks and canonical form, the comments and
                  comment_flags store, the limits and the duplicate rule, removal, reports and hiding, the review queue and
                  decisions, the prune, deletion and the export's comments
    placepages/   a place's page and preview picture (section 17): reads the app's places database, the words, the drawing
    data/         static data handler
    ratelimit/    bounded token buckets
    api/          route table, middleware, JSON helpers, handlers E01 to E25, E29 to E35 (photos.go), E36 to E38 (photo_review.go),
                  E39 to E41 (places.go), E42 to E44 (place_review.go), E45 to E49 (comments.go) and E50 to E52
                  (comment_review.go)
    web/          HTML templates (embedded), page handlers (E28), session cookie, CSRF
    prune/        daily job
    notice/       the review notice: when to tell the reviewers, its state in meta (section 8.6)
    testutil/     server harness, fake mailer, fixtures loader, log capture
  deploy/         interesting-rocks.service, server.env.example, nginx.conf.example, Caddyfile.example,
                  rocks-backup.service, rocks-backup.timer, deploy.sh, README.md
```

Rules (D-SRV-07): `report`, `syncx`, `rollup` and `auth` import no `net/http`. `api` and `web` import everything; nothing imports `api`. Handlers are
listed in one function `Routes()` as a table of `"METHOD /path"` to handler, wrapper (`device`, `account`, `reviewer`, `web`) and limiter name, so the
route table can be read in one place and walked by a test (S-37).

## 3. Database

### 3.1 Settings

On open, for both pools: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`, `cache_size=-8000` (8 MB per connection),
`temp_store=FILE`, `mmap_size=0`, `journal_size_limit=33554432`, `wal_autocheckpoint=1000`. Reads use `query_only=ON`. Time is stored as integer Unix
seconds (UTC). Days are `TEXT 'YYYY-MM-DD'`. Ids from the client are TEXT. Tokens are stored as 32-byte SHA-256 BLOBs.

### 3.2 Migrations (D-SRV-08)

- Numbered files `NNNN_name.sql`, embedded, applied in order inside one transaction each, forward only. The applied number is `PRAGMA user_version`; a table
  `schema_migrations(version, name, applied_at)` records each step for people.
- The server refuses to start (and `migrate` refuses) when the database's version is higher than the newest embedded one ("this database is newer than the
  server"), and when a file is missing from the sequence.
- `serve` runs pending migrations at start after copying the database with `VACUUM INTO` to `<STATE_DIR>/backups/pre-migrate-<version>.db` (kept; removed by
  the backup keep rule). `migrate --dry-run` prints the steps and changes nothing.
- A step that fails rolls back and the server does not start.
- Each migration has a test (S-40) that builds the previous schema from the embedded files, inserts rows with SQL written by hand into it, runs the
  migration, then runs every read query of every package against it. A failed query must return an error or log a line, never an empty list.
- Migrations that add columns write `ALTER TABLE ... ADD COLUMN` with a default; none drops or rewrites a column in version 1.

### 3.3 Schema

All tables are `STRICT`. Foreign keys are on.

```sql
-- 0001_core.sql
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);         -- 'created_at', 'last_window_sweep', 'last_maturity_sweep', 'review_notice_*' (8.6)
CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);  -- 'sync', 'status'
INSERT INTO counters(name, value) VALUES ('sync', 0), ('status', 0);

CREATE TABLE users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,        -- never reused
  email       TEXT    NOT NULL UNIQUE,                  -- lower-case, normalised
  created_at  INTEGER NOT NULL,
  sync_id     TEXT    NOT NULL,                         -- 8 base64url chars, random; part of the sync cursor
  muted_at    INTEGER,
  sandbox     INTEGER NOT NULL DEFAULT 0 CHECK (sandbox IN (0,1))   -- the store-reviewer account
);

CREATE TABLE devices (
  id            TEXT    PRIMARY KEY,                    -- 16 base64url chars (12 random bytes)
  token_hash    BLOB    NOT NULL UNIQUE,                -- SHA-256 of the 32-byte token
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  platform      TEXT    NOT NULL CHECK (platform IN ('android','ios','web','test')),
  label         TEXT    NOT NULL DEFAULT '',
  app_version   TEXT    NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  last_seen_day INTEGER NOT NULL,                       -- days since 1970-01-01; written at most once a day
  signed_in_at  INTEGER
);
CREATE INDEX devices_user ON devices(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX devices_idle ON devices(last_seen_day) WHERE user_id IS NULL;

CREATE TABLE logins (
  request      TEXT    PRIMARY KEY,                     -- 24 base64url chars (18 random bytes)
  link_hash    BLOB    NOT NULL UNIQUE,                 -- SHA-256 of the 32-byte link
  kind         TEXT    NOT NULL CHECK (kind IN ('app','web')),
  device_id    TEXT    REFERENCES devices(id) ON DELETE CASCADE,   -- NULL for web (review) sign-ins
  email        TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  approved_at  INTEGER,
  withdrawn_at INTEGER,
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE      -- set when approved
);
CREATE INDEX logins_device ON logins(device_id) WHERE approved_at IS NULL AND withdrawn_at IS NULL;
CREATE INDEX logins_email_time ON logins(email, created_at);
CREATE INDEX logins_expiry ON logins(expires_at);

CREATE TABLE deletions (
  id          TEXT    PRIMARY KEY,                      -- 16 base64url chars
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_hash   BLOB    NOT NULL UNIQUE,
  code_hash   BLOB    NOT NULL,                         -- HMAC-SHA256(secret, id || code)
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used_at     INTEGER
);
CREATE INDEX deletions_user ON deletions(user_id, created_at);

CREATE TABLE web_sessions (
  id_hash     BLOB    PRIMARY KEY,                      -- SHA-256 of the cookie value
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,                         -- absolute: created_at + 12 h
  last_seen_at INTEGER NOT NULL                         -- idle limit 2 h
);

CREATE TABLE mail_log (at INTEGER NOT NULL, kind TEXT NOT NULL);       -- signin, deletion, review, review_notice; for the hourly ceiling
CREATE INDEX mail_log_at ON mail_log(at);

CREATE TABLE blocked_emails (email_hmac BLOB PRIMARY KEY, created_at INTEGER NOT NULL);   -- muted accounts that were deleted

-- 0002_reports.sql
CREATE TABLE reports (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,                         -- client UUIDv7
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id    TEXT    NOT NULL,
  layer       TEXT    NOT NULL,
  day         TEXT    NOT NULL,
  outcome     TEXT    NOT NULL CHECK (outcome IN ('found','not_found','not_looked')),
  band        TEXT    NOT NULL CHECK (band IN ('at','near','away','unknown')),
  condition   TEXT,
  access      TEXT,
  gone        INTEGER NOT NULL DEFAULT 0,
  needs       TEXT    NOT NULL DEFAULT '',              -- sorted, comma separated
  body        TEXT    NOT NULL,                         -- canonical JSON
  body_hash   BLOB    NOT NULL,
  flags       INTEGER NOT NULL DEFAULT 0,               -- 1 url, 2 email, 4 phone found in free text
  status      TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn')),
  created_at  INTEGER NOT NULL,
  withdrawn_at INTEGER,
  UNIQUE (user_id, id)          -- unique per account only: review names a report by seq (api.md 13.1 "item")
);
CREATE INDEX reports_place ON reports(place_id, status, day);
CREATE INDEX reports_user ON reports(user_id, seq DESC);
CREATE INDEX reports_user_place_day ON reports(user_id, place_id, day);
CREATE INDEX reports_withdrawn ON reports(withdrawn_at) WHERE status = 'withdrawn';

CREATE TABLE report_parts (
  report_seq  INTEGER NOT NULL REFERENCES reports(seq) ON DELETE CASCADE,
  part        TEXT    NOT NULL,                         -- position | gone | access | detail:<n> | note
  review      TEXT    NOT NULL DEFAULT 'pending' CHECK (review IN ('pending','accepted','rejected','stale')),
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  final_text  TEXT,
  publish     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (report_seq, part)
) WITHOUT ROWID;
CREATE INDEX parts_queue ON report_parts(created_at) WHERE review = 'pending';

CREATE TABLE export_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, changes INTEGER NOT NULL, file TEXT NOT NULL);

CREATE TABLE corrections (                               -- accepted facts; no link to a person
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  report_seq  INTEGER,                                   -- plain number, no foreign key; set NULL when the report goes
  part        TEXT    NOT NULL,
  place_id    TEXT    NOT NULL,
  layer       TEXT    NOT NULL,
  place_name  TEXT    NOT NULL,
  place_src   TEXT,
  kind        TEXT    NOT NULL CHECK (kind IN ('move','gone','access','set','note')),
  payload     TEXT    NOT NULL,                         -- JSON
  day         TEXT    NOT NULL,                         -- the report's day
  decided_at  INTEGER NOT NULL,
  exported_in INTEGER REFERENCES export_batches(id)
);
CREATE INDEX corrections_open ON corrections(decided_at) WHERE exported_in IS NULL;
CREATE UNIQUE INDEX corrections_part ON corrections(report_seq, part) WHERE report_seq IS NOT NULL;

CREATE TABLE place_status (
  place_id    TEXT    PRIMARY KEY,
  seq         INTEGER NOT NULL,
  removed     INTEGER NOT NULL DEFAULT 0,
  body        TEXT    NOT NULL,                         -- the public JSON record, without id
  changed_at  INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX place_status_seq ON place_status(seq);

-- 0003_sync.sql
CREATE TABLE sync_items (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('visited','wishlist')),
  place_id    TEXT    NOT NULL,
  present     INTEGER NOT NULL CHECK (present IN (0,1)),
  day         TEXT,
  at_ms       INTEGER NOT NULL,
  device_id   TEXT    NOT NULL,                         -- the writer; not a foreign key (devices can be deleted)
  name        TEXT,
  layer       TEXT,
  lat5        INTEGER,                                  -- degrees * 1e5
  lon5        INTEGER,
  seq         INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, place_id)
) WITHOUT ROWID;
CREATE INDEX sync_user_seq ON sync_items(user_id, seq);

-- 0004_suggestions.sql
CREATE TABLE suggestions (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- NULL after the person is gone (kept only if accepted or done)
  name TEXT NOT NULL, url TEXT, covers TEXT NOT NULL, layer TEXT, size TEXT,
  format TEXT NOT NULL, licence TEXT NOT NULL, why TEXT, i_run_it INTEGER NOT NULL DEFAULT 0, contact_ok INTEGER NOT NULL DEFAULT 0,
  body_hash   BLOB    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','accepted','declined','done')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (user_id, id)
);
CREATE INDEX suggestions_status ON suggestions(status, seq);
```

(`UNIQUE (user_id, id)` with a NULL `user_id` is allowed more than once in SQLite, which is intended: anonymised suggestions never collide.)

`0005_photos.sql` adds `photos` and `photo_flags` exactly as `photos.md` 6.1 gives them, both `STRICT`. Positions are columns
(`pos_lat5`, `pos_lon5`, `pos_acc_m`, `pos_from`) and never in a file; `decided_at` of a `removed` row is when it was removed. The
migration runs whether or not `PHOTOS_ENABLED` is set; with photos off the tables stay empty.

`0006_proposals.sql` adds `proposals` exactly as `new-places.md` 4.1 gives it, `STRICT` (the design's text lacked the word; every
table has it). The id is unique over all accounts (the place id is `ir-` and the id). `user_id` and `decided_by` are
`ON DELETE SET NULL`, but a deletion never relies on it: step 3b of 10.2 deletes or releases each row first. A released row has
`user_id`, `note`, `fix_*`, `flags` cleared, `nearby` `'[]'` and `body_hash` empty; `lat5`/`lon5` become the final position
where there is one, `acc_m` is cleared, `method` becomes `map`, `agreed_at` 0 and `created_at` is cut to its day (`places.ReleaseSQL`). The migration runs whether or not
`PLACES_ENABLED` is set; with places off the table stays empty.

`0007_comments.sql` adds `comments` and `comment_flags` exactly as `comments.md` 4.1 gives them, both `STRICT`. A comment's id
is unique per account (`UNIQUE (user_id, id)`), its `key` (22 random base64url characters, 128 bits) over all. `user_id` is
`ON DELETE CASCADE` and `comment_seq` too, but a deletion never relies on it: step 3c of 10.2 deletes them first. `body` is
`''` once removed and `decided_at` of a `removed` row is when it was removed. The migration runs whether or not
`COMMENTS_ENABLED` is set; with comments off the tables stay empty.

`0008_visit_shares.sql` adds `visit_shares`, `STRICT`: a visit somebody chose to share by a link (section 18). `key` (22 random
base64url characters, 128 bits) is its address; `photo_id` names one of the person's own photos with no foreign key; `user_id` is
`ON DELETE CASCADE`. `0009_visit_share_report.sql` adds `report_id`, the visit's report, and
`0010_visit_share_comment.sql` `comment_id`, the comment whose words are shown, the same way.

The 120,000-place sizing: `place_status` holds one row per place with a report, about 200 bytes each, so 24 MB at worst; `changes` reads
`WHERE seq > ? ORDER BY seq LIMIT n` on `place_status_seq` (the test checks the query plan uses the index and no sort).

### 3.4 Retention and pruning (D-SRV-09)

The prune job runs once a day at `PRUNE_HOUR` (default 03, server local time), once 60 seconds after start, and on `rocks-server prune`. Each step is its own
transaction, so a failure in one does not stop the rest. After the steps it runs `PRAGMA wal_checkpoint(TRUNCATE)` and, weekly, `PRAGMA optimize`.

| What | Rule | Why |
|---|---|---|
| `logins` | delete when `expires_at < now - 24 h` | A poll right after expiry still answers `expired`; the address stops being held. |
| `deletions` | delete when `expires_at < now - 24 h` or `used_at` set | |
| `web_sessions` | delete when expired or idle over 2 h | |
| `devices` | delete when `user_id IS NULL` and `last_seen_day < today - 180` | An abandoned install holds nothing. |
| `mail_log` | delete older than 2 days | The ceiling looks back 1 hour. |
| `report_parts` | `pending` older than 90 days becomes `stale` | One reviewer; the queue must not grow without bound. |
| `reports` | `status = withdrawn` and older than 30 days: set `corrections.report_seq` NULL, then delete (parts cascade) | |
| `place_status` | rows with `removed = 1` older than 400 days deleted | Clients full-resync after 300 days. |
| `blocked_emails` | older than 365 days deleted | |
| `suggestions` | `declined` older than 180 days deleted | |
| `photos` | whatever `PHOTOS_ENABLED` is (rows left from a time photos were on are pruned all the same; 11 December 2026, finding P6): `pending` older than 90 days becomes `expired` (position and disk cleared, files deleted after the commit); `removed` rows deleted 30 days after their removal | One reviewer; nothing waits for ever. Other phones of the author learn of a removal meanwhile (`photos.md` 6.3). |
| `photo_flags` | whatever `PHOTOS_ENABLED` is: an open report of a photo no longer accepted is closed (`taken_down`, `decided_at` the time of the prune); decided (`kept`, `taken_down`) older than 180 days after the decision deleted; open ones of accepted photos kept; then the hidden mark of every hidden or reported photo is worked out again (`internal/hiding`) | The privacy notice's promise for reports of photos; nothing missed stays hidden. |
| `PHOTO_DIR/files` | whatever `PHOTOS_ENABLED` is (a missing folder is read as empty and never made): a copy whose key has no `pending` or `accepted` row, and a half-written `.w-*`, deleted once over an hour old (file time, wall clock) | A delete that failed after a decision, or a crash between writing the copies and storing the row; the hour keeps an upload in flight safe. |
| `PHOTO_DIR/tmp` | files older than an hour deleted at start (`Run`) and by the daily prune | An upload's temporary file lives only while its request runs. |
| `proposals` | only while `PLACES_ENABLED=1`: `pending` older than 90 days becomes `expired` (`decided_at` the time of the prune); nothing is deleted by age. Whatever the switch: a row an earlier version released is released again by today's rule (`places.ReleaseLeftovers`) | One reviewer; nothing waits for ever. The sender keeps seeing it with its state (`new-places.md` 4.6). |
| `comments` | whatever `COMMENTS_ENABLED` is (11 December 2026, finding P6): `pending` older than 90 days becomes `expired` (`decided_at` the time of the prune; the text kept for the writer); `removed` rows deleted 30 days after their removal | One reviewer; nothing waits for ever. The writer's other phones learn of a removal meanwhile (`comments.md` 4.7). |
| `comment_flags` | whatever `COMMENTS_ENABLED` is: an open report of a comment no longer accepted is closed (`taken_down`, `decided_at` the time of the prune); decided (`kept`, `taken_down`) older than 180 days after the decision deleted; open ones of accepted comments kept; then the hidden mark of every hidden or reported comment is worked out again (`internal/hiding`) | The privacy notice's promise for reports of comments; nothing missed stays hidden. |
| `export_batches`, `corrections` | kept | Public in git once applied. |
| `meta` rows `review_notice_*` | kept (four rows, six while photos are on, one more while places are on, two more while comments are on, overwritten in place) | The review notice's state (8.6): times and server numbers, nothing about a person. |
| `sync_items` | tombstones kept for the account's life | Needed so a deletion is remembered after weeks offline. |
| Roll-up window sweep | put in `status_due`, for the publish that follows, the places that have a report whose `day` crossed a window boundary since `meta.last_window_sweep` | Old logs age out of the status. |

## 4. Request pipeline

Order for every request (D-SRV-10): recover from panic (500 `internal`, log the stack, never the request) then request id then
in-flight semaphore (not for `/data/`) then timeouts then security headers then CORS then client address then logging then upgrade check then address limiter then
router then wrappers then handler.

- Server timeouts (`http.Server`): `ReadHeaderTimeout` 5 s, `ReadTimeout` 15 s, `WriteTimeout` 30 s, `IdleTimeout` 60 s, `MaxHeaderBytes` 16 KB. Handlers
  for `/data/` call `http.ResponseController.SetWriteDeadline` for 10 minutes and `SetReadDeadline` for the request only.
- Every handler gets a context with a 20 s deadline (data files excepted); store calls take it.
- A route may declare its own `ReadTime` (only the photo upload E29 does: 120 s): its body may take that long to arrive instead
  of 10 s, and its handler deadline and write deadline grow by as much (`photos.md` 6.2). The upload also ends a body that sends
  no byte for 15 s: before each read of the body it moves the read deadline (`http.ResponseController.SetReadDeadline`) to 15 s
  ahead, never past the 120 s, and once the file is in it moves it to the handler's own deadline (review 4, S5).
- Graceful stop: on SIGINT or SIGTERM stop accepting, wait up to 20 s, close the pools, exit 0.
- Body reading: `http.MaxBytesReader` with the endpoint's cap, one JSON value, trailing data is 400 `bad_request`; `Content-Type` must be JSON on POST bodies.
- Log line (one per request, `slog` JSON to stderr): `ts`, `req` id, `method`, `path` (never the query string), `status`, `ms`, `bytes`, `dev` (device id when known),
  `err` (the error code for 4xx and 5xx). Never logged: bodies, headers, query strings, tokens, links, codes, cookies, email addresses, client addresses.
  Where an address must be recognised in a log, the first 8 hex characters of HMAC-SHA256(secret, address) are used (`ah`). (S-36)
- Client address: the peer address, unless the peer is in `TRUSTED_PROXIES`, in which case the rightmost `X-Forwarded-For` entry that is not itself a trusted
  proxy; if there is none, the peer. IPv4 keys are the full address; IPv6 keys are the /64. Without a trusted peer the header is ignored.

## 5. Sign-in: state machine and rules (REQ-07)

### 5.1 The state machine

States of one `logins` row (derived from columns):

| State | Columns | Leaves by |
|---|---|---|
| `pending` | `approved_at` NULL, `withdrawn_at` NULL, `expires_at > now` | approve, withdraw, time |
| `approved` | `approved_at` set, `user_id` set | (terminal) |
| `withdrawn` | `withdrawn_at` set | (terminal) |
| `expired` | not approved, not withdrawn, `expires_at <= now` | (terminal; deleted by prune) |

Operations (each a single transaction in `auth`):

1. `Start(device, email)`: checks limits (section 14); inserts a `pending` row (`kind=app`) with fresh `request` and `link`; withdraws the device's `pending` rows whose
   email differs; if the device has more than 5 pending rows withdraws the oldest; if the address has more than 5 pending rows withdraws the oldest.
   Sends the mail after the transaction commits. If the mail fails the row stays and the answer is 502 `mail_failed`. If the address equals `REVIEW_EMAIL` it
   sends nothing and calls `Approve` at once (rule S-35). No user lookup happens in `Start`.
2. `Approve(link, caller, code)`: in one transaction: find the row by `link_hash` with `pending` state; unless `caller` is the row's own device, the code that device shows must have come too
   (I-78: none, or a wrong one, changes nothing but `code_tries`, and the fifth wrong one withdraws the row); `UPDATE logins SET approved_at = now WHERE link_hash = ? AND approved_at IS NULL AND withdrawn_at IS NULL AND expires_at > now`, which must change exactly one row;
   check the address is not in `blocked_emails`; find or create the user by email (creating sets `sync_id`, `created_at`); for `kind=app`: set `devices.user_id`, `signed_in_at`,
   mark the device's other `pending` rows withdrawn; for `kind=web`: require the email on the allow-list and create a `web_sessions` row for the caller. If any step fails the
   transaction rolls back, so the link is still `pending` and can be tried again.
3. `Poll(device, request)`: reads the row where `request = ? AND device_id = ?`; `approved` only while `devices.user_id = logins.user_id`.
4. `SignOut(device)`: sets `devices.user_id = NULL`, withdraws the device's `pending` rows. Idempotent.

Single use, expiry (15 minutes), the identical answer for bad links and the no-GET rule follow from these definitions. Links and request ids are random (`crypto/rand`); only the
link's SHA-256 is stored; the request id is useless without the asking device's bearer because `Poll` also checks `device_id`.

### 5.2 Rules and tests

Each rule has one named test in `server/internal/api/signin_test.go` unless another file is given. All run through `httptest` with a fake mailer and fake clock; "store" means the test calls `auth` directly.
The list is the reference research's checklist of 34 edge cases, restated for this design and extended.

| Rule | Behaviour | Test |
|---|---|---|
| S-01 | Emails are trimmed and lower-cased; every fixture in `email-normalise.json` is accepted or refused as written; refused ones are 400 `bad_email` and send nothing. | `TestSignIn_EmailNormalisationFixtures` |
| S-02 | `start` without a bearer is 401; with a made-up bearer 401; with an extended or truncated token 401. | `TestSignIn_StartNeedsDevice` |
| S-03 | The `start` answer for a known and an unknown address has the same fields and same status; no user lookup occurs (query log asserts it). | `TestSignIn_StartAnswerIdenticalForKnownAndUnknown` |
| S-04 | The mail has a plain-text part and an HTML part, the link in both, a constant subject, a lower-cased recipient, a link beginning `PUBLIC_URL/signin?t=`, the words "15 minutes" and "if you did not ask". | `TestSignIn_MailContent` |
| S-05 | Per address: two quick requests pass, the third is 429 with `Retry-After`; other addresses are unaffected; a second device cannot dodge it; more than 6 in an hour is 429 even when spaced out (counted from `logins`). | `TestSignIn_RateLimitPerAddress` |
| S-06 | Per client address: bucket and hourly cap hold, with the `TRUSTED_PROXIES` rule deciding the address; a spoofed `X-Forwarded-For` from an untrusted peer does not change the key. | `TestSignIn_RateLimitPerIP`, `TestClientIP_TrustedProxyRules` |
| S-07 | Per device 10 per hour; overall `RATE_MAIL_PER_HOUR` ceiling (counted from `mail_log`) refuses further mail with 429 for everyone. | `TestSignIn_RateLimitPerDeviceAndOverall` |
| S-08 | A mailer that fails: 502 `mail_failed`, no crash, the response holds no link, the next try after the mailer recovers works, and the failed row was not usable by anyone who guessed it. | `TestSignIn_MailerFailure` |
| S-09 | A new request for a different address withdraws this device's pending links to other addresses; an approval of an old one then gives `link_invalid`. | `TestSignIn_DifferentAddressWithdrawsEarlierLinks` |
| S-10 | A new request for the same address leaves earlier links valid: the older one still signs in (the first mail often arrives second). | `TestSignIn_SameAddressKeepsEarlierLinks` |
| S-11 | Another device's pending links are never touched by this device's request. | `TestSignIn_OtherDevicesLinksUntouched` |
| S-12 | At most 5 pending rows per device and per address; the sixth withdraws the oldest. | `TestSignIn_PendingCap` |
| S-13 | A link works once: a second approve is 400 `link_invalid`. | `TestSignIn_LinkWorksOnce` |
| S-14 | A link works at 14 minutes 59 seconds and not at 15 minutes 1 second; the poll then says `expired`. | `TestSignIn_Expiry` |
| S-15 | Approving signs the asking device in with no poll; `GET /v1/me` shows the email; no poll was made. | `TestSignIn_ApproveSignsInWithoutPoll` |
| S-16 | A failure while completing (fault injected after the approval update) rolls back: the answer is 500, the row is still pending, the same link then works, the page did not claim success. | `TestSignIn_FailedCompletionIsUndone` |
| S-17 | Two concurrent approves of one link: exactly one is `ok`, the other `link_invalid` (run with `-race`); concurrent poll and approve never return a half state. | `TestSignIn_ConcurrentApproveExactlyOne` |
| S-18 | Approve with the asker's bearer: `signedIn: true`. Approve with another device's bearer, or none, and the asker's code: `ok` and `signedIn: false`; the other device is not signed in; the asker is. | `TestSignIn_LinkOpenedOnAnotherDevice` |
| S-19 | Unknown, expired, used and withdrawn links give byte-identical 400 bodies. | `TestSignIn_SameAnswerForEveryBadLink` |
| S-20 | `GET /signin?t=` and `HEAD` (with a valid link) change nothing in the database (a checksum of every table is equal before and after) and return the same page as for a bad link. | `TestSignIn_GetAndHeadNeverApprove` |
| S-21 | `POST /signin` with a valid `t` and the code approves and shows the success page; a bad `t` shows the generic page with status 400. | `TestSignIn_PagePostApproves` |
| S-22 | After a sign-in completes, the device's other pending links are withdrawn: a second link for the same address, opened later, is `link_invalid` and does not sign in again after a sign-out. | `TestSignIn_SigningInWithdrawsOtherLinks` |
| S-23 | The same address always reaches the same user; two devices can be signed in to one account; a user row is created at first approval, not at `start`. | `TestSignIn_SameAddressSameUser` |
| S-24 | An address in `blocked_emails` can ask and receive mail but its link is `link_invalid`. | `TestSignIn_BlockedAddressCannotSignIn` |
| S-25 | Sign-out: `GET /v1/me` has no account; the account's sync rows and reports are still there for the next sign-in. | `TestSignOut_KeepsAccountData` |
| S-26 | Sign-out withdraws links still waiting; an older link opened after sign-out is `link_invalid`. | `TestSignOut_WithdrawsWaitingLinks` |
| S-27 | Sign-out of an anonymous device is 200; signing a device out from the account list works and another account's device is 404. | `TestSignOut_IdempotentAndScoped` |
| S-28 | Poll answers `pending`, `approved`, `expired`, `unknown`; another device polling the same request id gets `unknown`. | `TestPoll_States`, `TestPoll_OtherDeviceGetsUnknown` |
| S-29 | Poll after approval is `approved` again while the device stays signed in; after sign-out or an account switch it is `unknown`. | `TestPoll_ApprovedRepeatsThenUnknownAfterSignOut` |
| S-30 | A device that never polled and never closed the waiting card is signed in after the link is opened elsewhere. | `TestSignIn_AppClosedStillSignedIn` |
| S-31 | There is no anonymous server data to adopt: the first `sync` after sign-in merges the phone's rows with the account's by the last-writer rule and loses none. | `TestSync_FirstSyncAfterSignInMergesLocalRows` |
| S-32 | Signing in to a different account on the same device: the old sync cursor is `cursor_mismatch` for the new account. | `TestSync_CursorFromOtherAccountIs409` |
| S-33 | Deleting an account removes the email, the devices, the logins (by email too), deletion requests, sessions, sync rows, reports; signing in again with the same address makes a new user with a new `syncId` and nothing in it; the old device token is 401. | `TestDelete_RemovesEverythingAndNewSignInIsEmpty` |
| S-34 | An address on `REVIEWER_EMAILS` is a reviewer on every request (the list is read, not stored); removing it and restarting (or sending SIGHUP) makes the next review call 403; a plain user gets 403; an anonymous device 401. | `TestReviewer_AllowListChecksEveryCall` |
| S-35 | The store-reviewer address: no mail is sent; the device is signed in at once; the answer to `start` has the same shape as any; the account is emptied (reports, photos, comments, new places, shared visits, sync rows, suggestions, other devices unbound) at each sign-in; its reports never count in the status; it is never a reviewer; the address and the fact it exists appear in no log and no response; the server refuses to start when `REVIEW_EMAIL` does not end `@review.invalid`, has a local part shorter than 20 characters, or is also in `REVIEWER_EMAILS`. | `TestReviewAccount_SignsInWithoutMail`, `TestReviewAccount_WipedEachTime`, `TestReviewAccount_NotReviewerAndNotCounted`, `TestConfig_ReviewAccountRefusals` |
| S-36 | With logging captured during a whole sign-in, report, deletion and review session, the log contains none of: the link, the bearer token, the deletion code, a session cookie, a CSRF value, the full email address. | `TestLogs_NoSecrets` |
| S-37 | No GET or HEAD route changes state: the test walks the route table, calls each GET route with valid credentials and a valid link and compares a checksum of every table before and after (apart from `devices.last_seen_day`). | `TestRoutes_GetNeverChangesState` |
| S-38 | CORS: the WebView origins get the headers on `/v1`; a hostile origin gets none; preflight for an unlisted path is refused; pages and review routes send no `Access-Control-Allow-Origin`. | `TestCORS_AllowListOnly` |
| S-39 | Prune removes logins 24 hours after expiry and not before: a poll just after expiry still says `expired`. | `TestPrune_LoginGraceWindow` |
| S-40 | Each migration works from the previous schema with hand-made rows and every read query then runs; a deliberately broken query surfaces an error, not an empty list. | `TestMigrations_EachStepFromPrevious`, `TestStore_FailedQueryIsAnError` |
| S-41 | Device token: 32 random bytes; only the hash is stored (the plain value appears nowhere in the database file, checked by scanning the file); wrong, extended, truncated and empty tokens are 401; `last_seen_day` is written at most once a day. | `TestDevices_TokenEdgeCases`, `TestDevices_LastSeenWrittenOnceADay` |
| S-42 | A link opened anywhere but on the device that asked, with no code, signs nobody in, says `link_invalid` with the reason `other_device`, and is not used up: a stranger's request opened by the owner of the address gives the stranger nothing, from the app or the page. | `TestSignIn_StrangersRequest` |
| S-43 | The code is 4 digits, worked out from the secret, the device and the address (so asking again keeps it), and is told only to the device that asked. With it, a link opened elsewhere signs in that device and not the one that opened it. | `TestSignIn_Code` |
| S-44 | A wrong code can be tried again; the fifth withdraws the link, even for the right code. | `TestSignIn_Code` |

Web (review) sign-in rules (extra): the link of `kind=web` signs in the browser that posts it; `POST /review/signin` answers the same for every address and sends mail only
to allow-listed ones, after the answer; sessions last 12 hours, idle out at 2 hours, and are deleted at sign-out and at account deletion. Tests:
`TestReviewWeb_SigninNeutralAnswer`, `TestReviewWeb_SessionExpiry`, `TestReviewWeb_NotAllowListedLinkIsInvalid`.

### 5.3 Deletion codes and links

`POST /v1/me/deletion` and the web form create a `deletions` row: link (32 random bytes, hash stored), code (6 digits, `crypto/rand`, stored as an HMAC), 30 minutes. The mail holds both.
Only the newest unused row for an account is valid (older ones are marked used). Five wrong codes kill the row. The web path needs the link and has no code step. Tests:
`TestDelete_OnlyNewestRequestValid`, `TestDelete_WebLinkOnce`, `TestDelete_ConfirmGetDoesNothing`.

## 6. Mail (REQ-07)

```go
type Message struct { To, Subject, Text, HTML, Kind string }   // Kind: signin | deletion | review | review_notice (8.6)
type Mailer interface { Send(ctx context.Context, m Message) error }
```

| Id | Decision |
|---|---|
| D-SRV-11 | Mailers: `SMTP` (when `SMTP_ADDR` is set), `File` (when `MAIL_OUTBOX_DIR` is set and no SMTP; refused when `ROCKS_ENV=production`), `Log` (neither: drops the message and logs one line with the kind, never the text or the address), `Fake` (tests; mutex-guarded list with `Count()` and `Last()`). In production without SMTP the server starts, logs a warning at start, and sign-in answers 502 `mail_failed`. |
| D-SRV-12 | SMTP: `SMTP_TLS` is `starttls` (default for a non-loopback address), `tls` (implicit TLS, usually port 465) or `none` (accepted only when the address is loopback). STARTTLS is mandatory when chosen: if the server does not offer it the send fails. TLS 1.2 or higher, certificate checked against the host name. Optional authentication with `SMTP_USER` and a password read from `SMTP_PASSWORD_FILE` (a path, or a bare credential name resolved in `$CREDENTIALS_DIRECTORY`); authentication is attempted only on a TLS connection. Dial timeout 10 s, whole send 20 s. Envelope sender is the address in `MAIL_FROM`. |
| D-SRV-13 | Header-injection defence is in the mailer, not left to callers: every header value (From, To, Subject, Message-ID) is rejected with `ErrHeaderInjection` if it contains CR, LF or NUL; `To` must parse with `net/mail.ParseAddress` and its `Address` must equal the input exactly; the display name in `MAIL_FROM` is checked at start-up; the subject is a constant encoded with `mime.QEncoding`. |
| D-SRV-14 | The message is `multipart/alternative`: `text/plain; charset=utf-8` then `text/html; charset=utf-8`, both quoted-printable, CRLF line ends. Headers: `From`, `To`, `Subject`, `Date` (UTC), `Message-ID` (`<16 random hex@host of PUBLIC_URL>`), `MIME-Version`, `Auto-Submitted: auto-generated`, `X-Auto-Response-Suppress: All`. The HTML part is `multipart/related` with the one picture a mail has, the logo at its top (`cid:logo@interesting-rocks`, 4 kB; Edward, 28 December 2026: "emails not using logo"). No tracking pixel, no remote resources, nothing fetched, no link rewriting: the link text is the real link. |
| D-SRV-15 | Mails for the web forms (deletion link, review sign-in) are sent by an async queue (buffer 64, one worker, 20 s per send, no retry) after the answer is written, so the answer time does not reveal whether an address matched. A full queue drops the message and logs one line. Sign-in mails for the app are sent in the request so a failure can be reported (502). |
| D-SRV-16 | Every send attempt writes a `mail_log` row (used by the hourly ceiling). |

Templates are embedded text and `html/template` files in `internal/mail/templates/`; the HTML is a single column of inline-styled paragraphs and one link as a button and as plain text.
Subjects: "Your Interesting Rocks sign-in link", "Confirm deleting your Interesting Rocks account", "Interesting Rocks review sign-in",
and for the review notice to reviewers "Interesting Rocks: {n} new items to review" (section 8.6).

Sign-in text (the HTML says the same):

```
Open this link on any device to sign in to Interesting Rocks:

{{url}}

The link works once and for 15 minutes. It signs in the phone that asked for it, wherever you open it.
If you did not ask for this, ignore this email: nothing happens unless the link is opened and the button pressed.
```

Deletion text: the link (to `/account/delete/confirm?t=`), the 6-digit code for the app, "valid for 30 minutes", "if you did not ask, ignore this email and nothing is deleted".

Tests: `TestMailer_SMTPAgainstFakeServer` (an in-process listener on 127.0.0.1:0 speaking SMTP: STARTTLS with a test certificate, AUTH PLAIN, the message received and parsed); `TestMailer_RefusesAuthWithoutTLS`;
`TestMailer_StartTLSRequiredWhenChosen`; `TestMailer_HeaderInjection` (CR, LF, NUL in To, Subject, From name; an address with a display name); `TestMailer_MimeStructure`; `TestMailer_NoRemoteResources`;
`TestMailer_FileMailerRefusedInProduction`; `TestMailer_LogMailerLogsNoAddress`; `TestMailQueue_AnswerBeforeSend`, `TestMailQueue_FullDrops`.

## 7. Community status roll-up (REQ-08)

### 7.1 Constants

All in `internal/rollup/constants.go`; no other file contains a number from this list; the test `TestRollup_ConstantsInOneFile` greps for them.

| Constant | Value | Meaning |
|---|---|---|
| `MinAccountAge` | 48 hours | An account's reports count only once its `created_at` is this old (checked at roll-up time). |
| `LogWindowMonths` | 24 | Found and not-found logs older than this do not count. |
| `AttributeWindowDays` | 365 | Condition, needs and access come from reports no older than this. |
| `CountingBands` | `at`, `near` | A report counts only if its presence band is one of these. |
| `MayBeGoneNotFound` | 3 | People whose latest log is "could not find it", later than the latest find. |
| `MayBeGoneGoneFlags` | 2 | People whose latest log marks it gone. |
| `ConditionOrder` | good, fair, poor, very_poor | Used to break ties towards the worse. |

### 7.2 Algorithm (D-SRV-17)

`Compute(reports, now) -> Status | none` is a pure function. `reports` are all reports of one place with their account facts (created time, muted, sandbox).

1. Keep a report if: `status = active`; its account is not muted and not sandbox; account age at `now` is at least `MinAccountAge`; `band` is in `CountingBands`;
   `outcome` is `found` or `not_found` ("logs"); `day` is within `LogWindowMonths` before the UTC date of `now`. Withdrawn reports never count.
2. `lastFound` = the latest `day` of any kept `found` log (or none).
3. `found.n` = number of distinct accounts with a kept `found` log; `found.last` = `lastFound`.
4. For each account, its latest log is the one with the greatest `(day, created_at, seq)`.
5. `notFound.n` = number of accounts whose latest log is `not_found` and whose `day` is later than `lastFound` (any day if there is no find); `notFound.last` = the latest such `day`.
6. `condition`: among logs inside `AttributeWindowDays` that carry a condition other than `cant_tell`, take each account's latest; tally by value; `value` = the most common; ties go to the later
   latest `day`, then to the worse in `ConditionOrder`; `n` = its tally; `of` = total accounts tallied. Absent if none.
7. `needs`: among `found` logs inside `AttributeWindowDays`, take each account's latest; for every need in them add 1 to that need's tally. A later `found` log with no needs clears that account's needs. Absent if no tallies.
8. `access`: among logs inside `AttributeWindowDays` that carry `access`, take each account's latest; tally by value. Absent if none.
9. `mayBeGone` is true when `notFound.n >= MayBeGoneNotFound`, or when the number of accounts whose latest log is `not_found` with `gone = true` and later than `lastFound` is at least `MayBeGoneGoneFlags`.
10. If there is no kept log, the result is `none`.
11. The public JSON is the keys of api.md section 9 (`found`, `notFound`, `condition`, `needs`, `access`, `mayBeGone`, `day`), with `day` set to the UTC date of the recompute that last changed the body.

Public at once: everything above. Waits for review: the position, the "gone" and "access" changes to the map, `detail` entries and note text (they are never in the status). Nothing in the status holds a name, an email, an author handle or a time of day. (D-SRV-18)

### 7.3 Recompute triggers

`Recompute(place)` loads the place's reports (index `reports_place`), calls `Compute`, and writes `place_status` only if the body differs (a new `status` counter number is taken only then). A place with no result gets
`removed = 1` if it had a row. Triggers: report created, report withdrawn, author muted or unmuted (all places the author reported), account deleted (the places its reports covered, after commit), the hourly
**maturity sweep** (accounts whose 48 hours ended since `meta.last_maturity_sweep`: all places they reported), the daily **window sweep** (places with a report whose `day` crossed `now - 24 months` or `now - 365 days`
since the last sweep). Each trigger is a function call from a store package, never from a handler directly.

### 7.4 Effects (D-SRV-19)

| Event | Effect on the status |
|---|---|
| Withdrawal | The report stops counting at once (step 1). Accepted corrections from it stay. |
| Muting | The author's reports stop counting and leave the queue at once; unmuting restores them. The author is not told. |
| Account deletion | The reports are deleted, so they stop counting from the next nightly publish (I-81); accepted corrections stay with no link. |
| Review decisions | None. Decisions change the export, not the status. |
| Sandbox (store-reviewer) account | Its reports never count. |

Tests (`server/internal/rollup`, scenarios from `core/fixtures/reports/status-rollup.json` plus these): `TestRollup_FixtureScenarios`, `TestRollup_YoungAccountDoesNotCount`,
`TestRollup_MaturitySweepStartsCounting`, `TestRollup_NotFoundOnlyAfterLatestFind`, `TestRollup_FoundBeatsEarlierNotFounds`, `TestRollup_SamePersonCountsOnce`,
`TestRollup_AwayAndUnknownDoNotCount`, `TestRollup_ThreeNotFoundsMayBeGone`, `TestRollup_TwoGoneFlagsMayBeGone`, `TestRollup_ConditionTieBreak`,
`TestRollup_NeedsClearedByLaterFound`, `TestRollup_WindowAgeOut`, `TestRollup_WithdrawalRemoves`, `TestRollup_MuteRemovesAndUnmuteRestores`,
`TestRollup_DeleteAccountRecomputes`, `TestRollup_SandboxNeverCounts`, `TestRollup_NoPersonalDataInBody`, `TestRollup_NoChangeNoNewSeq`, `TestRollup_ConstantsInOneFile`.

## 8. Review workflow and export (REQ-10)

### 8.1 Queue (D-SRV-20)

The unit is one **part** of one report with review `pending`, from an active report of an account that is not muted. Parts: `position`, `gone`, `access`, `detail:n`, `note`.
Reports from sandbox accounts are excluded. Order:

0. An account's first 50 pending parts (`PerAuthorFair`) before the rest of its parts, so that one account's flood cannot fill the window ahead of everyone else. With no account past 50 the order is the one below.
1. `corroboratedBy` descending: the number of *other* accounts with a pending or accepted part of the same kind for the same record that agrees. The same record is the same layer, place id and source id as the phone sent them, so a report that names another source id or layer agrees with nobody else's (decision I-80). An account counts only if it is at least 48 hours old or on the reviewer allow-list, as in the public status (`MinAccountAge`, decision I-08 revised). `position` within 30 m of this proposal; `gone` any; `access` the same value; `detail` the same field with the
   same text ignoring case and spaces; `note` always 0.
2. Kind: `gone`, `position`, `access`, `detail`, `note`.
3. `created_at` ascending.

The queue window is the first 300 parts in that order (`QueueWindow = 300`, in `review/constants.go`); `waiting` counts the rest, which move in as parts are decided. Nothing is dropped except by staleness (90 days, section 3.4).

The work is bounded (decision I-80; security scan F14, F117, F138): the queue reads narrow columns of at most 300 pending parts of one account (its oldest) and 20,000 in all (the oldest), and accepted parts of the same places up to 20,000, never the stored report except for the parts of the page shown. Agreement is counted with maps keyed by what is agreed on, and positions in a grid of cells at least 30 m wide, never by comparing every pair. `pending` and `waiting` are counted in SQL, so they are right however much waits; parts past the reading limits are among `waiting`.

**The place as our data has it** (decision I-80; security scan F41, F92, F94, F243, F244, F249, F263). Everything a phone sends about a place is its own claim. With `PLACE_PAGES_DB` set, the queue, the photo and comment review pages and their JSON look the place up by id (following `id_aliases`) and show our name, layer and pin; a move and every phone or photo position are measured from our pin; the page warns, under the place's heading, of a name, layer, source id or pin (more than 30 m away) that the phone sent differently, or of an id our data does not have. Nothing is refused for it, since a phone with older data sends older names. Without the database each place says once that its name and pin are as the phone sent them. In the JSON, E22 items carry `placeCheck` (`checked`, `known`, `name`, `layer`, `src`, `pos`, `warnings`, `offM`), and E36 and E50 `place` gains `checked`, `known`, `warnings` and, with a warning, `sent`.

**Found-it positions** (decision I-31, revised by I-80): each place's positions are read once for its id, one per account (its newest), from accounts that count as above, at most the 200 newest such accounts among the place's 2,000 newest reports. They are measured from our pin, or without the database from the middle of the pins their own reports showed, never from the pin one queued report claims.
**Photos and comments are reviewed after they are shown** (decision I-92). Each waiting photo and comment says who can already see it ("People can already see this.", "Only the sender can see this until you accept it.", or hidden after a report), and what its open reports say; a comment the server's checks flagged comes first, with the reason; its form carries `seen`, the newest report shown, and Accept answers the reports up to it, as a keep does. E36 and E50 items gain `shown`. The review notice still counts everything waiting.

The page puts one **visit** on one card (decision I-90): the parts of one person's reports of one place (and source id) on one day, and on the first page with every kind shown also the first page of waiting photos (a photo goes with the report it names, else with its person, place id and `taken_day`) and of waiting comments (person, place id, `day`); a photo or comment with no such report has a card of its own. A card shows: place name and layer, with its warnings, who visited and when, each photo, each comment's words, each part's proposal (for a position, old and new coordinates, distance moved, method), the presence band, the author handle, the date, text flags (`url`, `email`, `phone`); when a part would change the map (position, gone, detail) a line says Accept does so, before the buttons. One form, `POST /review/visit`, carries the CSRF field, `decision` (only `accept`; anything else is answered `bad_decision` and decides nothing) and one `do` field for each thing shown: `r|<item>|<part>|<reportId>`, `p|<photo key>`, `c|<comment key>` (at most 64). Each is decided through its own function (8.2, and E37 and E51), so their checks, corrections, deleted files and undo all hold: a report part needs its `item`; accept publishes a note. Nothing refuses a whole card: a refusal is told to the sender with its reason, so it is made in the thing's own form. Things not listed are never decided, so whatever came after the card was drawn still waits. The answer is `visit_saved`, `visit_some` (something could not be decided: already decided, or gone) or `visit_none`. The card says once, under the heading, who visited, on which day and (from a report) where the phone was; a part, photo or comment leaves out its own line when it says the same, and keeps it when it differs. Each thing's own form (Accept / Reject; notes Publish / Keep private / Reject with an editable text box; photos and comments with their reasons) is in the card under "Refuse something, or decide one at a time", and returns to `/review`; the mute form is once per card. The recent decisions of reports, photos and comments are listed with their Undo.

### 8.2 Decisions

A decision names the report by the queue item's `item` (the report's `seq`), because report ids are unique per
account only; without `item` the id must name one stored report, else the item error `ambiguous` (api.md 13.2, SL-02).
A decision is one transaction: check the part is `pending` and its report `active`; set `review`, `decided_at`, `decided_by`, `final_text`, `publish`; insert or delete the `corrections` row; recompute nothing.

| Part and decision | `corrections` row written |
|---|---|
| `position` accept | `kind=move`, payload `{ "from": [lat, lon], "to": [lat, lon], "movedM": n, "method": "gps" }`, `from` being the report's `place.pos` |
| `gone` accept | `kind=gone`, payload `{}` |
| `access` accept | `kind=access`, payload `{ "value": "open"|"limited"|"restricted" }` |
| `detail:n` accept with field `name`, `kind`, `year`, `artist`, `description` | `kind=set`, payload `{ "field": "...", "text": "<final text or the original>" }` |
| `detail:n` accept with field `layer`, `position`, `other` | none (acknowledged, nothing the build can apply) |
| `note` publish | `kind=note`, payload `{ "text": "<final text or the original>" }` |
| `note` keep | none |
| any reject | none |
| undo | the part returns to `pending`; the correction row is deleted if `exported_in IS NULL`, otherwise the decision is refused with `already_exported` |

Each `corrections` row copies `place_id`, `layer`, `place_name`, `place_src` and the report's `day` from the report. It has no user id. `report_seq` links back only for undo.

### 8.3 The export command

```
rocks-server export-corrections [--out FILE] [--site URL] [--dry-run] [--redo BATCH]
```

The file holds the corrections only. The places people add are published by two commands the weekly run calls
(new-places.md 5.1, decision I-92):

```
rocks-server places-current                         # stdout: {"places":[{"id","layer","name","ll":[lat,lon],"about"?,"added"}]}
rocks-server places-published [--none] < ids.json   # stdin: {"ids":["ir-..."]}; stdout: published N, removed N, back N
```

`places-current` changes nothing and lists every app-added place that should be on the map now; the caller replaces its
whole list with it. `places-published`, called once the new data has been published and read back, records in one
transaction which places it holds; a bad list, an unknown id, or an empty list while places are published (without
`--none`) changes nothing and exits 1. Neither prints anything about an account.

Default output: `<EXPORT_DIR>/corrections-<UTC yyyymmdd-hhmmss>.json`, mode 0600. `--dry-run` prints the file and marks nothing. `--redo N` rewrites batch N from the rows that carry `exported_in = N`.
A real run is one transaction: read the `corrections` with `exported_in IS NULL`, build the file, write it, create an `export_batches` row and set `exported_in`. If writing the file fails nothing is marked. It prints a summary:
changes, places, moves, gone, access, notes published, and the largest move.

**The mapping** (D-SRV-21). Rows are grouped by `(layer, place_id, place_src)` and read in `decided_at` order (ties by `id`). A source id is the phone's own, so rows that name different ones are separate changes, and one row's source never carries other people's corrections to another record (decision I-80, security scan F34). Per group:

| File key | Rule |
|---|---|
| `id`, `layer` | the group |
| `name` | the rows' `place_name` when they agree; else each of their names once, in order, joined by " \| ", so that apply-corrections warns that it differs from the built record |
| `src` | the group's `place_src` (omitted if none) |
| `from` | the `from` of the **earliest** `move` row in the group |
| `to` | the `to` of the latest `move` row |
| `moved` | the `day` of the latest `move` row |
| `gone` | walk the rows in order keeping a state: a `gone` row sets state to its `day`; an `access` row (any value) sets state to `false` if a `gone` came before it in this group. Emit the day string if the final state is a day, `false` if the final state is `false`, nothing otherwise |
| `access` | the value of the latest `access` row after this mapping: `open` as `open`; `limited` as `limited`; `restricted` as `limited` and adds a note `{ "d": <day>, "text": "No public access when reported." }`. Omitted if the latest rule is a `gone` row |
| `set` | an object with the latest `text` per field: `name`, `kind`, `year`, `artist`, `description` renamed to `about` |
| `notes` | every published `note` row in order as `{ "d": <day>, "text": <text> }`, then the generated restricted-access notes |
| `n` | the number of rows merged (a count, nothing else) |

File:

```json
{
  "app": "Interesting Rocks",
  "site": "https://rocks.example.invalid",
  "exported": "2026-12-08T10:15:00.000Z",
  "version": 2,
  "changes": [
    { "id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace", "src": "openplaques 1201",
      "from": [51.5073, -0.1276], "to": [51.50741, -0.12771], "moved": "2026-12-08",
      "gone": false, "access": "limited",
      "set": { "name": "Ada Lovelace plaque" },
      "notes": [ { "d": "2026-12-08", "text": "Moss on the lower half." } ], "n": 5 }
  ]
}
```

Changes are sorted by layer, id, then source id; keys appear in the order above; `site` comes from `--site` or `PUBLIC_URL`. The file holds no email, no handle, no report id, no user id, no time other than `exported`. (REQ-14)
Export refuses (exit 2, nothing marked) a `to` outside the UK and Ireland box or a move over 50 km, which should be impossible because the report was validated.

**New places** (`new-places.md` 5.1, decision I-92). The export no longer writes or marks them: it is version 2 and holds the
corrections only. Until 29 December 2026 it also wrote `"places"` and `"removed"` (version 3), which marked places as published
before any data run had gone live; `apply-corrections.mjs` still reads such files. Places are published by `places-current` and
`places-published` (section 8.3 above, under the command's use). Tests: SV-PLACE-13, 14, SV-CMD-60, SV-POSTREV-11 to 14.

### 8.4 Fixes to `scripts/layers/apply-corrections.mjs` (D-SRV-22)

All backward compatible: a file in the website's old shape produces exactly the output the current script produces (golden `F-0`, written from the current script's output **before** any change).
New options: `--overrides PATH` (default `scripts/layers/overrides.json`), `--layers-dir DIR` (default `data/layers`), `--max-move METRES` (default none), `--today YYYY-MM-DD` (default the export day, as now).
The tests are `scripts/layers/apply-corrections.test.mjs` (Node test runner; each runs the script on a temporary copy and compares the written overrides and the printed lines with golden files in `scripts/layers/testdata/`).

| Id | Gap in the current script | Fix | Golden test |
|---|---|---|---|
| F-0 | none (guard) | The old file shape gives identical overrides and output lines | `apply-corrections F-0 old website file unchanged` |
| F-1 | `addNote` is overwritten by a second run (line 28) | Append to an existing `addNote` with a space; skip a sentence already present, so running the same file twice changes nothing | `F-1 notes are appended and not repeated` |
| F-2 | "gone" cannot be reversed | `gone: false` deletes an override `access` of `gone` and reports "no longer gone"; a source's own `gone` is untouched (use `access`) | `F-2 gone false removes the gone override` |
| F-3 | a second move overwrites `from` (line 24) | Keep the first `from`; if the new `to` is within 3 m of the kept `from`, remove `ll`, `from` and `approx` (put back) | `F-3 first from kept, move back clears` |
| F-4 | crashes when `to` has no `from` | Apply `to`, write no `from`, print "moved (distance unknown)" | `F-4 missing from does not crash` |
| F-5 | no `name`, `hide`, `access`, other fields | `access` (`open`, `limited`, `gone`); `set` with only `name`, `kind`, `year`, `artist`, `about` (strings, at most 400 characters, `about` 1,000); `hide: true`; other keys ignored | `F-5 set access and hide paths`, `F-5 unknown keys ignored` |
| F-6 | no checks on coordinates or distance | `to` must be two finite numbers inside lat 49.8 to 61, lon -10.7 to 2, else the change is skipped with "outside the map's area" (the build would drop the place); a move over 500 m prints "!! large move" and is still applied unless `--max-move` is given | `F-6 out of area skipped`, `F-6 large move warned`, `F-6 max-move refuses` |
| F-7 | id collisions in `build-layers.mjs` (lines 236 to 240) rename ids, so an override keyed by id can miss; no check the id exists | Key by `c.src` when it is the built record's own and no other record's (revised by I-80, below), else `c.id`; if `--layers-dir` holds built files and the id is not among them, print "!! not in built data" (a warning, still applied, except a move) | `F-7 src key preferred`, `F-7 unknown id warned` |
| F-8 | no tests, no way to write elsewhere | `--overrides`, `--today`, `--layers-dir` as test seams | used by every test above |

The build merges `ll`, `approx`, `access`, `name`, `kind`, `year`, `artist`, `about`, `hide` and `addNote` from overrides, looking records up by `src`, `id` or `stableId` (`scripts/layers/stable-id.mjs`, shared with apply-corrections).

**Which record a correction is for** (decision I-80; security scan F42, F67, F68, F232, F269). A correction is for the record its id names; its `src` is the phone's claim. apply-corrections refuses a change whose `src` belongs to another built record, or (in a compact layer, whose files keep no `src`, or with no built files) whose `src` gives another stable id. It keys by the `src` only when that is the built record's own and no other record's, else by the id, and refuses an id that the build gave to several records of one source (`id`, `id-2`, ...). An earlier correction kept under the record's other key (its id or its `src`) is merged into the new one, the older first, and its entry removed. The key written is printed when it is not the id. A move of a place that is not in `--layers-dir` is skipped, since its distance could only come from the file's own `from`; `--unchecked-moves` applies it and says the distance was not checked. A `set.name` is left out ("!! left out: ... set.name, which would change its id") when the id is the slug of the built record's name; the export no longer decides that from a name a sender typed. `build-layers.mjs` stops when one correction's key matches several records (30 Goldsworthy sheepfolds share one `src`) and merges two entries that one record answers to, the older first. Tests: ST-APPLY-22 to 26, ST-BUILD-01 and 02 (`scripts/layers/test/overrides-build.test.mjs`), SV-EXP-06 and 14.

New places (`new-places.md` 5.2 and 5.3, build step 4): `--app-places PATH` (default `scripts/layers/app-places.json`, committed
as `{}`). A file with `places` or `removed` writes each place keyed by its id as `{layer, name, ll, about?, added}` after checking
an `ir-` UUIDv7 id, a layer of `scripts/layers.config.json`, a position in the box and a name of 1 to 400 characters after `clean`
(`about` over 1,000 characters is dropped with a warning); the same values print "already there", new ones "updated"; each of
`removed` is deleted ("removed", or "not there"). A file with neither never reads or writes it, so the lines of a version 2 file
are what they were. `build-layers.mjs` reads the file, adds each entry after its layer's own sources and claims as
`{id, name, ll, about, src: "interesting-rocks <id>", fetched: added, photos: []}`, never claimed and never dropped as a
duplicate of another source; `stableId` returns the `ir-` id for such a `src` first (a curated layer's slug of it is the same
string). An entry within 50 m of a record of its layer with the same name (`sameName`) is left out, and the build prints `!! app
place <id> is now <other id>: add "<id>": "<other id>" to scripts/layers/id-aliases.json`. Any other record that would get an `ir-`
id stops the build. A layer holding added places has " Places added through Interesting Rocks (CC0)." at the end of its
attribution; their added day does not count as the layer's fetch date. CC0 1.0 was already among the data licences. Tests:
DB-PLACE-01 to 04 (`scripts/layers/test/app-places.test.mjs`), SV-PLACE-14.

### 8.5 The round-trip test (D-SRV-23)

`TestExport_RoundTripThroughApplyCorrectionsAndBuild` (Go, level "server", needs `node`; prints SKIPPED and does not pass silently when `node` is missing):

1. Start the test server with the fake clock fixed at `2026-12-08T10:15:00Z`.
2. Create accounts, send the reports in `core/fixtures/reports/export/accepted.json` through the API, make the review decisions listed there through `POST /v1/review/decisions`.
3. Run `export-corrections --out tmp/corrections.json`; compare byte for byte with `export/corrections.expected.json`.
4. Run `node scripts/layers/apply-corrections.mjs tmp/corrections.json --write --publish-notes --overrides tmp/tree/scripts/layers/overrides.json`; compare with `export/overrides.expected.json`.
5. In `tmp/tree` (a copy of the minimal tree: `scripts/layers.config.json` with two small layers, one curated and one with `src` ids, `scripts/work/layers/<key>.json` from `export/layer-source.json`, an empty `data/layers/`), run `node <repo>/scripts/build-layers.mjs`; compare `data/layers/*.json` with `export/built.expected.json`:
   the moved place is at its new position with `approx` false, the gone place has `access: gone`, the renamed place has its new name, the note is appended to `note`, the restricted-access place is `limited` with its dated note, and an untouched place is unchanged.
6. Run the export again: it writes nothing ("no new corrections") and exits 0.
7. Run `apply-corrections` a second time on the same file: the overrides are unchanged (F-1).

### 8.6 The review notice (decision I-40)

The owner asked (10 December 2026): "Add email review notification, no more than once per hour." Package `internal/notice`; wired in
`internal/api/review_notice.go`.

**The rule.** Every address in `REVIEWER_EMAILS` gets one mail when something new waits for review and a notice is due:

- *New* is a part in the review queue (section 8.1, counted by `review.CountQueue`, which uses the same SQL rule as the queue: pending,
  of an active report, of an account neither muted nor sandbox) whose report's server number is above the one the last notice counted
  up to; or a suggestion that awaits the reviewer (status `new`, not the store reviewer's, counted by `suggestions.CountWaiting` with the
  list's own rule) whose server number is above the one counted up to. While `PHOTOS_ENABLED=1`, two more kinds (`photos.md` 6.4): a
  pending photo of an account neither muted nor sandbox (`photo.CountQueue`, the photo queue's own rule) numbered above the photo
  counted up to, and an accepted photo with an open report numbered above the report counted up to (`photo.CountFlagged`; the mail
  counts photos, not reports). A part that returns to the queue by an undo, or by unmuting its author, is not new (it came in
  before), and neither is anything the reviewer does; the same holds for photos and reports of photos. While `PLACES_ENABLED=1`, one
  more kind (`new-places.md` 4.5): a pending proposal of an account neither muted nor sandbox (`places.CountQueue`, the place
  queue's own rule) numbered above the proposal counted up to; an undo back to pending is not new.
- *Due* is: `REVIEW_NOTICE_MINUTES` (60) have passed since the last notice, and five minutes (`RetryAfter`) since the last try that
  failed or was held back. After a notice none goes for the hour however much arrives; what arrives meanwhile is in the next one.
- Nothing new: nothing is sent, however long the queue. It is not an hourly reminder.
- The running server checks once a minute (`CheckEvery`) on the injected clock (`Server.RunReviewNotice`, started and stopped by `Run`
  with the prune and the hourly jobs, waiting through the same `Wait`), so the first new thing after a quiet hour is told within a
  minute. With the setting 0, or with no mailer that can send (production without `SMTP_ADDR`), the loop does not start.
- The counts are taken at the moment of sending, in one read transaction with the newest report and suggestion numbers
  (`sqlite_sequence`, which never goes back): a report withdrawn or an author muted before then is not counted, and can leave
  nothing to send. What arrives after that read is counted by the next notice.

**The state** is four rows of `meta` (unix seconds and server numbers): `review_notice_sent`, `review_notice_report_seq`,
`review_notice_suggestion_seq` (written together, in one transaction, after a notice reached at least one reviewer) and
`review_notice_failed` (written when every send failed or the ceiling held the notice back; deleted by the next notice that goes). A
restart reads them, so it neither repeats a notice nor loses one. No migration. The only window is a crash between the send and the
write of the state: the next check would then send that notice again. While photos are on, two more rows,
`review_notice_photo_seq` and `review_notice_flag_seq`, are written with the others; with photos off they are neither read for
anything nor written, so the meta table holds what it held before photos. While places are on, `review_notice_place_seq` likewise.
While comments are on, `review_notice_comment_seq` (the newest comment number counted: pending comments of writers neither muted
nor the store reviewer's above it are new) and `review_notice_comment_flag_seq` (the newest report of a comment counted: an accepted
comment with an open report numbered above it is new) likewise (`comments.md` 4.6).

**First run.** With no state, nothing was ever told, so everything that waits counts as new: if anything waits, the first check sends one
notice that tells all of it (once); if nothing waits, nothing is sent and nothing is written. So after an upgrade nobody is mailed about
nothing, and nothing that already waits goes unmentioned.

**Several reviewers.** One mail each. The notice counts as sent when it reached at least one of them; a reviewer whose send failed is
not sent that notice again (the next notice gives the totals). With one reviewer, a failed send is retried after five minutes.

**The mail ceiling.** Before sending, `auth.CheckMailRoom(n)` (n = the number of reviewers): the mail of every kind but sign-in in the
last hour, plus n, must stay within `RATE_MAIL_PER_HOUR` less sign-in's share (`RATE_MAIL_SIGNIN_SHARE`), so a notice never takes room
sign-in may need (I-19). Held back, it waits like a failed send. Each send attempt writes a `mail_log` row of kind `review_notice` first
(D-SRV-16). (With `RATE_MAIL_SIGNIN_SHARE=100` no notice can go.)

**The mail** (`mail.ReviewNotice`, the one layout of section 6, kind `review_notice`; words `mail.notice.*` in ux.md's appendix): the
subject "Interesting Rocks: {n} new items to review" (n = new report items and suggestions together); the heading; one paragraph with how
many are new and how many wait in all, report items and suggestions named apart only where there are both ("Newly arrived: 2 report items
and 1 data source suggestion. Waiting in all: 7 report items and 1 data source suggestion."); with photos the kinds that are not 0,
in the order report items, suggestions, photos, reported photos, new places (`mail.notice.places_*`), comments
(`mail.notice.comments_*`), reported comments (`mail.notice.comment_flags_*`), two joined by `mail.notice.and` and more by `mail.notice.list` ("1
report item, 1 photo and 1 reported photo"), and n counts them all; a button and the plain link, which since decision I-93
are a sign-in link of that reviewer's own (section 8.7); "the button signs you in and works for 7 days"; "at most once an hour, and only when something new has come in"; who it goes to; the footer of the other mails. It
holds counts only: no note or detail text, no place name, id or position, no reporter's address or handle. Log lines name the kind and
counts, never an address.

Tests (`internal/api/review_notice_test.go`): SV-NOTICE-01 a new part, one notice to each reviewer, logged as its kind; 02 the running
server checks every minute of the injected clock; 03 a second part ten minutes later waits for the hour and is then counted; 04 nothing
new, nothing sent for two days; 05 sandbox and muted reports bring none; 06 a withdrawn part is not counted and can leave nothing to send;
07 a new suggestion, and both kinds counted apart; 08 restarts neither repeat nor lose; 09 a failed send is not recorded and is retried
after five minutes, not before; 10 no address, handle, note, place or position in the mail; 11 the ceiling; 12 the setting 0 and 90;
13 the first run after an upgrade; 14 no reviewer or no mailer. The mail: SV-MAIL-42, 43; the setting: SV-CONFIG-12, 13; `webtext.Plural`:
SV-TEXT-05.

### 8.7 Sign-in links in the mails, and held data changes (decision I-93)

The owner, 29 December 2026: "needs to be html, and these review mails should come with a valid sign in link on the button".

**Links in the notice.** Each reviewer's notice carries a link of their own: `PUBLIC_URL/review/session?t=<link>`, kind `web` in
`logins`, written by `review.IssueLinkTx` in the same transaction as the notice's `mail_log` rows. It lives `review.MailLinkTTL`
(7 days); the sign-in form's link keeps its 15 minutes. As with every review link (I-73) it works again until it expires, each opening
with a session of its own, and the allow-list and the blocked addresses are asked each time, so taking an address off
`REVIEWER_EMAILS` stops its links at once. Only the hash is stored; the access log holds the path and never the query. The links write no
`mail_log` row of their own: the notice's rows (kind `review_notice`) are its mails, so the ceilings (`CheckMailRoom` for the notice,
`CheckMail` for the form) are unchanged and the form's room is not used. The daily prune deletes a link 24 hours after it expires, as
every login.

**Where a link goes.** `GET /review/session` takes an optional `to`, used only when it is exactly one of `review.Landings` (`/review`,
`/review/data`, `/review/photos`, `/review/comments`, `/review/places`, `/review/flags`, `/review/suggestions`); anything else goes to
`/review`. A browser that already has a live session goes straight on, and the link is left alone. An expired, unknown or refused link
gets the page that says so and asks for the address again (`ReviewSessionFailed`).

**`rocks-server review-link <address> [--to /review/data]`**, run on the host as the service user: prints the full address of a new
7-day link for a reviewer on stdout and nothing else; sends no mail. Exit 1 with a message on stderr for an address not on
`REVIEWER_EMAILS` (or no database), exit 2 for a bad `--to` or bad arguments.

**Held data changes.** The weekly source check (decision I-91, `scripts/checker`) keeps odd changes back for the owner. It hands the
list to the server and reads his answers back over ssh:

- `rocks-server review-data put < list.json` reads the whole list on stdin, checks it all, and replaces what was there in one
  transaction (`data_held`, migration 0013, and `meta.review_data_run`). It prints `<n> items`. A bad list or a bad item changes nothing:
  exit 1 and `item <n> (<key>): <why>` on stderr, the key left out when it holds a Milestone Society id (`mss-`). Bounds: 4 MB, 5,000
  items, unknown fields refused, keys up to 200 of `A-Za-z0-9._:/-`, versions up to 64 of `A-Za-z0-9_-`, names up to 200 characters,
  `why` and `suggestion` up to 1,000, `group` up to 200, no control characters, `url` https only.
- `rocks-server review-data answers` prints `[{"key","version","answer":"yes"|"no","at":"<RFC 3339, UTC>"}]`, the latest answer for each
  key, and changes nothing.

The list is `{"run":"2026-12-29-2146","items":[...]}`; an item has `key` (unique; `layer:<id>` with kind `layer` for a whole layer),
`version`, `layer`, `layerName`, `kind` (`changed`, `removed`, `merged`, `reidentified`, `layer`), `id`, `name`, `now`, `ll`, `llNow`,
`distanceM`, `why`, `suggestion`, `suggested` (`yes`, `no` or absent), `url` and `group`. An answer (`data_answers`, one row per key, no
user) is for the version shown: an item whose version changed shows as unanswered, and the server refuses an answer to a version that is
no longer listed. Answers stay when the list is replaced, and the daily prune deletes them 180 days after they were given. Things no
longer listed leave the page.

**The page** `/review/data` (`internal/web/review_data.go`), a tab beside the others on `/review` while anything is listed, with the
count of what waits. One card for each change: the layer, the name and "Now called ...", why, our suggestion, how far it moved with map
links (openstreetmap.org) to where it was and where it is now, the source's page; what Yes does ("by tomorrow morning") and what No does;
two buttons with the suggested one first and filled. Changes sharing a `group` get one card listing them and one Yes or No, stored as one
answer for each key; the form carries the group, the part of the page (open or answered) and a digest of the keys and versions the card
listed, and the server answers only while it would list the same set there. Answered changes fold away under "Answered (n)" with a
button to change the answer. The form is a review form like every other (`reviewForm`: session, origin, CSRF). Everything but key,
version, kind and layer came from outside and is escaped by `html/template`; only an https `url` becomes a link, with
`rel="noreferrer"`. No key or place id is logged.

Tests: `internal/api/review_data_test.go` (SV-RLINK-01 to 06, SV-RDATA-01 to 06), `internal/datareview/datareview_test.go`
(SV-RDATA-10 to 13), `cmd/rocks-server/commands_reviewdata_test.go` (SV-CMD-50, 51).

## 9. Reports, sync and suggestions: store behaviour

- **Create report** (one transaction): check account is signed in and not deleted; check the per-account and per-place limits; look up `(user_id, id)`; if found compare `body_hash` (equal: return the stored result and 200; different: 409 `id_conflict`); else insert the report and one `report_parts` row per reviewable part present; `flags` set by regular expressions over note and details text (URL: `https?://|www\.`; email: `[^\s@]+@[^\s@]+\.[^\s@]+`; phone: seven or more digits ignoring spaces, dashes, brackets and a leading plus); then (after commit) `Recompute(place)`. A muted account's report is stored with its parts but is excluded from queue and status (section 8.1, 7.2); the answer is identical.
- **Withdraw**: set `status = withdrawn`, `withdrawn_at`; its pending parts leave the queue (the queue query requires `active`); put the place in `status_due` (I-81).
- **Sync**: `Push` runs inside one transaction: for each item validate, compare with the stored row by `(at_ms, device_id)`, write or skip, take `counters.sync + 1` for each stored change and write it to the row's `seq`. `Pull` reads `WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?+1`. A cursor whose `syncId` differs from the account's, or whose `seq` is above `counters.sync`, is `cursor_mismatch`. The rule table `sync-cases.json` is the test oracle.
- **Suggestions**: validate, `(user_id, id)` idempotent by `body_hash`, 5 per day and 20 unclosed per account, URL stored as text and never fetched (`TestSuggestions_UrlNeverFetched` runs the server with an HTTP client that fails the test on any outbound call).

## 10. Privacy: what is stored, for how long, what deletion removes (REQ-14)

### 10.1 What is stored

| Data | Stored where | Why | How long |
|---|---|---|---|
| Email address | `users`, `logins`, `deletions` (through the user) | Sign-in, deletion and review mail | `users`: until the account is deleted; `logins`: 24 hours after expiry |
| Device id, platform, label, app version, first and last day seen | `devices` | Device token, "my devices" list | Until the account is deleted; an anonymous device 180 days after last use |
| Device token | the phone; only its SHA-256 on the server | Authentication | As the device |
| Visited and wishlist rows (place id, day, place name, layer, position of the place, writing device, time of the change) | `sync_items` | Sync between phones | Until the account is deleted; a removed row stays as a marker |
| Reports (all fields of api.md section 8.0, the time received) | `reports`, `report_parts` | Community status, review | Until withdrawn (then 30 days) or the account is deleted |
| Position of a place the person proposes; whether they were at the place, a rounded distance and the fix accuracy | inside the report | Review and status | As the report |
| Data-source suggestions | `suggestions` | The owner's decisions | As the account; an accepted or done one survives without a link |
| Review decisions and the corrections they make | `report_parts`, `corrections` | Export to the public map | Corrections: kept (public) |
| Review browser session | `web_sessions` (hash only) | Review pages | 12 hours |
| A hash of a deleted, muted account's address | `blocked_emails` | Stop a muted person returning | 365 days |
| Request log lines (method, path, status, time, device id, request id) | journald | Fault finding | 14 days (`SystemMaxFileSec`; configured in the deploy README) |
| Proxy log (method, path without query, status, bytes, time; no address) | the proxy | Fault finding | 14 days |
| Backups of the database | `STATE_DIR/backups` | Recovery | 14 days (`BACKUP_KEEP`) |
| Photos from people (only while `PHOTOS_ENABLED=1`): the row (place, visit log id, day taken, source, credit name, licence, agreement version and time, size, state, reason) and two copies with no metadata | `photos`, `PHOTO_DIR/files` | Showing places, review | Copies until the photo is rejected, expired (90 days undecided), taken down or removed; rows for the account's life (a removed one 30 days); all with the account |
| Where a photo was taken and how accurately | `photos` columns, never a file | Review | Cleared when the photo loses its files; with the account |
| Reports of photos (photo, reporting device id, reason, words) | `photo_flags` | Review | 180 days after the decision; a device's reports with its account; with the photo |
| New places proposed (only while `PLACES_ENABLED=1`; `new-places.md` 4): name, layer, note, position with its method and accuracy, the phone's position when placed by hand, the day seen, the places the phone showed nearby, the agreement version and time, state, reason, the reviewer's accepted values | `proposals` | Review, the map's data | Until removed (deleted, or released once accepted or exported), with the account (the same); an accepted place itself stays, released, with nothing linking it to the person (decision I-45) |
| Comments on a place (only while `COMMENTS_ENABLED=1`; `comments.md` 4): the text, the place (id, layer, name, the pin's position as the phone showed it), the day written, the credit name, licence, agreement version and time, text flags, state, reason | `comments` | Showing places, review | The text until removed (then the row 30 days); rejected, expired and taken-down ones keep their text for the writer; all with the account, accepted ones too (decision I-51) |
| Reports of comments (comment, reporting device id, reason, words) | `comment_flags` | Review | 180 days after the decision; a device's reports with its account; with the comment |
| Visits a person shares by a link (section 18): the place, the day, which report, photo and comment it shows | `visit_shares` | The page the link opens | Until taken down; with the account |

Never stored: the phone's track, or its position except as a proposed place position the person sends, as the `fix` of a found or not-found report (decision I-31, api.md 8.0.4: in the report's stored body, seen by the author and the reviewer only, removed when the report is withdrawn and deleted with the account) and as where a photo was taken (above); the client address; the file a phone sent with a photo; analytics; advertising ids; the text of a mail sent.

### 10.2 Deletion (D-SRV-24)

`privacy.DeleteAccount(userID)` is one transaction, then a recompute. In order:

1. If the account is muted, insert `blocked_emails(HMAC(email))`.
2. Remember the place ids of its reports.
3. `UPDATE corrections SET report_seq = NULL WHERE report_seq IN (its reports)`.
3a. Remember the keys of its `pending` and `accepted` photos; delete the `photo_flags` made by its devices and every `photos` row
   of it, accepted ones too (the reports of its photos follow by `ON DELETE CASCADE`), `photos.md` 10 and decision I-43.
3b. Each of its `proposals` (`new-places.md` 4.6, decision I-45): deleted when never exported and not accepted, otherwise
   released (`user_id`, `note`, `fix_*`, `flags` cleared, `nearby` `'[]'`, `body_hash` empty, the position as sent replaced by
   the final one, accuracy cleared, method `map`, time of agreement 0, time created cut to its day; the place and its days,
   state and batches kept). Whatever `PLACES_ENABLED` is. E21's `removed` is unchanged.
3c. Delete the `comment_flags` made by its devices and every `comments` row of it, accepted ones too (the reports of its
   comments follow by `ON DELETE CASCADE`), `comments.md` 4.7 and decision I-51. Its shared visits (section 18) go with the user row. Whatever `COMMENTS_ENABLED` is. E21's
   `removed` is unchanged.
3d. Work out the hidden mark of every photo and comment that is hidden or reported again (package `internal/hiding`): an item
   of another person hidden by reports that included this account's devices is shown again unless three other accounts still
   report it; its remaining reports stay on the reported list (finding S3 of the review of 10 December 2026).
4. Delete its devices, its `logins` (by `user_id` or by email), its `deletions`, `web_sessions`, `sync_items`, `reports` (parts follow), and its `suggestions` unless `accepted` or `done`, which have `user_id` set to NULL and `contact_ok` set to 0.
5. `UPDATE report_parts SET decided_by = NULL` for decisions it made as a reviewer (by `ON DELETE SET NULL`).
6. Delete the `users` row.
7. Before the commit the remembered places are put in `status_due`, for the nightly publish (I-81); after it, delete the files of the remembered photos whatever `PHOTOS_ENABLED` is
   (finding P6 of the review of 10 December 2026); a file whose delete fails goes with the daily prune's orphan sweep, which
   also runs whatever the switch says. E21's `removed` is
   unchanged (it does not count photos).

**Survives without a link to the person:** corrections already accepted (and any already applied to the public map, which cannot be recalled from git history), the export batches, an accepted data-source suggestion's text,
backups for up to 14 days, and log lines for up to 14 days (they hold a device id, not an address). **Removed at once:** everything else in the table above. The deletion page and the notice say this in these words.

Tests: `TestDelete_RemovesEveryTableRow` (inserts a row for the account in every table and asserts none refers to it afterwards, by walking `sqlite_master` foreign keys and searching text columns for the email), `TestDelete_CorrectionsSurviveWithoutLink`,
`TestDelete_MutedAddressBlocked`, `TestDelete_SuggestionAnonymisedWhenAccepted`, `TestDelete_RecomputesStatus`, `TestDelete_TokensAre401After`, `TestExport_ContainsEverythingStored`, `TestPrivacy_NoClientAddressStored` (scans the database file after a busy test run for the test client's address).

## 11. Privacy notice: outline (REQ-14)

The page `/privacy` and the in-app copy are written from this outline in plain British English; the owner's name and contact come from `OWNER_NAME` and `OWNER_CONTACT_EMAIL`. Every item must be on the page; a test checks each heading and each of the named facts.

1. **Who runs this** and how to contact them. Data protection registration status stated once the owner has checked the fee (open issue).
2. **Using the app without an account.** Visited and wishlist stay on the phone. The app asks this server for the data file and for community status (the proxy sees an address for that moment and does not keep it). It loads map tiles from OpenStreetMap, which sees the phone's address; photos from the sites that host them; and, only when the person searches for a place by postcode or name, sends that text to postcodes.io.
3. **Your position** stays on the phone. It is never sent, except the position of a place you choose to propose in a report. A report also says whether you were at the place, a rounded distance (no more than 500 m) and the fix accuracy.
4. **What we keep when you sign in:** the table in section 10.1, in short sentences.
5. **What other people see:** counts and dates only; never names or emails; notes and moved pins only after review; notes the owner publishes become part of the public map data and cannot be fully taken back, so do not put names or private details in a note. (A warning is also shown before sending.)
6. **Why we may do this:** to run your account and your own reports (contract); to count reports and stop abuse (legitimate interests, balanced in writing); contact about a data-source suggestion only if you tick the box (consent).
7. **How long** (the retention column).
8. **Who else handles it:** the mail provider (named by the owner) for sign-in mail; the host (named, with country). No analytics, no advertising, no push service, no crash reporting.
9. **Your rights:** download your data in the app; delete your account in the app or at `/account/delete`; correct or ask by email; complain to the Information Commissioner's Office; the owner acknowledges complaints within 30 days.
10. **Children:** for people 13 and over.
11. **Changes** to the notice, with the date of this version.

## 12. Configuration

Environment variables only; no values here. Lists are comma separated. Booleans are `1` or empty. `rocks-server check-config` prints the resolved settings with secrets replaced by `<set>` and exits 1 on any refusal.

| Name | Default | Notes |
|---|---|---|
| `ROCKS_ENV` | `production` | `production`, `development`, `test`. |
| `LISTEN` | `127.0.0.1:8480` | Refused when not loopback unless `ALLOW_PUBLIC_LISTEN=1`. |
| `ALLOW_PUBLIC_LISTEN` | empty | |
| `PUBLIC_URL` | none (required in production, must be `https`) | Base of every emailed link; its host is the App Links host. `development` and `test` default to `http://127.0.0.1:<port>`. |
| `STATE_DIR` | `/var/lib/interesting-rocks` | |
| `DB_PATH` | `$STATE_DIR/rocks.db` | |
| `DATA_DIR` | `$STATE_DIR/data` | Served at `/data/`. |
| `EXPORT_DIR` | `$STATE_DIR/exports` | |
| `SECRET_FILE` | `$STATE_DIR/secret.key` | 32 random bytes; created with mode 0600 if missing; used for HMACs, session ids and CSRF. Losing it invalidates deletion codes and sessions, nothing else. |
| `OWNER_NAME`, `OWNER_CONTACT_EMAIL` | none (required in production) | Shown on the notice and the deletion page. |
| `REVIEWER_EMAILS` | empty | Allow-list. Empty means nobody can review. |
| `REVIEW_EMAIL` | empty | Store-reviewer address; rules in S-35. |
| `REVIEW_NOTICE_MINUTES` | `60` | The least time between two review notices (section 8.6, I-40). `0` switches them off; 1 to 59 is refused at start, naming the setting. On with an empty `REVIEWER_EMAILS` or with neither `SMTP_ADDR` nor `MAIL_OUTBOX_DIR`: one warning, no failure. |
| `SMTP_ADDR` | empty | `host:port`. Empty selects the file or log mailer. |
| `SMTP_TLS` | `starttls` (`none` if loopback) | `starttls`, `tls`, `none`. |
| `SMTP_USER` | empty | |
| `SMTP_PASSWORD_FILE` | empty | A path, or a bare name read from `$CREDENTIALS_DIRECTORY`. |
| `MAIL_FROM` | none (required when `SMTP_ADDR` is set) | `Name <address>`. |
| `MAIL_OUTBOX_DIR` | empty | File mailer; refused in production. Files `<time>-<n>.json` with `to`, `subject`, `text`, `html`. |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | Addresses or CIDRs. |
| `CORS_ORIGINS` | `https://localhost,capacitor://localhost,http://localhost` | The WebView origins. Test runs add the test page origin. |
| `MIN_APP_VERSION` | empty | Below it, `/v1` is 426, on every platform. The minimum per platform, and the recommended version, are rows of `meta` set with `rocks-server app-version` (`docs/app/app-versions.md`); the higher minimum wins. |
| `APP_ID` | `io.github.edwh.interestingrocks` | |
| `ASSETLINKS_FINGERPRINTS`, `ASSETLINKS_DEBUG_FINGERPRINT` | empty | |
| `APPLE_TEAM_ID` | empty | The Apple developer team's id (ten capital letters and digits). Empty: `/.well-known/apple-app-site-association` is 404 and the sign-in link opens the web page on an iPhone (decision I-39). |
| `MAX_INFLIGHT` | `32` | |
| `MAX_DOWNLOADS` | `16` | |
| `MIN_FREE_MB` | `1024` | Free space to keep on the disk of `STATE_DIR`: below it the routes that store something answer 503 `busy` (I-81). |
| `STATUS_PUBLISH` | `nightly` | When reports change the public status: `nightly`, together, or `now` (tests; I-81). |
| `ALERT_EMAILS` | `REVIEWER_EMAILS` | Who is emailed when storage fills up (I-82). |
| `RATE_MAIL_PER_HOUR` | `300` | The overall mail ceiling. |
| `RATE_DEVICES_PER_HOUR` | `1000` | Overall device registrations. |
| `LOG_LEVEL` | `info` | |
| `PRUNE_HOUR` | `3` | |
| `BACKUP_KEEP` | `14` | Daily backups kept. |
| `ROCKS_TEST_CLOCK_FILE` | empty | Only read when `ROCKS_ENV=test`; refused otherwise. |
| `ROCKS_TEST_UNLIMITED` | empty | `1` switches every rate limit off, for the browser harness (every test is a new install from one address). Only read when `ROCKS_ENV=test`; refused otherwise. |
| `PHOTOS_ENABLED` | empty | `1` switches photos from people on (`photos.md`; api.md 18). Empty: E29 to E38 (`/rules` included) are 404, E03 has no `features`, `/review` has no photo tabs, the review notice counts no photos and writes no photo state, `PHOTO_DIR` is not touched, the photo prune step does nothing, a deletion leaves photo files alone and E19 has `photos` only for an account still holding some. On with an empty `REVIEWER_EMAILS`: one warning. |
| `PHOTO_DIR` | `$STATE_DIR/photos` | `files/` holds the two copies of each photo, `tmp/` the uploads while their request runs. Made with mode 0700 and checked writable at start when photos are on. Not in the database backup (`photos.md` 6.7). |
| `PHOTO_BUDGET_MB` | `2000` | All copies (`SUM(photos.disk_bytes)`) plus 176 MB (sixteen uploads being received, a file of at most 8 MB and its copies each) must stay under it, else uploads are 503 `photos_full`. |
| `PHOTO_MIN_FREE_MB` | `2048` | The file system of `PHOTO_DIR` must keep this free (`statfs`), else uploads are 503 `photos_full`. |
| `PHOTO_AGREEMENT` | `2` | The version of the photo agreement in force. From version 2 a photo is shown at once and checked afterwards (decision I-92). Under 1 is refused. |
| `PHOTO_AGREEMENT_MIN` | `1` | The oldest photo agreement still taken: a record outside `PHOTO_AGREEMENT_MIN` to `PHOTO_AGREEMENT` is 422 `agreement_outdated`. A photo under version 1 is shown only once accepted, as its sender was told. Under 1, or over `PHOTO_AGREEMENT`, is refused. |
| `PLACES_ENABLED` | empty | `1` switches new places on (`new-places.md`; api.md 19). Empty: E39 to E44 are 404, E03 does not name `places`, `/review` has no New places tab, the review notice counts no places and writes no place state, the place prune step does nothing, and E19 has `places` only for an account still holding some. The export writes `places` and `removed` whenever there are some, whatever the setting (accepted places left from a time places were on are still published), and with none the file is what it was. A deletion deletes or releases proposals either way. On with an empty `REVIEWER_EMAILS`: one warning. |
| `PLACE_AGREEMENT` | `3` | The version of the place agreement in force. Version 2 (10 December 2026, decision I-53) says the note is published with the place, edited or not by the reviewer; from version 3 (decision I-92) a new place with a layer goes out with the next export before it is checked. Under 1 is refused. |
| `PLACE_AGREEMENT_MIN` | `1` | The oldest place agreement still taken: a proposal naming a version outside `PLACE_AGREEMENT_MIN` to `PLACE_AGREEMENT` is 422 `agreement_outdated`. A phone on an older app can only show the rules it was built with; the review page does not offer the note of a place sent under version 1 as its description. Under 1, or over `PLACE_AGREEMENT`, is refused. |
| `COMMENTS_ENABLED` | empty | `1` switches comments on a place on (`comments.md`; api.md 20). Empty: E45 to E52 are 404, E03 does not name `comments`, `/review` has no Comments tab, `/rules` has no part for comments, the review notice counts no comments and writes no comment state, the comment prune step does nothing, and E19 has `comments` only for an account still holding some. A deletion deletes comments either way. On with an empty `REVIEWER_EMAILS`: one warning. |
| `COMMENT_AGREEMENT` | `2` | The version of the comment agreement in force. From version 2 a comment is shown at once and checked afterwards (decision I-92). Under 1 is refused. |
| `COMMENT_AGREEMENT_MIN` | `1` | The oldest comment agreement still taken, as `PHOTO_AGREEMENT_MIN`. |
| `SHOW_OLD_UNCHECKED` | empty | `1` shows photos and comments sent under agreement 1 before they are checked too, ending the one exception to post-review (decision I-92); the privacy notice and the old app's words would then need changing. |
| `PLACE_PAGES_DB` | empty | The full path of the app's places database, unpacked: `/place/<id>` is then a page for that place, with a picture (section 17). Empty: those addresses are 404. Only read; a new file moved over it is taken up within ten seconds. Set but not to be opened: one warning, the pages answer 503, everything else works. A path that is not full is refused. |
| `GEOGRAPH_KEY` | empty | The website's domain name, which the pages of places send to Geograph's photo API as their key (section 17). Empty: nothing is looked up, and a page only links to the photo. Anything but a domain name is refused, so that the key Geograph gave cannot be put here by mistake. |
| `MAX_PHOTO_UPLOADS` | `2` | Photo uploads made into copies and stored at once, once their file has arrived; the others wait their turn. Receiving is apart: 8 uploads at once in the server and one per account, more are 503 `busy` (a constant, `photo.MaxReceiving`; review 4, S5). Decoding is one at a time whatever it is. Under 1 is refused. |
| `GOMEMLIMIT`, `GOMAXPROCS` | set in the unit | Runtime settings. |

Start-up refusals (each a test, `TestConfig_Refusals`): missing or non-https `PUBLIC_URL` in production; non-loopback `LISTEN` without the allow flag; `SMTP_TLS=none` for a non-loopback `SMTP_ADDR`; `MAIL_FROM` missing with SMTP; a file mailer in production; the review-address rules (S-35);
a test clock outside test; `STATE_DIR` not writable; a database newer than the binary; an unreadable `SECRET_FILE` (a short one is an error; a missing one is created); `REVIEW_NOTICE_MINUTES` from 1 to 59; `PHOTO_DIR` not writable while
`PHOTOS_ENABLED=1`; `PHOTO_AGREEMENT`, `PLACE_AGREEMENT`, `COMMENT_AGREEMENT` or `MAX_PHOTO_UPLOADS` under 1.
Optional features that are misconfigured degrade with one warning line and never crash (no SMTP in production; no fingerprints; an empty allow-list; review notices on with no reviewer or no way to send mail).

## 13. Security

| Topic | Rule (D-SRV-25) |
|---|---|
| Headers, all responses | `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`, except the review pages with forms (`/review` and `/review/*` but `/review/session`), which send `same-origin`: under `no-referrer` a browser posts a form with `Origin: null` even to its own origin, and the review forms' origin check refused every decision (SV-API-27, found by BE-PHOTO-01 on 10 December 2026); `Cross-Origin-Resource-Policy: same-site` (data files: `cross-origin`); `Strict-Transport-Security: max-age=31536000` when the request came through a trusted proxy with `X-Forwarded-Proto: https`; API and token pages `Cache-Control: no-store`. Public photo files (E35): `Cross-Origin-Resource-Policy: cross-origin`, `Cache-Control: public, max-age=3600`; an author's own copy (E31): `private, no-store`. |
| HTML pages | `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`; `X-Frame-Options: DENY`; `Permissions-Policy: geolocation=(), camera=(), microphone=()`; `X-Robots-Tag: noindex` on `/signin`, `/account/`, `/review`. No script, no image, no font, no remote resource. The two photo review pages (`/review/photos`, `/review/flags`, while photos are on) alone add `img-src 'self'`, for the copies they draw from `/review/photos/{key}/{d\|t}` under the review session (`Cache-Control: private, no-store`); their forms carry the CSRF field and pass the origin check like every review form. The pages of places (section 17) have a policy of their own: no script and no form, and the website's own style sheet of fonts, fonts and pictures from the same address (`style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'`). |
| CORS | `/v1` only. A request whose `Origin` is in `CORS_ORIGINS` gets `Access-Control-Allow-Origin: <that origin>`, `Vary: Origin`, methods `GET, POST, DELETE, OPTIONS`, headers `Authorization, Content-Type`, `Access-Control-Max-Age: 600`; no credentials flag (the API uses a bearer, not cookies). Preflight is answered for `/v1` paths only. `/data/` allows `*` for GET and HEAD. Pages and review routes send none. The photo upload (E29, `multipart/form-data` with a bearer) needs nothing more: its preflight from both app origins is proved by SV-PHOTO-20; public photo files are `<img>` loads and need no CORS. |
| Cookies | Only `ir_review` on `/review`: random 32 bytes, stored as a hash; `HttpOnly; Secure` (when `PUBLIC_URL` is https); `SameSite=Strict; Path=/review`; 12 hours absolute, 2 hours idle. |
| CSRF | Every review POST needs the `csrf` field (HMAC of the session id) and an `Origin` or `Referer` that is `PUBLIC_URL`'s origin or absent. The sign-in and deletion POSTs are protected by their token, which an attacker cannot know. |
| Body caps | Section 3 of api.md; 413 before reading further. |
| Timeouts and concurrency | Section 4; 32 requests in flight; 6 downloads. |
| SQL | Parameters only; no string-built SQL; one `go vet` plus a test that greps `internal/` for `fmt.Sprintf` near `Exec` and `Query`. |
| Secrets | Compared with `subtle.ConstantTimeCompare`; hashes of random 32-byte values need no salt. |
| Redirects | The server never redirects to a value taken from a request (`/review/session` goes on to the constant `/review`, by a page that moves on and not by a redirect: the session cookie is `SameSite=Strict`, which a browser leaves out of a redirect that began on another site, as a tap in web mail does). |
| Output | `html/template` everywhere; no `template.HTML` of user text (the credit of a Geograph photo is put together from parts each escaped, `placepages.linked`); JSON by `encoding/json`. |
| Dependencies | The standard library, `modernc.org/sqlite`, and for the pictures of places (section 17) Go's own `golang.org/x/image` and `golang.org/x/text`; `go mod verify` and `govulncheck` (when present) in CI. |

Tests: `TestHeaders_AllResponses`, `TestHeaders_PagesCSP`, `TestCORS_AllowListOnly` (S-38), `TestCookies_Attributes`, `TestCSRF_ReviewPostsNeedToken`, `TestCSRF_WrongOriginRefused`, `TestBodyCaps`, `TestTimeouts_SlowHeaders` (a client that sends headers slowly is cut off), `TestInflightCap_503`, `TestNoSprintfInSQL`, `TestOutput_HTMLEscapes` (a note holding `<script>` is escaped in the review page), `TestRedirects_NoUserControlledTarget`.

## 14. Rate limiting with bounded memory (D-SRV-26)

`internal/ratelimit` provides `Buckets{Name, Capacity, RefillPerSecond, MaxKeys}`.

- Keys are hashed to 16 bytes; an entry is `(key, tokens, lastRefill)`. The map is capped at `MaxKeys` (default 10,000 per limiter, about 1 MB). Entries live on an LRU list: a hit moves to the front; inserting into a full map evicts the least recently used entry (O(1)).
  A sweeper goroutine removes entries idle for longer than a full refill, once a minute, outside the request path. No operation on the request path scans the map.
- `Allow(key)` returns `ok` and, on refusal, the seconds until one token is available (rounded up) for `Retry-After`.
- Time comes from the injected clock.
- Anything that must survive eviction or restart is counted in SQLite instead: sign-in requests per address and per hour (from `logins`), mail per hour overall (from `mail_log`), reports per day per account (from `reports`), suggestions per day (from `suggestions`).

| Limiter | Key | Capacity | Refill | Also |
|---|---|---|---|---|
| `req_device` | device id | 60 | 4 per second | all authenticated `/v1` calls |
| `req_ip` | client address | 300 | 10 per second | every request |
| `dev_register_ip` | client address | 5 | 1 per 2 minutes | plus `dev_register_ip_hour`: capacity 30, refill 30 per hour |
| `dev_register_all` | constant | `RATE_DEVICES_PER_HOUR` | refill capacity per hour | |
| `signin_addr` | email | 2 | 1 per 30 seconds | 6 per hour from `logins` |
| `signin_ip` | client address | 10 | 1 per 3 minutes | plus `signin_ip_hour`: capacity 20, refill 20 per hour (in memory only; a restart resets it, which the per-address SQL counts and the overall mail ceiling still cover) |
| `signin_device` | device id | 10 | 10 per hour | |
| `mail_all` | constant | `RATE_MAIL_PER_HOUR` | per hour | counted from `mail_log` |
| `approve_ip` | client address | 30 | 0.5 per second | |
| `poll_device` | device id | 5 | 0.5 per second | |
| `sync_user` | user id | 12 | 0.1 per second | |
| `report_user` | user id | 30 | 1 per 2 minutes | 150 per day from `reports` |
| `export_user` | user id | 5 | 5 per hour | |
| `delete_user` | user id | 3 | 3 per hour | |
| `delete_form_addr`, `delete_form_ip` | email, client address | 3, 5 | per hour | |
| `review_signin_ip` | client address | 5 | 5 per hour | |
| `data_ip` | client address | 20 | 20 per minute | |
| `placepage_ip` | client address | 60 | 1 per second | pages of places |
| `placepic_ip` | client address | 20 | 1 per 5 seconds | their pictures |

Tests: `TestRateLimit_BoundedMemory` (insert 1,000,000 distinct keys; the map never exceeds `MaxKeys`; heap growth under 5 MB), `TestRateLimit_EvictionIsLRU`, `TestRateLimit_RetryAfterRoundsUp`, `TestRateLimit_SweeperRemovesIdle`,
`TestRateLimit_NothingScansOnTheRequestPath` (a benchmark with 10,000 keys runs in constant time per call), `TestRateLimit_IsolatedPerKey`, `TestRateLimit_PersistentCountersSurviveRestart`.

## 15. Deployment (REQ-17)

Nothing is deployed by the build. These files are written, linted and tested as far as possible without a machine. Sizing target: one old core, under 1 GB in total; the server's expected use is about 40 MB resident plus up to 40 MB of SQLite cache.

Files in `server/deploy/`:

| File | Content |
|---|---|
| `interesting-rocks.service` | below |
| `server.env.example` | every variable of section 12, names only, each commented, values left as placeholders such as `PUBLIC_URL=` ; installed as `/etc/interesting-rocks/server.env`, mode 0600, owner root |
| `nginx.conf.example` | below |
| `Caddyfile.example` | below |
| `rocks-backup.service`, `rocks-backup.timer` | runs `rocks-server backup` daily at 02:30 as the service user |
| `deploy.sh` | below |
| `README.md` | the steps in order: user and folders, mail (SPF, DKIM and DMARC for the sending domain, or an authenticated relay), the proxy and certificate, the unit, the first start, `check-config`, the health check, the data files, journald retention (`SystemMaxUse` and `MaxRetentionSec=14d` in a drop-in), the offsite copy of backups, restore |

```ini
[Unit]
Description=Interesting Rocks server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=rocks
Group=rocks
EnvironmentFile=/etc/interesting-rocks/server.env
ExecStart=/usr/local/bin/rocks-server serve
Restart=on-failure
RestartSec=3
TimeoutStopSec=25
StateDirectory=interesting-rocks
StateDirectoryMode=0750
WorkingDirectory=/var/lib/interesting-rocks
UMask=0027
Environment=GOMEMLIMIT=256MiB GOMAXPROCS=1
LoadCredential=smtp-password:/etc/interesting-rocks/smtp-password
MemoryHigh=300M
MemoryMax=400M
TasksMax=64
LimitNOFILE=2048
Nice=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
ProcSubset=pid
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged @resources
CapabilityBoundingSet=
AmbientCapabilities=
ReadWritePaths=/var/lib/interesting-rocks

[Install]
WantedBy=multi-user.target
```

If a machine has no SMTP password the `LoadCredential` line is removed (the README says so). The unit is checked with `systemd-analyze verify` when present (otherwise SKIPPED) and by a test that asserts the hardening lines are all present.

nginx (`nginx.conf.example`, host name a placeholder):

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name rocks.example.invalid;
    ssl_certificate     /etc/ssl/rocks/fullchain.pem;
    ssl_certificate_key /etc/ssl/rocks/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000" always;

    client_max_body_size 300k;
    client_header_timeout 10s;
    client_body_timeout 15s;
    limit_req_zone $binary_remote_addr zone=rocks:5m rate=20r/s;   # in http {} context in the real file
    limit_req zone=rocks burst=60 nodelay;

    log_format rocks '$time_iso8601 $request_method $uri $status $body_bytes_sent $request_time';
    access_log /var/log/nginx/rocks.access.log rocks;              # no address, no query string

    gzip on;
    gzip_types application/json text/html;                          # not application/gzip: data files are already compressed
    gzip_proxied any;

    location /data/ {
        proxy_pass http://127.0.0.1:8480;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 600s;
        limit_req off;
    }
    location / {
        proxy_pass http://127.0.0.1:8480;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;    # overwritten, never appended, so a client cannot choose its own address
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

Caddy (`Caddyfile.example`; check the filter syntax against the installed Caddy version):

```
rocks.example.invalid {
    encode {
        match { header Content-Type application/json* }
        gzip
    }
    request_body { max_size 300KB }
    log {
        output file /var/log/caddy/rocks.access.log { roll_keep 14 }
        format filter {
            wrap json
            fields {
                request>remote_ip delete
                request>client_ip delete
                request>headers delete
                request>uri query { delete t }
            }
        }
    }
    reverse_proxy 127.0.0.1:8480 {
        header_up X-Forwarded-Proto {scheme}
    }
}
```

(Caddy appends the client address to `X-Forwarded-For`; the server uses the rightmost entry that is not a trusted proxy, so a forged earlier entry is ignored.)

**Backup.** `rocks-server backup [--to DIR]`: `VACUUM INTO '<DIR>/rocks-<yyyymmdd>.db.tmp'`, gzip it to `rocks-<yyyymmdd>.db.gz` (mode 0600), verify by reopening and `PRAGMA quick_check`, delete the temp file, then delete backups beyond `BACKUP_KEEP`.
Never `cp` a WAL database. Restore: stop the service, gunzip over `DB_PATH`, remove `rocks.db-wal` and `rocks.db-shm`, start. Clients holding newer cursors get `cursor_mismatch` and resync (api.md sections 7 and 9.2).

**Deploy script.** `deploy.sh [--dry-run] --host USER@HOST [--binary PATH] [--data DIR]` (bash, `set -euo pipefail`, passes `shellcheck` when present):

1. Check the argument set, that `--binary` exists (or build with `CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=$(cat VERSION)"`), and `bash -n` on itself.
2. Copy the binary to `/usr/local/bin/rocks-server.new`, keep the current one as `rocks-server.prev`, move the new one into place.
3. Copy the unit, backup unit and timer if changed; `systemctl daemon-reload`.
4. Run `rocks-server check-config` on the host; stop if it fails.
5. `systemctl restart interesting-rocks`; poll `GET /v1/health` for up to 20 seconds; if it fails put `rocks-server.prev` back, restart, and exit 1.
6. With `--data DIR`: copy every file except `manifest.json` to `DATA_DIR`, verify sizes and SHA-256 against the manifest, then copy `manifest.json` last.
7. With `--place-pages`: unpack that places database on the host for the pages of places (section 17), checked against the manifest's `db.sha256` and moved into place.

`--dry-run` prints each step prefixed `DRY RUN:` and runs no `ssh`, `scp`, `rsync`, `systemctl` or build; it still checks arguments and files. Tests (level server, shell driven from Go):
`TestDeploy_DryRunTouchesNothing` (a PATH holding stub `ssh`, `scp`, `rsync` and `go` that fail the test if called), `TestDeploy_DryRunPrintsEveryStep`, `TestDeploy_MissingArgumentsRefused`, `TestDeploy_ScriptPassesBashN`,
`TestUnit_HardeningLinesPresent`, `TestEnvExample_ListsEveryVariable` (the example names every variable `config` reads, and `config` reads no variable the example lacks), `TestBackup_RestoreRoundTrip`, `TestBackup_KeepsOnlyN`, `TestBackup_UsesVacuumInto`.

**Sizing checks** (D-SRV-27), run in the server test level on the build machine and recorded in the handover as measurements, not promises: 120,000-row `place_status` and 200,000 reports loaded; `changes` page of 1,000 under 50 ms; a status lookup of 100 ids under 20 ms;
resident memory after the load under 150 MB with `GOMEMLIMIT=256MiB`; 50 concurrent requests answered without a `database is locked` error. Tests: `TestSizing_StatusChangesPage`, `TestSizing_StatusByIds`, `TestSizing_MemoryUnderLoad`, `TestSizing_NoLockedErrors`.
They are marked `-short`-skippable and print the numbers.

## 17. A page for each place (REQ-03, REQ-13)

Edward, 28 December 2026: after marking a visit, an option to share it "with detailed text and social preview, eg on
Facebook milestones group, credit the website as a recruitment method". A link the app shares used to end in `/map/#<id>`,
and Facebook never sees what is after a `#`, so every link had the website's general preview. Now each place has an address
of its own, and its page exists to bring people in. Package `placepages`, handlers in `api/placepages.go`; with
`PLACE_PAGES_DB` empty the routes do not exist.

| Address | Answer |
|---|---|
| `GET /place/<id>` | The page. An id that moved (`id_aliases`) is 301 to the new one; an unknown or malformed one is a 404 page that leads to the map; a slash at the end is dropped (301). |
| `GET /place/<id>/preview.png` | The picture, 1200 by 630. The same 301 and 404. |

**The page.** The name, the layer, where the place is, its description and note, the facts and sources of the web map's
card in the same words, and the way on: "See it on the map" (`/map/#<id>`), what Interesting Rocks is, and the two stores'
badges. The website's map holds only the best-known places (tier 1); the others lead to OpenStreetMap instead, with a line
saying they are in the app. A place whose record names no town (more than half) says "near" one that a record within 2 km
names, never a street or a building. The credit is the website's: the layer's data line, or on the Milestone Society's
records its own box with the record's number, the dates of its data, its logo and its link. The Open Graph and Twitter tags
give the name with where it is, what it is with the start of the description, and the picture's full address, which carries
the picture's version (`?v=`) so that Facebook fetches a changed one. The pages may be indexed. No script, no cookie; the
fonts, badges and logos are the website's own files on the same address.

**The picture.** Drawn by the server from files embedded in it: the name, the kind and where, the layer's icon and colour, a
pin on the outline of Britain and Ireland, and the website's name; on a Society record also "Data © The Milestone Society".
The outline is Natural Earth's (public domain); `scripts/site/place-picture/README.md` records every source. **With a photo**
sent in through the app, the newest one the public may see (`photo.OfPlace`, the gate of `/photos/`), the picture is that
photo cut to fill, darkened at the foot, with the name, the website and the whole credit and licence on it, and the page
shows the photo with the same credit. It is then a JPEG at the same address, because a photo as PNG would be over 1 MB and
WhatsApp leaves large pictures out. No other photo is ever in the picture: not Geograph's, not Wikimedia Commons'. The photo is looked
up on every request and its key is part of the picture's version, so one taken down leaves the page and the picture with the
next request; copies other sites already made are out of our hands.

**A photo on Geograph.** A place whose record links to a photo on Geograph shows it, as the website's map does (Edward, 28 December
2026: "when we show a geograph photo we need to credit the person who took it, and we need a suitable cc license"): from
Geograph's own server, at the address its API gives, linked to its photo page, with its title, the photographer's name (the
API's `realname`), CC BY-SA 2.0 with a link to the licence, and the photographer's description in place of ours. It leads the
page when no visitor has sent a photo; otherwise the visitor's leads and it stands under the description. Package `geograph`
looks it up when the page is asked for, with `GEOGRAPH_KEY`, waits at most 2.5 seconds, keeps the answer for a day (ten minutes
when there was none), and asks at most 60 times at once and then once every four seconds, so a robot reading our pages never
becomes one reading Geograph. Without an answer the page links to the photo instead. The browser loads the image from Geograph,
which the page's policy allows only then, and `/credits/` says so.

**Cost.** One picture is drawn at a time (a photo also takes the server's one decode slot), at most six requests wait and
the next is told to come back (503). The canvas is 3 MB and kept; the last pictures are kept up to 4 MB. A client that sends
back the picture's `ETag` gets 304 with nothing drawn. Both may be kept for an hour by browsers and proxies, as photos are.

**Not in `apple-app-site-association`.** `/place/*` is left out on purpose: iPhone versions 0.8.0 to 0.11.0 do not know the
address, so iOS would open the app and nothing would happen. It can be added once the minimum app version understands
`/place/` links (0.12.0 on).

Tests: SV-PLPAGE-01 to 12 (package), 20 to 27 and 30 to 33 (through the server), 40 (the deploy script), SV-GEO-01 to 04 (the look-up and its setting).

## 18. A shared visit (REQ-22)

Edward, 28 December 2026: "it is a share of my visit not a share of the item", with his own photo in front and in the preview.
`GET /visit/<key>` is the page of one visit: the photo the person chose, "{name} visited", the place, where and when, their
words, the condition they found the place in (from their report, small, while it stands), the way to the map and to the place's own page, and what the website is, with the two stores' badges.
`/visit/<key>/preview.jpg` is the picture shown with the link (1200 by 630): a tall or square photo fills the left of it with
the words beside it, large and dark because Facebook shrinks the picture and packs it again, a wide one fills it with the words over its foot, and with no photo it is the place's card (a PNG).
`/visit/<key>/photo.jpg` is the photo itself. The page and the pictures are package `placepages` (`visit.go`), the row is
package `visits`, the handlers are `api/visitpages.go`; the routes exist while `PLACE_PAGES_DB` is set.

**Who sees it.** Anyone given the link, and nobody else is led to it: the key cannot be guessed, no page of ours lists it, and
search engines are told to leave it (`noindex`, as a tag and as a header). The photo is shown **before it has been checked**,
because the link is shared straight after the visit, by the person whose photo it is (decision I-72). It is looked up on every
request (`photo.Shared`): one that is refused, taken down, removed, out of date or hidden by reports is off the page, off the
preview and off its own address with the next request, and the visit stays. A muted account's visit is not shown at
all. The stores' review account (S-35) has its page like anyone's, so that a reviewer who taps Share sees what people get; nothing of
it is ever on a place, and its next sign-in deletes it (decision I-77). An unchecked photo has no other address: `/photos/` still answers for checked photos only. Browsers must ask again each
time (`no-cache`, with an `ETag`), so nothing outlives a removal on our side; copies Facebook made are out of our hands.

**Making and ending one.** The app asks for the address when the person taps Share (E54, api.md section 21) and names the photo
and the comment by their ids, so the page holds nothing that does not also go through the review; the name is the comment's or
the photo's. A visit edited later shows what it says now: where the report, the comment or the photo that was named is gone,
the person's newest of that visit takes its place (`visits.ByKey`, `photo.Shared`). The page is not shown while the person has
the place off their visited list: under any id the place has had (the places database's `id_aliases` to its present id, and
the id the share is stored under), the person has a removal and no mark, because a phone with older data marks and unmarks
under the old id (`visits.Withdrawn`, decision I-79). The words and the name `visit-share make` copies are shown only while
the report and the photo they came from stand. `visits.Make` gives a visit (a person, a place and a day) one address and keeps it when the visit is
shared again with other words. `rocks-server visit-share make <report number>` does it for a person who asks, with the newest
photo of that visit, the name on the photo and the note; `visit-share remove <key>` takes one down, for its author or because
of what is on it. It goes with the account, moves with `move-places` (which ends, rather than moves, a share whose author has already taken
the place off their list under the old id), and is in the person's download as `sharedVisits`.

Tests: SV-VISIT-01 to 11 (through the server), SV-CMD-42 and SV-CMD-43 (the commands), SV-PRIV-20 (the download).

## Tests

Levels: "server" is Go with `httptest` or the real binary; "core unit" is Vitest in `core/`; "data build" is the Node test runner; "browser end to end" is Playwright against the real server. Names are exact.

| Level | Tests (a name ending `...` stands for the group named in the section) |
|---|---|
| Server, sign-in | S-01 to S-41 as named in section 5.2; the web sign-in tests; `TestDelete_OnlyNewestRequestValid`, `TestDelete_WebLinkOnce`, `TestDelete_ConfirmGetDoesNothing` |
| Server, mail | The tests of section 6 |
| Server, status | The tests of section 7 |
| Server, review and export | `TestReview_*` of api.md section 13; `TestExport_RoundTripThroughApplyCorrectionsAndBuild`, `TestExport_OnlyNewCorrections`, `TestExport_RedoBatch`, `TestExport_DryRunMarksNothing`, `TestExport_MappingFixtures` (every row of the section 8.3 table), `TestExport_NoPersonalDataInFile`, `TestExport_RestrictedBecomesLimitedWithNote`, `TestExport_GoneThenAccessGivesGoneFalse`, `TestExport_FirstFromKept`, `TestExport_RefusesOutOfArea`, `TestExport_NameChangeOnSluggedIdIsExcluded`, `TestQueue_OrderCorroboratedFirst`, `TestQueue_Window300`, `TestQueue_SandboxAndMutedExcluded`, `TestQueue_NoteFlags` |
| Server, reports, sync, suggestions | The tests named in api.md sections 7, 8 and 10; `TestReports_FlagsForUrlEmailPhone`, `TestReports_MutedStoredButNotCounted`, `TestSuggestions_UrlNeverFetched` |
| Server, privacy | The tests of section 10.2 |
| Server, security | The tests of section 13 |
| Server, rate limits | The tests of section 14 |
| Server, config and migrations | `TestConfig_Refusals`, `TestConfig_ReviewAccountRefusals`, `TestConfig_DefaultsMatchTable`, `TestMigrations_EachStepFromPrevious`, `TestMigrations_RefusesNewerDatabase`, `TestMigrations_BackupBeforeMigrate`, `TestPrune_EveryRuleOfTheTable`, `TestPrune_StaleAfter90Days`, `TestGraceful_Shutdown` |
| Server, deployment and sizing | The tests of section 15 |
| Data build (Node) | `apply-corrections F-0` to `F-8` (the named tests of the section 8.4 table); `build-layers applies exported overrides` (part of the round trip); `apply-corrections idempotent on a second run` |
| Core unit | The fixture tests listed in api.md (validate, canonicalise, presence, email, deep links, sync merge, status parse, error classes) |
| Browser end to end | `sign in by emailed link with captured mail`; `link opened in a second browser context signs in the first`; `second request and first link still works`; `expired link shows the generic page`; `report online then withdraw`; `report offline then online sends once`; `sync visited across two contexts`; `delete account from the web page without the app`; `review: accept a position and export` (runs the export command and checks the file) |

## What this section needs from the others

- **data.md**: the file names and manifest are the data build's; the server serves whatever is in `DATA_DIR` with the headers in api.md section 14, so the build must write versioned names and `manifest.json` last. Every name is cached for a year, immutable, except `manifest.json`, `routing.json` and `ads.json`, which change in place and are served `no-cache` with their `ETag` (SV-DATA-24; `routing.json`, the switch for trip planning, is put there by hand: decision I-56). The phone's places database must carry `src` and `wikidata` where known (for `place.src` and `place.wikidata`), and `approx` (for the presence rule). The user database must hold `at`, writer device, `present` and the snapshot on visited and wishlist rows, and an outbox that keeps the exact report JSON.
- **architecture.md**: one HTTP client with the retry table of api.md D-API-10; `PUBLIC_URL` and the API address in the build configuration; the WebView origin `https://localhost` (the CORS default); the intent filter for `https://<host>/signin`.
- **alerts.md**: how a notification action reaches sync (default: a visited row with `at` = tap time) and whether it also makes a report (default: no).
- **ux.md**: all interface wording, including one sentence per `error` code, the warning before sending a note or a moved pin, the status card text from the public record, and the in-app view of the privacy notice.
- **testing.md**: the harness that starts the real binary on a port in 7400 to 7499 with `ROCKS_ENV=test`, a temporary `STATE_DIR`, `MAIL_OUTBOX_DIR` and `ROCKS_TEST_CLOCK_FILE`; Go and Node on the CI image; `make verify` running the Go tests with `-race`, the Node tests, and printing SKIPPED for the round trip when `node` or the repository tree is absent.

## Objections to the brief

None that make a requirement impossible. Three points where this design reads the brief narrowly or adds to it:

1. Brief J lists the delete-my-account page but the deletion is initiated in the app by a code sent to the mailbox (api.md E20 and E21), because Apple's rule needs in-app initiation and the research flagged that a stolen unlocked phone must not be able to delete.
2. Brief I says the owner reviews on a web page "behind the same sign-in". A browser has no device token, so the review pages use the same emailed-link mechanism with a separate `kind=web` login and a session cookie. The JSON review endpoints use the ordinary device sign-in.
3. Account deletion deletes the person's devices as well as unbinding them. The reference research kept device tokens working after deletion; here a deleted account leaves no row that can be tied to it.

## Open issues

| Issue | Default taken |
|---|---|
| Data protection fee, controller name and the processor names in the notice. | Placeholders from `OWNER_NAME`, `OWNER_CONTACT_EMAIL`; the owner runs the ICO self-assessment before launch. |
| Mail provider and sending domain. | Not chosen; the log mailer and the file mailer cover tests; production needs SMTP settings. |
| Roll-up constants (48 hours, 24 months, 3 not-founds, 2 gone flags) have no source. | One tested file; the owner can change them. |
| `MemoryDenyWriteExecute=yes` with the pure-Go SQLite driver. | Kept; if the unit fails on a real machine the deploy README says to remove that line. Not testable here. |
| Allow-list change needs a restart or SIGHUP. | SIGHUP reloads `REVIEWER_EMAILS` and `TRUSTED_PROXIES`; nothing else reloads. |
| Review pages are in English and desktop-first. | The owner is the only reviewer. |
| Whether Ofcom's duties apply to pre-moderated notes. | Notes are reviewed before anyone else sees them; a "report this" control is not built. The owner confirms before launch. |
| `blocked_emails` is a retained record of a muted deleted account. | 365 days, disclosed in the notice. |
| A client with a badly wrong clock loses sync ties. | Documented (api.md); accepted. |

## Not in this version

Push notifications; photo uploads (since built behind `PHOTOS_ENABLED`, `photos.md`, with its own "Report this photo", E34); a second server or any clustering; a typed sign-in code; admin impersonation; a web app for ordinary users; per-report public comments; automatic acceptance of any correction; automatic archive of a place; server-side search; analytics or metrics export (`/v1/health` only); automatic offsite backup; a "report this" control for other people's content (no other person's content is shown); rate limits shared across machines; a CAPTCHA.

## As built

What the server's builders (milestone 3, three agents) and the fixers after review round 2 (9 December 2026) did
differently from the sections above, and why. Nothing here has run on a real machine, with real SMTP or behind a
real proxy: the tests, a dry run of `deploy.sh` and local runs with the file mailer are the proof.

**Packages and files.** The feature packages are `reports`, `status`, `syncstore`, `review`, `export`,
`suggestions`, `privacy`, `prune`, `datafiles`, `web` and `webtext`, not the names of the design (`report`,
`rollup`, `syncx`). The roll-up constants are in `internal/status/constants.go`, the queue's in
`internal/review/constants.go`. Each feature adds its routes from one file of package `api` (`RegisterFeature`);
`internal/README.md` says how. The corrections script's tests are in `scripts/layers/test/` with hand-written golden
case files, not beside the script.

**Pipeline (D-SRV-10).** The request id comes first and logging sits outside panic recovery, so a panic's 500 is
logged with its status; the client address is worked out before the security headers because HSTS depends on a
trusted proxy. Error `message` strings are English constants in `api/errors.go` (the app words its own text from
`error`); every word of a page or mail comes from the catalogue. Default `LISTEN` is `127.0.0.1:8480` in production
and `127.0.0.1:7411` in development and test (this machine's port range).

**Limits added after review 2.**
- SD-3: one client address may hold at most a quarter of `MAX_INFLIGHT` (8 of 32) at once; its next request is
  503 busy and every other address is still served. A request with a body must deliver it within 10 seconds of
  taking its slot (`BodyReadTime`), not the 15-second `ReadTimeout`. Proxies that buffer request bodies (nginx by
  default) hide slow senders anyway; Caddy's `reverse_proxy` streams them.
- SD-4: one address may hold at most 2 of the `MAX_DOWNLOADS` slots; every write of a download gets a fresh
  30-second deadline (no progress for 30 s cuts it), never past 10 minutes from the start; `manifest.json` takes no
  slot, so the app's update check is never refused for downloads, and nor do `routing.json` (the switch for trip
  planning) and `ads.json`, a few hundred bytes each (SV-DATA-25).
- I-19: sign-in mail may use at most `RATE_MAIL_SIGNIN_SHARE` (80) per cent of `RATE_MAIL_PER_HOUR`; past it,
  `POST /v1/auth/start` is 429, so deletion and review mail keep at least a fifth of the hour.

**Mail after the answer (D-SRV-15).** The web forms' mail queue writes to the server log (it wrote to nothing: SA-06):
a failed send logs `queued mail not sent` with its kind, a full queue `mail queue full`. The review sign-in form logs
when the mail ceiling holds a link back (SA-01b). The deletion form no longer looks the address up between the flush
and the end of its answer: it hands the typed address to the queue's worker, which does the lookup, the limit, the
write and the send (SD-9), so the answer's timing is the same for every address.

**Community status (7.1 to 7.3, decisions.md I-08 revised).** `MinAccountAge` is 48 hours; an account whose address
is on `REVIEWER_EMAILS` is exempt, checked against the list at each recompute (so removing a reviewer applies from the
next recompute of each place). The maturity sweep runs at the top of every hour and in the daily prune. Report create
looks the id up before it counts limits, so a retry after a lost answer is never refused by a limit the first
attempt used (D-API-35); the 5-a-day count per place includes withdrawn reports.

**Review.** A review session's idle clock restarts only on form posts, never on a GET. The page shows why a decision
failed and lists the reviewer's recent decisions with Undo (until exported); `/review/suggestions` is the page of
E25. A handle shared by two accounts is refused as ambiguous rather than resolved to the first (SA-04). The queue
cursor is the sort key of the last item shown (corroboration, kind order, created time, report number and part), so a
page neither repeats nor skips an item when decisions change the queue between pages (SL-06); the suggestion list's
cursor is the last suggestion's server number. Queue items and suggestions carry `item`, the stored row's server
number, and a decision or a status change names it, because report and suggestion ids are unique per account only;
without it an id two accounts share is refused as ambiguous (SL-02). Review items show the place id and the source id
the phone sent (SD-1); `apply-corrections.mjs` measures a move from the built record, flags a name that differs from
it, refuses unusable keys and layers (SD-2), and in what it publishes turns each line break (with the spaces around
it) into one space and removes the other control, direction-changing and invisible characters, keeping the joiners
U+200C and U+200D as the server does (SD-6, SL-03). Placeholders in page and mail words are filled in one pass, so a person's text holding `{field}`
is shown as written (SD-7).

**Accounts.** E09 signs out only a device bound to the caller's account; a device of no account is 404 like an
unknown id (SA-07), except one this account itself signed in before (an approved link), which stays the idempotent
200 of api.md 6.2.

**Settings and signals.** Settings are read once at start. SIGHUP is caught, logged and ignored (SA-05): S-34's
"or sending SIGHUP" and the Open issues row cannot be met, because systemd reads the root-only settings file only
when it starts the service, so the process has nothing new to read. A removed reviewer loses access at the restart.
`MAIL_PROVIDER` names the mail provider for the privacy notice's `{mailer}`; `check-config` warns when it is empty.

**Retention and deletion (3.4, 10).** Both connection pools set `secure_delete`, so deleted rows are overwritten
in the file; the daily prune ends with `wal_checkpoint(TRUNCATE)`, which empties the WAL that held older page images
(SD-5). The pre-migrate copies in `backups/` are removed after 30 days. `rocks-server backup [--to DIR]` writes
`rocks-<yyyymmdd>.db.gz` dated by the injected clock and keeps `BACKUP_KEEP`; the daily prune follows the injected
clock through `prune.Loop`. The privacy notice now says a report keeps the day, the moment the app made it (in its
id) and when the server received it (SD-8), which is what is stored.

**Smaller differences.** Suggestion limits answer 429 `rate_limited` (no code of their own). The export carries
more than the api.md example (app version per device, the writing device per sync row, every suggestion field). E20
for the store-reviewer account answers `{sent:true}` and sends nothing. Data files answer 503 busy with Retry-After
30 when the slots are full. `deploy.sh` adds `--arch`, `--data-dir` and `--health-url` and copies only the files the
manifest names; the backup unit adds `PrivateNetwork=yes`.

**Sizing (15).** `TestSizing` in `internal/api` loads 120,000 status records and 5,000 reports (14,000 parts
pending, 500 accounts), not the 200,000 reports of the text, and times the requests through the whole pipeline. On
the build machine, quiet: a changes page of 1,000 in about 5 ms (budget 50), 100 ids in about 2 ms (budget 20), the
review queue in about 160 ms (no figure in the text; budget set at 1 s), 50 requests at once with 25 writes in about
120 ms with no locked database, 55 MB resident (budget 150). The queue compares agreement only within each (kind,
place) group (a scan of every pair took 2 s). Under `-race` the times and memory are logged, not held; `make
verify-server` runs the sizing tests without `-race` first.

**Photo review and reports of photos (`photos.md` build steps 3 and 4, 10 December 2026).** E37 takes one decision a
request, and answers an item error (`not_found`, `not_pending`, `bad_decision`, `bad_reason`, `cannot_undo`) in a 200,
as E23 does, so no new error code is needed. Undo applies to the latest accept or keep within 24 hours. The queue's
cursor is the photo's server number. `/review/photos` shows 20 photos a page at display size (they load lazily);
`/review/flags` at most 100. A photo decision by a reviewer on a muted author's photo is allowed (the page never shows
one). Every word of these pages is in the catalogue (`page.review.photo.*` in the ux.md appendix, entered at
integration); the reject reasons the reviewer chooses from are the app's own `photo.reason.*`, which
`gen-server-text.mjs` copies to the server as well, shown with a capital letter, so the reviewer picks exactly the
words the sender is told. `/rules` exists only while photos are on. E34's limit `flag_device` counts a repeat. The prune's file sweeps
use the wall clock (file times), not the injected one.

**Comments (`comments.md` build steps 2 and 3, 10 December 2026).** Package `internal/comments`; handlers
`api/comments.go` (E45 to E49) and `api/comment_review.go` (E50 to E52); the page `web/review_comments.go`. The text is
held to a report's note by the same functions (`reports.CleanText`, `HasControl`, `TextFlags`), the credit to a photo's
(`photo.CreditOK`), the duplicate rule to a place's fold (`places.Fold`), and hiding to package `internal/hiding`, the one
rule of photos and comments (11 December 2026, replacing three devices: three different accounts' open reports, neither
muted nor the store reviewer's, and not already kept; worked out again at every report, keep and its undo, account deletion,
mute and unmute, and by the daily prune, which also closes any open report of an item no longer accepted): none is copied.
E46's `author` and E33's are one function, `Server.publicAuthor`; E34 and E49 read their body with one function,
`readFlagBody`, and share the limiter `flag_device`. The limits are counted in the insert's transaction, in the order
of `comments.md` 4.4's table: per day, waiting, on one place, in all, then the duplicate. A comment id is unique per
account (the design's `UNIQUE (user_id, id)`), so another account may use the same id: unlike a proposal, whose id
becomes a place's. A removal keeps a rejection's reason on the row (only the text is cleared). E50's reported list is
`GET /v1/review/comment-flags` answering `{ comments: [...] }`; E51 takes one decision a request with E37's shape and
item errors. Undo of an accept, a keep or a rejection within 24 hours: whichever came last; a take-down cannot be
undone, and keeps the text for its writer. Account deletion (step 3c) and the download of my data were built in step 2,
with the comments themselves, so the export's table guard held from the first commit. The corrections export does not
read the comment tables. `gen-server-text.mjs` copies `comment.reason.*` for the reviewer's choices.
