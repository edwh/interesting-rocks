import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { ServerError } from '../server/error'
import { delayFor, retryDelay, RETRY_AFTER_CAP_MS, RETRY_AFTER_DEFAULT_MS, RETRY_BASE_MS } from './retry'

const fixture = readFixture<{ backoff: { stepsS: number[]; jitterMax: number; defaultRetryAfterS: number; retryAfterCapS: number } }>('auth/error-codes.json')

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

describe('the one retry policy', () => {
  it('CU-RETRY-01 the base table is the one in error-codes.json: 30 s, 2 min, 10 min, then hourly [REQ-05][REQ-08]', () => {
    expect(RETRY_BASE_MS).toEqual(fixture.backoff.stepsS.map((s) => s * 1000))
    expect(RETRY_AFTER_DEFAULT_MS).toBe(fixture.backoff.defaultRetryAfterS * 1000)
    expect(RETRY_AFTER_CAP_MS).toBe(fixture.backoff.retryAfterCapS * 1000)
  })

  it('CU-RETRY-02 a delay is the base step with at most 20 percent jitter either way [REQ-05]', () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const base = RETRY_BASE_MS[Math.min(attempt, RETRY_BASE_MS.length - 1)]!
      expect(retryDelay(attempt, () => 0), `attempt ${attempt} low`).toBeCloseTo(base * (1 - fixture.backoff.jitterMax), 6)
      expect(retryDelay(attempt, () => 1), `attempt ${attempt} high`).toBeCloseTo(base * (1 + fixture.backoff.jitterMax), 6)
      expect(retryDelay(attempt, () => 0.5), `attempt ${attempt} mid`).toBeCloseTo(base, 6)
    }
  })

  it('CU-RETRY-03 with a seeded random source every delay stays inside the bounds [REQ-05]', () => {
    const rand = seeded(42)
    for (let i = 0; i < 500; i++) {
      const attempt = i % 7
      const base = RETRY_BASE_MS[Math.min(attempt, RETRY_BASE_MS.length - 1)]!
      const d = retryDelay(attempt, rand)
      expect(d).toBeGreaterThanOrEqual(base * 0.8)
      expect(d).toBeLessThanOrEqual(base * 1.2)
    }
  })

  it('CU-RETRY-04 past the end of the table the delay stays hourly [REQ-05]', () => {
    expect(retryDelay(4, () => 0.5)).toBe(3600000)
    expect(retryDelay(50, () => 0.5)).toBe(3600000)
  })

  it('CU-RETRY-05 a negative or fractional attempt is treated as the first [REQ-05]', () => {
    expect(retryDelay(-3, () => 0.5)).toBe(30000)
    expect(retryDelay(0.9, () => 0.5)).toBe(30000)
  })

  it('CU-RETRY-06 Retry-After is waited for, then up to 20 percent more, never over an hour [REQ-08]', () => {
    expect(retryDelay(0, () => 0, 60000)).toBe(60000)
    expect(retryDelay(0, () => 1, 60000)).toBeCloseTo(72000, 6)
    expect(retryDelay(0, () => 0, 5 * 3600000)).toBe(RETRY_AFTER_CAP_MS)
    expect(retryDelay(0, () => 1, 5 * 3600000)).toBe(RETRY_AFTER_CAP_MS)
  })

  it('CU-RETRY-07 delayFor follows the action of the error [REQ-05][REQ-08]', () => {
    const rl = new ServerError({ kind: 'rate_limited', action: 'wait_retry_after', retryable: true, status: 429, retryAfterMs: 60000, detail: '' })
    expect(delayFor(rl, 3, () => 0)).toBe(60000)
    const noRa = new ServerError({ kind: 'server', action: 'wait_retry_after', retryable: true, status: 503, detail: '' })
    expect(delayFor(noRa, 3, () => 0)).toBe(30000)
    const srv = new ServerError({ kind: 'server', action: 'backoff', retryable: true, status: 500, detail: '' })
    expect(delayFor(srv, 2, () => 0.5)).toBe(600000)
    const net = new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: '' })
    expect(delayFor(net, 0, () => 0.5)).toBe(30000)
  })

  it('CU-RETRY-08 an error that is not retryable has no delay [REQ-08]', () => {
    const e = new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, status: 422, detail: '' })
    expect(delayFor(e, 0, () => 0.5)).toBeNull()
  })

  it('CU-RETRY-09 the table can be replaced for a test, as the delays seam does [REQ-15]', () => {
    expect(retryDelay(0, () => 0.5, undefined, [10, 20])).toBe(10)
    expect(retryDelay(5, () => 0.5, undefined, [10, 20])).toBe(20)
  })
})
