import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import type { Filters } from '@rocks/core/filters'
import { LAYERS, MemoryPlaces, place } from './fixtures'
import { countInView, countShown, readExtras, runListQuery } from './query'
import type { ListQuery } from './query'
import { distanceMetres } from '@rocks/core/geo'

// Positions: 1 degree of latitude is 100,000 units; the box below is 54.0 to 54.1 north, 2.6 to 2.4 west.
const A = place({ id: 'a-gold', name: 'Sheepfold at Rydal', layer: 0, tier: 1, lat5: 5405000, lon5: -250000, place: 'Cumbria' })
const B = place({ id: 'b-well', name: 'Angel well', layer: 1, tier: 1, lat5: 5402000, lon5: -251000, access: 3 })
const C = place({ id: 'c-low', name: 'Minor well', layer: 1, tier: 2, lat5: 5403000, lon5: -252000 })
const D = place({ id: 'd-rock', name: 'Angel rock', layer: 2, tier: 1, lat5: 5404000, lon5: -249000 })
const E = place({ id: 'e-far', name: 'Far arch', layer: 0, tier: 1, lat5: 5700000, lon5: -300000 })
const store = () => new MemoryPlaces([A, B, C, D, E])
const BOX = { la0: 5400000, la1: 5410000, lo0: -260000, lo1: -240000 }

function query(o: Partial<ListQuery> = {}, f: Partial<Filters> = {}): ListQuery {
  return {
    filters: { ...defaultFilters(), highlightsOnly: false, ...f },
    layers: LAYERS,
    visited: new Set(),
    wanted: new Set(),
    near: null,
    box: BOX,
    text: '',
    scope: 'shown',
    ...o,
  }
}
const ids = (r: { places: { id: string }[] }) => r.places.map((p) => p.id).sort()

