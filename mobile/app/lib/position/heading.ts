// Which direction the phone is facing (architecture.md D-ARCH-07). Pure functions: the controller feeds them.
import type { Fix, Heading } from '@rocks/core/ports'

/** A compass reading older than this is not used. */
export const COMPASS_MAX_AGE_MS = 2000
/** Below this speed the direction of travel means nothing. */
export const COURSE_MIN_SPEED_MPS = 1.0
/** How far each new compass reading pulls the smoothed value. */
export const SMOOTHING = 0.25

/**
 * The compass reading if it is fresh and not unreliable; else the fix's direction of travel if the person is moving
 * at 1 m/s or more; else null. Compass north is magnetic and no correction is applied.
 */
export function chooseHeading(compass: Heading | null, fix: Fix | null, nowMs: number): number | null {
  if (compass && compass.accuracy !== 'unreliable' && nowMs - compass.atMs < COMPASS_MAX_AGE_MS) return compass.deg
  if (fix && fix.speedMps !== undefined && fix.speedMps >= COURSE_MIN_SPEED_MPS && fix.courseDeg !== undefined) return fix.courseDeg
  return null
}

/** A circular low-pass filter: moves `alpha` of the shorter way round the compass from `prev` towards `next`. */
export function smoothHeading(prev: number | null, next: number, alpha = SMOOTHING): number {
  if (prev === null) return ((next % 360) + 360) % 360
  const diff = ((((next - prev) % 360) + 540) % 360) - 180
  return (((prev + alpha * diff) % 360) + 360) % 360
}
