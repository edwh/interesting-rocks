// The controller against a fake cluster client, fake base layers and real Leaflet in happy-dom (which has no 2D
// canvas, so nothing is painted; what is drawn is read through the test seam). CT-MAP-03 and the rules of 9.3 to 9.7.
import { afterEach, describe, expect, it } from 'vitest'
import L from 'leaflet'
import { FakeClock } from '@rocks/core/ports'
import type { Fix } from '@rocks/core/ports'
import { BaseLayerManager } from './baseLayers/manager'
import type { BaseLayer } from './baseLayers/BaseLayer'
import { MapController } from './MapController'
import type { ClusterPort, MapEvents, MapMove } from './MapController'
import type { Bbox, ClusterReply, MapItem, PinFilter } from './protocol'
import { DOM_MAX } from './protocol'
import type { SavedView } from './rules'
import { openFilter, packItems } from './testkit'

const CENTRE: SavedView = { lat: 51.38, lon: -2.36, zoom: 15 }
const DELAYS = { mapMoveDebounceMs: 60, mapFilterDebounceMs: 150, mapBusyAfterMs: 400, viewSaveDebounceMs: 1000 }
const LAYERS = [{ idx: 0, color: '#e34948', ink: '#ffffff', icon: 'figure', name: 'Public art' }]

class FakeClient implements ClusterPort {
  filters: PinFilter[] = []
  requests: Array<{ bbox: Bbox; zoom: number; resolve: (r: ClusterReply | null) => void }> = []
  expands: Array<{ id: number; resolve: (z: number | null) => void }> = []
  disposed = false
  filter(spec: PinFilter) {
    this.filters.push(spec)
    return Promise.resolve({ passing: 1, ms: 1 })
  }
  clusters(bbox: Bbox, zoom: number) {
    return new Promise<ClusterReply | null>((resolve) => this.requests.push({ bbox, zoom, resolve }))
  }
  expand(id: number) {
    return new Promise<number | null>((resolve) => this.expands.push({ id, resolve }))
  }
  dispose() {
    this.disposed = true
  }
  reply(items: MapItem[], total = items.length): void {
    const req = this.requests.shift()
    if (!req) throw new Error('no request is waiting')
    req.resolve({ items: packItems(items), total })
  }
}

class Stub implements BaseLayer {
  s: 'ok' | 'off' = 'off'
  /** What the layer was told about following, each with the map's zoom at that moment. */
  following: Array<{ on: boolean; zoom: number | null }> = []
  zoomNow: () => number | null = () => null
  setFollowing(on: boolean) {
    this.following.push({ on, zoom: this.zoomNow() })
  }
  constructor(readonly id: BaseLayer['id']) {}
  async attach() {
    this.s = 'ok'
  }
  detach() {
    this.s = 'off'
  }
  status() {
    return this.s
  }
  attribution() {
    return []
  }
}

const place = (row: number, dLat = 0, dLon = 0, extra: Partial<Extract<MapItem, { kind: 'place' }>> = {}): MapItem => ({
  kind: 'place', lat: CENTRE.lat + dLat, lon: CENTRE.lon + dLon, row, layer: 0, access: 0, tier: 1, ...extra,
})
const cluster = (id: number, count: number, dLat = 0, dLon = 0): MapItem => ({ kind: 'cluster', lat: CENTRE.lat + dLat, lon: CENTRE.lon + dLon, count, id })

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

const els: HTMLElement[] = []
afterEach(() => {
  for (const e of els.splice(0)) e.remove()
})

function setup(over: { saved?: SavedView | null; coverLeft?: () => number } = {}) {
  const clock = new FakeClock()
  const client = new FakeClient()
  const saved: SavedView[] = []
  const log = {
    move: [] as MapMove[],
    select: [] as number[],
    choose: [] as number[][],
    empty: [] as number[],
    shown: [] as Array<{ items: number; places: number; mode: string; indexed: boolean }>,
    busy: [] as boolean[],
    follow: [] as string[],
    hand: 0,
    base: [] as unknown[],
  }
  const events: MapEvents = {
    move: (v) => log.move.push(v),
    select: (r) => log.select.push(r),
    choose: (r) => log.choose.push(r),
    emptyTap: () => log.empty.push(1),
    shown: (s) => log.shown.push(s),
    busy: (b) => log.busy.push(b),
    follow: (m) => log.follow.push(m),
    handMove: () => void log.hand++,
    base: (s) => log.base.push(s),
  }
  const osm = new Stub('osm')
  const bases = new BaseLayerManager({ overview: new Stub('overview'), osm, plain: new Stub('plain'), log: () => undefined, onChange: () => undefined })
  const c = new MapController({
    clock, delays: DELAYS, client, bases, labels: null, saveView: (v) => saved.push(v), log: () => undefined, reducedMotion: () => true, events,
    coverLeft: over.coverLeft,
  })
  const el = document.createElement('div')
  el.style.width = '400px'
  el.style.height = '700px'
  // happy-dom does no layout; Leaflet reads the size from these.
  Object.defineProperty(el, 'clientWidth', { value: 400 })
  Object.defineProperty(el, 'clientHeight', { value: 700 })
  document.body.appendChild(el)
  els.push(el)
  const map = c.mount(el, over.saved === undefined ? CENTRE : over.saved)
  osm.zoomNow = () => map.getZoom()
  c.setLayers(LAYERS)
  return { clock, client, saved, log, c, el, map, osm }
}

