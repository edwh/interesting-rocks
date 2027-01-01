#!/usr/bin/env bash
# Publishes the built website (build/site/) to the web server.
#
#   scripts/site/deploy-site.sh            only PRINTS what it would do: the files it would copy and the commands.
#   scripts/site/deploy-site.sh --apply    copies the files to the host and checks the result. It does not touch the
#                                          web server's own configuration: that is the Caddy entry printed below, which
#                                          is put in place by hand (and the web server reloaded) as a separate step.
#
# The host is the ssh name in IR_SITE_HOST (needed for --apply); the folder there is /var/www/interesting-rocks.
# Run scripts/site/build-site.sh first. --apply refuses a build that lacks a layer the live site has (see
# missing-layers.mjs) unless IR_SITE_ALLOW_FEWER_LAYERS=1.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
SRC="$REPO/build/site"
HOST=${IR_SITE_HOST:-the-web-host}
DEST=/var/www/interesting-rocks
APPLY=0
for a in "$@"; do
	case "$a" in
	--apply) APPLY=1 ;;
	-h | --help) sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) echo "deploy-site.sh: unknown argument $a" >&2; exit 2 ;;
	esac
done

[ -f "$SRC/index.html" ] || { echo "deploy-site.sh: $SRC is not built; run scripts/site/build-site.sh" >&2; exit 1; }
[ "$APPLY" = 0 ] || [ -n "${IR_SITE_HOST:-}" ] || { echo "deploy-site.sh: set IR_SITE_HOST to the ssh name of the web host" >&2; exit 1; }
[ -f "$SRC/404.html" ] || { echo "deploy-site.sh: $SRC has no 404.html" >&2; exit 1; }
# A build made with --test is the by-invitation state: publishing it would take the Google Play link off the live site.
if [ "$APPLY" = 1 ] && [ -z "${IR_SITE_ALLOW_INVITE:-}" ] && grep -q 'Ask to join by email' "$SRC/index.html"; then
	echo "deploy-site.sh: this build asks people to join by email (a --test build?). Build again without --test, or set IR_SITE_ALLOW_INVITE=1 to publish it as it is." >&2
	exit 1
fi

# --no-owner --no-group: the files belong to the receiving user (root on the host), not to this machine's user id.
# shellcheck disable=SC2054  # the comma belongs to rsync's --chmod, not the array
# offline-map/ is the app's map, put there by hand for the iPhone build (scripts/app/basemap/README.md): not the site's to delete.
RSYNC=(rsync -a --no-owner --no-group --delete --exclude=/offline-map/ --chmod=D755,F644 --itemize-changes "$SRC/" "$HOST:$DEST/")

