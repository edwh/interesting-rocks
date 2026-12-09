// A small world for the engine's tests and for the trace runner: places in a real points file (made by the
// encoder, read back by the real reader), a directory and the marks.
import { encodePoints, PointsFile, type PointRecord } from '../points'
import { pointIndexOf } from './pointIndex'
import { toLat5 } from './geo'
import type { LayerInfo, MarkKind, MarksView, PhotoInfo, PlaceDirectory, PlaceInfo, PointIndex } from './types'

export const TEST_LAYERS: LayerInfo[] = [
  { idx: 0, key: 'wells', name: 'Holy wells', curated: false },
  { idx: 1, key: 'prehistoric', name: 'Prehistoric sites', curated: false },
  { idx: 2, key: 'goldsworthy', name: 'Andy Goldsworthy', curated: true },
  { idx: 3, key: 'plaques', name: 'Plaques', curated: false },
]

export interface WorldPlace {
  n: number
  id: string
  name?: string
  kind?: string | null
  layer: number
  lat: number
  lon: number
  tier?: number
  access?: number
  approx?: boolean
  photo?: PhotoInfo | null
}

export interface World {
  index: PointIndex
  directory: PlaceDirectory
}

const HASH = '00'.repeat(32)

export function buildWorld(places: readonly WorldPlace[], layers: readonly LayerInfo[] = TEST_LAYERS): World {
  const records: PointRecord[] = places.map((p) => ({
    n: p.n,
    lat5: toLat5(p.lat),
    lon5: toLat5(p.lon),
    layer: p.layer,
    access: p.access ?? 0,
    tier: p.tier ?? 1,
    photo: (p.photo ?? null) !== null,
    approx: p.approx === undefined ? null : p.approx ? 1 : 0,
  }))
  const file = PointsFile.parse(encodePoints(records, { layerCount: layers.length, contentHash: HASH }))
  const byN = new Map<number, WorldPlace>(places.map((p) => [p.n, p]))
  const byId = new Map<string, number>(places.map((p) => [p.id, p.n]))
  const directory: PlaceDirectory = {
    layers: () => layers,
    place(n): PlaceInfo | null {
      const p = byN.get(n)
      if (!p) return null
      return { n: p.n, id: p.id, name: p.name ?? p.id, kind: p.kind ?? null, layerIdx: p.layer, lat5: toLat5(p.lat), lon5: toLat5(p.lon) }
    },
    nOfIds(ids) {
      const out = new Map<string, number>()
      for (const id of ids) {
        const n = byId.get(id)
        if (n !== undefined) out.set(id, n)
      }
      return out
    },
    photo: (n) => byN.get(n)?.photo ?? null,
  }
  return { index: pointIndexOf(file, { dataVersion: 'test', contentHash: HASH }), directory }
}

/** Marks held as sets of row numbers. */
export class SetMarks implements MarksView {
  readonly sets: Record<MarkKind, Set<number>> = { visited: new Set(), wanted: new Set(), hidden: new Set() }
  constructor(init: Partial<Record<MarkKind, number[]>> = {}) {
    for (const k of ['visited', 'wanted', 'hidden'] as const) for (const n of init[k] ?? []) this.sets[k].add(n)
  }
  has(kind: MarkKind, n: number): boolean {
    return this.sets[kind].has(n)
  }
}

/** Metres in one degree of latitude on the engine's sphere. */
export const METRES_PER_DEG = 111194.9266

/** The latitude `metres` north (or south, when negative) of `lat`. */
export function northBy(lat: number, metres: number): number {
  return Math.round((lat + metres / METRES_PER_DEG) * 1e7) / 1e7
}
