import { describe, expect, it } from 'vitest'
import type { AccountInfo } from '../api/types'
import { FakeClock } from '../ports/fakes'
import { TransportError, type HttpPort, type HttpRequest, type HttpResponse } from '../ports/http'
import { createServerApi } from '../server/api'
import { ServerClient } from '../server/client'
import { QuietLog } from '../sync/engine.testkit'
import { FakeAuthServer } from './authServer.testkit'
import { MemoryAccountStore } from './session'
import { DEFAULT_SIGNIN_DELAYS, SignInMachine, type SignInState } from './signin'

const START = 1796724900000

/** Wraps the fake server so a test can hold a poll and answer it later with whatever it likes. */
class GatedHttp implements HttpPort {
  private holds: { match: string; answer: Promise<HttpResponse | null>; open: (r: HttpResponse | null) => void }[] = []
  readonly inner: FakeAuthServer
  constructor(inner: FakeAuthServer) {
    this.inner = inner
  }
  /** Hold the next request whose path contains `match`; release(r) answers it with r, release(null) lets it reach the server. */
  hold(match: string): (r: HttpResponse | null) => void {
    let open!: (r: HttpResponse | null) => void
    const answer = new Promise<HttpResponse | null>((res) => (open = res))
    this.holds.push({ match, answer, open })
    return open
  }
  async request(r: HttpRequest): Promise<HttpResponse> {
    const i = this.holds.findIndex((h) => r.url.includes(h.match))
    if (i >= 0) {
      const [h] = this.holds.splice(i, 1)
      const forced = await h!.answer
      if (forced) return forced
    }
    return this.inner.request(r)
  }
}

async function flush(n = 30): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function make(o: { delays?: Partial<typeof DEFAULT_SIGNIN_DELAYS>; store?: MemoryAccountStore; ensureDevice?: () => Promise<void> } = {}) {
  const clock = new FakeClock({ nowMs: START })
  const server = new FakeAuthServer(clock)
  const device = server.addDevice()
  const other = server.addDevice()
  const http = new GatedHttp(server)
  const client = new ServerClient({ http, clock, baseUrl: () => 'https://rocks.example.org', token: async () => device.token, appVersion: '1.0.0', platform: 'android' })
  const store = o.store ?? new MemoryAccountStore()
  const log = new QuietLog()
  const changes: { prev: AccountInfo | null; next: AccountInfo | null; switched: boolean }[] = []
  const machine = new SignInMachine({
    api: createServerApi(client),
    clock,
    store,
    log,
    delays: { ...DEFAULT_SIGNIN_DELAYS, ...o.delays },
    ...(o.ensureDevice ? { ensureDevice: o.ensureDevice } : {}),
  })
  machine.onAccountChange((prev, next, switched) => changes.push({ prev, next, switched }))
  const states: SignInState['kind'][] = []
  machine.subscribe((s) => states.push(s.kind))
  const advance = async (ms: number, step = 1000): Promise<void> => {
    for (let t = 0; t < ms; t += step) {
      await flush()
      clock.advance(Math.min(step, ms - t))
    }
    await flush()
  }
  /** "Open the link in a browser" and type the code this phone shows: no bearer. */
  const approveInBrowser = (link: string) =>
    server.request({ method: 'POST', url: 'https://rocks.example.org/v1/auth/approve', headers: {}, body: JSON.stringify({ link, code: server.codeOf(link) }), timeoutMs: 1000 })
  return { clock, server, device, other, http, client, store, log, machine, changes, states, advance, approveInBrowser }
}
type H = ReturnType<typeof make>

async function startWaiting(h: H, email = 'person@example.org'): Promise<void> {
  await h.machine.submit(email)
  await flush()
  expect(h.machine.state().kind).toBe('waiting')
}

