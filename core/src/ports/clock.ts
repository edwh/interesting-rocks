export type Cancel = () => void

/** Time and timers. Core logic never calls Date.now, setTimeout or performance.now itself. */
export interface Clock {
  /** Epoch milliseconds. */
  now(): number
  /** Milliseconds that never go back (performance.now() on a real clock). */
  monotonic(): number
  after(ms: number, fn: () => void): Cancel
  every(ms: number, fn: () => void): Cancel
  /** Zone offset of the phone at that time, in minutes east of UTC (British Summer Time is 60). */
  offsetMinutes(atMs: number): number
}
