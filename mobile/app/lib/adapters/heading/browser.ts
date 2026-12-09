import type { Cancel, Clock, Heading, HeadingPort } from '@rocks/core/ports'

export interface OrientationLike {
  alpha: number | null
  absolute?: boolean
  webkitCompassHeading?: number
  webkitCompassAccuracy?: number
}

/** deg = (360 - alpha + screenAngle) mod 360, clockwise from north; null when the event carries no heading. */
export function headingFromEvent(e: OrientationLike, screenAngle: number): number | null {
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) {
    return (((e.webkitCompassHeading + screenAngle) % 360) + 360) % 360
  }
  if (typeof e.alpha !== 'number' || !Number.isFinite(e.alpha)) return null
  return (((360 - e.alpha + screenAngle) % 360) + 360) % 360
}

/**
 * The compass from `deviceorientationabsolute` (Chrome and the Android WebView), shared by the browser and the
 * phone: the WebView offers the same event. Absent on a desktop, where available() stays false.
 */
export function createCompassHeading(
  clock: Clock,
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> & { screen?: { orientation?: { angle?: number } } } = globalThis.window,
): HeadingPort {
  let available = false
  return {
    available: () => available,
    watch(on: (h: Heading) => void): Cancel {
      if (!win || typeof win.addEventListener !== 'function') return () => undefined
      const handler = (ev: Event): void => {
        const e = ev as unknown as OrientationLike
        const deg = headingFromEvent(e, win.screen?.orientation?.angle ?? 0)
        if (deg === null) return
        available = true
        const acc = typeof e.webkitCompassAccuracy === 'number' ? (e.webkitCompassAccuracy < 0 ? 'unreliable' : e.webkitCompassAccuracy <= 15 ? 'high' : 'medium') : 'medium'
        on({ deg, accuracy: acc, atMs: clock.now() })
      }
      win.addEventListener('deviceorientationabsolute', handler)
      return () => {
        win.removeEventListener('deviceorientationabsolute', handler)
      }
    },
  }
}
