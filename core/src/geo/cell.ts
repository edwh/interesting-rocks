// The grid cell of a place (data.md section 1.6). The data build imports this file directly, as it does
// text/fold.ts, so it uses only syntax Node can run by stripping types and imports nothing. A change to any
// constant here changes every stored cell number and needs a new schemaVersion and pointsFormat.
//
// Positions are integers of 1e-5 degree ("lat5", "lon5"). A cell is 0.01 degree of latitude by 0.02 degree of
// longitude, numbered row * STRIDE + column from an origin south-west of the data.

export const ORIGIN_LAT5 = 4900000 // 49.0 degrees north
export const ORIGIN_LON5 = -1100000 // 11.0 degrees west
export const CELL_LAT5 = 1000 // 0.01 degree of latitude (1.11 km)
export const CELL_LON5 = 2000 // 0.02 degree of longitude (1.4 km at 51 degrees north)
export const STRIDE = 2048 // cells per grid row; the largest column is 650

/** The data bounds the build enforces: latitude 49.8 to 61, longitude -10.7 to 2. */
export const BOUNDS = { la0: 4980000, la1: 6100000, lo0: -1070000, lo1: 200000 } as const

/** More rows than this and a box query falls back to a scan on lat5 and lon5. */
export const MAX_BOX_ROWS = 128

/** Metres in 1e-5 degree of latitude. */
export const METRES_PER_LAT5 = 1.1132

/** A box in integers of 1e-5 degree, both ends inclusive. */
export interface Box {
  la0: number
  la1: number
  lo0: number
  lo1: number
}

/** An inclusive range of cell numbers. */
export type CellRange = readonly [number, number]

/** What to run for a box: nothing, one range of cells per grid row, or a scan on position. */
export type BoxPlan =
  | { kind: 'none' }
  | { kind: 'ranges'; ranges: CellRange[]; box: Box }
  | { kind: 'scan'; box: Box }

export function rowOf(lat5: number): number {
  return Math.floor((lat5 - ORIGIN_LAT5) / CELL_LAT5)
}

export function colOf(lon5: number): number {
  return Math.floor((lon5 + 1100000) / CELL_LON5)
}

/** The cell number of a position: `row * 2048 + col`. */
export function cellOf(lat5: number, lon5: number): number {
  return rowOf(lat5) * STRIDE + colOf(lon5)
}

/** The box cut down to the data bounds; null when nothing is left. */
export function clampBox(box: Box): Box | null {
  const la0 = Math.max(box.la0, BOUNDS.la0)
  const la1 = Math.min(box.la1, BOUNDS.la1)
  const lo0 = Math.max(box.lo0, BOUNDS.lo0)
  const lo1 = Math.min(box.lo1, BOUNDS.lo1)
  if (la0 > la1 || lo0 > lo1) return null
  return { la0, la1, lo0, lo1 }
}

/**
 * The cell ranges to ask for to cover a box: clamp to the bounds (empty means no query), then one range per grid
 * row. More than MAX_BOX_ROWS rows gives the scan fallback, so a query never carries more than 2 * 128 + 5
 * parameters. The `box` in the answer is the clamped box, which the query's lat5 and lon5 tests also use.
 */
export function boxCellRanges(box: Box): BoxPlan {
  const b = clampBox(box)
  if (b === null) return { kind: 'none' }
  const r0 = rowOf(b.la0)
  const r1 = rowOf(b.la1)
  if (r1 - r0 + 1 > MAX_BOX_ROWS) return { kind: 'scan', box: b }
  const c0 = colOf(b.lo0)
  const c1 = colOf(b.lo1)
  const ranges: CellRange[] = []
  for (let r = r0; r <= r1; r++) ranges.push([r * STRIDE + c0, r * STRIDE + c1])
  return { kind: 'ranges', ranges, box: b }
}

/**
 * The box that surely holds every place within `radiusM` metres of a centre, clamped to the bounds. Used by the
 * nearest-N loop (the first radius is 1000 m and it doubles) and by the radius search of the points file. The
 * longitude half-width grows with 1 / cos(latitude); the equirectangular box is a little wider than the circle.
 */
export function boxAround(lat5: number, lon5: number, radiusM: number): Box | null {
  const cosLat = Math.cos(((lat5 / 1e5) * Math.PI) / 180)
  const dla5 = Math.ceil(radiusM / METRES_PER_LAT5)
  const dlo5 = Math.ceil(radiusM / (METRES_PER_LAT5 * cosLat))
  return clampBox({ la0: lat5 - dla5, la1: lat5 + dla5, lo0: lon5 - dlo5, lo1: lon5 + dlo5 })
}

/**
 * A box that holds every place within `radiusM` metres of a centre, whatever the radius: the longitude half-width
 * is the exact extent of a circle on the sphere, asin(sin(r / R) / cos(latitude)), where `boxAround` scales by
 * 1 / cos(latitude) alone and misses places near the east and west edges of a circle of some kilometres (the
 * widest part of the circle lies north of its centre). The points file's radius search uses this one; the exact
 * distance test decides each place, so a box that is a little too wide costs only a few extra records.
 */
export function coveringBox(lat5: number, lon5: number, radiusM: number): Box | null {
  const R = 6371000
  const angle = radiusM / R
  const cosLat = Math.cos(((lat5 / 1e5) * Math.PI) / 180)
  const dla5 = Math.ceil(((angle * 180) / Math.PI) * 1e5) + 1
  const ratio = Math.sin(angle) / cosLat
  const dlo5 = ratio >= 1 ? 36000000 : Math.ceil(((Math.asin(ratio) * 180) / Math.PI) * 1e5) + 1
  return clampBox({ la0: lat5 - dla5, la1: lat5 + dla5, lo0: lon5 - dlo5, lo1: lon5 + dlo5 })
}
