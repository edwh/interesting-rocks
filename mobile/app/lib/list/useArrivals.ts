// The card that opens by itself at a place while exploring (ux.md S-03 "At a place"): reads the places round the position now
// and then, and at each position asks the rules (lib/map/arrival.ts) whether one has been reached. Only with the map in front
// and nothing over it, and only for a place the map is showing that the person has not visited.
import { watch } from 'vue'
import { distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'
import type { Fix, NearRow, PlaceFilter, PlaceRow, PlacesStore } from '@rocks/core/ports'
import { ARRIVE_LOOK_M, Arrivals, canArrive } from '~/lib/map/arrival'

/** The places are read again once the person has moved this far from where they were last read. */
const READ_AGAIN_M = 25
/** At most this many round one position: a street of plaques has fewer within reach. */
const READ_LIMIT = 40

export interface ArrivalsDeps {
  /** Exploring is on: the person has asked to be told of places. */
  exploring: () => boolean
  /** The map is in front: no sheet, no screen, no question over it, and the app itself on screen. */
  clear: () => boolean
  fix: () => Fix | null
  places: () => Pick<PlacesStore, 'nearest'> | null
  /** What the map's filters let through, for the question to the database; a new object when they change. */
  filter: () => PlaceFilter
  /** The place is one to open: on the map as it shows now, in view, and not visited. */
  wanted: (p: PlaceRow) => boolean
  open: (id: string) => void
  failed: (e: unknown) => void
}

export function useArrivals(d: ArrivalsDeps): { opened: (p: PlaceRow) => void } {
  const arrivals = new Arrivals()
  let round: { at: LatLon; filter: PlaceFilter; rows: NearRow[] } | null = null
  let reading = false

  async function read(here: LatLon): Promise<void> {
    const store = d.places()
    if (store === null || reading) return
    const filter = d.filter()
    reading = true
    try {
      const rows = await store.nearest({ lat5: Math.round(here[0] * 1e5), lon5: Math.round(here[1] * 1e5) }, READ_LIMIT, filter)
      round = { at: here, filter, rows: rows.filter((r) => r.distM <= ARRIVE_LOOK_M + READ_AGAIN_M) }
    } finally {
      reading = false
    }
  }

  async function look(): Promise<void> {
    const fix = d.fix()
    if (fix === null || !d.exploring() || !d.clear() || !canArrive(fix)) return
    const here: LatLon = [fix.lat, fix.lon]
    if (round === null || round.filter !== d.filter() || distanceMetres(round.at, here) > READ_AGAIN_M) {
      await read(here)
      // the person may have opened something, or moved on, while the places were read
      if (!d.clear() || !d.exploring()) return
    }
    const now = d.fix()
    if (now === null || round === null) return
    const id = arrivals.next(now, round.rows.filter(d.wanted))
    if (id !== null) d.open(id)
  }

  watch(
    () => [d.fix(), d.exploring(), d.clear(), d.filter(), d.places()] as const,
    () => void look().catch(d.failed),
    { flush: 'post', immediate: true },
  )
  return { opened: (p) => arrivals.opened(p) }
}
