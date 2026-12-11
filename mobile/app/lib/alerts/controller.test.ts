import { describe, expect, it } from 'vitest'
import type { AlertModel } from '@rocks/core/ports'
import { FakeAlerts, OFF_STATUS } from '../adapters/alerts/fake'
import { FakeLog } from '../adapters/log/fake'
import { FakePrefs } from '../adapters/prefs/fake'
import { AlertsController } from './controller'
import type { WhileOpenLike } from './controller'
import { ALERTS_KEY, defaultAlertsPrefs } from './settings'

class FakeWhileOpen implements WhileOpenLike {
  running = false
  quietForSpeed = false
  calls: string[] = []
  async start() {
    this.calls.push('start')
    this.running = true
  }
  stop() {
    this.calls.push('stop')
    this.running = false
  }
  /** What the engine's reload changes (the switch: the session works quietForSpeed out again for the new settings). */
  onReload: (() => void) | null = null
  async reload() {
    this.calls.push('reload')
    this.onReload?.()
  }
  async notNow() {
    this.calls.push('notNow')
  }
}

function rig(opts: { available?: boolean; phone?: boolean } = {}) {
  const alerts = new FakeAlerts().setAvailable(opts.available ?? true)
  if (opts.phone === false) alerts.capabilities = { ...alerts.capabilities, platform: 'web', backgroundService: false }
  const prefs = new FakePrefs()
  const log = new FakeLog()
  const whileOpen = new FakeWhileOpen()
  const visited: string[] = []
  const c: AlertsController = new AlertsController({
    alerts,
    prefs,
    log,
    whileOpen,
    handover: { alerts, log, userAgent: 'ua', prefs: () => c.prefsView(), units: () => 'mi', canMark: () => true },
    markVisited: async (s) => (visited.push(s.placeId), true),
    clock: { now: () => 1_000_000 },
  })
  return { c, alerts, prefs, log, whileOpen, visited }
}
const single = (id = 'p1'): AlertModel => ({
  kind: 'single',
  places: [{ placeId: id, name: 'Holy well', layerKey: 'wells', layerName: 'Holy wells', kind: null, distanceM: 90, bearingDeg: 45, lat5: 5000000, lon5: -100000, wanted: false, approx: false }],
  total: 1,
  title: 'Holy well',
  text: 'Holy wells, about 100 yards north-east',
  bigText: null,
  lines: [],
  more: null,
  photo: null,
  credit: null,
})