describe('SignInMachine: sending', () => {
  it('CU-SIGNIN-01 an address that is not valid goes to error bad_email and sends nothing [REQ-07]', async () => {
    const h = make()
    await h.machine.submit('not an address')
    expect(h.machine.state()).toMatchObject({ kind: 'error', code: 'bad_email' })
    expect(h.server.seen).toHaveLength(0)
    expect(h.server.mails).toHaveLength(0)
  })

  it('CU-SIGNIN-02 a good address is normalised, asks for a link and starts waiting [REQ-07]', async () => {
    const h = make()
    await startWaiting(h, ' Person@Example.org ')
    expect(h.server.mails).toEqual([expect.objectContaining({ to: 'person@example.org' })])
    expect(h.machine.state()).toMatchObject({ kind: 'waiting', email: 'person@example.org' })
    expect(h.states.slice(0, 2)).toEqual(['sending', 'waiting'])
  })

  it('CU-SIGNIN-03 submit is only taken from idle, expired and error [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.submit('other@example.org')
    expect(h.server.mails).toHaveLength(1)
    h.machine.stopWaiting()
    await h.machine.submit('other@example.org')
    expect(h.server.mails).toHaveLength(2)
  })

  it('CU-SIGNIN-04 server errors give the error codes the screen words [REQ-07]', async () => {
    const cases: [HttpResponse, string][] = [
      [{ status: 429, headers: { 'retry-after': '30' }, text: JSON.stringify({ error: 'rate_limited', retryAfterS: 30 }) }, 'rate_limited'],
      [{ status: 502, headers: {}, text: JSON.stringify({ error: 'mail_failed' }) }, 'mail_failed'],
      [{ status: 400, headers: {}, text: JSON.stringify({ error: 'bad_email' }) }, 'bad_email'],
      [{ status: 426, headers: {}, text: JSON.stringify({ error: 'upgrade_required' }) }, 'upgrade_required'],
      [{ status: 503, headers: {}, text: '<html>busy</html>' }, 'server'],
    ]
    for (const [res, code] of cases) {
      const h = make()
      h.server.failOnce(res)
      await h.machine.submit('person@example.org')
      expect(h.machine.state(), code).toMatchObject({ kind: 'error', code })
    }
    const h = make()
    h.server.failOnce({ status: 429, headers: {}, text: JSON.stringify({ error: 'rate_limited', retryAfterS: 30 }) })
    await h.machine.submit('person@example.org')
    expect(h.machine.state()).toMatchObject({ retryAfterMs: 30000 })
  })

  it('CU-SIGNIN-05 no connection while asking gives the error unreachable, and a retry from error works [REQ-07]', async () => {
    const h = make()
    h.server.setDown(new TransportError('unreachable', 'no route'))
    await h.machine.submit('person@example.org')
    expect(h.machine.state()).toMatchObject({ kind: 'error', code: 'unreachable' })
    h.server.setDown(null)
    await h.machine.submit('person@example.org')
    expect(h.machine.state().kind).toBe('waiting')
  })

  it('CU-SIGNIN-06 a device that is not registered yet is made one before asking [REQ-07]', async () => {
    let called = 0
    const h = make({ ensureDevice: async () => void (called++) })
    await h.machine.submit('person@example.org')
    expect(called).toBe(1)
    const failing = make({ ensureDevice: async () => { throw new TransportError('unreachable', 'x') } })
    await failing.machine.submit('person@example.org')
    expect(failing.machine.state()).toMatchObject({ kind: 'error', code: 'unreachable' })
    expect(failing.server.seen).toHaveLength(0)
  })
})