/** The request the first move end makes once its debounce has passed. */
async function firstRequest(s: ReturnType<typeof setup>): Promise<void> {
  s.clock.advance(DELAYS.mapMoveDebounceMs)
  await flush()
}

describe('MapController: asking for what is in view', () => {
  it('CT-MAP-03 asks for the view padded by 10 percent at the nearest whole zoom, after the move debounce and not before [REQ-03]', async () => {
    const s = setup()
    expect(s.client.requests).toHaveLength(0)
    s.clock.advance(DELAYS.mapMoveDebounceMs - 1)
    expect(s.client.requests).toHaveLength(0)
    s.clock.advance(1)
    expect(s.client.requests).toHaveLength(1)
    const r = s.client.requests[0] as (typeof s.client.requests)[number]
    expect(r.zoom).toBe(15)
    const b = s.map.getBounds()
    const w = b.getEast() - b.getWest()
    expect(r.bbox[0]).toBeCloseTo(b.getWest() - 0.1 * w, 6)
    expect(r.bbox[2]).toBeCloseTo(b.getEast() + 0.1 * w, 6)
    expect(s.log.move).toHaveLength(1)
  })

  it('CT-MAP-04 asks once for a run of moves inside the debounce [REQ-03]', async () => {
    const s = setup()
    s.map.setView([51.4, -2.3], 15, { animate: false })
    s.clock.advance(30)
    s.map.setView([51.41, -2.3], 15, { animate: false })
    s.clock.advance(59)
    expect(s.client.requests).toHaveLength(0)
    s.clock.advance(1)
    expect(s.client.requests).toHaveLength(1)
  })
})

describe('MapController: drawing modes', () => {
  it('CT-MAP-05 draws DOM markers for a few items, and canvas above 300, back to DOM only below 240 [REQ-03]', async () => {
    const s = setup()
    const many = (n: number) => Array.from({ length: n }, (_, i) => place(i + 1, i * 1e-6))
    await firstRequest(s)
    s.client.reply(many(50))
    await flush()
    expect(s.c.testApi().drawn().mode).toBe('dom')
    expect(s.el.querySelectorAll('.ir-marker').length).toBe(50)

    s.map.setView([51.39, -2.36], 15, { animate: false })
    await firstRequest(s)
    s.client.reply(many(DOM_MAX + 1))
    await flush()
    expect(s.c.testApi().drawn().mode).toBe('canvas')
    expect(s.el.querySelectorAll('.ir-marker').length).toBe(0)
    expect(s.el.getAttribute('role')).toBe('img')
    expect(s.el.getAttribute('aria-label')).toBe('Map of places. 301 places in view. Open the list to browse.')

    s.map.setView([51.4, -2.36], 15, { animate: false })
    await firstRequest(s)
    s.client.reply(many(260))
    await flush()
    expect(s.c.testApi().drawn().mode).toBe('canvas') // between 240 and 300 it stays

    s.map.setView([51.41, -2.36], 15, { animate: false })
    await firstRequest(s)
    s.client.reply(many(239))
    await flush()
    expect(s.c.testApi().drawn().mode).toBe('dom')
    expect(s.el.querySelectorAll('.ir-marker').length).toBe(239)
    expect(s.el.getAttribute('role')).toBe('group')
    expect(s.log.shown.map((x) => (x as { mode: string }).mode)).toEqual(['dom', 'canvas', 'canvas', 'dom'])
  })

  it('CT-MAP-06 counts a cluster as the places it holds in the label and the shown count [REQ-03]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(1), cluster(7, 40)])
    await flush()
    expect(s.log.shown[0]).toEqual({ items: 2, places: 41, mode: 'dom', indexed: false })
  })

  it('CT-MAP-06b says an answer is from an index only after a filter has been built [REQ-04]', async () => {
    const s = setup()
    s.c.setFilter(openFilter())
    s.clock.advance(DELAYS.mapFilterDebounceMs)
    await flush() // the filter is done, the view is asked for again
    s.clock.advance(DELAYS.mapMoveDebounceMs)
    await flush()
    s.client.reply([])
    await flush()
    s.client.reply([])
    await flush()
    expect(s.log.shown.at(-1)).toMatchObject({ items: 0, indexed: true })
  })

  it('CT-MAP-07 draws the selected place even when the reply does not hold it, and stops when it is deselected [REQ-03]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(1)])
    await flush()
    s.c.setSelected({ row: 99, lat: CENTRE.lat + 0.0001, lon: CENTRE.lon, layer: 0, access: 1, tier: 2 })
    const rows = () => s.c.testApi().drawn().items.map((i) => (i.kind === 'place' ? i.row : -1))
    expect(rows()).toEqual([1, 99])
    expect(s.el.querySelectorAll('.ir-marker .selected').length).toBe(1)
    s.c.setSelected(null)
    expect(rows()).toEqual([1])
    expect(s.el.querySelectorAll('.ir-marker').length).toBe(1)
  })

  it('CT-MAP-08 changes a badge from the marks without asking the engine for anything [REQ-04]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(5)])
    await flush()
    expect(s.el.querySelector('.ir-marker .visited')).toBeNull()
    s.c.setMarks(new Set([5]), new Set())
    expect(s.el.querySelector('.ir-marker .visited')).not.toBeNull()
    expect(s.client.requests).toHaveLength(0)
    expect(s.client.filters).toHaveLength(0)
  })
})

