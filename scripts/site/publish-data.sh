#!/usr/bin/env bash
# Puts new place data on the website and on the server's place pages, once the checker has applied it (scripts/checker/lib/auto.mjs
# runs this as CHECKER_PUBLISH_COMMAND). Run in the checkout that keeps the full data, after the app's data build.
#
#   IR_SITE_HOST=<ssh name> scripts/site/publish-data.sh
#
# Builds the website, keeps a copy of the live one and of the live places database on the host, publishes both, and reads the live
# pages. If they do not answer, or do not hold the new number of places, both copies are put back and it exits 1.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
: "${IR_SITE_HOST:?set IR_SITE_HOST to the ssh name of the web host}"
H=(ssh -o BatchMode=yes "$IR_SITE_HOST")
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STATE=/var/lib/interesting-rocks
WWW=/var/www/interesting-rocks
KEPT=/var/backups/interesting-rocks-site
SITE=https://interesting-rocks.org
PLACES=$(node -p "require('./data/layers.json').reduce((n, l) => n + l.count, 0).toLocaleString('en-GB')")
DB=build/app-data/data/raw/places-$(node -p "require('./build/app-data/data/manifest.json').dataVersion").db
[ -f "$DB" ] || { echo "publish-data: no $DB" >&2; exit 1; }

# New data must not bring back an older website: deploy-site.sh notes the commit it published, and this checkout goes up to it.
LIVE=$("${H[@]}" "cat $KEPT/commit 2>/dev/null || true")
if [[ "$LIVE" =~ ^[0-9a-f]{40}$ ]] && ! git merge-base --is-ancestor "$LIVE" HEAD; then
	git merge -q --ff-only "$LIVE" || { echo "publish-data: the live website is from $LIVE, which this checkout cannot be brought up to" >&2; exit 1; }
fi
scripts/site/build-site.sh >/dev/null
"${H[@]}" "set -e; mkdir -p $KEPT; tar -czf $KEPT/www-$STAMP.tar.gz -C /var/www interesting-rocks; cp -p $STATE/place-pages/places.db $STATE/backups/places-pages-auto.db"
putback() {
	echo "publish-data: $1; putting the old website and places database back" >&2
	"${H[@]}" "set -e; rm -rf $WWW.old $WWW.bad; mkdir $WWW.old; tar -xzf $KEPT/www-$STAMP.tar.gz -C $WWW.old --strip-components=1; mv $WWW $WWW.bad; mv $WWW.old $WWW; rm -rf $WWW.bad; cp -p $STATE/backups/places-pages-auto.db $STATE/place-pages/places.db.new; mv $STATE/place-pages/places.db.new $STATE/place-pages/places.db"
	exit 1
}
scripts/site/deploy-site.sh --apply >/dev/null || putback 'the website could not be copied'
{ scp -q "$DB" "$IR_SITE_HOST:$STATE/place-pages/places.db.new" &&
	"${H[@]}" "set -e; cd $STATE/place-pages; chown --reference=places.db places.db.new; chmod --reference=places.db places.db.new; mv places.db.new places.db"; } || putback 'the places database could not be copied'
sleep 5
for p in / /map/ /credits/ /place/angel-of-the-north /v1/health; do
	curl -fsS -o /dev/null -m 30 "$SITE$p" || putback "$p does not answer"
done
HOME_PAGE=$(curl -fsS -m 30 "$SITE/") || putback 'the home page does not answer'
grep -qF "$PLACES" <<<"$HOME_PAGE" || putback "the home page does not say $PLACES places"
# This script's own copies of the last eight publishes are kept.
"${H[@]}" "ls -t $KEPT | grep -E '^www-[0-9]{8}T[0-9]{6}Z\.tar\.gz\$' | tail -n +9 | sed 's#^#$KEPT/#' | xargs -r rm --"
echo "publish-data: $PLACES places published"
