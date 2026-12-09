// Where the map goes when the list or Places near changes what is shown (ux.md S-06, S-07). Pure: it returns what to
// do and the map does it.
import { parseSearch, searchMapAction } from '@rocks/core/filters'
import { boundsForRadius } from '@rocks/core/geo'
import type { LatLon, LatLonBounds } from '@rocks/core/geo'

export type ViewMove =
  | { kind: 'fly'; point: LatLon; minZoom: number }
  | { kind: 'fit'; bounds: LatLonBounds; padding: number; maxZoom?: number }

const at = (p: { lat5: number; lon5: number }): LatLon => [p.lat5 / 100_000, p.lon5 / 100_000]

/** The box round some places, or null for none. */
export function boundsOfPlaces(places: readonly { lat5: number; lon5: number }[]): LatLonBounds | null {
  if (places.length === 0) return null
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const p of places) {
    const [lat, lon] = at(p)
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    minLon = Math.min(minLon, lon)
    maxLon = Math.max(maxLon, lon)
  }
  return { minLat, maxLat, minLon, maxLon }
}

/** A search that has settled: one hit is zoomed to (at 14 or closer), several are fitted (40 px, up to 14), none stays put (WEB-032). */
export function moveForSearch(text: string, hits: readonly { lat5: number; lon5: number }[]): ViewMove | null {
  const action = searchMapAction(parseSearch(text), hits.length)
  if (action.kind === 'zoom' && hits[0] !== undefined) return { kind: 'fly', point: at(hits[0]), minZoom: action.minZoom }
  if (action.kind === 'fit') {
    const bounds = boundsOfPlaces(hits)
    return bounds === null ? null : { kind: 'fit', bounds, padding: action.padding, maxZoom: action.maxZoom }
  }
  return null
}

/** A start point chosen or its distance changed: fit the circle with 24 px of room (WEB-044). */
export function moveForNear(centre: LatLon, radiusM: number): ViewMove {
  return { kind: 'fit', bounds: boundsForRadius(centre, radiusM), padding: 24 }
}

/** Want to visit only turned on: fit the map to the list, 40 px, no closer than zoom 12 (WEB-023). Null for an empty list. */
export function moveForWishlist(places: readonly { lat5: number; lon5: number }[]): ViewMove | null {
  const bounds = boundsOfPlaces(places)
  return bounds === null ? null : { kind: 'fit', bounds, padding: 40, maxZoom: 12 }
}

/** A row tapped: the map centres on it at zoom 14 or closer (the card opens and the list closes). */
export function moveForRow(place: { lat5: number; lon5: number }): ViewMove {
  return { kind: 'fly', point: at(place), minZoom: 14 }
}