describe('list query', () => {
  it('AU-LISTQ-01 in view gives the places in the box that the layers, access and highlights let through [REQ-03][REQ-04]', async () => {
    const s = store()
    const all = await runListQuery(s.asStore(), query())
    expect(all.mode).toBe('view')
    // Layer 2 is off by default (defaultOn false); the box leaves out the far arch.
    expect(ids(all)).toEqual(['a-gold', 'b-well', 'c-low'])
    expect(all.total).toBe(3)
    const hl = await runListQuery(s.asStore(), query({}, { highlightsOnly: true }))
    expect(ids(hl)).toEqual(['a-gold', 'b-well'])
    const noGone = await runListQuery(s.asStore(), query({}, { accessShown: ['open', 'limited', 'unknown'] }))
    expect(ids(noGone)).toEqual(['a-gold', 'c-low'])
    const rocksOn = await runListQuery(s.asStore(), query({}, setLayerOn(defaultFilters(), 'rocks', true)))
    expect(ids(rocksOn)).toContain('d-rock')
  })

  it('AU-LISTQ-02 hide visited leaves visited places out and visited ones stay when it is off [REQ-04][REQ-09]', async () => {
    const q = query({ visited: new Set(['a-gold']) })
    expect(ids(await runListQuery(store().asStore(), q))).toContain('a-gold')
    const hidden = await runListQuery(store().asStore(), { ...q, filters: { ...q.filters, hideVisited: true } })
    expect(ids(hidden)).toEqual(['b-well', 'c-low'])
  })

  it('AU-LISTQ-03 want to visit only lists the wishlist wherever it is, inside a start point\'s distance [REQ-09]', async () => {
    const wanted = new Set(['a-gold', 'e-far'])
    const w = await runListQuery(store().asStore(), query({ wanted }, { wantedOnly: true }))
    expect(w.mode).toBe('wanted')
    expect(ids(w)).toEqual(['a-gold', 'e-far'])
    const nearA = { centre: [54.05, -2.5] as [number, number], radiusM: 5000 }
    const n = await runListQuery(store().asStore(), query({ wanted, near: nearA }, { wantedOnly: true }))
    expect(n.hasNear).toBe(true)
    expect(ids(n)).toEqual(['a-gold'])
    expect(n.places[0]?.distM).toBeLessThan(5000)
  })

  it('AU-LISTQ-04 near lists the places inside the circle nearest first with their distance [REQ-04][REQ-06]', async () => {
    const near = { centre: [54.02, -2.51] as [number, number], radiusM: 20_000 }
    const r = await runListQuery(store().asStore(), query({ near }))
    expect(r.mode).toBe('near')
    expect(r.places.map((p) => p.id)).toEqual(['b-well', 'c-low', 'a-gold'])
    expect(r.places.every((p) => typeof p.distM === 'number')).toBe(true)
    expect(r.places.map((p) => p.distM)).toEqual([...r.places.map((p) => p.distM as number)].sort((x, y) => x - y))
  })

  it('AU-LISTQ-05 a search finds places that have every word in any order, and says how many more the filters hide [REQ-04]', async () => {
    const r = await runListQuery(store().asStore(), query({ text: 'angel' }))
    expect(r.mode).toBe('search')
    // The rock is on a layer that is off, so only the well shows; one more is hidden.
    expect(ids(r)).toEqual(['b-well'])
    expect(r.hiddenMore).toBe(1)
    const all = await runListQuery(store().asStore(), query({ text: 'angel', scope: 'everything' }))
    expect(ids(all)).toEqual(['b-well', 'd-rock'])
    expect(all.hiddenMore).toBe(0)
    const two = await runListQuery(store().asStore(), query({ text: 'well angel', scope: 'everything' }))
    expect(ids(two)).toEqual(['b-well'])
  })

  it('AU-LISTQ-06 a single character is not a search and the list stays as it was [REQ-04]', async () => {
    const r = await runListQuery(store().asStore(), query({ text: 'a' }))
    expect(r.mode).toBe('view')
    expect(r.hasSearch).toBe(false)
  })

  it('AU-LISTQ-07 an alert list is exactly the places named, in the order given, with the distances of the alert [REQ-12]', async () => {
    const r = await runListQuery(store().asStore(), query({ alert: [{ id: 'c-low', distM: 40 }, { id: 'a-gold', distM: 90 }, { id: 'gone-id', distM: 1 }] }))
    expect(r.mode).toBe('alert')
    expect(r.places.map((p) => [p.id, p.distM])).toEqual([['c-low', 40], ['a-gold', 90]])
  })

  it('AU-LISTQ-08 progress counts the shown places that are not gone and the visited ones among them [REQ-04][REQ-09]', async () => {
    const q = query({ visited: new Set(['a-gold', 'b-well']), withProgress: true })
    const r = await runListQuery(store().asStore(), q)
    // Shown anywhere: a-gold, c-low and e-far (b-well is gone, d-rock's layer is off). One visited among them.
    expect(r.progress).toEqual({ done: 1, total: 3 })
    const hide = await runListQuery(store().asStore(), { ...q, filters: { ...q.filters, hideVisited: true } })
    expect(hide.progress).toEqual({ done: 0, total: 2 })
    const none = await runListQuery(store().asStore(), { ...q, filters: { ...q.filters, accessShown: [] } })
    expect(none.progress).toEqual({ done: 0, total: 0 })
  })

  it('AU-LISTQ-09 without a view there is nothing to list and nothing is asked of the store [REQ-03]', async () => {
    const s = store()
    const r = await runListQuery(s.asStore(), query({ box: null }))
    expect(r.places).toEqual([])
    expect(s.calls).toEqual([])
  })

  it('AU-LISTQ-10 the artist is read from the card once per row and kept [REQ-03]', async () => {
    const s = store()
    s.artists.set(A.n, 'Andy Goldsworthy')
    const cache = new Map()
    await readExtras(s.asStore(), [A, C], cache)
    await readExtras(s.asStore(), [A], cache)
    expect(cache.get(A.n)).toEqual({ artist: 'Andy Goldsworthy', author: null, count: null })
    expect(s.calls.filter((c) => c === 'card')).toHaveLength(2)
  })
})

