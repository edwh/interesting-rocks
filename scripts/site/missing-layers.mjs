#!/usr/bin/env node
// Which layers of the live site a new build lacks, so a deploy cannot drop one by accident (for example the Milestone
// Society's layers, whose data is never committed: a build from a checkout without it has three layers fewer).
//
//   node scripts/site/missing-layers.mjs LIVE NEW     each a layers.json; "-" reads that one from stdin
//
// Prints the missing layers' keys, comma-separated, and exits 1 when there are any; exits 0 and prints nothing otherwise.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Keys of the layers in `live` that `next` does not have. */
export function missingLayers (live, next) {
  const have = new Set(next.map((l) => l.key))
  return live.map((l) => l.key).filter((k) => !have.has(k))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [livePath, nextPath] = process.argv.slice(2)
  if (!livePath || !nextPath) {
    console.error('usage: missing-layers.mjs LIVE NEW')
    process.exit(2)
  }
  const read = (p) => JSON.parse(readFileSync(p === '-' ? 0 : p, 'utf8'))
  const missing = missingLayers(read(livePath), read(nextPath))
  if (missing.length) {
    console.log(missing.join(', '))
    process.exit(1)
  }
}
