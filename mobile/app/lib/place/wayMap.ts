// The map of Which way? (ux.md S-10): the place in the middle, at the closest whole zoom that still shows the person.
// Pure: Web Mercator sums, no Leaflet, so the rules are tested without a map.

/** Closest and furthest zoom the screen chooses for itself; the person may zoom further by hand. */
export const WAY_MAX_ZOOM = 17
export const WAY_MIN_ZOOM = 5
/** With no position yet: the place at street level. */
export const WAY_START_ZOOM = 15
/** Room kept between the person's dot and the edge of the map, in px. */
export const WAY_EDGE_PX = 32

const TILE = 256

function mercY(lat: number): number {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2
}

/** The closest whole zoom at which `me` lies inside a map of `size` centred on `place`, `edgePx` in from its sides. */
export function fitZoom(place: { lat: number; lon: number }, me: { lat: number; lon: number }, size: { w: number; h: number }, edgePx = WAY_EDGE_PX): number {
  const halfW = Math.max(1, size.w / 2 - edgePx)
  const halfH = Math.max(1, size.h / 2 - edgePx)
  const dx = Math.abs(me.lon - place.lon) / 360
  const dy = Math.abs(mercY(me.lat) - mercY(place.lat))
  const zx = dx === 0 ? Infinity : Math.log2(halfW / (TILE * dx))
  const zy = dy === 0 ? Infinity : Math.log2(halfH / (TILE * dy))
  const z = Math.floor(Math.min(zx, zy))
  return Math.max(WAY_MIN_ZOOM, Math.min(WAY_MAX_ZOOM, Number.isFinite(z) ? z : WAY_MAX_ZOOM))
}

/**
 * The zoom to show now. It zooms out at once when the person would leave the map, and in only when they would still
 * be well inside it one step closer (twice the room at the edge), so a person walking along the edge of a zoom does not
 * make the map jump in and out, and fresh map pictures are asked for only when the zoom really changes.
 */
export function nextWayZoom(current: number | null, place: { lat: number; lon: number }, me: { lat: number; lon: number } | null, size: { w: number; h: number }): number {
  if (me === null) return current ?? WAY_START_ZOOM
  const fit = fitZoom(place, me, size)
  if (current === null || fit < current) return fit
  const roomy = fitZoom(place, me, size, WAY_EDGE_PX * 2)
  return roomy > current ? roomy : current
}
