import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { derivePresence, type PresenceFix } from './presence'

interface Case {
  name: string
  nowMs: number
  dayIsToday: boolean
  permission: 'granted' | 'approximate' | 'denied' | 'prompt'
  fix: PresenceFix | null
  place: { lat: number; lon: number; approximate: boolean }
  expect: { band: string; distanceM?: number; accuracyM?: number }
}
const cases = readFixture<Case[]>('reports/presence-cases.json')

describe('derivePresence', () => {
  it('CU-PRES-01 derivePresence matches presence-cases.json [REQ-08][REQ-14]', () => {
    expect(cases.length).toBeGreaterThan(30)
    for (const c of cases) {
      const got = derivePresence(c.fix, c.place, { nowMs: c.nowMs, dayIsToday: c.dayIsToday, permission: c.permission })
      expect(got, c.name).toEqual(c.expect)
    }
  })

  it('CU-PRES-02 the answer never holds a coordinate [REQ-14]', () => {
    for (const c of cases) {
      const got = derivePresence(c.fix, c.place, { nowMs: c.nowMs, dayIsToday: c.dayIsToday, permission: c.permission })
      expect(Object.keys(got).every((k) => ['band', 'distanceM', 'accuracyM'].includes(k)), c.name).toBe(true)
    }
  })

  it('CU-PRES-03 the fixtures cover every band and every reason for unknown [REQ-08]', () => {
    const bands = new Set(cases.map((c) => c.expect.band))
    expect([...bands].sort()).toEqual(['at', 'away', 'near', 'unknown'])
    const unknownNames = cases.filter((c) => c.expect.band === 'unknown').map((c) => c.name)
    for (const word of ['no fix', 'permission denied', 'mock', 'not for today', 'stale', 'accuracy 100.5', 'only approximate']) {
      expect(unknownNames.some((n) => n.includes(word)), word).toBe(true)
    }
  })
})
