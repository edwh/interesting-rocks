import { describe, expect, it, vi } from 'vitest'
import { DEVICE_KEYS } from '@rocks/core/auth'
import { TransportError } from '@rocks/core/ports'
import { newReportId } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import type { SyncJob } from '@rocks/core/sync'
import { DEVICE_ID_KEY } from '../adapters/storage/user'
import { SyncRegistry } from '../sync/registry'
import { DraftStore } from '../reports/drafts'
import { AccountSide, REMOVALS_WAIT_MS } from './side'
import { json, harness, settle, SERVER } from './testkit'
import type { Harness } from './testkit'

const snap = (id: string) => ({ placeId: id, name: id, layer: 'rocks', lat5: 5100000, lon5: -100000 })

/** Asks for a link, opens it "on another phone" (no bearer), and lets the poll find out. */
async function signInAs(h: Harness, email: string): Promise<void> {
  await h.side.signIn.submit(email)
  await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
  h.fake.fakes.clock.advance(3000)
  await settle(h)
}

function probe(name = 'probe'): SyncJob & { runs: string[] } {
  const runs: string[] = []
  return { name, needsNetwork: false, needsSignIn: false, runs, run: async (ctx) => void runs.push(ctx.reason) }
}

describe('the account side', () => {
  it('AU-ACCOUNT-20 with no server address nothing is sent, the engine says so, and sign-in is not started [REQ-07][REQ-05]', async () => {
    const h = await harness({ serverUrl: '' })
    expect(h.side.configured()).toBe(false)
    await h.side.start()
    await settle(h)
    h.fake.fakes.appLife.emitForeground()
    h.fake.fakes.clock.advance(400000)
    await settle(h)
    expect(h.wire).toEqual([])
    expect(h.side.engine.status().jobs.device).toMatchObject({ state: 'skipped', skipped: 'not_configured' })
    expect(h.side.engine.status().jobs.marks).toMatchObject({ state: 'skipped', skipped: 'not_configured' })
    expect(h.side.signIn.state()).toEqual({ kind: 'idle' })
    expect(h.fake.fakes.log.entries().some((e) => e.msg.includes('stay quiet'))).toBe(true)
  })

  it('AU-ACCOUNT-21 signed out, start registers this device once and reads the sign-in state, sends nothing else, and says who it is [REQ-07][REQ-14]', async () => {
    const h = await harness({ label: 'Pixel 8' })
    await h.user.setVisited(snap('a'), '2026-12-01', 'local', 5)
    await h.side.start()
    await settle(h)
    expect(h.wire).toEqual(['POST /v1/devices', 'GET /v1/me'])
    expect(await h.fake.fakes.secure.get(DEVICE_KEYS.token)).not.toBeNull()
    expect(await h.user.getSync(DEVICE_ID_KEY)).toBe(await h.side.device.deviceId())
    for (const r of h.requests) expect(r.headers?.['user-agent']).toMatch(/^InterestingRocks\/\S+ \(android\)$/)
    expect(JSON.parse(h.requests[0]!.body!)).toMatchObject({ platform: 'android', label: 'Pixel 8' })
    expect(h.requests[1]!.headers?.authorization).toMatch(/^Bearer /)
    expect(h.side.account()).toBeNull()
    expect(await h.user.dirtyVisited(5)).toHaveLength(1)
    expect(h.syncs).toEqual([])
  })

  it('AU-ACCOUNT-21b a start with no connection asks the server nothing; when the network comes back it registers and reads the sign-in state [REQ-05][REQ-07]', async () => {
    const h = await harness()
    h.fake.fakes.network.set({ online: false, type: 'none' })
    await h.side.start()
    await settle(h)
    expect(h.wire).toEqual([])
    expect(h.side.signIn.state()).toEqual({ kind: 'idle' })
    h.fake.fakes.network.set({ online: true, type: 'wifi' })
    await settle(h)
    expect(h.wire.slice(0, 2)).toEqual(['POST /v1/devices', 'GET /v1/me'])
    expect(await h.fake.fakes.secure.get(DEVICE_KEYS.token)).not.toBeNull()
  })

  it('AU-ACCOUNT-22 a sign-in finished on another phone is found by the poll, then the waiting marks are sent without a tap [REQ-07][REQ-09]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await h.user.setVisited(snap('made-signed-out'), '2026-12-01', 'local', NOW_BEFORE)
    await signInAs(h, 'Me@Example.org')
    expect(h.side.signIn.state()).toMatchObject({ kind: 'done', account: { email: 'me@example.org' } })
    expect(h.side.account()?.email).toBe('me@example.org')
    expect(h.syncs).toHaveLength(1)
    expect(h.syncs[0]!.items.map((i) => i.placeId)).toEqual(['made-signed-out'])
    expect(await h.user.dirtyVisited(5)).toEqual([])
    expect(await h.side.record.load()).toMatchObject({ account: { email: 'me@example.org' }, lastSyncId: expect.any(String) })
  })

  it('AU-ACCOUNT-22b marks left on the phone by the build before decision I-25, visited and want to visit, join the account at the first sign-in [REQ-09][REQ-07]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    // What the first test build wrote while signed out, before the rule: they stay on the phone and are shown.
    await h.user.setVisited(snap('old-visit'), '2026-12-08', 'local', NOW_BEFORE)
    await h.user.setWishlist(snap('old-wish'), '2026-12-08', NOW_BEFORE)
    expect(h.syncs).toEqual([])
    await signInAs(h, 'first@example.org')
    const pushed = h.syncs.flatMap((s) => s.items.map((i) => `${i.kind}:${i.placeId}:${i.present}`)).sort()
    expect(pushed).toEqual(['visited:old-visit:true', 'wishlist:old-wish:true'])
    expect(await h.user.dirtyVisited(5)).toEqual([])
    expect(await h.user.dirtyWishlist(5)).toEqual([])
    // Still on the phone afterwards: joined, not replaced.
    expect(await h.user.visitedIds()).toContain('old-visit')
  })

  it('AU-ACCOUNT-23 a link opened in this app signs in straight away, with this phone\'s own bearer [REQ-07]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await h.side.signIn.submit('me@example.org')
    const bearer = h.requests.find((r) => r.url.endsWith('/v1/auth/start'))!.headers!.authorization
    await h.side.signIn.stopWaiting()
    await h.side.signIn.openLink(h.auth.linkIn())
    await settle(h)
    expect(h.side.signIn.state()).toMatchObject({ kind: 'done' })
    const approve = h.requests.find((r) => r.url.endsWith('/v1/auth/approve'))!
    expect(approve.headers!.authorization).toBe(bearer)
  })

  it('AU-ACCOUNT-24 a sign-in finished while the app was away is found when it returns to the front [REQ-07]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await h.side.signIn.submit('me@example.org')
    await h.side.signIn.stopWaiting()
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
    expect(h.side.account()).toBeNull()
    h.fake.fakes.appLife.emitBackground()
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    expect(h.side.account()?.email).toBe('me@example.org')
  })

  it('AU-ACCOUNT-25 the engine runs on start, on coming to the front, when the connection returns and when something is queued, and not while hidden [REQ-05][REQ-08]', async () => {
    const h = await harness()
    const p = probe()
    h.registry.register(p)
    await h.side.start()
    await settle(h)
    expect(p.runs).toEqual(['start'])

    // hidden: neither the tick nor a queued write runs anything until the phone is back in front
    h.fake.fakes.appLife.emitBackground()
    h.fake.fakes.clock.advance(1_000_000)
    await settle(h)
    expect(p.runs).toEqual(['start'])

    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    expect(p.runs).toEqual(['start', 'foreground'])

    h.fake.fakes.network.set({ online: false, type: 'none' })
    h.fake.fakes.network.set({ online: true, type: 'wifi' })
    await settle(h)
    expect(p.runs).toEqual(['start', 'foreground', 'online'])

    h.registry.trigger('enqueue')
    h.fake.fakes.clock.advance(2000)
    await settle(h)
    expect(p.runs.at(-1)).toBe('enqueue')
    expect(p.runs).toHaveLength(4)
  })

  it('AU-ACCOUNT-26 a job another task registers is in the engine\'s list after the app\'s own, before and after start [REQ-08]', async () => {
    const h = await harness()
    const early = probe('early')
    h.registry.register(early)
    await h.side.start()
    const late = probe('late')
    const off = h.registry.register(late)
    h.registry.trigger('manual')
    await settle(h)
    expect(h.registry.jobs.map((j) => j.name)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks', 'early', 'late'])
    expect(late.runs.at(-1)).toBe('manual')
    off()
    expect(h.registry.jobs.map((j) => j.name)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks', 'early'])
    expect(() => h.registry.register(early)).toThrow(/already registered/)
  })

  it('AU-ACCOUNT-27 signing out tells the server, forgets the account and keeps every mark on the phone [REQ-07][REQ-09]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await h.user.setVisited(snap('keep-me'), '2026-12-01', 'local', 5)
    await signInAs(h, 'me@example.org')
    await h.side.signIn.signOut()
    await settle(h)
    expect(h.wire).toContain('POST /v1/auth/signout')
    expect(h.side.account()).toBeNull()
    expect(await h.side.record.load()).toMatchObject({ account: null, pendingSignOut: false })
    expect(await h.user.visitedIds()).toEqual(new Set(['keep-me']))
    h.wire.length = 0
    await h.user.setVisited(snap('after-out'), '2026-12-02', 'local', 6)
    h.registry.trigger('manual')
    await settle(h)
    expect(h.wire.filter((w) => w === 'POST /v1/sync')).toEqual([])
  })

  it('AU-ACCOUNT-27b before signing out, a visit removal still queued is sent; one that cannot go is counted and kept for the account [REQ-07][REQ-14]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    const now = h.fake.fakes.clock.now()
    await h.user.setVisited(snap('shared'), '2026-12-01', 'local', now)
    await h.user.setVisited(snap('second'), '2026-12-01', 'local', now)
    h.registry.trigger('manual')
    await settle(h)
    expect(h.model.rows().filter((r) => r.present).map((r) => r.placeId).sort()).toEqual(['second', 'shared'])
    // removed, and the engine has not run yet: sending the removals takes it to the server
    await h.user.clearVisited('shared', now + 1000)
    expect(await h.side.sendRemovals()).toBe(0)
    expect(h.model.rows().find((r) => r.placeId === 'shared')).toMatchObject({ present: false })
    // no connection: the removal is counted, and stays queued for this account after signing out
    let down = true
    h.handlers.push(async (_r, path) => {
      if (down && path === '/v1/sync') throw new TransportError('unreachable', 'no connection')
      return undefined
    })
    await h.user.clearVisited('second', now + 2000)
    expect(await h.side.sendRemovals()).toBe(1)
    down = false
    expect(await h.user.dirtyVisited(10)).toMatchObject([{ placeId: 'second', removed: 1, dirty: 1 }])
    // a server that never answers holds the question back for REMOVALS_WAIT_MS and no longer
    let answer: () => void = () => {}
    h.handlers.push(async (_r, path) => {
      if (path === '/v1/sync') await new Promise<void>((r) => (answer = r))
      return undefined
    })
    vi.useFakeTimers()
    try {
      const asked = h.side.sendRemovals()
      await vi.advanceTimersByTimeAsync(REMOVALS_WAIT_MS)
      expect(await asked).toBe(1)
    } finally {
      vi.useRealTimers()
    }
    answer()
  })

  it('AU-ACCOUNT-28 a sign-out the server did not hear is kept and told again when the app is next in front [REQ-07]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    let down = true
    h.handlers.push(() => {
      if (down) throw new TransportError('unreachable', 'no connection')
      return undefined
    })
    await h.side.signIn.signOut()
    expect(h.side.account()).toBeNull()
    expect(await h.side.record.load()).toMatchObject({ account: null, pendingSignOut: true })
    down = false
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    expect(h.wire.filter((w) => w === 'POST /v1/auth/signout')).toHaveLength(2)
    expect(await h.side.record.load()).toMatchObject({ account: null, pendingSignOut: false })
  })

  it('AU-ACCOUNT-29 the devices of the account come back with this phone first and an unnamed one without a label [REQ-07]', async () => {
    const h = await harness()
    h.handlers.push((_r, path) =>
      path === '/v1/me/devices'
        ? json(200, {
            devices: [
              { id: 'd2', label: 'Pixel 6', platform: 'android', createdDay: '2026-10-02', lastSeenDay: '2026-11-20', current: false },
              { id: 'd3', label: '', platform: 'android', createdDay: '2026-10-03', lastSeenDay: '2026-11-21', current: false },
              { id: 'd1', label: 'Pixel 8', platform: 'android', createdDay: '2026-12-08', lastSeenDay: '2026-12-08', current: true },
            ],
          })
        : undefined,
    )
    const list = await h.side.devices()
    expect(list.map((d) => [d.id, d.label, d.current])).toEqual([['d1', 'Pixel 8', true], ['d2', 'Pixel 6', false], ['d3', null, false]])
    h.handlers.push((r, path) => (path === '/v1/me/devices/d2/signout' && r.method === 'POST' ? json(200, { ok: true }) : undefined))
    await h.side.signOutDevice('d2', { current: false })
    expect(h.wire.at(-1)).toBe('POST /v1/me/devices/d2/signout')
  })

  it('AU-ACCOUNT-30 download my data fetches the account file and hands it to the share sheet under its own name [REQ-14]', async () => {
    const h = await harness()
    h.handlers.push((_r, path) => (path === '/v1/me/export' ? json(200, { format: 'interesting-rocks-export-1', visited: [] }) : undefined))
    expect(await h.side.downloadData()).toBe('shared')
    const out = h.fake.fakes.files.exported
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ fileName: 'interesting-rocks-data.json', mime: 'application/json' })
    expect(JSON.parse(out[0]!.text)).toMatchObject({ format: 'interesting-rocks-export-1' })
  })

  it('AU-ACCOUNT-31 a download that fails throws the server\'s error for the screen to word, and shares nothing [REQ-14]', async () => {
    const h = await harness()
    h.handlers.push((_r, path) => (path === '/v1/me/export' ? json(429, { error: 'rate_limited', retryAfterS: 600 }, { 'retry-after': '600' }) : undefined))
    await expect(h.side.downloadData()).rejects.toBeInstanceOf(ServerError)
    expect(h.fake.fakes.files.exported).toEqual([])
  })

  async function deletable(h: Harness): Promise<void> {
    await h.side.start()
    await settle(h)
    await h.user.setVisited(snap('mine'), '2026-12-01', 'local', 5)
    await h.user.setWishlist(snap('want'), '2026-12-01', 6)
    await signInAs(h, 'me@example.org')
    let killed = false
    h.handlers.push((r, path) => {
      if (path === '/v1/me/deletion') return json(200, { sent: true, expiresAt: '2026-12-09T12:00:00Z' })
      if (path === '/v1/me/delete') {
        if (JSON.parse(r.body!).code !== '123456') return json(400, { error: 'code_invalid', message: 'x' })
        killed = true
        return json(200, { deleted: true, removed: { reports: 0, syncRows: 2, devices: 1, suggestions: 0 } })
      }
      // the deleted account's device token is dead
      if (killed && path !== '/v1/devices') return json(401, { error: 'invalid_token', message: 'x' })
      return undefined
    })
  }

  it('AU-ACCOUNT-32 deleting the account signs out at once, registers a new device, and keeps the marks unless told to clear them [REQ-14][REQ-09]', async () => {
    const h = await harness()
    await deletable(h)
    const before = await h.side.device.deviceId()
    h.marksChanged = 0
    expect(await h.side.requestDeletion()).toMatchObject({ sent: true })
    await expect(h.side.deleteAccount('000000', { clearMarks: false })).rejects.toMatchObject({ code: 'code_invalid' })
    expect(h.side.account()).not.toBeNull()
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(h.side.account()).toBeNull()
    expect(await h.side.record.load()).toEqual({ account: null, pendingSignOut: false, lastSyncId: null })
    expect(await h.user.visitedIds()).toEqual(new Set(['mine']))
    expect(await h.user.wishlistIds()).toEqual(new Set(['want']))
    expect((await h.user.dirtyVisited(5)).map((r) => r.placeId)).toEqual(['mine'])
    expect(h.marksChanged).toBe(1)
    expect(h.wire.filter((w) => w === 'POST /v1/devices')).toHaveLength(2)
    expect(await h.side.device.deviceId()).not.toBe(before)
  })

  it('AU-ACCOUNT-33 deleting with the box ticked also clears the visited places and the list on this phone [REQ-14][REQ-09]', async () => {
    const h = await harness()
    await deletable(h)
    await h.side.deleteAccount('123456', { clearMarks: true })
    expect(await h.user.visitedIds()).toEqual(new Set())
    expect(await h.user.wishlistIds()).toEqual(new Set())
    expect(await h.side.record.load()).toMatchObject({ account: null })
  })

  it('AU-ACCOUNT-34 a 401 from a job registers a new device once the guard has run out, and a refusal at sign-in does too [REQ-07][REQ-05]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    h.fake.fakes.clock.advance(11 * 60000)
    let n = 0
    h.handlers.push((_r, path) => (path === '/v1/sync' && n++ === 0 ? json(401, { error: 'invalid_token', message: 'x' }) : undefined))
    await h.user.setVisited(snap('p'), '2026-12-01', 'local', 5)
    h.registry.trigger('manual')
    await settle(h)
    expect(h.wire.filter((w) => w === 'POST /v1/devices')).toHaveLength(2)
  })

  it('AU-ACCOUNT-35 the connectivity notes follow what the wire does: an answer is a success, a lost connection a failure with its kind [REQ-05]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    expect(h.ok).toBeGreaterThan(0)
    h.handlers.push(() => {
      throw new TransportError('timeout', 'slow')
    })
    await expect(h.side.api.health()).rejects.toBeInstanceOf(ServerError)
    expect(h.failed).toEqual(['timeout'])
  })

  it('AU-ACCOUNT-36 two accounts on one phone: what A marked and removed while offline never reaches B, and reaches A when A signs in again [REQ-09][REQ-07][REQ-14]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await signInAs(h, 'a@example.org')
    const a = h.side.account()!.syncId
    await h.user.setVisited(snap('angel'), '2026-12-01', 'local', NOW_BEFORE)
    h.registry.trigger('manual')
    await settle(h)
    // offline: A marks the Kelpies, removes the Angel, and signs out
    let down = true
    h.handlers.push((_r, path) => {
      if (down && path === '/v1/sync') throw new TransportError('unreachable', 'no connection')
      return undefined
    })
    await h.user.setVisited(snap('kelpies'), '2026-12-02', 'local', NOW_BEFORE + 1000)
    await h.user.clearVisited('angel', NOW_BEFORE + 2000)
    await h.side.signIn.signOut()
    await settle(h)
    down = false
    h.syncs.length = 0
    await signInAs(h, 'b@example.org')
    expect(h.side.account()!.syncId).not.toBe(a)
    expect(h.syncs.flatMap((s) => s.items.map((i) => i.placeId))).toEqual([])
    expect(await h.user.visitedIds()).not.toContain('kelpies')
    await h.side.signIn.signOut()
    await settle(h)
    await signInAs(h, 'a@example.org')
    expect(h.side.account()!.syncId).toBe(a)
    expect(h.syncs.flatMap((s) => s.items.map((i) => `${i.placeId}:${i.present}`)).sort()).toEqual(['angel:false', 'kelpies:true'])
  })

  it('AU-PHOTO-01 the photos job runs after outbox; with no feature flag from the server it sends nothing and asks nothing, and once E03 says photos are on the photo goes [REQ-22]', async () => {
    const h = await harness()
    let photosOn = false
    h.handlers.push(async (r, path) => {
      if (r.method !== 'GET' || path !== '/v1/me') return undefined
      const res = await h.auth.request(r)
      return photosOn ? { ...res, text: JSON.stringify({ ...JSON.parse(res.text), features: { photos: true } }) } : res
    })
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    expect(h.registry.jobs.map((j) => j.name)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks'])
    const id = newReportId(NOW_BEFORE + 60000, () => 0.5)
    const photo = {
      id,
      place: { id: 'plaques-1201', layer: 'plaques', name: 'Blue plaque', pos: [51.5073, -0.1276] as const },
      takenDay: '2026-12-08',
      source: 'library' as const,
      credit: 'Jo Bloggs',
      agreement: { version: 1, atMs: NOW_BEFORE },
    }
    expect(await h.side.photos.add(photo, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' }))).toEqual({ ok: true })
    h.registry.trigger('manual')
    await settle(h)
    // the server has said nothing of photos: no upload, no read of own photos, the job says why
    expect(h.fake.fakes.upload.sends).toEqual([])
    expect(h.wire.filter((w) => w.includes('photos'))).toEqual([])
    expect(h.side.engine.status().jobs.photos).toMatchObject({ state: 'skipped', skipped: 'photos_off' })
    // the server switches photos on: the next read of E03 says so, the screens hear of it, and the photo goes, under this
    // device's bearer
    const heard: boolean[] = []
    h.side.onPhotosChange((on) => void heard.push(on))
    expect(h.side.photosEnabled()).toBe(false)
    photosOn = true
    h.fake.fakes.upload.handler = () => ({ status: 201, headers: {}, text: JSON.stringify({ photo: { id, key: 'k1', state: 'pending', placeId: 'plaques-1201' } }) })
    h.fake.fakes.clock.advance(31000)
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    h.registry.trigger('manual')
    await settle(h)
    expect(h.fake.fakes.upload.sends).toHaveLength(1)
    expect(h.fake.fakes.upload.sends[0]).toMatchObject({ url: `${SERVER}v1/photos`, token: await h.fake.fakes.secure.get(DEVICE_KEYS.token) })
    expect(await h.user.getMyPhoto(id)).toMatchObject({ state: 'sent', serverKey: 'k1', account: h.side.account()!.syncId })
    expect(heard).toEqual([true])
    expect(h.side.photosEnabled()).toBe(true)
  })

  it('AU-PHOTO-03 the test seam can force photos on whatever the server says, for the screens\' tests [REQ-22]', async () => {
    const h = await harness({ deps: { forcePhotos: true } })
    await h.side.start()
    await settle(h)
    expect(h.side.photosEnabled()).toBe(true)
  })

  it('AU-PHOTO-03 deleting the account deletes its photos on this phone too, rows and files [REQ-22][REQ-14]', async () => {
    const h = await harness()
    await deletable(h)
    const id = newReportId(NOW_BEFORE + 60000, () => 0.25)
    const photo = {
      id,
      place: { id: 'plaques-1201', layer: 'plaques', name: 'Blue plaque', pos: [51.5073, -0.1276] as const },
      takenDay: '2026-12-08',
      source: 'library' as const,
      credit: 'Jo Bloggs',
      agreement: { version: 1, atMs: NOW_BEFORE },
    }
    expect(await h.side.photos.add(photo, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 2])], { type: 'image/jpeg' }))).toEqual({ ok: true })
    expect(h.fake.fakes.photoFiles.names()).toEqual([`${id}.jpg`])
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(await h.user.getMyPhoto(id)).toBeNull()
    expect(h.fake.fakes.photoFiles.names()).toEqual([])
  })

  it('AU-PHOTO-16 deleting the account removes its three agreements, and the name in them, from this phone; another account\'s stay (review 4, A2) [REQ-22][REQ-14]', async () => {
    const h = await harness()
    await deletable(h)
    const me = h.side.account()!.syncId
    const prefs = h.fake.services.prefs
    await prefs.set('ir.photos.agreement', { version: 1, atMs: NOW_BEFORE, name: 'Jo Bloggs', account: me })
    await prefs.set('ir.comments.agreement', { version: 1, atMs: NOW_BEFORE, name: 'Jo Bloggs', account: me })
    await prefs.set('ir.places.agreement', { version: 2, atMs: NOW_BEFORE, account: 'someone-else' })
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(await prefs.get('ir.photos.agreement', null)).toBeNull()
    expect(await prefs.get('ir.comments.agreement', null)).toBeNull()
    expect(await prefs.get('ir.places.agreement', null)).toEqual({ version: 2, atMs: NOW_BEFORE, account: 'someone-else' })
  })

  it('AU-PHOTO-03 the 90-day rule of I-36 deletes the photos of an account gone that long, rows and files, at start [REQ-22][REQ-14]', async () => {
    const h = await harness()
    const old = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d'
    await h.user.insertMyPhoto({ clientId: old, account: 'acct-gone', reportClientId: null, placeId: 'p', placeSnapshot: '{}', file: `${old}.jpg`, record: '{}', sha256: 'x', state: 'waiting', createdAt: NOW_BEFORE })
    await h.fake.fakes.photoFiles.write(`${old}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))
    // first seen put aside now; still there 89 days on
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    h.fake.fakes.clock.advance(89 * 86_400_000)
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    expect(await h.user.getMyPhoto(old)).not.toBeNull()
    h.fake.fakes.clock.advance(2 * 86_400_000)
    await h.side.start()
    await settle(h)
    expect(await h.user.getMyPhoto(old)).toBeNull()
    expect(h.fake.fakes.photoFiles.names()).toEqual([])
  })
})

/** A proposal as the form would hand it over (new-places.md section 2 step 5). */
function proposal(id: string) {
  return {
    id,
    layer: 'plaques',
    name: 'Harbour wall plaque',
    note: 'Brass plaque on the harbour wall, left of the steps.',
    pos: { lat: 54.12345, lon: -3.23456, method: 'map' as const },
    day: '2026-12-08',
    nearby: [],
    // the app's own version of the rules for places (3 since a place goes out before it is checked, decision I-92)
    agreement: { version: 3, atMs: NOW_BEFORE },
    client: { app: '1.4.0', platform: 'android' as const },
    alsoVisited: true,
  }
}

/** E39 to E41 on the harness's wire: what the server holds, by id. */
function placesServer(h: Harness, o: { on: () => boolean }) {
  const held = new Map<string, Record<string, unknown>>()
  h.handlers.push(async (r, path) => {
    if (r.method === 'GET' && path === '/v1/me') {
      const res = await h.auth.request(r)
      return o.on() ? { ...res, text: JSON.stringify({ ...JSON.parse(res.text), features: { places: true } }) } : res
    }
    if (!path.startsWith('/v1/places') && !path.startsWith('/v1/me/places')) return undefined
    if (!o.on()) return json(404, { error: 'not_found' })
    if (r.method === 'POST' && path === '/v1/places') {
      const rec = JSON.parse(r.body!) as { id: string; name: string; pos: unknown }
      held.set(rec.id, rec)
      return json(201, { place: { id: rec.id, placeId: `ir-${rec.id}`, state: 'pending', name: rec.name, pos: rec.pos, final: null } })
    }
    if (r.method === 'GET' && path === '/v1/me/places') {
      return json(200, { places: [...held.values()].map((rec) => ({ id: rec.id, state: 'pending', name: rec.name, pos: rec.pos, final: null })), next: null })
    }
    if (r.method === 'DELETE') {
      const id = path.split('/').pop()!
      return held.delete(id) ? json(200, { ok: true }) : json(404, { error: 'not_found' })
    }
    return undefined
  })
  return held
}

describe('the account side and the places people add (new-places.md section 3)', () => {
  it('AU-PLACE-01 the places job runs after photos; with no feature flag from the server it sends nothing and asks nothing, and once E03 says places are on the place goes, under this device\'s bearer [REQ-23]', async () => {
    const h = await harness()
    let on = false
    const held = placesServer(h, { on: () => on })
    const heard: boolean[] = []
    h.side.onPlacesChange((v) => heard.push(v))
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    expect(h.registry.jobs.map((j) => j.name)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks'])
    expect(h.side.placesEnabled()).toBe(false)
    const id = newReportId(NOW_BEFORE + 60000, () => 0.75)
    expect(await h.side.places.add(proposal(id))).toEqual({ ok: true, clientId: id, placeId: `ir-${id}` })
    h.registry.trigger('manual')
    await settle(h)
    // the server has said nothing of places: no proposal, no read of own places, the job says why
    expect(h.wire.filter((w) => w.includes('places'))).toEqual([])
    expect(h.side.engine.status().jobs.places).toMatchObject({ state: 'skipped', skipped: 'places_off' })
    expect(await h.side.places.mine()).toHaveLength(1)
    // the server switches places on: the next read of E03 says so, and the place goes once
    on = true
    h.fake.fakes.clock.advance(31000)
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    h.registry.trigger('manual')
    await settle(h)
    expect(heard).toEqual([true])
    expect(h.side.placesEnabled()).toBe(true)
    expect(h.wire.filter((w) => w === 'POST /v1/places')).toHaveLength(1)
    const sent = h.requests.find((r) => r.url.endsWith('/v1/places'))!
    expect(sent.headers?.authorization ?? sent.headers?.Authorization).toBe(`Bearer ${await h.fake.fakes.secure.get(DEVICE_KEYS.token)}`)
    expect(held.has(id)).toBe(true)
    expect(await h.user.getMyPlace(id)).toMatchObject({ state: 'sent', serverState: 'pending', account: h.side.account()!.syncId })
    expect(h.wire.filter((w) => w === 'GET /v1/me/places').length).toBeGreaterThanOrEqual(1)
  })

  it('AU-PLACE-01 the test seam can force places on whatever the server says, for the screens\' tests; it never turns photos on [REQ-23]', async () => {
    const h = await harness({ deps: { forcePlaces: true } })
    await h.side.start()
    await settle(h)
    expect(h.side.placesEnabled()).toBe(true)
    expect(h.side.photosEnabled()).toBe(false)
  })

  it('AU-PLACE-04 at start and after a sign-in the side works out which places the data holds and marks an arrived one visited for its account; the marks are read again [REQ-23]', async () => {
    const id = newReportId(NOW_BEFORE + 60000, () => 0.6)
    const placeId = `ir-${id}`
    let inData = false
    const places = {
      info: { layers: [{ idx: 0, key: 'plaques' }] },
      numbersForIds: async (ids: readonly string[]) => new Map(inData && ids.includes(placeId) ? [[placeId, 7]] : []),
      byId: async (x: string) => (inData && x === placeId ? { n: 7, id: placeId, layer: 0, lat5: 5412300, lon5: -323400, name: 'The harbour plaque' } : null),
    }
    const h = await harness({ deps: { places: () => places as never } })
    placesServer(h, { on: () => true })
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    expect(await h.side.places.add(proposal(id))).toMatchObject({ ok: true })
    // a data update that holds it, while the person is signed in: the swap step marks it
    inData = true
    h.marksChanged = 0
    await h.side.syncPlacesOnMap()
    expect(await h.user.getMyPlace(id)).toMatchObject({ onMap: 1, markVisited: null })
    expect(await h.user.visitedIds()).toEqual(new Set([placeId]))
    expect(h.marksChanged).toBe(1)
  })

  it('AU-PLACE-06 deleting the account deletes its places on this phone too; another account\'s stay [REQ-23][REQ-14]', async () => {
    const h = await harness()
    placesServer(h, { on: () => false })
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    const mine = newReportId(NOW_BEFORE + 60000, () => 0.3)
    expect(await h.side.places.add(proposal(mine))).toMatchObject({ ok: true })
    const other = newReportId(NOW_BEFORE + 60000, () => 0.4)
    await h.user.insertMyPlace({ clientId: other, account: 'acct-other', state: 'sent', body: '{}', name: 'Other', layer: null, lat5: 1, lon5: 2, createdAt: NOW_BEFORE })
    h.handlers.unshift((r, path) => (path === '/v1/me/delete' ? json(200, { deleted: true, removed: { reports: 0, syncRows: 0, devices: 1, suggestions: 0 } }) : undefined))
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(await h.user.getMyPlace(mine)).toBeNull()
    expect(await h.user.getMyPlace(other)).not.toBeNull()
  })
})

/** A comment as the form would hand it over (comments.md section 2 step 5). */
function commentInput(id: string, text = 'The fold is in good repair.') {
  return {
    id,
    place: { id: 'goldsworthy-12', layer: 'goldsworthy', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as [number, number] },
    day: '2026-12-08',
    text,
    credit: 'Jo Bloggs',
    agreement: { version: 1, atMs: NOW_BEFORE },
  }
}

/** E45, E47 and E48 on the harness's wire: what the server holds, by id. */
function commentsServer(h: Harness, o: { on: () => boolean }) {
  const held = new Map<string, Record<string, unknown>>()
  h.handlers.push(async (r, path) => {
    if (r.method === 'GET' && path === '/v1/me') {
      const res = await h.auth.request(r)
      return o.on() ? { ...res, text: JSON.stringify({ ...JSON.parse(res.text), features: { comments: true } }) } : res
    }
    if (!path.startsWith('/v1/comments') && !path.startsWith('/v1/me/comments')) return undefined
    if (!o.on()) return json(404, { error: 'not_found' })
    const item = (rec: Record<string, unknown>) => ({ ...rec, key: `key-${String(rec.id).slice(-4)}`, placeId: (rec.place as { id: string }).id, state: 'pending', reason: null, decidedDay: null })
    if (r.method === 'POST' && path === '/v1/comments') {
      const rec = JSON.parse(r.body!) as Record<string, unknown>
      held.set(String(rec.id), rec)
      return json(201, { comment: item(rec) })
    }
    if (r.method === 'GET' && path === '/v1/me/comments') return json(200, { comments: [...held.values()].map(item), next: null })
    if (r.method === 'DELETE') {
      const id = path.split('/').pop()!
      return held.delete(id) ? json(200, { comment: { id, state: 'removed', text: '' } }) : json(404, { error: 'not_found' })
    }
    return undefined
  })
  return held
}

describe('the account side and comments (comments.md section 3)', () => {
  it('AU-COMMENT-01 the comments job runs after places; with no feature flag from the server it sends nothing and asks nothing, and once E03 says comments are on the comment goes once, under this device\'s bearer [REQ-22]', async () => {
    const h = await harness()
    let on = false
    const held = commentsServer(h, { on: () => on })
    const heard: boolean[] = []
    h.side.onCommentsChange((v) => heard.push(v))
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    expect(h.registry.jobs.map((j) => j.name)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks'])
    expect(h.side.commentsEnabled()).toBe(false)
    const id = newReportId(NOW_BEFORE + 60000, () => 0.35)
    expect(await h.side.comments.add(commentInput(id))).toEqual({ ok: true, clientId: id })
    h.registry.trigger('manual')
    await settle(h)
    // the server has said nothing of comments: no comment sent, no read of own comments, the job says why
    expect(h.wire.filter((w) => w.includes('comments'))).toEqual([])
    expect(h.side.engine.status().jobs.comments).toMatchObject({ state: 'skipped', skipped: 'comments_off' })
    expect(await h.side.comments.mine()).toHaveLength(1)
    // the server switches comments on: the next read of E03 says so, the screens hear of it, and the comment goes once
    on = true
    h.fake.fakes.clock.advance(31000)
    h.fake.fakes.appLife.emitForeground()
    await settle(h)
    h.registry.trigger('manual')
    await settle(h)
    expect(heard).toEqual([true])
    expect(h.side.commentsEnabled()).toBe(true)
    expect(h.side.photosEnabled()).toBe(false)
    expect(h.side.placesEnabled()).toBe(false)
    expect(h.wire.filter((w) => w === 'POST /v1/comments')).toHaveLength(1)
    const sent = h.requests.find((r) => r.url.endsWith('/v1/comments'))!
    expect(sent.headers?.authorization ?? sent.headers?.Authorization).toBe(`Bearer ${await h.fake.fakes.secure.get(DEVICE_KEYS.token)}`)
    expect(held.has(id)).toBe(true)
    expect(await h.user.getMyComment(id)).toMatchObject({ state: 'sent', serverState: 'pending', account: h.side.account()!.syncId })
    expect(h.wire.filter((w) => w === 'GET /v1/me/comments').length).toBeGreaterThanOrEqual(1)
  })

  it('AU-COMMENT-01 a start with no connection keeps what the server last said: comments, photos and places stay on, so the card still shows the person\'s comment waiting to send (EM-COMMENT-02) [REQ-22][REQ-08]', async () => {
    const h = await harness()
    commentsServer(h, { on: () => true })
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    expect(h.side.commentsEnabled()).toBe(true)
    // The app is killed and started again with no connection: a new account side over the same phone.
    h.fake.fakes.network.set({ online: false, type: 'none' })
    const again = new AccountSide({ services: h.fake.services, user: h.user, registry: new SyncRegistry(), platform: 'android', rand: () => 0.5, onMarksChanged: () => undefined })
    const heard: boolean[] = []
    again.onCommentsChange((v) => heard.push(v))
    await again.start()
    for (let j = 0; j < 200; j++) await Promise.resolve()
    expect(again.commentsEnabled()).toBe(true)
    expect(heard).toEqual([true])
    expect(again.photosEnabled()).toBe(false)
    // and once the server says comments are off, that is what the next start remembers
    const off = await harness()
    commentsServer(off, { on: () => false })
    await off.side.start()
    await settle(off)
    await signInAs(off, 'me@example.org')
    expect(off.side.commentsEnabled()).toBe(false)
  })

  it('AU-COMMENT-01 the test seam can force comments on whatever the server says, for the screens\' tests; it turns nothing else on [REQ-22]', async () => {
    const h = await harness({ deps: { forceComments: true } })
    await h.side.start()
    await settle(h)
    expect(h.side.commentsEnabled()).toBe(true)
    expect(h.side.photosEnabled()).toBe(false)
    expect(h.side.placesEnabled()).toBe(false)
  })

  it('AU-COMMENT-05 deleting the account deletes its comments on this phone too; another account\'s stay [REQ-22][REQ-14]', async () => {
    const h = await harness()
    commentsServer(h, { on: () => false })
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    const mine = newReportId(NOW_BEFORE + 60000, () => 0.45)
    expect(await h.side.comments.add(commentInput(mine))).toMatchObject({ ok: true })
    const other = newReportId(NOW_BEFORE + 60000, () => 0.55)
    await h.user.insertMyComment({ clientId: other, account: 'acct-other', state: 'sent', body: '{}', placeId: 'p', placeSnapshot: '{}', text: 'x', credit: 'X Y', day: '2026-12-08', createdAt: NOW_BEFORE })
    h.handlers.unshift((r, path) => (path === '/v1/me/delete' ? json(200, { deleted: true, removed: { reports: 0, syncRows: 0, devices: 1, suggestions: 0 } }) : undefined))
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(await h.user.getMyComment(mine)).toBeNull()
    expect(await h.user.getMyComment(other)).not.toBeNull()
  })

  it('AU-COMMENT-05 the 90-day rule of I-36 deletes the comments of an account gone that long, at start [REQ-22][REQ-14]', async () => {
    const h = await harness()
    const old = newReportId(NOW_BEFORE, () => 0.65)
    await h.user.insertMyComment({ clientId: old, account: 'acct-gone', state: 'queued', body: '{}', placeId: 'p', placeSnapshot: '{}', text: 'x', credit: 'X Y', day: '2026-12-08', createdAt: NOW_BEFORE })
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    h.fake.fakes.clock.advance(89 * 86_400_000)
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    expect(await h.user.getMyComment(old)).not.toBeNull()
    h.fake.fakes.clock.advance(2 * 86_400_000)
    await h.side.start()
    await settle(h)
    expect(await h.user.getMyComment(old)).toBeNull()
  })
})

describe('the visit logs kept for later, on a phone two accounts use (review 4, A3)', () => {
  const PHOTO_A = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c81'
  const PHOTO_B = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c82'
  /** A kept draft as 0.6.0 wrote it (one setting per place, no account), or as now (under its account), naming one photo file. */
  async function keepDraft(h: Harness, o: { place: string; photo: string; account?: string }): Promise<void> {
    const d = {
      v: 1, id: newReportId(NOW_BEFORE, () => 0.3), place: { id: o.place, layer: 'rocks', name: o.place, pos: [51.5, -0.1] }, day: '2026-12-08', alsoVisited: true,
      draft: { outcome: 'found', needs: [], details: [], note: 'kept', gone: false }, updatedAt: NOW_BEFORE,
      photos: [{ id: o.photo, source: 'camera', width: 10, height: 10, pos: { lat: 51.50001, lon: -0.10001, accuracyM: 5, from: 'phone' }, send: true, takenDay: '2026-12-08', file: `${o.photo}.jpg` }],
      ...(o.account === undefined ? {} : { account: o.account }),
    }
    await h.user.setSetting(`reports.draft.${o.place}${o.account === undefined ? '' : `@${o.account}`}`, JSON.stringify(d))
    await h.fake.fakes.photoFiles.write(`${o.photo}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))
  }

  it('AU-ACCOUNT-71 at the first start of this version, a draft kept by 0.6.0 is given to the account the phone\'s rows belong to, and only that account sees it [REQ-08][REQ-14]', async () => {
    const h = await harness()
    await h.user.setSync('marks.account', 'acct-last')
    await keepDraft(h, { place: 'rocks-1', photo: PHOTO_A })
    await h.side.start()
    await settle(h)
    expect(await new DraftStore(h.user).get('rocks-1', 'acct-last')).toMatchObject({ account: 'acct-last', draft: { note: 'kept' } })
    expect(await new DraftStore(h.user).list('acct-other')).toEqual([])
    // its photo is kept: the draft still names it
    expect(h.fake.fakes.photoFiles.names()).toEqual([`${PHOTO_A}.jpg`])
  })

  it('AU-ACCOUNT-72 with no account known on the phone, a draft kept by 0.6.0 goes to the next account that signs in, as rows of no account do [REQ-08][REQ-14]', async () => {
    const h = await harness()
    await keepDraft(h, { place: 'rocks-1', photo: PHOTO_A })
    await h.side.start()
    await settle(h)
    expect(await new DraftStore(h.user).listAll()).toMatchObject([{ draft: { note: 'kept' } }])
    expect((await new DraftStore(h.user).listAll())[0]!.account).toBeUndefined()
    expect(h.fake.fakes.photoFiles.names()).toEqual([`${PHOTO_A}.jpg`])
    await signInAs(h, 'me@example.org')
    const me = h.side.account()!.syncId
    expect(await new DraftStore(h.user).get('rocks-1', me)).toMatchObject({ account: me, draft: { note: 'kept' } })
  })

  it('AU-ACCOUNT-73 deleting the account deletes its kept drafts and their photo files from the phone; another account\'s draft and files stay [REQ-08][REQ-14]', async () => {
    const h = await harness()
    await h.side.start()
    await settle(h)
    await signInAs(h, 'me@example.org')
    h.handlers.unshift((r, path) => (path === '/v1/me/delete' ? json(200, { deleted: true, removed: { reports: 0, syncRows: 0, devices: 1, suggestions: 0 } }) : undefined))
    const me = h.side.account()!.syncId
    await keepDraft(h, { place: 'rocks-1', photo: PHOTO_A, account: me })
    await keepDraft(h, { place: 'rocks-1', photo: PHOTO_B, account: 'acct-other' })
    await h.side.deleteAccount('123456', { clearMarks: false })
    expect(await new DraftStore(h.user).list(me)).toEqual([])
    expect((await new DraftStore(h.user).list('acct-other')).map((d) => d.account)).toEqual(['acct-other'])
    expect(h.fake.fakes.photoFiles.names()).toEqual([`${PHOTO_B}.jpg`])
  })

  it('AU-ACCOUNT-74 the 90-day rule of I-36 deletes the kept drafts of an account gone that long, and then their photo files, at start [REQ-08][REQ-14]', async () => {
    const h = await harness()
    await h.user.setSync('marks.account', 'acct-owner')
    await keepDraft(h, { place: 'rocks-1', photo: PHOTO_A, account: 'acct-gone' })
    await keepDraft(h, { place: 'rocks-2', photo: PHOTO_B, account: 'acct-owner' })
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    h.fake.fakes.clock.advance(89 * 86_400_000)
    await h.user.pruneAside(h.fake.fakes.clock.now(), 90 * 86_400_000)
    expect(await new DraftStore(h.user).list('acct-gone')).toHaveLength(1)
    h.fake.fakes.clock.advance(2 * 86_400_000)
    await h.side.start()
    await settle(h)
    expect(await new DraftStore(h.user).list('acct-gone')).toEqual([])
    expect(await new DraftStore(h.user).list('acct-owner')).toHaveLength(1)
    expect(h.fake.fakes.photoFiles.names()).toEqual([`${PHOTO_B}.jpg`])
  })
})

