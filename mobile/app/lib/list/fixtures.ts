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

// ---- a places store held in memory, for the list queries ------------------------------------------------------

import { distanceMetres } from '@rocks/core/geo'
import { matchesSearch, parseSearch, placeSearchText } from '@rocks/core/filters'
import type { Box, PlaceCard, PlaceFilter, PlacesStore, SearchRequest } from '@rocks/core/ports'

function passes(p: PlaceRow, f: PlaceFilter): boolean {
  if (f.layers && !f.layers.includes(p.layer)) return false
  if (f.tier1Only && p.tier !== 1) return false
  if (f.access && !f.access.includes(p.access)) return false
  return true
}
const inBox = (p: PlaceRow, b: Box): boolean => p.lat5 >= b.la0 && p.lat5 <= b.la1 && p.lon5 >= b.lo0 && p.lon5 <= b.lo1

/** The parts of PlacesStore the list uses, brute force over an array. `calls` records each method asked. */
export class MemoryPlaces {
  readonly calls: string[] = []
  readonly artists = new Map<number, string>()
  constructor(readonly rows: ListPlace[], readonly layers = LAYERS) {}
  get info() {
    return { layers: this.layers }
  }
  // The limits are the real store's (data.md 8.2): a box gives at most 5,000 rows, a nearest query 500, a search 5,000.
  async box(b: Box, f: PlaceFilter, limit: number, o: { nearTo?: { lat5: number; lon5: number } } = {}) {
    this.calls.push('box')
    if (limit < 1 || limit > 5000) throw new RangeError(`box: limit ${limit} is not 1 to 5000`)
    let all = this.rows.filter((p) => inBox(p, b) && passes(p, f))
    const c = o.nearTo
    if (c !== undefined) {
      const at: [number, number] = [c.lat5 / 100_000, c.lon5 / 100_000]
      const d = (p: PlaceRow) => distanceMetres(at, [p.lat5 / 100_000, p.lon5 / 100_000])
      all = [...all].sort((x, y) => d(x) - d(y) || x.n - y.n)
    }
    return { rows: all.slice(0, limit), truncated: all.length > limit }
  }
  async countBox(b: Box, f: PlaceFilter) {
    this.calls.push('countBox')
    return this.rows.filter((p) => inBox(p, b) && passes(p, f)).length
  }
  async nearest(c: { lat5: number; lon5: number }, n: number, f: PlaceFilter, o?: { maxRadiusM?: number }) {
    this.calls.push('nearest')
    if (n < 1 || n > 500) throw new RangeError(`nearest: n ${n} is not 1 to 500`)
    const at: [number, number] = [c.lat5 / 100_000, c.lon5 / 100_000]
    return this.rows
      .filter((p) => passes(p, f))
      .map((p) => ({ ...p, distM: distanceMetres(at, [p.lat5 / 100_000, p.lon5 / 100_000]) }))
      .filter((p) => o?.maxRadiusM === undefined || p.distM <= o.maxRadiusM)
      .sort((a, b) => a.distM - b.distM)
      .slice(0, n) as NearRow[]
  }
  async byIds(ids: readonly string[]) {
    this.calls.push('byIds')
    return this.rows.filter((p) => ids.includes(p.id))
  }
  async byNumbers(ns: readonly number[]) {
    this.calls.push('byNumbers')
    return this.rows.filter((p) => ns.includes(p.n))
  }
  async numbersForIds(ids: readonly string[]) {
    return new Map(this.rows.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.n] as const))
  }
  private matches(q: SearchRequest): ListPlace[] {
    const query = parseSearch(q.text)
    return this.rows.filter(
      (p) =>
        matchesSearch(placeSearchText({ name: p.name, place: p.place, kind: p.kind, artist: this.artists.get(p.n) }), query) &&
        (q.scope === 'everything' || passes(p, q.filter ?? {})) &&
        (!q.box || inBox(p, q.box)) &&
        (!q.restrictTo || q.restrictTo.includes(p.n)),
    )
  }
  async search(q: SearchRequest) {
    this.calls.push('search')
    let all = this.matches(q)
    if (q.order === 'shortest') all = [...all].sort((a, b) => a.name.length - b.name.length || a.n - b.n)
    const cap = Math.min(Math.max(1, q.cap), 5000)
    return { ns: all.slice(0, cap).map((p) => p.n), truncated: all.length > cap }
  }
  async countSearch(q: SearchRequest) {
    this.calls.push('countSearch')
    return this.matches(q).length
  }
  async card(n: number): Promise<PlaceCard | null> {
    this.calls.push('card')
    const p = this.rows.find((r) => r.n === n)
    if (!p) return null
    return { place: p, photos: [], detail: { artist: this.artists.get(n) ?? null, author: null } as PlaceCard['detail'] }
  }
  asStore(): PlacesStore {
    return this as unknown as PlacesStore
  }
}

// ---- a browse source with state a test can change ------------------------------------------------------------

import { reactive } from 'vue'
import type { Box as PortBox } from '@rocks/core/ports'
import type { LatLon, LatLonBounds } from '@rocks/core/geo'
import type { Units } from '@rocks/core/format'
import type { BrowseSource } from './browse'

export interface FakeBrowseState {
  units: Units
  position: LatLon | null
  box: PortBox | null
  centre: LatLon | null
  visited: Map<string, string>
  visitedByLayer: Map<string, number>
  wanted: Set<string>
  online: boolean
  dataVersion: string
  places: MemoryPlaces | null
}

/** A BrowseSource over a MemoryPlaces whose state is reactive, recording the map's moves. */
export function fakeBrowse(places: MemoryPlaces | null, o: Partial<FakeBrowseState> = {}) {
  const state = reactive<FakeBrowseState>({
    units: 'mi', position: null, box: { la0: 5400000, la1: 5410000, lo0: -260000, lo1: -240000 }, centre: [54.05, -2.5],
    visited: new Map(), visitedByLayer: new Map(), wanted: new Set(), online: true, dataVersion: 'v1', places, ...o,
  }) as FakeBrowseState
  const moves: ({ kind: 'fly'; point: LatLon; minZoom: number } | { kind: 'fit'; bounds: LatLonBounds; padding: number; maxZoom?: number })[] = []
  const source: BrowseSource = {
    places: () => (state.places ? state.places.asStore() : null),
    layers: () => LAYERS,
    units: () => state.units,
    position: () => state.position,
    view: () => ({ box: state.box, centre: state.centre }),
    visited: () => state.visited,
    visitedByLayer: () => state.visitedByLayer,
    wanted: () => state.wanted,
    online: () => state.online,
    dataVersion: () => state.dataVersion,
    map: {
      flyTo: (point, minZoom) => moves.push({ kind: 'fly', point, minZoom }),
      fit: (bounds, opt) => moves.push({ kind: 'fit', bounds, ...opt }),
    },
    siteUrl: () => 'https://edwh.github.io/interesting-rocks/',
  }
  return { state, source, moves }
}
