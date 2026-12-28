import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { FakeClock } from '@rocks/core/ports'
import type { AlertModel, PlacesStore, UserStore } from '@rocks/core/ports'
import { FakeAlerts } from '~/lib/adapters/alerts/fake'
import { openFixtureStores } from '~/lib/adapters/storage/testing/fixtureStores'
import { ALERTS_KEY } from '~/lib/alerts/settings'
import { fixturePoints } from '~/lib/map/testkit'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { signInForTest, signOutForTest } from '~/lib/account/testSignIn'
import { useMarksStore } from './marks'
import { useAccountStore } from './account'
import { useUiStore } from './ui'

// The store joins the controller to the other stores. The data store is replaced by a plain object over the real fixture
// databases, so the test asks real questions without opening the whole data service.
const dataStub = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('./data', () => ({ useDataStore: () => dataStub.current }))

import { useAlertsStore } from './alerts'

let t: TestApp
let alerts: FakeAlerts
let places: PlacesStore
let user: UserStore
const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const active = { format: 1, current: { dataVersion: 'v', contentHash: 'h', dbName: 'places_v', pointsFile: 'points/p.pts' }, previous: null, healthyStarts: 1 }

beforeEach(async () => {
  const fx = await openFixtureStores('v1')
  places = fx.places
  user = fx.user
  alerts = new FakeAlerts().setAvailable(true)
  alerts.setPermissions({ notifications: 'granted', location: 'precise' })
  const points = await fixturePoints()
  dataStub.current = reactive({
    places: shallowRef(places),
    user: shallowRef(user),
    layers: places.info.layers,
    open: true,
    changes: 0,
    dataVersion: places.info.dataVersion,
    loadPoints: async () => points,
  })
  t = makeTestApp({ alerts, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
  await useMarksStore(t.pinia).attach(user)
})

describe('the alerts store', () => {
  it('AU-ALERT-90 stage B reads the saved choices, hands over in order, takes the status and never prompts [REQ-12]', async () => {
    await t.fakes.prefs.set(ALERTS_KEY, { v: 1, mode: 'exploring', disclosureVersion: 1, settings: { nearness: 'close' } })
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    expect(s.state.loaded).toBe(true)
    expect(s.mode).toBe('exploring')
    expect(alerts.calls).not.toContain('requestPermissions')
    const names = alerts.log.map((l) => l.name).filter((n) => ['configure', 'setDataFiles', 'drainOutbox', 'setMarks', 'takeTaps', 'getStatus'].includes(n))
    // (the status is read again afterwards, with the capabilities and permissions, which are reads)
    // The phone is read first, for the map's button (ux.md S-03), which changes nothing; then the hand-over in its order.
    expect(names.slice(0, 7)).toEqual(['getStatus', 'configure', 'setDataFiles', 'drainOutbox', 'setMarks', 'takeTaps', 'getStatus'])
    expect(alerts.settings).toMatchObject({ nearness: 'close', units: 'mi' })
    expect(s.setup.state).toBe('ready')
    // exploring is chosen but not running: the menu says it is ready to start, not "Exploring"
    expect(s.menuState).toBe('ready')
  })

  it('AU-ALERT-91 a Mark visited from a notification becomes a visited mark with the source notification, once, and the marks store shows it [REQ-12][REQ-09]', async () => {
    const place = (await places.byNumber(1))!
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 1000, snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })
    signInForTest(t.pinia)
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    expect(alerts.canMarkVisited).toBe(true)
    expect(useMarksStore(t.pinia).visitedIds.has(place.id)).toBe(true)
    expect((await user.visitedPage(10, 0))[0]).toMatchObject({ placeId: place.id, source: 'notification' })
    expect(alerts.outbox).toEqual([])
    // the plugin was given the visit as a mark
    expect(alerts.marks.visited).toEqual([place.id])
    // a later start-up finds nothing to apply
    const before = (await user.visitedPage(10, 0)).length
    await s.stageB()
    expect((await user.visitedPage(10, 0)).length).toBe(before)
  })

  it('AU-ALERT-92 the nearby card goes when the card of the same place opens, and is not shown while it is open; another place, or several, still show [REQ-12]', async () => {
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    const ui = useUiStore(t.pinia)
    const model = (id: string, kind = 'single') => ({ kind, places: [{ placeId: id, name: id, layerKey: 'wells', lat5: 1, lon5: 2 }] }) as unknown as AlertModel
    s.controller.showCard(model('well-1'))
    expect(s.card).not.toBeNull()
    ui.openLayer(LAYER.CARD, { key: 'well-1', props: { placeId: 'well-1' } })
    await flushPromises()
    expect(s.card).toBeNull()
    s.controller.showCard(model('well-1'))
    await flushPromises()
    expect(s.card).toBeNull()
    s.controller.showCard(model('well-2'))
    await flushPromises()
    expect(s.card?.places[0]?.placeId).toBe('well-2')
    s.controller.showCard(model('well-1', 'cluster'))
    await flushPromises()
    expect(s.card?.kind).toBe('cluster')
  })

  it('AU-ALERT-91b signed out (or before stage B restores the sign-in): the plugin is told marking is not allowed and a waiting notification visit writes nothing; signed in, the plugin is told and the visit is applied (I-25) [REQ-12][REQ-09]', async () => {
    const place = (await places.byNumber(1))!
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 1000, snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    expect(alerts.canMarkVisited).toBe(false)
    expect(useMarksStore(t.pinia).visitedIds.has(place.id)).toBe(false)
    expect(await user.visitedPage(10, 0)).toEqual([])
    expect(alerts.outbox).toHaveLength(1)
    signInForTest(t.pinia)
    await vi.waitFor(() => expect(alerts.canMarkVisited).toBe(true))
    await vi.waitFor(() => expect(useMarksStore(t.pinia).visitedIds.has(place.id)).toBe(true))
    expect(alerts.outbox).toEqual([])
    // Signed out again: the plugin is told at once.
    signOutForTest(t.pinia)
    await vi.waitFor(() => expect(alerts.canMarkVisited).toBe(false))
  })

  it('AU-ALERT-91c the sign-in restored while stage B\'s hand-over is still under way: the plugin is told marking is allowed, for that account, and the waiting notification visit is applied before stage B ends (EM-ALERT-05) [REQ-12][REQ-09]', async () => {
    const place = (await places.byNumber(1))!
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 1000, account: 'sync-test', snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })
    // The account side runs beside the alerts in stage B: here its remembered sign-in lands after the drain, before stage B ends.
    const take = alerts.takeTaps
    alerts.takeTaps = async () => {
      signInForTest(t.pinia)
      return take()
    }
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    await vi.waitFor(() => expect(alerts.canMarkVisited).toBe(true))
    expect(alerts.markAccount).toBe('sync-test')
    await vi.waitFor(() => expect(alerts.outbox).toEqual([]))
    expect((await user.visitedPage(10, 0))[0]).toMatchObject({ placeId: place.id, source: 'notification' })
    expect(useMarksStore(t.pinia).visitedIds.has(place.id)).toBe(true)
  })

  it('AU-ALERT-91d a change of account without a sign-out between tells the plugin the new account, and a visit tapped under the old one waits for it (I-36) [REQ-12][REQ-09]', async () => {
    signInForTest(t.pinia)
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    expect(alerts.markAccount).toBe('sync-test')
    const place = (await places.byNumber(1))!
    useAccountStore(t.pinia).account = { email: 'b@example.org', createdDay: '2026-12-02', reviewer: false, syncId: 'sync-b' }
    await vi.waitFor(() => expect(alerts.markAccount).toBe('sync-b'))
    expect(alerts.canMarkVisited).toBe(true)
    const drains = () => alerts.calls.filter((c) => c === 'drainOutbox').length
    await new Promise((r) => setTimeout(r, 20))
    const n0 = drains()
    alerts.addOutboxRow({ placeId: place.id, atMs: NOON - 1000, account: 'sync-test', snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } })
    await vi.waitFor(() => expect(drains()).toBeGreaterThan(n0))
    await new Promise((r) => setTimeout(r, 20))
    expect(alerts.outbox).toHaveLength(1)
    expect(alerts.acked.outbox).toEqual([])
    expect(await user.visitedPage(10, 0)).toEqual([])
    // Signed out, the plugin keeps no account.
    signOutForTest(t.pinia)
    await vi.waitFor(() => expect(alerts.canMarkVisited).toBe(false))
    expect(alerts.markAccount).toBe(null)
  })

  it('AU-ALERT-92 taps are opened after the screens are attached, on a cold start and a warm one, each once, and acknowledged [REQ-12]', async () => {
    const opened: string[] = []
    const s = useAlertsStore(t.pinia)
    s.attachNavigation({
      openPlace: async (id) => void opened.push(`place:${id}`),
      openPlaces: (ids) => void opened.push(`places:${ids.join(',')}`),
      openWay: (id) => void opened.push(`way:${id}`),
      openAlerts: () => void opened.push('alerts'),
    })
    // cold: waiting when the page starts
    alerts.addTap({ tapId: 'cold', placeIds: ['p1'] })
    await s.stageB()
    expect(opened).toEqual(['place:p1'])
    // warm: the page is alive, the tap is an event, and it is also still waiting to be taken
    alerts.addTap({ tapId: 'warm', kind: 'places', placeIds: ['p2', 'p3'] }, true)
    await vi.waitFor(() => expect(opened).toEqual(['place:p1', 'places:p2,p3']))
    await s.stageB()
    expect(opened).toEqual(['place:p1', 'places:p2,p3'])
    expect(alerts.acked.taps).toEqual(['cold', 'warm'])
  })

  it('AU-ALERT-92b coming back to the front applies and acknowledges a notification visit left in the outbox, and opens a tap nobody took [REQ-12][REQ-09]', async () => {
    const opened: string[] = []
    const s = useAlertsStore(t.pinia)
    s.attachNavigation({
      openPlace: async (id) => void opened.push(`place:${id}`),
      openPlaces: () => undefined,
      openWay: () => undefined,
      openAlerts: () => undefined,
    })
    signInForTest(t.pinia)
    await s.stageB()
    const place = (await places.byNumber(1))!
    // while the page could not take the event, a row and a tap were left native (no outboxChanged, no notificationTapped)
    alerts.outbox.push({ id: 'row-1', seq: 1, placeId: place.id, atMs: NOON - 1000, snapshot: { name: place.name, layerKey: 'wells', lat5: place.lat5, lon5: place.lon5 } } as never)
    alerts.taps.push({ tapId: 'late', kind: 'place', placeIds: ['p9'], navigate: false, atMs: NOON } as never)
    t.fakes.appLife.emitBackground()
    t.fakes.appLife.emitForeground()
    await vi.waitFor(() => expect(useMarksStore(t.pinia).visitedIds.has(place.id)).toBe(true))
    expect(alerts.outbox).toEqual([])
    expect(alerts.acked.outbox).toEqual(['row-1'])
    expect(alerts.marks.visited).toContain(place.id)
    await vi.waitFor(() => expect(opened).toEqual(['place:p9']))
    expect(alerts.acked.taps).toEqual(['late'])
    // a second foreground with nothing waiting does nothing more
    t.fakes.appLife.emitForeground()
    await vi.waitFor(() => expect(alerts.calls.filter((c) => c === 'takeTaps').length).toBeGreaterThan(1))
    expect(opened).toEqual(['place:p9'])
  })

  it('AU-ALERT-93 in a browser nothing native is called; the while-open mode needs the places open and the phone location allowed [REQ-12]', async () => {
    const browser = new FakeAlerts()
    browser.setAvailable(false)
    t = makeTestApp({ alerts: browser, clock: new FakeClock({ nowMs: NOON }) })
    await useMarksStore(t.pinia).attach(user)
    const s = useAlertsStore(t.pinia)
    await s.stageB()
    // an unavailable port answers nothing: the page still starts, with the mode off
    expect(s.mode).toBe('off')
    expect(browser.calls).not.toContain('configure')
    expect(browser.calls).not.toContain('drainOutbox')
    expect(s.menuState).toBe('off')
  })

  it('AU-ALERT-94 a failure in stage B is logged and never thrown; the app still starts [REQ-12]', async () => {
    alerts.setFailing(true)
    const s = useAlertsStore(t.pinia)
    await expect(s.stageB()).resolves.toBeUndefined()
    expect(s.state.loaded).toBe(true)
    expect(t.fakes.log.find('could not')).not.toHaveLength(0)
  })
})
