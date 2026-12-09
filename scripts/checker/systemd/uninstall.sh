#!/usr/bin/env bash
# Remove the weekly source check timer and service. The checker's folder (scripts/work/checker) is left as it is.
# Usage: scripts/checker/systemd/uninstall.sh
set -euo pipefail
UNIT=rocks-source-check
DEST="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
systemctl --user disable --now "$UNIT.timer" 2>/dev/null || true
systemctl --user stop "$UNIT.service" 2>/dev/null || true
rm -f "$DEST/$UNIT.service" "$DEST/$UNIT.timer"
systemctl --user daemon-reload
echo "removed $UNIT.timer and $UNIT.service"