describe('MapController: filters', () => {
  it('CT-MAP-09 sends only the latest of several filters inside the debounce, then asks for the view again [REQ-04]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(1)])
    await flush()
    s.c.setFilter(openFilter(8, { layers: [1] }))
    s.clock.advance(100)
    s.c.setFilter(openFilter(8, { layers: [2] }))
    s.clock.advance(100)
    s.c.setFilter(openFilter(8, { layers: [3] }))
    s.clock.advance(149)
    expect(s.client.filters).toHaveLength(0)
    s.clock.advance(1)
    expect(s.client.filters).toHaveLength(1)
    expect(s.client.filters[0]?.layers).toEqual([3])
    await flush()
    expect(s.client.requests).toHaveLength(1) // the view is asked for again on the new index
  })
})

describe('MapController: taps', () => {
  async function drawn(items: MapItem[]) {
    const s = setup()
    await firstRequest(s)
    s.client.reply(items)
    await flush()
    return s
  }
  const at = (s: ReturnType<typeof setup>, lat: number, lon: number) => s.map.latLngToContainerPoint([lat, lon])
  const tap = (s: ReturnType<typeof setup>, p: L.Point) => s.map.fire('click', { containerPoint: p, latlng: s.map.containerPointToLatLng(p) })

  it('CT-MAP-10 opens the place under a tap, and offers the chooser when 48 px targets overlap [REQ-03]', async () => {
    // At zoom 15 one degree of longitude is 23,301 px: places 1 and 2 are 47 px apart, place 3 is far away.
    const s = await drawn([place(1), place(2, 0, 0.002), place(3, 0.01, 0.01)])
    const p1 = at(s, CENTRE.lat, CENTRE.lon)
    tap(s, L.point(p1.x - 2, p1.y))
    expect(s.log.select).toEqual([1])
    expect(s.log.choose).toEqual([])
    // halfway between them the tap is 23.3 px from each: both targets are under it
    tap(s, at(s, CENTRE.lat, CENTRE.lon + 0.001))
    expect(s.log.choose).toHaveLength(1)
    expect((s.log.choose[0] as number[]).slice().sort()).toEqual([1, 2])
  })

  it('CT-MAP-11 closes the card on a tap on empty map [REQ-03]', async () => {
    const s = await drawn([place(1)])
    const p = at(s, CENTRE.lat, CENTRE.lon)
    tap(s, L.point(p.x + 200, p.y + 200))
    expect(s.log.empty).toHaveLength(1)
    expect(s.log.select).toEqual([])
  })

  it('CT-MAP-12 asks the engine where a tapped cluster breaks up and zooms there, at least one level in [REQ-03]', async () => {
    const s = await drawn([cluster(42, 30)])
    tap(s, at(s, CENTRE.lat, CENTRE.lon))
    expect(s.client.expands.map((e) => e.id)).toEqual([42])
    ;(s.client.expands[0] as { resolve: (z: number) => void }).resolve(13)
    await flush()
    expect(s.map.getZoom()).toBe(16) // 13 is not deeper than 15, so one level in
    expect(s.log.select).toEqual([])
  })

  it('CT-MAP-12b a cluster opened while the map follows the person ends the following: the person has sent the map to look at it, and the next position must not pull it back [REQ-03][REQ-06]', async () => {
    const here = (lat: number, lon: number): Fix => ({ lat, lon, accuracyM: 20, atMs: 0 })
    const s = await drawn([cluster(42, 30)])
    s.c.setFix(here(CENTRE.lat, CENTRE.lon), null)
    s.c.setFollow('centre')
    expect(s.log.follow).toEqual([])
    tap(s, at(s, CENTRE.lat, CENTRE.lon))
    ;(s.client.expands.at(-1) as { resolve: (z: number) => void }).resolve(17)
    await flush()
    expect(s.log.follow).toEqual(['off'])
    const where = s.map.getCenter()
    s.clock.advance(2000)
    s.c.setFix(here(CENTRE.lat + 0.01, CENTRE.lon), null)
    expect(s.map.getCenter().lat).toBeCloseTo(where.lat, 5)
  })

  it('CT-MAP-13 leaves the zoom alone when the engine has no answer for the cluster [REQ-03]', async () => {
    const s = await drawn([cluster(42, 30)])
    tap(s, at(s, CENTRE.lat, CENTRE.lon))
    ;(s.client.expands[0] as { resolve: (z: null) => void }).resolve(null)
    await flush()
    expect(s.map.getZoom()).toBe(15)
  })

  it('CT-MAP-14 selects a place from the keyboard without a hit test, and expands a cluster the same way [REQ-15]', async () => {
    const s = await drawn([place(7), place(8, 0, 0.00001), cluster(3, 9, 0.01, 0.01)])
    const markers = s.el.querySelectorAll<HTMLElement>('.leaflet-marker-icon')
    expect(markers.length).toBe(3)
    // Leaflet turns Enter on a focused marker into a click without a position
    const marker = [...(s.map as unknown as { _layers: Record<string, L.Layer> })._layers ? Object.values((s.map as unknown as { _layers: Record<string, L.Layer> })._layers) : []].find(
      (l) => l instanceof L.Marker && (l as L.Marker).getLatLng().lat === CENTRE.lat && (l as L.Marker).getLatLng().lng === CENTRE.lon + 0.00001,
    ) as L.Marker
    marker.fire('click', { originalEvent: new KeyboardEvent('keypress', { key: 'Enter' }), latlng: marker.getLatLng() })
    expect(s.log.select).toEqual([8])
  })

  it('CT-MAP-15 offers the stacked places of one position together [REQ-03]', async () => {
    const s = await drawn([place(1), place(2), place(3)])
    tap(s, at(s, CENTRE.lat, CENTRE.lon))
    expect((s.log.choose[0] as number[]).slice().sort()).toEqual([1, 2, 3])
  })

  it('CT-MAP-16 answers the test seam hit(x, y) as a tap would [REQ-03]', async () => {
    const s = await drawn([place(1)])
    const p = at(s, CENTRE.lat, CENTRE.lon)
    expect(s.c.testApi().hit(p.x, p.y)).toEqual({ kind: 'places', rows: [1] })
    expect(s.c.testApi().hit(p.x + 300, p.y)).toBeNull()
  })
})

