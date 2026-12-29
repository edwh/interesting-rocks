import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION } from '@rocks/core/photos'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION } from '@rocks/core/comments'
import { TransportError } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { harness, json, settle, SERVER } from '~/lib/account/testkit'
import type { Harness } from '~/lib/account/testkit'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useAccountStore } from '~/stores/account'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import AccountPage from './AccountPage.vue'

let h: Harness
let app: TestApp
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const DEVICES = [
  { id: 'd2', label: 'Pixel 6', platform: 'android', createdDay: '2026-10-02', lastSeenDay: '2026-11-20', current: false },
  { id: 'd1', label: 'Pixel 8', platform: 'android', createdDay: '2026-12-08', lastSeenDay: '2026-12-08', current: true },
]

/** The syncId of the account signed in, or a stand-in when nobody is. */
const me = (): string => h.side.account()?.syncId ?? 'nobody'

async function setup(o: { serverUrl?: string; signIn?: boolean; photos?: boolean; comments?: boolean; agreement?: unknown; commentAgreement?: unknown } = {}) {
  h = await harness({ serverUrl: o.serverUrl ?? SERVER, deps: { ...(o.photos ? { forcePhotos: true } : {}), ...(o.comments ? { forceComments: true } : {}) } })
  app = makeTestApp({ ...h.fake.services })
  const account = useAccountStore(app.pinia)
  account.attach(h.side)
  await h.side.start()
  await settle(h)
  if (o.signIn !== false && (o.serverUrl ?? SERVER) !== '') {
    await account.submit('me@example.org')
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
    h.fake.fakes.clock.advance(3000)
    await settle(h)
  }
  // An agreement is the account's that made it (review 4, A2): one given without an account is made the signed-in account's;
  // one that names an account (or says `account: undefined`, as 0.6.0 kept them) is kept as given.
  const own = (r: unknown): unknown => (r !== null && typeof r === 'object' && !('account' in r) ? { ...r, account: me() } : r)
  if (o.agreement !== undefined) await h.fake.services.prefs.set(AGREEMENT_PREF, own(o.agreement))
  if (o.commentAgreement !== undefined) await h.fake.services.prefs.set(COMMENT_AGREEMENT_PREF, own(o.commentAgreement))
  let devices = [...DEVICES]
  h.handlers.push((r, path) => {
    if (path === '/v1/me/devices') return json(200, { devices })
    const m = /^\/v1\/me\/devices\/(\w+)\/signout$/.exec(path)
    if (m && r.method === 'POST') {
      devices = devices.filter((d) => d.id !== m[1])
      return json(200, { ok: true })
    }
    return undefined
  })
  const w = mount(AccountPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
  wrappers.push(w)
  await flush()
  return { w, account, ui: useUiStore(app.pinia) }
}
async function flush(): Promise<void> {
  await settle(h)
  await flushPromises()
}

describe('AccountPage', () => {
  it('CT-ACCOUNT-10 signed in it reads the devices, this phone first, and signs another device out with a notice [REQ-07]', async () => {
    const { w, ui } = await setup()
    expect(w.get('[data-testid=account-email]').text()).toBe(t('account.signed_in_as', { email: 'me@example.org' }))
    const names = w.findAll('[data-testid=device-name]').map((x) => x.text())
    expect(names).toEqual([t('account.this_device'), 'Pixel 6'])
    await w.get('[data-testid=device-out]').trigger('click')
    await flush()
    expect(h.wire).toContain('POST /v1/me/devices/d2/signout')
    expect(ui.toasts.map((x) => x.text)).toEqual([t('account.device_out_done', { label: 'Pixel 6' })])
    expect(w.findAll('[data-testid=device-row]')).toHaveLength(1)
  })

  it('CT-ACCOUNT-11 devices that cannot be read say why in plain words [REQ-07]', async () => {
    const { w } = await setup()
    h.handlers.unshift((_r, path) => {
      if (path === '/v1/me/devices') throw new TransportError('unreachable', 'down')
      return undefined
    })
    w.unmount()
    wrappers = []
    const again = mount(AccountPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
    wrappers.push(again)
    await flush()
    expect(again.get('[data-testid=account-devices-error]').text()).toBe(t('error.unreachable'))
    expect(again.text()).not.toMatch(/down|Failed to fetch/)
  })

  it('CT-ACCOUNT-12 Download my data hands the file to the share sheet; offline or failing it says so [REQ-14]', async () => {
    const { w } = await setup()
    let answer: () => ReturnType<typeof json> = () => json(200, { format: 'interesting-rocks-export-1' })
    h.handlers.unshift((_r, path) => (path === '/v1/me/export' ? answer() : undefined))
    await w.get('[data-testid=account-download]').trigger('click')
    await flush()
    expect(h.fake.fakes.files.exported.map((x) => x.fileName)).toEqual(['interesting-rocks-data.json'])
    expect(w.find('[data-testid=account-download-error]').exists()).toBe(false)

    answer = () => json(500, { error: 'internal' })
    await w.get('[data-testid=account-download]').trigger('click')
    await flush()
    expect(w.get('[data-testid=account-download-error]').text()).toBe(t('account.download_failed'))

    useConnectivityStore(app.pinia).online = false
    answer = () => {
      throw new TransportError('unreachable', 'offline')
    }
    await w.get('[data-testid=account-download]').trigger('click')
    await flush()
    expect(w.get('[data-testid=account-download-error]').text()).toBe(t('account.download_offline'))
    expect(h.fake.fakes.files.exported).toHaveLength(1)
  })

  it('CT-ACCOUNT-13 Sign out asks once and keeps the phone\'s data; the page becomes the sign-in prompt [REQ-07][REQ-09]', async () => {
    const { w, ui, account } = await setup()
    await w.get('[data-testid=account-signout]').trigger('click')
    await flush() // queued removals are sent first (I-79)
    expect(ui.dialog?.title).toBe(t('signin.out_title'))
    ui.answerDialog('confirm')
    await flush()
    expect(account.signedIn).toBe(false)
    expect(ui.toasts.map((x) => x.text)).toEqual([t('signin.out_done')])
    expect(w.get('[data-testid=account-out-title]').text()).toBe(t('account.out_title'))
  })

  it('CT-ACCOUNT-14 signed out it offers Sign in and Delete goes to its own screen; neither reads the devices [REQ-07]', async () => {
    const { w } = await setup({ signIn: false })
    expect(h.wire).not.toContain('GET /v1/me/devices')
    await w.get('[data-testid=account-signin]').trigger('click')
    expect(w.emitted('signIn')).toHaveLength(1)
  })

  it('CT-ACCOUNT-15 Delete my account goes out to its own screen [REQ-14]', async () => {
    const { w } = await setup()
    await w.get('[data-testid=account-delete]').trigger('click')
    expect(w.emitted('delete')).toHaveLength(1)
  })

  it('CT-ACCOUNT-16 with no server address it says so and sends nothing [REQ-07]', async () => {
    const { w } = await setup({ serverUrl: '' })
    expect(w.get('[data-testid=account-noserver]').text()).toBe(t('signin.err.noserver'))
    expect(h.wire).toEqual([])
  })

  const AGREED = { version: PHOTO_AGREEMENT_VERSION, atMs: 1796727000000, name: 'Jo Bloggs' }

  it('CT-PHOTO-03 with photos on, Account shows the credit name; a new one is checked by the rule and used from now on [REQ-22]', async () => {
    const { w } = await setup({ photos: true, agreement: AGREED })
    expect(w.get('[data-testid=account-credit-name]').text()).toBe(t('account.credit_name', { name: 'Jo Bloggs' }))
    expect(w.text()).toContain(t('account.credit_hint'))
    await w.get('[data-testid=account-credit-change]').trigger('click')
    await w.get('[data-testid=account-credit-input]').setValue('jo@example.org')
    await w.get('[data-testid=account-credit-done]').trigger('click')
    await flush()
    expect(w.get('[data-testid=account-credit-bad]').text()).toBe(t('photo_agree.name_bad'))
    await w.get('[data-testid=account-credit-input]').setValue(' Jo O’Neill ')
    await w.get('[data-testid=account-credit-done]').trigger('click')
    await flush()
    expect(w.get('[data-testid=account-credit-name]').text()).toBe(t('account.credit_name', { name: 'Jo O’Neill' }))
    expect(await app.services.prefs.get(AGREEMENT_PREF, null)).toEqual({ ...AGREED, name: 'Jo O’Neill', account: me() })
  })

  it('CT-ACCOUNT-18 an agreement kept by another account on this phone, or by 0.6.0 with no account, shows no name in Account, and Change has nothing to write [REQ-22][REQ-14]', async () => {
    const other = await setup({ photos: true, comments: true, agreement: { ...AGREED, name: 'Ann Example', account: 'sync-someone-else' }, commentAgreement: { ...COMMENT_AGREED, name: 'Ann Example', account: 'sync-someone-else' } })
    expect(other.w.find('[data-testid=account-credit]').exists()).toBe(false)
    expect(other.w.text()).not.toContain('Ann Example')
    const old = await setup({ photos: true, agreement: { ...AGREED, account: undefined } })
    expect(old.w.find('[data-testid=account-credit]').exists()).toBe(false)
  })

  it('CT-PHOTO-03 with photos off (or never said by the server), Account is as before photos, an agreement kept or not [REQ-22]', async () => {
    const { w } = await setup({ agreement: AGREED })
    expect(w.find('[data-testid=account-credit]').exists()).toBe(false)
    expect(w.text()).not.toContain(t('account.credit_hint'))
    // on, but no agreement yet: nothing to show either
    const again = await setup({ photos: true })
    expect(again.w.find('[data-testid=account-credit]').exists()).toBe(false)
  })

  const COMMENT_AGREED = { version: COMMENT_AGREEMENT_VERSION, atMs: 1796727000000, name: 'Jo Bloggs' }

  it('CT-COMMENT-05 with only comments on, the name row shows the comment agreement\'s name, and a change is written to both agreements [REQ-22][REQ-13]', async () => {
    const { w } = await setup({ comments: true, commentAgreement: COMMENT_AGREED })
    expect(w.get('[data-testid=account-credit-name]').text()).toBe(t('account.credit_name', { name: 'Jo Bloggs' }))
    await w.get('[data-testid=account-credit-change]').trigger('click')
    expect((w.get('[data-testid=account-credit-input]').element as HTMLInputElement).value).toBe('Jo Bloggs')
    await w.get('[data-testid=account-credit-input]').setValue('Jo B.')
    await w.get('[data-testid=account-credit-done]').trigger('click')
    await flush()
    expect(w.get('[data-testid=account-credit-name]').text()).toBe(t('account.credit_name', { name: 'Jo B.' }))
    expect(await app.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ ...COMMENT_AGREED, name: 'Jo B.', account: me() })
    expect(await app.services.prefs.get(AGREEMENT_PREF, null)).toBeNull()

    // both agreements kept: the one name goes into both
    const both = await setup({ photos: true, comments: true, agreement: AGREED, commentAgreement: COMMENT_AGREED })
    await both.w.get('[data-testid=account-credit-change]').trigger('click')
    await both.w.get('[data-testid=account-credit-input]').setValue('Ada L.')
    await both.w.get('[data-testid=account-credit-done]').trigger('click')
    await flush()
    expect(await app.services.prefs.get(AGREEMENT_PREF, null)).toEqual({ ...AGREED, name: 'Ada L.', account: me() })
    expect(await app.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ ...COMMENT_AGREED, name: 'Ada L.', account: me() })
  })

  it('CT-COMMENT-05 with photos and comments off, no name row, whichever agreement is kept [REQ-22]', async () => {
    const { w } = await setup({ commentAgreement: COMMENT_AGREED })
    expect(w.find('[data-testid=account-credit]').exists()).toBe(false)
    const on = await setup({ comments: true })
    expect(on.w.find('[data-testid=account-credit]').exists()).toBe(false)
  })
})
