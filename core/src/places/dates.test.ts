import { describe, expect, it } from 'vitest'
import { isStaleYear, isValidVisitDay, localDay, parsePartialDate, todayLocal } from './dates'

describe('localDay (BUG-009, D-ARCH-17)', () => {
  const at = (iso: string) => Date.parse(iso)
  it('CU-DATE-01 half past midnight in British Summer Time is today, not yesterday as the website recorded [REQ-09]', () => {
    expect(localDay(at('2026-07-14T23:30:00Z'), 60)).toBe('2026-07-15')
    expect(at('2026-07-14T23:30:00Z')).toBeLessThan(at('2026-07-15T00:00:00Z')) // the UTC date is still the 14th
  })
  it('CU-DATE-02 in winter the local day is the UTC day [REQ-09]', () => {
    expect(localDay(at('2026-12-09T23:59:59Z'), 0)).toBe('2026-12-09')
    expect(localDay(at('2026-12-09T00:00:00Z'), 0)).toBe('2026-12-09')
  })
  it('CU-DATE-03 a phone west of Greenwich can still be on the day before [REQ-09]', () => {
    expect(localDay(at('2026-12-09T02:00:00Z'), -300)).toBe('2026-12-08')
  })
  it('CU-DATE-04 the end of a year and a leap day come out right [REQ-09]', () => {
    expect(localDay(at('2026-12-31T23:30:00Z'), 60)).toBe('2027-01-01')
    expect(localDay(at('2028-02-28T23:30:00Z'), 60)).toBe('2028-02-29')
  })
})

describe('todayLocal', () => {
  it('CU-DATE-10 today is the clock\'s time in the zone the clock says it has at that moment [REQ-09]', () => {
    const clock = { now: () => Date.parse('2026-03-28T23:30:00Z'), offsetMinutes: (at: number) => (at >= Date.parse('2026-03-29T01:00:00Z') ? 60 : 0) }
    expect(todayLocal(clock)).toBe('2026-03-28') // still before the clocks go forward
    const later = { ...clock, now: () => Date.parse('2026-03-29T01:00:00Z') }
    expect(todayLocal(later)).toBe('2026-03-29')
    const bst = { now: () => Date.parse('2026-07-14T23:30:00Z'), offsetMinutes: () => 60 }
    expect(todayLocal(bst)).toBe('2026-07-15')
  })
})

describe('isValidVisitDay', () => {
  it('CU-DATE-05 a visit date is a real calendar day, not after today [REQ-09]', () => {
    expect(isValidVisitDay('2026-12-09', '2026-12-09')).toBe(true)
    expect(isValidVisitDay('2026-12-10', '2026-12-09')).toBe(false)
    expect(isValidVisitDay('2020-02-29', '2026-12-09')).toBe(true)
    expect(isValidVisitDay('2026-02-29', '2026-12-09')).toBe(false)
    expect(isValidVisitDay('2026-13-01', '2026-12-09')).toBe(false)
    expect(isValidVisitDay('26-12-01', '2026-12-09')).toBe(false)
    expect(isValidVisitDay('2026-12-9', '2026-12-09')).toBe(false)
    expect(isValidVisitDay('', '2026-12-09')).toBe(false)
  })
})

describe('parsePartialDate (WEB-075)', () => {
  it('CU-DATE-06 a date is a day, a month or a year, as the data has them [REQ-03]', () => {
    expect(parsePartialDate('2026-12-05')).toEqual({ year: 2026, month: 12, day: 5 })
    expect(parsePartialDate('2026-12')).toEqual({ year: 2026, month: 12 })
    expect(parsePartialDate('2026')).toEqual({ year: 2026 })
  })
  it('CU-DATE-07 anything else is not a date [REQ-03]', () => {
    for (const bad of ['', 'x', '2026-13', '2026-00', '2026-12-32', '2026-1', '20260101']) expect(parsePartialDate(bad), bad).toBeNull()
  })
})

describe('isStaleYear (WEB-075)', () => {
  it('CU-DATE-08 more than ten calendar years old is stale: in 2026 a 2015 date is, a 2016 date is not [REQ-03]', () => {
    expect(isStaleYear('2015-06-01', 2026)).toBe(true)
    expect(isStaleYear('2016-01-01', 2026)).toBe(false)
    expect(isStaleYear('2015', 2026)).toBe(true)
    expect(isStaleYear('2016', 2026)).toBe(false)
    expect(isStaleYear('2015-12', 2026)).toBe(true)
  })
  it('CU-DATE-09 the year comes from the argument, not the clock [REQ-03]', () => {
    expect(isStaleYear('2015-06-01', 2025)).toBe(false)
    expect(isStaleYear('2015-06-01', 2030)).toBe(true)
  })
})
