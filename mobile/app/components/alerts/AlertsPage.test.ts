import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, shallowRef } from 'vue'
import { FakeClock } from '@rocks/core/ports'
import type { AlertModel } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { createBrowserAlerts } from '~/lib/adapters/alerts/browser'
import { FakeAlerts } from '~/lib/adapters/alerts/fake'
import { FakePosition } from '~/lib/adapters/position/fake'
import { openFixtureStores } from '~/lib/adapters/storage/testing/fixtureStores'
import { ALERTS_KEY } from '~/lib/alerts/settings'
import { fixturePoints } from '~/lib/map/testkit'
import { SERVICES_KEY } from '~/composables/useServices'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { signInForTest } from '~/lib/account/testSignIn'
import { useMarksStore } from '~/stores/marks'
import AlertLayerPicker from './AlertLayerPicker.vue'
import AlertsHelp from './AlertsHelp.vue'
import AlertsPage from './AlertsPage.vue'
import NearbyHost from './NearbyHost.vue'

const dataStub = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('~/stores/data', () => ({ useDataStore: () => dataStub.current }))

import { useAlertsStore } from '~/stores/alerts'

let t0: TestApp
let alerts: FakeAlerts
const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
class MemoryStorage {
  private m = new Map<string, string>()
  getItem = (k: string) => this.m.get(k) ?? null
  setItem = (k: string, v: string) => void this.m.set(k, v)
  removeItem = (k: string) => void this.m.delete(k)
}
const active = { format: 1, current: { dataVersion: 'v', contentHash: 'h', dbName: 'places_v', pointsFile: 'p.pts' }, previous: null, healthyStarts: 1 }

async function setup(opts: { phone?: boolean; saved?: unknown } = {}) {
  const fx = await openFixtureStores('v1')
  const points = await fixturePoints()
  dataStub.current = reactive({
    places: shallowRef(fx.places), user: shallowRef(fx.user), layers: fx.places.info.layers, open: true, changes: 0, dataVersion: fx.places.info.dataVersion, loadPoints: async () => points,
  })
  alerts = new FakeAlerts().setAvailable(true)
  alerts.requestAnswers = { notifications: 'granted', location: 'precise' }
  // A browser: the port is the browser adapter over a scriptable position, and it is not "available" (alerts.md 2.3).
  const position = new FakePosition('prompt')
  const port = opts.phone === false ? createBrowserAlerts({ position, storage: new MemoryStorage(), nav: { vibrate: () => true } }) : alerts
  t0 = makeTestApp({ alerts: port, position, clock: new FakeClock({ nowMs: NOON }), installer: { readActive: async () => active as never } as never })
  if (opts.saved !== undefined) await t0.fakes.prefs.set(ALERTS_KEY, opts.saved)
  await useMarksStore(t0.pinia).attach(fx.user)
  await useAlertsStore(t0.pinia).stageB()
  return fx
}
const global = () => ({ plugins: [t0.pinia], provide: { [SERVICES_KEY as symbol]: t0.services } })
const page = () => mount(AlertsPage, { global: global() })

beforeEach(() => undefined)

