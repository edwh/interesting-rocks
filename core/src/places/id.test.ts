import { describe, expect, it } from 'vitest'
import { isPlaceId } from './id'

describe('place ids', () => {
  it('CU-PLID-01 an id is 1 to 80 lower-case letters, digits, hyphens and underscores, starting with a letter or digit [REQ-05]', () => {
    for (const id of ['nhle-1000001', 'osm-n101', 'mss-ch_chwa03', 'mss-fp-ag_nn0521v', 'ir-01941b2c-0000-7000-8000-000000000000', 'a', 'a'.repeat(80)]) expect(isPlaceId(id), id).toBe(true)
    for (const id of ['', '-a', '_a', 'MSS-CH_CHWA03', 'a b', 'a/b', 'a.b', 'a%5Fb', 'é', 'a\n', 'a'.repeat(81)]) expect(isPlaceId(id), JSON.stringify(id)).toBe(false)
  })
})
