// Reading every place a question matches when the store gives at most a fixed number at a time (data.md 8.2: 5,000 for a
// box and for a search). The box is cut in four, again and again, until every part is answered whole. Order does not
// matter to the callers: the list sorts for itself and the map only needs the set. A part that holds one point and is
// still full is taken as it is (no two places share a position in the data, and a cut there could not be cut further).
import { BOUNDS, coveringBox, distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'
import type { Box, PlaceFilter, PlaceRow, PlacesStore, SearchRequest } from '@rocks/core/ports'

/** What one store call may give: a box returns this many rows, a search this many numbers. */
export const PAGE = 5000

/** The four parts of a box (fewer when it is one position wide or high), together exactly the box. */
export function quarters(b: Box): Box[] {
  const splitLa = b.la1 > b.la0
  const splitLo = b.lo1 > b.lo0
  const midLa = Math.floor((b.la0 + b.la1) / 2)
  const midLo = Math.floor((b.lo0 + b.lo1) / 2)
  const las: [number, number][] = splitLa ? [[b.la0, midLa], [midLa + 1, b.la1]] : [[b.la0, b.la1]]
  const los: [number, number][] = splitLo ? [[b.lo0, midLo], [midLo + 1, b.lo1]] : [[b.lo0, b.lo1]]
  return las.flatMap(([la0, la1]) => los.map(([lo0, lo1]) => ({ la0, la1, lo0, lo1 })))
}

/** Asks `read` for the box and, for every part that came back full, for its four quarters, and joins the answers. */
async function drain<T>(start: Box, read: (b: Box) => Promise<{ items: T[]; truncated: boolean }>): Promise<T[]> {
  const out: T[] = []
  const todo: Box[] = [start]
  while (todo.length > 0) {
    const b = todo.pop() as Box
    const got = await read(b)
    const parts = got.truncated ? quarters(b) : []
    if (parts.length <= 1) out.push(...got.items)
    else todo.push(...parts)
  }
  return out
}

/** Every place in `box` that passes the filter. */
export function placesIn(store: PlacesStore, box: Box, filter: PlaceFilter): Promise<PlaceRow[]> {
  return drain(box, async (b) => {
    const r = await store.box(b, filter, PAGE)
    return { items: r.rows, truncated: r.truncated }
  })
}

/** Every row number a search matches, inside `box` when one is given. */
export function searchAll(store: PlacesStore, request: Omit<SearchRequest, 'cap' | 'box'>, box?: Box): Promise<number[]> {
  return drain(box ?? { ...BOUNDS }, async (b) => {
    const r = await store.search({ ...request, box: b, cap: PAGE })
    return { items: r.ns, truncated: r.truncated }
  })
}

const at = (p: { lat5: number; lon5: number }): LatLon => [p.lat5 / 100_000, p.lon5 / 100_000]

/** The box that holds the circle, or null when it lies outside the data. */
export function circleBox(centre: LatLon, radiusM: number): Box | null {
  return coveringBox(Math.round(centre[0] * 100_000), Math.round(centre[1] * 100_000), radiusM)
}

/** Every place that passes the filter and lies inside the circle (not only the nearest few hundred). */
export async function placesInCircle(store: PlacesStore, centre: LatLon, radiusM: number, filter: PlaceFilter): Promise<PlaceRow[]> {
  const box = circleBox(centre, radiusM)
  if (box === null) return []
  return (await placesIn(store, box, filter)).filter((p) => distanceMetres(centre, at(p)) <= radiusM)
}
