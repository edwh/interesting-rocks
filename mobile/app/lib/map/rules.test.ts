// The map's small decisions, each a plain function: the draw-mode switch, the padded request box, the saved view,
// the draw order and the labels. The canvas and the DOM only do what these say.
import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { DOM_BACK, DOM_MAX } from './protocol'
import type { MapItem } from './protocol'
import {
  COUNTRY_VIEW,
  GB_BOUNDS,
  MAX_PAN_BOUNDS,
  outsideMapArea,
  outsidePlacesArea,
  VIEW_KEY,
  ViewSaver,
  clusterZoom,
  drawOrder,
  nextDrawMode,
  paddedBbox,
  readView,
  startView,
  liftPan,
  sidePan,
  withSelected,
} from './rules'

describe('nextDrawMode', () => {
  it('CU-MODE-01 starts in DOM mode up to 300 items and on canvas above [REQ-03]', () => {
    expect(DOM_MAX).toBe(300)
    expect(nextDrawMode(null, 0)).toBe('dom')
    expect(nextDrawMode(null, 300)).toBe('dom')
    expect(nextDrawMode(null, 301)).toBe('canvas')
  })

  it('CU-MODE-02 goes from DOM to canvas only above 300 [REQ-03]', () => {
    expect(nextDrawMode('dom', 300)).toBe('dom')
    expect(nextDrawMode('dom', 301)).toBe('canvas')
  })

  it('CU-MODE-03 goes back from canvas to DOM only below 240, so a count near 300 does not make it flicker [REQ-03]', () => {
    expect(DOM_BACK).toBe(240)
    expect(nextDrawMode('canvas', 299)).toBe('canvas')
    expect(nextDrawMode('canvas', 240)).toBe('canvas')
    expect(nextDrawMode('canvas', 239)).toBe('dom')
    // a run of counts around the threshold changes mode at most twice
    let mode: 'dom' | 'canvas' | null = null
    let changes = 0
    for (const n of [290, 305, 298, 301, 260, 280, 310, 245, 239, 250, 299]) {
      const next = nextDrawMode(mode, n)
      if (mode !== null && next !== mode) changes++
      mode = next
    }
    expect(changes).toBe(2)
  })
})

describe('request box and zoom', () => {
  it('CU-VIEW-01 pads the box by 10 percent of its width and height on every side [REQ-03]', () => {
    const b = paddedBbox({ west: -3, south: 51, east: -1, north: 53 }, 0.1)
    expect(b[0]).toBeCloseTo(-3.2)
    expect(b[1]).toBeCloseTo(50.8)
    expect(b[2]).toBeCloseTo(-0.8)
    expect(b[3]).toBeCloseTo(53.2)
  })

  it('CU-VIEW-02 asks at the nearest whole zoom, and never above 19 or below 0 [REQ-03]', () => {
    expect(clusterZoom(9.4)).toBe(9)
    expect(clusterZoom(9.5)).toBe(10)
    expect(clusterZoom(-1)).toBe(0)
    expect(clusterZoom(25)).toBe(19)
  })
})

