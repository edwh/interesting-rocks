import { describe, expect, it } from 'vitest'
import { gridRef, nationalGrid } from './osgb'

describe('the National Grid', () => {
  it('CU-GRID-01 the Ordnance Survey\'s own worked example, given in WGS84, comes out to within 5 m [REQ-09]', () => {
    // Caister water tower: 52°39'28.72"N 1°42'57.79"E is E 651409.9 N 313177.3
    const g = nationalGrid(52 + 39 / 60 + 28.72 / 3600, 1 + 42 / 60 + 57.79 / 3600)
    expect(Math.abs(g.e - 651409.9)).toBeLessThan(5)
    expect(Math.abs(g.n - 313177.3)).toBeLessThan(5)
  })

  it('CU-GRID-02 the letters and figures of places all over Britain, from Scilly to Shetland [REQ-09]', () => {
    const near = (lat: number, lon: number, want: string): void => {
      const got = gridRef(lat, lon) ?? ''
      expect(got.slice(0, 2), want).toBe(want.slice(0, 2))
      const [, e, n] = got.split(' ').map(Number)
      const [, we, wn] = want.split(' ').map(Number)
      expect(Math.abs((e as number) - (we as number)), want).toBeLessThan(12)
      expect(Math.abs((n as number) - (wn as number)), want).toBeLessThan(12)
    }
    near(54.45421, -3.21153, 'NY 2154 0721') // Scafell Pike
    near(50.06613, -5.71475, 'SW 3419 2510') // Land's End
    near(56.79685, -5.00351, 'NN 1667 7128') // Ben Nevis
    near(51.17882, -1.82621, 'SU 1224 4219') // Stonehenge
    near(60.15447, -1.14499, 'HU 4759 4140') // Lerwick
  })

  it('CU-GRID-03 none in Ireland, off the grid or for no position at all; Kintyre and Cornwall have theirs [REQ-09]', () => {
    expect([gridRef(54.597, -5.93), gridRef(53.35, -6.26), gridRef(48.85, 2.35), gridRef(Number.NaN, 0)]).toEqual([null, null, null, null])
    expect(gridRef(55.31, -5.8)?.slice(0, 2)).toBe('NR')
    expect(gridRef(49.92, -6.3)?.slice(0, 2)).toBe('SV')
  })
})
