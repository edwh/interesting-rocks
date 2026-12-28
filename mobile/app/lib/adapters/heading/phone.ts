// The compass on a phone (architecture.md D-ARCH-07). On Android the readings come from the local `ir-alerts` plugin,
// which reads the phone's own sensors (SensorManager); the web view's `deviceorientationabsolute` is kept as a second
// source for when the plugin is missing or says nothing, because on some phones (a Galaxy S24 Ultra, 28 December 2026)
// that event never comes. While the plugin's readings arrive, the web view's are ignored, so the two never fight.
// An iPhone's web view gives the compass on `deviceorientation` as `webkitCompassHeading`, once the page has asked for
// it (decision I-22; unproved until TestFlight).
import type { Cancel, Clock, Heading, HeadingPort } from '@rocks/core/ports'
import { createCompassHeading } from './browser'

type AskingOrientation = { requestPermission?: () => Promise<string> }

/** One reading of the plugin's `compass` event. */
export interface NativeCompassReading {
  deg: number
  accuracy: Heading['accuracy']
}

/** What the adapter needs of the plugin. */
export interface CompassPlugin {
  startCompass(): Promise<{ available: boolean }>
  stopCompass(): Promise<void>
  addListener(event: 'compass', fn: (r: NativeCompassReading) => void): Promise<{ remove(): Promise<void> }>
}

/** The plugin is a Capacitor proxy that answers `then`, so it is held inside an object, never returned from a promise. */
export type CompassLoader = () => Promise<{ p: CompassPlugin }>

let loading: Promise<{ p: CompassPlugin }> | null = null
function load(): Promise<{ p: CompassPlugin }> {
  loading ??= import('ir-alerts').then((m) => ({ p: m.IrAlerts as unknown as CompassPlugin }))
  return loading
}

/** While a plugin reading is younger than this, the web view's readings are dropped. */
export const NATIVE_PREFERRED_MS = 1000

const ACCURACIES = new Set<Heading['accuracy']>(['high', 'medium', 'low', 'unreliable'])

/** The plugin's compass, with the web view's event as the second source. */
export function createAndroidHeading(clock: Clock, web: HeadingPort, loader: CompassLoader = load): HeadingPort {
  let nativeSeen = false
  let lastNativeAt = -Infinity
  return {
    available: () => nativeSeen || web.available(),
    watch(on: (h: Heading) => void): Cancel {
      let cancelled = false
      let remove: (() => void) | null = null
      const stopWeb = web.watch((h) => {
        if (clock.monotonic() - lastNativeAt < NATIVE_PREFERRED_MS) return
        on(h)
      })
      void (async () => {
        try {
          const { p } = await loader()
          if (cancelled) return
          const handle = await p.addListener('compass', (r) => {
            if (cancelled || typeof r?.deg !== 'number' || !Number.isFinite(r.deg)) return
            nativeSeen = true
            lastNativeAt = clock.monotonic()
            on({ deg: ((r.deg % 360) + 360) % 360, accuracy: ACCURACIES.has(r.accuracy) ? r.accuracy : 'medium', atMs: clock.now() })
          })
          remove = () => {
            void handle.remove().catch(() => undefined)
            void p.stopCompass().catch(() => undefined)
          }
          if (cancelled) return remove()
          await p.startCompass()
          // Closed while the sensors were being switched on: switch them off again.
          if (cancelled) void p.stopCompass().catch(() => undefined)
        } catch {
          // An older app shell whose plugin has no compass, or none at all: the web view's event is all there is.
        }
      })()
      return () => {
        cancelled = true
        stopWeb()
        remove?.()
        remove = null
      }
    },
  }
}

export function createPhoneHeading(clock: Clock, iphone = false, loader?: CompassLoader): HeadingPort {
  if (!iphone) return createAndroidHeading(clock, createCompassHeading(clock), loader)
  const DOE = (globalThis as { DeviceOrientationEvent?: AskingOrientation }).DeviceOrientationEvent
  const ask = typeof DOE?.requestPermission === 'function' ? () => DOE.requestPermission!() : undefined
  return createCompassHeading(clock, globalThis.window, { requestPermission: ask })
}