describe('SignInMachine: the wait', () => {
  it('CU-SIGNIN-10 polls every 3 s, and an approval found by a poll ends in done with the account stored [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.advance(2999)
    expect(h.server.seen.filter((s) => s.path.includes('/poll/'))).toHaveLength(0)
    await h.advance(1)
    expect(h.server.seen.filter((s) => s.path.includes('/poll/'))).toHaveLength(1)
    await h.advance(6000)
    expect(h.server.seen.filter((s) => s.path.includes('/poll/'))).toHaveLength(3)
    const res = await h.approveInBrowser(h.server.linkIn())
    expect(res.status).toBe(200)
    await h.advance(3000)
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: { email: 'person@example.org' } })
    expect((await h.store.load()).account?.email).toBe('person@example.org')
    expect(h.changes).toHaveLength(1)
    expect(h.changes[0]).toMatchObject({ prev: null, next: { email: 'person@example.org' }, switched: false })
    expect(h.clock.pending()).toBe(0)
  })

  it('CU-SIGNIN-11 a poll that says unknown or expired ends in expired [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    // Another device's sign-out withdraws the request: the poll says unknown.
    await h.server.request({ method: 'POST', url: 'https://rocks.example.org/v1/auth/signout', headers: { authorization: `Bearer ${h.device.token}` }, timeoutMs: 1 })
    await h.advance(3000)
    expect(h.machine.state()).toMatchObject({ kind: 'expired', email: 'person@example.org' })
    expect(h.clock.pending()).toBe(0)

    const e = make()
    await startWaiting(e)
    e.http.hold('/poll/')({ status: 200, headers: {}, text: '{"status":"expired"}' })
    await e.advance(3000)
    expect(e.machine.state().kind).toBe('expired')
  })

  it('CU-SIGNIN-12 a poll that fails by network is ignored and the loop goes on [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.advance(9000)
    expect(h.machine.state().kind).toBe('waiting')
    h.server.setDown(null)
    await h.approveInBrowser(h.server.linkIn())
    await h.advance(3000)
    expect(h.machine.state().kind).toBe('done')
  })

  it('CU-SIGNIN-13 a timed-out poll is ignored too [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    h.http.hold('/poll/') // never released: the client's 15 s timeout fires
    await h.advance(3000)
    await h.advance(15000)
    expect(h.machine.state().kind).toBe('waiting')
  })

  it('CU-SIGNIN-14 after 15 minutes of waiting it gives up with expired, even if every poll failed [REQ-07]', async () => {
    const h = make({ delays: { signInGiveUpMs: 60000 } })
    await startWaiting(h)
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.advance(59000)
    expect(h.machine.state().kind).toBe('waiting')
    await h.advance(4000)
    expect(h.machine.state().kind).toBe('expired')
    expect(h.clock.pending()).toBe(0)
  })

  it('CU-SIGNIN-15 the default give-up is 15 minutes and the default poll 3 s [REQ-07]', () => {
    expect(DEFAULT_SIGNIN_DELAYS.signInPollMs).toBe(3000)
    expect(DEFAULT_SIGNIN_DELAYS.signInGiveUpMs).toBe(900000)
  })

  it('CU-SIGNIN-16 a poll that answers 429 slows the loop by Retry-After and keeps waiting [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    h.http.hold('/poll/')({ status: 429, headers: { 'retry-after': '20' }, text: JSON.stringify({ error: 'rate_limited', retryAfterS: 20 }) })
    await h.advance(3000)
    expect(h.machine.state().kind).toBe('waiting')
    const polls = () => h.server.seen.filter((s) => s.path.includes('/poll/')).length
    const before = polls()
    await h.advance(19000)
    expect(polls()).toBe(before)
    await h.advance(2000)
    expect(polls()).toBe(before + 1)
  })

  it('CU-SIGNIN-17 a poll that says 401 means the device is not known: expired [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    h.http.hold('/poll/')({ status: 401, headers: {}, text: JSON.stringify({ error: 'invalid_token' }) })
    await h.advance(3000)
    expect(h.machine.state().kind).toBe('expired')
  })

  it('CU-SIGNIN-18 when the poll says unknown but the device is in fact signed in the machine ends in done [REQ-07]', async () => {
    // Two requests for the same address; the first link signs in and withdraws the second request.
    const h = make()
    await startWaiting(h)
    h.machine.stopWaiting()
    await startWaiting(h)
    await h.approveInBrowser(h.server.linkIn(0))
    await h.advance(3000)
    expect(h.machine.state().kind).toBe('done')
  })
})

