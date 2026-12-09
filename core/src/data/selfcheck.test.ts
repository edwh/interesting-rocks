import { describe, expect, it } from 'vitest'
import { encodePoints } from '../points'
import { EXPECTED_META, checkMeta, checkPointsAgainst } from './selfcheck'

const HASH = 'ab'.repeat(32)
const current = { contentHash: HASH, places: 2 }
const goodMeta = (): Record<string, string> => ({ ...EXPECTED_META, content_hash: HASH, place_count: '2' })

describe('the self-check of data.md 11.6', () => {
  it('CU-SELF-01 the starred meta keys, the content hash and the place count all agree: no problem [REQ-05]', () => {
    expect(checkMeta(goodMeta(), current)).toBeNull()
  })

  it('CU-SELF-02 each starred key that differs from the app constant is named [REQ-05]', () => {
    for (const k of Object.keys(EXPECTED_META)) {
      const m = goodMeta()
      m[k] = 'x'
      expect(checkMeta(m, current), k).toContain(k)
      delete m[k]
      expect(checkMeta(m, current), `${k} missing`).toContain(k)
    }
  })

  it('CU-SELF-03 a content hash or place count that differs from active.json is named [REQ-05]', () => {
    expect(checkMeta({ ...goodMeta(), content_hash: 'cd'.repeat(32) }, current)).toContain('content_hash')
    expect(checkMeta({ ...goodMeta(), place_count: '3' }, current)).toContain('place_count')
  })

  it('CU-SELF-04 the expected values are those of data.md 1.7 [REQ-05]', () => {
    expect(EXPECTED_META).toEqual({
      schema_version: '1',
      points_format: '1',
      fold_version: '1',
      grid_origin_lat5: '4900000',
      grid_origin_lon5: '-1100000',
      grid_lat_e5: '1000',
      grid_lon_e5: '2000',
      grid_stride: '2048',
      access_values: 'open,limited,unknown,gone',
    })
  })

  const points = (hash: string | Uint8Array) =>
    encodePoints(
      [
        { n: 1, lat5: 5150740, lon5: -12780, layer: 0, access: 0, tier: 1, photo: false, approx: null },
        { n: 2, lat5: 5150750, lon5: -12790, layer: 0, access: 0, tier: 1, photo: false, approx: null },
      ],
      { layerCount: 1, contentHash: hash },
    )

  it('CU-SELF-05 a points file whose header validates and whose hash and count match passes [REQ-05]', () => {
    expect(checkPointsAgainst(points(HASH), current)).toBeNull()
  })

  it('CU-SELF-06 a points file of another version, a short one, or one with another record count is refused [REQ-05]', () => {
    expect(checkPointsAgainst(points('cd'.repeat(32)), current)).toMatch(/content hash/)
    expect(checkPointsAgainst(points(HASH).slice(0, 40), current)).toMatch(/points file/)
    expect(checkPointsAgainst(points(HASH), { ...current, places: 3 })).toMatch(/records/)
  })
})
