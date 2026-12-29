// Decision I-79: while the server has a feature switched off its routes are not there, so DELETE answers 404 exactly as it
// does for an id the server does not hold. A removal answered 404 is therefore taken as done only once the server has just
// said the feature is on; otherwise the removal is kept and sent again when the feature is back.
import { ServerError } from './error'

/**
 * Asks `confirm` (a fresh read of E03's features) whether the feature is on. True: on, so a 404 means the item is not there.
 * False: off (or no way to ask), so the 404 proves nothing. A ServerError: the server could not be asked; the caller keeps
 * the removal and, when the error is worth retrying, hands it to the engine to time.
 */
export async function featureKnownOn(confirm: (() => Promise<boolean>) | undefined): Promise<boolean | ServerError> {
  if (confirm === undefined) return false
  try {
    return await confirm()
  } catch (e) {
    if (e instanceof ServerError) return e
    throw e
  }
}
