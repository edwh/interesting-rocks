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
  /**
   * True on an iPhone: the phone's own question carries the app's reason, and no message of ours with a way out may come
   * before it (Apple's guideline 5.1.1(iv), decision I-100). So the screens ask at once, with no explanation first.
   */
  readonly asksPlainly?: boolean
  /** Prompts; called only after the explanation screen, or at once where `asksPlainly`. */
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
