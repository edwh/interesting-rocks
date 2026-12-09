// From the stores' state to what the map is told (architecture.md 6.2 step 6, 9.4): the PinFilter, and the visited and
// wanted places as row numbers (the marks store holds ids, the points file has rows). Plain code with no Vue, so the
// order of answers is tested; useMapFeed.ts connects it to the stores.
import type { FilterLayer, Filters, NearArea } from '@rocks/core/filters'
import { buildPinFilter, rowsFromIds } from './pinFilter'
import type { PinFilter } from './protocol'

export interface FeedInputs {
  filters: Filters
  layers: readonly FilterLayer[]
  visitedIds: ReadonlySet<string>
  wantedIds: ReadonlySet<string>
  near: NearArea | null
  /** A text search's rows, or null when no search is active. */
  searchRows: readonly number[] | null
}

export interface FeedDeps {
  /** The opened places store, or null before the database is open. */
  places: () => { numbersForIds(ids: readonly string[]): Promise<Map<string, number>> } | null
  publish: (spec: PinFilter, visitedRows: ReadonlySet<number>, wantedRows: ReadonlySet<number>) => void
  onError: (e: unknown) => void
}

interface Resolved {
  ids: ReadonlySet<string>
  rows: Uint32Array
}

export class MapFeed {
  private ticket = 0
  private visited: Resolved | null = null
  private wanted: Resolved | null = null

  constructor(private readonly d: FeedDeps) {}

  /**
   * Publishes the filter for these inputs. Ids are turned into rows only when the set of ids is a new one (or the last
   * attempt failed); when two updates overlap, only the later one publishes.
   */
  async update(i: FeedInputs): Promise<void> {
    const mine = ++this.ticket
    const [visited, wanted] = await Promise.all([this.rows('visited', i.visitedIds), this.rows('wanted', i.wantedIds)])
    if (mine !== this.ticket) return
    const spec = buildPinFilter({
      filters: i.filters,
      layers: i.layers,
      visitedRows: visited,
      wantedRows: wanted,
      near: i.near,
      searchRows: i.searchRows,
    })
    this.d.publish(spec, new Set(visited), new Set(wanted))
  }

  private async rows(which: 'visited' | 'wanted', ids: ReadonlySet<string>): Promise<Uint32Array> {
    const held = this[which]
    if (held !== null && held.ids === ids) return held.rows
    const places = this.d.places()
    if (ids.size === 0) {
      this[which] = { ids, rows: new Uint32Array(0) }
      return this[which]?.rows as Uint32Array
    }
    if (places === null) return new Uint32Array(0)
    let failed = false
    const rows = await rowsFromIds(places, ids, (e) => {
      failed = true
      this.d.onError(e)
    })
    // A failed answer is not kept, so the next change asks again.
    if (!failed) this[which] = { ids, rows }
    return rows
  }
}
