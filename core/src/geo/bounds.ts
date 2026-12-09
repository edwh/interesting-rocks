import { EARTH_RADIUS_M, type LatLon } from './distance'

const RAD = Math.PI / 180

/** A box in degrees. */
export interface LatLonBounds {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
}

/** A box in integers of 1e-5 degree, the shape the places store takes (`Box` in data.md section 8.2). */
export interface Lat5Box {
  la0: number
  la1: number
  lo0: number
  lo1: number
}

/** Degrees to an integer of 1e-5 degree: `round(degrees * 100000)`. */
export function toLat5(degrees: number): number {
  const v = Math.round(degrees * 100_000)
  return v === 0 ? 0 : v // never negative zero
}

/** An integer of 1e-5 degree to degrees. The division is exact to the decimal: 5150740 gives 51.5074. */
export function fromLat5(lat5: number): number {
  return lat5 / 100_000
}

/**
 * The smallest box in degrees that holds every point within `radiusM` metres of the centre on a sphere of
 * the Earth's mean radius. Latitude stops at the poles and longitude at the date line (the data is British,
 * so no box wraps round). A radius that is not a positive number gives the box of the centre alone.
 */
export function boundsForRadius(centre: LatLon, radiusM: number): LatLonBounds {
  const [lat, lon] = centre
  if (!Number.isFinite(radiusM) || radiusM <= 0) return { minLat: lat, maxLat: lat, minLon: lon, maxLon: lon }
  const angular = radiusM / EARTH_RADIUS_M
  const dLat = angular / RAD
  const minLat = Math.max(-90, lat - dLat)
  const maxLat = Math.min(90, lat + dLat)
  // The widest point of the circle is not on the centre's parallel, so the exact half-width is
  // asin(sin(d) / cos(lat)); inside the polar cap the box takes every longitude.
  const cosLat = Math.cos(lat * RAD)
  const ratio = Math.sin(angular) / cosLat
  const dLon = cosLat <= 0 || ratio >= 1 || maxLat >= 90 || minLat <= -90 ? 180 : Math.asin(ratio) / RAD
  return { minLat, maxLat, minLon: Math.max(-180, lon - dLon), maxLon: Math.min(180, lon + dLon) }
}

/** `boundsForRadius` as integers of 1e-5 degree, rounded outwards so a place on the edge is never lost. */
export function boundsForRadiusLat5(centre: LatLon, radiusM: number): Lat5Box {
  const b = boundsForRadius(centre, radiusM)
  return {
    la0: Math.floor(b.minLat * 100_000),
    la1: Math.ceil(b.maxLat * 100_000),
    lo0: Math.floor(b.minLon * 100_000),
    lo1: Math.ceil(b.maxLon * 100_000),
  }
}
