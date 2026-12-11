import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import type { CommunityStatus } from '../api/types'
import { communityLines, communityView, parseChangeItem, parseStatus, parseStatusBody } from './status'

interface Scenario {
  name: string
  expect: CommunityStatus | null
}
const scenarios = readFixture<{ scenarios: Scenario[] }>('reports/status-rollup.json').scenarios

const NOW = 1796731200000 // 2026-12-08T12:00:00Z

describe('parseStatus: the public status record (api.md 9)', () => {
  for (const s of scenarios) {
    it(`CU-STATUS-01 reads the roll-up record "${s.name}" without losing or adding anything [REQ-08]`, () => {
      if (s.expect === null) expect(parseStatus(null)).toBeNull()
      else expect(parseStatus(s.expect)).toEqual(s.expect)
    })
  }

  it('CU-STATUS-02 a record that is not an object with an id is nothing [REQ-08]', () => {
    for (const bad of [null, undefined, 3, 'x', [], {}, { id: '' }, { id: 4 }, { found: { n: 1, last: '2026-11-12' } }]) {
      expect(parseStatus(bad)).toBeNull()
    }
  })

  it('CU-STATUS-03 unknown keys are dropped and a bad part is dropped alone, never the record [REQ-08]', () => {
    const r = parseStatus({
      id: 'p-1',
      extra: 5,
      found: { n: 2, last: '2026-11-12', who: 'someone' },
      notFound: { n: 0, last: '2026-11-13' },
      condition: { value: 'sparkling', n: 1, of: 1 },
      needs: { clean: 2, dragons: 4, path: -1, repair: 1.5, signage: 'x' },
      access: { open: 1, secret: 2 },
      mayBeGone: 'yes',
      day: '2026-13-45',
    })
    expect(r).toEqual({ id: 'p-1', found: { n: 2, last: '2026-11-12' }, needs: { clean: 2 }, access: { open: 1 } })
  })

  it('CU-STATUS-04 a date that is not a real calendar day drops the part [REQ-08]', () => {
    expect(parseStatus({ id: 'p', found: { n: 1, last: '2026-02-30' } })).toEqual({ id: 'p' })
    expect(parseStatus({ id: 'p', found: { n: 1, last: 'yesterday' } })).toEqual({ id: 'p' })
  })

  it('CU-STATUS-05 the condition keeps its count and the number who gave one, and "of" cannot be under "n" [REQ-08]', () => {
    expect(parseStatus({ id: 'p', condition: { value: 'good', n: 2, of: 3 } })?.condition).toEqual({ value: 'good', n: 2, of: 3 })
    expect(parseStatus({ id: 'p', condition: { value: 'good', n: 3, of: 2 } })?.condition).toBeUndefined()
  })

  it('CU-STATUS-06 a removal marker from the changes feed reads as "no record for this place" [REQ-08]', () => {
    expect(parseChangeItem({ id: 'wd-q42', removed: true })).toEqual({ id: 'wd-q42', removed: true })
    expect(parseChangeItem({ id: 'p', found: { n: 1, last: '2026-11-12' } })).toEqual({ id: 'p', found: { n: 1, last: '2026-11-12' } })
    expect(parseChangeItem({ removed: true })).toBeNull()
    expect(parseChangeItem('x')).toBeNull()
  })

  it('CU-STATUS-07 a cached body is read back, and a broken one is nothing [REQ-08]', () => {
    expect(parseStatusBody('{"id":"p","found":{"n":1,"last":"2026-11-12"}}')).toEqual({ id: 'p', found: { n: 1, last: '2026-11-12' } })
    expect(parseStatusBody('{')).toBeNull()
    expect(parseStatusBody('')).toBeNull()
  })
})

const S = (over: Partial<CommunityStatus>): CommunityStatus => ({ id: 'p', ...over })

