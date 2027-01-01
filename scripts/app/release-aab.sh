#!/usr/bin/env bash
# Builds the signed release bundle (.aab) and the signed release APK, and checks them. Run it in a clean checkout
# of the commit to release (docs/app/play-release.md), never in a working tree with half-finished changes.
#
#   scripts/app/release-aab.sh            data, the release web build, cap sync, bundleRelease + assembleRelease, checks
#   scripts/app/release-aab.sh --check    only the checks, on what is already built
#
# Signing comes from the properties file named by IR_UPLOAD_PROPERTIES (storeFile, storePassword, keyAlias,
# keyPassword), default ~/interesting-rocks-keys/upload.properties. The password is never printed.
# The release talks to the live server and takes new place data from it: IR_SERVER_URL and IR_DATA_URL are set here
# (IR_RELEASE_SERVER_URL and IR_RELEASE_DATA_URL override them); IR_TILE_URL is left unset.
# The privacy notice inside the app is filled with the owner's values (mobile/modules/privacy.ts), the ones the live
# server's /privacy page shows; each OWNER_* variable already set overrides its default here.
# The sign-in link (decision I-39): the release claims https://<host>/signin, so that the emailed link opens the app.
# The host is the release server's; IR_LINK_HOST overrides it (set to empty, the release claims no link at all).
# Adverts (decision I-38, docs/app/ads-release.md): IR_ADMOB_APP_ID (the app's AdMob application id, into the manifest)
# and IR_ADMOB_BANNER_ID (the banner unit, into the web build) are both set, or neither. Neither: the release carries
# no advertising kit at all, and the merged-manifest check below refuses any trace of it. Both: the release carries
# Google's kit under that application id, and its store declarations must already say so (docs/app/ads-release.md).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
export ANDROID_SDK_ROOT=$ANDROID_HOME
export IR_UPLOAD_PROPERTIES=${IR_UPLOAD_PROPERTIES:-$HOME/interesting-rocks-keys/upload.properties}
export IR_BUILD=release
export IR_SERVER_URL=${IR_RELEASE_SERVER_URL:-https://interesting-rocks.org}
export IR_DATA_URL=${IR_RELEASE_DATA_URL:-https://interesting-rocks.org/data/}
if [ -z "${IR_LINK_HOST+x}" ]; then IR_LINK_HOST=$(printf '%s' "$IR_SERVER_URL" | sed -E 's#^https://([^/:]+).*$#\1#'); fi
export IR_LINK_HOST
export OWNER_NAME=${OWNER_NAME:-Hibbert IT Services}
export OWNER_CONTACT_EMAIL=${OWNER_CONTACT_EMAIL:-hello@interesting-rocks.org}
export OWNER_MAILER_NAME=${OWNER_MAILER_NAME:-our own mail server}
export OWNER_DELETE_URL=${OWNER_DELETE_URL:-https://interesting-rocks.org/account/delete}
export OWNER_LOG_DAYS=${OWNER_LOG_DAYS:-14}
unset IR_TILE_URL IR_BUNDLED_DATA IR_OUT
export IR_ADMOB_APP_ID=${IR_ADMOB_APP_ID:-}
export IR_ADMOB_BANNER_ID=${IR_ADMOB_BANNER_ID:-}
case "$IR_SERVER_URL$IR_DATA_URL" in *http://*) echo "a release must use https addresses"; exit 1 ;; esac
node scripts/app/ad-ids.mjs || exit 1

[ -f "$IR_UPLOAD_PROPERTIES" ] || { echo "no upload properties at $IR_UPLOAD_PROPERTIES"; exit 1; }
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -n 1)
AAB=mobile/android/app/build/outputs/bundle/release/app-release.aab
APK=mobile/android/app/build/outputs/apk/release/app-release.apk
APP_ID=$(node -p "require('./mobile/app-identity.json').appId")
VERSION=$(tr -d '[:space:]' < VERSION)

if [ "${1:-}" != "--check" ]; then
  [ -d core/node_modules ] && [ -d mobile/node_modules ] || { echo "run npm ci in core/ and mobile/ first (in this checkout only)"; exit 1; }
  make data
  # the Milestone Society's records are not in the repository: a release without them is refused before the long part
  node scripts/app/release-data.mjs check || exit 1
  (cd mobile && npx nuxt generate && npx cap sync android)
  (cd mobile/android && ./gradlew --no-daemon :app:bundleRelease :app:assembleRelease)
fi

echo "== checks =="
fail=0
bad() { echo "PROBLEM: $*"; fail=1; }
[ -f "$AAB" ] && [ -f "$APK" ] || { echo "no bundle or APK built"; exit 1; }

# Signed by the upload key (the bundle by jarsigner, the APK by apksigner); the key's fingerprint is public.
KS_SHA=$(keytool -list -keystore "$(grep '^storeFile=' "$IR_UPLOAD_PROPERTIES" | cut -d= -f2-)" \
  -storepass "$(grep '^storePassword=' "$IR_UPLOAD_PROPERTIES" | cut -d= -f2-)" 2>/dev/null | sed -n 's/.*SHA-256): *//p;s/.*SHA256: *//p' | head -n 1)
jarsigner -verify "$AAB" 2>&1 | grep -q 'jar verified' || bad "the bundle is not verified by jarsigner"
CERT=$("$BT/apksigner" verify --print-certs "$APK" 2>&1) || bad "apksigner does not verify the APK"
APK_SHA=$(printf '%s\n' "$CERT" | sed -n 's/.*certificate SHA-256 digest: *//p' | head -n 1 | tr 'a-f' 'A-F' | sed 's/../&:/g;s/:$//')
[ -n "$KS_SHA" ] && [ "$APK_SHA" = "$KS_SHA" ] || bad "the APK is not signed by the upload key (APK $APK_SHA, key $KS_SHA)"
echo "APK signer SHA-256: $APK_SHA"

# What the APK says about itself. The checks read here-strings, never `printf | grep -q`: with pipefail, grep -q
# stopping at its first match kills the writer with SIGPIPE on a long text and the pipeline fails although it matched.
BADGING=$("$BT/aapt2" dump badging "$APK")
grep -m1 '^package:' <<< "$BADGING" | sed 's/ compileSdkVersion.*//'
grep -q "^package: name='$APP_ID' " <<< "$BADGING" || bad "package is not exactly $APP_ID"
grep -q "versionName='$VERSION'" <<< "$BADGING" || bad "versionName is not $VERSION"
grep -q "^targetSdkVersion:'36'" <<< "$BADGING" || bad "targetSdk is not 36"
grep -q 'application-debuggable' <<< "$BADGING" && bad "the APK is debuggable"
grep -q 'ACCESS_BACKGROUND_LOCATION' <<< "$BADGING" && bad "ACCESS_BACKGROUND_LOCATION is requested"
TREE=$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$APK")
# aapt2 writes a true attribute as "=true" (the older aapt wrote "=(type 0x12)0xffffffff"): both are read.
TRUE='=(true|\(type 0x12\)0xffffffff)'
grep -Eq "usesCleartextTraffic[^=]*$TRUE" <<< "$TREE" && bad "usesCleartextTraffic is true"
grep -Eq "debuggable[^=]*$TRUE" <<< "$TREE" && bad "debuggable is true"

# The sign-in link (decision I-39): the APK's own manifest claims https://<IR_LINK_HOST>/signin, verified; and that
# host's /.well-known/assetlinks.json names the certificate this APK is signed with (the upload key; Google Play signs
# what it hands out with the app signing key, which the same file must name too: docs/app/play-release.md).
if [ -n "$IR_LINK_HOST" ]; then
  grep -Fq "android:host(0x01010028)=\"$IR_LINK_HOST\"" <<< "$TREE" || bad "the APK's manifest does not claim the sign-in link's host $IR_LINK_HOST"
  grep -Fq 'android:path(0x0101002a)="/signin"' <<< "$TREE" || bad "the APK's manifest does not claim the path /signin"
  grep -Eq "autoVerify[^=]*$TRUE" <<< "$TREE" || bad "the APK's sign-in link filter does not ask Android to verify it (autoVerify)"
  if LINKS=$(curl -fsS -m 20 "https://$IR_LINK_HOST/.well-known/assetlinks.json" 2>/dev/null); then
    grep -Fq "$APK_SHA" <<< "$LINKS" || bad "https://$IR_LINK_HOST/.well-known/assetlinks.json does not name this APK's signing certificate ($APK_SHA): the link would open the browser"
    grep -Fq "\"$APP_ID\"" <<< "$LINKS" || bad "https://$IR_LINK_HOST/.well-known/assetlinks.json does not name the package $APP_ID"
  else
    bad "could not read https://$IR_LINK_HOST/.well-known/assetlinks.json (the sign-in link is verified against it)"
  fi
else
  echo "the release claims NO sign-in link: IR_LINK_HOST is empty"
fi

# The advertising kit (decision I-38): the merged manifest has exactly the kit the ids asked for (none without them;
# the application id given, with them), and the APK's own manifest agrees about the advertising-ID permission.
node scripts/app/check-merged-manifest.mjs release || fail=1
if [ -z "$IR_ADMOB_APP_ID" ]; then
  grep -q 'com.google.android.gms.permission.AD_ID' <<< "$TREE" && bad "the APK asks for the advertising ID, but no AdMob ids were given"
  grep -q 'com.google.android.gms.ads' <<< "$TREE" && bad "the APK carries Google's advertising kit, but no AdMob ids were given"
else
  grep -q 'com.google.android.gms.permission.AD_ID' <<< "$TREE" || bad "the AdMob ids were given, but the APK has no advertising-ID permission (is the kit in it?)"
  unzip -p "$APK" 'assets/public/_nuxt/*.js' 2>/dev/null | grep -c -F "$IR_ADMOB_BANNER_ID" > /dev/null || bad "the web build in the APK does not hold the banner unit given in IR_ADMOB_BANNER_ID"
fi

# The web build inside the APK carries the server's address (a build without it has no sign-in and no reports).
# grep -c reads to the end, so unzip is never cut off.
unzip -p "$APK" 'assets/public/_nuxt/*.js' 2>/dev/null | grep -c -F "$IR_SERVER_URL" > /dev/null || bad "the web build in the APK does not hold the server address $IR_SERVER_URL"
# The privacy notice in the app says who runs it: none of the owner's placeholders is left in it.
unzip -p "$APK" 'assets/public/_nuxt/*.js' 2>/dev/null | grep -c -E 'run by \{owner\}|\{(mailer|delete_url|log_days)\}' > /dev/null && bad "the privacy notice in the APK still has a placeholder ({owner} and so on): set the OWNER_* values"

# The data has all that the last release had (docs/app/society-data.md).
node scripts/app/release-data.mjs check || fail=1
# The data, the points file and the overview map, and no cleartext (the repository's own checker).
node scripts/app/emulator/check-apk.mjs "$APK" || fail=1

# The bundle holds the same package (its base manifest is protobuf, so look at the module list and the signature).
LIST=$(unzip -l "$AAB")
grep -q 'base/manifest/AndroidManifest.xml' <<< "$LIST" || bad "the bundle has no base manifest"
grep -q 'base/assets/public/data/snapshot/manifest.json' <<< "$LIST" || bad "the bundle has no data snapshot"
grep -q 'base/assets/public/data/snapshot/places-.*\.db' <<< "$LIST" || bad "the bundle has no database"
grep -q 'base/assets/public/data/snapshot/places-.*\.pts' <<< "$LIST" || bad "the bundle has no points file"
grep -q 'base/assets/public/basemap/overview.pmtiles' <<< "$LIST" || bad "the bundle has no overview map"
grep -q 'base/assets/public/offline-map/map.json' <<< "$LIST" || bad "the bundle has no offline map"
# Google Play takes at most 500 MB in the base module, as people download it. The bundle is a little bigger than that.
[ "$(stat -c %s "$AAB")" -lt 480000000 ] || bad "the bundle is over 480 MB, too near Google Play's limit of 500 MB"

ls -l "$AAB" "$APK"
# The owner's rule (29 December 2026): the counts of places we state are updated when they are 1% out. The stores' pages change
# only once a release is on its way, so this says what to update and does not refuse the build.
echo "== the counts of places we state =="
node scripts/app/check-counts.mjs --live || echo "UPDATE THE COUNTS NAMED ABOVE WITH THIS RELEASE (docs/app/play-release.md)"

[ "$fail" = 0 ] && echo "PASSED: $APP_ID $VERSION, signed by the upload key" || { echo "FAILED"; exit 1; }