describe('MapController: busy, view and idle', () => {
  it('CT-MAP-17 says busy once an answer takes longer than 400 ms and clears it on the answer [REQ-03]', async () => {
    const s = setup()
    await firstRequest(s)
    s.clock.advance(399)
    expect(s.log.busy).toEqual([])
    s.clock.advance(1)
    expect(s.log.busy).toEqual([true])
    s.client.reply([place(1)])
    await flush()
    expect(s.log.busy).toEqual([true, false])
  })

  it('CT-MAP-18 says nothing about busy for a quick answer [REQ-03]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(1)])
    await flush()
    s.clock.advance(5000)
    expect(s.log.busy).toEqual([])
  })

  it('CT-MAP-19 saves the view after it has been still for a second, and at once on flush [REQ-03]', async () => {
    const s = setup()
    s.clock.advance(999)
    expect(s.saved).toEqual([])
    s.clock.advance(1)
    expect(s.saved).toHaveLength(1)
    expect(s.saved[0]?.zoom).toBe(15)
    s.map.setView([51.5, -2.5], 12, { animate: false })
    s.c.flush()
    expect(s.saved).toHaveLength(2)
    expect(s.saved[1]).toMatchObject({ zoom: 12 })
  })

  it('CT-MAP-20 starts on Great Britain and Northern Ireland when nothing was saved [REQ-03]', () => {
    const s = setup({ saved: null })
    const b = s.map.getBounds()
    expect(s.map.getZoom()).toBeLessThan(8)
    expect(b.getCenter().lat).toBeGreaterThan(50)
    expect(b.getCenter().lat).toBeLessThan(61)
  })

  it('CT-MAP-21 is idle only when no debounce or request is outstanding [REQ-03]', async () => {
    const s = setup()
    let idle = false
    void s.c.idle().then(() => (idle = true))
    await flush()
    expect(idle).toBe(false)
    s.clock.advance(60)
    await flush()
    expect(idle).toBe(false) // the request is out
    s.client.reply([place(1)])
    await flush()
    expect(idle).toBe(true)
  })

  it('CT-MAP-21b is idle again after filters and moves that replaced each other inside their debounce [REQ-04]', async () => {
    const s = setup()
    await firstRequest(s)
    s.client.reply([place(1)])
    await flush()
    s.c.setFilter(openFilter(8, { layers: [1] }))
    s.clock.advance(50)
    s.c.setFilter(openFilter(8, { layers: [2] }))
    s.clock.advance(150)
    await flush()
    s.client.reply([place(1)])
    s.map.setView([51.4, -2.3], 15, { animate: false })
    s.clock.advance(20)
    s.map.setView([51.5, -2.3], 15, { animate: false })
    s.clock.advance(60)
    await flush()
    while (s.client.requests.length > 0) s.client.reply([place(1)])
    await flush()
    let idle = false
    void s.c.idle().then(() => (idle = true))
    await flush()
    expect(idle).toBe(true)
  })

  it('CT-MAP-22 flyTo keeps a closer zoom and moves to a farther one, and fit fits [REQ-03]', () => {
    const s = setup()
    s.c.flyTo([52, -1], 12)
    expect(s.map.getZoom()).toBe(15)
    expect(s.map.getCenter().lat).toBeCloseTo(52, 4)
    s.c.flyTo([52, -1], 17)
    expect(s.map.getZoom()).toBe(17)
    s.c.fit({ minLat: 51, maxLat: 51.001, minLon: -2, maxLon: -1.999 }, { padding: 10, maxZoom: 14 })
    expect(s.map.getZoom()).toBeLessThanOrEqual(14)
  })

  it('AU-WIDE-06 with a side panel over the left of the map, a place flown to shows in the middle of the part beside it, and with none in the middle [REQ-03]', () => {
    let cover = 200
    const s = setup({ coverLeft: () => cover })
    s.c.flyTo([52, -1], 15)
    expect(s.map.latLngToContainerPoint([52, -1]).x).toBeCloseTo(200 + (400 - 200) / 2, 0)
    cover = 0
    s.c.flyTo([52.01, -1.01], 15)
    expect(s.map.latLngToContainerPoint([52.01, -1.01]).x).toBeCloseTo(200, 0)
    expect(s.map.getCenter().lat).toBeCloseTo(52.01, 4)
  })

  it('AU-WIDE-07 with a side panel, a card\'s pin under the panel is brought out beside it [REQ-03]', () => {
    let cover = 0
    const s = setup({ coverLeft: () => cover })
    s.c.flyTo([52, -1], 15)
    cover = 300
    // The pin is in the middle of the map, under a panel 300 px wide: it moves to the middle of the last 100 px.
    s.c.reveal([52, -1])
    expect(s.map.latLngToContainerPoint([52, -1]).x).toBeCloseTo(350, 0)
  })

  it('CT-MAP-23 frees everything on dispose and ignores a late answer [REQ-03]', async () => {
    const s = setup()
    await firstRequest(s)
    s.c.dispose()
    expect(s.client.disposed).toBe(true)
    s.client.reply([place(1)])
    await flush()
    expect(s.log.shown).toEqual([])
  })
})

