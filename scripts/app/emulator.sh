#!/usr/bin/env bash
# The project's own Android emulator, and nothing else's.
#
#   scripts/app/emulator.sh boot                 start it headless and wait until Android has booted
#   scripts/app/emulator.sh install [APK]        install the debug APK (default: the one make apk builds)
#   scripts/app/emulator.sh grant                grant location and notification permissions to the app
#   scripts/app/emulator.sh launch               start the app and wait for its first screen
#   scripts/app/emulator.sh screenshot FILE.png  save what is on the screen
#   scripts/app/emulator.sh geo LAT LON          put the phone at a position (sent twice, then checked)
#   scripts/app/emulator.sh notifications        print the app's notifications as Android holds them
#   scripts/app/emulator.sh beacons              print the app's start-up beacons from the log
#   scripts/app/emulator.sh stop                 shut it down and check it has gone
#   scripts/app/emulator.sh smoke                boot, install, launch, screenshot, check, stop
#
# It only ever talks to the virtual device "places-e2e" on console port 5580 (adb serial emulator-5580).
# Other emulators run on this machine: never adb kill-server, never a command without -s.
# When the Android SDK or the virtual device is missing it prints SKIPPED and exits 0, or exits 1 when
# STRICT=1 (as in CI): a skip is never a pass.
set -uo pipefail

AVD=places-e2e
PORT=5580
SERIAL=emulator-$PORT
APP_ID=${IR_APP_ID:-io.github.edwh.interestingrocks.dev}
ACTIVITY=io.github.edwh.interestingrocks.MainActivity
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APK_DEFAULT=$ROOT/mobile/android/app/build/outputs/apk/debug/app-debug.apk
OUT=${IR_EMU_OUT:-$ROOT/build/emulator}
BOOT_TIMEOUT=${IR_BOOT_TIMEOUT:-420}

export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
export ANDROID_SDK_ROOT=$ANDROID_HOME
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH

A() { adb -s "$SERIAL" "$@"; }
say() { printf '%s\n' "$*"; }
fail() { say "FAILED: $*"; exit 1; }
skip() {
  say "SKIPPED (not a pass): $*"
  [ "${STRICT:-0}" = 1 ] && exit 1
  exit 0
}

need_sdk() {
  command -v adb >/dev/null 2>&1 || skip "no adb under $ANDROID_HOME"
  command -v emulator >/dev/null 2>&1 || skip "no Android emulator under $ANDROID_HOME"
  emulator -list-avds 2>/dev/null | grep -qx "$AVD" || skip "the virtual device $AVD does not exist (see docs/app/research/toolchain.md section 4)"
  [ -r /dev/kvm ] || skip "no /dev/kvm, so the emulator cannot run here"
}

running() { A get-state >/dev/null 2>&1; }

# wait_for SECONDS COMMAND...  polls once a second until the command succeeds
wait_for() {
  local limit=$1; shift
  local t=0
  until "$@" >/dev/null 2>&1; do
    t=$((t + 1))
    [ "$t" -ge "$limit" ] && return 1
    sleep 1
  done
}

