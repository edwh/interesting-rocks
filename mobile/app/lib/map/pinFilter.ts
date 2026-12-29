// The PinFilter the cluster engine takes, built from the stores' state (architecture.md 9.2, 9.4). Pure except
// rowsFromIds, which asks the places store to turn place ids into row numbers.
import { isLayerOn } from '@rocks/core/filters'
import type { FilterLayer, Filters, NearArea } from '@rocks/core/filters'
import { toLat5 } from '@rocks/core/geo'
import { ACCESS_KEYS } from '@rocks/core/places'
import type { PinFilter } from './protocol'

/** Row numbers as the engine wants them: whole, positive, ascending, once each. */
export function sortedRows(rows: Iterable<number>): Uint32Array {
  const set = new Set<number>()
  for (const r of rows) if (Number.isInteger(r) && r > 0 && r <= 0xffffffff) set.add(r)
  return Uint32Array.from(set).sort()
}

export interface PinFilterInput {
  filters: Filters
  layers: readonly FilterLayer[]
  /** Row numbers of visited places (the marks store gives ids; see rowsFromIds). */
  visitedRows?: Iterable<number>
  wantedRows?: Iterable<number>
  /** Places near: the circle, or null/undefined when there is no start point. */
  near?: NearArea | null
  /** A text search's result, or null/undefined when none is active. */
  searchRows?: Iterable<number> | null
}

export function buildPinFilter(i: PinFilterInput): PinFilter {
  const f = i.filters
  let accessMask = 0
  ACCESS_KEYS.forEach((k, code) => {
    if (f.accessShown.includes(k)) accessMask |= 1 << code
  })
  const spec: PinFilter = {
    layers: i.layers.filter((l) => isLayerOn(f, l)).map((l) => l.idx),
    highlightsOnly: f.highlightsOnly,
    accessMask,
    hideVisited: f.hideVisited,
    wantedOnly: f.wantedOnly,
    visitedOnly: f.visitedOnly,
    visited: sortedRows(i.visitedRows ?? []),
    wanted: sortedRows(i.wantedRows ?? []),
  }
  if (i.near) spec.near = { lat5: toLat5(i.near.centre[0]), lon5: toLat5(i.near.centre[1]), radiusM: i.near.radiusM }
  if (i.searchRows) spec.rows = sortedRows(i.searchRows)
  return spec
}

/**
 * Place ids to row numbers for the visited and wanted sets. A store that cannot answer gives no rows, so the pins
 * are drawn without badges and the next marks change asks again (architecture.md 6.2, AU-BOOT-08).
 */
export async function rowsFromIds(
  places: { numbersForIds(ids: readonly string[]): Promise<Map<string, number>> },
  ids: ReadonlySet<string>,
  onError?: (e: unknown) => void,
): Promise<Uint32Array> {
  if (ids.size === 0) return new Uint32Array(0)
  try {
    return sortedRows((await places.numbersForIds([...ids])).values())
  } catch (e) {
    onError?.(e)
    return new Uint32Array(0)
  }
}
