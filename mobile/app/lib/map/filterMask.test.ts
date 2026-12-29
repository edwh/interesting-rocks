import { describe, expect, it } from 'vitest'
import { PointsFile } from '@rocks/core/points'
import { passMask, readColumns } from './filterMask'
import { buildPoints, openFilter } from './testkit'

// Eight places round Bath (about 51.38, -2.36). Row, layer, access, tier:
const SEEDS = [
  { n: 1, lat5: 5138000, lon5: -236000, layer: 0, access: 0, tier: 1 },
  { n: 2, lat5: 5138100, lon5: -236100, layer: 1, access: 1, tier: 1 },
  { n: 3, lat5: 5138200, lon5: -236200, layer: 2, access: 2, tier: 2 },
  { n: 4, lat5: 5138300, lon5: -236300, layer: 0, access: 3, tier: 2 },
  { n: 5, lat5: 5160000, lon5: -236000, layer: 1, access: 0, tier: 1 },
  { n: 6, lat5: 5138000, lon5: -240000, layer: 2, access: 1, tier: 2 },
  { n: 7, lat5: 5138050, lon5: -236050, layer: 3, access: 2, tier: 1 },
  { n: 8, lat5: 5138060, lon5: -236060, layer: 3, access: 0, tier: 2 },
]
const cols = readColumns(PointsFile.parse(buildPoints(SEEDS, 4)))

/** The row numbers a filter lets through, ascending. */
function rowsPassing(over: Parameters<typeof openFilter>[1]): number[] {
  const { mask } = passMask(cols, openFilter(4, over))
  const out: number[] = []
  for (let i = 0; i < mask.length; i++) if (mask[i]) out.push(cols.row[i] as number)
  return out.sort((a, b) => a - b)
}

describe('readColumns', () => {
  it('CU-PINFILTER-01 keeps every record in typed columns with the values written [REQ-03]', () => {
    expect(cols.row.length).toBe(8)
    const i = Array.from(cols.row).indexOf(3)
    expect([cols.lat5[i], cols.lon5[i], cols.layer[i], cols.access[i], cols.tier[i]]).toEqual([5138200, -236200, 2, 2, 2])
  })
})

describe('passMask', () => {
  it('CU-PINFILTER-02 lets every place through when nothing is switched on [REQ-04]', () => {
    expect(rowsPassing({})).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('CU-PINFILTER-03 shows only the layers listed [REQ-04]', () => {
    expect(rowsPassing({ layers: [1] })).toEqual([2, 5])
    expect(rowsPassing({ layers: [0, 3] })).toEqual([1, 4, 7, 8])
    expect(rowsPassing({ layers: [] })).toEqual([])
  })

  it('CU-PINFILTER-04 keeps tier 1 only for highlights [REQ-04]', () => {
    expect(rowsPassing({ highlightsOnly: true })).toEqual([1, 2, 5, 7])
  })

  it('CU-PINFILTER-05 shows the access values whose bit is set [REQ-04]', () => {
    expect(rowsPassing({ accessMask: 0b0001 })).toEqual([1, 5, 8])
    expect(rowsPassing({ accessMask: 0b1010 })).toEqual([2, 4, 6])
    expect(rowsPassing({ accessMask: 0 })).toEqual([])
  })

  it('CU-PINFILTER-06 hides visited places only when asked, and ignores the visited rows otherwise [REQ-04]', () => {
    const visited = new Uint32Array([2, 5, 8])
    expect(rowsPassing({ visited })).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(rowsPassing({ visited, hideVisited: true })).toEqual([1, 3, 4, 6, 7])
  })

  it('CU-PINFILTER-07 shows only the wishlist when asked, and an empty wishlist shows nothing [REQ-04]', () => {
    const wanted = new Uint32Array([3, 4, 99])
    expect(rowsPassing({ wanted })).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(rowsPassing({ wanted, wantedOnly: true })).toEqual([3, 4])
    expect(rowsPassing({ wantedOnly: true })).toEqual([])
    expect(rowsPassing({ visited: wanted, visitedOnly: true, hideVisited: true, layers: [] }), 'Visited only asks nothing else').toEqual([3, 4])
  })

  it('CU-PINFILTER-08 keeps places within the radius of the start point and no others [REQ-04]', () => {
    // 100 m is about 90 units of 1e-5 degree of latitude: rows 1, 7, 8 are close to row 1, row 2 is 140 m away.
    const near = { lat5: 5138000, lon5: -236000, radiusM: 100 }
    expect(rowsPassing({ near })).toEqual([1, 7, 8])
    expect(rowsPassing({ near: { ...near, radiusM: 200 } })).toEqual([1, 2, 7, 8])
    expect(rowsPassing({ near: { ...near, radiusM: 0 } })).toEqual([1])
  })

  it('CU-PINFILTER-12 want to visit only draws every wishlist place whatever its layer, tier or access says (WEB-023, WEB-025) [REQ-04][REQ-09]', () => {
    // Row 3 is in a layer that is off, row 6 is tier 2 under highlights only, row 4 has access that is unticked.
    const wanted = new Uint32Array([3, 4, 6])
    expect(rowsPassing({ wanted, wantedOnly: true, layers: [0], highlightsOnly: true, accessMask: 0b0111 })).toEqual([3, 4, 6])
    // Hide visited is ignored too, as in isShown; a start point still narrows.
    expect(rowsPassing({ wanted, wantedOnly: true, visited: new Uint32Array([3]), hideVisited: true })).toEqual([3, 4, 6])
    expect(rowsPassing({ wanted, wantedOnly: true, layers: [], near: { lat5: 5138000, lon5: -236000, radiusM: 500 } })).toEqual([3, 4])
  })

  it('CU-PINFILTER-09 keeps only the rows of a search, given in any order [REQ-04]', () => {
    expect(rowsPassing({ rows: new Uint32Array([8, 2, 5, 40]) })).toEqual([2, 5, 8])
    expect(rowsPassing({ rows: new Uint32Array(0) })).toEqual([])
  })

  it('CU-PINFILTER-10 needs every condition at once and counts what passed [REQ-04]', () => {
    // Layers 0, 1, 3 and tier 1 leave rows 1, 2, 5, 7; access 0 to 2 keeps all four; row 2 is visited.
    const f = openFilter(4, {
      layers: [0, 1, 3],
      highlightsOnly: true,
      accessMask: 0b0111,
      hideVisited: true,
      visited: new Uint32Array([2]),
    })
    const { passing, mask } = passMask(cols, f)
    expect(passing).toBe(3)
    expect(Array.from(mask).reduce((a, b) => a + b, 0)).toBe(passing)
    expect(rowsPassing({ ...f, accessMask: 0b0110 })).toEqual([7]) // row 1 and 5 are access 0, row 2 is visited
  })

  it('CU-PINFILTER-11 treats an access value above the mask width as hidden [REQ-04]', () => {
    const odd = readColumns(PointsFile.parse(buildPoints([{ n: 1, lat5: 5138000, lon5: -236000, access: 3 }], 1)))
    odd.access[0] = 200
    expect(passMask(odd, openFilter(1, { accessMask: 0xffffffff })).passing).toBe(0)
  })
})
