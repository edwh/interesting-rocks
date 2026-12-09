#!/usr/bin/env bash
# Can this Node run the checker? It imports TypeScript files (core/src/text/fold.ts), which Node runs only with type
# stripping, on by default from Node 22.18. So the test is to load the checker's modules, as the service will.
# Usage: scripts/checker/systemd/check-node.sh NODE REPO. Exit 0 when it can; 1, with the reason, when it cannot.
set -euo pipefail
NODE="$1"
REPO="$2"
if ! "$NODE" --input-type=module -e "const { pathToFileURL } = await import('node:url'); await import(pathToFileURL(process.argv[1]).href)" \
  "$REPO/scripts/checker/lib/check-run.mjs" >/dev/null 2>&1; then
  echo "Node $("$NODE" --version 2>/dev/null || echo '(unknown version)') cannot load the checker: it imports TypeScript files (core/src/text/fold.ts), which needs Node 22.18 or newer" >&2
  exit 1
fi
