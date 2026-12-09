// The engine reads places through a synchronous directory (core/src/alerts types: PlaceDirectory), and the app's places
// are an asynchronous database. This bridges the two without reading anything on the engine's path: before each fix is
// handed to the engine, `prefetch` reads the places around it (one query) and the first picture of those that have
// one, into maps; the engine then finds them by row number. A place that was not prefetched is "unknown" to the
// engine, which skips it (a place never alerts from a record it cannot name).
import type { LayerInfo, PhotoInfo, PlaceDirectory, PlaceInfo } from '@rocks/core/alerts'
import type { NearRow, PlacesStore } from '@rocks/core/ports'

/** The box the engine decides in (alerts.md decisionBoxM) with room for the largest radius (225 m plus 100 m for approximate). */
export const PREFETCH_RADIUS_M = 420
/** A fix this close to the last prefetch needs no new one: the rows read cover its decision box. */
export const PREFETCH_REUSE_M = 60
/** Cards are read for the nearest places with a picture only; the engine uses a picture for a single place. */
export const PREFETCH_CARDS = 12
const MAX_ENTRIES = 5000

export class PlaceCache implements PlaceDirectory {
  private readonly byN = new Map<number, PlaceInfo>()
  private readonly byId = new Map<string, number>()
  private readonly photos = new Map<number, PhotoInfo | null>()
  private last: { lat5: number; lon5: number } | null = null

  constructor(private readonly store: PlacesStore) {}

  layers(): readonly LayerInfo[] {
    return this.store.info.layers.map((l) => ({ idx: l.idx, key: l.key, name: l.name, curated: l.curated }))
  }
  place(n: number): PlaceInfo | null {
    return this.byN.get(n) ?? null
  }
  nOfIds(ids: readonly string[]): Map<string, number> {
    const out = new Map<string, number>()
    for (const id of ids) {
      const n = this.byId.get(id)
      if (n !== undefined) out.set(id, n)
    }
    return out
  }
  photo(n: number): PhotoInfo | null {
    return this.photos.get(n) ?? null
  }

  /** Reads the places around a position unless the last read already covers it. Never throws: a failed read leaves the cache as it is. */
  async prefetch(lat: number, lon: number): Promise<void> {
    const lat5 = Math.round(lat * 1e5)
    const lon5 = Math.round(lon * 1e5)
    const cosLat = Math.cos((lat * Math.PI) / 180)
    if (this.last !== null) {
      const dy = (lat5 - this.last.lat5) * 1.1132
      const dx = (lon5 - this.last.lon5) * 1.1132 * cosLat
      if (Math.hypot(dx, dy) < PREFETCH_REUSE_M) return
    }
    let rows: NearRow[]
    try {
      rows = await this.store.within({ lat5, lon5 }, PREFETCH_RADIUS_M, 500)
    } catch {
      return
    }
    if (this.byN.size > MAX_ENTRIES) this.clear()
    this.last = { lat5, lon5 }
    for (const r of rows) {
      this.byN.set(r.n, { n: r.n, id: r.id, name: r.name, kind: r.kind, layerIdx: r.layer, lat5: r.lat5, lon5: r.lon5 })
      this.byId.set(r.id, r.n)
    }
    let cards = 0
    for (const r of rows) {
      if (cards >= PREFETCH_CARDS) break
      if (r.photos === 0 || this.photos.has(r.n)) continue
      cards++
      try {
        const card = await this.store.card(r.n)
        const p = card?.photos[0]
        this.photos.set(r.n, p ? { src: p.src, page: p.page, licence: p.licence, artist: p.artist } : null)
      } catch {
        this.photos.set(r.n, null)
      }
    }
  }

  /** Forgets everything, so the next fix reads again (after a change of data). */
  clear(): void {
    this.byN.clear()
    this.byId.clear()
    this.photos.clear()
    this.last = null
  }
}
