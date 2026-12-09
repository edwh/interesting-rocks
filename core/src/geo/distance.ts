/** A position as [latitude, longitude] in degrees. */
export type LatLon = readonly [number, number]

export type DistanceUnit = 'mi' | 'km'

/** Mean Earth radius in metres. The Kotlin engine in the native plugin uses the same value. */
export const EARTH_RADIUS_M = 6371008.8

const RAD = Math.PI / 180
const METRES_PER_MILE = 1609.344

/** Great-circle distance in metres (haversine). */
export function distanceMetres(a: LatLon, b: LatLon): number {
  const h =
    Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2 +
    Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h))
}

/** Initial bearing from a to b in degrees clockwise from north, 0 up to (not including) 360. */
export function bearingDegrees(a: LatLon, b: LatLon): number {
  const phi1 = a[0] * RAD
  const phi2 = b[0] * RAD
  const dLon = (b[1] - a[1]) * RAD
  const y = Math.sin(dLon) * Math.cos(phi2)
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon)
  const deg = (Math.atan2(y, x) / RAD + 360) % 360
  return deg >= 360 ? 0 : deg
}

/** Distance for people: miles with one decimal under ten, kilometres likewise, metres when short. */
export function formatDistance(metres: number, unit: DistanceUnit = 'mi'): string {
  if (!Number.isFinite(metres) || metres < 0) return ''
  if (unit === 'km') {
    if (metres < 1000) return `${Math.round(metres)} m`
    const km = metres / 1000
    return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`
  }
  const miles = metres / METRES_PER_MILE
  if (miles < 0.1) return 'under 0.1 mi'
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`
}
