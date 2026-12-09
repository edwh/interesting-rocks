import type { Cancel, Fix, PositionPermission, PositionPort } from '@rocks/core/ports'
import { fixFromPosition, mapPositionError } from './convert'

/** navigator.geolocation and navigator.permissions. `nav` is injectable for tests. */
export function createBrowserPosition(nav: Navigator = globalThis.navigator): PositionPort {
  const geo = (): Geolocation | undefined => nav.geolocation
  const shared = new Map<boolean, SharedWatch>()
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
    /**
     * One browser watch is shared by every watcher with the same accuracy, and a watcher that joins a running watch is
     * given its latest fix at once: a browser gives a second watch nothing until the position changes, so the map's
     * watch (started at the start, I-26) would otherwise starve the nearby alerts' own.
     */
    watch(o, onFix, onError): Cancel {
      const g = geo()
      if (!g) {
        onError({ code: 'unavailable', detail: 'no geolocation here' })
        return () => undefined
      }
      const key = o.highAccuracy
      const me = { onFix, onError }
      const running = shared.get(key)
      if (running !== undefined) {
        running.listeners.add(me)
        if (running.last !== null) {
          const last = running.last
          queueMicrotask(() => {
            if (running.listeners.has(me)) onFix(last)
          })
        }
        return () => leave(running, me)
      }
      const made: SharedWatch = { id: 0, listeners: new Set([me]), last: null }
      shared.set(key, made)
      // Listening before the browser is asked: it may answer a refusal at once.
      made.id = g.watchPosition(
        (p) => {
          const fix = fixFromPosition(p)
          made.last = fix
          for (const l of [...made.listeners]) l.onFix(fix)
        },
        (e) => {
          const err = mapPositionError(e)
          // A refusal ends this watch: the next watcher starts a fresh one (the person may allow location later).
          if (err.code === 'denied' && shared.get(key) === made) shared.delete(key)
          for (const l of [...made.listeners]) l.onError(err)
        },
        { enableHighAccuracy: o.highAccuracy, maximumAge: 0, timeout: 20000 },
      )
      return () => leave(made, me)
    },
  }

  function leave(w: SharedWatch, me: Listener): void {
    if (!w.listeners.delete(me) || w.listeners.size > 0) return
    for (const [k, v] of shared) if (v === w) shared.delete(k)
    nav.geolocation?.clearWatch(w.id)
  }
}

type Listener = { onFix: (f: Fix) => void; onError: (e: ReturnType<typeof mapPositionError>) => void }

interface SharedWatch {
  id: number
  listeners: Set<Listener>
  last: Fix | null
}

interface SharedWatch {
  id: number
  listeners: Set<{ onFix: (f: Fix) => void; onError: (e: ReturnType<typeof mapPositionError>) => void }>
  last: Fix | null
}