caddy_entry() {
	cat <<'CADDY'
# --- /etc/caddy/Caddyfile on the host: replaces the site entry for interesting-rocks.org ---------------------------
# The paths that belong to the app's server go to it on loopback; everything else is the site's own files.
# The server's own GET / and GET /robots.txt are deliberately not sent to it: the site owns those two.
# Keep the log block the current entry already has, word for word (the app's privacy notice says no address or token
# is kept), at the top of this site block, so it logs the site's own pages with the same filtering.
www.interesting-rocks.org {
	redir https://interesting-rocks.org{uri} permanent
}

interesting-rocks.org {
	# log { ... }   <- the current entry's log block, unchanged

	root * /var/www/interesting-rocks
	encode zstd gzip

	@app path /v1/* /signin /signin/* /account/* /privacy /privacy/* /review /review/* /data/* /.well-known/* /photos/* /rules /place/*
	handle @app {
		request_body {
			max_size 300KB
		}
		reverse_proxy 127.0.0.1:8480 {
			header_up X-Forwarded-Proto {scheme}
		}
	}

	handle {
		header {
			X-Content-Type-Options nosniff
			# the map's tiles need a Referer that names the site (OpenStreetMap's tile rules), so not no-referrer
			Referrer-Policy strict-origin-when-cross-origin
		}
		header /_nuxt/* Cache-Control "public, max-age=31536000, immutable"
		# the font file names carry no fingerprint, so a day, not an immutable year (only /_nuxt/* names are hashed)
		header /fonts/* Cache-Control "public, max-age=86400"
		header /images/* Cache-Control "public, max-age=86400"
		header /map/data/* Cache-Control "public, max-age=3600"
		file_server
	}

	# a 404 only: the site's own page not found, with its status and the static pages' headers. Any other error (a 502
	# from the app's server) is left as it is, not turned into a wrong page.
	handle_errors {
		@notfound expression {err.status_code} == 404
		handle @notfound {
			header {
				X-Content-Type-Options nosniff
				Referrer-Policy strict-origin-when-cross-origin
			}
			rewrite * /404.html
			file_server
		}
	}
}
# ------------------------------------------------------------------------------------------------------------------
CADDY
}

echo "deploy-site.sh: source  $SRC"
echo "deploy-site.sh: target  $HOST:$DEST"
files=$(find "$SRC" -type f | wc -l)
size=$(du -sh "$SRC" | cut -f1)
echo "deploy-site.sh: $files files, $size"
echo
echo "Top level of what would be copied:"
(cd "$SRC" && find . -maxdepth 1 -mindepth 1 | sort | while read -r p; do
	if [ -d "$p" ]; then printf '  %-22s %s files\n' "${p#./}/" "$(find "$p" -type f | wc -l)"; else printf '  %-22s\n' "${p#./}"; fi
done)
echo
echo "Commands:"
echo "  ssh $HOST 'mkdir -p $DEST'"
echo "  ${RSYNC[*]}"
echo "  curl -sS -o /dev/null -w '%{http_code}\n' https://interesting-rocks.org/map/   # after the Caddy entry is in place"
echo
echo "The web server needs this entry (it is not changed by this script):"
echo
caddy_entry
echo
echo "Then, on the host, validate as the caddy user (it reads the certificates and the log folder as that user):"
echo "  sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy"

if [ "$APPLY" = 1 ]; then
	echo
	# A build that lacks a layer the live site has would take it off the site: most likely a build from a checkout
	# without the Milestone Society's data, which is never committed (its three layers would go).
	live=$(ssh "$HOST" "cat $DEST/map/data/layers.json 2>/dev/null" || true)
	if [ -n "$live" ] && [ -z "${IR_SITE_ALLOW_FEWER_LAYERS:-}" ]; then
		if ! missing=$(printf '%s' "$live" | node "$HERE/missing-layers.mjs" - "$SRC/map/data/layers.json"); then
			echo "deploy-site.sh: the live site has layers this build lacks: $missing." >&2
			echo "deploy-site.sh: was it built without the Milestone Society's data? Build again from a checkout that has it, or set IR_SITE_ALLOW_FEWER_LAYERS=1 to take them off the site on purpose. Nothing was copied." >&2
			exit 1
		fi
	fi
	echo "deploy-site.sh: --apply: copying"
	ssh "$HOST" "mkdir -p $DEST"
	"${RSYNC[@]}"
	# Which commit is live, for publish-data.sh: it never puts an older website over a newer one.
	ssh "$HOST" "mkdir -p /var/backups/interesting-rocks-site && echo $(git -C "$REPO" rev-parse HEAD) > /var/backups/interesting-rocks-site/commit" || echo "deploy-site.sh: the live commit could not be noted" >&2
	ssh "$HOST" "test -f $DEST/index.html && test -f $DEST/404.html && test -f $DEST/map/data/layers.json" && echo "deploy-site.sh: the files are in place; the Caddy entry above is still to be put in place by hand"
else
	echo
	echo "deploy-site.sh: this was a print only. Nothing was copied and no host was touched. Add --apply to copy the files."
fi
