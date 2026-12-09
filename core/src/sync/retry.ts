// The one retry policy (architecture 8.2, api.md D-API-10). The outbox, the marks job and every other job that goes to
// the server wait by this function and nothing else. Deviation noted in the task result: the table is api.md's (30 s,
// 2 min, 10 min, then hourly), the jitter shape is architecture's (0.8 to 1.2 of the step).

import type { ServerError } from '../server/error'

/** Back-off steps in ms, by attempt number from 0. The last step repeats. */
export const RETRY_BASE_MS: readonly number[] = [30000, 120000, 600000, 3600000]
export const RETRY_AFTER_DEFAULT_MS = 30000
export const RETRY_AFTER_CAP_MS = 3600000
const JITTER = 0.2

/**
 * The wait before try number `attempt + 1`. `rand` gives [0, 1). With a Retry-After, that many ms plus up to 20 percent
 * (a crowd told "2 seconds" does not return in one instant), never more than an hour.
 */
export function retryDelay(attempt: number, rand: () => number, retryAfterMs?: number, base: readonly number[] = RETRY_BASE_MS): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.min(RETRY_AFTER_CAP_MS, retryAfterMs * (1 + JITTER * rand()))
  }
  const i = Math.max(0, Math.min(Math.floor(attempt), base.length - 1))
  const step = base[i] ?? RETRY_AFTER_DEFAULT_MS
  return step * (1 - JITTER + 2 * JITTER * rand())
}

/** The wait after a failure, or null when the error is not one to retry by timer. */
export function delayFor(err: ServerError, attempt: number, rand: () => number, base: readonly number[] = RETRY_BASE_MS): number | null {
  if (!err.retryable) return null
  if (err.action === 'wait_retry_after') return retryDelay(attempt, rand, err.retryAfterMs ?? RETRY_AFTER_DEFAULT_MS, base)
  return retryDelay(attempt, rand, undefined, base)
}