describe('the saved view', () => {
  it('CU-VIEW-03 reads a stored view back, and refuses anything out of range or not numbers [REQ-03]', () => {
    expect(VIEW_KEY).toBe('ir.map.view.v1')
    expect(readView({ lat: 51.5, lon: -0.12, zoom: 12 })).toEqual({ lat: 51.5, lon: -0.12, zoom: 12 })
    for (const bad of [null, 'x', {}, { lat: 91, lon: 0, zoom: 5 }, { lat: 50, lon: 181, zoom: 5 }, { lat: 50, lon: 0, zoom: 30 }, { lat: '50', lon: 0, zoom: 5 }, { lat: Number.NaN, lon: 0, zoom: 5 }]) {
      expect(readView(bad)).toBeNull()
    }
  })

  it('CU-VIEW-04 starts at the saved view, and on the first start fits Great Britain and Northern Ireland with 16 px of padding [REQ-03]', () => {
    expect(startView({ lat: 51.5, lon: -0.12, zoom: 12 })).toEqual({ kind: 'view', centre: [51.5, -0.12], zoom: 12 })
    expect(startView(null)).toEqual({ kind: 'fit', bounds: GB_BOUNDS, padding: 16 })
    expect(GB_BOUNDS).toEqual([[49.9, -8.2], [60.9, 1.8]])
    // The pan limit holds the start view and the whole of the data with room round it.
    expect(MAX_PAN_BOUNDS[0][0]).toBeLessThan(GB_BOUNDS[0][0])
    expect(MAX_PAN_BOUNDS[0][1]).toBeLessThan(GB_BOUNDS[0][1])
    expect(MAX_PAN_BOUNDS[1][0]).toBeGreaterThan(GB_BOUNDS[1][0])
    expect(MAX_PAN_BOUNDS[1][1]).toBeGreaterThan(GB_BOUNDS[1][1])
  })

  it('CU-VIEW-05 saves the view once it has been still for the delay, and only the latest [REQ-03]', () => {
    const clock = new FakeClock()
    const saved: unknown[] = []
    const saver = new ViewSaver({ clock, delayMs: 1000, save: (v) => void saved.push(v) })
    saver.changed({ lat: 51, lon: -1, zoom: 8 })
    clock.advance(900)
    saver.changed({ lat: 52, lon: -2, zoom: 9 })
    clock.advance(999)
    expect(saved).toEqual([])
    clock.advance(1)
    expect(saved).toEqual([{ lat: 52, lon: -2, zoom: 9 }])
    clock.advance(10_000)
    expect(saved).toHaveLength(1)
  })

  it('CU-VIEW-06 saves at once on flush (the app going to the background) and not twice [REQ-03]', () => {
    const clock = new FakeClock()
    const saved: unknown[] = []
    const saver = new ViewSaver({ clock, delayMs: 1000, save: (v) => void saved.push(v) })
    saver.flush() // nothing to save
    saver.changed({ lat: 51, lon: -1, zoom: 8 })
    saver.flush()
    clock.advance(5000)
    expect(saved).toEqual([{ lat: 51, lon: -1, zoom: 8 }])
  })
})

const place = (row: number, lat: number, extra: Partial<Extract<MapItem, { kind: 'place' }>> = {}): MapItem => ({ kind: 'place', lat, lon: -2, row, layer: 0, access: 0, tier: 1, ...extra })
const cluster = (id: number, lat: number): MapItem => ({ kind: 'cluster', lat, lon: -2, count: 5, id })

describe('drawOrder', () => {
  it('CU-ORDER-01 draws north to south so the southern pin lies on top, and the selected place last [REQ-03]', () => {
    const items = [place(1, 51.0), place(2, 53.0), cluster(9, 52.0), place(3, 52.5)]
    expect(drawOrder(items, null).map((i) => (i.kind === 'place' ? i.row : `c${i.id}`))).toEqual([2, 3, 'c9', 1])
    expect(drawOrder(items, 2).map((i) => (i.kind === 'place' ? i.row : `c${i.id}`))).toEqual([3, 'c9', 1, 2])
  })

  it('CU-ORDER-02 breaks a tie of latitude by row number so the order never changes between draws [REQ-03]', () => {
    const items = [place(7, 52), place(3, 52), place(5, 52)]
    expect(drawOrder(items, null).map((i) => (i as { row: number }).row)).toEqual([3, 5, 7])
  })

  it('CU-ORDER-03 does not change the array it is given [REQ-03]', () => {
    const items = [place(1, 51), place(2, 53)]
    drawOrder(items, null)
    expect(items.map((i) => (i as { row: number }).row)).toEqual([1, 2])
  })
})

describe('liftPan', () => {
  const size = { x: 400, y: 800 }

  it('CU-LIFT-01 a pin under the card is moved into the middle of the part above it, sideways only when it is at the edge [REQ-03]', () => {
    // The card covers 62 percent: the top 304 px show. A pin in the middle of the screen is under it.
    const pan = liftPan({ x: 200, y: 400 }, size) as { dx: number; dy: number }
    expect(pan.dx).toBe(0)
    const after = 400 - pan.dy
    expect(after).toBeGreaterThanOrEqual(72)
    expect(after).toBeLessThanOrEqual(304 - 40)
    expect(liftPan({ x: 10, y: 150 }, size)?.dx).toBe(10 - 200)
  })

  it('CU-LIFT-02 a pin already visible above the card with room round it is left where it is [REQ-03]', () => {
    expect(liftPan({ x: 200, y: 150 }, size)).toBeNull()
    expect(liftPan({ x: 100, y: 100 }, size)).toBeNull()
  })

  it('CU-LIFT-03 a pin just above the card, or under the buttons at the top, is moved too [REQ-03]', () => {
    expect(liftPan({ x: 200, y: 290 }, size)).not.toBeNull()
    expect(liftPan({ x: 200, y: 20 }, size)).not.toBeNull()
  })
})

