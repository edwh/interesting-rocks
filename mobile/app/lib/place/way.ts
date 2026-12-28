// Which way? (ux.md S-10): distance and bearing from the GPS alone, no map, no connection. Everything here is a
// function of its arguments, so each rule is tested without a screen. The words are the catalogue's `way.*` keys,
// returned as keys for the component to fill.
import { fmtBearing, fmtDistance } from '@rocks/core/format'
import type { Units } from '@rocks/core/format'
import { bearingDegrees, distanceMetres } from '@rocks/core/geo'
import type { PositionPermission } from '@rocks/core/ports'

/** Distance at which a place counts as reached, in metres; approximate places get a wider circle (S-10 "Arrived"). */
export const ARRIVED_M = 25
export const ARRIVED_APPROX_M = 100
/** Accuracy at which a fix can say "you are here" and above which it is called rough, in metres. */
export const GOOD_ACCURACY_M = 50
/** A fix that has not come after this long is called slow (the position adapter's own timeout is 20 s). */
export const SLOW_AFTER_MS = 15_000

/** How long the compass has to send its first reading before the screen says there is none (S-10 "Arrow"). */
export const COMPASS_GRACE_MS = 2000

/** S-10 "Arrived": close enough, with a fix good enough to mean it. */
export function isArrived(i: { distanceM: number; accuracyM: number; approx: boolean }): boolean {
  if (!(i.accuracyM <= GOOD_ACCURACY_M)) return false
  return i.distanceM <= (i.approx ? ARRIVED_APPROX_M : ARRIVED_M)
}

export interface WayInput {
  permission: PositionPermission
  /** The phone's own location is switched off (the location store's status `off`). */
  phoneOff?: boolean
  fix: { lat: number; lon: number; accuracyM: number } | null
  /** The compass, or the course of a walking phone, from the location store. */
  heading: { deg: number; accuracy: 'high' | 'medium' | 'low' | 'unreliable' } | null
  /** How long the screen has waited for the first fix. */
  waitedMs: number
  /**
   * How long the compass has had to start (the time since the screen opened). Under COMPASS_GRACE_MS a missing
   * heading is not yet called "No compass found": the phone's compass takes a moment. Left out, there is no wait.
   */
  compassWaitedMs?: number
  place: { lat5: number; lon5: number; approx: boolean }
  units: Units
}

export type WayState = 'off' | 'waiting' | 'slow' | 'fix'
export type WayNote = 'way.rough' | 'way.northup' | 'way.calibrate'

export interface WayView {
  state: WayState
  /** Catalogue key of the line under the arrow: why there is no distance, or "You are here." */
  statusKey: 'way.off' | 'way.denied' | 'way.approx' | 'way.waiting' | 'way.slow' | 'way.here' | null
  /** The extra lines, in the order they show. */
  notes: WayNote[]
  hintKey: 'way.here_hint' | 'way.here_approx' | null
  distanceM: number | null
  distanceText: string
  directionWord: string
  /** True bearing to the place, degrees clockwise from north. */
  bearingDeg: number | null
  /** How far to turn the arrow: bearing minus heading, or the true bearing on a north-up rose. */
  rotationDeg: number | null
  /** How far to turn the north mark: minus the heading, 0 on a north-up rose. */
  roseDeg: number
  northUp: boolean
  rough: boolean
  accuracyM: number | null
  arrived: boolean
}

const norm = (deg: number): number => ((deg % 360) + 360) % 360

/**
 * How to turn the arrow and the north mark (S-10 "Arrow"): the arrow by bearing minus heading, the mark by minus
 * the heading. With no heading the arrow is drawn on a north-up rose at the true bearing.
 */
export function arrowAngles(bearingDeg: number, headingDeg: number | null): { rotationDeg: number; roseDeg: number; northUp: boolean } {
  if (headingDeg === null || !Number.isFinite(headingDeg)) return { rotationDeg: norm(bearingDeg), roseDeg: 0, northUp: true }
  return { rotationDeg: norm(bearingDeg - headingDeg), roseDeg: norm(-headingDeg), northUp: false }
}

const EMPTY: Omit<WayView, 'state' | 'statusKey'> = {
  notes: [],
  hintKey: null,
  distanceM: null,
  distanceText: '',
  directionWord: '',
  bearingDeg: null,
  rotationDeg: null,
  roseDeg: 0,
  northUp: true,
  rough: false,
  accuracyM: null,
  arrived: false,
}

