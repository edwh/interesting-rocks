import { describe, expect, it } from 'vitest'
import type { Fix, Heading } from '@rocks/core/ports'
import { COMPASS_MAX_AGE_MS, COURSE_MIN_SPEED_MPS, chooseHeading, smoothHeading } from './heading'

const compass = (deg: number, atMs: number, accuracy: Heading['accuracy'] = 'high'): Heading => ({ deg, accuracy, atMs })
const fix = (o: Partial<Fix> = {}): Fix => ({ lat: 1, lon: 1, accuracyM: 5, atMs: 0, ...o })

describe('chooseHeading', () => {
  it('CU-HEAD-01 a compass reading under two seconds old that is not unreliable wins [REQ-06]', () => {
    expect(chooseHeading(compass(90, 1000), fix({ speedMps: 3, courseDeg: 200 }), 1000 + COMPASS_MAX_AGE_MS - 1)).toBe(90)
  })

  it('CU-HEAD-02 an old or unreliable compass reading is not used, the direction of travel is, from 1 m/s [REQ-06]', () => {
    const f = fix({ speedMps: COURSE_MIN_SPEED_MPS, courseDeg: 200 })
    expect(chooseHeading(compass(90, 0), f, COMPASS_MAX_AGE_MS)).toBe(200)
    expect(chooseHeading(compass(90, 1000, 'unreliable'), f, 1000)).toBe(200)
    expect(chooseHeading(null, f, 5)).toBe(200)
  })

  it('CU-HEAD-03 with no good compass and no travel there is no heading [REQ-06]', () => {
    expect(chooseHeading(null, fix({ speedMps: 0.9, courseDeg: 200 }), 0)).toBeNull()
    expect(chooseHeading(null, fix({ speedMps: 2 }), 0)).toBeNull()
    expect(chooseHeading(null, null, 0)).toBeNull()
  })
})

describe('smoothHeading', () => {
  it('CU-HEAD-04 the first reading is taken as it is, and later ones move a quarter of the way [REQ-06]', () => {
    expect(smoothHeading(null, 100)).toBe(100)
    expect(smoothHeading(100, 140)).toBeCloseTo(110, 6)
  })

  it('CU-HEAD-05 smoothing goes the short way round north [REQ-06]', () => {
    expect(smoothHeading(350, 10)).toBeCloseTo(355, 6)
    expect(smoothHeading(10, 350)).toBeCloseTo(5, 6)
    expect(smoothHeading(0, 180)).toBeGreaterThanOrEqual(0)
    expect(smoothHeading(0, 180)).toBeLessThan(360)
  })

  it('CU-HEAD-06 the result is always in 0 up to 360 [REQ-06]', () => {
    for (const [a, b] of [[359, 1], [1, 359], [180, 181], [0, 0]] as const) {
      const r = smoothHeading(a, b)
      expect(r).toBeGreaterThanOrEqual(0)
      expect(r).toBeLessThan(360)
    }
  })
})
