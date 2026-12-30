# Interesting Rocks server

A small Go server (module `interestingrocks`, standard library plus `modernc.org/sqlite`, `golang.org/x/image` and
`golang.org/x/text`, no C compiler needed) for
the app's accounts, sign-in by emailed link, reports and their review, sync of visited places and the wishlist, the
community status, data-source suggestions, download and deletion of a person's data, the privacy notice, and the
place data files. The wire contract is `docs/app/api.md`; the design is `docs/app/design/server.md`; how a feature
package plugs in is `internal/README.md`.

## Run it locally

```
cd server
ROCKS_ENV=development STATE_DIR=/tmp/ir-state MAIL_OUTBOX_DIR=/tmp/ir-state/outbox LISTEN=127.0.0.1:7455 \
  OWNER_NAME="Your Name" OWNER_CONTACT_EMAIL=you@example.org \
  go run ./cmd/rocks-server serve
curl -s http://127.0.0.1:7455/v1/health
```

- In development the server listens on `127.0.0.1:7411` unless `LISTEN` is set (this project's port range is 7400 to
  7499 on a shared machine), and `PUBLIC_URL` defaults to `http://` plus the listen address.
- With `MAIL_OUTBOX_DIR` each mail is written as a JSON file there (the sign-in link and the deletion code are in the
  `text` field). With neither `SMTP_ADDR` nor `MAIL_OUTBOX_DIR` mail is dropped and only its kind is logged.
- Put data files in `$STATE_DIR/data` (or `DATA_DIR`) to serve them at `/data/`; `manifest.json` there also gives
  `/v1/health` its `dataVersion`.
- Pages: `/privacy`, `/account/delete`, `/signin?t=...`, `/review/...`, and with `PLACE_PAGES_DB` naming an unpacked places
  database (`build/app-data/data/raw/places-*.db` after a data build) `/place/<id>` and its picture. Their fonts, badges
  and logos are the website's files, so put the built site on the same address to see them as people do.

Commands of `rocks-server`:

| Command | What it does |
|---|---|
| `serve` | Runs the server (the unit's command). Applies pending migrations at start, after copying the database to `$STATE_DIR/backups/pre-migrate-<n>.db`. Runs the daily clean-up 60 seconds after start and then at `PRUNE_HOUR`. |
| `check-config` | Prints the resolved settings with secrets as `<set>`; exits 1 on any refusal. |
| `migrate [--dry-run]` | Applies (or lists) pending migrations. |
| `prune` | Runs the daily clean-up once (retention table of the design, section 3.4). |
| `backup [--to DIR]` | Writes a checked, gzipped `VACUUM INTO` copy, `rocks-<yyyymmdd>.db.gz` (mode 0600), to `$STATE_DIR/backups` or DIR and keeps the newest `BACKUP_KEEP`. The backup timer runs it daily. |
| `corrections-current [--site URL]` | Prints every accepted correction that belongs on the map, as `scripts/layers/apply-corrections.mjs` reads them; changes nothing. The daily update runs it. |
| `corrections-published < {"ids":[...]}` | Records which corrections the map now live holds; the app thanks their senders. |
| `version` | Prints the version. |

## Tests

```
cd server
gofmt -l . && go vet ./... && CGO_ENABLED=1 go test -race ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /dev/null ./cmd/rocks-server
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o /dev/null ./cmd/rocks-server
```

Tests use a temporary database, a fake clock and a fake mailer, and open no socket except the SMTP tests' local
sink. `deploy/deploy_test.go` runs `deploy.sh --dry-run` with stub `ssh`, `scp`, `go`, `systemctl` and `sudo` that
fail the test if they are called, and checks the units with `systemd-analyze verify` and `shellcheck` when installed.
The server's copies of the words it shows are generated: `node scripts/app/gen-server-text.mjs` (the catalogue's
`mail.*` and `page.*` keys) and `node scripts/app/gen-server-privacy.mjs` (the privacy notice); a test fails when
either copy is stale.

## Settings

Environment variables only. Lists are comma separated; switches are `1` or empty. `deploy/server.env.example` lists
every one with a comment, and a test checks it against what the server reads.

