import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref, shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { FakeClock } from '@rocks/core/ports'
import { t as words } from '@rocks/core/text'
import { LAYER } from '@rocks/core/nav'
import { FakeAlerts } from '~/lib/adapters/alerts/fake'
import { openFixtureStores } from '~/lib/adapters/storage/testing/fixtureStores'
import { OFFER_KEY } from '~/lib/alerts/offer'
import { ALERTS_KEY } from '~/lib/alerts/settings'
import { fixturePoints } from '~/lib/map/testkit'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useMarksStore } from './marks'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

// Decision I-27 in the store: when the first-start offer opens, what its buttons do, the one card at Locate, and
// exploring resumed on opening. The data store is a plain object over the real fixture databases (as alerts.test.ts).
const dataStub = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('./data', () => ({ useDataStore: () => dataStub.current }))

import { useAlertsStore } from './alerts'

let t: TestApp
let alerts: FakeAlerts
const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const active = { format: 1, current: { dataVersion: 'v', contentHash: 'h', dbName: 'places_v', pointsFile: 'points/p.pts' }, previous: null, healthyStarts: 1 }
const onMap = ref(true)
let link = false
let openedAlerts = 0

beforeEach(async () => {
  const fx = await openFixtureStores('v1')
  alerts = new FakeAlerts().setAvailable(true)
  const points = await fixturePoints()
  dataStub.current = reactive({
    places: shallowRef(fx.places),
    user: shallowRef(fx.user),
    layers: fx.places.info.layers,
    open: true,
    changes: 0,
    dataVersion: fx.places.info.dataVersion,
    loadPoints: async () => points,
  })
  t = makeTestApp({ alerts, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
  await useMarksStore(t.pinia).attach(fx.user)
  onMap.value = true
  link = false
  openedAlerts = 0
})

function store() {
  const s = useAlertsStore(t.pinia)
  s.attachNavigation({
    openPlace: async () => undefined,
    openPlaces: () => undefined,
    openWay: () => undefined,
    openAlerts: () => void openedAlerts++,
    onMap: () => onMap.value,
    openedByLink: () => link,
  })
  return s
}
const ui = () => useUiStore(t.pinia)
const seeWelcome = () => useSettingsStore(t.pinia).change({ key: 'welcomeSeen', value: true })
/** The system questions, in order. */
const asked = () => alerts.log.filter((l) => l.name === 'requestPermissions').map((l) => Object.keys(l.args as object)[0])

describe('the first-start offer in the store', () => {
  it('AU-OFFER-07 a new install: no offer while the Welcome sheet is up; it opens on the map once the sheet is closed, and asks nothing by itself [REQ-12][REQ-14]', async () => {
    const s = store()
    ui().openLayer(LAYER.WELCOME)
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    seeWelcome()
    ui().closeLayer(LAYER.WELCOME)
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(true)
    expect(alerts.calls).not.toContain('requestPermissions')
    expect(alerts.calls).not.toContain('start')
    // The decision is announced once, for the emulator scripts.
    expect(t.fakes.beacon.events.filter((e) => e.name === 'alerts-offer')).toEqual([{ name: 'alerts-offer', data: { decision: 'offer' } }])
  })

  it('AU-OFFER-08 an install from before the offer (Welcome long seen, no record) meets it right after the start [REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(true)
  })

  it('AU-OFFER-09 Turn it on asks for notifications, then location, with no other tap, and ends with exploring running; the offer never comes again [REQ-12][REQ-14]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(await s.offerActions.turnOn()).toBe('done')
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(asked()).toEqual(['notifications', 'location'])
    expect(s.state.setup.state).toBe('running')
    expect(s.state.prefs.mode).toBe('exploring')
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')
  })

  it('AU-OFFER-10 Turn it on refused: the mode stays on exploring and Nearby alerts opens, where the card says what is missing [REQ-12]', async () => {
    alerts.requestAnswers = { notifications: 'denied', location: 'precise' }
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(await s.offerActions.turnOn()).toBe('refused')
    expect(s.state.prefs.mode).toBe('exploring')
    expect(s.state.setup.state).toBe('notifications_refused')
    expect(openedAlerts).toBe(1)
  })

  it('AU-OFFER-11 Not now is remembered: the card comes at the first Locate, once, and the full offer never again [REQ-12]', async () => {
    seeWelcome()
    let s = store()
    await s.stageB()
    await flushPromises()
    s.offerActions.notNow()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('not_now')
    s.offerActions.locateUsed()
    expect(s.offerCard).toBe(true)
    s.offerActions.cardNo()
    expect(s.offerCard).toBe(false)
    s.offerActions.locateUsed()
    expect(s.offerCard).toBe(false)
    await flushPromises()
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')

    // The next start: no offer, no card.
    t = makeTestApp({ alerts, prefs: t.fakes.prefs, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
    seeWelcome()
    s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    s.offerActions.locateUsed()
    expect(s.offerCard).toBe(false)
  })

  it('AU-OFFER-12 the card\'s Turn it on shows the explanation first when it was never agreed to, and its Continue runs the set-up [REQ-12][REQ-14]', async () => {
    await t.fakes.prefs.set(OFFER_KEY, 'not_now')
    seeWelcome()
    const s = store()
    await s.stageB()
    s.offerActions.locateUsed()
    expect(await s.offerActions.cardTurnOn()).toBeNull()
    expect(ui().has(LAYER.OFFER)).toBe(true)
    expect(ui().layers.find((l) => l.kind === LAYER.OFFER)?.props).toEqual({ again: true })
    expect(alerts.calls).not.toContain('requestPermissions')
    expect(await s.offerActions.turnOn()).toBe('done')
    expect(asked()).toEqual(['notifications', 'location'])
  })

  it('AU-OFFER-14 "Start exploring" on the map: there once start-up has read the phone; the explanation the first time, then the questions and the start; after Stop it starts at once, with no question; the offer never comes again [REQ-12][REQ-14]', async () => {
    seeWelcome()
    const s = store()
    expect(s.canStart).toBe(false)
    await s.stageB()
    await flushPromises()
    s.offerActions.notNow()
    await flushPromises()
    expect([s.canStart, s.exploring]).toEqual([true, false])
    expect(await s.offerActions.startFromMap()).toBeNull()
    expect(ui().layers.find((l) => l.kind === LAYER.OFFER)?.props).toEqual({ again: true })
    expect(alerts.calls).not.toContain('requestPermissions')
    expect(await s.offerActions.turnOn()).toBe('done')
    expect(asked()).toEqual(['notifications', 'location'])
    expect([s.canStart, s.exploring, s.turning]).toEqual([false, true, null])
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')

    // Stop is said at once, before the phone has answered
    const stopping = s.offerActions.stopFromMap()
    expect(s.turning).toBe('stopping')
    await stopping
    expect([s.canStart, s.exploring, s.turning, s.state.prefs.mode]).toEqual([true, false, null, 'exploring'])
    expect(await s.offerActions.startFromMap()).toBe('done')
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(asked()).toEqual(['notifications', 'location'])
    expect(s.exploring).toBe(true)
  })

  it('AU-OFFER-17 the button does not wait for the places: tapped before they are ready it says it is starting, and it starts by itself when they are; if they never come, Nearby alerts says why [REQ-12]', async () => {
    seeWelcome()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    const give = alerts.setDataFiles.bind(alerts)
    let ready: () => void = () => undefined
    alerts.setDataFiles = async (o) => {
      await new Promise<void>((r) => (ready = r))
      return give(o)
    }
    const s = store()
    await s.controller.setMode('exploring')
    await s.controller.acceptDisclosure()
    const stage = s.stageB()
    await vi.waitFor(() => expect(s.canStart).toBe(true))
    expect(s.handedOver).toBe(false)
    expect(await s.offerActions.startFromMap()).toBe('data')
    expect([s.exploring, s.turning]).toEqual([false, 'starting'])
    ready()
    await stage
    await vi.waitFor(() => expect(s.exploring).toBe(true))
    expect(s.turning).toBeNull()
    expect(openedAlerts).toBe(0)
  })

  it('AU-OFFER-18 places that cannot be given to the phone: Start does not hang, Nearby alerts opens and says so [REQ-12]', async () => {
    seeWelcome()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    let fail: () => void = () => undefined
    alerts.setDataFiles = async () => new Promise((_r, no) => (fail = () => no(new Error('no file'))))
    const s = store()
    await s.controller.setMode('exploring')
    await s.controller.acceptDisclosure()
    const stage = s.stageB()
    await vi.waitFor(() => expect(s.canStart).toBe(true))
    await s.offerActions.startFromMap()
    fail()
    await stage
    expect([s.turning, s.exploring, openedAlerts]).toEqual([null, false, 1])
  })

  it('AU-OFFER-19 the app opened while the phone explores: the button says Stop from the first, never Start [REQ-12]', async () => {
    seeWelcome()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    alerts.status = { ...alerts.status, state: 'running', startedAtMs: 1 }
    const give = alerts.setDataFiles.bind(alerts)
    let ready: () => void = () => undefined
    alerts.setDataFiles = async (o) => {
      await new Promise<void>((r) => (ready = r))
      return give(o)
    }
    const s = store()
    await s.controller.setMode('exploring')
    await s.controller.acceptDisclosure()
    expect([s.canStart, s.exploring]).toEqual([false, false])
    const stage = s.stageB()
    await vi.waitFor(() => expect(s.exploring).toBe(true))
    expect([s.canStart, s.handedOver]).toEqual([false, false])
    ready()
    await stage
    expect(s.exploring).toBe(true)
  })

  it('AU-OFFER-16 a phone that would not stop exploring says so on the map, and the button can be tried again [REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    await s.offerActions.turnOn()
    const stop = alerts.stop.bind(alerts)
    alerts.stop = async () => Promise.reject(new Error('gone'))
    await s.offerActions.stopFromMap()
    expect(ui().toasts.map((x) => x.text)).toEqual([words('alerts.stop_failed')])
    expect([s.exploring, s.turning]).toEqual([true, null])
    alerts.stop = stop
    await s.offerActions.stopFromMap()
    expect(s.exploring).toBe(false)
  })

  it('AU-OFFER-15 "Start exploring" with a permission refused opens Nearby alerts, which says what is missing, and the button stays on the map [REQ-12]', async () => {
    alerts.requestAnswers = { notifications: 'denied', location: 'precise' }
    seeWelcome()
    const s = store()
    await s.stageB()
    await s.controller.setMode('exploring')
    await s.controller.acceptDisclosure()
    expect(await s.offerActions.startFromMap()).toBe('refused')
    expect(openedAlerts).toBe(1)
    expect([s.canStart, s.exploring]).toEqual([true, false])
  })

  it('AU-OFFER-13 never when a link or a notification opened the app, or over another screen; the record stays for a later start [REQ-12]', async () => {
    seeWelcome()
    link = true
    let s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBeNull()
    expect(t.fakes.beacon.events.filter((e) => e.name === 'alerts-offer')).toEqual([{ name: 'alerts-offer', data: { decision: 'skip' } }])

    t = makeTestApp({ alerts, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
    seeWelcome()
    link = false
    alerts.addTap({ tapId: 'cold', kind: 'status', placeIds: [] })
    s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)

    t = makeTestApp({ alerts, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
    alerts.taps = []
    seeWelcome()
    ui().openLayer(LAYER.MENU)
    s = store()
    await s.stageB()
    await flushPromises()
    ui().closeAll()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
  })

  it('AU-OFFER-14 someone who already uses alerts is never offered them [REQ-12]', async () => {
    await t.fakes.prefs.set(ALERTS_KEY, { v: 1, mode: 'whileOpen', disclosureOpenVersion: 1 })
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')
  })

  it('AU-OFFER-15 not offered where the phone cannot explore [REQ-12]', async () => {
    alerts.capabilities = { ...alerts.capabilities, platform: 'web', backgroundService: false }
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
  })
})

describe('exploring resumed on opening (I-27)', () => {
  it('AU-ALERT-107 a start after the phone stopped exploring starts it again without a question; coming back after a kill does too [REQ-12]', async () => {
    await t.fakes.prefs.set(ALERTS_KEY, { v: 1, mode: 'exploring', disclosureVersion: 1 })
    await t.fakes.prefs.set(OFFER_KEY, 'done')
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    alerts.status = { ...alerts.status, state: 'paused', pausedReason: 'restarted' }
    const s = store()
    await s.stageB()
    expect(s.state.setup.state).toBe('running')
    expect(alerts.calls).not.toContain('requestPermissions')

    t.fakes.appLife.emitBackground()
    alerts.setStatus({ state: 'paused', pausedReason: 'killed' })
    t.fakes.appLife.emitForeground()
    await vi.waitFor(() => expect(s.state.setup.state).toBe('running'))
    expect(alerts.calls.filter((c) => c === 'start')).toHaveLength(2)
  })

  it('AU-ALERT-108 stage B with the app already behind another screen starts nothing; coming to the front resumes (review 3 FA-03) [REQ-12]', async () => {
    await t.fakes.prefs.set(ALERTS_KEY, { v: 1, mode: 'exploring', disclosureVersion: 1 })
    await t.fakes.prefs.set(OFFER_KEY, 'done')
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    alerts.status = { ...alerts.status, state: 'paused', pausedReason: 'killed' }
    const s = store()
    t.fakes.appLife.emitBackground()
    await s.stageB()
    expect(s.state.visible).toBe(false)
    expect(s.state.setup.state).toBe('paused')
    expect(alerts.calls).not.toContain('start')

    t.fakes.appLife.emitForeground()
    await vi.waitFor(() => expect(s.state.setup.state).toBe('running'))
    expect(alerts.calls.filter((c) => c === 'start')).toHaveLength(1)
  })
})
