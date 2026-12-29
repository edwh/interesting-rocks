// Which points pass a PinFilter, decided in one pass over typed columns (architecture.md 9.2, data.md 2.3).
// Pure: no DOM, no worker API, so the worker, the main-thread fallback and the tests all run this same function.
import { distanceM5 } from '@rocks/core/points'
import type { PointsFile } from '@rocks/core/points'
import type { PinFilter } from './protocol'

/** The points file as columns, one typed array per field (the layout the worker keeps in memory). */
export interface Columns {
  lat5: Int32Array
  lon5: Int32Array
  row: Uint32Array
  layer: Uint8Array
  tier: Uint8Array
  access: Uint8Array
}

/** Reads every record once into columns. */
export function readColumns(file: PointsFile): Columns {
  const n = file.recordCount
  const c: Columns = {
    lat5: new Int32Array(n),
    lon5: new Int32Array(n),
    row: new Uint32Array(n),
    layer: new Uint8Array(n),
    tier: new Uint8Array(n),
    access: new Uint8Array(n),
  }
  let i = 0
  file.forEach((row, lat5, lon5, layer, access, tier) => {
    c.row[i] = row
    c.lat5[i] = lat5
    c.lon5[i] = lon5
    c.layer[i] = layer
    c.access[i] = access
    c.tier[i] = tier
    i++
  })
  return c
}

/** Whether a sorted array holds the value (binary search). */
export function hasSorted(sorted: Uint32Array, v: number): boolean {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const m = sorted[mid] as number
    if (m < v) lo = mid + 1
    else hi = mid
  }
  return lo < sorted.length && sorted[lo] === v
}

function sortedCopy(a: Uint32Array): Uint32Array {
  for (let i = 1; i < a.length; i++) if ((a[i] as number) < (a[i - 1] as number)) return a.slice().sort()
  return a
}

/** Metres in one 1e-5 degree of latitude, a little under the true value so the box test never drops a place. */
const M_PER_LAT5 = 1.1

/**
 * One byte per point: 1 when the point passes. `passing` is how many did. Every condition must hold. An access value
 * of 32 or more can never be shown (the mask is 32 bits wide).
 */
export function passMask(c: Columns, f: PinFilter): { mask: Uint8Array; passing: number } {
  const n = c.row.length
  const mask = new Uint8Array(n)
  const layerOn = new Uint8Array(256)
  for (const l of f.layers) if (l >= 0 && l < 256) layerOn[l] = 1
  const visited = f.hideVisited ? sortedCopy(f.visited) : null
  const only = f.wantedOnly ? sortedCopy(f.wanted) : f.visitedOnly ? sortedCopy(f.visited) : null
  const rows = f.rows ? sortedCopy(f.rows) : null
  const near = f.near
  let boxLa = 0
  let boxLo = 0
  if (near) {
    boxLa = Math.ceil(near.radiusM / M_PER_LAT5) + 1
    const cos = Math.max(0.01, Math.cos((near.lat5 / 1e5) * (Math.PI / 180)))
    boxLo = Math.ceil(near.radiusM / (M_PER_LAT5 * cos)) + 1
  }
  let passing = 0
  for (let i = 0; i < n; i++) {
    const row = c.row[i] as number
    if (only !== null) {
      // Want to visit only shows the wishlist and nothing else, and Visited only the visited places: layer, tier, access and hide visited are not asked
      // (WEB-023, WEB-025; core isShown). The start point and typed words below still narrow it.
      if (!hasSorted(only, row)) continue
    } else {
      if (layerOn[c.layer[i] as number] === 0) continue
      if (f.highlightsOnly && c.tier[i] !== 1) continue
      const a = c.access[i] as number
      if (a >= 32 || ((f.accessMask >>> a) & 1) === 0) continue
      if (visited !== null && hasSorted(visited, row)) continue
    }
    if (rows !== null && !hasSorted(rows, row)) continue
    if (near) {
      const la = c.lat5[i] as number
      const lo = c.lon5[i] as number
      if (Math.abs(la - near.lat5) > boxLa || Math.abs(lo - near.lon5) > boxLo) continue
      if (distanceM5(near.lat5, near.lon5, la, lo) > near.radiusM) continue
    }
    mask[i] = 1
    passing++
  }
  return { mask, passing }
}