const NOW_BEFORE = 1796731200000 - 60000

describe('a refusal of this version (REQ-26)', () => {
  it("AU-ACCOUNT-75 any answer 426 upgrade_required in the server's error shape tells the upgrade store; another 426 does not [REQ-26]", async () => {
    let told = 0
    const h = await harness({ deps: { onUpgradeRequired: () => void told++ } })
    h.handlers.push(async (_r, path) => (path === '/v1/me' ? json(426, { error: 'upgrade_required', message: 'Update the app to keep using this service.' }) : undefined))
    await h.side.start()
    await settle(h)
    expect(h.wire).toContain('GET /v1/me')
    expect(told).toBeGreaterThan(0)
    // the rule itself goes through the same client, with no token, and answers as the server does
    const before = told
    h.handlers.unshift(async (_r, path) => (path === '/v1/app-version' ? json(200, { upgrade: true, recommend: false, min: '9.0.0', recommended: null }) : undefined))
    expect((await h.side.api.appVersion()).upgrade).toBe(true)
    const asked = h.requests.at(-1)
    expect(asked?.url).toMatch(/\/v1\/app-version$/)
    expect(asked?.headers?.authorization).toBeUndefined()
    expect(told).toBe(before)
  })

  it('AU-ACCOUNT-76 only the server\'s own 426 counts: a 426 with another body, or another status, is not a refusal [REQ-26]', async () => {
    const { isUpgradeRequired } = await import('./side')
    expect(isUpgradeRequired(json(426, { error: 'upgrade_required' }))).toBe(true)
    expect(isUpgradeRequired({ status: 426, headers: {}, text: '<html>Upgrade Required</html>' })).toBe(false)
    expect(isUpgradeRequired(json(426, { error: 'something_else' }))).toBe(false)
    expect(isUpgradeRequired(json(400, { error: 'upgrade_required' }))).toBe(false)
  })
})
