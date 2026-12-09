#!/usr/bin/env bash
# Builds the website (site/) and assembles it into build/site/, ready to copy to a web server.
#
#   scripts/site/build-site.sh [--test]
#
# Steps: install the site's packages from its lockfile if they are not there (npm ci, inside site/ only), copy the map's
# data and the fonts from the rest of the repository, generate the static files, and copy them to build/site/.
# --test runs the site's tests (site/e2e, headless Chromium, ports 7480 to 7489) on the generated files first.
# The Android call is chosen by NUXT_PUBLIC_ANDROID_BETA_URL and NUXT_PUBLIC_ANDROID_STORE_URL (neither set: ask to
# join the beta by email); see site/README.md, "The Android call". Nothing is
# published: scripts/site/deploy-site.sh does that, and by default only prints what it would do.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
SITE="$REPO/site"
OUT="$REPO/build/site"
TEST=0
for a in "$@"; do
	case "$a" in
	--test) TEST=1 ;;
	-h | --help) sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) echo "build-site.sh: unknown argument $a" >&2; exit 2 ;;
	esac
done

for f in data/layers.json core/src/icons/website-svg.json mobile/app/assets/tokens.json mobile/app/assets/fonts/fonts.css; do
	[ -e "$REPO/$f" ] || { echo "build-site.sh: $f is missing" >&2; exit 1; }
done

cd "$SITE"
if [ ! -d node_modules/nuxt ]; then
	echo "build-site.sh: installing the site's packages (npm ci)"
	npm ci --no-audit --no-fund
fi

echo "build-site.sh: generating"
rm -rf .output
export DISPLAY=
npm run generate

if [ "$TEST" = 1 ]; then
	echo "build-site.sh: testing"
	npx playwright test
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp -a .output/public/. "$OUT/"

files=$(find "$OUT" -type f | wc -l)
size=$(du -sh "$OUT" | cut -f1)
echo "build-site.sh: $files files, $size, in $OUT"
if grep -q 'Ask to join by email' "$OUT/index.html"; then
	echo "build-site.sh: the Android call asks to join the beta by email (no Google Play address set)"
elif grep -q 'Join the Android beta' "$OUT/index.html"; then
	echo "build-site.sh: the Android call links to the beta join link that was set (NUXT_PUBLIC_ANDROID_BETA_URL)"
else
	echo "build-site.sh: the Android call links to the Google Play store address that was set (NUXT_PUBLIC_ANDROID_STORE_URL)"
fi
