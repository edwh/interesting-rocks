// A server error in plain words (ux.md S-24): one function from the error's code, reason and retry time to a sentence. The raw
// code and the server's own message never reach a screen through it; a code it does not know gives `error.unknown`.
import { reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'

export interface ErrorLike {
  code?: string
  reason?: string
  /** ServerErrorKind: only `unreachable` and `timeout` are read here. */
  kind?: string
  retryAfterMs?: number
}

export function errorWords(e: ErrorLike): string {
  switch (e.code) {
    case 'too_many_for_place':
      return t('log.err.too_many_for_place')
    case 'report_limit':
      return t('log.err.report_limit')
    case 'invalid':
      return t('log.err.invalid', { reason: reasonWords(e.reason) })
    case 'invalid_token':
      return t('error.signed_out')
    case 'not_signed_in':
      return t('error.not_signed_in')
    case 'upgrade_required':
      return t('error.upgrade')
    case 'rate_limited': {
      const minutes = Math.max(1, Math.ceil((e.retryAfterMs ?? 0) / 60000))
      return minutes <= 1 ? t('error.rate_one') : t('error.rate_other', { n: minutes })
    }
    case 'busy':
      return t('error.busy')
    case 'internal':
    case 'mail_failed':
      return t('error.server')
    case 'sync_full':
      return t('error.sync_full')
    case 'too_large':
      return t('error.too_large')
    case undefined:
      break
    default:
      return t('error.unknown')
  }
  if (e.kind === 'unreachable') return t('error.unreachable')
  if (e.kind === 'timeout') return t('error.timeout')
  return t('error.unknown')
}
