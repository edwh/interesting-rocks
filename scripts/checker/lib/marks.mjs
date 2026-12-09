// What a phone would do with a person's mark (visited, wishlist) on a place that changed, by the reconciliation
// rules of docs/app/design/data.md section 7.2. This is a forecast for the report; the app's own code
// (core/src/data/reconcile.ts) is what runs on phones.
import { fold } from '../../../core/src/text/fold.ts'
import { metres } from './util.mjs'

export const SAME_PLACE_MAX_M = 30
export const SAME_NAME_MAX_M = 2000
export const CANDIDATE_RADIUS_M = 150

const CELL = 0.01 // degrees; a cell is about 1.1 km by 0.7 km, so a 150 m search needs only the cells next door

/** An index of places by id and by position. */
export function placeIndex(records) {
  const byId = new Map()
  const grid = new Map()
  for (const r of records) {
    if (!r || !r.id || !Array.isArray(r.ll)) continue
    byId.set(r.id, r)
    const k = `${Math.floor(r.ll[0] / CELL)},${Math.floor(r.ll[1] / CELL)}`
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(r)
  }
  return {
    byId,
    within(ll, radius) {
      const out = []
      const [a, b] = [Math.floor(ll[0] / CELL), Math.floor(ll[1] / CELL)]
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const r of grid.get(`${a + i},${b + j}`) || []) {
          const d = metres(ll, r.ll)
          if (d <= radius) out.push({ r, d })
        }
      }
      return out
    },
  }
}

/**
 * old: { id, name, ll } as a phone's snapshot would hold it (the committed record). ctx: { index, aliases }.
 * Returns { verdict: 'kept' | 'carried' | 'orphaned', how?: 'alias' | 'auto' | 'confirm', to?, reason?, distanceM? }.
 */
export function markVerdict(old, { index, aliases = {} }) {
  const row = index.byId.get(old.id)
  let reused = false
  if (row) {
    const d = metres(old.ll, row.ll)
    if ((fold(old.name) === fold(row.name) && d <= SAME_NAME_MAX_M) || d <= SAME_PLACE_MAX_M) return { verdict: 'kept', distanceM: Math.round(d) }
    reused = true
  }
  const a = aliases[old.id]
  if (a && index.byId.has(a)) return { verdict: 'carried', how: 'alias', to: a }
  const name = fold(old.name)
  const cands = index.within(old.ll, CANDIDATE_RADIUS_M)
    .filter(({ r }) => r.id !== old.id && fold(r.name) === name)
    .sort((p, q) => p.d - q.d || (p.r.id < q.r.id ? -1 : 1))
  if (cands.length === 1) return { verdict: 'carried', how: 'auto', to: cands[0].r.id, distanceM: Math.round(cands[0].d) }
  if (cands.length > 1) return { verdict: 'carried', how: 'confirm', to: cands[0].r.id, distanceM: Math.round(cands[0].d) }
  return { verdict: 'orphaned', reason: reused ? 'reused' : 'removed' }
}
