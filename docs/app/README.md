# Interesting Rocks app: build, test, run

The phone app (Nuxt 4 inside Capacitor 8, Android), the shared rules it is built on, its data build and its
server. The design is in `design/` and the requirements in `requirements.md`; `handover.md` says where the
build stands.

| Folder | What it is |
|---|---|
| `core/` | framework-free TypeScript shared by the app and the scripts (filters, geo, text, data rules, ports) |
| `core/text/en-GB.json` | every word on screen, extracted from `design/ux.md` |
| `core/fixtures/` | the small fixture repositories v1 and v2 and the golden files the tests share |
| `mobile/` | the Nuxt app, the Android project (`mobile/android/`) and the two native plugins (`mobile/plugins/ir-alerts`, `mobile/plugins/ir-data`) |
| `scripts/app/` | the data build (`build-app-db.mjs`), the text, token, licence, port and matrix checks, the emulator script |
| `server/` | the Go server (`cmd/rocks-server`) and its deployment files (`server/deploy/`) |
| `scripts/layers/` | `apply-corrections.mjs`, which merges the server's exported corrections into the website's overrides |

## What you need

Node 22.21.1 (the data build uses `node:sqlite` and type stripping), Go (any version: `GOTOOLCHAIN=auto` fetches
the one `server/go.mod` asks for), gcc for Go's race detector, and for Android a JDK 21 and the Android SDK
with platform 36 at `$HOME/Android/Sdk` (or set `ANDROID_HOME`).

```
make install   # npm ci in core/ and mobile/ from the committed lockfiles, go mod download, then make hooks
make hooks     # only the git hooks: they refuse a commit or push that would add the Milestone Society's data
```

The repository is public and the Society's data is used by permission, never committed; the hooks
(`scripts/app/society-guard.mjs`) are the check. Switch them on in every clone (worktrees share the setting).

Never `npm install`: the lockfiles are the pins (`design/architecture.md` 11.1).

## The make targets

| Target | What it does |
|---|---|
| `make verify` | every part in order, stopping at the first failure, then a summary: core, data, server, mobile, e2e, android |
| `make verify-core` | `core/`: both typecheck programs (source with no platform types; tests), a check that the source loads no `@types` package, Vitest |
| `make verify-data` | the data build tests (`make data-check`), every other `scripts/app/*.test.mjs`, the corrections round trip's `scripts/layers/test/*.test.mjs`, `extract-text --check`, `gen-tokens --check`, `lint-text`, `check-licences`, `check-matrix`, then `make data` and `make data-verify` |
| `make verify-server` | the server's generated copies of the words and the privacy notice (`gen-server-text --check`, `gen-server-privacy --check`), `gofmt`, `go vet`, `go build`, the sizing budgets of `design/server.md` 15 (without `-race`, numbers printed), then `go test -race` in `server/` |
| `make verify-mobile` | `nuxt prepare`, `vue-tsc`, Vitest, `nuxt generate` (with the real snapshot), the licence check of what the build ships |
| `make verify-e2e` | Playwright in headless Chromium; its global set-up builds fixture data v1, the e2e site and the Go server, and starts them on the ports of `scripts/app/ports.mjs` |
| `make verify-android` | the JVM tests of both plugins (`:ir-alerts:testDebugUnitTest`, `:ir-data:testDebugUnitTest`), then `assembleDebug` |
| `make apk` | `make data`, then `nuxt generate`, `cap sync android` and `assembleDebug`; prints the APK's path |
| `make verify-emulator` | `scripts/app/emulator/run-all.mjs`: checks what the debug APK holds (`check-apk.mjs`), boots the project's own emulator `places-e2e` (serial `emulator-5580`) headless, and runs the scenarios in `scripts/app/emulator/` (`em-start`: first start with the network off; `em-restart`: a second start installs nothing; `em-geo`: an injected position; `em-marks`: a visited place survives force-stop; `em-back`: the back button; `em-card`: a place card). Each prints PASSED or FAILED. Screenshots and `measurements.txt` go to `build/emulator/`. It stops the emulator if it started it. `make verify-emulator-smoke` is the one-screen smoke test |
| `make check-matrix` | how many tests carry each `[REQ-nn]` tag, by level; fails if a requirement built so far (REQ-01 to REQ-15) has none |
| `make data` | builds the real places into `mobile/public/data/snapshot/` and copies the overview map to `mobile/public/basemap/overview.pmtiles` |
| `make data-fixture` | builds fixtures v1 and v2 into `build/fixture-data/v1` and `v2` |
| `make data-check` / `make data-verify` | the data build's own tests and checks / re-checks what `make data` built |
| `make sync-version` | copies `VERSION` into the server's embedded copy |
| `make clean` | removes build output (not `node_modules`) |

