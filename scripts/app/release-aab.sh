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
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
export ANDROID_SDK_ROOT=$ANDROID_HOME
export IR_UPLOAD_PROPERTIES=${IR_UPLOAD_PROPERTIES:-$HOME/interesting-rocks-keys/upload.properties}
export IR_BUILD=release
export IR_SERVER_URL=${IR_RELEASE_SERVER_URL:-https://interesting-rocks.org}
export IR_DATA_URL=${IR_RELEASE_DATA_URL:-https://interesting-rocks.org/data/}
unset IR_TILE_URL IR_BUNDLED_DATA IR_OUT
case "$IR_SERVER_URL$IR_DATA_URL" in *http://*) echo "a release must use https addresses"; exit 1 ;; esac

[ -f "$IR_UPLOAD_PROPERTIES" ] || { echo "no upload properties at $IR_UPLOAD_PROPERTIES"; exit 1; }
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -n 1)
AAB=mobile/android/app/build/outputs/bundle/release/app-release.aab
APK=mobile/android/app/build/outputs/apk/release/app-release.apk
APP_ID=$(node -p "require('./mobile/app-identity.json').appId")
VERSION=$(tr -d '[:space:]' < VERSION)

if [ "${1:-}" != "--check" ]; then
  [ -d core/node_modules ] && [ -d mobile/node_modules ] || { echo "run npm ci in core/ and mobile/ first (in this checkout only)"; exit 1; }
  make data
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

# What the APK says about itself.
BADGING=$("$BT/aapt2" dump badging "$APK")
printf '%s\n' "$BADGING" | grep -m1 '^package:' | sed 's/ compileSdkVersion.*//'
printf '%s\n' "$BADGING" | grep -q "^package: name='$APP_ID' " || bad "package is not exactly $APP_ID"
printf '%s\n' "$BADGING" | grep -q "versionName='$VERSION'" || bad "versionName is not $VERSION"
printf '%s\n' "$BADGING" | grep -q "^targetSdkVersion:'36'" || bad "targetSdk is not 36"
printf '%s\n' "$BADGING" | grep -q 'application-debuggable' && bad "the APK is debuggable"
printf '%s\n' "$BADGING" | grep -q 'ACCESS_BACKGROUND_LOCATION' && bad "ACCESS_BACKGROUND_LOCATION is requested"
TREE=$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$APK")
printf '%s\n' "$TREE" | grep -q 'usesCleartextTraffic.*=(type 0x12)0xffffffff' && bad "usesCleartextTraffic is true"
printf '%s\n' "$TREE" | grep -q 'debuggable.*=(type 0x12)0xffffffff' && bad "debuggable is true"

# The web build inside the APK carries the server's address (a build without it has no sign-in and no reports).
unzip -p "$APK" 'assets/public/_nuxt/*.js' 2>/dev/null | grep -q -F "$IR_SERVER_URL" || bad "the web build in the APK does not hold the server address $IR_SERVER_URL"

# The data, the points file and the overview map, and no cleartext (the repository's own checker).
node scripts/app/emulator/check-apk.mjs "$APK" || fail=1

# The bundle holds the same package (its base manifest is protobuf, so look at the module list and the signature).
LIST=$(unzip -l "$AAB")
printf '%s\n' "$LIST" | grep -q 'base/manifest/AndroidManifest.xml' || bad "the bundle has no base manifest"
printf '%s\n' "$LIST" | grep -q 'base/assets/public/data/snapshot/manifest.json' || bad "the bundle has no data snapshot"
printf '%s\n' "$LIST" | grep -q 'base/assets/public/data/snapshot/places-.*\.db' || bad "the bundle has no database"
printf '%s\n' "$LIST" | grep -q 'base/assets/public/data/snapshot/places-.*\.pts' || bad "the bundle has no points file"
printf '%s\n' "$LIST" | grep -q 'base/assets/public/basemap/overview.pmtiles' || bad "the bundle has no overview map"

ls -l "$AAB" "$APK"
[ "$fail" = 0 ] && echo "PASSED: $APP_ID $VERSION, signed by the upload key" || { echo "FAILED"; exit 1; }
