#!/usr/bin/env bash
# Builds the website (site/) and assembles it into build/site/, ready to copy to a web server.
#
#   scripts/site/build-site.sh [--test] [--dry-run]
#
# Steps: install the site's packages from its lockfile if they are not there (npm ci, inside site/ only), copy the map's
# data and the fonts from the rest of the repository, generate the static files, and copy them to build/site/.
# --test runs the site's tests (site/e2e, headless Chromium, ports 7480 to 7489) on the generated files first.
# --dry-run says which values the build would use for the calls to install, and builds nothing.
# With SITE_OUT_DIR set (a folder, relative to site/ unless it starts with /), the files are generated there and
# build/site/ is left as it was; the tests use this.
#
# The calls to install (site/README.md, "The Android call" and "The iPhone call"). A build made to be published (no
# --test) chooses them by itself; a value set in the environment always wins, and a --test build sets nothing (its
# tests expect "ask to join by email" and "iPhone app to follow", and build their own copies for the other states).
#   Android: NUXT_PUBLIC_ANDROID_STORE_URL from scripts/site/android-store-url.txt when that file holds one Google Play
#            store address (https://play.google.com/store/apps/details?id=...), committed once Google approves the app
#            for production; otherwise NUXT_PUBLIC_ANDROID_BETA_URL is the app's Play page (open testing since 9 December
#            2026). Either file or default only when neither Android value is set (set one to empty for the
#            by-invitation state).
#   iPhone:  NUXT_PUBLIC_IOS_STORE_URL from scripts/site/ios-store-url.txt when that file holds one App Store address
#            (https://apps.apple.com/[<country>/]app/[<name>/]id<digits>), committed once Apple approves the app, read
#            only when neither iPhone value is set; NUXT_PUBLIC_IOS_BETA_URL from scripts/site/ios-beta-url.txt when that
#            holds a TestFlight join address (https://testflight.apple.com/join/<letters and digits>), unless it is set.
#            The store address wins over the TestFlight link; with neither, the call says "iPhone app to follow".
# Geograph photos on the map's Society cards: NUXT_PUBLIC_GEOGRAPH_KEY from scripts/site/geograph-key.txt when that file
#            holds one word of letters, digits, dots and hyphens (Geograph asks a public web page to send its domain
#            name as the key), read only when the variable is not set. A --test build sets nothing.
# A file holding anything else is named and not used. Nothing is published: scripts/site/deploy-site.sh does that, and
# by default only prints what it would do.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
SITE="$REPO/site"
OUT="$REPO/build/site"
TEST=0
DRY=0
for a in "$@"; do
	case "$a" in
	--test) TEST=1 ;;
	--dry-run) DRY=1 ;;
	-h | --help) sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) echo "build-site.sh: unknown argument $a" >&2; exit 2 ;;
	esac
done

# The rules for the addresses, the same as site/app/lib/store.ts.
PLAY_STORE_RE='^https://play\.google\.com/store/apps/details\?id=[A-Za-z0-9_.]+(&[A-Za-z0-9_.=%-]+)*$'
APP_STORE_RE='^https://apps\.apple\.com/([a-z]{2}/)?app/([A-Za-z0-9._%-]+/)?id[0-9]+$'
TESTFLIGHT_RE='^https://testflight\.apple\.com/join/[A-Za-z0-9]+$'

# from_file NAME FILE RULE WHAT: sets NAME from scripts/site/FILE when the file exists and its one line (spaces ignored)
# matches RULE; says the file is not used when it does not.
from_file() {
	local name=$1 file="$HERE/$2" rule=$3 what=$4 url
	[ -f "$file" ] || return 0
	url=$(tr -d '[:space:]' <"$file")
	if [[ "$url" =~ $rule ]]; then
		export "$name=$url"
	else
		echo "build-site.sh: scripts/site/$2 does not hold one $what; not used" >&2
	fi
}
unset_both() { [ -z "${!1+x}" ] && [ -z "${!2+x}" ]; }

