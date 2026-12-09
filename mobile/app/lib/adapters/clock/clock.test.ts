import { describe, expect, it } from 'vitest'
import { FakeClock } from './fake'
import { createClock } from './index'

describe('clock adapters', () => {
  it('AU-ADAPT-01 the system clock reports epoch milliseconds, a monotonic reading and the zone offset [REQ-15]', () => {
    const c = createClock()
    const a = c.now()
    expect(Math.abs(a - Date.now())).toBeLessThan(1000)
    const m1 = c.monotonic()
    expect(c.monotonic()).toBeGreaterThanOrEqual(m1)
    expect(c.offsetMinutes(Date.UTC(2026, 6, 1))).toBe(-new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset())
  })

  it('AU-ADAPT-02 the system clock runs a timer once and an interval until cancelled, and cancel stops them [REQ-15]', async () => {
    const c = createClock()
    let once = 0
    let ticks = 0
    c.after(1, () => once++)
    const stop = c.every(1, () => ticks++)
    const cancelled = c.after(1, () => {
      throw new Error('should not run')
    })
    cancelled()
    await new Promise<void>((resolve) => {
      const done = c.every(1, () => {
        if (ticks >= 3) {
          done()
          resolve()
        }
      })
    })
    stop()
    expect(once).toBe(1)
    expect(ticks).toBeGreaterThanOrEqual(3)
  })

  it('AU-ADAPT-03 the fake clock moves only when told and its failure switch makes timers throw [REQ-15]', () => {
    const c = new FakeClock({ nowMs: 1000 })
    let n = 0
    c.after(500, () => n++)
    expect(n).toBe(0)
    c.advance(500)
    expect(n).toBe(1)
    c.setFailing(true)
    expect(() => c.after(1, () => undefined)).toThrow()
  })
})
