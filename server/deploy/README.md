# Deploying the Interesting Rocks server by hand

Nothing in this repository deploys anything by itself. These are the steps, in order, for one small Linux machine
with systemd (sizing target: one old core and under 1 GB of memory in total; the server uses about 40 MB resident
plus up to 40 MB of SQLite cache, capped by the unit at 400 MB). `deploy.sh` does steps 4, 7 and 9 once steps 1 to
3 are done; `deploy.sh --dry-run` prints every command without running any.

Files here:

| File | What it is |
|---|---|
| `interesting-rocks.service` | The server's systemd unit, hardened (no new privileges, read-only system, private /tmp and devices, system-call filter, no capabilities, only the state folder writable). |
| `rocks-backup.service`, `rocks-backup.timer` | Runs `rocks-server backup` daily at 02:30 as the service user, without network. |
| `server.env.example` | Every setting, with no values and a comment each. Installed as `/etc/interesting-rocks/server.env`. |
| `nginx.conf.example`, `Caddyfile.example` | The proxy in front, with TLS. Use one. |
| `deploy.sh` | Copies the binary, units and data files over ssh, checks the settings, restarts, checks health, rolls back on failure. |

## 1. User and folders

```
sudo useradd --system --home-dir /var/lib/interesting-rocks --shell /usr/sbin/nologin rocks
sudo install -d -m 0750 -o root -g root /etc/interesting-rocks
sudo install -m 0600 -o root -g root server.env.example /etc/interesting-rocks/server.env
```

systemd makes `/var/lib/interesting-rocks` (mode 0750, owner `rocks`) on first start (`StateDirectory=`). The server
makes `data/`, `exports/` and `secret.key` (mode 0600) inside it; backups go to `backups/`.

Edit `/etc/interesting-rocks/server.env`. Production needs at least `PUBLIC_URL` (https), `OWNER_NAME` and
`OWNER_CONTACT_EMAIL`; see the comments for the rest.

## 2. Mail

Sign-in and deletion links are emailed, so mail must arrive and not be marked as spam:

- Use an authenticated relay (your mail provider's SMTP submission service), or send from a domain you control with
  SPF, DKIM and DMARC records for the sending domain. Set `SMTP_ADDR`, `SMTP_USER` and `MAIL_FROM`
  (`Name <address>` on that domain).
- Put the password in a root-only file and let systemd hand it to the service:
  ```
  sudo install -m 0600 -o root -g root /dev/stdin /etc/interesting-rocks/smtp-password   # type it, then Ctrl-D
  ```
  and set `SMTP_PASSWORD_FILE=smtp-password` (a bare name is read from `$CREDENTIALS_DIRECTORY`). If the relay needs
  no password, delete the `LoadCredential=` line from the unit.
- Name the mail provider on the privacy notice: it shows `[MAIL_PROVIDER]` until a setting for it exists (see
  `../README.md`, "Privacy notice").

## 3. Proxy and certificate

The server listens on `127.0.0.1:8480` and is reached through a proxy that holds the certificate:

- **Caddy**: copy `Caddyfile.example`, replace the host name; Caddy obtains the certificate. Run
  `caddy validate` (the log filter syntax changes between versions).
- **nginx**: copy `nginx.conf.example` into the folder nginx includes in its `http` block, replace the host name and
  certificate paths (for example from certbot), run `nginx -t`.

Both keep no client address and no query string in their logs (sign-in links travel in the query). The server trusts
`X-Forwarded-For` only from `TRUSTED_PROXIES` (default the loopback addresses).

**Photos** (`PHOTOS_ENABLED=1`). Both examples cap request bodies at 300 KB, which would refuse every photo upload,
so `POST /v1/photos` alone has its own cap of 9 MB (a photo of at most 8 MB and its form). The proxy must also let
that body take up to 120 seconds to arrive, the server's own limit for this route (other routes: 10 seconds): nginx
waits 120 s between two reads of it (`client_body_timeout`); Caddy sets no limit unless the global options set
`servers { timeouts { read_body } }`, which must then be at least 130s. The public photo files `/photos/...` and the
rules page `/rules` go to the server like every other path: nothing else is needed for them. Caddy applies every
`request_body` whose matcher fits a request, so the 300 KB one is written with a matcher that leaves `/v1/photos` out.
The Caddy example was parsed by Caddy 2.11.7 on 10 December 2026 (`caddy adapt --config Caddyfile --adapter
caddyfile`, which reads the file and loads nothing): it gives two body caps, 300 KB and 9 MB, each with its own
matcher. Neither example has been run in front of the server with photos: check a copy with `caddy validate --config
Caddyfile` or `nginx -t` before using it, and send one photo through it.

**The live proxy is changed by hand at release.** The proxy entry on the live machine is not this file and no deploy
step edits it. Before `PHOTOS_ENABLED=1` is set there, make the same change to that entry (the upload's 9 MB cap,
every other path left at its own, the 120 s body time), validate it, reload the proxy, and try one upload.

## 4. The unit

```
sudo install -m 0755 rocks-server /usr/local/bin/rocks-server
sudo install -m 0644 interesting-rocks.service rocks-backup.service rocks-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable interesting-rocks.service rocks-backup.timer
```

Build the binary on any machine with Go (no C compiler needed):

```
cd server
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags '-s -w' -o bin/rocks-server-linux-amd64 ./cmd/rocks-server
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags '-s -w' -o bin/rocks-server-linux-arm64 ./cmd/rocks-server
```

## 5. Check the settings, first start, health

```
sudo systemd-run --quiet --wait --pipe --collect -p User=rocks -p Group=rocks \
  -p EnvironmentFile=/etc/interesting-rocks/server.env -p StateDirectory=interesting-rocks \
  /usr/local/bin/rocks-server check-config
sudo systemctl start interesting-rocks rocks-backup.timer
journalctl -u interesting-rocks -n 50
curl -fsS http://127.0.0.1:8480/v1/health
curl -fsS https://rocks.example.org/v1/health        # through the proxy
```

`check-config` prints the resolved settings with secrets as `<set>` and exits 1 on any refusal. The first start
applies the database migrations. Warnings at start (no SMTP, no App Links fingerprints, no reviewers) say what is
switched off; they do not stop the server.

## 6. Logs: keep 14 days

The privacy notice says logs are kept 14 days. Make journald do so with a drop-in:

```
sudo install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\nMaxRetentionSec=14d\n' | sudo tee /etc/systemd/journald.conf.d/retention.conf
sudo systemctl restart systemd-journald
```

Rotate the proxy's log the same way (Caddy: `roll_keep 14` in the example; nginx: `rotate 14` with `daily` in
`/etc/logrotate.d/nginx`).