describe('MapController: my position', () => {
  const fix = (lat: number, lon: number, over: Partial<Fix> = {}): Fix => ({ lat, lon, accuracyM: 20, atMs: 0, ...over })

  it('CT-MAP-24 draws a dot at once and the accuracy circle only when it is big enough on the screen [REQ-06]', () => {
    const s = setup()
    s.c.setFix(fix(CENTRE.lat, CENTRE.lon, { accuracyM: 20 }), null)
    expect(s.el.querySelector('.ir-me')).not.toBeNull()
    expect(s.el.querySelector('.ir-accuracy')).not.toBeNull() // 40 m across at zoom 15 is 13 px
    s.c.setFix(fix(CENTRE.lat, CENTRE.lon, { accuracyM: 2 }), null)
    // the dot moves at most once a second: the circle changes with the next accepted fix
    s.clock.advance(1000)
    s.c.setFix(fix(CENTRE.lat, CENTRE.lon, { accuracyM: 2 }), null)
    expect(s.el.querySelector('.ir-accuracy')).toBeNull()
  })

  it('CT-MAP-25 draws a cone only while there is a heading [REQ-06]', () => {
    const s = setup()
    s.c.setFix(fix(CENTRE.lat, CENTRE.lon), 90)
    expect(s.el.querySelector('.ir-cone')).not.toBeNull()
    s.clock.advance(100)
    s.c.setFix(fix(CENTRE.lat, CENTRE.lon), null)
    expect(s.el.querySelector('.ir-cone')).toBeNull()
  })

  it('CT-MAP-26 follows: centres at once at zoom 14, the closest with sharp tiles, re-centres on each fix, and stops on a drag [REQ-06]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    expect(s.map.getCenter().lat).toBeCloseTo(52, 3) // not following: the map stays
    s.c.setFollow('centre')
    expect(s.map.getCenter().lat).toBeCloseTo(51.5, 4)
    expect(s.map.getZoom()).toBe(14)
    s.clock.advance(1000)
    s.c.setFix(fix(51.51, -2.49), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.51, 4)
    expect(s.map.getZoom()).toBe(14)
    // from closer in, too: at 17 the tiles under the person would be drawn blown up
    s.map.setZoom(17, { animate: false })
    s.c.setFollow('centre')
    expect(s.map.getZoom()).toBe(14)
    s.map.fire('dragstart')
    expect(s.log.follow).toEqual(['off'])
    s.clock.advance(1000)
    s.c.setFix(fix(51.6, -2.4), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.51, 4)
  })

  it('CT-MAP-26b never moves to a position outside the map\'s area, however many arrive, and follows as before once one is inside it [REQ-06]', () => {
    const s = setup({ saved: { lat: 54, lon: -2, zoom: 6 } })
    s.c.setFix(fix(40.7128, -74.006), null)
    s.c.setFollow('centre')
    const at = () => ({ lat: s.map.getCenter().lat, lon: s.map.getCenter().lng, zoom: s.map.getZoom() })
    const before = at()
    expect(before.lat).toBeCloseTo(54, 3) // not sent to the corner of the map's limit
    expect(before.zoom).toBe(6)
    for (let i = 1; i <= 3; i++) {
      s.clock.advance(2000)
      s.c.setFix(fix(40.7128 + i * 0.001, -74.006), null)
      expect(at()).toEqual(before)
    }
    s.map.setZoom(7, { animate: false }) // a zoom ends with the map where the person put it
    expect(s.map.getCenter().lat).toBeCloseTo(54, 2)
    // the person has travelled to Kendal: the button follows them as today
    s.c.setFollow('off')
    s.clock.advance(2000)
    s.c.setFix(fix(54.328, -2.7285), null)
    s.c.setFollow('centre')
    expect(s.map.getCenter().lat).toBeCloseTo(54.328, 4)
    expect(s.map.getZoom()).toBe(14)
    s.clock.advance(2000)
    s.c.setFix(fix(54.33, -2.73), null)
    expect(s.map.getCenter().lat).toBeCloseTo(54.33, 4)
  })

  it('CT-MAP-27 keeps following through a zoom by hand, at the zoom the person chose, and still stops on a drag [REQ-06]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.setFollow('centre') // zooms 10 to 14 itself
    expect(s.log.follow).toEqual([])
    s.map.setZoom(17, { animate: false }) // the person looks closer
    expect(s.log.follow).toEqual([]) // still following
    s.clock.advance(1000)
    s.c.setFix(fix(51.51, -2.49), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.51, 4) // the map moved with the person
    expect(s.map.getZoom()).toBe(17) // and kept the person's zoom
    s.map.setZoom(13, { animate: false }) // and wider, below the zoom following starts at
    s.clock.advance(1000)
    s.c.setFix(fix(51.52, -2.48), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.52, 4)
    expect(s.map.getZoom()).toBe(13)
    expect(s.log.follow).toEqual([])
    s.map.fire('dragstart')
    expect(s.log.follow).toEqual(['off'])
  })

  it('CT-MAP-27e while the map follows the person the online tiles stay coarse however far the person zooms in, so the tile server still learns the area and not the spot (I-18) [REQ-14]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.setFollow('centre')
    s.map.setZoom(18, { animate: false })
    s.clock.advance(1000)
    s.c.setFix(fix(51.5001, -2.5001), null)
    expect(s.osm.following.every((f) => f.on)).toBe(true) // never let go while following
    s.map.fire('dragstart') // the person takes the map: following ends and the detail may come
    expect(s.osm.following.at(-1)).toMatchObject({ on: false })
  })

  it('CT-MAP-27f a zoom by hand about another point (a pinch about the fingers) ends with the map back on the person, without waiting for the next position [REQ-06]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.setFollow('centre')
    s.map.setView([51.503, -2.497], 17, { animate: false }) // the person's own zoom, which also moved the centre
    expect(s.map.getZoom()).toBe(17)
    expect(s.map.getCenter().lat).toBeCloseTo(51.5, 4)
    expect(s.map.getCenter().lng).toBeCloseTo(-2.5, 4)
    expect(s.log.follow).toEqual([])
  })

  it('CT-MAP-27g sending the map somewhere else ends the following: a fly to a place, or a fit of places that do not hold the person; a fly to the person and a fit around them do not [REQ-06]', () => {
    const start = () => {
      const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
      s.c.setFix(fix(51.5, -2.5), null)
      s.c.setFollow('centre')
      return s
    }
    // a place a mile off (the list's "show on map", a link, a search result)
    let s = start()
    s.c.flyTo([51.52, -2.5], 15)
    expect(s.log.follow).toEqual(['off'])
    s.clock.advance(2000)
    s.c.setFix(fix(51.5002, -2.5), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.52, 3) // the next position leaves the map on the place
    expect(s.osm.following.at(-1)).toMatchObject({ on: false }) // and the detail there may come
    // places somewhere else, fitted
    s = start()
    s.c.fit({ minLat: 53, maxLat: 53.1, minLon: -2, maxLon: -1.9 }, { padding: 20 })
    expect(s.log.follow).toEqual(['off'])
    // the person's own position (My location), and a circle around them (Places near me): still following
    s = start()
    s.c.flyTo([51.50001, -2.50001], 15)
    s.c.fit({ minLat: 51.49, maxLat: 51.51, minLon: -2.52, maxLon: -2.48 }, { padding: 20 })
    expect(s.log.follow).toEqual([])
    s.clock.advance(2000)
    s.c.setFix(fix(51.501, -2.5), null)
    expect(s.map.getCenter().lat).toBeCloseTo(51.501, 4)
  })

  it('CT-MAP-27b the online tiles are held to the coarse zoom before the map moves to the person, and let go when following stops [REQ-14]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.setFollow('centre')
    // told while the map was still at zoom 10, so no finer tile is ever asked for around the person
    expect(s.osm.following).toEqual([{ on: true, zoom: 10 }])
    s.map.fire('dragstart')
    expect(s.osm.following.at(-1)).toMatchObject({ on: false })
    s.c.setFollow('centre')
    s.c.setFollow('off')
    expect(s.osm.following.map((f) => f.on)).toEqual([true, false, true, false])
  })

  it('CT-MAP-27c a move the app makes to the person\'s own position is held to the coarse tiles before it starts, whoever asks for it first, until the person moves the map [REQ-14]', () => {
    // As the map screen does Locate (lib/list/locateFlow): fly to the fix, then start following.
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.flyTo([51.5, -2.5], 15)
    expect(s.osm.following[0]).toEqual({ on: true, zoom: 10 })
    s.c.setFollow('centre')
    expect(s.osm.following.every((f) => f.on)).toBe(true)
    // Following ends on a drag: the cap goes with it.
    s.map.fire('dragstart')
    expect(s.osm.following.at(-1)).toMatchObject({ on: false })

    // A fly to the person without following (My location): held too, and let go on a zoom by hand.
    const t = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    t.c.setFix(fix(51.5, -2.5), null)
    t.c.flyTo([51.50002, -2.50002], 15)
    expect(t.osm.following).toEqual([{ on: true, zoom: 10 }])
    t.map.setZoom(17, { animate: false })
    expect(t.osm.following.at(-1)).toMatchObject({ on: false })

    // A fly anywhere else (a place, a town) is not held.
    const u = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    u.c.setFix(fix(51.5, -2.5), null)
    u.c.flyTo([51.6, -2.5], 15)
    expect(u.osm.following).toEqual([])
  })

  it('CT-MAP-27d says when the person moves the map (a drag, a zoom by hand), following or not, and not for its own moves (I-26) [REQ-06]', () => {
    const s = setup({ saved: { lat: 52, lon: -1, zoom: 10 } })
    s.c.setFix(fix(51.5, -2.5), null)
    s.c.flyTo([51.5, -2.5], 15) // the app's own move to the person
    expect(s.log.hand).toBe(0)
    // ...and it is held to the coarse tiles (I-18), as every move the app makes to the person is.
    expect(s.osm.following).toEqual([{ on: true, zoom: 10 }])
    s.map.fire('dragstart')
    expect(s.log.hand).toBe(1)
    s.map.setZoom(12, { animate: false })
    expect(s.log.hand).toBe(2)
  })

  it('CT-MAP-28 keeps the dot updates to one a second and applies the latest [REQ-06]', () => {
    const s = setup()
    s.c.setFix(fix(51.38, -2.36), null)
    const said = () => s.el.querySelector('.ir-me')?.getAttribute('aria-label')
    s.c.setFix(fix(51.38, -2.36, { accuracyM: 20 }), null)
    expect(said()).toBe('You are here, to within 20 metres')
    s.clock.advance(300)
    s.c.setFix(fix(51.38, -2.36, { accuracyM: 30 }), null)
    s.clock.advance(300)
    s.c.setFix(fix(51.38, -2.36, { accuracyM: 40 }), null)
    expect(said()).toBe('You are here, to within 20 metres')
    s.clock.advance(399)
    expect(said()).toBe('You are here, to within 20 metres')
    s.clock.advance(1)
    expect(said()).toBe('You are here, to within 40 metres')
  })

  it('CT-MAP-29 draws the start point of Places near and takes it away [REQ-04]', () => {
    const s = setup()
    s.c.setNear({ centre: [51.38, -2.36], radiusM: 1609 })
    expect(s.el.querySelector('.ir-near')).not.toBeNull()
    expect(s.el.querySelector('.ir-start')).not.toBeNull()
    s.c.setNear(null)
    expect(s.el.querySelector('.ir-near')).toBeNull()
    expect(s.el.querySelector('.ir-start')).toBeNull()
  })
})

