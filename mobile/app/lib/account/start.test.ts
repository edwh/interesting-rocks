import { describe, expect, it, vi } from 'vitest'
import { reactive, shallowRef } from 'vue'
import { makeTestApp } from '~/lib/storeTestkit'
import { DEFAULT_DELAYS } from '~/lib/testhooks'
import { useAccountStore } from '~/stores/account'
import { useMarksStore } from '~/stores/marks'
import { useSyncStore } from '~/stores/sync'
import { harness, settle, SERVER } from './testkit'
import type { Harness } from './testkit'

const dataStub = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('~/stores/data', () => ({ useDataStore: () => dataStub.current }))

import { startAccount } from './start'

const snap = (id: string) => ({ placeId: id, name: id, layer: 'rocks', lat5: 5100000, lon5: -100000 })

/** The stores over the harness's services and user database, then stage B's account step. */
async function boot(serverUrl = SERVER) {
  const h: Harness = await harness({ serverUrl })
  const app = makeTestApp({ ...h.fake.services })
  const swapHooks: unknown[] = []
  dataStub.current = reactive({ user: shallowRef(h.user), places: null, swapHooks, addSwapHook: (hook: unknown) => (swapHooks.push(hook), () => undefined) })
  const marks = useMarksStore(app.pinia)
  await marks.attach(h.user)
  const side = await startAccount({ services: app.services, pinia: app.pinia, delays: DEFAULT_DELAYS, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit' })
  const flush = async () => {
    await side.engine.idle()
    for (let i = 0; i < 400; i++) await Promise.resolve()
    await side.engine.idle()
  }
  await flush()
  return { h, app, side, marks, account: useAccountStore(app.pinia), sync: useSyncStore(app.pinia), flush }
}

describe('startAccount (stage B)', () => {
  it('AU-ACCOUNT-60 builds the side over the open user database, gives it to the stores, registers this phone by its model, asks the version rule, and sends nothing else signed out [REQ-07][REQ-14][REQ-26]', async () => {
    const { h, account, sync } = await boot()
    expect(account.ready).toBe(true)
    expect(account.signedIn).toBe(false)
    expect(sync.registry.jobs.map((j) => j.name).slice(0, 6)).toEqual(['device', 'outbox', 'photos', 'places', 'comments', 'marks'])
    // the data store runs the side's step after each swap of the places (new-places.md 3.4)
    expect((dataStub.current as { swapHooks: unknown[] }).swapHooks).toHaveLength(1)
    expect(h.wire.filter((w) => w === 'POST /v1/devices')).toHaveLength(1)
    expect(JSON.parse(h.requests.find((r) => r.url.endsWith('/v1/devices'))!.body!)).toMatchObject({ label: 'Pixel 8' })
    // and the rule for this version (REQ-26), asked once at start with no token
    expect(h.wire.filter((w) => w === 'GET /v1/app-version')).toHaveLength(1)
    expect(h.requests.find((r) => r.url.endsWith('/v1/app-version'))!.headers?.authorization).toBeUndefined()
    expect(h.wire.filter((w) => w !== 'POST /v1/devices' && w !== 'GET /v1/me' && w !== 'GET /v1/app-version')).toEqual([])
  })

  it('AU-ACCOUNT-61 a mark made while signed in is sent without a tap; rows read again after a pull do not send another sync [REQ-08][REQ-09]', async () => {
    const { h, account, marks, side, flush } = await boot()
    await account.submit('me@example.org')
    await h.auth.request({ method: 'POST', url: `${SERVER}v1/auth/approve`, body: JSON.stringify({ link: h.auth.linkIn(), code: h.auth.codeOf(h.auth.linkIn()) }), timeoutMs: 1000 })
    h.fake.fakes.clock.advance(3000)
    await settle(h)
    await flush()
    expect(account.signedIn).toBe(true)
    const asked = vi.spyOn(side.engine, 'trigger')
    const before = h.syncs.length
    await marks.markVisited(snap('here'))
    expect(asked.mock.calls).toEqual([['enqueue']])
    h.fake.fakes.clock.advance(DEFAULT_DELAYS.syncEnqueueDebounceMs)
    await flush()
    expect(h.syncs.length).toBeGreaterThan(before)
    expect(h.syncs.at(-1)!.items.map((r) => [r.kind, r.placeId, r.present])).toEqual([['visited', 'here', true]])
    // a visit made on another phone is pulled: the marks store shows it, and reading it again asks for no further sync
    h.model.seed({ kind: 'visited', placeId: 'there', present: true, day: '2026-11-11', at: h.fake.fakes.clock.now() - 9000, device: 'other-phone', name: 'There', layer: 'rocks', pos: [51.1, -0.1] })
    asked.mockClear()
    side.engine.trigger('manual')
    await flush()
    expect(marks.visitedIds.has('there')).toBe(true)
    expect(asked.mock.calls).toEqual([['manual']])
  })

  it('AU-ACCOUNT-62 with no server address it starts quietly: nothing on the wire, the access says not configured [REQ-07]', async () => {
    const { h, account, marks, flush } = await boot('')
    expect(account.configured).toBe(false)
    await marks.markVisited(snap('here'))
    h.fake.fakes.clock.advance(60000)
    await flush()
    expect(h.wire).toEqual([])
  })
})
