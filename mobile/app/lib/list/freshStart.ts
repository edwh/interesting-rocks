// Coming back to the app after a while (ux.md S-04, decision I-86; Edward, 29 December 2026: "after a period of inactivity
// or maybe some other signal, when you open the app, it should just default to your current location"). A town searched for
// last week still held the pins and the list to its circle, however far away the person was by then.
//
// What was searched for is forgotten when the app was last in use two hours ago or more; or half an hour ago, when the
// person has moved a few miles since and not towards what they searched for (somebody who looked up Bath and is driving there
// still wants Bath). The time and the position of the last use stay on the phone.
import { distanceMetres } from '@rocks/core/geo'
import type { LatLon } from '@rocks/core/geo'

export const LAST_USE_KEY = 'ir.use.v1'
export const AWAY_MS = 2 * 3600_000
export const MOVED_MS = 30 * 60_000
export const MOVED_M = 5000

export interface LastUse {
  at: number
  /** Where the person was, when it was known. */
  ll?: LatLon
}

/** A stored last use, or null when it is not one. */
export function readLastUse(raw: unknown): LastUse | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { at, ll } = raw as Record<string, unknown>
  if (typeof at !== 'number' || !Number.isFinite(at)) return null
  if (Array.isArray(ll) && ll.length === 2 && ll.every((n) => typeof n === 'number' && Number.isFinite(n))) return { at, ll: [ll[0] as number, ll[1] as number] }
  return { at }
}

/** Long enough away to start afresh, wherever the person is. */
export const awayLong = (last: LastUse | null, now: number): boolean => last !== null && now - last.at >= AWAY_MS

/** Shorter, but the person has moved on, and not towards the place they searched for (null: they searched by words only). */
export function movedOn(last: LastUse | null, now: number, here: LatLon, searched: LatLon | null): boolean {
  if (last === null || last.ll === undefined || now - last.at < MOVED_MS) return false
  if (distanceMetres(last.ll, here) < MOVED_M) return false
  return searched === null || distanceMetres(here, searched) >= distanceMetres(last.ll, searched)
}
