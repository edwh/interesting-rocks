import type { Cancel, Clock } from '@rocks/core/ports'

/** The real clock, for the phone and the browser alike. The only place in the app that reads Date and setTimeout. */
export class SystemClock implements Clock {
  now(): number {
    return Date.now()
  }
  monotonic(): number {
    return performance.now()
  }
  after(ms: number, fn: () => void): Cancel {
    const id = setTimeout(fn, ms)
    return () => clearTimeout(id)
  }
  every(ms: number, fn: () => void): Cancel {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  }
  /** Minutes east of UTC at that moment (British Summer Time is 60). */
  offsetMinutes(atMs: number): number {
    return -new Date(atMs).getTimezoneOffset()
  }
}