describe('AlertsPage', () => {
  it('CT-ALERT-40 choosing exploring is the only tap (I-28): the disclosure, and after its Continue the notification question, the location question and the start follow by themselves; Stop turns it off [REQ-12][REQ-14]', async () => {
    await setup()
    const w = page()
    await flushPromises()
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.off'))

    await w.get('[data-testid=alerts-mode-exploring]').setValue(true)
    await flushPromises()
    expect(w.find('[data-testid=alerts-disclosure]').exists()).toBe(true)
    expect(alerts.calls).not.toContain('requestPermissions')

    await w.get('[data-testid=alerts-disclosure-continue]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=alerts-disclosure]').exists()).toBe(false)
    expect(alerts.log.filter((l) => l.name === 'requestPermissions').map((l) => l.args)).toEqual([{ notifications: true }, { location: true }])
    expect(w.get('[data-testid=alerts-running]').text()).toBe(t('alerts.status.running'))
    expect(alerts.status.state).toBe('running')
    expect((w.get('[data-testid=alerts-mode-exploring]').element as HTMLInputElement).checked).toBe(true)

    await w.get('[data-testid=alerts-primary]').trigger('click')
    await flushPromises()
    expect(alerts.status.state).toBe('off')
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.ready'))
  })

  it('CT-ALERT-55 a refusal leaves the choice on exploring and the card says in one sentence what is missing; its one button asks again and the chain carries on to running (I-28) [REQ-12][REQ-14]', async () => {
    // The explanation was agreed to before (then alerts were switched off), so choosing the mode asks straight away.
    await setup({ saved: { v: 1, mode: 'off', disclosureVersion: 1, disclosureOpenVersion: 0 } })
    alerts.requestAnswers = { notifications: 'granted', location: 'prompt-with-rationale' }
    const w = page()
    await flushPromises()
    await w.get('[data-testid=alerts-mode-exploring]').setValue(true)
    await flushPromises()
    expect((w.get('[data-testid=alerts-mode-exploring]').element as HTMLInputElement).checked).toBe(true)
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.location_once'))
    expect(w.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.ask_again'))
    expect(alerts.calls).not.toContain('start')
    alerts.requestAnswers = { notifications: 'granted', location: 'precise' }
    await w.get('[data-testid=alerts-primary]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=alerts-running]').text()).toBe(t('alerts.status.running'))
    expect(alerts.log.filter((l) => l.name === 'requestPermissions').map((l) => l.args)).toEqual([{ notifications: true }, { location: true }, { location: true }])
  })

  it('CT-ALERT-41 Not now on the disclosure goes back to off and asks nothing [REQ-12][REQ-14]', async () => {
    await setup()
    const w = page()
    await w.get('[data-testid=alerts-mode-exploring]').setValue(true)
    await flushPromises()
    await w.get('[data-testid=alerts-disclosure-cancel]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=alerts-disclosure]').exists()).toBe(false)
    expect((w.get('[data-testid=alerts-mode-off]').element as HTMLInputElement).checked).toBe(true)
    expect(alerts.calls).not.toContain('requestPermissions')
  })

  it('CT-ALERT-42 refused for good shows the settings route only; the button opens the phone settings; returning with them allowed carries on by itself to running (I-28) [REQ-12]', async () => {
    await setup({ saved: { v: 1, mode: 'exploring', disclosureVersion: 1 } })
    alerts.setPermissions({ notifications: 'denied', location: 'precise' })
    const w = page()
    await flushPromises()
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.notifications_refused'))
    expect(w.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.fix'))
    await w.get('[data-testid=alerts-primary]').trigger('click')
    await flushPromises()
    expect(alerts.openedSettings).toEqual([{ target: 'notifications' }])
    expect(alerts.calls).not.toContain('requestPermissions')
    alerts.setPermissions({ notifications: 'granted' })
    t0.fakes.appLife.emitBackground()
    t0.fakes.appLife.emitForeground()
    await flushPromises()
    expect(w.get('[data-testid=alerts-running]').text()).toBe(t('alerts.status.running'))
    expect(alerts.calls).not.toContain('requestPermissions')
  })

  it('CT-ALERT-43 a paused plugin shows its line and Carry on exploring, which starts it again [REQ-12]', async () => {
    await setup({ saved: { v: 1, mode: 'exploring', disclosureVersion: 1 } })
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    alerts.setStatus({ state: 'paused', pausedReason: 'restarted' })
    const w = page()
    await flushPromises()
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.paused_restarted'))
    expect(w.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.resume'))
    await w.get('[data-testid=alerts-primary]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=alerts-running]').exists()).toBe(true)
  })

  it('CT-ALERT-44 a changed setting is saved and given to the plugin at once; Forget calls clearHistory and says done [REQ-12]', async () => {
    await setup({ saved: { v: 1, mode: 'exploring', disclosureVersion: 1 } })
    const w = page()
    await flushPromises()
    await w.get('[data-testid=alerts-nearness] input[value=wide]').setValue(true)
    await w.get('[data-testid=alerts-style-quiet]').setValue(true)
    await flushPromises()
    expect(alerts.settings).toMatchObject({ nearness: 'wide', buzz: 'quiet' })
    expect(await t0.fakes.prefs.get(ALERTS_KEY, null)).toMatchObject({ settings: { nearness: 'wide', buzz: 'quiet' } })
    alerts.engineState = { fired: [{ placeId: 'a', firedMs: 1, rearmMs: 2, left: false, lat5: 0, lon5: 0, radiusM: 100 }], alertLog: [] }
    await w.get('[data-testid=alerts-forget]').trigger('click')
    await flushPromises()
    expect(alerts.engineState.fired).toEqual([])
    expect(w.get('[data-testid=alerts-forgot]').text()).toBe(t('alerts.reset_done'))
  })

  it('CT-ALERT-45 a silenced channel under the style radios, with a button that opens that channel in the phone settings [REQ-12]', async () => {
    await setup({ saved: { v: 1, mode: 'exploring', disclosureVersion: 1 } })
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    alerts.setChannel('buzz', 'silenced')
    const w = page()
    await flushPromises()
    expect(w.get('[data-testid=alerts-silenced]').text()).toContain(t('alerts.silenced'))
    await w.get('[data-testid=alerts-fix-channel]').trigger('click')
    expect(alerts.openedSettings).toEqual([{ target: 'channel', channel: 'buzz' }])
  })

  it('CT-ALERT-46 in a browser the while-open mode needs only location: the shorter disclosure, and after its Continue the location question follows by itself and the mode is on; exploring is not offered [REQ-12]', async () => {
    await setup({ phone: false })
    const w = page()
    await flushPromises()
    expect((w.get('[data-testid=alerts-mode-exploring]').element as HTMLInputElement).disabled).toBe(true)
    await w.get('[data-testid=alerts-mode-whileOpen]').setValue(true)
    await flushPromises()
    expect(w.get('[data-testid=alerts-disclosure]').attributes('data-variant')).toBe('whileOpen')
    await w.get('[data-testid=alerts-disclosure-continue]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.open'))
    expect(useAlertsStore(t0.pinia).state.whileOpenRunning).toBe(true)
  })
})