| Name | Default | Notes |
|---|---|---|
| `ROCKS_ENV` | `production` | `production`, `development` or `test`. |
| `LISTEN` | `127.0.0.1:8480` (development and test: `127.0.0.1:7411`) | Refused when not loopback unless `ALLOW_PUBLIC_LISTEN=1`. |
| `ALLOW_PUBLIC_LISTEN` | empty | |
| `PUBLIC_URL` | required in production, `https` | Base of every emailed link; its host is the App Links host. Development and test: `http://` plus `LISTEN`. |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | Addresses or CIDRs whose `X-Forwarded-For` and `X-Forwarded-Proto` are believed. |
| `STATE_DIR` | `/var/lib/interesting-rocks` | Must be writable. |
| `DB_PATH` | `$STATE_DIR/rocks.db` | |
| `DATA_DIR` | `$STATE_DIR/data` | Served at `/data/`. |
| `EXPORT_DIR` | `$STATE_DIR/exports` | Exported corrections. |
| `SECRET_FILE` | `$STATE_DIR/secret.key` | 32 random bytes, made with mode 0600 if missing. Losing it invalidates deletion codes and review sessions. |
| `BACKUP_KEEP` | `14` | Daily backups kept. |
| `PRUNE_HOUR` | `3` | Hour of the daily clean-up, server local time. |
| `OWNER_NAME`, `OWNER_CONTACT_EMAIL` | required in production | Shown on the privacy notice. |
| `SMTP_ADDR` | empty | `host:port`. Empty: the file or log mailer (production: no mail; sign-in answers `mail_failed`). |
| `SMTP_TLS` | `starttls` (`none` for a loopback `SMTP_ADDR`) | `starttls`, `tls`, `none` (loopback only). |
| `SMTP_USER` | empty | Authentication is only attempted over TLS. |
| `SMTP_PASSWORD_FILE` | empty | A path, or a bare name read from `$CREDENTIALS_DIRECTORY` (systemd `LoadCredential`). |
| `MAIL_FROM` | required with `SMTP_ADDR` | `Name <address>`. |
| `MAIL_OUTBOX_DIR` | empty | Development: mail as JSON files. Refused in production. |
| `MAIL_PROVIDER` | empty | The mail provider's name as the privacy notice shows it (`{mailer}`). Empty: the notice shows `[MAIL_PROVIDER]` and `check-config` warns. |
| `RATE_MAIL_PER_HOUR` | `300` | All mail together. |
| `RATE_MAIL_SIGNIN_SHARE` | `80` | The percentage of that ceiling sign-in mail may use, so deletion and review mail always have room (decisions.md I-19). |
| `REVIEWER_EMAILS` | empty | Allow-list of reviewers. Empty: nobody can review. Like every setting it is read at start: after a change, `systemctl restart interesting-rocks` (a SIGHUP is logged and ignored). |
| `REVIEW_NOTICE_MINUTES` | `60` | Review notices: an email to every reviewer when something new waits for review, at most once in this many minutes and never when nothing new has come in (counts only; design 8.6, decisions.md I-40). `0`: off. 1 to 59 is refused. A start-up warning when on with no reviewer or no way to send mail. |
| `REVIEW_EMAIL` | empty | The app-store reviewer's address: ends `@review.invalid`, local part at least 20 characters, not a reviewer. |
| `APP_ID` | `io.github.edwh.interestingrocks` | Android application id for App Links. |
| `ASSETLINKS_FINGERPRINTS` | empty | Release certificate SHA-256 fingerprints. Empty: `/.well-known/assetlinks.json` is 404. |
| `ASSETLINKS_DEBUG_FINGERPRINT` | empty | Adds `<APP_ID>.dev`. |
| `APPLE_TEAM_ID` | empty | The Apple team's id; with `APP_ID` it names the iPhone app in `/.well-known/apple-app-site-association`, so that the emailed sign-in link opens the app. Empty: that path is 404. |
| `CORS_ORIGINS` | `https://localhost,capacitor://localhost,http://localhost` | WebView origins for `/v1`. |
| `MIN_APP_VERSION` | empty | Older apps get 426 on `/v1` (except health and me). |
| `MAX_INFLIGHT` | `32` | Requests at once, downloads not counted. |
| `MAX_DOWNLOADS` | `16` | Data downloads at once; each may take 10 minutes and must average 8 KB a second. |
| `MIN_FREE_MB` | `1024` | Free space to keep on the disk of `STATE_DIR`; below it nothing more is stored for anyone. |
| `STATUS_PUBLISH` | `nightly` | When reports change the public status of places: `nightly` or `now`. |
| `ALERT_EMAILS` | the reviewers | Who is emailed when storage fills up. `rocks-server storage --test-email` sends a test. |
| `RATE_DEVICES_PER_HOUR` | `1000` | Device registrations, all together. |
| `LOG_LEVEL` | `info` | |
| `ROCKS_TEST_CLOCK_FILE` | empty | Test only; refused otherwise. |
| `PLACE_PAGES_DB` | empty | The app's places database, unpacked, as a full path: `/place/<id>` is then a page for that place (design section 17). Empty: 404. |
| `ROCKS_TEST_UNLIMITED` | empty | `1` switches every rate limit off, for the browser tests (each test is a new install from one address). Test only; refused otherwise. |
| `PHOTOS_ENABLED` | empty | `1` switches photos from people on (`docs/app/design/photos.md`, api.md 18). Empty: the photo routes are 404, `/v1/me` names no feature and `PHOTO_DIR` is not touched. |
| `PHOTO_DIR` | `$STATE_DIR/photos` | The photo copies (`files/`) and uploads in progress (`tmp/`). Must be writable when photos are on. Not in the database backup. |
| `PHOTO_BUDGET_MB` | `2000` | All copies plus 176 MB of room (sixteen uploads being received and their copies) must stay under it; else uploads are 503 `photos_full`. |
| `PHOTO_MIN_FREE_MB` | `2048` | Free space the photo file system must keep; else uploads are 503 `photos_full`. |
| `PHOTO_AGREEMENT` | `1` | The photo agreement in force; raise it when the rules or licence words change. |
| `MAX_PHOTO_UPLOADS` | `2` | Uploads being made into copies and stored at once. Receiving is apart from it: up to 8 at once, one per account, each ended when its body stalls for 15 s. Decoding is one at a time regardless. |
| `PLACES_ENABLED` | empty | `1` switches new places proposed by people on (`docs/app/design/new-places.md`, api.md 19). Empty: their routes and review are 404 and `/v1/me` does not name `places`. |
| `PLACE_AGREEMENT` | `2` | The place agreement in force; raise it when the rules for places or the licence words change. Version 2 says the note is published with the place. |
| `PLACE_AGREEMENT_MIN` | `1` | The oldest place agreement still taken, for phones on an older app, which can only show the rules they were built with. From 1 to `PLACE_AGREEMENT`. |
| `COMMENTS_ENABLED` | empty | `1` switches comments on a place on (`docs/app/design/comments.md`, api.md 20). Empty: their routes and review are 404 and `/v1/me` does not name `comments`. |
| `COMMENT_AGREEMENT` | `1` | The comment agreement in force; raise it when the rules for comments or the licence words change. |
| `GOMEMLIMIT`, `GOMAXPROCS` | set in the unit (`256MiB`, `1`) | Go runtime. |

