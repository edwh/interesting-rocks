#!/usr/bin/env bash
# Deploys the Interesting Rocks server to one machine over ssh (design server.md section 15).
#
#   deploy.sh [--dry-run] --host USER@HOST [--binary PATH] [--arch amd64|arm64] [--data DIR]
#             [--data-dir REMOTE_DIR] [--place-pages] [--health-url URL]
#
# Steps:
#   1. Check the arguments, this script (bash -n), the binary (or build it with CGO_ENABLED=0), and with --data
#      every file the manifest names against its size and SHA-256.
#   2. Copy the binary to /usr/local/bin/rocks-server.new, keep the current one as rocks-server.prev, move the new
#      one into place.
#   3. Install the unit, backup unit and timer if they changed; systemctl daemon-reload; enable them.
#   4. Run rocks-server check-config on the host as the service user; stop if it fails.
#   5. Restart the service and poll the health check for up to 20 seconds; if it fails, put rocks-server.prev
#      back, restart, and exit 1.
#   6. With --data: copy every file the manifest names, verify sizes and SHA-256 on the host, install them, then
#      install manifest.json last.
#   7. With --place-pages (and --data): unpack that places database on the host, check it against the manifest's
#      SHA-256, and move it over the file the pages of places are read from (PLACE_PAGES_DB). No restart is needed.
#
# --dry-run prints each step and each command prefixed "DRY RUN:" and runs no ssh, scp, systemctl, sudo or build;
# it still checks the arguments and the local files. The remote user needs sudo for install, systemctl and
# systemd-run. Nothing here sends mail.
set -euo pipefail

usage() {
	cat <<'EOF'
usage: deploy.sh [--dry-run] --host USER@HOST [--binary PATH] [--arch amd64|arm64] [--data DIR]
                 [--data-dir REMOTE_DIR] [--place-pages] [--health-url URL]
  --dry-run       print every step and command, run nothing remote and build nothing
  --host          the machine, as user@host (the user needs sudo there)
  --binary        a rocks-server built for the host; without it one is built with CGO_ENABLED=0
  --arch          the host's architecture for that build: amd64 (default) or arm64
  --data          a folder from the data build: manifest.json and the files it names
  --data-dir      DATA_DIR on the host (default /var/lib/interesting-rocks/data)
  --place-pages   with --data: also unpack its places database to
                  /var/lib/interesting-rocks/place-pages/places.db (set PLACE_PAGES_DB to it)
  --health-url    the health check, as seen on the host (default http://127.0.0.1:8480/v1/health)
EOF
}

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SERVER_DIR=$(dirname "$HERE")
DRY=0
HOST=""
BINARY=""
ARCH=amd64
DATA=""
DATA_DIR_REMOTE=/var/lib/interesting-rocks/data
PLACE_PAGES=0
PLACE_PAGES_DIR=/var/lib/interesting-rocks/place-pages
HEALTH_URL=http://127.0.0.1:8480/v1/health
STAGE=/tmp/interesting-rocks-deploy
UNITS=(interesting-rocks.service rocks-backup.service rocks-backup.timer)

refuse() {
	echo "deploy.sh: $*" >&2
	exit 2
}
fail() {
	echo "deploy.sh: $*" >&2
	exit 1
}
note() { echo "deploy.sh: $*"; }

value() {
	[[ $# -ge 2 && -n "$2" && "$2" != --* ]] || refuse "$1 needs a value (see --help)"
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--dry-run) DRY=1; shift ;;
	--host) value "$@"; HOST=$2; shift 2 ;;
	--binary) value "$@"; BINARY=$2; shift 2 ;;
	--arch) value "$@"; ARCH=$2; shift 2 ;;
	--data) value "$@"; DATA=$2; shift 2 ;;
	--data-dir) value "$@"; DATA_DIR_REMOTE=$2; shift 2 ;;
	--place-pages) PLACE_PAGES=1; shift ;;
	--health-url) value "$@"; HEALTH_URL=$2; shift 2 ;;
	-h | --help) usage; exit 0 ;;
	*) refuse "unknown option: $1 (see --help)" ;;
	esac
done