A part that cannot run here (no SDK, no Go, no Playwright Chromium, no `node_modules`) prints
`SKIPPED (not a pass): <reason>` and the summary says so. `STRICT=1 make verify` turns every skip into a
failure, as CI does. `make help` lists the targets.

## Running each part

- **The app in a browser**: `make data` once, then `cd mobile && npx nuxt dev --port 7410`. Ports for anything
  this project starts stay inside 7400 to 7499 (`node scripts/app/ports.mjs --env` prints the set).
- **Unit tests alone**: `cd core && npx vitest run`, `cd mobile && npx vitest run`, `node --test "scripts/app/*.test.mjs"`
  (quote the glob: Node 22 does not take a folder).
- **Browser tests alone**: `cd mobile && DISPLAY= npx playwright test`. `DISPLAY` must be empty or headless
  Chromium hangs on a machine whose `DISPLAY` names an X server.
- **The server**: see the next section.
- **Android**: Gradle always with `--no-daemon` (`cd mobile/android && ./gradlew --no-daemon <task>`).

## The server on this machine

The server (`server/`, Go, design `design/server.md`, contract `api.md`) runs with the **file mailer**: every mail is
written as a JSON file instead of being sent, so sign-in, review and deletion can be tried with no mail account.

```
cd server
ROCKS_ENV=development STATE_DIR=../build/server-state MAIL_OUTBOX_DIR=../build/server-state/outbox \
  LISTEN=127.0.0.1:7455 OWNER_NAME="Your Name" OWNER_CONTACT_EMAIL=you@example.org \
  REVIEWER_EMAILS=you@example.org go run ./cmd/rocks-server serve
curl -s http://127.0.0.1:7455/v1/health
```

- `serve` makes `STATE_DIR` (database `rocks.db`, `secret.key`, `data/`, `exports/`, `backups/`) and migrates the
  database. Keep `LISTEN` inside 7400 to 7499 on this shared machine.
- Sign in from the app or by hand: `POST /v1/devices` gives a device token; `POST /v1/auth/start` with
  `{"email": ...}` writes a mail into `MAIL_OUTBOX_DIR`; its `text` holds the link `/signin?t=...`. Open it in a
  browser and press the button. The review pages are at `/review` (sign in there with an address in
  `REVIEWER_EMAILS`); deletion without the app at `/account/delete`; the privacy notice at `/privacy`.
- Data files placed in `STATE_DIR/data` (a `manifest.json` and the files it names) are served at `/data/`.
- `go run ./cmd/rocks-server check-config` prints every setting as the server resolves it (secrets as `<set>`) and
  the warnings; `prune`, `backup`, `migrate --dry-run`, `corrections-current`, `corrections-published` and `version` are the other commands.

Every setting is an environment variable. `server/README.md` has the table with each default and
`server/deploy/server.env.example` the same list with a comment each (a test checks that file against what the
server reads):

| Setting | What it is |
|---|---|
| `ROCKS_ENV` | `production` (default), `development` or `test` |
| `LISTEN`, `ALLOW_PUBLIC_LISTEN` | the address to listen on (loopback unless allowed) |
| `PUBLIC_URL` | the base of every emailed link and the App Links host (https in production) |
| `TRUSTED_PROXIES` | proxies whose `X-Forwarded-For` and `X-Forwarded-Proto` are believed |
| `STATE_DIR`, `DB_PATH`, `DATA_DIR`, `EXPORT_DIR`, `SECRET_FILE` | where the state lives |
| `BACKUP_KEEP`, `PRUNE_HOUR` | daily backups kept; the hour of the daily clean-up |
| `OWNER_NAME`, `OWNER_CONTACT_EMAIL`, `MAIL_PROVIDER` | who runs it and who sends the mail, as the privacy notice shows them |
| `SMTP_ADDR`, `SMTP_TLS`, `SMTP_USER`, `SMTP_PASSWORD_FILE`, `MAIL_FROM` | real mail |
| `MAIL_OUTBOX_DIR` | the file mailer (refused in production) |
| `RATE_MAIL_PER_HOUR`, `RATE_MAIL_SIGNIN_SHARE` | the hourly mail ceiling, and the share of it sign-in mail may use (decisions.md I-19) |
| `RATE_DEVICES_PER_HOUR`, `MAX_INFLIGHT`, `MAX_DOWNLOADS` | registrations an hour; requests and downloads at once |
| `REVIEWER_EMAILS`, `REVIEW_EMAIL` | the reviewers' allow-list; the app-store reviewer's address |
| `REVIEW_NOTICE_MINUTES` | the email to the reviewers when something new waits for review: at most once in this many minutes (60; 0 is off; under 60 refused) (decisions.md I-40) |
| `APP_ID`, `ASSETLINKS_FINGERPRINTS`, `ASSETLINKS_DEBUG_FINGERPRINT` | Android App Links |
| `APPLE_TEAM_ID` | the iPhone and iPad app's claim on the sign-in link (`/.well-known/apple-app-site-association`) |
| `CORS_ORIGINS`, `MIN_APP_VERSION` | the WebView origins; the oldest app version served |
| `LOG_LEVEL`, `ROCKS_TEST_CLOCK_FILE` | logging; a clock file for browser tests (test only) |

