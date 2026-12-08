import { describe, expect, it } from 'vitest'
import { bearingDegrees, distanceMetres, formatDistance } from '../src/index'

// The same sample values are used by the Kotlin test in mobile/plugins/ir-alerts.
const LONDON = [51.5074, -0.1278] as const
const PARIS = [48.8566, 2.3522] as const

describe('distanceMetres', () => {
  it('is zero for the same point', () => {
    expect(distanceMetres([51, -1], [51, -1])).toBeCloseTo(0, 3)
  })
  it('London to Paris is about 343.5 km', () => {
    expect(Math.abs(distanceMetres(LONDON, PARIS) - 343_500)).toBeLessThan(2_000)
  })
  it('is symmetric', () => {
    expect(distanceMetres(LONDON, PARIS)).toBeCloseTo(distanceMetres(PARIS, LONDON), 6)
  })
})

describe('bearingDegrees', () => {
  it('points north, east, south and west', () => {
    expect(bearingDegrees([0, 0], [1, 0])).toBeCloseTo(0, 6)
    expect(bearingDegrees([0, 0], [0, 1])).toBeCloseTo(90, 6)
    expect(bearingDegrees([1, 0], [0, 0])).toBeCloseTo(180, 6)
    expect(bearingDegrees([0, 1], [0, 0])).toBeCloseTo(270, 6)
  })
  it('London to Paris is south-east', () => {
    const b = bearingDegrees(LONDON, PARIS)
    expect(b).toBeGreaterThan(145)
    expect(b).toBeLessThan(160)
  })
})

describe('formatDistance', () => {
  it('formats miles', () => {
    expect(formatDistance(30)).toBe('under 0.1 mi')
    expect(formatDistance(1609.344)).toBe('1.0 mi')
    expect(formatDistance(16093.44)).toBe('10 mi')
  })
  it('formats kilometres', () => {
    expect(formatDistance(450, 'km')).toBe('450 m')
    expect(formatDistance(2500, 'km')).toBe('2.5 km')
    expect(formatDistance(25_000, 'km')).toBe('25 km')
  })
  it('gives nothing for nonsense', () => {
    expect(formatDistance(Number.NaN)).toBe('')
    expect(formatDistance(-1)).toBe('')
  })
})
