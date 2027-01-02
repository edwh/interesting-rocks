import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref, shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { FakeClock } from '@rocks/core/ports'
import type { AlertsPort } from '@rocks/core/ports'
import { LAYER } from '@rocks/core/nav'
import { FakeAlerts } from '~/lib/adapters/alerts/fake'
import { createIosAlerts } from '~/lib/adapters/alerts/ios'
import { FakePosition } from '~/lib/adapters/position/fake'
import { openFixtureStores } from '~/lib/adapters/storage/testing/fixtureStores'
import { OFFER_KEY } from '~/lib/alerts/offer'
import { fixturePoints } from '~/lib/map/testkit'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useMarksStore } from './marks'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

// Decision I-22 in the alerts store: an iPhone cannot explore with the app closed yet (no Swift of ours), so its port
// is the page's own (ios.ts: available false, platform 'ios'), driven here with a faked position. The first-start offer
// and the card at Locate then offer the while-open mode, which needs only the location question, and never exploring.
const dataStub = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('./data', () => ({ useDataStore: () => dataStub.current }))

import { useAlertsStore } from './alerts'

let t: TestApp
let position: FakePosition
let settingsOpened = 0
let openedAlerts = 0
const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const active = { format: 1, current: { dataVersion: 'v', contentHash: 'h', dbName: 'places_v', pointsFile: 'points/p.pts' }, previous: null, healthyStarts: 1 }
const onMap = ref(true)

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}

