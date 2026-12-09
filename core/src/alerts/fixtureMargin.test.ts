import { describe, expect, it } from 'vitest'
import { loadTrace, runTrace, traceNames } from './fixtures.testkit'

// alerts.md 4.9, the margin rule: no fix in a trace is within 0.5 m of a radius, of twice a radius or of a place
// where the shown distance changes, nor within 0.5 degrees of a compass boundary, so the last bit of a sin or an
// atan2 in another language cannot change an outcome. The engine runs in "explain" mode and reports the smallest
// margin it met. The distance bands of the request plan (300, 1000, 3000 m) are held to the same 0.5 m.
const MIN_M = 0.5
const MIN_DEG = 0.5

describe('trace fixtures: the margin rule', () => {
  for (const name of traceNames().listed) {
    it(`CU-ALERT-220 trace ${name} keeps clear of every threshold [REQ-15]`, () => {
      const { margins, failures } = runTrace(loadTrace(name))
      expect(failures).toEqual([])
      expect(margins.radiusM, 'distance to a radius').toBeGreaterThanOrEqual(MIN_M)
      expect(margins.leaveM, 'distance to twice a radius').toBeGreaterThanOrEqual(MIN_M)
      expect(margins.textM, 'distance to a text rounding boundary').toBeGreaterThanOrEqual(MIN_M)
      expect(margins.planM, 'distance to a plan band').toBeGreaterThanOrEqual(MIN_M)
      expect(margins.compassDeg, 'degrees to a compass boundary').toBeGreaterThanOrEqual(MIN_DEG)
    })
  }

  it('CU-ALERT-221 the margin check can fail: a fix 0.2 m inside a radius is reported [REQ-15]', () => {
    const trace = loadTrace('boundary-wobble')
    // 90 units south is 100.07 m from the well: 0.07 m outside the 100 m radius
    const step = trace.steps[0]
    expect(step).toBeDefined()
    const edited = { ...trace, steps: [{ ...(step as object), fix: { lat: 51.1991, lon: -1.8, acc: 30, speed: 1.4 } }] } as typeof trace
    const { margins } = runTrace(edited)
    expect(margins.radiusM).toBeLessThan(MIN_M)
  })
})
