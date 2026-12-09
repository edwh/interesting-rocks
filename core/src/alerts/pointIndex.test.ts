import { describe, expect, it } from 'vitest'
import { encodePoints, PointsFile, type PointRecord } from '../points'
import { pointIndexOf } from './pointIndex'
import type { PointRec } from './types'

const HASH = 'ab'.repeat(32)
const records: PointRecord[] = [
  { n: 1, lat5: 5150000, lon5: -100000, layer: 0, access: 0, tier: 1, photo: true, approx: 0 },
  { n: 2, lat5: 5150010, lon5: -100010, layer: 1, access: 3, tier: 2, photo: false, approx: 1 },
  { n: 3, lat5: 5150020, lon5: -100020, layer: 0, access: 1, tier: 1, photo: false, approx: null },
  { n: 4, lat5: 5160000, lon5: -100000, layer: 0, access: 2, tier: 1, photo: false, approx: 0 },
]

describe('the points file as the alert engine reads it', () => {
  const file = PointsFile.parse(encodePoints(records, { layerCount: 2, contentHash: HASH }))
  const index = pointIndexOf(file, { dataVersion: 'v7', contentHash: HASH })

  it('CU-ALERT-120 it carries the data version, the content hash and the layer count [REQ-12]', () => {
    expect(index.dataVersion).toBe('v7')
    expect(index.contentHash).toBe(HASH)
    expect(index.layerCount).toBe(2)
  })

  it('CU-ALERT-121 a box gives the records inside it with their fields, approximate only when the file says 1 [REQ-12]', () => {
    const seen: PointRec[] = []
    index.forEachInBox(5149990, 5150030, -100100, -99900, (r) => seen.push(r))
    seen.sort((a, b) => a.n - b.n)
    expect(seen).toEqual([
      { n: 1, lat5: 5150000, lon5: -100000, layer: 0, tier: 1, access: 0, approx: false },
      { n: 2, lat5: 5150010, lon5: -100010, layer: 1, tier: 2, access: 3, approx: true },
      { n: 3, lat5: 5150020, lon5: -100020, layer: 0, tier: 1, access: 1, approx: false },
    ])
  })

  it('CU-ALERT-122 a box that holds nothing, or lies outside the data, visits nothing [REQ-12]', () => {
    let count = 0
    index.forEachInBox(5155000, 5155100, -100000, -99900, () => count++)
    index.forEachInBox(0, 100, 0, 100, () => count++)
    expect(count).toBe(0)
  })
})
