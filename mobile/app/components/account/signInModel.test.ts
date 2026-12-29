import { describe, expect, it } from 'vitest'
import { t, tn } from '@rocks/core/text'
import { AGAIN_AFTER_MS, signInView } from './signInModel'
import type { SignInViewInput } from './signInModel'

const acct = { email: 'a@example.com', createdDay: '2026-12-01', reviewer: false, syncId: 'abcdefgh' }
const base: SignInViewInput = { configured: true, state: { kind: 'idle' }, linking: false, resending: false, online: true, now: 0, typed: '' }
const view = (o: Partial<SignInViewInput>) => signInView({ ...base, ...o })

describe('signInView', () => {
  it('AU-SIGNIN-01 idle shows the empty form; with no server address only the plain line [REQ-07]', () => {
    expect(view({})).toMatchObject({ mode: 'form', busy: false, expired: false, error: null, address: '' })
    expect(view({ configured: false, state: { kind: 'done', account: acct } }).mode).toBe('noserver')
  })

  it('AU-SIGNIN-02 sending disables the form and keeps the address; a sign-in link being approved says Signing you in… [REQ-07]', () => {
    expect(view({ state: { kind: 'sending', email: 'me@example.org' } })).toMatchObject({ mode: 'form', busy: true, address: 'me@example.org' })
    expect(view({ state: { kind: 'sending', email: '' }, linking: true }).mode).toBe('signing')
    expect(view({ state: { kind: 'idle' }, linking: true }).mode).toBe('signing')
  })

  it('AU-SIGNIN-03 waiting names the address and counts down 30 seconds before Send again works [REQ-07]', () => {
    const waiting = { kind: 'waiting' as const, email: 'me@example.org', request: 'r', expiresAt: '', startedAt: 1000 }
    expect(AGAIN_AFTER_MS).toBe(30000)
    expect(view({ state: waiting, now: 1000 })).toMatchObject({ mode: 'waiting', email: 'me@example.org', againIn: 30 })
    expect(view({ state: waiting, now: 1001 }).againIn).toBe(30)
    expect(view({ state: waiting, now: 29000 }).againIn).toBe(2)
    expect(view({ state: waiting, now: 31000 }).againIn).toBe(0)
    expect(view({ state: waiting, now: 99000 }).againIn).toBe(0)
  })

  it('AU-SIGNIN-04 sending the link again stays on the waiting screen with Send again held, not a flash of the form [REQ-07]', () => {
    const v = view({ state: { kind: 'sending', email: 'me@example.org' }, resending: true })
    expect(v).toMatchObject({ mode: 'waiting', email: 'me@example.org' })
    expect(v.againIn).toBeGreaterThan(0)
  })

  it('AU-SIGNIN-05 expired shows the form with the expiry line and the address kept [REQ-07]', () => {
    expect(view({ state: { kind: 'expired', email: 'me@example.org' } })).toMatchObject({ mode: 'form', expired: true, error: null, address: 'me@example.org' })
  })

  it('AU-SIGNIN-06 every error is shown in its own words, and what was typed is kept [REQ-07]', () => {
    const err = (code: string, extra: Record<string, unknown> = {}, online = true) => view({ state: { kind: 'error', code, ...extra }, online, typed: 'typed@x' })
    expect(err('bad_email').error).toBe(t('signin.err.email'))
    expect(err('bad_email').address).toBe('typed@x')
    expect(err('bad_email', { email: 'x@y.z' }).error).toBe(t('signin.err.bad_email'))
    expect(err('bad_email', { email: 'x@y.z' }).address).toBe('x@y.z')
    expect(err('unreachable', {}, false).error).toBe(t('signin.err.offline'))
    expect(err('unreachable').error).toBe(t('signin.err.unreachable'))
    expect(err('timeout').error).toBe(t('signin.err.unreachable'))
    expect(err('rate_limited', { retryAfterMs: 60000 }).error).toBe(tn('signin.err.rate', 1, { n: 1 }))
    expect(err('rate_limited', { retryAfterMs: 300000 }).error).toBe(tn('signin.err.rate', 5, { n: 5 }))
    expect(err('mail_failed').error).toBe(t('signin.err.mail'))
    expect(err('link_used_or_expired').error).toBe(t('signin.err.link_bad'))
    expect(err('link_for_other_device').error).toBe(t('signin.err.link_elsewhere'))
    expect(err('something_new').error).toBe(t('signin.err.generic'))
  })

  it('AU-SIGNIN-07 signed in shows the done screen with the address [REQ-07]', () => {
    expect(view({ state: { kind: 'done', account: acct } })).toMatchObject({ mode: 'done', email: 'a@example.com', error: null })
  })

  it('AU-SIGNIN-08 a link refused while signed in is said on the done screen, which stays; the waiting screen has the code [REQ-07]', () => {
    const done = { kind: 'done' as const, account: acct }
    expect(view({ state: done, linking: true }).mode).toBe('signing')
    expect(view({ state: done, linkProblem: 'link_for_other_device' })).toMatchObject({ mode: 'done', email: 'a@example.com', error: t('signin.err.link_elsewhere') })
    const waiting = { kind: 'waiting' as const, email: 'me@example.org', request: 'r', expiresAt: '', startedAt: 0 }
    expect(view({ state: { ...waiting, code: '0482' } }).code).toBe('0482')
    expect(view({ state: waiting }).code).toBe('')
  })
})
