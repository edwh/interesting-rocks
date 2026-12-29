import { beforeEach, describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import { testConfig } from '~/lib/adapters/fakes'
import { harness, json, settle, SERVER, TransportError } from '~/lib/account/testkit'
import type { Harness } from '~/lib/account/testkit'
import { createFakeAccountAccess } from '~/lib/account/fake'
import { createAccountAccess } from '~/lib/account/createAccess'
import { makeTestApp } from '~/lib/storeTestkit'
import { useAccountStore } from './account'
import { useSyncStore } from './sync'
import { useUiStore } from './ui'

let h: Harness

async function app(serverUrl = SERVER) {
  const test = makeTestApp({ config: testConfig({ serverUrl }) })
  h = await harness({ serverUrl, registry: useSyncStore().registry })
  const account = useAccountStore()
  return { account, ui: useUiStore(), test }
}

const openElsewhere = (link: string) => h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link, code: h.auth.codeOf(link) }), timeoutMs: 1000 })

describe('account store', () => {
  it('AU-ACCOUNT-50 with no server it says so, takes no action that sends anything, and the access it gives is quiet [REQ-07]', async () => {
    const { account } = await app('')
    expect(account.configured).toBe(false)
    expect(account.signedIn).toBe(false)
    const sync = useSyncStore()
    const access = createAccountAccess({ account, sync, router: { push: async () => undefined } })
    expect(access.configured.value).toBe(false)
    expect(access.api).toBeNull()
    expect(await access.requireSignIn('report')).toBe(false)
  })

  it('AU-ACCOUNT-51 the machine\'s states and the account follow into the store: waiting, then signed in with the address [REQ-07]', async () => {
    const { account } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    expect(account.ready).toBe(true)
    expect(account.state.kind).toBe('idle')
    await account.submit('Me@Example.org')
    expect(account.state).toMatchObject({ kind: 'waiting', email: 'me@example.org' })
    await openElsewhere(h.auth.linkIn())
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    expect(account.state.kind).toBe('done')
    expect(account.signedIn).toBe(true)
    expect(account.email).toBe('me@example.org')
  })

  it('AU-ACCOUNT-63 a sign-in link opened in the app says whether the server answered it: yes when it signed in, yes when the link was no good, no when the server could not be reached [REQ-07]', async () => {
    const { account } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    await account.submit('me@example.org')
    const link = h.auth.linkIn()
    // no connection: nothing was answered, and the link is still good
    h.auth.setDown(new TransportError('unreachable', 'no route'))
    expect(await account.openLink(link)).toBe(false)
    expect(account.signedIn).toBe(false)
    h.auth.setDown(null)
    expect(await account.openLink(link)).toBe(true)
    expect(account.signedIn).toBe(true)
    expect(account.linking).toBe(false)
    // the same link again: the server says it is spent, which is an answer; the person stays signed in
    expect(await account.openLink(link)).toBe(true)
    expect(account.signedIn).toBe(true)
  })

  it('AU-ACCOUNT-52 a stale sign-in wait never reports over a newer one [REQ-07]', async () => {
    const { account } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    let release!: (r: ReturnType<typeof json>) => void
    const gate = new Promise<ReturnType<typeof json>>((resolve) => (release = resolve))
    let first = true
    h.handlers.push((_r, path) => {
      if (path.startsWith('/v1/auth/poll/') && first) {
        first = false
        return gate
      }
      return undefined
    })
    await account.submit('first@example.com')
    h.fake.fakes.clock.advance(3000) // the first wait's poll is now in flight
    await account.stopWaiting()
    await account.submit('second@example.org')
    release(json(200, { status: 'approved', account: { email: 'first@example.com', createdDay: '2026-12-01', reviewer: false, syncId: 'zzzzzzzz' } }))
    await settle(h)
    expect(account.state).toMatchObject({ kind: 'waiting', email: 'second@example.org' })
    expect(account.signedIn).toBe(false)
  })

  it('AU-ACCOUNT-53 an action taken before stage B waits for it, then goes ahead [REQ-07]', async () => {
    const { account } = await app()
    const pending = account.submit('me@example.org')
    expect(account.ready).toBe(false)
    account.attach(h.side)
    await h.side.start()
    await pending
    expect(account.state.kind).toBe('waiting')
  })

  it('AU-ACCOUNT-54 being signed out by something else shows the notice; signing out yourself, or deleting, does not [REQ-07]', async () => {
    const { account, ui } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    await account.submit('me@example.org')
    await openElsewhere(h.auth.linkIn())
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    expect(account.signedIn).toBe(true)

    // another phone signs this one out, and the app finds out on its return to the front
    const token = (await h.side.device.token())!
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/signout`, headers: { authorization: `Bearer ${token}` }, timeoutMs: 1000 })
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    expect(account.signedIn).toBe(false)
    expect(ui.toasts.map((x) => x.text)).toEqual([t('error.signed_out')])

    // signed in again, then out by the person's own choice: no notice
    ui.dismissToast(ui.toasts[0]!.id)
    await account.submit('me@example.org')
    await openElsewhere(h.auth.linkIn())
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    await account.signOut()
    expect(account.signedIn).toBe(false)
    expect(ui.toasts).toEqual([])
  })

  it('AU-ACCOUNT-55 deleting the account goes through the store, signs out without the notice, and clears the marks only when asked [REQ-14]', async () => {
    const { account, ui } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    await h.user.setVisited({ placeId: 'p', name: 'p', layer: 'rocks', lat5: 1, lon5: 2 }, '2026-12-01', 'local', 5)
    await account.submit('me@example.org')
    await openElsewhere(h.auth.linkIn())
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    h.handlers.push((_r, path) => (path === '/v1/me/delete' ? json(200, { deleted: true, removed: { reports: 0, syncRows: 1, devices: 1, suggestions: 0 } }) : undefined))
    await account.deleteAccount('123456', { clearMarks: true })
    expect(account.signedIn).toBe(false)
    expect(ui.toasts).toEqual([])
    expect(await h.user.visitedIds()).toEqual(new Set())
  })

  it('AU-ACCOUNT-56 requireSignIn opens the sign-in screen and answers when it is left: true if signed in, false if not [REQ-07]', async () => {
    const { account } = await app()
    account.attach(h.side)
    await h.side.start()
    await settle(h)
    const pushed: unknown[] = []
    const access = createAccountAccess({ account, sync: useSyncStore(), router: { push: async (to) => void pushed.push(to) } })
    const first = access.requireSignIn('report')
    await Promise.resolve()
    expect(pushed).toEqual([{ path: '/signin', query: { for: 'report' } }])
    account.settleSignInRequests()
    expect(await first).toBe(false)

    const second = access.requireSignIn('reports')
    await account.submit('me@example.org')
    await openElsewhere(h.auth.linkIn())
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    account.settleSignInRequests()
    expect(await second).toBe(true)
    expect(await access.requireSignIn('again')).toBe(true)
    expect(pushed).toHaveLength(2)
  })
})

describe('sync store', () => {
  it('AU-ACCOUNT-57 it follows the engine\'s state, and a job registered by a screen runs when the engine does [REQ-08]', async () => {
    await app()
    const sync = useSyncStore()
    const runs: string[] = []
    const off = sync.register({ name: 'later', needsNetwork: false, needsSignIn: false, run: async (c) => void runs.push(c.reason) })
    const { account } = { account: useAccountStore() }
    account.attach(h.side)
    sync.attach(h.side.engine)
    await h.side.start()
    await settle(h)
    expect(runs).toEqual(['start'])
    expect(sync.status.lastRunAt).not.toBeNull()
    expect(sync.status.jobs.later).toMatchObject({ state: 'ok' })
    expect(sync.needsSignIn).toBe(false)
    off()
  })

  it('AU-ACCOUNT-58 the fake access of the fixed point has the same shape as the real one [REQ-07]', async () => {
    const { account } = await app()
    const real = createAccountAccess({ account, sync: useSyncStore(), router: { push: async () => undefined } })
    const fake = createFakeAccountAccess()
    expect(Object.keys(real).sort()).toEqual(Object.keys(fake).filter((k) => !['signInRequests', 'signInResult', 'signedInAs', 'jobs', 'triggers', 'setSyncStatus'].includes(k)).sort())
    expect(Object.keys(real.sync).sort()).toEqual(Object.keys(fake.sync).sort())
  })
})
