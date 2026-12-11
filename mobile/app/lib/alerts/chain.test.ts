import { describe, expect, it, vi } from 'vitest'
import type { AlertPermissionStatus } from '@rocks/core/ports'
import { FakeAlerts } from '../adapters/alerts/fake'
import { FakeLog } from '../adapters/log/fake'
import { FakePrefs } from '../adapters/prefs/fake'
import { SetupChain, resumesOnOpen } from './chain'
import { AlertsController } from './controller'
import type { WhileOpenLike } from './controller'

// Decision I-28: one tap does the whole set-up; each step follows the one before it by itself, every system question is
// the direct result of a tap or of the step before it finishing, and nothing is asked or started off screen.

class FakeWhileOpen implements WhileOpenLike {
  running = false
  quietForSpeed = false
  async start() {
    this.running = true
  }
  stop() {
    this.running = false
  }
  async reload() {}
  async notNow() {}
}

function rig(o: { phone?: boolean; disclosure?: number } = {}) {
  const alerts = new FakeAlerts().setAvailable(true)
  if (o.phone === false) alerts.capabilities = { ...alerts.capabilities, platform: 'web', backgroundService: false }
  alerts.dataFiles = { pointsPath: 'p', placesDbPath: 'd', dataVersion: 'v', contentHash: 'h' }
  const prefs = new FakePrefs()
  const log = new FakeLog()
  const whileOpen = new FakeWhileOpen()
  const c: AlertsController = new AlertsController({
    alerts,
    prefs,
    log,
    whileOpen,
    handover: { alerts, log, userAgent: 'ua', prefs: () => c.prefsView(), units: () => 'mi', canMark: () => true },
    markVisited: async () => true,
    clock: { now: () => 1_000_000 },
  })
  const chain = new SetupChain(c)
  return { c, chain, alerts, whileOpen }
}

async function ready(r: ReturnType<typeof rig>) {
  await r.c.load()
  await r.c.refresh()
  r.c.setDataReady(true)
}

/** The system questions asked, in order. */
const asked = (a: FakeAlerts) => a.log.filter((l) => l.name === 'requestPermissions').map((l) => Object.keys(l.args as object)[0])