### Privacy notice

`/privacy` renders `core/text/privacy.en-GB.md` with `{owner}` from `OWNER_NAME`, `{contact}` from
`OWNER_CONTACT_EMAIL`, `{mailer}` from `MAIL_PROVIDER`, `{delete_url}` from `PUBLIC_URL` + `/account/delete` and
`{log_days}` as 14. An unset value shows as a plain marker in square brackets (`[OWNER_NAME]`).

## Data the server keeps, and for how long

Design section 10.1 has the table. In short: the email address and the account's devices, reports, sync rows and
suggestions until the account is deleted; sign-in requests until 24 hours after they expire; withdrawn reports for 30
days; logs and backups for 14 days. Deleting an account (in the app with an emailed code, or at `/account/delete`
with an emailed link) removes all of it at once in one transaction; corrections already accepted for the public map,
and accepted or done suggestions, stay with nothing linking them to the person. The database overwrites deleted
content (`secure_delete`) and the daily clean-up empties the write-ahead log, so the deleted rows are not left readable
in the files; the copies made before a migration (`backups/pre-migrate-<n>.db`) are removed after 30 days.

## Deploy by hand

See `deploy/README.md`: the service user and folders, mail (SPF, DKIM, DMARC), the proxy and certificate, the
hardened unit, `check-config`, the health check, the data files, log retention, backups with an offsite copy, and
restore. `deploy/deploy.sh --dry-run --host user@host` prints every step without running any.

## Not finished

- Nothing here has run on a real machine, with real SMTP or behind a real proxy (see `docs/app/design/server.md`,
  "As built").
