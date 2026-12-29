import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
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
import DeleteAccountPage from './DeleteAccountPage.vue'

let h: Harness
let app: TestApp
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const snap = (id: string) => ({ placeId: id, name: id, layer: 'rocks', lat5: 5100000, lon5: -100000 })

async function setup(o: { signIn?: boolean } = {}) {
  h = await harness()
  app = makeTestApp({ ...h.fake.services })
  const account = useAccountStore(app.pinia)
  account.attach(h.side)
  await h.side.start()
  await settle(h)
  await h.user.setVisited(snap('mine'), '2026-12-01', 'local', 5)
  await h.user.setWishlist(snap('want'), '2026-12-01', 6)
  if (o.signIn !== false) {
    await account.submit('me@example.org')
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
    h.fake.fakes.clock.advance(3000)
    await settle(h)
  }
  let killed = false
  h.handlers.push((r, path) => {
    if (path === '/v1/me/deletion') return json(200, { sent: true, expiresAt: '2026-12-09T12:00:00Z' })
    if (path === '/v1/me/delete') {
      if (JSON.parse(r.body!).code !== '123456') return json(400, { error: 'code_invalid', message: 'x' })
      killed = true
      return json(200, { deleted: true, removed: { reports: 0, syncRows: 2, devices: 1, suggestions: 0 } })
    }
    if (killed && path !== '/v1/devices') return json(401, { error: 'invalid_token', message: 'x' })
    return undefined
  })
  const w = mount(DeleteAccountPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
  wrappers.push(w)
  await flush()
  return { w, account, ui: useUiStore(app.pinia) }
}
async function flush(): Promise<void> {
  await settle(h)
  await flushPromises()
}
async function toCode(w: VueWrapper): Promise<void> {
  await w.get('[data-testid=delete-send]').trigger('click')
  await flush()
}

describe('DeleteAccountPage', () => {
  it('CT-DELETE-10 explanation, code, final dialog: deleting signs out at once, says so, keeps the lists unticked and leaves [REQ-14][REQ-09]', async () => {
    const { w, account, ui } = await setup()
    expect(w.get('[data-testid=delete-web]').text()).toBe(t('delete.web', { url: `${SERVER}account/delete` }))
    await toCode(w)
    expect(h.wire).toContain('POST /v1/me/deletion')
    expect(w.get('[data-testid=delete]').attributes('data-step')).toBe('code')
    expect(w.get('[data-testid=delete-sent]').text()).toBe(t('delete.code_sent', { email: 'me@example.org' }))
    await w.get('[data-testid=delete-code]').setValue('123456')
    await w.get('[data-testid=delete-confirm]').trigger('click')
    expect(ui.dialog).toMatchObject({ title: t('delete.final_title'), body: t('delete.final_body'), confirmLabel: t('delete.final_yes'), cancelLabel: t('delete.final_no'), destructive: true })
    ui.answerDialog('confirm')
    await flush()
    expect(account.signedIn).toBe(false)
    expect(ui.toasts.map((x) => x.text)).toEqual([t('delete.done')])
    expect(w.emitted('done')).toHaveLength(1)
    expect(await h.user.visitedIds()).toEqual(new Set(['mine']))
    expect(await h.user.wishlistIds()).toEqual(new Set(['want']))
  })

  it('CT-DELETE-11 with the box ticked the lists on this phone are cleared too [REQ-14][REQ-09]', async () => {
    const { w, ui } = await setup()
    await w.get('[data-testid=delete-clear]').setValue(true)
    await toCode(w)
    await w.get('[data-testid=delete-code]').setValue('123456')
    await w.get('[data-testid=delete-confirm]').trigger('click')
    ui.answerDialog('confirm')
    await flush()
    expect(await h.user.visitedIds()).toEqual(new Set())
    expect(await h.user.wishlistIds()).toEqual(new Set())
  })

  it('CT-DELETE-12 Keep my account changes nothing; a wrong code says so and the account stays [REQ-14]', async () => {
    const { w, ui, account } = await setup()
    await toCode(w)
    await w.get('[data-testid=delete-code]').setValue('123456')
    await w.get('[data-testid=delete-confirm]').trigger('click')
    ui.answerDialog('cancel')
    await flush()
    expect(h.wire).not.toContain('POST /v1/me/delete')
    await w.get('[data-testid=delete-code]').setValue('000000')
    await w.get('[data-testid=delete-confirm]').trigger('click')
    ui.answerDialog('confirm')
    await flush()
    expect(w.get('[data-testid=delete-error]').text()).toBe(t('delete.err_code'))
    expect(account.signedIn).toBe(true)
    expect(w.emitted('done')).toBeUndefined()
  })

  it('CT-DELETE-13 offline and too many codes each have their own words [REQ-14]', async () => {
    const { w } = await setup()
    useConnectivityStore(app.pinia).online = false
    h.handlers.unshift((_r, path) => {
      if (path === '/v1/me/deletion') throw new TransportError('unreachable', 'offline')
      return undefined
    })
    await toCode(w)
    expect(w.get('[data-testid=delete-error]').text()).toBe(t('delete.offline'))
    expect(w.get('[data-testid=delete]').attributes('data-step')).toBe('explain')
    h.handlers.shift()
    useConnectivityStore(app.pinia).online = true
    h.handlers.unshift((_r, path) => (path === '/v1/me/deletion' ? json(429, { error: 'rate_limited' }, { 'retry-after': '1800' }) : undefined))
    await toCode(w)
    expect(w.get('[data-testid=delete-error]').text()).toBe(t('delete.err_rate'))
  })

  it('CT-DELETE-14 reached signed out, it leaves for the account screen at once and sends nothing [REQ-14]', async () => {
    const { w } = await setup({ signIn: false })
    expect(w.emitted('done')).toHaveLength(1)
    expect(h.wire).not.toContain('POST /v1/me/deletion')
  })
})
