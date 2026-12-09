// The geometry of alerts.md section 4.2. It is its own small copy, not core/src/geo: the engine's distance is the
// equirectangular one (good to under 5 km, cheap, and the same in Kotlin), where core/src/geo uses haversine.

/** Mean Earth radius in metres (same value as core/src/geo). */
export const R = 6371008.8
export const RAD = Math.PI / 180

const COMPASS_WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const

/** Rounds half away from zero (used for positions). Never returns negative zero. */
export function roundHalfAway(x: number): number {
  const r = x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5)
  return r === 0 ? 0 : r
}

/** Rounds half up, toward positive infinity (used for distances and intervals, which are never negative). */
export function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5)
}

/** Degrees to integers of 1e-5 degree. */
export function toLat5(deg: number): number {
  return roundHalfAway(deg * 1e5)
}

/** Distance in metres between two positions given in degrees. */
export function distM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD
  const dLon = (lon2 - lon1) * RAD * Math.cos(((lat1 + lat2) / 2) * RAD)
  return R * Math.sqrt(dLat * dLat + dLon * dLon)
}

/** Bearing from the first position to the second, degrees clockwise from north in [0, 360). */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD
  const dLon = (lon2 - lon1) * RAD * Math.cos(((lat1 + lat2) / 2) * RAD)
  const deg = (Math.atan2(dLon, dLat) / RAD) % 360
  const wrapped = deg < 0 ? deg + 360 : deg
  return wrapped >= 360 ? 0 : wrapped
}

/** The word for a bearing: each point owns 45 degrees centred on it, and a boundary goes to the clockwise one. */
export function compassWord(bearing: number): string {
  const idx = Math.floor((((bearing + 22.5) % 360) + 360) % 360 / 45)
  return COMPASS_WORDS[idx] as string
}

export interface Box5 {
  la0: number
  la1: number
  lo0: number
  lo1: number
}

/** The box in lat5 and lon5 for a radius in metres around a position in degrees (alerts.md 4.2). */
export function boxFor(lat: number, lon: number, radiusM: number): Box5 {
  const dLat5 = Math.ceil(radiusM / 1.11195)
  const dLon5 = Math.ceil(radiusM / (1.11195 * Math.cos(lat * RAD)))
  const lat5 = toLat5(lat)
  const lon5 = toLat5(lon)
  return { la0: lat5 - dLat5, la1: lat5 + dLat5, lo0: lon5 - dLon5, lo1: lon5 + dLon5 }
}
