import { describe, expect, it } from 'vitest'
import { bearingDegrees, distanceMetres, formatDistance, type LatLon } from './distance'

// The same sample values are used by the Kotlin test in mobile/plugins/ir-alerts.
const LONDON = [51.5074, -0.1278] as const
const PARIS = [48.8566, 2.3522] as const

describe('distanceMetres', () => {
  it('CU-GEO-01 distance is zero for the same point [REQ-06]', () => {
    expect(distanceMetres([51, -1], [51, -1])).toBeCloseTo(0, 3)
  })
  it('CU-GEO-02 London to Paris is about 343.5 km [REQ-06]', () => {
    expect(Math.abs(distanceMetres(LONDON, PARIS) - 343_500)).toBeLessThan(2_000)
  })
  it('CU-GEO-03 distance is the same in both directions [REQ-06]', () => {
    expect(distanceMetres(LONDON, PARIS)).toBeCloseTo(distanceMetres(PARIS, LONDON), 6)
  })
  it('CU-GEO-04 distance agrees with the website to the metre for ten pairs (WEB-045) [REQ-04][REQ-06]', () => {
    // The website asks Leaflet, which is the haversine on a sphere of radius 6,371,000 m. Ours uses the mean
    // radius 6,371,008.8 m (the Kotlin engine's value), a difference of 1.4 parts per million.
    const leaflet = (a: LatLon, b: LatLon): number => {
      const R = 6371000
      const rad = Math.PI / 180
      const sinHalfLat = Math.sin(((b[0] - a[0]) * rad) / 2)
      const sinHalfLon = Math.sin(((b[1] - a[1]) * rad) / 2)
      const x = sinHalfLat * sinHalfLat + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * sinHalfLon * sinHalfLon
      return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
    }
    const start: LatLon = [53.7632, -2.7031] // Preston
    const places: LatLon[] = [
      [54.9142, -1.5896], [54.4512, -2.9987], [51.2178, -1.8266], [50.0679, -5.7148], [57.4778, -4.2247],
      [53.4084, -2.9916], [52.4862, -1.8904], [55.9533, -3.1883], [51.4545, -2.5879], [50.8225, -0.1372],
    ]
    for (const p of places) {
      expect(Math.abs(distanceMetres(start, p) - leaflet(start, p))).toBeLessThan(1)
    }
  })
})

describe('bearingDegrees', () => {
  it('CU-GEO-05 bearing points north, east, south and west [REQ-06]', () => {
    expect(bearingDegrees([0, 0], [1, 0])).toBeCloseTo(0, 6)
    expect(bearingDegrees([0, 0], [0, 1])).toBeCloseTo(90, 6)
    expect(bearingDegrees([1, 0], [0, 0])).toBeCloseTo(180, 6)
    expect(bearingDegrees([0, 1], [0, 0])).toBeCloseTo(270, 6)
  })
  it('CU-GEO-06 London to Paris is south-east [REQ-06]', () => {
    const b = bearingDegrees(LONDON, PARIS)
    expect(b).toBeGreaterThan(145)
    expect(b).toBeLessThan(160)
  })
})

describe('formatDistance', () => {
  it('CU-GEO-07 miles read with one decimal under ten and whole above (WEB-045) [REQ-06]', () => {
    expect(formatDistance(30)).toBe('under 0.1 mi')
    expect(formatDistance(1609.344)).toBe('1.0 mi')
    expect(formatDistance(16093.44)).toBe('10 mi')
  })
  it('CU-GEO-08 kilometres read in metres when short [REQ-06]', () => {
    expect(formatDistance(450, 'km')).toBe('450 m')
    expect(formatDistance(2500, 'km')).toBe('2.5 km')
    expect(formatDistance(25_000, 'km')).toBe('25 km')
  })
  it('CU-GEO-09 nonsense gives nothing [REQ-06]', () => {
    expect(formatDistance(Number.NaN)).toBe('')
    expect(formatDistance(-1)).toBe('')
  })
})
