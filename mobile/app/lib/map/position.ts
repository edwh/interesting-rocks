// My position on the map (architecture.md 9.6, ux.md S-03 and S-04): when the accuracy circle is drawn, how follow
// mode moves, and a throttle for the dot and the cone. Pure, with the clock passed in.
import type { Cancel, Clock } from '@rocks/core/ports'

/** Following begins at this zoom, the closest with sharp tiles under the person (S-04; lib/list/locateFlow.ts LOCATE_ZOOM). */
export const FOLLOW_ZOOM = 14

/** Metres across one pixel of a 256 px tile map at a latitude and zoom. */
export function metresPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom
}

/**
 * The accuracy circle is drawn when it is at least 8 px across (ux.md S-03), so a good fix at a low zoom is only a
 * dot. The radius is the fix's own accuracy. A missing or impossible accuracy draws nothing.
 */
export function accuracyCircle(accuracyM: number, lat: number, zoom: number): { show: boolean; radiusM: number } {
  if (!Number.isFinite(accuracyM) || accuracyM <= 0) return { show: false, radiusM: 0 }
  const diameterPx = (2 * accuracyM) / metresPerPixel(lat, zoom)
  return { show: diameterPx >= 8, radiusM: accuracyM }
}

export type FollowMode = 'off' | 'centre'
export type FollowEvent = 'locate' | 'stop' | 'drag' | 'zoom-by-hand' | 'fix'

/**
 * Follow mode: `locate` and each `fix` while following re-centre; `stop` and a drag end it and leave the dot where it
 * is (S-04). A zoom by hand does not end it (the owner, 10 December 2026: "if you've hit the centre button then the
 * map pans as you move"): the person looks closer or wider and the map still moves with them, and the next fix brings
 * it back onto them (a pinch zooms about the fingers, not the dot). It never rotates the map.
 */
export function followStep(mode: FollowMode, e: FollowEvent): { mode: FollowMode; recentre: boolean } {
  switch (e) {
    case 'locate':
      return { mode: 'centre', recentre: true }
    case 'fix':
      return { mode, recentre: mode === 'centre' }
    case 'zoom-by-hand':
      return { mode, recentre: false }
    default:
      return { mode: 'off', recentre: false }
  }
}

/** Applies a value at once if `minMs` has passed since the last one, else holds the latest and applies it when it has. */
export class Throttled<T> {
  private last = Number.NEGATIVE_INFINITY
  private held: { v: T } | null = null
  private timer: Cancel | null = null

  constructor(
    private readonly clock: Clock,
    private readonly minMs: number,
    private readonly apply: (v: T) => void,
  ) {}

  push(v: T): void {
    const now = this.clock.monotonic()
    const wait = this.last + this.minMs - now
    if (wait <= 0) {
      this.run(v, now)
      return
    }
    this.held = { v }
    if (this.timer === null) {
      this.timer = this.clock.after(wait, () => {
        this.timer = null
        const h = this.held
        this.held = null
        if (h !== null) this.run(h.v, this.clock.monotonic())
      })
    }
  }

  cancel(): void {
    this.timer?.()
    this.timer = null
    this.held = null
  }

  private run(v: T, now: number): void {
    this.last = now
    this.apply(v)
  }
}
