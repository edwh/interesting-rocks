#!/usr/bin/env bash
# Builds the website (site/) and assembles it into build/site/, ready to copy to a web server.
#
#   scripts/site/build-site.sh [--test]
#
# Steps: install the site's packages from its lockfile if they are not there (npm ci, inside site/ only), copy the map's
# data and the fonts from the rest of the repository, generate the static files, and copy them to build/site/.
# --test runs the site's tests (site/e2e, headless Chromium, ports 7480 to 7489) on the generated files first.
# The Android call is chosen by NUXT_PUBLIC_ANDROID_BETA_URL and NUXT_PUBLIC_ANDROID_STORE_URL; see site/README.md,
# "The Android call". The app has been on Google Play's open testing since 9 December 2026, so a build made to be
# published (no --test) links to its Play page as the beta link unless one of the two is set (set either to an empty
# value for the by-invitation state). A --test build never sets it: the tests of the default state expect "ask to join
# by email", and build their own copies for the other states. Nothing is published: scripts/site/deploy-site.sh does
# that, and by default only prints what it would do. The iPhone call is chosen by NUXT_PUBLIC_IOS_BETA_URL; a build
# made to be published sets it, unless it is set already, from scripts/site/ios-beta-url.txt when that file holds a
# TestFlight join address (https://testflight.apple.com/join/<letters and digits>); with no such file the iPhone call
# says "iPhone app to follow". A --test build never sets it.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
SITE="$REPO/site"
OUT="$REPO/build/site"
TEST=0
for a in "$@"; do
	case "$a" in
	--test) TEST=1 ;;
	-h | --help) sed -n '2,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) echo "build-site.sh: unknown argument $a" >&2; exit 2 ;;
	esac
done

PLAY_URL='https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
if [ "$TEST" = 0 ] && [ -z "${NUXT_PUBLIC_ANDROID_BETA_URL+x}" ] && [ -z "${NUXT_PUBLIC_ANDROID_STORE_URL+x}" ]; then
	export NUXT_PUBLIC_ANDROID_BETA_URL="$PLAY_URL"
fi

# The iPhone and iPad beta's TestFlight link: committed in ios-beta-url.txt once Apple has approved the build.
IOS_FILE="$HERE/ios-beta-url.txt"
if [ "$TEST" = 0 ] && [ -z "${NUXT_PUBLIC_IOS_BETA_URL+x}" ] && [ -f "$IOS_FILE" ]; then
	ios_url=$(tr -d '[:space:]' <"$IOS_FILE")
	if [[ "$ios_url" =~ ^https://testflight\.apple\.com/join/[A-Za-z0-9]+$ ]]; then
		export NUXT_PUBLIC_IOS_BETA_URL="$ios_url"
	else
		echo "build-site.sh: scripts/site/ios-beta-url.txt does not hold a TestFlight join address (https://testflight.apple.com/join/...); not used" >&2
	fi
fi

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
if grep -q 'Join the iPhone and iPad beta' "$OUT/index.html"; then
	echo "build-site.sh: the iPhone call links to the TestFlight beta (${NUXT_PUBLIC_IOS_BETA_URL:-})"
else
	echo "build-site.sh: the iPhone call says \"iPhone app to follow\" (no TestFlight link set)"
fi
