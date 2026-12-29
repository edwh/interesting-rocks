// What a person reads when a server call fails (ux.md S-24 "Server error codes"). One function, so no screen words an error
// itself and none can show the server's own message or a platform's ("Failed to fetch"): the code, the reason and the delay
// are the only inputs. An unmapped code gives error.unknown. Technical text belongs under "Show details", never here.
import { ServerError } from '@rocks/core/server'
import { hasText, t, tn } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'

/** The `invalid` reasons the app has plain words for in the Log a visit error line (ux.md). */
const LOG_REASONS = new Set(['move_too_small', 'move_too_far', 'part_not_allowed'])

function minutes(retryAfterS: number | undefined): number {
  return Math.max(1, Math.ceil((retryAfterS ?? 0) / 60))
}

function reasonWords(reason: string | undefined): string {
  const key = `report.reason.${reason ?? 'other'}`
  return hasText(key) ? t(key as TextKey) : t('report.reason.other')
}

/**
 * The words for an error. `error` is an api.md error code, one of the client's kinds ("timeout", "unreachable",
 * "not_configured", "server") or a thrown ServerError (then `reason` and the delay come from it unless given).
 */
export function errorText(error: unknown, reason?: string, retryAfterS?: number): string {
  let code: string | undefined
  if (error instanceof ServerError) {
    code = error.code ?? error.kind
    reason ??= error.reason
    retryAfterS ??= error.retryAfterMs === undefined ? undefined : error.retryAfterMs / 1000
  } else if (typeof error === 'string') {
    code = error
  }
  switch (code) {
    case 'bad_email':
      return t('signin.err.bad_email')
    case 'link_invalid':
      return t('signin.err.link_bad')
    case 'code_invalid':
      return t('delete.err_code')
    case 'invalid_token':
      return t('error.signed_out')
    case 'not_signed_in':
      return t('error.not_signed_in')
    case 'too_many_for_place':
      return t('log.err.too_many_for_place')
    case 'report_limit':
      return t('log.err.report_limit')
    case 'sync_full':
      return t('error.sync_full')
    case 'too_large':
      return t('error.too_large')
    case 'invalid':
      return reason !== undefined && LOG_REASONS.has(reason)
        ? t('log.err.invalid', { reason: reasonWords(reason) })
        : t('error.bad_input', { reason: reasonWords(reason) })
    case 'upgrade_required':
      return t('error.upgrade')
    case 'rate_limited': {
      const n = minutes(retryAfterS)
      return tn('error.rate', n, { n })
    }
    case 'mail_failed':
      return t('signin.err.mail')
    case 'busy':
      return t('error.busy')
    case 'internal':
    case 'server':
      return t('error.server')
    case 'timeout':
      return t('error.timeout')
    case 'unreachable':
      return t('error.unreachable')
    case 'not_configured':
      return t('error.noserver')
    default:
      return t('error.unknown')
  }
}

/** What the sign-in machine reports in its `error` state (core/src/auth/signin.ts errorCode). */
export interface SignInFailure {
  code: string
  /** Present when the address was sent to the server: a `bad_email` without it was refused here, before anything was sent. */
  email?: string
  retryAfterMs?: number
}

/** The line above the field on the sign-in screen (ux.md S-14 error table). `online` says which words a lost connection gets. */
export function signInErrorText(f: SignInFailure, o: { online?: boolean } = {}): string {
  switch (f.code) {
    case 'bad_email':
      return f.email === undefined ? t('signin.err.email') : t('signin.err.bad_email')
    case 'mail_failed':
      return t('signin.err.mail')
    case 'link_invalid':
    case 'link_used_or_expired':
      return t('signin.err.link_bad')
    case 'link_for_other_device':
      return t('signin.err.link_elsewhere')
    case 'not_configured':
      return t('signin.err.noserver')
    case 'unreachable':
    case 'timeout':
      return o.online === false ? t('signin.err.offline') : t('signin.err.unreachable')
    case 'rate_limited': {
      const n = minutes(f.retryAfterMs === undefined ? undefined : f.retryAfterMs / 1000)
      return tn('signin.err.rate', n, { n })
    }
    case 'upgrade_required':
    case 'invalid_token':
    case 'server':
    case 'too_large':
      return errorText(f.code)
    default:
      return t('signin.err.generic')
  }
}
