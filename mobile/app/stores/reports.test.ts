import { describe, expect, it } from 'vitest'
import type { Presence } from '@rocks/core/api'
import { newDraftState } from '~/lib/reports/drafts'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { PLACE } from '~/lib/reports/testkit'
import { openFixtureStores } from '~/lib/adapters/storage/testing/fixtureStores'
import { useConnectivityStore } from './connectivity'
import { useDataStore } from './data'
import { useReportsStore } from './reports'

const ID = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51'
const AT: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }

async function entered(store: ReturnType<typeof useReportsStore>, nowMs: number) {
  const s = newDraftState({ id: ID, place: PLACE, day: '2026-12-08', nowMs })
  s.draft = { ...s.draft, outcome: 'found', note: 'Moss.' }
  await store.saveDraft(s, true)
  return s
}

describe('useReportsStore', () => {
  it('AU-RSTORE-01 start reads the list and registers the community and suggestion jobs once, however often it is called [REQ-08][REQ-11]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    await store.start()
    expect(store.loaded).toBe(true)
    expect(env.access.jobs.map((j) => j.name).sort()).toEqual(['community', 'suggestions'])
  })

  it('AU-RSTORE-02 with no server address no job is registered and the list still works [REQ-08]', async () => {
    const env = await makeStoreEnv({ configured: false, signedIn: false })
    const store = useReportsStore()
    await store.start()
    expect(env.access.jobs).toEqual([])
    expect(store.loaded).toBe(true)
  })

  it('AU-RSTORE-03 submitting writes the report, sends it, and the list shows it as sent [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    const s = await entered(store, env.fakes.clock.now())
    expect(await store.submit(s, AT)).toEqual({ kind: 'sent' })
    expect(store.items.map((i) => [i.id, i.status])).toEqual([[ID, 'sent']])
    expect(store.waiting).toEqual([])
  })

  it('AU-RSTORE-04 signed out, nothing is kept: the draft is not saved and Send writes nothing (I-25) [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv({ signedIn: false })
    const store = useReportsStore()
    await store.start()
    const s = await entered(store, env.fakes.clock.now())
    expect(await store.submit(s, AT)).toEqual({ kind: 'needs_signin' })
    await store.refresh()
    expect(store.items).toEqual([])
    expect(store.waitingToSend).toBe(0)
    expect(store.hasFailed).toBe(false)
  })

  it('AU-RSTORE-05 a draft shows in the waiting group until it is sent or deleted, and delete can be undone [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    await entered(store, env.fakes.clock.now())
    await store.refresh()
    expect(store.waiting.map((i) => i.status)).toEqual(['draft'])
    const undo = await store.remove(ID)
    expect(store.items).toEqual([])
    await undo?.()
    expect(store.items.map((i) => i.id)).toEqual([ID])
  })

  it('AU-RSTORE-06 withdrawing a sent report updates the list at once [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    await store.submit(await entered(store, env.fakes.clock.now()), AT)
    await store.withdraw(ID)
    expect(store.items[0]?.status).toBe('withdrawn')
    expect(env.server.withdrawCalls).toEqual([ID])
  })

  it('AU-RSTORE-07 the news from the server changes the status, and checking is on only while it asks [REQ-08][REQ-10]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    await store.submit(await entered(store, env.fakes.clock.now()), AT)
    env.server.review(ID, [{ part: 'note', review: 'accepted' }])
    const p = store.refreshNews(true)
    expect(store.checking).toBe(true)
    expect(await p).toBe('ok')
    expect(store.checking).toBe(false)
    expect(store.items[0]?.status).toBe('accepted')
    expect(store.newsAt).not.toBeNull()
  })

  it('AU-RSTORE-08 a failure to fetch the news is reported, not thrown [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    env.server.listFails = new Error('boom')
    expect(await store.refreshNews(true)).toBe('failed')
    expect(store.checking).toBe(false)
  })

  it('AU-RSTORE-09 opening a place card gives its cached community status, then a fresh one when online [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    env.server.statuses.set({ id: 'plaques-1', found: { n: 1, last: '2026-11-12' } })
    await store.watchPlace('plaques-1')
    expect(store.community.get('plaques-1')).toEqual({ status: { id: 'plaques-1', found: { n: 1, last: '2026-11-12' } }, fetchedAt: env.fakes.clock.now() })
    expect(env.server.statuses.statusCalls).toEqual([['plaques-1']])
  })

  it('AU-RSTORE-10 offline, the cached status is shown and nothing is asked [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    env.server.statuses.set({ id: 'plaques-1', found: { n: 2, last: '2026-11-12' } })
    await store.watchPlace('plaques-1')
    useConnectivityStore().online = false
    env.fakes.clock.advance(3 * 3600_000)
    await store.watchPlace('plaques-1')
    expect(store.community.get('plaques-1')?.status?.found?.n).toBe(2)
    expect(env.server.statuses.statusCalls).toHaveLength(1)
  })

  it('AU-RSTORE-12 a place never asked about, with no connection, is unknown: the card says so [REQ-08]', async () => {
    await makeStoreEnv()
    const store = useReportsStore()
    await store.start()
    useConnectivityStore().online = false
    await store.watchPlace('wells-2')
    expect(store.community.get('wells-2')).toBeNull()
  })

  it('AU-RSTORE-11 before the user database is open nothing is read and nothing throws [REQ-08]', async () => {
    await makeStoreEnv({ userOpen: false })
    const store = useReportsStore()
    await store.start()
    expect(store.loaded).toBe(false)
    expect(await store.forPlace('plaques-1')).toEqual([])
  })

  it('AU-RSTORE-20 a correction on the map is thanked for once: not while it waits, then until the note is closed, and not again after [REQ-08][REQ-10]', async () => {
    const env = await makeStoreEnv()
    const { places } = await openFixtureStores()
    useDataStore().places = places
    const store = useReportsStore()
    await store.start()
    await store.submit(await entered(store, env.fakes.clock.now()), AT)
    env.server.review(ID, [{ part: 'note', review: 'pending' }])
    await store.lookForThanks()
    expect(env.server.listCalls).toBe(1)
    expect(store.thanks).toBeNull()

    // accepted, and due: still nothing to say, and the server is not asked again within the hour
    env.server.review(ID, [{ part: 'note', review: 'accepted', map: 'due' }])
    await store.lookForThanks()
    expect(env.server.listCalls).toBe(1)
    env.fakes.clock.advance(61 * 60_000)
    await store.lookForThanks()
    expect(env.server.listCalls).toBe(2)
    expect(store.thanks).toBeNull()

    env.server.review(ID, [{ part: 'note', review: 'accepted', map: 'live' }])
    env.fakes.clock.advance(61 * 60_000)
    await store.lookForThanks()
    expect(store.thanks).toEqual({ places: [{ placeId: PLACE.id, name: PLACE.name }], here: false, keys: [`${ID}:note`] })
    // it is there again until it is closed; and with nothing left to wait for, the server is not asked any more
    env.fakes.clock.advance(61 * 60_000)
    await store.lookForThanks()
    expect(store.thanks).not.toBeNull()
    expect(env.server.listCalls).toBe(3)
    await store.closeThanks()
    expect(store.thanks).toBeNull()
    await store.lookForThanks()
    expect(store.thanks).toBeNull()
  })

  it('AU-RSTORE-21 opening the app asks the server nothing with no report to hear about, with no connection or signed out; a failure is tried again the next time [REQ-08]', async () => {
    const env = await makeStoreEnv()
    useDataStore().places = (await openFixtureStores()).places
    const store = useReportsStore()
    await store.lookForThanks()
    expect(env.server.listCalls).toBe(0)
    await store.submit(await entered(store, env.fakes.clock.now()), AT)
    useConnectivityStore().online = false
    await store.lookForThanks()
    expect(env.server.listCalls).toBe(0)
    useConnectivityStore().online = true
    env.server.listFails = new Error('boom')
    await store.lookForThanks()
    env.server.listFails = null
    env.server.review(ID, [{ part: 'note', review: 'accepted', map: 'live' }])
    env.fakes.clock.advance(2 * 60_000)
    await store.lookForThanks()
    expect(store.thanks?.keys).toEqual([`${ID}:note`])
  })
})
