// Limits on what the checker keeps besides its runs (retain.mjs): the backups of accepts (each holds data/layers and
// the accepted work files, some 80 to 130 MB), the notes log and the AI step's verdicts.
import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson, DAY_MS } from './util.mjs'

/** Keep the newest `keep` accepts (by the time they were made); older ones go. Returns the removed ids. */
export function pruneAccepts({ dir, keep, protect = [] }) {
  if (!fs.existsSync(dir)) return []
  const all = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  const created = Object.fromEntries(all.map((x) => [x, readJson(path.join(dir, x, 'manifest.json'), {}).created || '']))
  const newestFirst = all.sort((a, b) => (created[a] < created[b] ? 1 : created[a] > created[b] ? -1 : a < b ? 1 : -1))
  const removed = []
  for (const x of newestFirst.slice(keep)) {
    if (protect.includes(x)) continue
    fs.rmSync(path.join(dir, x), { recursive: true, force: true })
    removed.push(x)
  }
  return removed.sort()
}

/** Lines of the notes log older than `days` go (each line starts with its ISO time). */
export function pruneNotes(file, now, days) {
  if (!fs.existsSync(file)) return 0
  const cut = new Date(now.getTime() - days * DAY_MS).toISOString()
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const kept = lines.filter((l) => !/^\d{4}-\d\d-\d\dT/.test(l) || l.slice(0, 24) >= cut)
  if (kept.length !== lines.length) fs.writeFileSync(file, kept.map((l) => l + '\n').join(''))
  return lines.length - kept.length
}

/** Verdicts older than `days` go; an item that comes up again after that is judged again. */
export function pruneJudged(file, now, days) {
  if (!fs.existsSync(file)) return 0
  const cut = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10)
  const judged = readJson(file, {})
  const kept = Object.fromEntries(Object.entries(judged).filter(([, v]) => !v?.date || v.date >= cut))
  const n = Object.keys(judged).length - Object.keys(kept).length
  if (n) writeJson(file, kept)
  return n
}
