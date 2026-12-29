// S-14 Sign in (ux.md): which screen of SignInView the sign-in machine's state gives, and its values. Pure, so every
// state of the table is tested without a store; SignInPage.vue feeds it the store, the clock and what was typed.
import type { SignInState } from '@rocks/core/auth'
import { signInErrorText } from '~/lib/account/errors'
import type { SignInMode } from './SignInView.vue'

/** "Send the link again" works this long after the link was sent (ux.md S-14 state table: `again` after 30 s). */
export const AGAIN_AFTER_MS = 30000

export interface SignInViewInput {
  configured: boolean
  state: SignInState
  /** A sign-in link opened in this app is being approved. */
  linking: boolean
  /** "Send the link again" was pressed and that send has not finished. */
  resending: boolean
  online: boolean
  now: number
  /** What is in the field now, kept across a refusal made on the phone. */
  typed: string
  /** Why a link opened while this phone was already signed in did nothing (a LinkOutcome); null when none was. */
  linkProblem?: string | null
}

export interface SignInViewProps {
  mode: SignInMode
  busy: boolean
  expired: boolean
  error: string | null
  address: string
  email: string
  /** What to type where a link opened away from this phone asks for it; '' when the server gave none. */
  code: string
  againIn: number
}

export function signInView(i: SignInViewInput): SignInViewProps {
  const out: SignInViewProps = { mode: 'form', busy: false, expired: false, error: null, address: i.typed, email: '', code: '', againIn: 0 }
  if (!i.configured) return { ...out, mode: 'noserver' }
  const s = i.state
  if (i.linking) return { ...out, mode: 'signing' }
  switch (s.kind) {
    case 'idle':
      return out
    case 'sending':
      if (i.resending) return { ...out, mode: 'waiting', email: s.email, againIn: Math.ceil(AGAIN_AFTER_MS / 1000) }
      return { ...out, busy: true, address: s.email }
    case 'waiting':
      return { ...out, mode: 'waiting', email: s.email, code: s.code ?? '', againIn: Math.max(0, Math.ceil((s.startedAt + AGAIN_AFTER_MS - i.now) / 1000)) }
    case 'expired':
      return { ...out, expired: true, address: s.email }
    case 'error':
      return {
        ...out,
        error: signInErrorText({ code: s.code, ...(s.email !== undefined ? { email: s.email } : {}), ...(s.retryAfterMs !== undefined ? { retryAfterMs: s.retryAfterMs } : {}) }, { online: i.online }),
        address: s.email !== undefined && s.email !== '' ? s.email : i.typed,
      }
    case 'done':
      return { ...out, mode: 'done', email: s.account.email, error: i.linkProblem ? signInErrorText({ code: i.linkProblem }, { online: i.online }) : null }
  }
}
