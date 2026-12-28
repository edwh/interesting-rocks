// Reaching a place while exploring (ux.md S-03 "At a place"; Edward, 28 December 2026: "When I'm this close the modal should
// pop up"): which place's card opens by itself for a position. Rules only, no screen and no database: the map screen
// (lib/list/useMapScreen.ts) reads the places round the position and opens the card.
import { distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'
import { ARRIVED_APPROX_M, ARRIVED_M, GOOD_ACCURACY_M } from '~/lib/place/way'

/** Faster than this the person is riding or driving past, not arriving. A phone that gives no speed is taken to be walking. */
export const ARRIVE_MAX_MPS = 3
/** A place whose card has been open opens by itself again only once the person has been this far from it. */
export const ARRIVE_AGAIN_M = 200
/** The places round the position are read again once it has moved this far (or become this much more exact). */
export const ARRIVE_STEP_M = 5
/** Nothing further off than this can be reached: how far round the position to look. */
export const ARRIVE_LOOK_M = ARRIVED_APPROX_M

export interface ArrivalFix {
  lat: number
  lon: number
  accuracyM: number
  speedMps?: number
}
export interface ArrivalPlace {
  id: string
  lat5: number
  lon5: number
  approx: 0 | 1 | null
}

const at = (p: ArrivalPlace): LatLon => [p.lat5 / 1e5, p.lon5 / 1e5]

/** A position that can say the person has reached a place: exact enough, and not at speed. */
export function canArrive(fix: ArrivalFix): boolean {
  return fix.accuracyM <= GOOD_ACCURACY_M && (fix.speedMps ?? 0) <= ARRIVE_MAX_MPS
}

/**
 * Close enough to be there: the place is inside the circle the map draws round the person, or within 25 m when that circle is
 * smaller (100 m for a place whose position is only roughly known, as in Which way?).
 */
export function isAtPlace(fix: ArrivalFix, p: ArrivalPlace): boolean {
  return distanceMetres([fix.lat, fix.lon], at(p)) <= (p.approx === 1 ? ARRIVED_APPROX_M : Math.max(ARRIVED_M, fix.accuracyM))
}

/** Remembers whose card has been open, by itself or by hand, so that closing it is the end of it while the person is there. */
export class Arrivals {
  private readonly had = new Map<string, LatLon>()

  /** A place's card is open. */
  opened(p: ArrivalPlace): void {
    this.had.set(p.id, at(p))
  }

  /** Which of these places to open for this position: the nearest one reached whose card has not been open. */
  next(fix: ArrivalFix, places: readonly ArrivalPlace[]): string | null {
    const here: LatLon = [fix.lat, fix.lon]
    for (const [id, where] of this.had) if (distanceMetres(here, where) > ARRIVE_AGAIN_M) this.had.delete(id)
    if (!canArrive(fix)) return null
    let best: { id: string; d: number } | null = null
    for (const p of places) {
      if (this.had.has(p.id) || !isAtPlace(fix, p)) continue
      const d = distanceMetres(here, at(p))
      if (best === null || d < best.d) best = { id: p.id, d }
    }
    return best?.id ?? null
  }
}
