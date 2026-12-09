import { describe, expect, it } from 'vitest'
import { ClusterEngine } from './clusterEngine'
import { CANVAS_MAX, ITEM_CLUSTER, ITEM_PLACE, ITEM_STRIDE, itemCount, unpackItems } from './protocol'
import type { Bbox } from './protocol'
import { buildPoints, fixturePoints, gridSeeds, openFilter } from './testkit'

const WORLD: Bbox = [-11, 49, 3, 61]
let tick = 0
const now = () => (tick += 5)

function engineWith(seeds: Parameters<typeof buildPoints>[0], layerCount = 8, cap?: number): ClusterEngine {
  const e = new ClusterEngine({ now, cap })
  e.load(buildPoints(seeds, layerCount), layerCount)
  return e
}

/** Ten by ten places 0.0005 degrees apart (about 55 m) near Bath: rows 1 to 100. */
const GRID = gridSeeds(10, 5138000, -236000, 50)

describe('ClusterEngine', () => {
  it('CU-ENGINE-01 loads the file, says how many places and how long it took [REQ-03]', () => {
    const e = new ClusterEngine({ now })
    const r = e.load(buildPoints(GRID), 8)
    expect(r.n).toBe(100)
    expect(r.ms).toBe(5)
  })

  it('CU-ENGINE-02 answers nothing before the first filter has built an index [REQ-03]', () => {
    const e = engineWith(GRID)
    expect(e.clusters(WORLD, 8)).toEqual({ items: new Float64Array(0), total: 0 })
  })

  it('CU-ENGINE-03 reports how many places pass the filter and builds the index over those only [REQ-04]', () => {
    const e = engineWith(GRID.map((s, i) => ({ ...s, layer: i % 2 })))
    expect(e.filter(openFilter()).passing).toBe(100)
    expect(e.filter(openFilter(8, { layers: [1] })).passing).toBe(50)
    const places = unpackItems(e.clusters(WORLD, 14).items)
    expect(places).toHaveLength(50)
    expect(places.every((p) => p.kind === 'place' && p.layer === 1)).toBe(true)
  })

  it('CU-ENGINE-04 gathers close places into clusters whose counts add up to the places passing [REQ-03]', () => {
    const e = engineWith(GRID)
    e.filter(openFilter())
    const { items, total } = e.clusters(WORLD, 10)
    const list = unpackItems(items)
    expect(total).toBe(list.length)
    expect(list.length).toBeLessThan(100)
    const sum = list.reduce((s, it) => s + (it.kind === 'cluster' ? it.count : 1), 0)
    expect(sum).toBe(100)
    expect(list.some((it) => it.kind === 'cluster')).toBe(true)
  })

  it('CU-ENGINE-05 gives every place on its own from zoom 14, whatever the spacing [REQ-03]', () => {
    const e = engineWith(GRID)
    e.filter(openFilter())
    for (const zoom of [14, 15, 19]) {
      const list = unpackItems(e.clusters(WORLD, zoom).items)
      expect(list).toHaveLength(100)
      expect(list.every((it) => it.kind === 'place')).toBe(true)
    }
  })

  it('CU-ENGINE-06 packs a place as type, lat, lon, row, layer, access, tier and a cluster as type, lat, lon, count, id [REQ-03]', () => {
    const e = engineWith([{ n: 7, lat5: 5138000, lon5: -236000, layer: 3, access: 1, tier: 2 }])
    e.filter(openFilter())
    const { items } = e.clusters(WORLD, 14)
    expect(items.length).toBe(ITEM_STRIDE)
    expect(Array.from(items)).toEqual([ITEM_PLACE, 51.38, -2.36, 7, 3, 1, 2])
    const c = engineWith(GRID)
    c.filter(openFilter())
    const packed = c.clusters(WORLD, 3).items
    expect(itemCount(packed)).toBe(1)
    expect(packed[0]).toBe(ITEM_CLUSTER)
    expect(packed[3]).toBe(100)
  })

  it('CU-ENGINE-07 returns only what is inside the box asked for [REQ-03]', () => {
    const e = engineWith(GRID)
    e.filter(openFilter())
    // The grid spans lat 51.38 to 51.3845, lon -2.36 to -2.3555; the lower-left quarter.
    const box: Bbox = [-2.3601, 51.3799, -2.3578, 51.3822]
    const list = unpackItems(e.clusters(box, 14).items)
    expect(list.length).toBeGreaterThan(0)
    expect(list.length).toBeLessThan(100)
    for (const it of list) {
      expect(it.lon).toBeGreaterThanOrEqual(box[0])
      expect(it.lon).toBeLessThanOrEqual(box[2])
      expect(it.lat).toBeGreaterThanOrEqual(box[1])
      expect(it.lat).toBeLessThanOrEqual(box[3])
    }
  })

  it('CU-ENGINE-08 cuts a reply above the cap to the places nearest the middle of the view and says how many there were [REQ-03]', () => {
    const e = engineWith(GRID, 8, 10)
    e.filter(openFilter())
    const centre: Bbox = [-2.3601, 51.3799, -2.3549, 51.3851]
    const { items, total } = e.clusters(centre, 14)
    expect(total).toBe(100)
    expect(itemCount(items)).toBe(10)
    const rows = unpackItems(items).map((it) => (it.kind === 'place' ? it.row : -1))
    // The middle of that box is between grid rows 5 and 6; the ten nearest are in rows 4 to 7 of columns 4 to 7 or so.
    for (const r of rows) {
      const gr = Math.floor((r - 1) / 10)
      const gc = (r - 1) % 10
      expect(gr).toBeGreaterThanOrEqual(3)
      expect(gr).toBeLessThanOrEqual(6)
      expect(gc).toBeGreaterThanOrEqual(3)
      expect(gc).toBeLessThanOrEqual(6)
    }
  })

  it('CU-ENGINE-09 uses 8000 as the cap when none is given [REQ-03]', () => {
    expect(CANVAS_MAX).toBe(8000)
    const e = engineWith(gridSeeds(91, 5100000, -300000, 20)) // 8,281 places
    e.filter(openFilter())
    const r = e.clusters(WORLD, 14)
    expect(r.total).toBe(8281)
    expect(itemCount(r.items)).toBe(8000)
  })

  it('CU-ENGINE-10 tells the zoom at which a cluster breaks up, and refuses a cluster of an index that is gone [REQ-03]', () => {
    const e = engineWith(GRID)
    e.filter(openFilter())
    const cluster = unpackItems(e.clusters(WORLD, 3).items)[0]
    expect(cluster?.kind).toBe('cluster')
    const id = (cluster as { id: number }).id
    const z = e.expandZoom(id)
    expect(z).toBeGreaterThan(3)
    expect(z).toBeLessThanOrEqual(14)
    expect(e.expandZoom(987654321)).toBe(-1)
  })

  it('CU-ENGINE-11 builds a fresh index on each filter, and an index with nothing in it expands nothing [REQ-04]', () => {
    const e = engineWith(GRID)
    e.filter(openFilter())
    const before = unpackItems(e.clusters(WORLD, 3).items)[0] as { id: number }
    expect(e.expandZoom(before.id)).toBeGreaterThan(3)
    e.filter(openFilter(8, { layers: [] }))
    expect(e.clusters(WORLD, 3).total).toBe(0)
    expect(e.expandZoom(before.id)).toBe(-1)
  })

  it('CU-ENGINE-12 reads the committed fixture points file whole and shows every one of its places at zoom 14 [REQ-03]', async () => {
    const e = new ClusterEngine({ now })
    expect(e.load(await fixturePoints(), 18).n).toBe(267)
    expect(e.filter(openFilter(18)).passing).toBe(267)
    const all = unpackItems(e.clusters([-11, 49, 3, 61], 14).items)
    expect(all).toHaveLength(267)
    expect(new Set(all.map((a) => (a.kind === 'place' ? a.row : -1))).size).toBe(267)
    // Tier 1 only is a strict subset of the 196 highlights the fixture counts.
    expect(e.filter(openFilter(18, { highlightsOnly: true })).passing).toBe(196)
  })

  it('CU-ENGINE-13 refuses a file that is not a points file and keeps the engine empty [REQ-03]', () => {
    const e = new ClusterEngine({ now })
    expect(() => e.load(new ArrayBuffer(10), 8)).toThrow(/points file/)
    expect(e.filter(openFilter()).passing).toBe(0)
  })
})