describe('the set-up flow of exploring', () => {
  it('AU-ALERT-60 the flow asks in order: disclosure, notifications, location, then Start; each ask comes after its screen and never before [REQ-12][REQ-14]', async () => {
    const { c, alerts } = rig()
    await c.load()
    await c.refresh()
    expect(c.state.setup.state).toBe('off')
    expect(alerts.calls).not.toContain('requestPermissions')

    await c.setMode('exploring')
    expect(c.state.setup.state).toBe('needs_disclosure')
    expect(alerts.calls).not.toContain('requestPermissions')

    await c.acceptDisclosure()
    expect(alerts.disclosureVersion).toBe(1)
    expect(c.state.setup.state).toBe('needs_notifications')
    expect(alerts.calls).not.toContain('requestPermissions')

    await c.requestNotifications()
    expect(c.state.setup.state).toBe('needs_location')
    expect(alerts.log.filter((l) => l.name === 'requestPermissions').map((l) => l.args)).toEqual([{ notifications: true }])

    await c.requestLocation()
    expect(c.state.setup.state).toBe('needs_data')
    // the hand-over (stage B) gave the plugin the places
    await alerts.setDataFiles({ pointsPath: 'p', placesDbPath: 'd', dataVersion: 'v', contentHash: 'h' })
    c.setDataReady(true)
    expect(c.state.setup.state).toBe('ready')
    expect(alerts.calls).not.toContain('start')

    await c.start()
    expect(c.state.setup.state).toBe('running')
    expect(c.state.status?.state).toBe('running')
    await c.stop()
    expect(c.state.setup.state).toBe('ready')
  })

  it('AU-ALERT-60b accepting the short while-open disclosure does not satisfy exploring: the background disclosure is shown first, and the plugin is told nothing is accepted until it is [REQ-12][REQ-14]', async () => {
    const { c, alerts, prefs } = rig()
    await c.load()
    await c.setMode('whileOpen')
    expect(c.state.setup).toMatchObject({ state: 'needs_disclosure', disclosure: 'whileOpen' })
    await c.acceptDisclosure()
    expect(c.state.setup.state).not.toBe('needs_disclosure')
    expect(alerts.disclosureVersion).toBe(0)

    await c.setMode('exploring')
    expect(c.state.setup).toMatchObject({ state: 'needs_disclosure', disclosure: 'exploring' })
    expect(alerts.calls).not.toContain('requestPermissions')
    expect(await prefs.get(ALERTS_KEY, null)).toMatchObject({ mode: 'exploring', disclosureVersion: 0, disclosureOpenVersion: 1 })

    await c.acceptDisclosure()
    expect(alerts.disclosureVersion).toBe(1)
    expect(c.state.setup.state).toBe('needs_notifications')
    // and the other way round: the background text covers the while-open mode too
    await c.setMode('whileOpen')
    expect(c.state.setup.state).not.toBe('needs_disclosure')
  })

  it('AU-ALERT-61 a refusal for good is never asked again; the route is the phone settings, and coming back reads the state again [REQ-12]', async () => {
    const { c, alerts } = rig()
    alerts.requestAnswers = { notifications: 'denied', location: 'precise' }
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    await c.requestNotifications()
    expect(c.state.setup.state).toBe('notifications_refused')
    await c.requestNotifications()
    expect(alerts.log.filter((l) => l.name === 'requestPermissions')).toHaveLength(2)
    expect(c.state.permissions?.notifications).toBe('denied')
    expect(await c.openSettings('notifications')).toBe(true)
    expect(alerts.openedSettings).toEqual([{ target: 'notifications' }])
    // the person allows notifications in the phone settings and comes back
    alerts.setPermissions({ notifications: 'granted' })
    await c.setVisible(false)
    await c.setVisible(true)
    expect(c.state.setup.state).toBe('needs_location')
  })

  it('AU-ALERT-62 approximate location and the phone location switch each stop the flow with their own state [REQ-12]', async () => {
    const { c, alerts } = rig()
    alerts.setPermissions({ notifications: 'granted', location: 'approximate' })
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    expect(c.state.setup.state).toBe('location_approximate')
    alerts.setPermissions({ location: 'precise', locationServices: false })
    await c.refresh()
    expect(c.state.setup.state).toBe('location_services_off')
    await c.openSettings('location')
    expect(alerts.openedSettings.at(-1)).toEqual({ target: 'location' })
  })

  it('AU-ALERT-63 a Start the plugin refuses sends the person to the state it names after one read, and says what went wrong [REQ-12]', async () => {
    const { c, alerts } = rig()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    c.setDataReady(true)
    alerts.setDataFiles({ pointsPath: 'p', placesDbPath: 'd', dataVersion: 'v', contentHash: 'h' })
    // the permission is taken away between the page's last read and the tap
    alerts.setPermissions({ notifications: 'denied' })
    await c.start()
    expect(c.state.startProblem).toBe('failed')
    expect(c.state.setup.state).toBe('notifications_refused')
    alerts.setPermissions({ notifications: 'granted' })
    alerts.failNext('start', 'START_REFUSED')
    await c.start()
    expect(c.state.startProblem).toBe('refused')
    alerts.failNext('start', 'NOT_VISIBLE')
    await c.start()
    expect(c.state.startProblem).toBe('not_visible')
    await c.start()
    expect(c.state.startProblem).toBeNull()
    expect(c.state.setup.state).toBe('running')
  })

  it('AU-ALERT-64 a paused plugin shows paused, and Carry on starts it again from the page; status events are followed [REQ-12]', async () => {
    const { c, alerts } = rig()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await alerts.setDataFiles({ pointsPath: 'p', placesDbPath: 'd', dataVersion: 'v', contentHash: 'h' })
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    c.setDataReady(true)
    c.statusChanged({ ...alerts.status, state: 'paused', pausedReason: 'killed' })
    expect(c.state.setup.state).toBe('paused')
    expect(c.state.status?.pausedReason).toBe('killed')
    await c.start()
    expect(c.state.setup.state).toBe('running')
  })

  it('AU-ALERT-65 choosing the phone only mode in a browser is unavailable, and offers nothing to ask [REQ-12]', async () => {
    const { c, alerts } = rig({ available: false, phone: false })
    await c.load()
    await c.refresh()
    await c.setMode('exploring')
    expect(c.state.setup.state).toBe('unavailable')
    expect(alerts.calls).not.toContain('requestPermissions')
  })
})

