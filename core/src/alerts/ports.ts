// What the while-the-app-is-open session needs from the platform (alerts.md section 9). No DOM and no timers: the
// app writes the adapters (the geolocation plugin or the browser, the plugin's engine-state store, the clock).
import type { StateOp, PersistedEngineState } from './types'

export interface RawFix {
  wallMs: number
  lat: number
  lon: number
  accuracyM: number | null
  speedMps: number | null
}

export interface PositionSource {
  /** Starts watching; returns the function that stops it. */
  watch(
    opts: { minIntervalMs: number; highAccuracy: boolean },
    onFix: (raw: RawFix) => void,
    onError: (e: { code: 'denied' | 'unavailable' | 'timeout' }) => void,
  ): () => void
}

/** The one store of what has been told. On the phone it is the plugin's `ir-alerts.db`, in a browser `localStorage`. */
export interface StateStore {
  load(): Promise<PersistedEngineState>
  apply(ops: StateOp[]): Promise<void>
}

export interface Clock {
  wallMs(): number
  /** Monotonic: never goes back when the person changes the time. */
  elapsedMs(): number
  /** Zone offset at that time in minutes east of UTC. */
  utcOffsetMin(wallMs: number): number
}

export interface Buzzer {
  buzz(pattern: number[]): void
}
