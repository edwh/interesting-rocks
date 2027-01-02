import type { Cancel, Fix, PositionError, PositionPermission, PositionPort } from '@rocks/core/ports'
import { fixFromPosition, mapPositionError } from './convert'

interface GeoPlugin {
  checkPermissions(): Promise<{ location: string; coarseLocation: string }>
  requestPermissions(o?: { permissions: string[] }): Promise<{ location: string; coarseLocation: string }>
  getCurrentPosition(o: { enableHighAccuracy: boolean; timeout: number; maximumAge: number }): Promise<GeolocationPosition>
  watchPosition(
    o: { enableHighAccuracy: boolean; timeout: number; maximumAge: number; interval: number; minimumUpdateInterval: number },
    cb: (p: GeolocationPosition | null, err?: unknown) => void,
  ): Promise<string>
  clearWatch(o: { id: string }): Promise<void>
}
// {p}, never the plugin as a promise value (architecture.md R10).
async function load(): Promise<{ p: GeoPlugin }> {
  const m = await import('@capacitor/geolocation')
  return { p: m.Geolocation as unknown as GeoPlugin }
}

/** location granted is `granted`; only coarseLocation granted is `approximate` (D-ARCH-06). */
export function permissionFrom(s: { location: string; coarseLocation: string }): PositionPermission {
  if (s.location === 'granted') return 'granted'
  if (s.coarseLocation === 'granted') return 'approximate'
  if (s.location === 'denied' && s.coarseLocation !== 'prompt' && s.coarseLocation !== 'prompt-with-rationale') return 'denied'
  return s.location === 'denied' ? 'denied' : 'prompt'
}

const WATCH_TIMEOUT_MS = 20000
/**
 * How often a watch asks Android for a position, and the fastest it takes one. Given explicitly: the plugin's own
 * default for the interval is the timeout above, and with that the map got a position every 20 seconds and moved in
 * jumps, and its "position lost" note came up whenever one was late (seen on the emulator, 10 December 2026: Android's
 * own list showed the app's request at 20 s). The watch runs only while the app is on screen (lib/position/onScreen.ts).
 * Android only: an iPhone gives positions as they come.
 */
const WATCH_INTERVAL_MS = 2000
const WATCH_MIN_INTERVAL_MS = 1000

export function createPhonePosition(iphone = false): PositionPort {
  return {
    asksPlainly: iphone,
    async permission(): Promise<PositionPermission> {
      try {
        const { p } = await load()
        return permissionFrom(await p.checkPermissions())
      } catch {
        return 'prompt'
      }
    },
    async request(): Promise<PositionPermission> {
      try {
        const { p } = await load()
        return permissionFrom(await p.requestPermissions({ permissions: ['location', 'coarseLocation'] }))
      } catch {
        return 'denied'
      }
    },
    async current(o): Promise<Fix> {
      try {
        const { p } = await load()
        const pos = await p.getCurrentPosition({ enableHighAccuracy: o.highAccuracy, timeout: o.timeoutMs, maximumAge: 0 })
        return fixFromPosition(pos)
      } catch (e) {
        throw mapPositionError(e)
      }
    },
    watch(o, onFix, onError): Cancel {
      let stopped = false
      let id: string | null = null
      let restarted = false
      const start = async (): Promise<void> => {
        try {
          const { p } = await load()
          // Only a granted permission delivers fixes (D-ARCH-06).
          const perm = permissionFrom(await p.checkPermissions())
          if (stopped) return
          if (perm !== 'granted') {
            onError({ code: 'denied', detail: perm === 'approximate' ? 'approximate only' : 'permission not granted' })
            return
          }
          const got = await p.watchPosition(
            { enableHighAccuracy: o.highAccuracy, maximumAge: 0, timeout: WATCH_TIMEOUT_MS, interval: WATCH_INTERVAL_MS, minimumUpdateInterval: WATCH_MIN_INTERVAL_MS },
            (pos, err) => {
              if (stopped) return
              if (pos) {
                onFix(fixFromPosition(pos))
                return
              }
              const e: PositionError = mapPositionError(err)
              if (e.code === 'timeout' && !restarted) {
                // One restart on a timeout (D-ARCH-06); a second one is reported.
                restarted = true
                const old = id
                id = null
                if (old !== null) void p.clearWatch({ id: old }).catch(() => undefined)
                void start()
                return
              }
              onError(e)
            },
          )
          if (stopped) void p.clearWatch({ id: got }).catch(() => undefined)
          else id = got
        } catch (e) {
          if (!stopped) onError(mapPositionError(e))
        }
      }
      void start()
      return () => {
        stopped = true
        const old = id
        id = null
        if (old !== null) {
          void load().then(({ p }) => p.clearWatch({ id: old })).catch(() => undefined)
        }
      }
    },
  }
}
