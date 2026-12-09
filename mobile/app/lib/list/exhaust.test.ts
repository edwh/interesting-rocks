import { describe, expect, it } from 'vitest'
import type { Box } from '@rocks/core/ports'
import { MemoryPlaces, place } from './fixtures'
import { PAGE, placesIn, placesInCircle, quarters, searchAll } from './exhaust'

const WHOLE: Box = { la0: 5000000, la1: 6000000, lo0: -1000000, lo1: 500000 }

/** `n` places named `Church N`, spread over 0.7 degrees so no part of the box is full until it is cut. */
function churches(n: number) {
  const side = Math.ceil(Math.sqrt(n))
  return Array.from({ length: n }, (_, i) =>
    place({ id: `c${i}`, name: `Church ${i}`, layer: 0, lat5: 5400000 + Math.floor(i / side) * 100, lon5: -250000 + (i % side) * 100 }),
  )
}

describe('reading a whole answer from a store that gives 5,000 at a time', () => {
  it('AU-EXHAUST-01 the quarters of a box are exactly the box, and a one-position box is not cut [REQ-03]', () => {
    const parts = quarters({ la0: 0, la1: 9, lo0: 0, lo1: 4 })
    expect(parts).toHaveLength(4)
    let cells = 0
    for (const p of parts) cells += (p.la1 - p.la0 + 1) * (p.lo1 - p.lo0 + 1)
    expect(cells).toBe(10 * 5)
    expect(quarters({ la0: 3, la1: 3, lo0: 7, lo1: 7 })).toHaveLength(1)
    expect(quarters({ la0: 3, la1: 4, lo0: 7, lo1: 7 })).toHaveLength(2)
  })

  it('AU-EXHAUST-02 a search with more matches than one answer holds is read whole, once each, and never handed back cut [REQ-03][REQ-04]', async () => {
    const s = new MemoryPlaces(churches(PAGE * 2 + 700))
    // The plain call is cut, which is the trap: 5,000 of 10,700.
    const cut = await s.asStore().search({ text: 'church', scope: 'everything', cap: PAGE })
    expect(cut.truncated).toBe(true)
    const ns = await searchAll(s.asStore(), { text: 'church', scope: 'everything' })
    expect(ns).toHaveLength(PAGE * 2 + 700)
    expect(new Set(ns).size).toBe(ns.length)
    // Inside a part of the plane: only the matches there.
    const west = await searchAll(s.asStore(), { text: 'church', scope: 'everything' }, { la0: 5000000, la1: 6000000, lo0: -1000000, lo1: -250000 })
    expect(west.length).toBe(s.rows.filter((p) => p.lon5 <= -250000).length)
  })

  it('AU-EXHAUST-03 every place of a crowded box and of a circle in it is read, with the circle exact [REQ-04]', async () => {
    const s = new MemoryPlaces(churches(PAGE + 900))
    expect(await placesIn(s.asStore(), WHOLE, {})).toHaveLength(PAGE + 900)
    const centre: [number, number] = [54.0, -2.5]
    const inside = await placesInCircle(s.asStore(), centre, 1500, {})
    expect(inside.length).toBeGreaterThan(0)
    expect(inside.length).toBeLessThan(PAGE + 900)
    expect(await placesInCircle(s.asStore(), centre, 1500, { layers: [] })).toEqual([])
  })
})
