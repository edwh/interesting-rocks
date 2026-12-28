# Server internals: how to add a feature

Read `docs/app/design/server.md` (what the server is and why) and `docs/app/api.md` (the wire contract) first. This file is
the practical part: where things are, and exactly how a feature package plugs in. The frame (pipeline, devices, sign-in,
mail, store, limiters) is finished; reports, sync, status, review, suggestions, privacy, data files and deployment follow it.

## Layout and who owns what

| Package | What it is |
|---|---|
| `config` | `Load(env)` reads the environment (names and defaults of design section 12) and refuses bad settings; `Prepare()` makes the folders and the secret. |
| `clock` | `Clock` (`Real`, `Fake`, `FileClock` for `ROCKS_TEST_CLOCK_FILE`). Never call `time.Now` in code that decides something. |
| `store` | `DB{W, R}`: `W` is one writer connection, `R` up to four read-only ones. `DB.Tx` is the only way to write. The four migrations are here and nowhere else. |
| `tokens` | Random tokens, SHA-256 of a token, HMAC, digits. |
| `ratelimit` | Bounded token buckets (LRU, sweeper, injected clock). |
| `accounts` | Devices and users: register, find by token, sign out, list devices. |
| `auth` | Sign-in state machine (`Start`, `Approve`, `Poll`, `SignOut`), `NormaliseEmail`, the mail ceiling, pruning. No `net/http`. |
| `mail` | `Mailer` (SMTP, file, log, fake), the message builder with the header-injection defence, `Queue` for mail sent after an answer. `mail/smtpsink` is a test SMTP server. |
| `webtext` | The words the server shows, a generated copy of keys `mail.*` and `page.*` of `core/text/en-GB.json`. Run `node scripts/app/gen-server-text.mjs` after changing the catalogue; a test fails when the copy is stale. |
| `web` | HTML pages: `web.Render(w, status, web.Page{...})`, the sign-in approval page. |
| `api` | The pipeline, the route table, the error shape, CORS, headers, and the handlers of the frame. Features add files here. |
| `photo` | Photos from people (`docs/app/design/photos.md`): the upload record's checks, the JPEG and pixel checks, EXIF orientation, area-average scaling and the two copies with no metadata (one decode at a time in the server), the `photos` store and the copy files. Its handlers are `api/photos.go`; with `PHOTOS_ENABLED` empty they are not registered. |
| `places` | New places proposed by people (`docs/app/design/new-places.md`): the proposal record's checks and canonical form (held to `core/fixtures/places/`), the `proposals` store, the limits, removal and release, review, the prune and the export's places. Its handlers are `api/places.go` and `api/place_review.go`; with `PLACES_ENABLED` empty they are not registered. |
| `comments` | Comments on a place (`docs/app/design/comments.md`): the comment record's checks and canonical form (held to `core/fixtures/comments/`), the `comments` and `comment_flags` store, the limits and the duplicate rule, removal, reports and hiding, review, the prune, deletion and the export's comments. Its handlers are `api/comments.go` and `api/comment_review.go`; with `COMMENTS_ENABLED` empty they are not registered. |
| `placepages` | A place's page on the website and its preview picture (design section 17): reads the app's places database read-only, holds the page's template and the drawing. Its handlers are `api/placepages.go`; with `PLACE_PAGES_DB` empty they are not registered. The files it draws from are made by `scripts/site/place-picture`. |
| `testutil` | `testutil.New(t)` builds a whole server over a temporary database with a fake clock and fake mailer. `testutil/fixtures` reads `core/fixtures`. |

Rules that hold everywhere (D-SRV-05, D-SRV-07): anything that decides something is a function of plain values in its own
package with no `net/http` in it; handlers only decode, call and encode. `report`, `syncx`, `rollup`, `auth` import no
`net/http`. Nothing imports `api`. Do not edit another package's files; ask for what you need.

## Adding routes

A feature is one file in package `api` of its own, so two features never edit the same file. It registers itself from
`init()` and returns its routes given the built server. Ten lines:

```go
// server/internal/api/reports.go
package api

func init() {
	RegisterLimiter("report_user", func(*config.Config) ratelimit.Config { return ratelimit.Config{Capacity: 30, RefillPerSecond: 1.0 / 120} })
	RegisterFeature("reports", func(s *Server) []Route {
		return []Route{{Pattern: "POST /v1/reports", Who: Account, BodyCap: 16 << 10, Limits: []Limit{{"report_user", ByAccount}}, Handler: s.createReport}}
	})
}

func (s *Server) createReport(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())            // the signed-in account (Who: Account or Reviewer)
	var in struct{ ID string `json:"id"` }
	if err := ReadJSON(r, &in); err != nil { s.WriteError(w, r, err); return }
	// ... call report.Create(ctx, s.DB, s.Clock.Now(), acc.UserID, ...) which does its own s.DB.Tx ...
	WriteJSON(w, http.StatusCreated, map[string]any{"id": in.ID, "by": acc.UserID})
}
```

