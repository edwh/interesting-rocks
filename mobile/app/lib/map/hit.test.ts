import { describe, expect, it } from 'vitest'
import { hitTest } from './hit'
import type { HitItem } from './hit'

const place = (row: number, x: number, y: number): HitItem => ({ kind: 'place', row, x, y })
const cluster = (id: number, x: number, y: number): HitItem => ({ kind: 'cluster', id, x, y })
const OPTS = { radiusPx: 24, stackPx: 6 }

describe('hitTest', () => {
  it('CU-HIT-01 finds nothing when no item is within the radius, or when there are no items [REQ-03]', () => {
    expect(hitTest([], { x: 10, y: 10 }, OPTS)).toBeNull()
    expect(hitTest([place(1, 100, 100)], { x: 10, y: 10 }, OPTS)).toBeNull()
  })

  it('CU-HIT-02 returns the nearest place within 24 px as one row [REQ-03]', () => {
    const items = [place(1, 100, 100), place(2, 120, 100)]
    expect(hitTest(items, { x: 118, y: 100 }, { ...OPTS, radiusPx: 24 })).toMatchObject({ kind: 'places', rows: [2, 1] })
    expect(hitTest([place(1, 100, 100), place(2, 300, 300)], { x: 105, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [1] })
  })

  it('CU-HIT-03 counts a place exactly on the radius and not one pixel beyond [REQ-03]', () => {
    expect(hitTest([place(1, 124, 100)], { x: 100, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [1] })
    expect(hitTest([place(1, 124.01, 100)], { x: 100, y: 100 }, OPTS)).toBeNull()
    // the distance is straight-line, not per axis
    expect(hitTest([place(1, 117, 117)], { x: 100, y: 100 }, OPTS)).toBeNull()
  })

  it('CU-HIT-04 gives a tie to the item drawn last, so the selected pin on top wins [REQ-03]', () => {
    const items = [place(1, 110, 100), place(2, 90, 100), place(3, 100, 110)]
    const r = hitTest(items, { x: 100, y: 100 }, { radiusPx: 24, stackPx: 0 })
    expect(r).toEqual({ kind: 'places', rows: [3, 2, 1] })
  })

  it('CU-HIT-05 returns every place within 6 px of the nearest one, nearest first, so stacked places can be chosen from [REQ-03]', () => {
    // three places on one spot and a fourth 4 px beside them. The tap is 22 px from the fourth and 26 px from the
    // three (just outside the radius), which come along because they are within 6 px of the nearest. A fifth is 34 px away.
    const items = [place(1, 100, 100), place(2, 100, 100), place(3, 100, 100), place(4, 104, 100), place(5, 160, 100)]
    const r = hitTest(items, { x: 126, y: 100 }, OPTS)
    expect(r).toEqual({ kind: 'places', rows: [4, 3, 2, 1] })
  })

  it('CU-HIT-06 returns at most 20 rows [REQ-03]', () => {
    const items = Array.from({ length: 30 }, (_, i) => place(i + 1, 100, 100))
    const r = hitTest(items, { x: 100, y: 100 }, OPTS)
    expect(r?.kind).toBe('places')
    expect((r as { rows: number[] }).rows).toHaveLength(20)
    expect(hitTest(items, { x: 100, y: 100 }, { ...OPTS, maxRows: 5 })).toMatchObject({ rows: [30, 29, 28, 27, 26] })
  })

  it('CU-HIT-07 returns a cluster when a cluster is the nearest, and a place when a place is [REQ-03]', () => {
    const items = [place(1, 100, 100), cluster(9, 110, 100)]
    expect(hitTest(items, { x: 108, y: 100 }, OPTS)).toEqual({ kind: 'cluster', clusterId: 9 })
    expect(hitTest(items, { x: 102, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [1] })
  })

  it('CU-HIT-08 offers both places when two 48 px targets overlap under the tap, nearest to the touch first [REQ-03]', () => {
    const items = [place(1, 100, 100), place(2, 130, 100)]
    expect(hitTest(items, { x: 112, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [1, 2] })
    expect(hitTest(items, { x: 118, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [2, 1] })
  })

  it('CU-HIT-09 leaves clusters out of a places list and clusters beyond the radius out of the answer [REQ-03]', () => {
    const items = [place(1, 100, 100), cluster(9, 105, 100), place(2, 106, 100)]
    expect(hitTest(items, { x: 100, y: 100 }, OPTS)).toEqual({ kind: 'places', rows: [1, 2] })
    expect(hitTest([cluster(9, 200, 200)], { x: 100, y: 100 }, OPTS)).toBeNull()
  })
})
