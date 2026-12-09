import { describe, expect, it } from 'vitest'
import { distanceMetres } from './distance'
import { boundsForRadius, boundsForRadiusLat5, fromLat5, toLat5 } from './bounds'

describe('lat5 conversion', () => {
  it('CU-GEO-20 degrees and integers of 1e-5 degree convert both ways [REQ-06]', () => {
    expect(toLat5(51.5074)).toBe(5150740)
    expect(toLat5(-0.00005)).toBe(-5)
    expect(fromLat5(5150740)).toBe(51.5074)
    expect(fromLat5(-12780)).toBe(-0.1278)
  })
})

describe('boundsForRadius', () => {
  const centre = [51.5074, -0.1278] as const
  it('CU-GEO-21 every point inside the radius lies inside the box [REQ-06]', () => {
    const b = boundsForRadius(centre, 5000)
    for (let deg = 0; deg < 360; deg += 15) {
      // walk 4999 m from the centre on this bearing (small-distance flat approximation is enough to probe the edges)
      const rad = (deg * Math.PI) / 180
      const dLat = (4999 * Math.cos(rad)) / 111_195
      const dLon = (4999 * Math.sin(rad)) / (111_195 * Math.cos((centre[0] * Math.PI) / 180))
      const p = [centre[0] + dLat, centre[1] + dLon] as const
      expect(distanceMetres(centre, p)).toBeLessThan(5000)
      expect(p[0]).toBeGreaterThanOrEqual(b.minLat)
      expect(p[0]).toBeLessThanOrEqual(b.maxLat)
      expect(p[1]).toBeGreaterThanOrEqual(b.minLon)
      expect(p[1]).toBeLessThanOrEqual(b.maxLon)
    }
  })
  it('CU-GEO-22 the box edges are about the radius away from the centre, no more than 1 percent out [REQ-06]', () => {
    const b = boundsForRadius(centre, 10_000)
    const north = distanceMetres(centre, [b.maxLat, centre[1]])
    const east = distanceMetres(centre, [centre[0], b.maxLon])
    expect(Math.abs(north - 10_000)).toBeLessThan(100)
    expect(Math.abs(east - 10_000)).toBeLessThan(100)
  })
  it('CU-GEO-23 the box is wider in degrees of longitude the further north the centre is [REQ-06]', () => {
    const south = boundsForRadius([50, 0], 10_000)
    const north = boundsForRadius([60, 0], 10_000)
    expect(north.maxLon - north.minLon).toBeGreaterThan(south.maxLon - south.minLon)
  })
  it('CU-GEO-24 latitude is clamped at the poles and a zero radius is a point [REQ-06]', () => {
    expect(boundsForRadius([89.99, 0], 100_000).maxLat).toBe(90)
    const z = boundsForRadius(centre, 0)
    expect(z.minLat).toBe(z.maxLat)
    expect(z.minLon).toBe(z.maxLon)
  })
  it('CU-GEO-25 a bad radius gives the empty box at the centre [REQ-06]', () => {
    const z = boundsForRadius(centre, Number.NaN)
    expect(z.minLat).toBe(centre[0])
    expect(z.maxLon).toBe(centre[1])
    expect(boundsForRadius(centre, -5).minLat).toBe(centre[0])
  })
})

describe('boundsForRadiusLat5', () => {
  it('CU-GEO-26 the integer box rounds outwards so it never loses a place on its edge [REQ-06]', () => {
    const b = boundsForRadiusLat5([51.5074, -0.1278], 1000)
    const f = boundsForRadius([51.5074, -0.1278], 1000)
    expect(Number.isInteger(b.la0) && Number.isInteger(b.lo1)).toBe(true)
    expect(b.la0).toBeLessThanOrEqual(f.minLat * 1e5)
    expect(b.la1).toBeGreaterThanOrEqual(f.maxLat * 1e5)
    expect(b.lo0).toBeLessThanOrEqual(f.minLon * 1e5)
    expect(b.lo1).toBeGreaterThanOrEqual(f.maxLon * 1e5)
    expect(b.la1 - b.la0).toBeLessThan(1900)
  })
})