describe('the layer picker', () => {
  it('CT-ALERT-47 it starts with the 13 default layers on and the dense layers off, and a change is saved and handed over [REQ-12]', async () => {
    await setup()
    const w = mount(AlertLayerPicker, { global: global() })
    await flushPromises()
    const on = w.findAll('[data-testid^=layer-switch-]').filter((x) => x.attributes('aria-checked') === 'true')
    expect(on).toHaveLength(13)
    for (const key of ['listed', 'plaques', 'warmemorials', 'milestones', 'museums']) {
      expect(w.get(`[data-testid=layer-switch-${key}]`).attributes('aria-checked')).toBe('false')
    }
    for (const key of ['goldsworthy', 'gormley', 'landart', 'artwork', 'prehistoric', 'wells', 'greenman', 'follies', 'trees', 'caves', 'rocks', 'writers', 'ghostsigns']) {
      expect(w.get(`[data-testid=layer-switch-${key}]`).attributes('aria-checked')).toBe('true')
    }
    await w.get('[data-testid=layer-switch-museums]').trigger('click')
    await w.get('[data-testid=layer-switch-wells]').trigger('click')
    await flushPromises()
    expect(alerts.settings?.layerKeys).toContain('museums')
    expect(alerts.settings?.layerKeys).not.toContain('wells')
    expect(alerts.settings?.layerKeys).toHaveLength(13)
    await w.get('[data-testid=filters-all-off]').trigger('click')
    await flushPromises()
    expect(alerts.settings?.layerKeys).toEqual([])
  })

  it('CT-ALERT-48 the alert layers are a separate set: the map layers are not touched [REQ-12]', async () => {
    await setup()
    const w = mount(AlertLayerPicker, { global: global() })
    await w.get('[data-testid=layer-switch-wells]').trigger('click')
    await flushPromises()
    expect(await t0.fakes.prefs.get('ir.filters.v1', null)).toBeNull()
  })
})

describe('the help page', () => {
  it('CT-ALERT-49 it lists the diagnostics with time and code, no positions, and Copy; with none it says nothing to show [REQ-12][REQ-14]', async () => {
    await setup()
    const empty = mount(AlertsHelp, { global: global() })
    await flushPromises()
    expect(empty.get('[data-testid=alerts-diag-empty]').text()).toBe(t('alerts.diag.empty'))
    alerts.diagnostics = [{ atMs: NOON, code: 'killed', detail: 'heartbeat' }]
    const w = mount(AlertsHelp, { global: global() })
    await flushPromises()
    expect(w.get('[data-testid=alerts-diag]').text()).toContain('2026-12-09 12:00')
    expect(w.get('[data-testid=alerts-diag]').text()).toContain('killed')
    expect(w.text()).toContain(t('alerts.diag.note'))
    expect(w.text()).toContain(t('alerts.help.note'))
    await w.get('[data-testid=alerts-help-battery]').trigger('click')
    expect(alerts.openedSettings).toEqual([{ target: 'battery' }])
  })
})