[[ -n $HOST ]] || refuse "--host USER@HOST is required (see --help)"
[[ $HOST =~ ^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || refuse "--host must be user@host: $HOST"
[[ $ARCH == amd64 || $ARCH == arm64 ]] || refuse "--arch must be amd64 or arm64"
[[ $DATA_DIR_REMOTE =~ ^/[A-Za-z0-9._/-]+$ ]] || refuse "--data-dir must be an absolute path of plain characters"
[[ $PLACE_PAGES == 0 || -n $DATA ]] || refuse "--place-pages needs --data (the places database is in it)"
[[ $HEALTH_URL =~ ^https?://[A-Za-z0-9.:-]+/[A-Za-z0-9._/-]*$ ]] || refuse "--health-url must be a plain http address"

# step announces a step; run runs (or, in a dry run, prints) a local command; remote runs one shell command on the
# host over ssh (or prints it).
step() {
	if [[ $DRY == 1 ]]; then echo "DRY RUN: step $*"; else note "step $*"; fi
}
run() {
	if [[ $DRY == 1 ]]; then
		echo "DRY RUN: $*"
	else
		"$@"
	fi
}
remote() {
	if [[ $DRY == 1 ]]; then
		echo "DRY RUN: ssh $HOST: $1"
	else
		ssh -o BatchMode=yes -- "$HOST" "$1"
	fi
}

name_ok() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$ ]]; }

# ---- 1. local checks ----
step "1: check the arguments, the script, the binary and the data"
bash -n "${BASH_SOURCE[0]}" || fail "this script does not parse"
if [[ -n $BINARY ]]; then
	[[ -f $BINARY && -x $BINARY ]] || fail "--binary $BINARY is not an executable file"
else
	BINARY="$SERVER_DIR/bin/rocks-server-linux-$ARCH"
	if [[ $DRY == 1 ]]; then
		echo "DRY RUN: (cd $SERVER_DIR && CGO_ENABLED=0 GOOS=linux GOARCH=$ARCH go build -trimpath -ldflags '-s -w' -o $BINARY ./cmd/rocks-server)"
	else
		(cd "$SERVER_DIR" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -trimpath -ldflags '-s -w' -o "$BINARY" ./cmd/rocks-server)
	fi
fi

DATA_FILES=()
DATA_SUMS=()
if [[ -n $DATA ]]; then
	[[ -f $DATA/manifest.json ]] || fail "--data $DATA has no manifest.json"
	command -v node >/dev/null || fail "node is needed to read the manifest"
	# Each top-level entry of the manifest with file, gzipBytes and gzipSha256 is a file to publish.
	listing=$(node -e '
		const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
		for (const v of Object.values(m)) {
			if (v && typeof v === "object" && !Array.isArray(v) && typeof v.file === "string" &&
			    Number.isInteger(v.gzipBytes) && /^[0-9a-f]{64}$/.test(String(v.gzipSha256))) {
				console.log(v.file + " " + v.gzipBytes + " " + v.gzipSha256);
			}
		}' "$DATA/manifest.json") || fail "manifest.json does not parse"
	[[ -n $listing ]] || fail "manifest.json names no files"
	while read -r file size sum; do
		if ! name_ok "$file" || [[ $file == manifest.json ]]; then
			fail "the manifest names a file with an unsafe name: $file"
		fi
		[[ -f $DATA/$file ]] || fail "$file is named in the manifest but not in $DATA"
		have_size=$(stat -c %s -- "$DATA/$file")
		[[ $have_size == "$size" ]] || fail "$file is $have_size bytes; the manifest says $size"
		have_sum=$(sha256sum -- "$DATA/$file" | cut -d' ' -f1)
		[[ $have_sum == "$sum" ]] || fail "$file does not match the manifest's SHA-256"
		DATA_FILES+=("$file")
		DATA_SUMS+=("$sum")
		note "checked $file ($size bytes)"
	done <<<"$listing"
	if [[ $PLACE_PAGES == 1 ]]; then
		read -r PLACES_FILE PLACES_SUM < <(node -e '
			const db = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).db ?? {};
			if (/^[0-9a-f]{64}$/.test(String(db.sha256))) console.log(db.file + " " + db.sha256);' "$DATA/manifest.json") || true
		[[ -n ${PLACES_FILE:-} && $PLACES_FILE == *.db.gz ]] || fail "manifest.json does not give the places database's own SHA-256 (db.sha256)"
	fi
fi

# ---- 2. the binary ----
step "2: install the binary, keeping the current one as rocks-server.prev"
remote "mkdir -p $STAGE && chmod 700 $STAGE"
run scp -q -- "$BINARY" "$HOST:$STAGE/rocks-server"
remote "set -e; sudo install -m 0755 $STAGE/rocks-server /usr/local/bin/rocks-server.new; if [ -e /usr/local/bin/rocks-server ]; then sudo cp -p /usr/local/bin/rocks-server /usr/local/bin/rocks-server.prev; fi; sudo mv -f /usr/local/bin/rocks-server.new /usr/local/bin/rocks-server; rm -f $STAGE/rocks-server"

# ---- 3. the units ----
step "3: install the units if they changed, daemon-reload, enable"
unit_paths=()
for u in "${UNITS[@]}"; do unit_paths+=("$HERE/$u"); done
run scp -q -- "${unit_paths[@]}" "$HOST:$STAGE/"
remote "set -e; for f in ${UNITS[*]}; do if ! cmp -s $STAGE/\$f /etc/systemd/system/\$f; then sudo install -m 0644 $STAGE/\$f /etc/systemd/system/\$f; echo installed \$f; fi; rm -f $STAGE/\$f; done; sudo systemctl daemon-reload; sudo systemctl enable interesting-rocks.service rocks-backup.timer; sudo systemctl start rocks-backup.timer"

# ---- 4. check-config ----
step "4: rocks-server check-config on the host, as the service user with the service's settings"
remote "sudo systemd-run --quiet --wait --pipe --collect -p User=rocks -p Group=rocks -p EnvironmentFile=/etc/interesting-rocks/server.env -p StateDirectory=interesting-rocks /usr/local/bin/rocks-server check-config" ||
	fail "check-config failed on the host: the new binary is installed but the service was not restarted; fix /etc/interesting-rocks/server.env and run again"

# ---- 5. restart and health ----
step "5: restart, then poll $HEALTH_URL for up to 20 seconds; on failure put rocks-server.prev back"
remote "sudo systemctl restart interesting-rocks"
if ! remote "for i in \$(seq 1 20); do if curl -fsS --max-time 2 -o /dev/null $HEALTH_URL; then exit 0; fi; sleep 1; done; exit 1"; then
	remote "set -e; if [ -e /usr/local/bin/rocks-server.prev ]; then sudo cp -p /usr/local/bin/rocks-server.prev /usr/local/bin/rocks-server; fi; sudo systemctl restart interesting-rocks"
	fail "the health check failed after the restart; the previous binary is back"
fi

# ---- 6. data ----
if [[ -n $DATA ]]; then
	step "6: copy the data files to $DATA_DIR_REMOTE, verify them on the host, then manifest.json last"
	for f in "${DATA_FILES[@]}"; do
		run scp -q -- "$DATA/$f" "$HOST:$STAGE/$f"
	done
	checks=""
	for i in "${!DATA_FILES[@]}"; do
		checks+="${DATA_SUMS[$i]}  ${DATA_FILES[$i]}\\n"
	done
	remote "set -e; cd $STAGE; printf '$checks' | sha256sum --check --strict --quiet -"
	remote "set -e; for f in ${DATA_FILES[*]}; do sudo install -m 0644 -o rocks -g rocks $STAGE/\$f $DATA_DIR_REMOTE/\$f; rm -f $STAGE/\$f; done"
	run scp -q -- "$DATA/manifest.json" "$HOST:$STAGE/manifest.json"
	remote "set -e; sudo install -m 0644 -o rocks -g rocks $STAGE/manifest.json $DATA_DIR_REMOTE/manifest.json.new; sudo mv -f $DATA_DIR_REMOTE/manifest.json.new $DATA_DIR_REMOTE/manifest.json; rm -f $STAGE/manifest.json"
fi

# ---- 7. the places' pages ----
if [[ $PLACE_PAGES == 1 ]]; then
	step "7: unpack the places database to $PLACE_PAGES_DIR/places.db for the pages of places"
	remote "set -e; sudo install -d -m 0750 -o rocks -g rocks $PLACE_PAGES_DIR; sudo sh -c 'gunzip -c $DATA_DIR_REMOTE/$PLACES_FILE > $PLACE_PAGES_DIR/places.db.new'; echo '$PLACES_SUM  $PLACE_PAGES_DIR/places.db.new' | sudo sha256sum --check --strict --quiet -; sudo chown rocks:rocks $PLACE_PAGES_DIR/places.db.new; sudo chmod 0640 $PLACE_PAGES_DIR/places.db.new; sudo mv -f $PLACE_PAGES_DIR/places.db.new $PLACE_PAGES_DIR/places.db"
fi

note "done"