describe('MapController: the base layers', () => {
  it('CT-MAP-30 tells the page what is drawn and its credit once the base layers are attached [REQ-13]', async () => {
    const s = setup()
    await flush()
    expect(s.log.base).toEqual([{ overviewOff: false, attribution: [] }])
  })
})

describe('MapController: move events', () => {
  it('CT-MAP-31 reports the view in degrees and as the box of integers the places store takes [REQ-03]', () => {
    const s = setup()
    const m = s.log.move[0] as MapMove
    expect(m.centre[0]).toBeCloseTo(CENTRE.lat, 4)
    expect(m.zoom).toBe(15)
    expect(m.box.la0).toBeLessThanOrEqual(Math.round(CENTRE.lat * 1e5))
    expect(m.box.la1).toBeGreaterThanOrEqual(Math.round(CENTRE.lat * 1e5))
    expect(Number.isInteger(m.box.lo0)).toBe(true)
  })
})

describe('MapController: the zoom buttons', () => {
  /** Leaflet answers a zoom asked during a zoom animation with "already on it" and does nothing (Map._tryAnimatedZoom). */
  function animating(s: ReturnType<typeof setup>) {
    const real = s.map.setZoom.bind(s.map)
    const asked: number[] = []
    let running: number | null = null
    s.map.setZoom = ((z: number) => {
      asked.push(z)
      if (running === null) running = z
      return s.map
    }) as typeof s.map.setZoom
    return {
      asked,
      finish: () => {
        const z = running as number
        running = null
        real(z, { animate: false })
      },
    }
  }

  it('CT-MAP-32 a tap on a zoom button during a zoom animation is not lost: the map goes on to the zoom it asked for [REQ-03]', () => {
    const s = setup()
    const a = animating(s)
    s.c.zoomBy(1)
    s.c.zoomBy(1)
    s.c.zoomBy(1)
    a.finish()
    expect(s.map.getZoom()).toBe(16)
    a.finish()
    expect(s.map.getZoom()).toBe(18)
    // Nothing further is waiting: the next tap starts from where the map is.
    s.c.zoomBy(-1)
    a.finish()
    expect(s.map.getZoom()).toBe(17)
  })

  it('CT-MAP-33 the zoom buttons stop at the closest and the widest zoom the map allows [REQ-03]', () => {
    const s = setup({ saved: { lat: 51.38, lon: -2.36, zoom: 18 } })
    const a = animating(s)
    s.c.zoomBy(1)
    s.c.zoomBy(1)
    s.c.zoomBy(1)
    a.finish()
    expect(s.map.getZoom()).toBe(19)
    expect(a.asked).toEqual([19])
  })
})

