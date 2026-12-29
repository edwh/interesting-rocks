#!/usr/bin/env bash
# Install the weekly source check as a systemd user timer.
# Usage: scripts/checker/systemd/install.sh [--enable]
#   Without --enable it writes the unit files and checks them, but starts nothing.
#   With --enable it also enables and starts the timer (the first check runs at the next Sunday 03:30, or at once
#   if one was missed). Remove with scripts/checker/systemd/uninstall.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
UNIT=rocks-source-check
DEST="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

# type -P: the program file on PATH, never a shell function or alias of the same name.
NODE="$(type -P node || true)"
[ -n "$NODE" ] || { echo "node is not on PATH: open a shell where node works and run this again" >&2; exit 1; }
NODE="$(readlink -f "$NODE")"
# Node 22.18 or newer: the checker imports TypeScript files. Tested by loading its modules, as the service will.
bash "$HERE/check-node.sh" "$NODE" "$REPO"
PY="$(type -P python3 || true)"
[ -n "$PY" ] || { echo "python3 is not on PATH" >&2; exit 1; }
# The folders the service needs on its PATH: Node's, the claude tool's (when installed; without it the advisory
# step leaves its items queued), python3's, and the system's.
DIRS="$(dirname "$NODE")"
CLAUDE="$(type -P claude || true)"
[ -n "$CLAUDE" ] && DIRS="$DIRS:$(dirname "$CLAUDE")"
DIRS="$DIRS:$(dirname "$PY"):/usr/local/bin:/usr/bin:/bin"

mkdir -p "$DEST"
# Fill in the template (| is the sed separator, so paths with / are fine).
sed -e "s|@REPO@|$REPO|g" -e "s|@NODE@|$NODE|g" -e "s|@PATH@|$DIRS|g" "$HERE/$UNIT.service.in" > "$DEST/$UNIT.service"
sed -e "s|@REPO@|$REPO|g" -e "s|@NODE@|$NODE|g" -e "s|@PATH@|$DIRS|g" "$HERE/$UNIT-retry.service.in" > "$DEST/$UNIT-retry.service"
cp "$HERE/$UNIT.timer" "$DEST/$UNIT.timer"
cp "$HERE/$UNIT-retry.timer" "$DEST/$UNIT-retry.timer"
systemd-analyze --user verify "$DEST/$UNIT.service" "$DEST/$UNIT.timer" "$DEST/$UNIT-retry.service" "$DEST/$UNIT-retry.timer"
systemctl --user daemon-reload
echo "installed $DEST/$UNIT.service and $UNIT.timer, and $UNIT-retry for the daily second try"
[ -f "${XDG_CONFIG_HOME:-$HOME/.config}/$UNIT.env" ] || echo "  note: no ~/.config/$UNIT.env, so nobody is emailed about a dead source (scripts/checker/README.md)"
echo "  node: $NODE"
echo "  claude: ${CLAUDE:-not found (the advisory AI step will leave its items queued)}"
if [ "${1:-}" = "--enable" ]; then
  systemctl --user enable --now "$UNIT.timer" "$UNIT-retry.timer"
  systemctl --user list-timers "$UNIT.timer" --no-pager
else
  echo "not enabled: run  systemctl --user enable --now $UNIT.timer  (or this script with --enable)"
fi
# A user timer runs only while the user's systemd instance runs; lingering keeps it running without a login.
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || echo no)" != "yes" ]; then
  echo "note: lingering is off, so the timer runs only while you are logged in (loginctl enable-linger to change that)"
fi
