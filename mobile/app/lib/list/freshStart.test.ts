import { describe, expect, it } from 'vitest'
import { AWAY_MS, awayLong, MOVED_MS, movedOn, readLastUse } from './freshStart'

const HOME: [number, number] = [54.328, -2.7285] // Kendal
const BATH: [number, number] = [51.381, -2.359]
const BRISTOL: [number, number] = [51.4545, -2.5879]
const WINDERMERE: [number, number] = [54.3807, -2.9068]

describe('coming back after a while', () => {
  it('AU-FRESH-01 two hours away starts afresh, less does not, and a first start has nothing to forget [REQ-04][REQ-06]', () => {
    expect(awayLong({ at: 1000 }, 1000 + AWAY_MS)).toBe(true)
    expect(awayLong({ at: 1000 }, 999 + AWAY_MS)).toBe(false)
    expect(awayLong({ at: 5000 }, 1000)).toBe(false) // the clock was put back
    expect(awayLong(null, 1e12)).toBe(false)
  })
  it('AU-FRESH-02 half an hour is enough when the person has moved on, but not on the way to what they searched for [REQ-04][REQ-06]', () => {
    const last = { at: 0, ll: HOME }
    expect(movedOn(last, MOVED_MS, BRISTOL, WINDERMERE)).toBe(true)
    expect(movedOn(last, MOVED_MS, BRISTOL, BATH)).toBe(false) // most of the way to Bath
    expect(movedOn(last, MOVED_MS, BRISTOL, null)).toBe(true) // typed words only
    expect(movedOn(last, MOVED_MS - 1, BRISTOL, WINDERMERE)).toBe(false)
    expect(movedOn(last, MOVED_MS, [54.33, -2.73], WINDERMERE)).toBe(false) // round the corner
    expect(movedOn({ at: 0 }, MOVED_MS, BRISTOL, null)).toBe(false) // where they were is not known
  })
  it('AU-FRESH-03 what was stored is read, and anything else is nothing [REQ-04]', () => {
    expect(readLastUse({ at: 5, ll: HOME })).toEqual({ at: 5, ll: HOME })
    expect(readLastUse({ at: 5, ll: ['a', 1] })).toEqual({ at: 5 })
    for (const bad of [null, 5, {}, { at: 'x' }, { at: Number.NaN }]) expect(readLastUse(bad)).toBeNull()
  })
})
