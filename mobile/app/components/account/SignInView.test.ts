import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import SignInView from './SignInView.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
function show(props: Record<string, unknown>) {
  const w = mount(SignInView, { props: { mode: 'form', ...props } })
  wrappers.push(w)
  return w
}
const field = (w: VueWrapper) => w.get('[data-testid=signin-email]').element as HTMLInputElement

describe('SignInView', () => {
  it('CT-SIGNIN-01 the form says no password, asks for the address in a labelled email field, and the send raises submit with what was typed [REQ-07]', async () => {
    const w = show({})
    expect(w.text()).toContain(t('signin.lede'))
    expect(w.get('label').text()).toBe(t('signin.email_label'))
    const input = field(w)
    expect(input.type).toBe('email')
    expect(input.getAttribute('inputmode')).toBe('email')
    expect(input.getAttribute('autocomplete')).toBe('email')
    expect(input.getAttribute('autocapitalize')).toBe('off')
    expect(input.placeholder).toBe(t('signin.email_placeholder'))
    expect(w.text()).toContain(t('signin.email_hint'))
    await w.get('[data-testid=signin-email]').setValue('me@example.org')
    await w.get('[data-testid=signin-send]').trigger('click')
    expect(w.emitted('submit')).toEqual([['me@example.org']])
    await w.get('[data-testid=signin-form]').trigger('submit')
    expect(w.emitted('submit')).toHaveLength(2)
    await w.get('[data-testid=signin-privacy]').trigger('click')
    expect(w.emitted('privacy')).toHaveLength(1)
  })

  it('CT-SIGNIN-02 while sending the field is disabled and the button says Sending… and cannot be pressed [REQ-07]', () => {
    const w = show({ busy: true, address: 'me@example.org' })
    expect(field(w).disabled).toBe(true)
    expect(field(w).value).toBe('me@example.org')
    const send = w.get('[data-testid=signin-send]')
    expect(send.text()).toBe(t('signin.sending'))
    expect(send.attributes('disabled')).toBeDefined()
  })

  it('CT-SIGNIN-03 an error is shown above the field as an alert tied to it, and what was typed is kept [REQ-07]', async () => {
    const w = show({ error: t('signin.err.offline'), address: 'keep@example.org' })
    const err = w.get('[data-testid=signin-error]')
    expect(err.text()).toBe(t('signin.err.offline'))
    expect(err.attributes('role')).toBe('alert')
    expect(field(w).value).toBe('keep@example.org')
    expect(field(w).getAttribute('aria-invalid')).toBe('true')
    expect(field(w).getAttribute('aria-describedby')).toBe(err.attributes('id'))
    expect(field(w).disabled).toBe(false)
  })

  it('CT-SIGNIN-04 an expired link says so above the field and the send button is still there [REQ-07]', () => {
    const w = show({ expired: true })
    expect(w.get('[data-testid=signin-expired]').text()).toBe(t('signin.expired'))
    expect(w.find('[data-testid=signin-send]').exists()).toBe(true)
  })

  it('CT-SIGNIN-05 waiting names the address, shows the countdown until Send again works, then Send again; Change email address is always there [REQ-07]', async () => {
    const w = show({ mode: 'waiting', email: 'a@example.com', againIn: 12 })
    expect(w.get('[data-testid=signin-waiting-body]').text()).toBe(t('signin.waiting_body', { email: 'a@example.com' }))
    expect(w.get('[data-testid=signin-waiting-status]').text()).toBe(t('signin.waiting_status'))
    const again = w.get('[data-testid=signin-again]')
    expect(again.text()).toBe(t('signin.again_in', { s: '12' }))
    expect(again.attributes('disabled')).toBeDefined()
    await w.setProps({ againIn: 0 })
    expect(w.get('[data-testid=signin-again]').text()).toBe(t('signin.again'))
    expect(w.get('[data-testid=signin-again]').attributes('disabled')).toBeUndefined()
    await w.get('[data-testid=signin-again]').trigger('click')
    expect(w.emitted('again')).toHaveLength(1)
    await w.setProps({ againSent: true })
    expect(w.get('[data-testid=signin-again-sent]').text()).toBe(t('signin.again_sent'))
    expect(w.get('[data-testid=signin-change]').text()).toBe(t('signin.change'))
    await w.get('[data-testid=signin-change]').trigger('click')
    expect(w.emitted('change')).toHaveLength(1)
    expect(w.text()).toContain(t('signin.change_note'))
  })

  it('CT-SIGNIN-06 signing in from a link shows Signing you in… and nothing to press [REQ-07]', () => {
    const w = show({ mode: 'signing' })
    expect(w.get('[data-testid=signin-signing]').text()).toBe(t('signin.signing'))
    expect(w.find('button').exists()).toBe(false)
  })

  it('CT-SIGNIN-07 signed in shows the address, the lists note, the waiting reports only when there are some, Done and Sign out [REQ-07][REQ-09]', async () => {
    const w = show({ mode: 'done', email: 'a@example.com' })
    expect(w.get('[data-testid=signin-done-title]').text()).toBe(t('signin.done_title'))
    expect(w.get('[data-testid=signin-done-body]').text()).toBe(t('signin.done_body', { email: 'a@example.com' }))
    expect(w.text()).toContain(t('signin.done_lists'))
    expect(w.find('[data-testid=signin-done-send]').exists()).toBe(false)
    await w.setProps({ waitingReports: 2 })
    expect(w.get('[data-testid=signin-done-send]').text()).toBe(t('signin.done_send'))
    await w.get('[data-testid=signin-done]').trigger('click')
    await w.get('[data-testid=signin-out]').trigger('click')
    expect(w.emitted('done')).toHaveLength(1)
    expect(w.emitted('signOut')).toHaveLength(1)
  })

  it('CT-SIGNIN-08 with no server address the screen shows only the plain line and a Back button [REQ-07]', async () => {
    const w = show({ mode: 'noserver' })
    expect(w.get('[data-testid=signin-noserver]').text()).toBe(t('signin.err.noserver'))
    expect(w.find('input').exists()).toBe(false)
    await w.get('[data-testid=signin-back]').trigger('click')
    expect(w.emitted('back')).toHaveLength(1)
  })

  it('CT-SIGNIN-09 no state ever says an account was found or not found [REQ-07]', () => {
    for (const props of [{}, { mode: 'waiting', email: 'a@example.com' }, { mode: 'done', email: 'a@example.com' }, { expired: true }, { error: t('signin.err.bad_email') }]) {
      expect(show(props).text()).not.toMatch(/account found|no account|not found|does not exist/i)
    }
  })
})
