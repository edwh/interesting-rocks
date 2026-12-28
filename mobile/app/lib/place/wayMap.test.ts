import { describe, expect, it } from 'vitest'
import { WAY_EDGE_PX, WAY_MAX_ZOOM, WAY_MIN_ZOOM, WAY_START_ZOOM, fitZoom, nextWayZoom } from './wayMap'

const PLACE = { lat: 54.914, lon: -1.5895 }
const SIZE = { w: 360, h: 260 }

/** Where `me` falls on a map centred on PLACE at zoom z, in px from the centre (Web Mercator). */
function offsetPx(me: { lat: number; lon: number }, z: number): { x: number; y: number } {
  const y = (lat: number) => {
    const r = (lat * Math.PI) / 180
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2
  }
  const world = 256 * 2 ** z
  return { x: ((me.lon - PLACE.lon) / 360) * world, y: (y(me.lat) - y(PLACE.lat)) * world }
}

describe('the map of Which way?', () => {
  it('AU-WAY-16 the zoom is the closest whole one that keeps the person inside the map, the place in the middle [REQ-06]', () => {
    for (const me of [
      { lat: PLACE.lat - 0.009, lon: PLACE.lon },
      { lat: PLACE.lat + 0.03, lon: PLACE.lon + 0.05 },
      { lat: PLACE.lat, lon: PLACE.lon - 0.4 },
    ]) {
      const z = fitZoom(PLACE, me, SIZE)
      expect(Number.isInteger(z)).toBe(true)
      const at = offsetPx(me, z)
      expect(Math.abs(at.x)).toBeLessThanOrEqual(SIZE.w / 2 - WAY_EDGE_PX)
      expect(Math.abs(at.y)).toBeLessThanOrEqual(SIZE.h / 2 - WAY_EDGE_PX)
      // One step closer the person would be off the map, or too near its edge.
      const closer = offsetPx(me, z + 1)
      expect(Math.abs(closer.x) > SIZE.w / 2 - WAY_EDGE_PX || Math.abs(closer.y) > SIZE.h / 2 - WAY_EDGE_PX).toBe(true)
    }
  })

  it('AU-WAY-17 standing at the place the zoom stops at street level, far away at the whole region, and with no position it starts at 15 [REQ-06]', () => {
    expect(fitZoom(PLACE, PLACE, SIZE)).toBe(WAY_MAX_ZOOM)
    expect(fitZoom(PLACE, { lat: 51.5, lon: -0.1 }, SIZE)).toBe(WAY_MIN_ZOOM)
    expect(nextWayZoom(null, PLACE, null, SIZE)).toBe(WAY_START_ZOOM)
    expect(nextWayZoom(12, PLACE, null, SIZE)).toBe(12)
  })

  it('AU-WAY-18 it zooms out at once, but in only when the person is well inside, so a walk along the edge does not make it jump [REQ-06][REQ-14]', () => {
    const near = { lat: PLACE.lat - 0.009, lon: PLACE.lon }
    const z = fitZoom(PLACE, near, SIZE)
    expect(nextWayZoom(z + 2, PLACE, near, SIZE)).toBe(z)
    // Just inside the next zoom, but not by twice the room at the edge: it stays.
    const half = SIZE.h / 2
    const world = 256 * 2 ** (z + 1)
    const justInside = { lat: PLACE.lat - ((half - WAY_EDGE_PX - 4) / world) * 360 * Math.cos((PLACE.lat * Math.PI) / 180) * 0.999, lon: PLACE.lon }
    expect(fitZoom(PLACE, justInside, SIZE)).toBe(z + 1)
    expect(nextWayZoom(z, PLACE, justInside, SIZE)).toBe(z)
    // Walking on towards the place, it steps in.
    const closer = { lat: PLACE.lat - 0.001, lon: PLACE.lon }
    expect(nextWayZoom(z, PLACE, closer, SIZE)).toBeGreaterThan(z)
  })
})
