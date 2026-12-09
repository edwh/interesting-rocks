import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import DeleteAccountView from './DeleteAccountView.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
function show(props: Record<string, unknown>) {
  const w = mount(DeleteAccountView, { props: { step: 'explain', email: 'a@example.com', webUrl: 'https://rocks.example.org/account/delete', ...props } })
  wrappers.push(w)
  return w
}

describe('DeleteAccountView', () => {
  it('CT-DELETE-01 the explanation says what goes and what stays, offers to clear the phone, and Send me a code [REQ-14]', async () => {
    const w = show({})
    expect(w.text()).toContain(t('delete.body'))
    expect(w.text()).toContain(t('delete.phone'))
    const box = w.get('[data-testid=delete-clear]')
    expect((box.element as HTMLInputElement).checked).toBe(false)
    expect(w.get('label[for]').text()).toBe(t('delete.clear_phone'))
    expect(w.get('[data-testid=delete-web]').text()).toBe(t('delete.web', { url: 'https://rocks.example.org/account/delete' }))
    await w.get('[data-testid=delete-send]').trigger('click')
    expect(w.emitted('sendCode')).toHaveLength(1)
    expect(w.get('[data-testid=delete-send]').text()).toBe(t('delete.send_code'))
    expect(w.find('[data-testid=delete-code]').exists()).toBe(false)
  })

  it('CT-DELETE-02 the code step names the address, takes the code in a one-time-code field, and the confirm carries the box [REQ-14]', async () => {
    const w = show({})
    await w.get('[data-testid=delete-clear]').setValue(true)
    await w.setProps({ step: 'code' })
    expect(w.get('[data-testid=delete-sent]').text()).toBe(t('delete.code_sent', { email: 'a@example.com' }))
    const code = w.get('[data-testid=delete-code]')
    expect(code.attributes('inputmode')).toBe('numeric')
    expect(code.attributes('autocomplete')).toBe('one-time-code')
    expect(w.text()).toContain(t('delete.code_label'))
    await code.setValue(' 123456 ')
    const confirm = w.get('[data-testid=delete-confirm]')
    expect(confirm.text()).toBe(t('delete.confirm'))
    expect(confirm.classes()).toContain('acct-btn-danger')
    await confirm.trigger('click')
    expect(w.emitted('confirm')).toEqual([[{ code: '123456', clearMarks: true }]])
    await w.get('[data-testid=delete-send]').trigger('click')
    expect(w.emitted('sendCode')).toHaveLength(1)
  })

  it('CT-DELETE-03 an empty code cannot be confirmed, and busy holds every button [REQ-14]', async () => {
    const w = show({ step: 'code' })
    expect(w.get('[data-testid=delete-confirm]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=delete-code]').setValue('123456')
    expect(w.get('[data-testid=delete-confirm]').attributes('disabled')).toBeUndefined()
    await w.setProps({ busy: true })
    expect(w.get('[data-testid=delete-confirm]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=delete-send]').attributes('disabled')).toBeDefined()
  })

  it('CT-DELETE-04 the offline, wrong-code and rate messages are shown as an alert [REQ-14]', () => {
    for (const msg of [t('delete.offline'), t('delete.err_code'), t('delete.err_rate')]) {
      const err = show({ step: 'code', error: msg }).get('[data-testid=delete-error]')
      expect(err.text()).toBe(msg)
      expect(err.attributes('role')).toBe('alert')
    }
  })
})