describe('the set-up chain', () => {
  it('AU-ALERT-95 choosing exploring is the only tap: the explanation, then on Continue the notification question, the location question and the start follow by themselves [REQ-12][REQ-14]', async () => {
    const r = rig()
    await ready(r)
    expect(await r.chain.choose('exploring')).toBe('disclosure')
    expect(r.c.state.setup.state).toBe('needs_disclosure')
    expect(asked(r.alerts)).toEqual([])

    expect(await r.chain.acceptDisclosure()).toBe('done')
    expect(asked(r.alerts)).toEqual(['notifications', 'location'])
    expect(r.alerts.calls.filter((n) => n === 'start')).toHaveLength(1)
    expect(r.c.state.setup.state).toBe('running')
    expect(r.chain.pending).toBeNull()
  })

  it('AU-ALERT-96 with the explanation already agreed to, choosing exploring asks notifications, then location, then starts, with no other tap [REQ-12]', async () => {
    const r = rig()
    await ready(r)
    await r.c.setMode('exploring')
    await r.c.acceptDisclosure()
    await r.c.setMode('off')
    expect(await r.chain.choose('exploring')).toBe('done')
    expect(asked(r.alerts)).toEqual(['notifications', 'location'])
    // The notification question comes before the location question, and the start after both.
    const order = r.alerts.log.map((l) => l.name).filter((n) => n === 'requestPermissions' || n === 'start')
    expect(order).toEqual(['requestPermissions', 'requestPermissions', 'start'])
    expect(r.c.state.prefs.mode).toBe('exploring')
  })

  it('AU-ALERT-97 notifications refused once: the choice stays on exploring, location is not asked, and the card button asks again and carries on to the start [REQ-12][REQ-14]', async () => {
    const r = rig()
    await ready(r)
    r.alerts.requestAnswers = { notifications: 'prompt-with-rationale', location: 'precise' }
    expect(await r.chain.choose('exploring')).toBe('disclosure')
    expect(await r.chain.acceptDisclosure()).toBe('refused')
    expect(asked(r.alerts)).toEqual(['notifications'])
    expect(r.c.state.prefs.mode).toBe('exploring')
    expect(r.c.state.setup).toMatchObject({ state: 'needs_notifications', rationale: true })
    expect(r.alerts.calls).not.toContain('start')

    // The person agrees the second time.
    r.alerts.requestAnswers = { notifications: 'granted', location: 'precise' }
    expect(await r.chain.act('request_notifications')).toBe('done')
    expect(asked(r.alerts)).toEqual(['notifications', 'notifications', 'location'])
    expect(r.c.state.setup.state).toBe('running')
  })

  it('AU-ALERT-98 notifications refused for good: the card routes to the settings, and coming back with them allowed carries on by itself to the location question and the start [REQ-12][REQ-14]', async () => {
    const r = rig()
    await ready(r)
    r.alerts.requestAnswers = { notifications: 'denied', location: 'precise' }
    await r.chain.choose('exploring')
    expect(await r.chain.acceptDisclosure()).toBe('refused')
    expect(r.c.state.setup.state).toBe('notifications_refused')
    expect(r.c.state.prefs.mode).toBe('exploring')

    expect(await r.chain.act('open_notification_settings')).toBe('settings')
    expect(r.alerts.openedSettings).toEqual([{ target: 'notifications' }])
    // The phone's settings cover the app; the person allows notifications there and comes back.
    await r.c.setVisible(false)
    r.alerts.setPermissions({ notifications: 'granted' })
    await r.c.setVisible(true)
    await expect.poll(() => r.c.state.setup.state).toBe('running')
    expect(asked(r.alerts)).toEqual(['notifications', 'location'])
  })

  it('AU-ALERT-99 location refused once stops before the start with the card asking again; refused for good routes to the app settings, and coming back still refused asks nothing [REQ-12][REQ-14]', async () => {
    const once = rig()
    await ready(once)
    once.alerts.requestAnswers = { notifications: 'granted', location: 'prompt-with-rationale' }
    await once.chain.choose('exploring')
    expect(await once.chain.acceptDisclosure()).toBe('refused')
    expect(once.c.state.setup).toMatchObject({ state: 'needs_location', rationale: true })
    expect(once.alerts.calls).not.toContain('start')
    once.alerts.requestAnswers = { notifications: 'granted', location: 'precise' }
    expect(await once.chain.act('request_location')).toBe('done')
    expect(once.c.state.setup.state).toBe('running')

    const good = rig()
    await ready(good)
    good.alerts.requestAnswers = { notifications: 'granted', location: 'denied' }
    await good.chain.choose('exploring')
    expect(await good.chain.acceptDisclosure()).toBe('refused')
    expect(good.c.state.setup.state).toBe('location_refused')
    expect(await good.chain.act('open_app_settings')).toBe('settings')
    await good.c.setVisible(false)
    await good.c.setVisible(true)
    await expect.poll(() => good.chain.pending).toBeNull()
    expect(good.c.state.setup.state).toBe('location_refused')
    // Denied for good is never asked again: one location question in all.
    expect(asked(good.alerts)).toEqual(['notifications', 'location'])
    expect(good.alerts.calls).not.toContain('start')
  })

  it('AU-ALERT-100 chosen while open rather than exploring: the short explanation, then only the location question, then the mode is on with no start and no notification question [REQ-12]', async () => {
    const r = rig({ phone: false })
    await ready(r)
    expect(await r.chain.choose('whileOpen')).toBe('disclosure')
    expect(r.c.state.setup.disclosure).toBe('whileOpen')
    expect(await r.chain.acceptDisclosure()).toBe('done')
    expect(asked(r.alerts)).toEqual(['location'])
    expect(r.alerts.calls).not.toContain('start')
    expect(r.c.state.setup.state).toBe('open')
    expect(r.whileOpen.running).toBe(true)
  })

  it('AU-ALERT-101 the app leaving the screen in the middle: the question already up finishes, nothing more is asked or started, and coming back asks nothing until the next tap [REQ-12][REQ-14]', async () => {
    const r = rig()
    await ready(r)
    await r.chain.choose('exploring')
    // The notification question is held open until the test answers it.
    let answer: () => void = () => undefined
    const real = r.alerts.requestPermissions
    r.alerts.requestPermissions = async (o: { notifications?: boolean; location?: boolean }): Promise<AlertPermissionStatus> => {
      await new Promise<void>((resolve) => (answer = resolve))
      return real(o)
    }
    const run = r.chain.acceptDisclosure()
    await expect.poll(() => r.c.state.busy).toBe('requesting')
    await r.c.setVisible(false)
    answer()
    expect(await run).toBe('away')
    expect(r.c.state.setup.state).toBe('needs_location')
    await r.c.setVisible(true)
    expect(r.chain.pending).toBeNull()
    expect(asked(r.alerts)).toEqual(['notifications'])
    expect(r.alerts.calls.filter((n) => n === 'start')).toHaveLength(0)

    // The card's button carries on from there.
    r.alerts.requestPermissions = real
    expect(await r.chain.act('request_location')).toBe('done')
    expect(r.c.state.setup.state).toBe('running')
  })

  it('AU-ALERT-102 a refused or failed start leaves the mode chosen with its line; Off stops the chain and asks nothing [REQ-12]', async () => {
    const r = rig()
    await ready(r)
    r.alerts.failNext('start', 'START_TIMEOUT')
    await r.chain.choose('exploring')
    expect(await r.chain.acceptDisclosure()).toBe('refused')
    expect(r.c.state.startProblem).toBe('timeout')
    expect(r.c.state.prefs.mode).toBe('exploring')
    expect(await r.chain.choose('off')).toBe('off')
    expect(r.c.state.setup.state).toBe('off')
  })

  it('AU-ALERT-103 the places not ready yet: the chain waits after the questions and starts by itself when they arrive while the app is on screen [REQ-12]', async () => {
    const r = rig()
    await r.c.load()
    await r.c.refresh()
    await r.chain.choose('exploring')
    expect(await r.chain.acceptDisclosure()).toBe('data')
    expect(r.c.state.setup.state).toBe('needs_data')
    r.c.setDataReady(true)
    await expect.poll(() => r.c.state.setup.state).toBe('running')
  })

  it('AU-ALERT-104 "Turn it on" agrees to the explanation it showed and runs the chain for exploring [REQ-12]', async () => {
    const r = rig()
    await ready(r)
    expect(await r.chain.turnOnExploring()).toBe('done')
    expect(r.c.state.prefs.disclosureVersion).toBe(1)
    expect(asked(r.alerts)).toEqual(['notifications', 'location'])
    expect(r.c.state.setup.state).toBe('running')
  })
})