describe('SignInMachine: the per-wait counter', () => {
  it('CU-SIGNIN-20 stopWaiting goes to idle and a stale loop returns silently [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    const release = h.http.hold('/poll/')
    await h.advance(3000)
    h.machine.stopWaiting()
    expect(h.machine.state().kind).toBe('idle')
    await h.approveInBrowser(h.server.linkIn())
    release({ status: 200, headers: {}, text: JSON.stringify({ status: 'approved', account: { email: 'person@example.org', createdDay: '2026-12-08', reviewer: false, syncId: 'k3v9x2ab' } }) })
    await h.advance(10000)
    expect(h.machine.state().kind).toBe('idle')
    expect(h.changes).toHaveLength(0)
    expect(h.clock.pending()).toBe(0)
  })

  it('CU-SIGNIN-21 a late answer to an old wait never reports over a newer wait [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    const release1 = h.http.hold('/poll/')
    await h.advance(3000) // wait 1 has a poll in flight
    h.machine.stopWaiting()
    await startWaiting(h) // wait 2
    release1({ status: 200, headers: {}, text: '{"status":"expired"}' })
    await h.advance(1000)
    expect(h.machine.state().kind).toBe('waiting')
    expect(h.states).not.toContain('expired')
  })

  it('CU-SIGNIN-22 a late "approved" from an old wait does not set the account over a sign-out [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    const release = h.http.hold('/poll/')
    await h.advance(3000)
    await h.machine.signOut()
    release({ status: 200, headers: {}, text: JSON.stringify({ status: 'approved', account: { email: 'person@example.org', createdDay: '2026-12-08', reviewer: false, syncId: 'k3v9x2ab' } }) })
    await h.advance(5000)
    expect(h.machine.state().kind).toBe('idle')
    expect((await h.store.load()).account).toBeNull()
  })

  it('CU-SIGNIN-23 the emailed link may still sign this device in after "change email address" [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    h.machine.stopWaiting()
    await h.approveInBrowser(h.server.linkIn())
    expect(h.machine.state().kind).toBe('idle')
    await h.machine.onForeground()
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: { email: 'person@example.org' } })
  })
})

describe('SignInMachine: a link opened in the app', () => {
  it('CU-SIGNIN-30 the link is approved with the device bearer, then me() is read: done [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: { email: 'person@example.org' } })
    const approve = h.server.seen.find((s) => s.path === '/v1/auth/approve')!
    expect(approve.bearer).toBe(h.device.token)
    expect(h.server.seen.some((s) => s.path === '/v1/me')).toBe(true)
    expect(h.clock.pending()).toBe(0)
  })

  it('CU-SIGNIN-31 works from idle with no wait under way [REQ-07]', async () => {
    const h = make()
    await h.machine.submit('person@example.org')
    h.machine.stopWaiting()
    await h.machine.openLink(h.server.linkIn())
    expect(h.machine.state().kind).toBe('done')
  })

  it('CU-SIGNIN-32 a used, expired or unknown link gives the error link_used_or_expired [REQ-07]', async () => {
    const h = make()
    await h.machine.openLink('AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE')
    expect(h.machine.state()).toMatchObject({ kind: 'error', code: 'link_used_or_expired' })
    const used = make()
    await startWaiting(used)
    await used.machine.openLink(used.server.linkIn())
    expect(used.machine.state().kind).toBe('done')
    await used.machine.signOut()
    expect(await used.machine.openLink(used.server.linkIn())).toBe('link_used_or_expired')
    expect(used.machine.state()).toMatchObject({ kind: 'error', code: 'link_used_or_expired' })
  })

  it('CU-SIGNIN-33 a link that another device asked for signs in neither that one nor this one, and says so [REQ-07]', async () => {
    const h = make()
    // the other device (not ours) asked for the link
    const startRes = await h.server.request({ method: 'POST', url: 'https://rocks.example.org/v1/auth/start', headers: { authorization: `Bearer ${h.other.token}` }, body: JSON.stringify({ email: 'person@example.org' }), timeoutMs: 1 })
    expect(startRes.status).toBe(200)
    expect(await h.machine.openLink(h.server.linkIn())).toBe('link_for_other_device')
    expect(h.machine.state()).toMatchObject({ kind: 'error', code: 'link_for_other_device' })
    expect(h.server.accountOf(h.other.token)).toBeNull()
  })

  it("CU-SIGNIN-35 a stranger's link, a spent one or no connection leaves a signed-in phone signed in the whole time [REQ-07]", async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    const mine = h.machine.state()
    expect(mine.kind).toBe('done')
    await h.server.request({ method: 'POST', url: 'https://rocks.example.org/v1/auth/start', headers: { authorization: `Bearer ${h.other.token}` }, body: JSON.stringify({ email: 'person@example.org' }), timeoutMs: 1 })
    const [seen, changes] = [h.states.length, h.changes.length]
    expect(await h.machine.openLink(h.server.linkIn())).toBe('link_for_other_device')
    expect(await h.machine.openLink('AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE')).toBe('link_used_or_expired')
    h.server.setDown(new TransportError('unreachable', 'x'))
    expect(await h.machine.openLink(h.server.linkIn())).toBe('failed')
    expect(h.machine.state()).toEqual(mine)
    expect(h.states.length).toBe(seen)
    expect(h.changes.length).toBe(changes)
    expect(h.server.accountOf(h.other.token)).toBeNull()
  })

  it('CU-SIGNIN-36 the wait carries the code this phone shows, the same after asking again; a server without codes gives none [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    const code = h.server.codeOf(h.server.linkIn())
    expect(h.machine.state()).toMatchObject({ kind: 'waiting', code })
    h.machine.stopWaiting()
    await startWaiting(h)
    expect(h.machine.state()).toMatchObject({ kind: 'waiting', code })
    h.machine.stopWaiting()
    h.server.failOnce({ status: 200, headers: {}, text: JSON.stringify({ request: 'r', expiresAt: '2026-12-08T10:30:00Z', pollAfterMs: 3000 }) })
    await h.machine.submit('person@example.org')
    expect(h.machine.state()).toMatchObject({ kind: 'waiting', request: 'r' })
    expect(h.machine.state()).not.toHaveProperty('code')
  })

  it('CU-SIGNIN-34 no connection while approving gives unreachable and keeps the link usable [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    const link = h.server.linkIn()
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.openLink(link)
    expect(h.machine.state()).toMatchObject({ kind: 'error', code: 'unreachable' })
    h.server.setDown(null)
    await h.machine.openLink(link)
    expect(h.machine.state().kind).toBe('done')
  })
})