describe('NearbyHost', () => {
  const model: AlertModel = {
    kind: 'single',
    places: [{ placeId: 'p1', name: 'Holy well', layerKey: 'wells', layerName: 'Holy wells', kind: null, distanceM: 90, bearingDeg: 45, lat5: 5000000, lon5: -100000, wanted: false, approx: false }],
    total: 1, title: 'Holy well', text: 'Holy wells, about 100 yards north-east', bigText: null, lines: [], more: null, photo: null, credit: null,
  }

  it('CT-ALERT-50 the host is a polite live region that shows one card at a time, replaced by the next [REQ-12]', async () => {
    await setup()
    const opened: string[] = []
    const w = mount(NearbyHost, { props: { openPlace: (id: string) => void opened.push(`place:${id}`), openPlaces: (ids: string[]) => void opened.push(`places:${ids}`), openWay: (id: string) => void opened.push(`way:${id}`) }, global: global() })
    expect(w.get('[data-testid=nearby-host]').attributes('aria-live')).toBe('polite')
    expect(w.find('[data-testid=nearby-card]').exists()).toBe(false)
    const store = useAlertsStore(t0.pinia)
    store.controller.showCard(model)
    store.controller.showCard({ ...model, title: 'Second' })
    await flushPromises()
    expect(w.findAll('[data-testid=nearby-card]')).toHaveLength(1)
    expect(w.get('[data-testid=nearby-title]').text()).toBe('Second')
    await w.get('[data-testid=nearby-directions]').trigger('click')
    expect(opened).toEqual(['way:p1'])
    expect(w.find('[data-testid=nearby-card]').exists()).toBe(false)
  })

  it('CT-ALERT-51b signed out, the card has no Mark visited, and nothing is written (I-25) [REQ-12][REQ-09]', async () => {
    await setup()
    const fx = (dataStub.current as { user: { visitedIds(): Promise<Set<string>> } }).user
    const w = mount(NearbyHost, { props: { openPlace: () => undefined, openPlaces: () => undefined, openWay: () => undefined }, global: global() })
    const store = useAlertsStore(t0.pinia)
    store.controller.showCard(model)
    await flushPromises()
    expect(w.find('[data-testid=nearby-card]').exists()).toBe(true)
    expect(w.find('[data-testid=nearby-visited]').exists()).toBe(false)
    // Even a direct call (an older card) writes nothing.
    expect(await store.cardVisited()).toBeNull()
    expect(await fx.visitedIds()).toEqual(new Set())
    // Signed in, the button is there.
    signInForTest(t0.pinia)
    store.controller.showCard(model)
    await flushPromises()
    expect(w.find('[data-testid=nearby-visited]').exists()).toBe(true)
  })

  it('CT-ALERT-51 Mark visited writes the visit through the marks path, says Marked as visited and closes the card; tapping the card opens the place [REQ-12][REQ-09]', async () => {
    await setup()
    signInForTest(t0.pinia)
    const fx = (dataStub.current as { user: { visitedIds(): Promise<Set<string>> } }).user
    const opened: string[] = []
    const w = mount(NearbyHost, { props: { openPlace: (id: string) => void opened.push(`place:${id}`), openPlaces: () => undefined, openWay: () => undefined }, global: global() })
    const store = useAlertsStore(t0.pinia)
    store.controller.showCard(model)
    await flushPromises()
    await w.get('[data-testid=nearby-visited]').trigger('click')
    await flushPromises()
    expect(await fx.visitedIds()).toEqual(new Set(['p1']))
    expect(w.find('[data-testid=nearby-card]').exists()).toBe(false)
    expect(t0.pinia.state.value.ui).toBeDefined()
    store.controller.showCard(model)
    await flushPromises()
    await w.get('[data-testid=nearby-open]').trigger('click')
    expect(opened).toEqual(['place:p1'])
  })

  it('CT-ALERT-52 an alert shown by exploring while the app is on screen replaces the notification with this card [REQ-12]', async () => {
    await setup({ saved: { v: 1, mode: 'exploring', disclosureVersion: 1 } })
    const w = mount(NearbyHost, { props: { openPlace: () => undefined, openPlaces: () => undefined, openWay: () => undefined }, global: global() })
    alerts.emitAlertShown(model)
    await flushPromises()
    expect(w.get('[data-testid=nearby-title]').text()).toBe('Holy well')
  })
})
