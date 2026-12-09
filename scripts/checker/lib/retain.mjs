// Limits on kept runs: at most `keep` runs and at most `maxBytes` in the runs folder; the oldest go first; a
// protected run (the newest, the one the latest pointer names) is never removed.
import fs from 'node:fs'
import path from 'node:path'
import { folderBytes } from './util.mjs'

export function pruneRuns({ runsDir, keep, maxBytes, protect = [] }) {
  if (!fs.existsSync(runsDir)) return []
  const keepSet = new Set(protect)
  const runs = fs.readdirSync(runsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  const removed = []
  const drop = (name) => { fs.rmSync(path.join(runsDir, name), { recursive: true, force: true }); removed.push(name) }
  let left = runs.slice()
  // Oldest first, until no more than `keep` remain.
  for (const name of runs) {
    if (left.length <= keep) break
    if (keepSet.has(name)) continue
    drop(name)
    left = left.filter((x) => x !== name)
  }
  // Then oldest first while the folder is over its byte limit.
  const sizes = new Map(left.map((n) => [n, folderBytes(path.join(runsDir, n))]))
  let total = [...sizes.values()].reduce((a, b) => a + b, 0)
  for (const name of left.slice()) {
    if (total <= maxBytes) break
    if (keepSet.has(name)) continue
    total -= sizes.get(name)
    drop(name)
  }
  return removed
}