/** What the screen shows for one position, heading and place. */
export function wayView(i: WayInput): WayView {
  // Not allowed for this app (or "Not now" to the explainer): say that, not that the phone's location is off.
  if (i.permission === 'denied') return { ...EMPTY, state: 'off', statusKey: 'way.denied' }
  // Only precise positions are used (D-ARCH-06): with approximate location none ever comes, so say why, not "Still looking".
  if (i.permission === 'approximate') return { ...EMPTY, state: 'off', statusKey: 'way.approx' }
  if (i.phoneOff && !i.fix) return { ...EMPTY, state: 'off', statusKey: 'way.off' }
  if (!i.fix) {
    const slow = i.waitedMs >= SLOW_AFTER_MS
    return { ...EMPTY, state: slow ? 'slow' : 'waiting', statusKey: slow ? 'way.slow' : 'way.waiting' }
  }
  const from = [i.fix.lat, i.fix.lon] as const
  const to = [i.place.lat5 / 1e5, i.place.lon5 / 1e5] as const
  const distanceM = distanceMetres(from, to)
  const bearingDeg = bearingDegrees(from, to)
  const notes: WayNote[] = []
  const rough = i.fix.accuracyM > GOOD_ACCURACY_M
  if (rough) notes.push('way.rough')
  // An unreliable compass is not trusted for the arrow; the screen falls back to north-up and asks for the figure of eight.
  const usable = i.heading !== null && i.heading.accuracy !== 'unreliable'
  const starting = i.heading === null && i.compassWaitedMs !== undefined && i.compassWaitedMs < COMPASS_GRACE_MS
  if (!usable && !starting) notes.push('way.northup')
  if (i.heading && (i.heading.accuracy === 'low' || i.heading.accuracy === 'unreliable')) notes.push('way.calibrate')
  const angles = arrowAngles(bearingDeg, usable ? i.heading!.deg : null)
  const arrived = isArrived({ distanceM, accuracyM: i.fix.accuracyM, approx: i.place.approx })
  return {
    state: 'fix',
    statusKey: arrived ? 'way.here' : null,
    notes,
    hintKey: arrived ? (i.place.approx ? 'way.here_approx' : 'way.here_hint') : null,
    distanceM,
    distanceText: fmtDistance(distanceM, i.units),
    directionWord: fmtBearing(bearingDeg),
    bearingDeg,
    ...angles,
    rough,
    accuracyM: Math.round(i.fix.accuracyM),
    arrived,
  }
}

/** The two things the throttle looks at. */
export interface WayReading {
  distanceM: number | null
  directionWord: string
}

const VISIBLE_EVERY_MS = 2000
const ANNOUNCE_EVERY_MS = 5000
const ANNOUNCE_CHANGE = 0.1

/**
 * S-10 "Update": the shown text changes at most every 2 seconds, and the line for screen readers is made at most
 * every 5 seconds and only when the distance changed by 10 percent or the direction word changed. Times are the
 * injected clock's, so a test moves them by hand.
 */
export class WayThrottle {
  private shown: { at: number; v: WayReading } | null = null
  private told: { at: number; v: WayReading } | null = null

  /** The reading to show now: the new one when 2 seconds have passed, else the one already shown. */
  visible<T extends WayReading>(nowMs: number, next: T): T {
    if (this.shown === null || nowMs - this.shown.at >= VISIBLE_EVERY_MS) this.shown = { at: nowMs, v: next }
    return this.shown.v as T
  }

  /** True when the reader line should be made now; it then becomes the baseline for the next question. */
  announce(nowMs: number, next: WayReading): boolean {
    const was = this.told
    if (was === null) {
      this.told = { at: nowMs, v: next }
      return true
    }
    if (nowMs - was.at < ANNOUNCE_EVERY_MS) return false
    const a = was.v.distanceM
    const b = next.distanceM
    const moved = a === null || b === null ? a !== b : a > 0 ? Math.abs(b - a) / a >= ANNOUNCE_CHANGE : b !== a
    if (!moved && was.v.directionWord === next.directionWord) return false
    this.told = { at: nowMs, v: next }
    return true
  }
}
