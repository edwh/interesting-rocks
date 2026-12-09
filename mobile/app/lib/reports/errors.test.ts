import { describe, expect, it } from 'vitest'
import { API_ERROR_STATUS } from '@rocks/core/api'
import { errorWords } from './errors'

describe('errorWords: server error codes in plain words (ux.md S-24)', () => {
  it('AU-ERRTEXT-01 every code of api.md section 2 gives words, and none is a raw code or message [REQ-08]', () => {
    for (const code of Object.keys(API_ERROR_STATUS)) {
      const text = errorWords({ code, reason: 'move_too_small', retryAfterMs: 90000 })
      expect(text, code).toBeTruthy()
      expect(text, code).not.toMatch(/undefined|\{|\}|\[object|Failed to fetch|_/)
    }
  })

  it('AU-ERRTEXT-02 the two report limits have their own sentences [REQ-08]', () => {
    expect(errorWords({ code: 'too_many_for_place' })).toBe('You have already sent five reports about this place today.')
    expect(errorWords({ code: 'report_limit' })).toBe('You have 2,000 reports on your account. Withdraw some to send more.')
  })

  it('AU-ERRTEXT-03 "invalid" names the reason in plain words where the app has them, else the general words [REQ-08]', () => {
    expect(errorWords({ code: 'invalid', reason: 'move_too_small' })).toBe('This report could not be sent: the new position is the same spot the map has.')
    expect(errorWords({ code: 'invalid', reason: 'part_not_allowed' })).toBe('This report could not be sent: a part does not fit what happened.')
    expect(errorWords({ code: 'invalid', reason: 'something_new' })).toBe('This report could not be sent: the server could not accept it.')
    expect(errorWords({ code: 'invalid' })).toBe('This report could not be sent: the server could not accept it.')
  })

  it('AU-ERRTEXT-04 a rate limit says how long, in whole minutes rounded up [REQ-08]', () => {
    expect(errorWords({ code: 'rate_limited', retryAfterMs: 30000 })).toBe('Too many tries. Wait a minute and try again.')
    expect(errorWords({ code: 'rate_limited', retryAfterMs: 61000 })).toBe('Too many tries. Wait about 2 minutes and try again.')
    expect(errorWords({ code: 'rate_limited' })).toBe('Too many tries. Wait a minute and try again.')
  })

  it('AU-ERRTEXT-05 no connection and timeouts have their own words [REQ-08]', () => {
    expect(errorWords({ kind: 'unreachable' })).toBe('Could not reach the server. Check your connection and try again.')
    expect(errorWords({ kind: 'timeout' })).toBe('The server took too long to answer. Try again.')
  })

  it('AU-ERRTEXT-06 signed-out, upgrade, busy and server faults [REQ-08]', () => {
    expect(errorWords({ code: 'invalid_token' })).toContain('signed out')
    expect(errorWords({ code: 'not_signed_in' })).toBe('Sign in to do this.')
    expect(errorWords({ code: 'upgrade_required' })).toContain('too old')
    expect(errorWords({ code: 'busy' })).toBe('The server is busy. Try again in a moment.')
    expect(errorWords({ code: 'internal' })).toBe('The server had a problem. Try again later.')
  })

  it('AU-ERRTEXT-07 a code the app does not know, or none, gives the general words [REQ-08]', () => {
    expect(errorWords({ code: 'brand_new' })).toBe('Something went wrong. Try again.')
    expect(errorWords({})).toBe('Something went wrong. Try again.')
  })

  it('AU-ERRTEXT-08 codes that mean a bug in the app give the general words, never the code [REQ-08]', () => {
    for (const code of ['bad_request', 'forbidden', 'not_found', 'id_conflict', 'method_not_allowed', 'bad_content_type']) {
      expect(errorWords({ code })).toBe('Something went wrong. Try again.')
    }
  })
})
