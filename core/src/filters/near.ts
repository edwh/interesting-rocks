import type { DistanceUnit } from '../geo/distance'

/** How far "Places near" looks, in miles or kilometres (the same numbers), index 0 to 13 (WEB-045). */
export const NEAR_STEPS: readonly number[] = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100]
/** 10 miles. */
export const DEFAULT_STEP_INDEX = 5

const METRES_PER_MILE = 1609.344

/** A saved index that is not a whole number from 0 to 13 is ignored and the default used (BUG-014). */
export function clampStepIndex(saved: unknown): number {
  return typeof saved === 'number' && Number.isInteger(saved) && saved >= 0 && saved < NEAR_STEPS.length
    ? saved
    : DEFAULT_STEP_INDEX
}

/** The radius of a step in metres, as the crow flies. */
export function stepRadiusM(index: number, unit: DistanceUnit): number {
  const n = NEAR_STEPS[clampStepIndex(index)] as number
  return unit === 'km' ? n * 1000 : n * METRES_PER_MILE
}

/** The words of a step: a catalogue key (`near.step_mi_one` and so on) and the number to put in it. */
export function stepLabel(index: number, unit: DistanceUnit): { key: string; n: number } {
  const n = NEAR_STEPS[clampStepIndex(index)] as number
  return { key: `near.step_${unit}_${n === 1 ? 'one' : 'other'}`, n }
}
