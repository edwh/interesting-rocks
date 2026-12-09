// Small layers and places for the tests of the browse screens. Not shipped: only tests import it.
import type { LayerRow, NearRow, PlaceRow } from '@rocks/core/ports'
import type { ListContext, ListPlace } from './model'

export function layerRow(o: Partial<LayerRow> & { idx: number; key: string; name: string }): LayerRow {
  return {
    icon: 'star', family: 'art', color: '#e34948', ink: '#ffffff', description: '', source: '', licence: '',
    attribution: '', fetched: null, curated: false, compact: false, defaultOn: true, defaultAccess: 0,
    placeCount: 0, tier1Count: 0, photoCount: 0, urlPrefixes: null, kinds: null, ...o,
  }
}

export const LAYERS: LayerRow[] = [
  layerRow({ idx: 0, key: 'art', name: 'Andy Goldsworthy', family: 'art', description: 'Sheepfolds and arches' }),
  layerRow({ idx: 1, key: 'wells', name: 'Holy wells', family: 'old', description: 'Springs with a story', kinds: { I: 'Grade I listed' } }),
  layerRow({ idx: 2, key: 'rocks', name: 'Interesting rocks', family: 'nature', description: 'Erratics and tors', defaultOn: false }),
]

let counter = 0
export function place(o: Partial<PlaceRow> & { id: string; name: string; layer: number }): ListPlace {
  counter++
  return {
    n: counter, tier: 1, access: 0, approx: null, photos: 0, lat5: 5400000, lon5: -250000,
    kind: null, grade: null, place: null, seen: null, ...o,
  }
}

export function near(p: ListPlace, distM: number): NearRow {
  return { ...p, distM } as NearRow
}

export function context(o: Partial<ListContext> = {}): ListContext {
  return { layers: LAYERS, visited: new Map(), wanted: new Set(), units: 'mi', ...o }
}
