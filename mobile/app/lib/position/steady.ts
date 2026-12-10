// The person's position as the list and "places near me" use it. A phone on screen gives a new position every second
// or two; what is looked up from the position (the places near me, the nearest-first list, the map's own circle) is
// looked up again only when the person has moved a few paces (the owner, 10 December 2026: "no repeat queries unless
// moved enough"). The dot on the map and the distance on an open place card use every position as it comes: they look
// nothing up.
import { distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'

/** How far the person moves before the held position moves on. */
export const STEADY_STEP_M = 25

/**
 * The position to hold: the one held already while the new one is within the step of it (the same value, so that
 * nothing watching it runs again), else the new one. Losing the position and the first position pass straight through.
 */
export function steadyPosition(held: LatLon | null, next: LatLon | null, stepM: number = STEADY_STEP_M): LatLon | null {
  if (held === null || next === null) return next
  return distanceMetres(held, next) < stepM ? held : next
}
