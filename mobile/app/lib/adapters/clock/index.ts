import type { Clock } from '@rocks/core/ports'
import { SystemClock } from './system'

/** Phone and browser share one implementation. */
export function createClock(): Clock {
  return new SystemClock()
}

export { SystemClock }
