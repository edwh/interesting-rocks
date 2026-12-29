import { describe, expect, it } from 'vitest'
import { API_ERROR_STATUS } from '@rocks/core/api'
import { t } from '@rocks/core/text'
import { errorText, signInErrorText } from './errors'
import { serverError } from './fake'

const RAW = /failed to fetch|undefined|\[object|bad_request|link_invalid|too_many_for_place|internal|mail_failed/i

describe('errorText', () => {
  it('AU-ACCOUNT-10 every code of api.md gives words from the catalogue, never the code, the server\'s message or a raw failure [REQ-07][REQ-08]', () => {
    for (const code of Object.keys(API_ERROR_STATUS)) {
      const text = errorText(code, undefined, undefined)
      expect(text, code).not.toBe('')
      expect(text, code).not.toMatch(RAW)
    }
    expect(errorText('some_future_code')).toBe(t('error.unknown'))
    expect(errorText(undefined)).toBe(t('error.unknown'))
  })

  it('AU-ACCOUNT-11 the codes ux.md names map to the words it names [REQ-07][REQ-14]', () => {
    expect(errorText('bad_email')).toBe(t('signin.err.bad_email'))
    expect(errorText('link_invalid')).toBe(t('signin.err.link_bad'))
    expect(errorText('code_invalid')).toBe(t('delete.err_code'))
    expect(errorText('invalid_token')).toBe(t('error.signed_out'))
    expect(errorText('not_signed_in')).toBe(t('error.not_signed_in'))
    expect(errorText('too_many_for_place')).toBe(t('log.err.too_many_for_place'))
    expect(errorText('report_limit')).toBe(t('log.err.report_limit'))
    expect(errorText('sync_full')).toBe(t('error.sync_full'))
    expect(errorText('too_large')).toBe(t('error.too_large'))
    expect(errorText('upgrade_required')).toBe(t('error.upgrade'))
    expect(errorText('mail_failed')).toBe(t('signin.err.mail'))
    expect(errorText('busy')).toBe(t('error.busy'))
    expect(errorText('internal')).toBe(t('error.server'))
    for (const bug of ['bad_request', 'forbidden', 'not_found', 'id_conflict', 'method_not_allowed', 'bad_content_type']) expect(errorText(bug), bug).toBe(t('error.unknown'))
  })

  it('AU-ACCOUNT-12 a rate limit reads in whole minutes rounded up, one minute being "a minute", and invalid says why in plain words [REQ-07]', () => {
    expect(errorText('rate_limited', undefined, 20)).toBe(t('error.rate_one'))
    expect(errorText('rate_limited', undefined, 60)).toBe(t('error.rate_one'))
    expect(errorText('rate_limited', undefined, 61)).toBe(t('error.rate_other', { n: 2 }))
    expect(errorText('rate_limited', undefined, 600)).toBe(t('error.rate_other', { n: 10 }))
    expect(errorText('rate_limited')).toBe(t('error.rate_one'))
    expect(errorText('invalid', 'move_too_far')).toBe(t('log.err.invalid', { reason: t('report.reason.move_too_far') }))
    expect(errorText('invalid', 'not_a_reason')).toBe(t('error.bad_input', { reason: t('report.reason.other') }))
    expect(errorText('invalid')).toBe(t('error.bad_input', { reason: t('report.reason.other') }))
  })

  it('AU-ACCOUNT-13 a thrown ServerError is worded by its code, else by what went wrong in getting there [REQ-07]', () => {
    expect(errorText(serverError(400, 'code_invalid'))).toBe(t('delete.err_code'))
    expect(errorText(serverError(429, 'rate_limited', { retryAfterMs: 125000 }))).toBe(t('error.rate_other', { n: 3 }))
    expect(errorText(serverError(409, 'sync_full'))).toBe(t('error.sync_full'))
    expect(errorText(new Error('Failed to fetch'))).toBe(t('error.unknown'))
    expect(errorText({ message: 'Failed to fetch' })).toBe(t('error.unknown'))
    expect(errorText('timeout')).toBe(t('error.timeout'))
    expect(errorText('unreachable')).toBe(t('error.unreachable'))
    expect(errorText('not_configured')).toBe(t('error.noserver'))
    expect(errorText('server')).toBe(t('error.server'))
  })
})

describe('signInErrorText', () => {
  it('AU-ACCOUNT-14 each sign-in error gets its own words: the address typed here, the server\'s refusal, the link, the connection [REQ-07]', () => {
    expect(signInErrorText({ code: 'bad_email' })).toBe(t('signin.err.email'))
    expect(signInErrorText({ code: 'bad_email', email: 'a@b.co' })).toBe(t('signin.err.bad_email'))
    expect(signInErrorText({ code: 'mail_failed', email: 'a@b.co' })).toBe(t('signin.err.mail'))
    expect(signInErrorText({ code: 'link_invalid' })).toBe(t('signin.err.link_bad'))
    expect(signInErrorText({ code: 'link_used_or_expired' })).toBe(t('signin.err.link_bad'))
    expect(signInErrorText({ code: 'link_for_other_device' })).toBe(t('signin.err.link_elsewhere'))
    expect(signInErrorText({ code: 'not_configured' })).toBe(t('signin.err.noserver'))
    expect(signInErrorText({ code: 'unreachable' }, { online: false })).toBe(t('signin.err.offline'))
    expect(signInErrorText({ code: 'timeout' }, { online: true })).toBe(t('signin.err.unreachable'))
    expect(signInErrorText({ code: 'rate_limited', retryAfterMs: 30000 })).toBe(t('signin.err.rate_one'))
    expect(signInErrorText({ code: 'rate_limited', retryAfterMs: 240000 })).toBe(t('signin.err.rate_other', { n: 4 }))
    expect(signInErrorText({ code: 'upgrade_required' })).toBe(t('error.upgrade'))
    expect(signInErrorText({ code: 'invalid_token' })).toBe(t('error.signed_out'))
    expect(signInErrorText({ code: 'server' })).toBe(t('error.server'))
    expect(signInErrorText({ code: 'something_new' })).toBe(t('signin.err.generic'))
  })
})
