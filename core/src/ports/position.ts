import type { Cancel } from './clock'

export interface Fix {
  lat: number
  lon: number
  accuracyM: number
  altitudeM?: number
  speedMps?: number
  courseDeg?: number
  atMs: number
}

export type PositionPermission = 'granted' | 'approximate' | 'denied' | 'prompt'
export type PositionError = { code: 'denied' | 'unavailable' | 'timeout'; detail: string }

export interface PositionPort {
  /** Never prompts. */
  permission(): Promise<PositionPermission>
  /** Prompts; called only after the explanation screen. */
  request(): Promise<PositionPermission>
  /** Rejects with PositionError. */
  current(o: { timeoutMs: number; highAccuracy: boolean }): Promise<Fix>
  watch(
    o: { highAccuracy: boolean },
    onFix: (f: Fix) => void,
    onError: (e: PositionError) => void,
  ): Cancel
}

export interface Heading {
  /** 0 up to 360, clockwise from north. */
  deg: number
  accuracy: 'high' | 'medium' | 'low' | 'unreliable'
  atMs: number
}

/** Compass only. */
export interface HeadingPort {
  available(): boolean
  watch(on: (h: Heading) => void): Cancel
}
