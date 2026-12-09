import { describe, expect, it } from 'vitest'
import { bearingDeg, boxFor, compassWord, distM, roundHalfAway, roundHalfUp, toLat5 } from './geo'

// The expected numbers were worked out with a separate calculation of the formulas of alerts.md 4.2 (R = 6371008.8,
// equirectangular with the mean latitude), not with the code under test.
const GOLDENS: Array<{ name: string; a: [number, number]; b: [number, number]; d: number; bearing: number }> = [
  { name: 'one milli-degree north', a: [51.0, -1.0], b: [51.001, -1.0], d: 111.1951, bearing: 0 },
  { name: 'one milli-degree east at 51 N', a: [51.0, -1.0], b: [51.0, -0.999], d: 69.9773, bearing: 90 },
  { name: 'Cornwall edge (49.8 N)', a: [49.8, -5.0], b: [49.8009, -4.9988], d: 132.0329, bearing: 40.7154 },
  { name: 'Shetland edge (61 N)', a: [61.0, -5.0], b: [61.0006, -4.9985], d: 104.8323, bearing: 50.4748 },
  { name: 'across the Greenwich meridian (-5e-05)', a: [51.5, -0.00005], b: [51.5003, 0.00012], d: 35.3732, bearing: 19.4307 },
  { name: 'south-south-west', a: [51.5, 0.0], b: [51.4991, -0.0004], d: 103.8353, bearing: 195.4655 },
  { name: 'south-west at 55 N', a: [55.0, -3.0], b: [54.9985, -3.002], d: 209.9794, bearing: 217.4081 },
]

describe('alert geometry (alerts.md 4.2)', () => {
  for (const [i, g] of GOLDENS.entries()) {
    it(`CU-ALERT-1${i} distance and bearing, ${g.name} [REQ-12]`, () => {
      expect(distM(g.a[0], g.a[1], g.b[0], g.b[1])).toBeCloseTo(g.d, 3)
      expect(bearingDeg(g.a[0], g.a[1], g.b[0], g.b[1])).toBeCloseTo(g.bearing, 3)
    })
  }

  it('CU-ALERT-19 distance is the same both ways round and zero for the same point [REQ-12]', () => {
    expect(distM(51, -1, 51.002, -1.003)).toBeCloseTo(distM(51.002, -1.003, 51, -1), 9)
    expect(distM(51, -1, 51, -1)).toBe(0)
  })

  it('CU-ALERT-20 bearing is always in [0, 360) [REQ-12]', () => {
    for (const [a, b, c, d] of [
      [51, -1, 51, -1.001],
      [51, -1, 50.999, -1],
      [51, -1, 51.001, -1.0000001],
    ] as const) {
      const x = bearingDeg(a, b, c, d)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThan(360)
    }
    expect(bearingDeg(51, -1, 51, -1.001)).toBeCloseTo(270, 6)
  })

  it('CU-ALERT-21 the eight compass words and their boundaries: a boundary belongs to the clockwise neighbour [REQ-12]', () => {
    const words: Array<[number, string]> = [
      [0, 'north'],
      [22.4, 'north'],
      [22.5, 'north-east'],
      [45, 'north-east'],
      [67.5, 'east'],
      [90, 'east'],
      [112.5, 'south-east'],
      [157.4, 'south-east'],
      [157.5, 'south'],
      [180, 'south'],
      [202.5, 'south-west'],
      [247.5, 'west'],
      [270, 'west'],
      [292.5, 'north-west'],
      [315, 'north-west'],
      [337.4, 'north-west'],
      [337.5, 'north'],
      [359.9, 'north'],
    ]
    for (const [deg, word] of words) expect(compassWord(deg), String(deg)).toBe(word)
  })

  it('CU-ALERT-22 rounding is half away from zero, and half up for distances [REQ-12]', () => {
    expect(roundHalfAway(2.5)).toBe(3)
    expect(roundHalfAway(-2.5)).toBe(-3)
    expect(roundHalfAway(0.5)).toBe(1)
    expect(roundHalfAway(-0.5)).toBe(-1)
    expect(roundHalfAway(-0.4)).toBe(0)
    expect(roundHalfAway(2.4)).toBe(2)
    expect(roundHalfUp(2.5)).toBe(3)
    expect(roundHalfUp(-2.5)).toBe(-2)
    expect(roundHalfUp(0.49)).toBe(0)
  })

  it('CU-ALERT-23 a position becomes lat5 and lon5 by rounding degrees times 1e5 [REQ-12]', () => {
    expect(toLat5(51.2)).toBe(5120000)
    expect(toLat5(-1.8)).toBe(-180000)
    expect(toLat5(51.123456)).toBe(5112346)
    expect(toLat5(-0.00005)).toBe(-5)
    expect(toLat5(0)).toBe(0)
  })

  it('CU-ALERT-24 the box for a radius, at the edges of the data range [REQ-12]', () => {
    // ceil(r / 1.11195) and ceil(r / (1.11195 * cos(lat))), worked out apart from the code
    expect(boxFor(51.0, -1.0, 350)).toEqual({ la0: 5100000 - 315, la1: 5100000 + 315, lo0: -100000 - 501, lo1: -100000 + 501 })
    expect(boxFor(49.8, -5.0, 350)).toEqual({ la0: 4980000 - 315, la1: 4980000 + 315, lo0: -500000 - 488, lo1: -500000 + 488 })
    expect(boxFor(61.0, -5.0, 350)).toEqual({ la0: 6100000 - 315, la1: 6100000 + 315, lo0: -500000 - 650, lo1: -500000 + 650 })
    expect(boxFor(51.0, -1.0, 3000)).toEqual({ la0: 5100000 - 2698, la1: 5100000 + 2698, lo0: -100000 - 4288, lo1: -100000 + 4288 })
  })
})
