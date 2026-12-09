import { describe, expect, it } from 'vitest'
import { COMPASS_CODES, compassCode } from './compass'

describe('compassCode', () => {
  it('CU-GEO-10 the eight codes are in clockwise order from north [REQ-06]', () => {
    expect(COMPASS_CODES).toEqual(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'])
  })
  it('CU-GEO-11 each point of the compass owns 45 degrees centred on it [REQ-06]', () => {
    const table: [number, string][] = [
      [0, 'n'], [22.4, 'n'], [22.5, 'ne'], [45, 'ne'], [67.4, 'ne'], [67.5, 'e'], [90, 'e'], [112.5, 'se'],
      [135, 'se'], [157.5, 's'], [180, 's'], [202.5, 'sw'], [225, 'sw'], [247.5, 'w'], [270, 'w'],
      [292.5, 'nw'], [315, 'nw'], [337.4, 'nw'], [337.5, 'n'], [359.9, 'n'],
    ]
    for (const [deg, code] of table) expect(compassCode(deg), `${deg}`).toBe(code)
  })
  it('CU-GEO-12 360 and negative bearings wrap round [REQ-06]', () => {
    expect(compassCode(360)).toBe('n')
    expect(compassCode(-90)).toBe('w')
    expect(compassCode(450)).toBe('e')
  })
  it('CU-GEO-13 a bearing that is not a number has no code [REQ-06]', () => {
    expect(compassCode(Number.NaN)).toBeNull()
    expect(compassCode(Number.POSITIVE_INFINITY)).toBeNull()
  })
})
