import { describe, expect, it } from 'vitest'
import { ACCESS_CODES, ACCESS_KEYS, accessCode, accessKey, isAccessCode } from './access'

describe('access codes', () => {
  it('CU-PLACE-01 the four codes are open 0, limited 1, unknown 2, gone 3 as the database stores them (WEB-024, BUG-001) [REQ-04]', () => {
    expect(ACCESS_KEYS).toEqual(['open', 'limited', 'unknown', 'gone'])
    expect(ACCESS_CODES).toEqual([0, 1, 2, 3])
    expect(accessKey(0)).toBe('open')
    expect(accessKey(2)).toBe('unknown')
    expect(accessCode('gone')).toBe(3)
    expect(accessCode('limited')).toBe(1)
  })
  it('CU-PLACE-02 an unknown code or key gives null, never a guess [REQ-04]', () => {
    expect(accessKey(4)).toBeNull()
    expect(accessKey(-1)).toBeNull()
    expect(accessKey(1.5)).toBeNull()
    expect(accessCode('private')).toBeNull()
    expect(accessCode('')).toBeNull()
  })
  it('CU-PLACE-03 isAccessCode accepts only 0 to 3 [REQ-04]', () => {
    expect([0, 1, 2, 3].every(isAccessCode)).toBe(true)
    expect([4, -1, 0.5, '1', null, undefined].some(isAccessCode)).toBe(false)
  })
})