Your handler's logic goes in your own package (`internal/report`, `internal/syncx`, ...) with no HTTP in it; the handler in
`api` decodes, calls it, and encodes. Business logic that needs the clock, the store or the mailer takes them as arguments or
fields, filled from the `Server`.

### What a route declares

`Route{Pattern, Who, Limits, BodyCap, Page, Handler}`:

- `Pattern` is a Go 1.22 mux pattern, `"METHOD /path/{name}"`; read a name with `r.PathValue("name")`. A `GET` pattern also
  answers `HEAD`.
- `Who` is `Anyone`, `OptionalDevice`, `Device`, `Account` or `Reviewer`. The wrapper does the rest: `Device` and above
  answer 401 `invalid_token` for a missing or unknown bearer; `Account` answers 403 `not_signed_in` for an anonymous device;
  `Reviewer` answers 403 `forbidden` unless the account is on the allow-list (read on every call; the review account is never
  one). The device and account rows are read fresh on every request, so a sign-out or demotion is effective at once.
- `Limits` are named limiters keyed `ByIP`, `ByDevice`, `ByAccount` or `ByAll`, applied after authentication. Declare the
  limiter once with `RegisterLimiter(name, func(*config.Config) ratelimit.Config)`. The address limiter `req_ip` and the
  device limiter `req_device` always apply. Anything that must survive a restart (per-address sign-in counts, mail per hour,
  reports per day) is counted in SQL by your package, not in a limiter.
- `BodyCap` is the most bytes of body (16 KB when 0; 4 KB for a `Page`). Over it is 413 `too_large`, whether the length was
  declared or streamed. A JSON route also needs `Content-Type: application/json` on a POST with a body (415 otherwise).
- `Page: true` marks an HTML page or form: the body may be a form (`r.ParseForm()`), the content type is not checked, and
  the pipeline adds the page security headers (CSP, frame, permissions, `noindex` under `/signin`, `/account/`, `/review`).
  Pages never send CORS headers. Render with `web.Render`.
- `Multipart: true` marks a `multipart/form-data` body (only the photo upload, E29): any other content type is 415. Read it
  with `r.MultipartReader()`, part by part, so nothing is held in memory or on disk that the handler did not ask for.
- `ReadTime` gives a route with an exact path (no `{name}`) longer than the 10 seconds a body may take to arrive; its handler
  deadline and write deadline grow by as much. Only the photo upload has one (120 s).

A `GET` or `HEAD` route must not change state (S-37 walks the table and compares a checksum of every table). The only write
allowed is `devices.last_seen_day`, and it is written by the wrapper, not by you.

## What a handler can use

| Need | Use |
|---|---|
| The calling device | `dev, ok := DeviceFrom(r.Context())` (`accounts.Device`: `ID`, `UserID`, `Platform`, ...) |
| The account | `acc, ok := AccountFrom(r.Context())` (`accounts.Account`: `UserID`, `Email`, `SyncID`, `Sandbox`, `Muted`) |
| The request id, the client address key | `RequestID(ctx)`, `ClientKey(ctx)` (the key is never logged) |
| The store | `s.DB.R` to read (query-only pool); `s.DB.Tx(ctx, func(tx *sql.Tx) error {...})` to write. One `Tx` per state-changing operation. Inside the function use `tx` only: a call on `s.DB.W` there waits for the transaction you are in and never returns. A read that fails must return an error, never an empty list (S-40). |
| Register your read queries | `store.RegisterQuery("report.list", "SELECT ...")` from `init()`; a test prepares every registered query against the new schema after each migration |
| The clock | `s.Clock.Now()` (a `clock.Clock`; tests use `clock.Fake`) |
| A limiter by hand | `s.Allow("name", key) (ok, retryAfterS)`, then `s.WriteError(w, r, RateLimited(retryAfterS))` |
| The secret | `s.Secret` (32 bytes, for HMACs; never log it) |
| Tokens and hashes | `tokens.New(n)`, `tokens.HashOf(token, n)`, `tokens.MAC(secret, parts...)` |
| Mail | `s.Mail.Send(ctx, mail.Message{...})` in the request when a failure must be reported (sign-in), `s.MailQueue().Enqueue(msg)` after writing the answer when timing must not show whether an address matched (web forms). Call `s.Auth.CheckMailCeiling(ctx)` first and write `auth.LogMailTx(tx, kind, now)` in your transaction. Messages: `mail.Deletion(to, link, code)`, `mail.SignIn(to, link)`; add new texts to `core/text/en-GB.json` (`mail.*` keys) and regenerate. |
| Sign-in helpers for the privacy feature | `auth.ForgetEmailTx(tx, email)` (delete every login row for an address), `auth.BlockEmailTx(tx, secret, email, now)` (a deleted muted account), `accounts.SignOutTx(tx, deviceID, now)` |
| A page | `web.Render(w, status, web.Page{Title, Paragraphs, Form})`; every word from `webtext.Get("page.x.y")` |
| The reviewer test | `s.IsReviewer(account)` |