if [ "$TEST" = 0 ]; then
	if unset_both NUXT_PUBLIC_ANDROID_STORE_URL NUXT_PUBLIC_ANDROID_BETA_URL; then
		from_file NUXT_PUBLIC_ANDROID_STORE_URL android-store-url.txt "$PLAY_STORE_RE" \
			'Google Play store address (https://play.google.com/store/apps/details?id=...)'
		if [ -z "${NUXT_PUBLIC_ANDROID_STORE_URL+x}" ]; then
			export NUXT_PUBLIC_ANDROID_BETA_URL='https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
		fi
	fi
	if unset_both NUXT_PUBLIC_IOS_STORE_URL NUXT_PUBLIC_IOS_BETA_URL; then
		from_file NUXT_PUBLIC_IOS_STORE_URL ios-store-url.txt "$APP_STORE_RE" \
			'App Store address (https://apps.apple.com/<country>/app/<name>/id<digits>)'
	fi
	if [ -z "${NUXT_PUBLIC_IOS_BETA_URL+x}" ]; then
		from_file NUXT_PUBLIC_IOS_BETA_URL ios-beta-url.txt "$TESTFLIGHT_RE" \
			'TestFlight join address (https://testflight.apple.com/join/...)'
	fi
	if [ -z "${NUXT_PUBLIC_GEOGRAPH_KEY+x}" ]; then
		from_file NUXT_PUBLIC_GEOGRAPH_KEY geograph-key.txt '^[A-Za-z0-9.-]+$' 'Geograph key (a domain name)'
	fi
fi

if [ "$DRY" = 1 ]; then
	echo "build-site.sh: --dry-run: a build would use these values, and nothing is built"
	for n in NUXT_PUBLIC_ANDROID_STORE_URL NUXT_PUBLIC_ANDROID_BETA_URL NUXT_PUBLIC_IOS_STORE_URL NUXT_PUBLIC_IOS_BETA_URL NUXT_PUBLIC_GEOGRAPH_KEY; do
		if [ -n "${!n+x}" ]; then echo "  $n=${!n}"; else echo "  $n is not set"; fi
	done
	exit 0
fi

for f in data/layers.json core/src/icons/website-svg.json mobile/app/assets/tokens.json mobile/app/assets/fonts/fonts.css; do
	[ -e "$REPO/$f" ] || { echo "build-site.sh: $f is missing" >&2; exit 1; }
done

if [ -n "${SITE_OUT_DIR:-}" ]; then
	[ "$TEST" = 0 ] || { echo "build-site.sh: --test tests site/.output; leave SITE_OUT_DIR unset" >&2; exit 2; }
	case "$SITE_OUT_DIR" in /*) GEN="$SITE_OUT_DIR" ;; *) GEN="$SITE/$SITE_OUT_DIR" ;; esac
fi

cd "$SITE"
if [ ! -d node_modules/nuxt ]; then
	echo "build-site.sh: installing the site's packages (npm ci)"
	npm ci --no-audit --no-fund
fi

echo "build-site.sh: generating"
if [ -z "${SITE_OUT_DIR:-}" ]; then
	GEN="$SITE/.output"
	rm -rf .output
fi
export DISPLAY=
npm run generate

if [ "$TEST" = 1 ]; then
	echo "build-site.sh: testing"
	npx playwright test
fi

if [ -n "${SITE_OUT_DIR:-}" ]; then
	OUT="$GEN/public"
	echo "build-site.sh: SITE_OUT_DIR is set, so build/site/ is left as it was"
else
	rm -rf "$OUT"
	mkdir -p "$OUT"
	cp -a "$GEN/public/." "$OUT/"
fi

files=$(find "$OUT" -type f | wc -l)
size=$(du -sh "$OUT" | cut -f1)
echo "build-site.sh: $files files, $size, in $OUT"
if grep -q 'Ask to join by email' "$OUT/index.html"; then
	echo "build-site.sh: the Android call asks to join the beta by email (no Google Play address set)"
elif grep -q 'Join the Android beta' "$OUT/index.html"; then
	echo "build-site.sh: the Android call links to the beta join link that was set (NUXT_PUBLIC_ANDROID_BETA_URL)"
else
	echo "build-site.sh: the Android call links to the Google Play store listing (${NUXT_PUBLIC_ANDROID_STORE_URL:-})"
fi
if grep -q 'alt="Download on the App Store"' "$OUT/index.html"; then
	echo "build-site.sh: the iPhone call links to the App Store listing (${NUXT_PUBLIC_IOS_STORE_URL:-})"
elif grep -q 'Join the iPhone and iPad beta' "$OUT/index.html"; then
	echo "build-site.sh: the iPhone call links to the TestFlight beta (${NUXT_PUBLIC_IOS_BETA_URL:-})"
else
	echo "build-site.sh: the iPhone call says \"iPhone app to follow\" (no App Store or TestFlight address set)"
fi