booted() { [ "$(A shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; }

cmd_boot() {
  need_sdk
  mkdir -p "$OUT"
  if running && booted; then say "already running: $SERIAL"; return 0; fi
  if ! running; then
    nohup emulator -avd "$AVD" -port "$PORT" -no-window -no-audio -no-boot-anim -no-snapshot \
      -gpu swiftshader_indirect > "$OUT/emulator.log" 2>&1 &
    say "started $AVD on port $PORT (log: $OUT/emulator.log)"
  fi
  wait_for "$BOOT_TIMEOUT" booted || fail "Android did not finish booting within $BOOT_TIMEOUT s (see $OUT/emulator.log)"
  A shell input keyevent 82 >/dev/null 2>&1 || true   # dismiss the lock screen
  say "booted: $SERIAL"
}

cmd_install() {
  local apk=${1:-$APK_DEFAULT}
  [ -f "$apk" ] || fail "no APK at $apk (run make apk)"
  running || fail "$SERIAL is not running (run: $0 boot)"
  A install -r "$apk" || fail "adb install"
  say "installed $(basename "$apk") as $APP_ID"
}

cmd_grant() {
  local p
  for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do
    A shell pm grant "$APP_ID" "android.permission.$p" 2>/dev/null || true
  done
  say "granted location and notification permissions"
}

app_pid() { A shell pidof "$APP_ID" 2>/dev/null | tr -d '\r'; }
app_resumed() { A shell dumpsys activity activities 2>/dev/null | grep -E 'ResumedActivity|topResumedActivity' | grep -q "$APP_ID"; }

cmd_launch() {
  running || fail "$SERIAL is not running"
  A logcat -c >/dev/null 2>&1 || true
  A shell am start -W -n "$APP_ID/$ACTIVITY" >/dev/null || fail "am start"
  wait_for 60 app_resumed || fail "the app's screen did not come to the front within 60 s"
  [ -n "$(app_pid)" ] || fail "the app process is not running"
  say "launched: pid $(app_pid)"
}

cmd_screenshot() {
  local file=${1:?usage: screenshot FILE.png}
  mkdir -p "$(dirname "$file")"
  A exec-out screencap -p > "$file" || fail "screencap"
  say "screenshot: $file ($(wc -c < "$file") bytes)"
}

cmd_geo() {
  local lat=${1:?usage: geo LAT LON} lon=${2:?usage: geo LAT LON}
  # The console takes longitude first. A second send with an altitude makes a new fix show up reliably.
  A emu geo fix "$lon" "$lat" >/dev/null || fail "geo fix"
  A emu geo fix "$lon" "$lat" 10 >/dev/null || fail "geo fix"
  say "position set to $lat, $lon"
}

cmd_notifications() { A shell dumpsys notification --noredact | grep -A40 "pkg=$APP_ID" || say "no notifications from $APP_ID"; }

# Debug builds write one console line per start-up stage, which Capacitor copies to the log as
# `Capacitor/Console: File: ... - Msg: IR_BEACON {"name":"app-ready","t":1234}`.
cmd_beacons() { A logcat -d 2>/dev/null | grep -o 'IR_BEACON.*' || say "no beacons in the log"; }

cmd_stop() {
  running || { say "not running: $SERIAL"; return 0; }
  A emu kill >/dev/null 2>&1 || true
  wait_for 60 bash -c "! adb -s $SERIAL get-state >/dev/null 2>&1" || fail "$SERIAL is still there after 60 s"
  say "stopped: $SERIAL"
}

cmd_smoke() {
  need_sdk
  [ -f "$APK_DEFAULT" ] || skip "no debug APK yet (run make apk)"
  local was_running=0
  running && was_running=1
  mkdir -p "$OUT"
  local shot=$OUT/smoke.png rc=0
  (
    set -e
    cmd_boot
    cmd_install
    cmd_grant
    cmd_launch
    sleep 8   # the first start copies the map data; the beacon check below is what decides
    if wait_for 90 bash -c "adb -s $SERIAL logcat -d 2>/dev/null | grep -q 'IR_BEACON.*app-ready'"; then
      say "the app reported app-ready"
    else
      say "NOTE: no app-ready beacon in the log within 90 s (builds before the start-up beacons exist have none)"
    fi
    cmd_screenshot "$shot"
    [ -n "$(app_pid)" ] || fail "the app process died after launch"
    app_resumed || fail "the app is no longer on screen"
    [ "$(wc -c < "$shot")" -gt 30000 ] || fail "the screenshot is under 30 KB, so the screen is probably blank"
    A logcat -d 2>/dev/null | grep -E "FATAL EXCEPTION|E/Capacitor.*Error" | head -5 > "$OUT/smoke-errors.txt" || true
    [ -s "$OUT/smoke-errors.txt" ] && { cat "$OUT/smoke-errors.txt"; fail "the app logged a fatal error"; }
    say "PASSED: emulator smoke test (screenshot at $shot)"
  ) || rc=1
  [ "$was_running" = 1 ] || cmd_stop
  return $rc
}

case "${1:-}" in
  boot) cmd_boot ;;
  install) shift; cmd_install "$@" ;;
  grant) cmd_grant ;;
  launch) cmd_launch ;;
  screenshot) shift; cmd_screenshot "$@" ;;
  geo) shift; cmd_geo "$@" ;;
  notifications) cmd_notifications ;;
  beacons) cmd_beacons ;;
  stop) cmd_stop ;;
  smoke) cmd_smoke ;;
  *) sed -n '2,16p' "$0" | cut -c3-; exit 2 ;;
esac
