// The messages between the main thread and the clustering worker, and the numbers the map's rules use
// (architecture.md 9.2, 9.3). No code here, so the worker and the client import it without pulling in each other.

/** From this many items in a reply the map draws on one canvas; at or below it, DOM markers (D-ARCH-24). */
export const DOM_MAX = 300
/** Hysteresis: back from canvas to DOM only when the reply is below this (so a count near 300 does not flicker). */
export const DOM_BACK = 240
/** The most items one reply holds. A larger answer is cut to the nearest to the middle of the view. */
export const CANVAS_MAX = 8000
/** Pins closer than this many pixels gather (WEB-063); Supercluster's `radius` with `extent` 256. */
export const CLUSTER_RADIUS_PX = 44
/** No clustering from zoom 14: Supercluster's `maxZoom` is one below. */
export const CLUSTER_MAX_ZOOM = 13

/** Numbers in one packed item of the `Float64Array` a `clusters` reply carries. */
export const ITEM_STRIDE = 7
export const ITEM_PLACE = 0
export const ITEM_CLUSTER = 1

/** Which places the map shows. The stores publish it, the worker applies it in one pass over the points. */
export interface PinFilter {
  /** layers.idx of every layer shown (already combined from the person's choices and the manifest defaults). */
  layers: number[]
  /** Tier 1 only. */
  highlightsOnly: boolean
  /** Bit i set means access value i is shown (0 open, 1 limited, 2 unknown, 3 gone). */
  accessMask: number
  hideVisited: boolean
  wantedOnly: boolean
  /** Only visited places, whatever else is set (the rows are `visited`). */
  visitedOnly?: boolean
  /** Sorted row numbers of visited places; used only when `hideVisited` or `visitedOnly`. */
  visited: Uint32Array
  /** Sorted row numbers of places on the wishlist; used only when `wantedOnly`. */
  wanted: Uint32Array
  /** Places near: only points within the radius of the start point. */
  near?: { lat5: number; lon5: number; radiusM: number }
  /** A search result: only these rows (the caller caps it at 20,000). Need not be sorted. */
  rows?: Uint32Array
}

/** west, south, east, north in degrees. */
export type Bbox = [number, number, number, number]

export type ToWorker =
  | { t: 'init'; points: ArrayBuffer; layerCount: number }
  | { t: 'filter'; epoch: number; spec: PinFilter }
  | { t: 'clusters'; seq: number; epoch: number; bbox: Bbox; zoom: number }
  | { t: 'expand'; seq: number; epoch: number; clusterId: number }
  | { t: 'dispose' }

export type FromWorker =
  | { t: 'ready'; n: number; ms: number }
  | { t: 'filtered'; epoch: number; passing: number; ms: number }
  | { t: 'clusters'; seq: number; epoch: number; items: Float64Array; total: number }
  | { t: 'expandZoom'; seq: number; epoch: number; zoom: number }
  | { t: 'error'; where: string; message: string }

/** What a `clusters` reply says, with the packed items still packed. */
export interface ClusterReply {
  items: Float64Array
  /** How many items there were before any cut to `CANVAS_MAX`. */
  total: number
}

/** One place or cluster read out of the packed array. */
export type MapItem =
  | { kind: 'place'; lat: number; lon: number; row: number; layer: number; access: number; tier: number }
  | { kind: 'cluster'; lat: number; lon: number; count: number; id: number }

export function itemCount(items: Float64Array): number {
  return Math.floor(items.length / ITEM_STRIDE)
}

/** The i-th item of a packed array. */
export function unpackItem(items: Float64Array, i: number): MapItem {
  const o = i * ITEM_STRIDE
  const lat = items[o + 1] as number
  const lon = items[o + 2] as number
  if (items[o] === ITEM_CLUSTER) return { kind: 'cluster', lat, lon, count: items[o + 3] as number, id: items[o + 4] as number }
  return { kind: 'place', lat, lon, row: items[o + 3] as number, layer: items[o + 4] as number, access: items[o + 5] as number, tier: items[o + 6] as number }
}

export function unpackItems(items: Float64Array): MapItem[] {
  const out: MapItem[] = []
  for (let i = 0, n = itemCount(items); i < n; i++) out.push(unpackItem(items, i))
  return out
}