describe('SignInMachine: foreground, start and sign-out', () => {
  it('CU-SIGNIN-40 returning to the foreground re-reads me(): a link opened in a browser is picked up [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.approveInBrowser(h.server.linkIn())
    await h.machine.onForeground()
    expect(h.machine.state().kind).toBe('done')
    expect(h.clock.pending()).toBe(0)
  })

  it('CU-SIGNIN-41 a foreground read that finds the device signed out ends a signed-in state; the local data is not the machine to touch [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.approveInBrowser(h.server.linkIn())
    await h.machine.onForeground()
    await h.server.request({ method: 'POST', url: 'https://rocks.example.org/v1/auth/signout', headers: { authorization: `Bearer ${h.device.token}` }, timeoutMs: 1 })
    await h.machine.onForeground()
    expect(h.machine.state().kind).toBe('idle')
    expect((await h.store.load()).account).toBeNull()
    expect(h.changes.map((c) => [c.prev?.email ?? null, c.next?.email ?? null])).toEqual([[null, 'person@example.org'], ['person@example.org', null]])
  })

  it('CU-SIGNIN-42 a foreground read with no connection changes nothing [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.approveInBrowser(h.server.linkIn())
    await h.machine.onForeground()
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.onForeground()
    expect(h.machine.state().kind).toBe('done')
  })

  it('CU-SIGNIN-43 start restores the stored account at once, then confirms with the server [REQ-07]', async () => {
    const store = new MemoryAccountStore()
    const acct: AccountInfo = { email: 'person@example.org', createdDay: '2026-12-08', reviewer: false, syncId: 'k3v9x2ab' }
    await store.save({ account: acct, pendingSignOut: false, lastSyncId: acct.syncId })
    const h = make({ store })
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.start()
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: acct })
    expect(h.changes).toHaveLength(0)
  })

  it('CU-SIGNIN-44 start with a stored account the server no longer knows ends signed out [REQ-07]', async () => {
    const store = new MemoryAccountStore()
    await store.save({ account: { email: 'person@example.org', createdDay: '2026-12-08', reviewer: false, syncId: 'k3v9x2ab' }, pendingSignOut: false, lastSyncId: 'k3v9x2ab' })
    const h = make({ store })
    await h.machine.start()
    expect(h.machine.state().kind).toBe('idle')
    expect((await store.load()).account).toBeNull()
  })

  it('CU-SIGNIN-50 signOut goes to idle, stops any wait, tells the server and clears the session [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    await h.machine.signOut()
    expect(h.machine.state().kind).toBe('idle')
    expect(h.server.accountOf(h.device.token)).toBeNull()
    expect(await h.store.load()).toMatchObject({ account: null, pendingSignOut: false })
  })

  it('CU-SIGNIN-51 a sign-out the server did not hear is remembered and sent later [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.signOut()
    expect(h.machine.state().kind).toBe('idle')
    expect(await h.store.load()).toMatchObject({ account: null, pendingSignOut: true })
    h.server.setDown(null)
    await h.machine.onForeground()
    expect(h.server.accountOf(h.device.token)).toBeNull()
    expect((await h.store.load()).pendingSignOut).toBe(false)
  })

  it('CU-SIGNIN-52 while a sign-out is pending the foreground read does not sign the person back in [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.signOut()
    h.server.setDown(null)
    h.server.failOnce({ status: 500, headers: {}, text: '{"error":"internal"}' }) // the pending sign-out fails once more
    await h.machine.onForeground()
    expect(h.machine.state().kind).toBe('idle')
  })

  it('CU-SIGNIN-53 signing in as another address on the same phone is reported as a switch [REQ-07][REQ-09]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    await h.machine.signOut()
    await h.machine.submit('other@example.org')
    await h.machine.openLink(h.server.linkIn())
    expect(h.changes.map((c) => [c.prev?.email ?? null, c.next?.email ?? null, c.switched])).toEqual([
      [null, 'person@example.org', false],
      ['person@example.org', null, false],
      [null, 'other@example.org', true],
    ])
  })

  it('CU-SIGNIN-54 a signed-in person cannot start another sign-in without signing out first [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    await h.machine.submit('other@example.org')
    expect(h.machine.state().kind).toBe('done')
    expect(h.server.mails).toHaveLength(1)
  })

  it('CU-SIGNIN-55 a pending sign-out is sent before a new link is asked for, and a later return to the front does not withdraw the new link [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.signOut()
    expect((await h.store.load()).pendingSignOut).toBe(true)
    h.server.setDown(null)
    await startWaiting(h, 'other@example.org')
    expect(h.server.seen.map((s) => s.path).slice(-2)).toEqual(['/v1/auth/signout', '/v1/auth/start'])
    expect(h.server.accountOf(h.device.token)).toBeNull()
    expect((await h.store.load()).pendingSignOut).toBe(false)
    // the person looks at their mail and comes back to the app
    await h.machine.onForeground()
    await h.approveInBrowser(h.server.linkIn())
    await h.advance(3000)
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: { email: 'other@example.org' } })
  })

  it('CU-SIGNIN-56 a pending sign-out that still could not be sent waits while the new sign-in is under way: a return to the front neither sends it nor signs the old account back in [REQ-07]', async () => {
    const h = make()
    await startWaiting(h)
    await h.machine.openLink(h.server.linkIn())
    h.server.setDown(new TransportError('unreachable', 'x'))
    await h.machine.signOut()
    h.server.setDown(null)
    h.server.failOnce({ status: 503, headers: {}, text: '{"error":"unavailable"}' }) // the sign-out fails again; the start works
    await startWaiting(h, 'other@example.org')
    expect((await h.store.load()).pendingSignOut).toBe(true)
    const changes = h.changes.length
    const seen = h.server.seen.length
    await h.machine.onForeground()
    expect(h.server.seen.slice(seen).map((s) => s.path)).toEqual([])
    expect(h.machine.state().kind).toBe('waiting')
    expect(h.changes).toHaveLength(changes)
    await h.approveInBrowser(h.server.linkIn())
    await h.advance(3000)
    expect(h.machine.state()).toMatchObject({ kind: 'done', account: { email: 'other@example.org' } })
    expect((await h.store.load()).pendingSignOut).toBe(false)
  })

  it('CU-SIGNIN-60 the machine never logs the address or the link [REQ-14]', async () => {
    const h = make()
    await startWaiting(h)
    const link = h.server.linkIn()
    await h.machine.openLink(link)
    const all = h.log.lines.join('\n')
    expect(all).not.toContain(link)
    expect(all).not.toContain('person@example.org')
  })
})
