import { describe, expect, it } from 'vitest'
import { STEADY_STEP_M, steadyPosition } from './steady'

// About 11 m north per 0.0001 degree of latitude.
const north = (m: number): [number, number] => [54.328 + m / 111_320, -2.746]

describe('the position the list and "places near me" look things up from', () => {
  it('AU-POS-60 holds still until the person has moved the step, so nothing is looked up again for a few paces (the owner: "no repeat queries unless moved enough") [REQ-04][REQ-06]', () => {
    const start = north(0)
    expect(steadyPosition(null, start)).toBe(start) // the first position is taken at once
    const held = steadyPosition(start, north(STEADY_STEP_M - 5))
    expect(held).toBe(start) // the very same value: nothing that watches it runs again
    const moved = north(STEADY_STEP_M + 5)
    expect(steadyPosition(start, moved)).toBe(moved)
    expect(STEADY_STEP_M).toBe(25)
  })

  it('AU-POS-61 losing the position, and finding it again, pass straight through [REQ-06]', () => {
    expect(steadyPosition(north(0), null)).toBeNull()
    expect(steadyPosition(null, null)).toBeNull()
    const again = north(3)
    expect(steadyPosition(null, again)).toBe(again)
  })
})