async function app(alerts: AlertsPort): Promise<void> {
  const fx = await openFixtureStores('v1')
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
  t = makeTestApp({ alerts, position, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
  await useMarksStore(t.pinia).attach(fx.user)
}

beforeEach(async () => {
  position = new FakePosition('prompt')
  settingsOpened = 0
  openedAlerts = 0
  onMap.value = true
  await app(
    createIosAlerts({
      position,
      vibrateOnce: async () => undefined,
      sleep: async () => undefined,
      openAppSettings: async () => void settingsOpened++,
      storage: memoryStorage(),
    }),
  )
})

function store() {
  const s = useAlertsStore(t.pinia)
  s.attachNavigation({
    openPlace: async () => undefined,
    openPlaces: () => undefined,
    openWay: () => undefined,
    openAlerts: () => void openedAlerts++,
    onMap: () => onMap.value,
    openedByLink: () => false,
  })
  return s
}
const ui = () => useUiStore(t.pinia)
const seeWelcome = () => useSettingsStore(t.pinia).change({ key: 'welcomeSeen', value: true })

describe('nearby alerts on an iPhone (I-22)', () => {
  it('AU-IOS-ALERT-01 the first-start offer opens and offers the while-open mode; Turn it on asks only the location question and the mode is on [REQ-20][REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(s.state.capabilities?.platform).toBe('ios')
    expect(s.offerMode).toBe('whileOpen')
    expect(ui().has(LAYER.OFFER)).toBe(true)
    await s.offerActions.turnOn()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(position.requested).toBe(1)
    expect(s.state.prefs.mode).toBe('whileOpen')
    expect(s.state.setup.state).toBe('open')
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')
  })

  it('AU-IOS-ALERT-02 after Not now, the card at the first Locate is offered once, and its Turn it on, through the offer again, is the while-open mode [REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    s.offerActions.notNow()
    await flushPromises()
    s.offerActions.locateUsed()
    expect(s.offerCard).toBe(true)
    // the explanation was never agreed to: the offer opens again first, in the while-open words
    expect(await s.offerActions.cardTurnOn()).toBeNull()
    expect(ui().has(LAYER.OFFER)).toBe(true)
    await s.offerActions.turnOn()
    expect(s.state.prefs.mode).toBe('whileOpen')
  })

  it('AU-IOS-ALERT-06 "Start exploring" on the map turns the while-open mode on, with its own explanation the first time; and Stop switches it off [REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    s.offerActions.notNow()
    await flushPromises()
    expect([s.canStart, s.exploring]).toEqual([true, false])
    expect(await s.offerActions.startFromMap()).toBeNull()
    await s.offerActions.turnOn()
    expect([s.canStart, s.exploring, s.state.prefs.mode]).toEqual([false, true, 'whileOpen'])
    await s.offerActions.stopFromMap()
    expect([s.canStart, s.exploring, s.state.prefs.mode]).toEqual([true, false, 'off'])
    // the explanation was agreed to: no second time
    expect(await s.offerActions.startFromMap()).toBe('done')
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(s.exploring).toBe(true)
  })

  it('AU-IOS-ALERT-03 a mode chosen on Nearby alerts and refused location stays chosen, and the card\'s fix opens the app\'s page in Settings [REQ-12]', async () => {
    position.requestAnswer = 'denied'
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    await s.chain.choose('whileOpen')
    await s.chain.acceptDisclosure()
    expect(s.state.prefs.mode).toBe('whileOpen')
    expect(s.state.setup.state).toMatch(/location/)
    expect(await s.controller.openSettings('location')).toBe(true)
    expect(settingsOpened).toBe(1)
  })

  it('AU-IOS-ALERT-07 the offer says Continue alone while the phone will ask; a no to that question is the answer: alerts off, no screen opened, not offered again (Apple 5.1.1(iv), I-100) [REQ-12][REQ-14]', async () => {
    position.requestAnswer = 'denied'
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(s.asksPlainly).toBe(true)
    await s.offerActions.turnOn()
    expect(position.requested).toBe(1)
    expect(s.state.prefs.mode).toBe('off')
    expect(openedAlerts).toBe(0)
    expect(s.asksPlainly).toBe(false)
    expect(await t.fakes.prefs.get(OFFER_KEY, null)).toBe('done')
    // Start exploring, tapped later, is the person's own wish: Nearby alerts says what is missing
    await s.offerActions.startFromMap()
    if (ui().has(LAYER.OFFER)) await s.offerActions.turnOn()
    expect(position.requested).toBe(1)
    expect(openedAlerts).toBe(1)
  })

  it('AU-IOS-ALERT-08 location already allowed: no question follows, so the offer keeps Not now (I-100) [REQ-12][REQ-14]', async () => {
    position.setPermission('granted')
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(true)
    expect(s.asksPlainly).toBe(false)
  })

  it('AU-IOS-ALERT-09 location refused before the offer: it is not shown (I-100) [REQ-12][REQ-14]', async () => {
    position.setPermission('denied')
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    expect(ui().has(LAYER.OFFER)).toBe(false)
    expect(position.requested).toBe(0)
  })

  it('AU-IOS-ALERT-10 location allowed at Locate after the start: the explanation at Start exploring knows that no question follows (I-100) [REQ-12]', async () => {
    seeWelcome()
    const s = store()
    await s.stageB()
    await flushPromises()
    s.offerActions.notNow()
    position.setPermission('granted')
    expect(await s.offerActions.startFromMap()).toBeNull()
    expect(s.asksPlainly).toBe(false)
  })

  it('AU-IOS-ALERT-04 a browser is still offered nothing; Android still offers exploring [REQ-12]', async () => {
    const web = new FakeAlerts().setAvailable(true)
    web.capabilities = { ...web.capabilities, platform: 'web', backgroundService: false }
    await app(web)
    seeWelcome()
    let s = store()
    await s.stageB()
    expect(s.offerMode).toBeNull()
    const android = new FakeAlerts().setAvailable(true)
    android.capabilities = { ...android.capabilities, platform: 'android', backgroundService: true }
    await app(android)
    s = store()
    await s.stageB()
    expect(s.offerMode).toBe('exploring')
    // Google asks for a way out on the explanation: Android keeps it
    expect(s.asksPlainly).toBe(false)
  })
})