describe('communityLines: the wording rules (ux.md S-08)', () => {
  it('CU-STATUS-10 a record with nothing in it has no lines [REQ-08]', () => {
    expect(communityLines(S({ day: '2026-12-08' }))).toEqual([])
  })

  it('CU-STATUS-11 one find: "One person found it on 12 Nov 2026." [REQ-08]', () => {
    expect(communityLines(S({ found: { n: 1, last: '2026-11-12' } }))).toEqual(['One person found it on 12 Nov 2026.'])
  })

  it('CU-STATUS-12 several finds say how many and the latest date, with the count word up to ten and digits after [REQ-08]', () => {
    expect(communityLines(S({ found: { n: 3, last: '2026-11-12' } }))).toEqual(['Three people found it, most recently on 12 Nov 2026.'])
    expect(communityLines(S({ found: { n: 11, last: '2026-11-12' } }))).toEqual(['11 people found it, most recently on 12 Nov 2026.'])
  })

  it('CU-STATUS-13 a find then misses: the two sentences share a line, as the card shows them [REQ-08]', () => {
    expect(communityLines(S({ found: { n: 1, last: '2026-11-12' }, notFound: { n: 2, last: '2026-12-01' } }))).toEqual([
      'One person found it on 12 Nov 2026. Two people have failed to find it since.',
    ])
    expect(communityLines(S({ found: { n: 1, last: '2026-11-12' }, notFound: { n: 1, last: '2026-12-01' } }))).toEqual([
      'One person found it on 12 Nov 2026. One person has failed to find it since.',
    ])
  })

  it('CU-STATUS-14 misses only: "couldn\'t find it" with the latest report date [REQ-08]', () => {
    expect(communityLines(S({ notFound: { n: 1, last: '2026-12-08' } }))).toEqual(["One person couldn't find it on 8 Dec 2026."])
    expect(communityLines(S({ notFound: { n: 3, last: '2026-11-01' } }))).toEqual(["Three people couldn't find it, most recently on 1 Nov 2026."])
  })

  it('CU-STATUS-15 condition says how many reports it comes from, one or many [REQ-08]', () => {
    expect(communityLines(S({ condition: { value: 'fair', n: 1, of: 1 } }))).toEqual(['Condition: Fair, from 1 report.'])
    expect(communityLines(S({ condition: { value: 'fair', n: 2, of: 3 } }))).toEqual(['Condition: Fair, from 3 reports.'])
  })

  it('CU-STATUS-16 needs and access list the largest first, then in the fixed order [REQ-08]', () => {
    const lines = communityLines(S({ needs: { path: 1, clean: 2, repair: 1 }, access: { restricted: 1, open: 1, limited: 2 } }))
    expect(lines).toEqual(['Needs attention: cleaning (2), repair (1), the way in (1).', 'Access reported: open with conditions (2), open to all (1), not open to the public now (1).'])
  })

  it('CU-STATUS-17 "may be gone" is its own line, after the rest [REQ-08]', () => {
    const lines = communityLines(S({ found: { n: 1, last: '2026-06-01' }, notFound: { n: 3, last: '2026-11-01' }, mayBeGone: true }))
    expect(lines).toEqual(['One person found it on 1 Jun 2026. Three people have failed to find it since.', "It may be gone: several people couldn't find it."])
  })

  it('CU-STATUS-18 every roll-up scenario gives lines with no raw key, no "undefined" and no "{" in them [REQ-08]', () => {
    for (const s of scenarios) {
      if (s.expect === null) continue
      for (const line of communityLines(s.expect)) expect(line).not.toMatch(/undefined|NaN|\{|\}|community\./)
    }
  })

  it('CU-STATUS-19 the full record gives the lines in the order found, condition, needs, access, may be gone [REQ-08]', () => {
    const s = S({
      found: { n: 2, last: '2026-12-01' },
      notFound: { n: 3, last: '2026-12-05' },
      condition: { value: 'poor', n: 2, of: 4 },
      needs: { safety: 1 },
      access: { open: 1 },
      mayBeGone: true,
    })
    const lines = communityLines(s)
    expect(lines).toHaveLength(5)
    expect(lines[0]).toMatch(/^Two people found it/)
    expect(lines[1]).toMatch(/^Condition: Poor/)
    expect(lines[2]).toMatch(/^Needs attention: safety \(1\)/)
    expect(lines[3]).toMatch(/^Access reported/)
    expect(lines[4]).toMatch(/^It may be gone/)
  })
})

const DAY = 86400000

describe('communityView: what the card shows from the cache (ux.md S-08 "Recent visits")', () => {
  const status = S({ found: { n: 1, last: '2026-11-12' } })

  it('CU-STATUS-20 online with a fresh answer: the lines and no "last checked" [REQ-08]', () => {
    const v = communityView({ status, fetchedAt: NOW - 60000 }, { nowMs: NOW, online: true, offsetMinutes: 0 })
    expect(v).toEqual({ kind: 'lines', lines: ['One person found it on 12 Nov 2026.'], checked: null })
  })

  it('CU-STATUS-21 an answer more than a day old shows when it was checked [REQ-08]', () => {
    const v = communityView({ status, fetchedAt: NOW - 2 * DAY }, { nowMs: NOW, online: true, offsetMinutes: 0 })
    expect(v).toEqual({ kind: 'lines', lines: ['One person found it on 12 Nov 2026.'], checked: 'Last checked 6 Dec 2026.' })
  })

  it('CU-STATUS-22 offline shows the cached lines and when they were checked, even when fresh [REQ-08]', () => {
    const v = communityView({ status, fetchedAt: NOW - 60000 }, { nowMs: NOW, online: false, offsetMinutes: 0 })
    expect(v).toEqual({ kind: 'lines', lines: ['One person found it on 12 Nov 2026.'], checked: 'Last checked 8 Dec 2026.' })
  })

  it('CU-STATUS-23 a cached "no record" answer says no visits yet [REQ-08]', () => {
    expect(communityView({ status: null, fetchedAt: NOW }, { nowMs: NOW, online: true, offsetMinutes: 0 })).toEqual({ kind: 'none', checked: null })
    expect(communityView({ status: S({ day: '2026-12-08' }), fetchedAt: NOW }, { nowMs: NOW, online: true, offsetMinutes: 0 })).toEqual({ kind: 'none', checked: null })
  })

  it('CU-STATUS-24 no cache and no connection: only the offline line; no cache but online: still looking [REQ-08]', () => {
    expect(communityView(null, { nowMs: NOW, online: false, offsetMinutes: 0 })).toEqual({ kind: 'offline' })
    expect(communityView(null, { nowMs: NOW, online: true, offsetMinutes: 0 })).toEqual({ kind: 'unknown' })
  })

  it('CU-STATUS-25 the checked date is the person\'s local day [REQ-08]', () => {
    const late = Date.UTC(2026, 11, 8, 23, 30)
    const v = communityView({ status, fetchedAt: late }, { nowMs: late + 1000, online: false, offsetMinutes: 60 })
    expect(v).toMatchObject({ checked: 'Last checked 9 Dec 2026.' })
  })
})