describe('modes, one decider, settings', () => {
  it('AU-ALERT-66 the while-open mode runs only when wanted, allowed, data is ready and the app is visible; hiding the app stops it [REQ-12]', async () => {
    const { c, alerts, whileOpen } = rig({ available: false, phone: false })
    alerts.setAvailable(true)
    alerts.capabilities = { ...alerts.capabilities, platform: 'web', backgroundService: false }
    alerts.setPermissions({ notifications: 'unavailable', location: 'prompt', locationServices: null, channels: null })
    await c.load()
    await c.refresh()
    await c.setMode('whileOpen')
    expect(c.state.setup.state).toBe('needs_disclosure')
    await c.acceptDisclosure()
    expect(c.state.setup.state).toBe('needs_location')
    expect(whileOpen.running).toBe(false)
    await c.requestLocation()
    expect(c.state.setup.state).toBe('needs_data')
    c.setDataReady(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(c.state.setup.state).toBe('open')
    expect(whileOpen.running).toBe(true)
    expect(c.state.whileOpenRunning).toBe(true)
    await c.setVisible(false)
    expect(whileOpen.running).toBe(false)
    await c.setVisible(true)
    expect(whileOpen.running).toBe(true)
  })

  it('AU-ALERT-67 switching from exploring stops the service first, switching away from while-open stops the session: never two deciders [REQ-12]', async () => {
    const { c, alerts, whileOpen } = rig()
    alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await alerts.setDataFiles({ pointsPath: 'p', placesDbPath: 'd', dataVersion: 'v', contentHash: 'h' })
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    c.setDataReady(true)
    await c.start()
    expect(alerts.status.state).toBe('running')
    await c.setMode('whileOpen')
    expect(alerts.status.state).toBe('off')
    expect(alerts.calls.lastIndexOf('stop')).toBeLessThan(alerts.calls.length)
    await c.refresh()
    expect(whileOpen.running).toBe(true)
    await c.setMode('exploring')
    expect(whileOpen.running).toBe(false)
    await c.setMode('off')
    expect(c.state.setup.state).toBe('off')
  })

  it('AU-ALERT-68 the mode, the accepted disclosure and every settings change are saved, and given to the plugin at once [REQ-12]', async () => {
    const { c, alerts, prefs, whileOpen } = rig()
    await c.load()
    await c.setMode('exploring')
    await c.acceptDisclosure()
    await c.changeSettings({ nearness: 'wide', buzz: 'sound' })
    await c.changeSettings({ quietHours: { enabled: false, startMin: 60, endMin: 120 } })
    await c.settled()
    expect(alerts.settings).toMatchObject({ nearness: 'wide', buzz: 'sound', quietHours: { enabled: false, startMin: 60, endMin: 120 } })
    expect(await prefs.get(ALERTS_KEY, null)).toMatchObject({ mode: 'exploring', disclosureVersion: 1, settings: { nearness: 'wide', buzz: 'sound' } })
    expect(whileOpen.calls.filter((x) => x === 'reload')).toHaveLength(2)
    // read back on open
    const again = rig()
    await again.prefs.set(ALERTS_KEY, await prefs.get(ALERTS_KEY, null))
    await again.c.load()
    expect(again.c.state.prefs).toMatchObject({ mode: 'exploring', settings: { nearness: 'wide' } })
  })

  it('AU-ALERT-69 forgetting clears the plugin history and reloads the engine; a failure says so by returning false [REQ-12]', async () => {
    const { c, alerts, whileOpen } = rig()
    alerts.engineState = { fired: [{ placeId: 'a', firedMs: 1, rearmMs: 2, left: false, lat5: 0, lon5: 0, radiusM: 100 }], alertLog: [1] }
    expect(await c.forget()).toBe(true)
    expect(alerts.engineState).toEqual({ fired: [], alertLog: [] })
    expect(whileOpen.calls).toContain('reload')
    alerts.failNext('clearHistory')
    expect(await c.forget()).toBe(false)
  })

  it('AU-ALERT-111 the driving line follows the plugin status while exploring runs and the while-open session while it watches, and is published as soon as a fix changes it [REQ-12] [REQ-21]', async () => {
    const { c, whileOpen } = rig()
    await c.load()
    expect(c.state.quietForSpeed).toBe(false)
    // exploring: the plugin's status, only while it runs
    c.statusChanged({ ...OFF_STATUS, state: 'running', quietForSpeed: true })
    expect(c.state.quietForSpeed).toBe(true)
    c.statusChanged({ ...OFF_STATUS, state: 'paused', pausedReason: 'killed', quietForSpeed: true })
    expect(c.state.quietForSpeed).toBe(false)
    c.statusChanged({ ...OFF_STATUS })
    await new Promise((r) => setTimeout(r, 0))
    // while open: the session, read after each fix; only a change is published
    const seen: boolean[] = []
    c.subscribe((s) => void seen.push(s.quietForSpeed))
    whileOpen.running = true
    whileOpen.quietForSpeed = true
    c.fixHandled()
    expect(c.state.quietForSpeed).toBe(true)
    c.fixHandled()
    whileOpen.quietForSpeed = false
    c.fixHandled()
    expect(seen).toEqual([true, false])
    // a session that has stopped is never quiet for speed, whatever it last knew
    whileOpen.quietForSpeed = true
    whileOpen.running = false
    c.fixHandled()
    expect(c.state.quietForSpeed).toBe(false)
  })

  // Review 5, L5: the line was published before the engine took the new settings, so it stayed until the next fix.
  it('AU-ALERT-112 the switch changed while the driving line shows: the line is worked out again after the reload and published at once, both ways [REQ-12] [REQ-21]', async () => {
    const { c, whileOpen } = rig()
    await c.load()
    whileOpen.running = true
    whileOpen.quietForSpeed = true
    c.fixHandled()
    expect(c.state.quietForSpeed).toBe(true)
    const seen: boolean[] = []
    c.subscribe((s) => void seen.push(s.quietForSpeed))
    // "Quiet when I am driving" turned off: the engine, reloaded, is no longer quiet for speed
    whileOpen.onReload = () => (whileOpen.quietForSpeed = false)
    await c.changeSettings({ includeVehicles: true })
    expect(whileOpen.calls.at(-1)).toBe('reload')
    expect(c.state.quietForSpeed).toBe(false)
    expect(seen.at(-1)).toBe(false)
    // and on again while the drive is still known: the line comes back without waiting for a fix
    whileOpen.onReload = () => (whileOpen.quietForSpeed = true)
    await c.changeSettings({ includeVehicles: false })
    expect(c.state.quietForSpeed).toBe(true)
    expect(seen.at(-1)).toBe(true)
  })
})

describe('the in-app card', () => {
  it('AU-ALERT-70 a second alert replaces the card; there is never more than one [REQ-12]', () => {
    const { c } = rig()
    c.showCard(single('p1'))
    c.showCard(single('p2'))
    expect(c.state.card?.places[0]?.placeId).toBe('p2')
    c.dismissCard()
    expect(c.state.card).toBeNull()
  })

  it('AU-ALERT-71 Mark visited uses the app visited path with the place snapshot, closes the card and gives the name; several places have none [REQ-12][REQ-09]', async () => {
    const { c, visited } = rig()
    c.showCard(single('p9'))
    expect(await c.cardVisited()).toBe('Holy well')
    expect(visited).toEqual(['p9'])
    expect(c.state.card).toBeNull()
    c.showCard({ ...single(), kind: 'cluster' })
    expect(await c.cardVisited()).toBeNull()
    expect(visited).toEqual(['p9'])
  })

  it('AU-ALERT-72 Not now closes the card and applies the snooze through the session [REQ-12]', async () => {
    const { c, whileOpen } = rig()
    whileOpen.running = true
    c.showCard(single())
    await c.cardNotNow()
    expect(c.state.card).toBeNull()
    expect(whileOpen.calls).toEqual(['notNow'])
  })

  it('AU-ALERT-74 Not now on a card that exploring showed snoozes its places in the plugin store for 24 hours, as the notification action does [REQ-12]', async () => {
    const { c, alerts, whileOpen } = rig()
    alerts.engineState = { fired: [{ placeId: 'p1', firedMs: 1, rearmMs: 14 * 86_400_000, left: false, lat5: 0, lon5: 0, radiusM: 100 }], alertLog: [1] }
    c.showCard(single('p1'))
    await c.cardNotNow()
    expect(c.state.card).toBeNull()
    expect(whileOpen.calls).toEqual([])
    expect(alerts.engineState.fired[0]?.rearmMs).toBe(1_000_000 + 24 * 3600 * 1000)
    // a store that fails is logged, never thrown
    alerts.failNext('applyStateOps')
    c.showCard(single('p1'))
    await expect(c.cardNotNow()).resolves.toBeUndefined()
  })

  it('AU-ALERT-73 the saved choices start from the defaults before they are loaded [REQ-12]', () => {
    const { c } = rig()
    expect(c.state.loaded).toBe(false)
    expect(c.state.prefs).toEqual(defaultAlertsPrefs())
  })
})
