import { describe, expect, it } from 'vitest'
import { DEFAULT_STEP_INDEX, NEAR_STEPS, clampStepIndex, stepLabel, stepRadiusM } from './near'

describe('near distance steps', () => {
  it('CU-NEAR-01 there are 14 steps, the same numbers in miles or kilometres (WEB-045) [REQ-04]', () => {
    expect(NEAR_STEPS).toEqual([1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100])
    expect(NEAR_STEPS).toHaveLength(14)
  })
  it('CU-NEAR-02 the default step is index 5, which is 10 [REQ-04]', () => {
    expect(DEFAULT_STEP_INDEX).toBe(5)
    expect(NEAR_STEPS[DEFAULT_STEP_INDEX]).toBe(10)
  })
  it('CU-NEAR-03 a saved index outside 0 to 13, or not a whole number, falls back to the default (BUG-014) [REQ-04]', () => {
    for (const bad of [-1, 14, 99, 2.5, Number.NaN, '3', null, undefined, {}]) expect(clampStepIndex(bad)).toBe(5)
    expect(clampStepIndex(0)).toBe(0)
    expect(clampStepIndex(13)).toBe(13)
    expect(clampStepIndex(7)).toBe(7)
  })
  it('CU-NEAR-04 the radius is the step in miles of 1,609.344 m or in kilometres [REQ-04]', () => {
    expect(stepRadiusM(0, 'mi')).toBeCloseTo(1609.344, 6)
    expect(stepRadiusM(5, 'mi')).toBeCloseTo(16093.44, 6)
    expect(stepRadiusM(13, 'mi')).toBeCloseTo(160934.4, 6)
    expect(stepRadiusM(5, 'km')).toBe(10_000)
    expect(stepRadiusM(99, 'mi')).toBeCloseTo(16093.44, 6) // bad index uses the default
  })
  it('CU-NEAR-05 the label names the catalogue key and the number, singular at 1 [REQ-04]', () => {
    expect(stepLabel(0, 'mi')).toEqual({ key: 'near.step_mi_one', n: 1 })
    expect(stepLabel(5, 'mi')).toEqual({ key: 'near.step_mi_other', n: 10 })
    expect(stepLabel(0, 'km')).toEqual({ key: 'near.step_km_one', n: 1 })
    expect(stepLabel(13, 'km')).toEqual({ key: 'near.step_km_other', n: 100 })
  })
})