Settings are read once, at start: after a change, restart the server (a SIGHUP is logged and ignored).

**Deploying by hand** is described step by step in `server/deploy/README.md`; nothing in the repository deploys
by itself. In short, for one small Linux machine with systemd: (1) make the `rocks` user and
`/etc/interesting-rocks/server.env` (mode 0600) from `server.env.example`, with at least `PUBLIC_URL`, `OWNER_NAME`,
`OWNER_CONTACT_EMAIL`, `MAIL_PROVIDER`, the SMTP settings and `REVIEWER_EMAILS`; (2) set up the sending domain (SPF,
DKIM, DMARC) and put the SMTP password where the unit's `LoadCredential` reads it; (3) put nginx or Caddy in front
with TLS (`nginx.conf.example` or `Caddyfile.example`); then (4) `server/deploy/deploy.sh --dry-run --host
you@host` to read what it will do, and `server/deploy/deploy.sh --host you@host` to copy the binary, the units
(`interesting-rocks.service`, `rocks-backup.service` and `.timer`) and the data files, run `check-config` as the
service user, restart, check `/v1/health` and roll back on failure. Logs are kept 14 days; backups go to
`/var/lib/interesting-rocks/backups` daily, and the deploy README says how to copy them off the machine and restore.

## The APK and a phone

`make apk` leaves the debug APK at

```
mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Its id is `io.github.edwh.interestingrocks.dev`, so it installs beside a later store build. To put it on a phone,
turn on USB debugging (Settings, About phone, tap Build number seven times, then Developer options, USB
debugging), plug the phone in and run

```
adb devices                                                         # the phone must be listed as "device"
adb -s <serial> install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

The app carries its places and the overview map inside it and needs no connection. For the project's emulator use
`scripts/app/emulator.sh` (`boot`, `install`, `launch`, `screenshot FILE`, `geo LAT LON`, `stop`, `smoke`); it
only ever talks to `emulator-5580`.

## Rebuilding the data

The places come from the website's `data/layers.json` and `data/layers/*.json`.

1. After the layers change, `make data` builds the database, the points file and the manifest (about 8 s) into
   `mobile/public/data/snapshot/` (not committed), then `make data-verify`.
2. `make data-check` must still pass. `build-real.test.mjs` holds the counts to `scripts/app/baseline.json`; when a
   new fetch is published on purpose, rewrite it with
   `node --disable-warning=ExperimentalWarning scripts/app/build-app-db.mjs --write-baseline` and commit it.
   When the same fetch date is rebuilt (for example after approved corrections), raise the integer in
   `scripts/app/data-revision.txt` by hand so phones see the data as newer (`design/data.md` 4).
3. `make apk` (or `make verify`) puts the new snapshot into the app.

The fixtures (`core/fixtures/places/v1` and `v2`) change only through `scripts/app/lib/pick-fixture.mjs` and
`make-v2.mjs`. The overview map is committed and pinned; `scripts/app/basemap/README.md` says how to rebuild it.

## CI

`.circleci/config.yml` builds the iPhone and iPad app and nothing else, and only when asked (`docs/app/ios-release.md`);
a push runs nothing. Every check of the code is `make verify` on the build machine: the owner's rule since 10 December
2026 ("Android should be testable locally, don't need that. CI is only for IOS test and build.").
