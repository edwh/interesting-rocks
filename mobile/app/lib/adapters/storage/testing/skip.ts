import { it } from 'vitest'

/**
 * The one way to skip (testing.md D-TEST-03): states a reason and a condition, and prints `SKIPPED: reason`.
 * A skipped test is reported as skipped, never as passed.
 */
export function itUnless(cond: boolean, reason: string): typeof it {
  if (cond) return it
  console.warn(`SKIPPED: ${reason}`)
  return it.skipIf(true) as unknown as typeof it
}