describe('resuming on opening (I-27)', () => {
  it('AU-ALERT-105 exploring paused by a restart, an update or a kill (a force stop or a swipe from the recent apps included, I-34) starts again on opening with the permissions there; Stop, a time limit or a lost permission does not [REQ-12]', async () => {
    const resumable: { name: string; status: Partial<typeof OFF> }[] = [
      ...(['restarted', 'updated', 'killed'] as const).map((reason) => ({ name: reason, status: { state: 'paused' as const, pausedReason: reason } })),
      { name: 'a force stop (I-34)', status: { state: 'paused', pausedReason: 'killed', lastExit: { atMs: 1, reason: 'user_requested' } } },
    ]
    for (const k of resumable) {
      const r = rig()
      r.alerts.setPermissions({ notifications: 'granted', location: 'precise' })
      await ready(r)
      await r.c.setMode('exploring')
      await r.c.acceptDisclosure()
      r.alerts.status = { ...r.alerts.status, ...k.status }
      await r.c.refresh()
      expect(resumesOnOpen(r.c.state), k.name).toBe(true)
      expect(await r.chain.resumeOnOpen(), k.name).toBe(true)
      expect(r.c.state.setup.state, k.name).toBe('running')
      expect(r.alerts.calls, k.name).not.toContain('requestPermissions')
    }

    const cases: { name: string; status: Partial<typeof OFF>; perms?: Partial<AlertPermissionStatus> }[] = [
      { name: 'Stop, then the app killed from the list of active apps', status: { state: 'off', lastExit: { atMs: 1, reason: 'user_requested' } } },
      { name: 'the time limit', status: { state: 'paused', pausedReason: 'stopped_auto' } },
      { name: 'Stop', status: { state: 'off' } },
      { name: 'location taken away', status: { state: 'paused', pausedReason: 'restarted' }, perms: { location: 'denied' } },
    ]
    for (const k of cases) {
      const r = rig()
      r.alerts.setPermissions({ notifications: 'granted', location: 'precise', ...(k.perms ?? {}) })
      await ready(r)
      await r.c.setMode('exploring')
      await r.c.acceptDisclosure()
      r.alerts.status = { ...r.alerts.status, ...k.status }
      await r.c.refresh()
      expect(await r.chain.resumeOnOpen(), k.name).toBe(false)
      expect(r.alerts.calls, k.name).not.toContain('start')
      expect(r.alerts.calls, k.name).not.toContain('requestPermissions')
    }
  })

  it('AU-ALERT-106 nothing resumes while the app is not on screen, however resumable the pause (review 3 FA-03) [REQ-12]', async () => {
    const r = rig()
    r.alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await ready(r)
    await r.c.setMode('exploring')
    await r.c.acceptDisclosure()
    r.alerts.status = { ...r.alerts.status, state: 'paused', pausedReason: 'restarted' }
    // The paused status must reach the controller, or nothing would resume for want of a pause and the test could not fail.
    await r.c.refresh()
    expect(r.c.state.setup.state).toBe('paused')
    expect(r.c.state.status?.state).toBe('paused')
    await r.c.setVisible(false)
    expect(r.c.state.setup.state).toBe('paused')
    expect(resumesOnOpen(r.c.state)).toBe(false)
    expect(await r.chain.resumeOnOpen()).toBe(false)
    expect(r.alerts.calls).not.toContain('start')
    // On screen again, the same state resumes: the only thing that held it back was the screen.
    await r.c.setVisible(true)
    expect(await r.chain.resumeOnOpen()).toBe(true)
    expect(r.alerts.calls).toContain('start')
  })

  it('AU-ALERT-109 a resume whose start is still under way is not asked again: coming back once more meanwhile starts nothing (review 3 FA-03) [REQ-12]', async () => {
    const r = rig()
    r.alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await ready(r)
    await r.c.setMode('exploring')
    await r.c.acceptDisclosure()
    r.alerts.status = { ...r.alerts.status, state: 'paused', pausedReason: 'killed' }
    await r.c.refresh()
    r.alerts.hang('start')
    void r.chain.resumeOnOpen()
    await vi.waitFor(() => expect(r.c.state.busy).toBe('starting'))
    expect(r.c.state.setup.state).toBe('paused')
    expect(await r.chain.resumeOnOpen()).toBe(false)
    expect(r.alerts.calls.filter((c) => c === 'start')).toHaveLength(1)
  })

  it('AU-ALERT-110 back from the settings the card sent the person to, the set-up that was waiting carries on to the start, and the resume on opening tried after it starts nothing more: one start [REQ-12]', async () => {
    const r = rig()
    r.alerts.setPermissions({ notifications: 'granted', location: 'precise' })
    await ready(r)
    await r.c.setMode('exploring')
    await r.c.acceptDisclosure()
    // Exploring was on and the app was killed; meanwhile the location permission was taken away.
    r.alerts.status = { ...r.alerts.status, state: 'paused', pausedReason: 'killed' }
    r.alerts.setPermissions({ location: 'denied' })
    await r.c.refresh()
    expect(r.c.state.setup.state).toBe('location_refused')
    expect(await r.chain.act('open_app_settings')).toBe('settings')
    await r.c.setVisible(false)
    r.alerts.setPermissions({ location: 'precise' })
    // Coming back, as the store does it: the app is visible again, then the resume on opening is tried.
    await r.c.setVisible(true)
    expect(await r.chain.resumeOnOpen()).toBe(false)
    await expect.poll(() => r.c.state.setup.state).toBe('running')
    expect(r.alerts.calls.filter((c) => c === 'start')).toHaveLength(1)
  })
})

const OFF = new FakeAlerts().status