describe('MapController: a place under the card', () => {
  it('CT-MAP-34 reveal brings a pin the half-height card would cover into the part above it, and leaves a visible pin alone (D-UX-27) [REQ-03]', () => {
    const s = setup()
    const at: [number, number] = [CENTRE.lat, CENTRE.lon]
    // The pin is in the middle of a 700 px screen: under the card, which covers the lower 62 percent.
    expect(s.map.latLngToContainerPoint(at).y).toBeGreaterThan(700 * 0.38)
    s.c.reveal(at)
    const y = s.map.latLngToContainerPoint(at).y
    expect(y).toBeLessThan(700 * 0.38 - 20)
    expect(y).toBeGreaterThan(40)
    const centre = s.map.getCenter()
    s.c.reveal(at)
    expect(s.map.getCenter().lat).toBeCloseTo(centre.lat, 8)
    expect(s.map.getCenter().lng).toBeCloseTo(centre.lng, 8)
  })
})

describe('MapController: the area of the map', () => {
  it('CT-MAP-35 the map is brought back when it is moved far from Britain and Ireland, and the sea colour fills what the overview does not cover (K7) [REQ-03]', () => {
    const s = setup()
    expect(s.map.options.maxBounds).toBeTruthy()
    s.map.setView([40, 20], 8, { animate: false })
    const c = s.map.getCenter()
    expect(c.lat).toBeGreaterThan(46)
    expect(c.lng).toBeLessThan(8)
    // Inside the area nothing is held back.
    s.map.setView([54, -2], 8, { animate: false })
    expect(s.map.getCenter().lat).toBeCloseTo(54, 3)
  })
})
