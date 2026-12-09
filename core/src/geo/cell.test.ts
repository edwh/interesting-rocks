/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  BOUNDS,
  MAX_BOX_ROWS,
  STRIDE,
  boxAround,
  boxCellRanges,
  cellOf,
  clampBox,
  colOf,
  coveringBox,
  rowOf,
  type Box,
} from './cell'

// Written by hand from data.md section 1.6 and shared with the native tests.
const VECTORS = JSON.parse(readFileSync(new URL('../../fixtures/places/grid-vectors.json', import.meta.url), 'utf8')) as {
  points: Array<{ name: string; lat5: number; lon5: number; row: number; col: number; cell: number }>
  boxes: Array<{ name: string; box: Box; ranges: Array<[number, number]> }>
}

describe('cell', () => {
  it('CU-CELL-01 every worked example gives its row, column and cell number [REQ-03]', () => {
    for (const v of VECTORS.points) {
      expect(rowOf(v.lat5), v.name).toBe(v.row)
      expect(colOf(v.lon5), v.name).toBe(v.col)
      expect(cellOf(v.lat5, v.lon5), v.name).toBe(v.cell)
    }
  })

  it('CU-CELL-02 a cell number is the row times the stride plus the column [REQ-03]', () => {
    expect(STRIDE).toBe(2048)
    expect(cellOf(5150740, -12780)).toBe(250 * 2048 + 543)
  })

  it('CU-CELL-03 the corners of the data bounds are the smallest and largest cells [REQ-03]', () => {
    expect(cellOf(BOUNDS.la0, BOUNDS.lo0)).toBe(163855)
    expect(cellOf(BOUNDS.la1, BOUNDS.lo1)).toBe(2458250)
  })

  it('CU-CELL-04 longitude -5e-05 and 0 fall in neighbouring columns [REQ-03]', () => {
    expect(colOf(-5)).toBe(549)
    expect(colOf(0)).toBe(550)
    expect(colOf(-2000)).toBe(549)
    expect(colOf(-2001)).toBe(548)
  })

  it('CU-CELL-05 the cell never changes inside a cell and changes on its border [REQ-03]', () => {
    // row border at lat5 4900000 + k * 1000, column border at lon5 -1100000 + k * 2000
    expect(cellOf(5147999, -2000)).toBe(cellOf(5147000, -2000))
    expect(cellOf(5148000, -2000)).toBe(cellOf(5147999, -2000) + STRIDE)
    expect(cellOf(5147999, -1)).toBe(cellOf(5147999, -2000))
    expect(cellOf(5147999, 0)).toBe(cellOf(5147999, -2000) + 1)
  })

  it('CU-CELL-06 every box example gives the stated ranges, or none when it is outside the bounds [REQ-03]', () => {
    for (const v of VECTORS.boxes) {
      const plan = boxCellRanges(v.box)
      if (v.ranges.length === 0) expect(plan, v.name).toEqual({ kind: 'none' })
      else {
        expect(plan.kind, v.name).toBe('ranges')
        expect(plan.kind === 'ranges' ? plan.ranges : [], v.name).toEqual(v.ranges)
      }
    }
  })

  it('CU-CELL-07 the plan carries the clamped box for the position tests of the query [REQ-03]', () => {
    const plan = boxCellRanges({ la0: 4900000, la1: 4985000, lo0: -1200000, lo1: -1066000 })
    expect(plan.kind === 'ranges' ? plan.box : null).toEqual({ la0: 4980000, la1: 4985000, lo0: -1070000, lo1: -1066000 })
  })

  it('CU-CELL-08 exactly 128 rows still gives ranges and 129 rows gives the scan fallback [REQ-03]', () => {
    const base = 5000000
    const rows128: Box = { la0: base, la1: base + 128 * 1000 - 1, lo0: 0, lo1: 1000 }
    const rows129: Box = { la0: base, la1: base + 128 * 1000, lo0: 0, lo1: 1000 }
    expect(MAX_BOX_ROWS).toBe(128)
    const a = boxCellRanges(rows128)
    expect(a.kind).toBe('ranges')
    expect(a.kind === 'ranges' ? a.ranges.length : 0).toBe(128)
    const b = boxCellRanges(rows129)
    expect(b.kind).toBe('scan')
    expect(b.kind === 'scan' ? b.box : null).toEqual(rows129)
  })

  it('CU-CELL-09 a box with its ends the wrong way round is empty [REQ-03]', () => {
    expect(clampBox({ la0: 5150000, la1: 5149999, lo0: 0, lo1: 10 })).toBeNull()
    expect(boxCellRanges({ la0: 5150000, la1: 5149999, lo0: 0, lo1: 10 })).toEqual({ kind: 'none' })
  })

  it('CU-CELL-10 a box of one point is one cell [REQ-03]', () => {
    expect(boxCellRanges({ la0: 5150740, la1: 5150740, lo0: -12780, lo1: -12780 })).toEqual({
      kind: 'ranges',
      ranges: [[512543, 512543]],
      box: { la0: 5150740, la1: 5150740, lo0: -12780, lo1: -12780 },
    })
  })

  it('CU-CELL-11 the first nearest step for London is the worked box of data.md [REQ-06]', () => {
    // data.md 1.6: lat5 5150740, lon5 -12780, 1000 m: dla5 899, dlo5 1444
    expect(boxAround(5150740, -12780, 1000)).toEqual({ la0: 5149841, la1: 5151639, lo0: -14224, lo1: -11336 })
  })

  it('CU-CELL-13 the covering box holds every place of a circle, including its widest part north of the centre [REQ-12]', () => {
    // the design's boxAround misses the east and west edge of a 40 km circle; the covering box does not
    const lat5 = 5150000
    const lon5 = -20000
    const rad = Math.PI / 180
    const R = 6371000
    const box = coveringBox(lat5, lon5, 40000)
    expect(box).not.toBeNull()
    for (let bearing = 0; bearing < 360; bearing += 1) {
      const d = 40000 / R
      const phi1 = (lat5 / 1e5) * rad
      const phi2 = Math.asin(Math.sin(phi1) * Math.cos(d) + Math.cos(phi1) * Math.sin(d) * Math.cos(bearing * rad))
      const lam = (lon5 / 1e5) * rad + Math.atan2(Math.sin(bearing * rad) * Math.sin(d) * Math.cos(phi1), Math.cos(d) - Math.sin(phi1) * Math.sin(phi2))
      const la = (phi2 / rad) * 1e5
      const lo = (lam / rad) * 1e5
      expect(la).toBeGreaterThanOrEqual(box?.la0 ?? NaN)
      expect(la).toBeLessThanOrEqual(box?.la1 ?? NaN)
      expect(lo).toBeGreaterThanOrEqual(box?.lo0 ?? NaN)
      expect(lo).toBeLessThanOrEqual(box?.lo1 ?? NaN)
    }
    const narrow = boxAround(lat5, lon5, 40000)
    expect((narrow?.lo1 ?? 0) - (narrow?.lo0 ?? 0)).toBeLessThan((box?.lo1 ?? 0) - (box?.lo0 ?? 0))
  })

  it('CU-CELL-12 a box around a place near the edge is clamped to the bounds [REQ-06]', () => {
    const b = boxAround(BOUNDS.la0, BOUNDS.lo0, 5000)
    expect(b?.la0).toBe(BOUNDS.la0)
    expect(b?.lo0).toBe(BOUNDS.lo0)
    expect(boxAround(4000000, 0, 1000)).toBeNull()
  })
})