describe('shown count', () => {
  it('AU-LISTQ-11 the footer count follows layers, access, highlights and hide visited, wherever the places are [REQ-04]', async () => {
    const s = () => store().asStore()
    // Layer 2 is off by default: a-gold, b-well, c-low and e-far show.
    expect(await countShown(s(), query())).toBe(4)
    expect(await countShown(s(), query({}, { highlightsOnly: true }))).toBe(3)
    expect(await countShown(s(), query({ visited: new Set(['a-gold', 'd-rock']) }, { hideVisited: true }))).toBe(3)
    expect(await countShown(s(), query({}, { accessShown: [] }))).toBe(0)
    expect(await countShown(s(), { ...query(), filters: { ...defaultFilters(), highlightsOnly: false, layerOverrides: { art: false, wells: false } } })).toBe(0)
  })

  it('AU-LISTQ-13 the count on the List button is of the places in view, and leaves out visited places when they are hidden [REQ-04]', async () => {
    const s = () => store().asStore()
    expect(await countInView(s(), query())).toBe(3)
    // d-rock is on a layer that is off, e-far is outside the box: hiding them changes nothing; a-gold is shown and in view.
    expect(await countInView(s(), query({ visited: new Set(['a-gold', 'd-rock', 'e-far']) }, { hideVisited: true }))).toBe(2)
    expect(await countInView(s(), query({ visited: new Set(['a-gold']) }))).toBe(3)
    // With the wishlist or a start point the count is of those, as the footer counts them.
    expect(await countInView(s(), query({ wanted: new Set(['a-gold', 'e-far']) }, { wantedOnly: true }))).toBe(2)
  })

  it('AU-LISTQ-14 typed words narrow the count on the List button to the matching places that the filters show [REQ-04]', async () => {
    const s = () => store().asStore()
    // "angel" matches b-well (layer on) and d-rock (layer 2 is off).
    expect(await countInView(s(), query({ text: 'angel' }))).toBe(1)
    expect(await countInView(s(), query({ text: 'angel', visited: new Set(['b-well']) }, { hideVisited: true }))).toBe(0)
    expect(await countInView(s(), query({ text: 'nothing like it' }))).toBe(0)
    // One letter is no search (parseSearch).
    expect(await countInView(s(), query({ text: 'a' }))).toBe(3)
  })

  it('AU-LISTQ-12 with the wishlist or a start point the count is of the places inside them [REQ-04][REQ-09]', async () => {
    expect(await countShown(store().asStore(), query({ wanted: new Set(['a-gold', 'e-far']) }, { wantedOnly: true }))).toBe(2)
    const near = { centre: [54.02, -2.51] as [number, number], radiusM: 20_000 }
    expect(await countShown(store().asStore(), query({ near }))).toBe(3)
  })
})

// ---- more places than the store gives at a time ---------------------------------------------------------------------

/** `n` places named `name N` on a square grid round (54.05, -2.50), 0.0002 degrees apart (about 22 m), layer 0. */
function crowd(n: number, name: string, o: { layer?: number; tier?: 1 | 2 } = {}): ReturnType<typeof place>[] {
  const side = Math.ceil(Math.sqrt(n))
  return Array.from({ length: n }, (_, i) =>
    place({ id: `${name.replace(/\W/g, '')}-${i}`, name: `${name} ${i}`, layer: o.layer ?? 0, tier: o.tier ?? 1, lat5: 5405000 + (Math.floor(i / side) - side / 2 | 0) * 20, lon5: -250000 + ((i % side) - side / 2 | 0) * 20 }),
  )
}
const centreOf = [54.05, -2.5] as [number, number]