## 7. The data files

The app downloads the place data from `/data/`. From the data build's output folder (manifest.json and the files it
names):

```
deploy.sh --host you@rocks.example.org --binary bin/rocks-server-linux-amd64 --data ../build/app-data/data
```

copies every file the manifest names into `DATA_DIR`, checks sizes and SHA-256 against the manifest on the host, and
copies `manifest.json` last, so a phone never sees a manifest whose files are not there yet. Old versioned files can
be deleted by hand once no manifest names them.

**The places' pages** (`/place/<id>`, design server.md section 17). The server reads the same places database, unpacked
(about 85 MB on disk), from the path in `PLACE_PAGES_DB`. Add `--place-pages` to the command above and the script unpacks
the database it has just copied to `/var/lib/interesting-rocks/place-pages/places.db`, checks it against the manifest and
moves it into place; put `PLACE_PAGES_DB=/var/lib/interesting-rocks/place-pages/places.db` in `server.env` once (that
needs a restart). By hand on the host, for a file already in `DATA_DIR`:

```
sudo install -d -m 0750 -o rocks -g rocks /var/lib/interesting-rocks/place-pages
cd /var/lib/interesting-rocks/place-pages
sudo sh -c 'gunzip -c ../data/places-VERSION.db.gz > places.db.new'
sudo sha256sum places.db.new                     # must be db.sha256 of that version's manifest
sudo chown rocks:rocks places.db.new && sudo chmod 0640 places.db.new && sudo mv -f places.db.new places.db
```

Always move a new file over the old one, never write into it: the server keeps the old one open and takes up the new one
within ten seconds, with no restart. Use the data the website is built from, so that a page and the map agree.

## 8. Backups

`rocks-backup.timer` runs `rocks-server backup` every day at 02:30. It copies the database with SQLite's
`VACUUM INTO` (a consistent copy even while the server writes; never `cp` a database in WAL mode), checks the copy with
`PRAGMA quick_check`, gzips it to `/var/lib/interesting-rocks/backups/rocks-<yyyymmdd>.db.gz` (mode 0600) and keeps
the newest `BACKUP_KEEP` (default 14). Run one by hand with `sudo systemctl start rocks-backup.service`.

**Offsite copy.** Backups on the same disk do not survive the disk. Copy the newest file elsewhere daily, for example
from another machine:

```
rsync -a --delete you@rocks.example.org:/var/lib/interesting-rocks/backups/ /srv/backups/rocks/
```

Backups hold email addresses: keep the copy private and keep no more than 14 days of it (the privacy notice says
so).

**Restore.**

```
sudo systemctl stop interesting-rocks
gunzip -c rocks-20261208.db.gz | sudo -u rocks tee /var/lib/interesting-rocks/rocks.db > /dev/null
sudo rm -f /var/lib/interesting-rocks/rocks.db-wal /var/lib/interesting-rocks/rocks.db-shm
sudo systemctl start interesting-rocks
```

Phones that synced after the backup was taken hold newer cursors; the server answers them `cursor_mismatch` and
they resynchronise from the start.

**Photos** (only once `PHOTOS_ENABLED=1`). The database backup holds the photos' rows, not their files: the copies
in `PHOTO_DIR/files` (default `/var/lib/interesting-rocks/photos/files`) are written once and never changed, and are
not copied on the machine (the same disk, and they count against `PHOTO_BUDGET_MB`). For an offsite copy, if you want
one, mirror that folder nightly the same way:

```
rsync -a --delete you@rocks.example.org:/var/lib/interesting-rocks/photos/files/ /srv/backups/rocks-photos/
```

`--delete` matters: a photo removed by its author, refused or taken down must go from the copy too. Keep
`PHOTO_DIR` under `/var/lib/interesting-rocks` (the unit may only write there).

## 9. Later deploys

```
deploy.sh --dry-run --host you@rocks.example.org --binary bin/rocks-server-linux-amd64    # read what it will do
deploy.sh --host you@rocks.example.org --binary bin/rocks-server-linux-amd64
```

It keeps the running binary as `/usr/local/bin/rocks-server.prev`, installs the units if they changed, runs
`check-config` as the service user and stops there if it fails, restarts, and polls `/v1/health` for 20 seconds; if
the check fails it puts the previous binary back and restarts it. Without `--binary` it builds one for `--arch`
(amd64 or arm64). The remote user needs `sudo`.