describe('sidePan', () => {
  // An iPad on its side with the card panel covering the left 384 px.
  const size = { x: 1024, y: 768 }
  const left = 384

  it('AU-WIDE-04 a pin under the side panel moves to the middle of the map beside it [REQ-03]', () => {
    const pan = sidePan({ x: 200, y: 400 }, size, left) as { dx: number; dy: number }
    expect(200 - pan.dx).toBe(384 + (1024 - 384) / 2)
    expect(pan.dy).toBe(0)
  })

  it('AU-WIDE-05 a pin already beside the panel with room round it stays; one under the top bar or the bottom row moves up or down only [REQ-03]', () => {
    expect(sidePan({ x: 700, y: 400 }, size, left)).toBeNull()
    expect(sidePan({ x: 420, y: 100 }, size, left)).toBeNull()
    const high = sidePan({ x: 700, y: 20 }, size, left) as { dx: number; dy: number }
    expect(high.dx).toBe(0)
    expect(20 - high.dy).toBeGreaterThan(72)
    const low = sidePan({ x: 700, y: 740 }, size, left) as { dx: number; dy: number }
    expect(low.dx).toBe(0)
    expect(740 - low.dy).toBeLessThan(768 - 120)
  })
})

describe('withSelected', () => {
  const sel = { row: 99, lat: 52.2, lon: -1.9, layer: 3, access: 1, tier: 2 }

  it('CU-SELECT-01 adds the selected place when the reply does not hold it, so a filtered-out place is still drawn [REQ-03]', () => {
    const out = withSelected([place(1, 51)], sel)
    expect(out).toHaveLength(2)
    expect(out[1]).toEqual({ kind: 'place', ...sel })
  })

  it('CU-SELECT-02 keeps the one copy when the reply already holds it, and passes everything through with nothing selected [REQ-03]', () => {
    const items = [place(1, 51), place(99, 52.2)]
    expect(withSelected(items, sel)).toHaveLength(2)
    expect(withSelected(items, null)).toBe(items)
  })
})

describe('far from the places', () => {
  it('CU-FAR-01 a position outside the box the map can show is outside the map\'s area: New York, Sydney, Madrid; Kendal, Paris and Brussels are not [REQ-06]', () => {
    expect(outsideMapArea(40.7128, -74.006)).toBe(true)
    expect(outsideMapArea(-33.87, 151.21)).toBe(true)
    expect(outsideMapArea(40.42, -3.7)).toBe(true)
    expect(outsideMapArea(54.328, -2.7285)).toBe(false)
    expect(outsideMapArea(48.8566, 2.3522)).toBe(false)
    expect(outsideMapArea(50.85, 4.35)).toBe(false)
    // the edges of MAX_PAN_BOUNDS are inside
    const [[s, w], [n, e]] = MAX_PAN_BOUNDS
    expect(outsideMapArea(s, w)).toBe(false)
    expect(outsideMapArea(n, e)).toBe(false)
    expect(outsideMapArea(s - 0.01, w)).toBe(true)
    expect(outsideMapArea(n, e + 0.01)).toBe(true)
  })

  it('CU-FAR-02 a point outside the data\'s own box is outside the places\' area: Paris, the sea west of Ireland; Kendal, Belfast and the North Sea off Northumberland are not [REQ-03]', () => {
    expect(outsidePlacesArea(48.8566, 2.3522)).toBe(true)
    expect(outsidePlacesArea(53.5, -14.5)).toBe(true)
    expect(outsidePlacesArea(40.7128, -74.006)).toBe(true)
    expect(outsidePlacesArea(54.328, -2.7285)).toBe(false)
    expect(outsidePlacesArea(54.6, -5.93)).toBe(false)
    expect(outsidePlacesArea(55.8, 1.0)).toBe(false)
    const [[s, w], [n, e]] = GB_BOUNDS
    expect(outsidePlacesArea(s, w)).toBe(false)
    expect(outsidePlacesArea(n, e)).toBe(false)
    expect(outsidePlacesArea(s - 0.01, w)).toBe(true)
  })

  it('CU-FAR-03 the whole-country view is the first start\'s view [REQ-03]', () => {
    expect(COUNTRY_VIEW).toEqual(startView(null))
  })
})
