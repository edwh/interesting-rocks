import type { Cancel, Fix, PositionPermission, PositionPort } from '@rocks/core/ports'
import { fixFromPosition, mapPositionError } from './convert'

/** navigator.geolocation and navigator.permissions. `nav` is injectable for tests. */
export function createBrowserPosition(nav: Navigator = globalThis.navigator): PositionPort {
  const geo = (): Geolocation | undefined => nav.geolocation
  return {
    async permission(): Promise<PositionPermission> {
      try {
        const status = await nav.permissions?.query({ name: 'geolocation' })
        if (!status) return 'prompt'
        return status.state === 'granted' ? 'granted' : status.state === 'denied' ? 'denied' : 'prompt'
      } catch {
        return 'prompt'
      }
    },
    /** The browser asks as it reads: a first read is the prompt. */
    async request(): Promise<PositionPermission> {
      const g = geo()
      if (!g) return 'denied'
      return new Promise<PositionPermission>((resolve) => {
        g.getCurrentPosition(
          () => resolve('granted'),
          (e) => resolve(e.code === 1 ? 'denied' : 'granted'),
          { enableHighAccuracy: false, timeout: 15000, maximumAge: Infinity },
        )
      })
    },
    current(o): Promise<Fix> {
      const g = geo()
      if (!g) return Promise.reject({ code: 'unavailable', detail: 'no geolocation here' })
      return new Promise<Fix>((resolve, reject) => {
        g.getCurrentPosition(
          (p) => resolve(fixFromPosition(p)),
          (e) => reject(mapPositionError(e)),
          { enableHighAccuracy: o.highAccuracy, timeout: o.timeoutMs, maximumAge: 0 },
        )
      })
    },
    watch(o, onFix, onError): Cancel {
      const g = geo()
      if (!g) {
        onError({ code: 'unavailable', detail: 'no geolocation here' })
        return () => undefined
      }
      const id = g.watchPosition(
        (p) => onFix(fixFromPosition(p)),
        (e) => onError(mapPositionError(e)),
        { enableHighAccuracy: o.highAccuracy, maximumAge: 0, timeout: 20000 },
      )
      return () => g.clearWatch(id)
    },
  }
}
