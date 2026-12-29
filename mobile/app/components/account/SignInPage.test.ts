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
import SignInPage from './SignInPage.vue'

let h: Harness
let app: TestApp
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

/** A real account side over the fake sign-in server, sharing one set of services (and so one clock) with the stores. */
async function setup(o: { serverUrl?: string; attach?: boolean } = {}) {
  h = await harness({ serverUrl: o.serverUrl ?? SERVER })
  app = makeTestApp({ ...h.fake.services })
  const account = useAccountStore(app.pinia)
  if (o.attach !== false) {
    account.attach(h.side)
    await h.side.start()
    await settle(h)
  }
  const w = mount(SignInPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
  wrappers.push(w)
  return { w, account }
}
const clock = () => h.fake.fakes.clock
async function flush(): Promise<void> {
  await settle(h)
  await flushPromises()
}
const openElsewhere = () => h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
async function ask(w: VueWrapper, address: string): Promise<void> {
  await w.get('[data-testid=signin-email]').setValue(address)
  await w.get('[data-testid=signin-send]').trigger('click')
  await flush()
}

describe('SignInPage', () => {
  it('CT-SIGNIN-10 the whole flow: ask, wait with the 30-second hold, send again, the link opened on another phone signs this one in, Done leaves [REQ-07]', async () => {
    const { w, account } = await setup()
    const answered = account.waitForSignInScreen()
    await ask(w, 'me@example.org')
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('waiting')
    expect(w.get('[data-testid=signin-waiting-body]').text()).toBe(t('signin.waiting_body', { email: 'me@example.org' }))
    expect(w.get('[data-testid=signin-again]').text()).toBe(t('signin.again_in', { s: '30' }))
    clock().advance(10000)
    await flush()
    expect(w.get('[data-testid=signin-again]').text()).toBe(t('signin.again_in', { s: '20' }))
    expect(w.get('[data-testid=signin-again]').attributes('disabled')).toBeDefined()
    clock().advance(20000)
    await flush()
    expect(w.get('[data-testid=signin-again]').text()).toBe(t('signin.again'))
    await w.get('[data-testid=signin-again]').trigger('click')
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('waiting')
    expect(w.get('[data-testid=signin-again-sent]').text()).toBe(t('signin.again_sent'))
    expect(h.wire.filter((x) => x === 'POST /v1/auth/start')).toHaveLength(2)

    await openElsewhere()
    clock().advance(3000)
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('done')
    expect(w.get('[data-testid=signin-done-body]').text()).toBe(t('signin.done_body', { email: 'me@example.org' }))
    expect(w.find('[data-testid=signin-done-send]').exists()).toBe(false)
    await w.get('[data-testid=signin-done]').trigger('click')
    expect(w.emitted('leave')).toHaveLength(1)
    w.unmount()
    wrappers = []
    expect(await answered).toBe(true)
  })

  it('CT-SIGNIN-11 Change email address goes back to the field with the address in it, and a wait it stopped never comes back [REQ-07]', async () => {
    const { w } = await setup()
    await ask(w, 'first@example.org')
    await w.get('[data-testid=signin-change]').trigger('click')
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('form')
    expect((w.get('[data-testid=signin-email]').element as HTMLInputElement).value).toBe('first@example.org')
    clock().advance(60000)
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('form')
    expect(h.wire.filter((x) => x.startsWith('GET /v1/auth/poll'))).toEqual([])
  })

  it('CT-SIGNIN-12 an address the phone refuses sends nothing and keeps what was typed; one the server refuses says so [REQ-07]', async () => {
    const { w } = await setup()
    const before = h.wire.length
    await ask(w, 'not an address')
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.email'))
    expect((w.get('[data-testid=signin-email]').element as HTMLInputElement).value).toBe('not an address')
    expect(h.wire.length).toBe(before)
    h.handlers.push((_r, path) => (path === '/v1/auth/start' ? json(400, { error: 'bad_email' }) : undefined))
    await ask(w, 'me@example.org')
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.bad_email'))
  })

  it('CT-SIGNIN-13 offline says a connection is needed and keeps the typed address; a rate limit says how long to wait [REQ-07]', async () => {
    const { w } = await setup()
    useConnectivityStore(app.pinia).online = false
    h.handlers.push((_r, path) => {
      if (path === '/v1/auth/start') throw new TransportError('unreachable', 'offline')
      return undefined
    })
    await ask(w, 'me@example.org')
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.offline'))
    expect((w.get('[data-testid=signin-email]').element as HTMLInputElement).value).toBe('me@example.org')
    h.handlers.length = 0
    useConnectivityStore(app.pinia).online = true
    h.handlers.push((_r, path) => (path === '/v1/auth/start' ? json(429, { error: 'rate_limited' }, { 'retry-after': '240' }) : undefined))
    await ask(w, 'me@example.org')
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.rate_other', { n: 4 }))
  })

  it('CT-SIGNIN-14 a sign-in link opened in the app shows Signing you in…, then signed in; a used link says so [REQ-07]', async () => {
    const { w, account } = await setup()
    await ask(w, 'me@example.org')
    const link = h.auth.linkIn()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    h.handlers.push(async (_r, path) => {
      if (path === '/v1/auth/approve') await gate
      return undefined
    })
    const opening = account.openLink(link)
    await flushPromises()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('signing')
    expect(w.get('[data-testid=signin-signing]').text()).toBe(t('signin.signing'))
    release()
    await opening
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('done')

    await account.signOut()
    await flush()
    await account.openLink(link)
    await flush()
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.link_bad'))
  })

  it("CT-SIGNIN-17 the waiting screen shows the code to type elsewhere, the same after Send again; a stranger's link opened while signed in is explained and changes nothing [REQ-07]", async () => {
    const { w, account } = await setup()
    await ask(w, 'me@example.org')
    const code = h.auth.codeOf(h.auth.linkIn())
    expect(w.get('[data-testid=signin-code]').text()).toBe(code)
    clock().advance(31000)
    await flush()
    await w.get('[data-testid=signin-again]').trigger('click')
    await flush()
    expect(w.get('[data-testid=signin-code]').text()).toBe(code)
    await account.openLink(h.auth.linkIn())
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('done')

    const stranger = h.auth.addDevice()
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/start`, headers: { authorization: `Bearer ${stranger.token}` }, body: JSON.stringify({ email: 'me@example.org' }), timeoutMs: 1000 })
    expect(await account.openLink(h.auth.linkIn())).toBe(true)
    await flush()
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('done')
    expect(w.get('[data-testid=signin-error]').text()).toBe(t('signin.err.link_elsewhere'))
    expect(account.signedIn).toBe(true)
    expect(h.auth.accountOf(stranger.token)).toBeNull()
    w.unmount()
    expect(account.linkProblem).toBeNull()
  })

  it('CT-SIGNIN-15 Sign out asks once, keeps everything on the phone and says Signed out; Stay signed in changes nothing [REQ-07][REQ-09]', async () => {
    const { w, account } = await setup()
    await ask(w, 'me@example.org')
    await openElsewhere()
    clock().advance(3000)
    await flush()
    const ui = useUiStore(app.pinia)
    await w.get('[data-testid=signin-out]').trigger('click')
    await flush() // queued removals are sent first (I-79)
    expect(ui.dialog).toMatchObject({ title: t('signin.out_title'), body: t('signin.out_body'), confirmLabel: t('signin.out_yes'), cancelLabel: t('signin.out_no') })
    ui.answerDialog('cancel')
    await flush()
    expect(account.signedIn).toBe(true)
    await w.get('[data-testid=signin-out]').trigger('click')
    await flush()
    ui.answerDialog('confirm')
    await flush()
    expect(account.signedIn).toBe(false)
    expect(ui.toasts.map((x) => x.text)).toEqual([t('signin.out_done')])
    expect(w.get('[data-testid=signin]').attributes('data-mode')).toBe('form')
  })

  it('CT-SIGNIN-16 with no server address it shows only the plain line, and its Back leaves [REQ-07]', async () => {
    const { w } = await setup({ serverUrl: '' })
    expect(w.get('[data-testid=signin-noserver]').text()).toBe(t('signin.err.noserver'))
    await w.get('[data-testid=signin-back]').trigger('click')
    expect(w.emitted('leave')).toHaveLength(1)
  })

  it('CT-SIGNIN-18 opening the privacy notice from the screen does not answer a waiting requireSignIn; leaving the screen does [REQ-07]', async () => {
    const { w, account } = await setup()
    let answer: boolean | null = null
    void account.waitForSignInScreen().then((ok) => (answer = ok))
    await w.get('[data-testid=signin-privacy]').trigger('click')
    expect(w.emitted('privacy')).toHaveLength(1)
    w.unmount()
    await flushPromises()
    expect(answer).toBeNull()
    const back = mount(SignInPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
    back.unmount()
    wrappers = []
    await flushPromises()
    expect(answer).toBe(false)
  })

  it('CT-SIGNIN-17 the link expiring after 15 minutes shows the expiry line above the field [REQ-07]', async () => {
    const { w } = await setup()
    await ask(w, 'me@example.org')
    for (let i = 0; i < 301; i++) {
      clock().advance(3000)
      await settle(h)
    }
    await flushPromises()
    expect(w.get('[data-testid=signin-expired]').text()).toBe(t('signin.expired'))
  })
})
