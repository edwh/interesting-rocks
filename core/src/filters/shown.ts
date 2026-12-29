import { distanceMetres, type LatLon } from '../geo/distance'
import { ACCESS_CODES, accessCode, type AccessCode } from '../places/access'
import { shownLayerIndexes, type FilterLayer } from './layers'
import type { Filters } from './state'

/** The fields of a place row that the filters read. A `PlaceRow` fits. */
export interface ShownPlace {
  id: string
  layer: number
  tier: 1 | 2
  access: AccessCode
  lat5: number
  lon5: number
}

export interface IdSet {
  has(id: string): boolean
}

/** A "Places near" start point and how far to look from it. */
export interface NearArea {
  centre: LatLon
  radiusM: number
}

/** Everything `isShown` needs, worked out once so that testing 120,000 places costs no more than it must. */
export interface ShownContext {
  shownLayers: ReadonlySet<number>
  accessShown: ReadonlySet<number>
  highlightsOnly: boolean
  hideVisited: boolean
  wantedOnly: boolean
  visitedOnly: boolean
  visited: IdSet
  wanted: IdSet
  near: NearArea | null
}

export function createShownContext(
  filters: Filters,
  layers: readonly FilterLayer[],
  visited: IdSet,
  wanted: IdSet,
  near: NearArea | null,
): ShownContext {
  const access = new Set<number>()
  for (const key of filters.accessShown) {
    const code = accessCode(key)
    if (code !== null) access.add(code)
  }
  return {
    shownLayers: shownLayerIndexes(filters, layers),
    accessShown: access,
    highlightsOnly: filters.highlightsOnly,
    hideVisited: filters.hideVisited,
    wantedOnly: filters.wantedOnly,
    visitedOnly: filters.visitedOnly,
    visited,
    wanted,
    near,
  }
}

/**
 * Whether a place is drawn and listed (WEB-025): inside the near distance if there is one; then, with "Want to
 * visit only", on the wishlist and nothing else; with "Visited only", visited and nothing else; otherwise its layer is on, its access is ticked, it is not
 * hidden as visited, and it is a highlight if highlights only is on. Search text is applied separately.
 */
export function isShown(p: ShownPlace, c: ShownContext): boolean {
  if (c.near && distanceMetres(c.near.centre, [p.lat5 / 100_000, p.lon5 / 100_000]) > c.near.radiusM) return false
  if (c.wantedOnly) return c.wanted.has(p.id)
  if (c.visitedOnly) return c.visited.has(p.id)
  return (
    c.shownLayers.has(p.layer) &&
    c.accessShown.has(p.access) &&
    !(c.hideVisited && c.visited.has(p.id)) &&
    (!c.highlightsOnly || p.tier === 1)
  )
}

/**
 * The part of the filters the places store can apply in SQL (`PlaceFilter`). What does not narrow is left out:
 * every layer on gives no `layers`, all four access values give no `access`. No layers on gives an empty
 * list, which the store reads as nothing. Visited, wishlist and the near circle are applied by the caller.
 */
export function placeFilterFor(
  f: Filters,
  layers: readonly FilterLayer[],
): { layers?: number[]; tier1Only?: boolean; access?: AccessCode[] } {
  const out: { layers?: number[]; tier1Only?: boolean; access?: AccessCode[] } = {}
  const on = shownLayerIndexes(f, layers)
  if (on.size < layers.length) out.layers = layers.filter((l) => on.has(l.idx)).map((l) => l.idx)
  if (f.highlightsOnly) out.tier1Only = true
  const access = ACCESS_CODES.filter((c) => f.accessShown.some((k) => accessCode(k) === c))
  if (access.length < ACCESS_CODES.length) out.access = access
  return out
}

/** "N of M places shown visited": M is the shown places that are not gone, N the visited ones among them (WEB-056). */
export function progress(shownPlaces: Iterable<{ id: string; access: AccessCode }>, visited: IdSet): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const p of shownPlaces) {
    if (p.access === 3) continue
    total++
    if (visited.has(p.id)) done++
  }
  return { done, total }
}