describe('more than the store gives at a time', () => {
  it('AU-LISTQ-15 Places near holds, counts and totals every place inside the circle, not the nearest 500 [REQ-04]', async () => {
    const s = new MemoryPlaces(crowd(1300, 'Plaque'))
    const near = { centre: centreOf, radiusM: 10_000 }
    const r = await runListQuery(s.asStore(), query({ near, withProgress: true }))
    expect(r.places).toHaveLength(1300)
    expect(r.total).toBe(1300)
    expect(r.truncated).toBe(false)
    expect(r.progress).toEqual({ done: 0, total: 1300 })
    expect(await countShown(s.asStore(), query({ near }))).toBe(1300)
    expect(await countInView(s.asStore(), query({ near }))).toBe(1300)
    // Nearest first, with distances.
    const d = r.places.map((p) => p.distM as number)
    expect(d).toEqual([...d].sort((a, b) => a - b))
  })

  it('AU-LISTQ-16 a circle with more than 5,000 places in its box is read whole, and the circle is exact [REQ-04]', async () => {
    const s = new MemoryPlaces(crowd(5400, 'Plaque'))
    // 5,400 places on a 74 by 74 grid of 20-unit steps: a 600 m circle holds some of them only.
    const near = { centre: centreOf, radiusM: 600 }
    const want = s.rows.filter((p) => distanceMetres(centreOf, [p.lat5 / 1e5, p.lon5 / 1e5]) <= 600).length
    expect(want).toBeGreaterThan(500)
    const r = await runListQuery(s.asStore(), query({ near }))
    expect(r.total).toBe(want)
    expect(r.places.length).toBe(want)
    const wide = await runListQuery(s.asStore(), query({ near: { centre: centreOf, radiusM: 50_000 } }))
    expect(wide.total).toBe(5400)
  })

  it('AU-LISTQ-17 typed words inside a start point\'s circle are every match there, however many match elsewhere [REQ-04][REQ-03]', async () => {
    // 5,200 churches, far from the start point, and 300 inside its circle; the store cuts a search at 5,000.
    const far = crowd(5200, 'Church').map((p) => ({ ...p, lat5: p.lat5 + 400_000 }))
    const here = crowd(300, 'Church here', { layer: 1 })
    const s = new MemoryPlaces([...far, ...here])
    const near = { centre: centreOf, radiusM: 5000 }
    const r = await runListQuery(s.asStore(), query({ text: 'church', near }))
    expect(r.places).toHaveLength(300)
    expect(r.total).toBe(300)
    // Highlights off, every layer the places are on: the filters hide nothing, so nothing is said to be hidden.
    expect(r.hiddenMore).toBe(0)
  })

  it('AU-LISTQ-18 typed words with no start point list every match, not the first 5,000, and say what the filters hide only [REQ-04][REQ-03]', async () => {
    const shownRows = crowd(5200, 'Church')
    const hidden = crowd(40, 'Church hidden', { layer: 2 })
    const s = new MemoryPlaces([...shownRows, ...hidden])
    const r = await runListQuery(s.asStore(), query({ text: 'church', box: null }))
    expect(r.total).toBe(5200)
    expect(r.places).toHaveLength(5200)
    expect(r.truncated).toBe(false)
    expect(r.hiddenMore).toBe(40)
  })

  it('AU-LISTQ-19 a view with more places than the store gives holds those nearest its middle and says it is a part [REQ-04]', async () => {
    const s = new MemoryPlaces(crowd(5600, 'Plaque'))
    const box = { la0: 5400000, la1: 5410000, lo0: -260000, lo1: -240000 }
    const r = await runListQuery(s.asStore(), query({ box }))
    expect(r.truncated).toBe(true)
    expect(r.total).toBe(5600)
    expect(r.places).toHaveLength(5000)
    const mid = { lat5: 5405000, lon5: -250000 }
    const dist = (p: { lat5: number; lon5: number }) => distanceMetres([mid.lat5 / 1e5, mid.lon5 / 1e5], [p.lat5 / 1e5, p.lon5 / 1e5])
    const held = new Set(r.places.map((p) => p.id))
    const nearest = [...s.rows].sort((a, b) => dist(a) - dist(b)).slice(0, 20)
    for (const p of nearest) expect(held.has(p.id)).toBe(true)
  })

  it('AU-LISTQ-20 the count on the List button follows typed words when Places near or Want to visit only is on [REQ-04]', async () => {
    const s = () => store().asStore()
    const near = { centre: [54.02, -2.51] as [number, number], radiusM: 20_000 }
    // All three are inside the circle; only the two wells are called "well" or "angel well".
    expect(await countInView(s(), query({ near }))).toBe(3)
    expect(await countInView(s(), query({ near, text: 'well' }))).toBe(2)
    expect(await countInView(s(), query({ near, text: 'sheepfold' }))).toBe(1)
    expect(await countInView(s(), query({ near, text: 'nothing like it' }))).toBe(0)
    const wanted = new Set(['a-gold', 'b-well', 'e-far'])
    expect(await countInView(s(), query({ wanted }, { wantedOnly: true }))).toBe(3)
    // Visited only is the same with the visited places, Hide visited or not
    expect(await countInView(s(), query({ visited: wanted }, { visitedOnly: true, hideVisited: true }))).toBe(3)
    expect((await runListQuery(s(), query({ visited: wanted }, { visitedOnly: true }))).mode).toBe('visited')
    expect(await countInView(s(), query({ visited: wanted, text: 'well' }, { visitedOnly: true }))).toBe(1)
    expect(await countInView(s(), query({ wanted, text: 'well' }, { wantedOnly: true }))).toBe(1)
    expect(await countInView(s(), query({ wanted, near, text: 'well' }, { wantedOnly: true }))).toBe(1)
  })
})
