// The Ordnance Survey grid reference of a position (WGS84 degrees), as people who look for milestones write it: "SD 5990 4084".
// A Helmert change of datum to OSGB36, then the National Grid's transverse Mercator (the Ordnance Survey's "A guide to
// coordinate systems in Great Britain", annexes B and C): right to about 5 m, so four figures each way (10 m) are given.
// scripts/osgb.mjs does the same the other way round for the data build.
const RAD = Math.PI / 180
const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'

/** Northern Ireland and Ireland have a grid of their own: no reference is given there. */
function inIreland(lat: number, lon: number): boolean {
  return lon < -5.42 && lat > 51.3 && lat < 55.45 && !(lat > 55.24 && lon > -5.9)
}

/** Easting and northing in metres on the National Grid. */
export function nationalGrid(lat: number, lon: number): { e: number; n: number } {
  // WGS84 to Cartesian
  const A = 6378137
  const B = 6356752.3142
  const e2w = 1 - (B * B) / (A * A)
  const sin = Math.sin(lat * RAD)
  const cos = Math.cos(lat * RAD)
  const v = A / Math.sqrt(1 - e2w * sin * sin)
  const x = v * cos * Math.cos(lon * RAD)
  const y = v * cos * Math.sin(lon * RAD)
  const z = (1 - e2w) * v * sin
  // to OSGB36
  const s = 1 + 20.4894e-6
  const rx = (-0.1502 / 3600) * RAD
  const ry = (-0.247 / 3600) * RAD
  const rz = (-0.8421 / 3600) * RAD
  const x2 = -446.448 + s * x - rz * y + ry * z
  const y2 = 125.157 + rz * x + s * y - rx * z
  const z2 = -542.06 - ry * x + rx * y + s * z
  // to latitude and longitude on the Airy 1830 ellipsoid
  const a = 6377563.396
  const b = 6356256.909
  const e2 = 1 - (b * b) / (a * a)
  const p = Math.hypot(x2, y2)
  let phi = Math.atan2(z2, p * (1 - e2))
  for (let i = 0; i < 8; i++) {
    const nu = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2)
    phi = Math.atan2(z2 + e2 * nu * Math.sin(phi), p)
  }
  const lam = Math.atan2(y2, x2)
  // to the grid
  const F0 = 0.9996012717
  const phi0 = 49 * RAD
  const lam0 = -2 * RAD
  const n = (a - b) / (a + b)
  const c = Math.cos(phi)
  const t2 = Math.tan(phi) ** 2
  const si = Math.sin(phi)
  const nu = (a * F0) / Math.sqrt(1 - e2 * si * si)
  const rho = (a * F0 * (1 - e2)) / (1 - e2 * si * si) ** 1.5
  const eta2 = nu / rho - 1
  const d = phi - phi0
  const u = phi + phi0
  const M =
    b * F0 *
    ((1 + n + (5 / 4) * n ** 2 + (5 / 4) * n ** 3) * d -
      (3 * n + 3 * n ** 2 + (21 / 8) * n ** 3) * Math.sin(d) * Math.cos(u) +
      ((15 / 8) * n ** 2 + (15 / 8) * n ** 3) * Math.sin(2 * d) * Math.cos(2 * u) -
      (35 / 24) * n ** 3 * Math.sin(3 * d) * Math.cos(3 * u))
  const l = lam - lam0
  const north =
    M - 100000 +
    (nu / 2) * si * c * l ** 2 +
    (nu / 24) * si * c ** 3 * (5 - t2 + 9 * eta2) * l ** 4 +
    (nu / 720) * si * c ** 5 * (61 - 58 * t2 + t2 ** 2) * l ** 6
  const east =
    400000 +
    nu * c * l +
    (nu / 6) * c ** 3 * (nu / rho - t2) * l ** 3 +
    (nu / 120) * c ** 5 * (5 - 18 * t2 + t2 ** 2 + 14 * eta2 - 58 * t2 * eta2) * l ** 5
  return { e: east, n: north }
}

/** "SD 5990 4084", or null off the National Grid (Ireland, the sea far out, anywhere else). */
export function gridRef(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 49.7 || lat > 61.1 || lon < -9 || lon > 2.2 || inIreland(lat, lon)) return null
  const { e, n } = nationalGrid(lat, lon)
  const e100 = Math.floor(e / 100000)
  const n100 = Math.floor(n / 100000)
  if (e100 < 0 || e100 > 6 || n100 < 0 || n100 > 12) return null
  const first = LETTERS[19 - n100 - ((19 - n100) % 5) + Math.floor((e100 + 10) / 5)] as string
  const second = LETTERS[(((19 - n100) * 5) % 25) + (e100 % 5)] as string
  const four = (m: number): string => String(Math.floor((m % 100000) / 10)).padStart(4, '0')
  return `${first}${second} ${four(e)} ${four(n)}`
}
