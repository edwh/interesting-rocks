import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import AccountView from './AccountView.vue'

const devices = [
  { id: 'd1', label: 'Pixel 8', current: true, createdDay: '2026-12-08', lastSeenDay: '2026-12-09' },
  { id: 'd2', label: 'Pixel 6', current: false, createdDay: '2026-10-01', lastSeenDay: '2026-11-20' },
  { id: 'd3', label: null, current: false, createdDay: '2026-09-01', lastSeenDay: '2026-09-02' },
]

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
function show(props: Record<string, unknown>) {
  const w = mount(AccountView, { props: { configured: true, signedIn: true, email: 'a@example.com', devices, ...props } })
  wrappers.push(w)
  return w
}

describe('AccountView', () => {
  it('CT-ACCOUNT-01 signed in it names the address and lists this phone first, then the others with a sign-out button each [REQ-07]', async () => {
    const w = show({})
    expect(w.get('[data-testid=account-email]').text()).toBe(t('account.signed_in_as', { email: 'a@example.com' }))
    expect(w.text()).toContain(t('account.devices'))
    const rows = w.findAll('[data-testid=device-row]')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.get('[data-testid=device-name]').text()).toBe(t('account.this_device'))
    expect(rows[0]!.text()).toContain('Pixel 8')
    expect(rows[0]!.text()).toContain(t('account.device_in', { date: '8 Dec 2026' }))
    expect(rows[0]!.find('[data-testid=device-out]').exists()).toBe(false)
    expect(rows[1]!.get('[data-testid=device-name]').text()).toBe('Pixel 6')
    expect(rows[1]!.text()).toContain(t('account.device_used', { date: '20 Nov 2026' }))
    const out = rows[1]!.get('[data-testid=device-out]')
    expect(out.text()).toBe(t('signin.out'))
    expect(out.attributes('aria-label')).toBe(t('account.device_out', { label: 'Pixel 6' }))
    await out.trigger('click')
    expect(w.emitted('signOutDevice')).toEqual([[devices[1]]])
  })

  it('CT-ACCOUNT-19 release check of 0.7.2: "Signed in as" shows the whole address, which may break only after the @ or before a dot, never mid-word [REQ-07]', () => {
    const email = 'interesting.rocks.release.check.0712@example.invalid'
    const p = show({ email }).get('[data-testid=account-email]')
    expect(p.text()).toBe(t('account.signed_in_as', { email }))
    const address = p.get('.email')
    expect(address.findAll('.email-piece').map((s) => s.text())).toEqual(['interesting', '.rocks', '.release', '.check', '.0712@', 'example', '.invalid'])
    // a break is allowed between the pieces and nowhere else
    expect(address.findAll('wbr')).toHaveLength(6)
  })

  it('CT-ACCOUNT-02 a device that gave no model is an Unnamed device [REQ-07]', () => {
    const rows = show({}).findAll('[data-testid=device-row]')
    expect(rows[2]!.get('[data-testid=device-name]').text()).toBe(t('account.device_unnamed'))
    expect(rows[2]!.get('[data-testid=device-out]').attributes('aria-label')).toBe(t('account.device_out', { label: t('account.device_unnamed') }))
  })

  it('CT-ACCOUNT-03 download, sign out and delete are there with their hints; download shows Preparing while busy and its error [REQ-14]', async () => {
    const w = show({})
    expect(w.get('[data-testid=account-download]').text()).toBe(t('account.download'))
    expect(w.text()).toContain(t('account.download_hint'))
    expect(w.get('[data-testid=account-delete]').text()).toBe(t('account.delete'))
    expect(w.get('[data-testid=account-delete]').classes()).toContain('acct-btn-danger-quiet')
    expect(w.text()).toContain(t('account.delete_hint'))
    await w.get('[data-testid=account-download]').trigger('click')
    await w.get('[data-testid=account-signout]').trigger('click')
    await w.get('[data-testid=account-delete]').trigger('click')
    expect(w.emitted('download')).toHaveLength(1)
    expect(w.emitted('signOut')).toHaveLength(1)
    expect(w.emitted('delete')).toHaveLength(1)
    await w.setProps({ downloading: true })
    expect(w.get('[data-testid=account-download]').text()).toBe(t('account.download_busy'))
    expect(w.get('[data-testid=account-download]').attributes('disabled')).toBeDefined()
    await w.setProps({ downloading: false, downloadError: t('account.download_offline') })
    expect(w.get('[data-testid=account-download-error]').text()).toBe(t('account.download_offline'))
  })

  it('CT-ACCOUNT-03b the caption under Delete my account names the photos too, as the delete dialog does (true with photos off: there are then none) [REQ-14][REQ-22]', () => {
    const w = show({})
    expect(t('account.delete_hint')).toBe('Deletes your account, reports, photos and comments from our server.')
    expect(w.text()).toContain('Deletes your account, reports, photos and comments from our server.')
  })

  it('CT-ACCOUNT-04 the devices that could not be read say why, and the rest of the page still works [REQ-07]', () => {
    const w = show({ devices: null, devicesError: t('error.unreachable') })
    expect(w.get('[data-testid=account-devices-error]').text()).toBe(t('error.unreachable'))
    expect(w.find('[data-testid=device-row]').exists()).toBe(false)
    expect(w.find('[data-testid=account-download]').exists()).toBe(true)
  })

  it('CT-ACCOUNT-17 signed out it says marking places needs an account, never that a list needs none [REQ-09]', () => {
    const w = show({ signedIn: false, email: null, devices: null })
    expect(w.text()).toContain('To mark places or send reports, sign in with a free account.')
    expect(w.text()).not.toContain('keep a list')
  })

  it('CT-ACCOUNT-05 signed out it is a short sign-in prompt; with no server it says signing in is not switched on [REQ-07]', async () => {
    const w = show({ signedIn: false, email: null, devices: null })
    expect(w.get('[data-testid=account-out-title]').text()).toBe(t('account.out_title'))
    expect(w.text()).toContain(t('account.out_body'))
    expect(w.find('[data-testid=device-row]').exists()).toBe(false)
    expect(w.find('[data-testid=account-delete]').exists()).toBe(false)
    await w.get('[data-testid=account-signin]').trigger('click')
    expect(w.emitted('signIn')).toHaveLength(1)
    const none = show({ configured: false, signedIn: false, email: null, devices: null })
    expect(none.get('[data-testid=account-noserver]').text()).toBe(t('signin.err.noserver'))
    expect(none.find('[data-testid=account-signin]').exists()).toBe(false)
  })
})