### Errors

Every failure goes through `s.WriteError(w, r, err)`. Return or build an `*api.Error`:

```go
BadRequest("position.lat", "lat must be a number")          // 400 bad_request, field
Invalid("position.lat", "out_of_range", "Out of range.")    // 422 invalid, field and reason
NotFound()                                                   // 404 (also for someone else's id)
RateLimited(secs)                                            // 429 with Retry-After
Errf(http.StatusConflict, CodeIDConflict, "Different content for this id.")   // any other code of api.md section 2
```

Anything that is not an `*Error` is logged with the request id and answered as 500 `internal` with no detail. A body over the
cap (`*http.MaxBytesError`) is 413. Every code you emit must be in `core/fixtures/auth/error-codes.json` with the same status;
`TestErrors_OneShape` checks the ones in `ErrCodes()`, so add a new constant to `errors.go` and to that list through a request
(the file is the frame's; ask for the line).

`ReadJSON(r, &v)` decodes one JSON value, ignores unknown fields, refuses trailing data, and returns an `*Error`. Use pointer
fields (`*string`) where "missing" and "empty" differ.

### Logs

One JSON line per request: `ts`, `req`, `method`, `path` (never the query), `status`, `ms`, `bytes`, `dev`, `err`. Never put a
token, link, code, cookie, address, body or query string in a log call: `s.Log().Warn("...", "req", RequestID(ctx), ...)`.
`TestLogs_NoSecrets` greps a whole session.

### Pruning, jobs, commands

- A daily clean-up step: `RegisterPrune("reports", func(ctx context.Context, s *Server) error {...})` from `init()`; it runs
  with the sign-in steps at `PRUNE_HOUR`, 60 seconds after start, and on `rocks-server prune`. Each step does its own `Tx`.
- The review notice (`internal/notice`, design 8.6): `Server.RunReviewNotice` checks once a minute of the injected clock
  (started by `Run` beside the prune and the hourly jobs, stopped by the same context); `Server.ReviewNotice` is one check,
  for tests. What it counts is `review.CountQueue` and `suggestions.CountWaiting`, the queue's and the list's own rules.
- A command (`export-corrections`, `backup`): add `server/cmd/rocks-server/commands_<name>.go` with an `init()` that sets
  `commands["name"] = func(ctx, cfg, args, env, stdout, stderr) int`. (`cmd/` belongs to the frame: ask for the file.)
- Migrations: do not add or change one. Schema changes are requests to the frame.

## Tests

- Server tests are Go: `go test -race ./...` (`CGO_ENABLED=1` for the race run only; the binary builds with `CGO_ENABLED=0`).
- Each test is a `t.Run("SV-AREA-nn title [REQ-nn]", ...)` with a literal title: the first word is the id, the last words are
  the requirement tags (`scripts/app/check-matrix.mjs` greps for them). No skips, no fixed sleeps, time from the fake clock.
- Put tests of `api` in package `api_test` (`testutil` imports `api`):

```go
h := testutil.New(t)                         // temp database, fake clock, fake mailer, captured log; Unlimited() switches limits off
d := h.NewDevice()                           // a registered device {ID, Token}
h.SignIn(d, "alice@example.org")             // ask, read the mail, open the link: d is now signed in
r := h.Do("POST", "/v1/reports", d.Token, report)   // through the whole pipeline, no socket
// r.Status, r.JSON(), r.Header, r.Raw
h.Clock.Advance(16 * time.Minute)            // expiry and age rules
h.Checksum(nil)                              // a hash of every row: show that a request changed nothing
h.Restart()                                  // a new server over the same database: what lives in memory starts empty
```

  Options: `testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": "..."})`, `WithHooks`, `WithMailer`, `Unlimited()`.
- Shared fixtures: `fixtures.JSON(t, "reports/valid/minimal.json", &v)` (`testutil/fixtures`).
- Test routes: a test file may call `RegisterFeature` from `init()` to add routes that only the test binary has.
- Ports: servers only on 7400 to 7499. `smtpsink.ListenInRange()` finds a free one. Most tests need no socket at all.

## Starting the server locally

```
cd server
ROCKS_ENV=development STATE_DIR=/tmp/ir-state MAIL_OUTBOX_DIR=/tmp/ir-state/outbox LISTEN=127.0.0.1:7455 \
  go run ./cmd/rocks-server serve
curl -s http://127.0.0.1:7455/v1/health
```

In development the server listens on `127.0.0.1:7411` unless `LISTEN` is set (the project's port range; production defaults to
`127.0.0.1:8480`), the public address defaults to the listen address, and mail is written as JSON files to `MAIL_OUTBOX_DIR`
(the sign-in link is in the `text` field). With neither `SMTP_ADDR` nor `MAIL_OUTBOX_DIR` the log mailer drops mail and logs
only its kind. `rocks-server check-config` prints the settings with secrets hidden; `rocks-server migrate --dry-run` lists the
pending migrations. Ports used by the app's own test harness come from `node scripts/app/ports.mjs`.
