import { describe, expect, it } from 'vitest'
import type { PresenceFix } from '../reports/presence'
import { proposalFix, proposalFixLine } from './fix'

const NOW = 1796731200000
const fresh: PresenceFix = { lat: 54.1236149, lon: -3.2341067, accuracyM: 8.3, atMs: NOW - 30000 }
const base = { method: 'map' as const, send: true, fix: fresh, permission: 'granted' as const, nowMs: NOW, dayIsToday: true }

describe('the phone\'s position with a new place (new-places.md section 2 step 5, api.md 8.0.4)', () => {
  it('CU-PLACE-02 sent only with a place put by hand, only when ticked, only when fresh, good, granted, real and seen today; rounded to 5 decimals and a whole metre up [REQ-23][REQ-14]', () => {
    expect(proposalFix(base)).toEqual({ lat: 54.12361, lon: -3.23411, accuracyM: 9 })
    // a place from "Use my position" carries no separate fix: its position is the fix
    expect(proposalFix({ ...base, method: 'gps' })).toBeNull()
    // the tick off
    expect(proposalFix({ ...base, send: false })).toBeNull()
    // the rule of a report's fix
    expect(proposalFix({ ...base, fix: null })).toBeNull()
    expect(proposalFix({ ...base, fix: { ...fresh, atMs: NOW - 120001 } })).toBeNull()
    expect(proposalFix({ ...base, fix: { ...fresh, atMs: NOW - 120000 } })).not.toBeNull()
    expect(proposalFix({ ...base, fix: { ...fresh, accuracyM: 100.5 } })).toBeNull()
    expect(proposalFix({ ...base, fix: { ...fresh, accuracyM: 100 } })).toMatchObject({ accuracyM: 100 })
    expect(proposalFix({ ...base, fix: { ...fresh, mock: true } })).toBeNull()
    expect(proposalFix({ ...base, fix: { ...fresh, lat: null } })).toBeNull()
    for (const permission of ['approximate', 'denied', 'prompt'] as const) expect(proposalFix({ ...base, permission }), permission).toBeNull()
    expect(proposalFix({ ...base, dayIsToday: false })).toBeNull()
  })

  it('CU-PLACE-02 the line under the tick: the accuracy that would go, or that none goes; no line for a place from the phone\'s position [REQ-23]', () => {
    expect(proposalFixLine('map', { lat: 54.1, lon: -3.2, accuracyM: 9 })).toEqual({ key: 'propose.fix_hint', params: { n: 9 } })
    expect(proposalFixLine('map', null)).toEqual({ key: 'propose.fix_none', params: {} })
    expect(proposalFixLine('gps', { lat: 54.1, lon: -3.2, accuracyM: 9 })).toBeNull()
  })
})
