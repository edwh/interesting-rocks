import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IrAlertsWeb, WEB_STATE_KEY } from './web'
import type { StateOp } from './definitions'
import { REJECTION_CODES } from './definitions'

// Test ids: AU-IRA-nn. The requirement tag is at the end of each title (alerts.md 2.3).

function stubPermissions(state: 'granted' | 'prompt' | 'denied' | 'missing') {
  const nav = navigator as unknown as { permissions?: unknown }
  Object.defineProperty(nav, 'permissions', {
    configurable: true,
    value: state === 'missing' ? undefined : { query: async () => ({ state }) },
  })
}

describe('IrAlertsWeb', () => {
  let web: IrAlertsWeb
  beforeEach(() => {
    localStorage.clear()
    web = new IrAlertsWeb()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('AU-IRA-01 capabilities say this is a browser with nothing native [REQ-12]', async () => {
    const c = await web.getCapabilities()
    expect(c).toMatchObject({
      platform: 'web',
      backgroundService: false,
      nativeNotifications: false,
      playServices: false,
      debug: false,
      pluginVersion: 1,
      engineVersion: 2, // the policy version, 2 since the driving latch (trips.md 6.2)
      sdkInt: null,
    })
  })

  it('AU-IRA-02 location permission follows the Permissions API: granted is precise, denied is denied [REQ-12]', async () => {
    stubPermissions('granted')
    expect((await web.checkPermissions()).location).toBe('precise')
    stubPermissions('denied')
    expect((await web.checkPermissions()).location).toBe('denied')
    stubPermissions('prompt')
    const p = await web.checkPermissions()
    expect(p).toEqual({ notifications: 'unavailable', location: 'prompt', locationServices: null, channels: null })
  })

  it('AU-IRA-03 without the Permissions API the location is prompt [REQ-12]', async () => {
    stubPermissions('missing')
    expect((await web.checkPermissions()).location).toBe('prompt')
  })

  it('AU-IRA-04 asking for location makes one position request with a 10 s timeout, then reads the state back [REQ-12]', async () => {
    stubPermissions('granted')
    const get = vi.fn((ok: () => void) => ok())
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: get } })
    const r = await web.requestPermissions({ location: true })
    expect(get).toHaveBeenCalledTimes(1)
    expect((get.mock.calls[0] as unknown[])[2]).toEqual({ timeout: 10000 })
    expect(r.location).toBe('precise')
    await web.requestPermissions({ notifications: true })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('AU-IRA-05 opening the phone settings and starting reject UNAVAILABLE; stopping resolves off [REQ-12]', async () => {
    await expect(web.openSettings({ target: 'app' })).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(web.start()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect((await web.stop()).state).toBe('off')
    expect((await web.getStatus()).state).toBe('off')
  })

  it('AU-IRA-06 setDataFiles answers ok with no records; the outbox and the taps are empty [REQ-12]', async () => {
    expect(await web.setDataFiles({ pointsPath: '/a', placesDbPath: '/b', dataVersion: 'v', contentHash: 'h' })).toEqual({ ok: true, records: 0, layers: 0 })
    expect(await web.drainOutbox()).toEqual({ rows: [], remaining: 0 })
    expect(await web.takeTaps()).toEqual({ taps: [] })
    expect((await web.getDiagnostics()).entries).toEqual([])
    await web.ackOutbox({ ids: ['x'] })
    await web.ackTap({ tapId: 'x' })
    await web.clearHistory()
  })

  it('AU-IRA-07 told places are kept in localStorage and ops apply as the native store applies them [REQ-12]', async () => {
    const fire: StateOp = { op: 'fire', placeId: 'p1', firedMs: 1000, rearmMs: 5000, lat5: 5150000, lon5: -100000, radiusM: 60 }
    await web.applyStateOps({ ops: [fire, { op: 'log', atMs: 1000 }] })
    await web.applyStateOps({ ops: [fire, { op: 'log', atMs: 1000 }, { op: 'left', placeId: 'p1' }] })
    const s = await web.loadEngineState()
    expect(s.fired).toEqual([{ placeId: 'p1', firedMs: 1000, rearmMs: 5000, left: true, lat5: 5150000, lon5: -100000, radiusM: 60 }])
    expect(s.alertLog).toEqual([1000])
    expect(JSON.parse(localStorage.getItem(WEB_STATE_KEY)!)).toEqual(s)
    await web.clearHistory()
    expect(await web.loadEngineState()).toEqual({ fired: [], alertLog: [] })
  })

  it('AU-IRA-08 a damaged stored state is read as empty [REQ-12]', async () => {
    localStorage.setItem(WEB_STATE_KEY, '{not json')
    expect(await web.loadEngineState()).toEqual({ fired: [], alertLog: [] })
  })

  it('AU-IRA-09 buzz vibrates when the browser can and resolves when it cannot [REQ-12]', async () => {
    const vibrate = vi.fn(() => true)
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
    await web.buzz({ pattern: [0, 250] })
    expect(vibrate).toHaveBeenCalledWith([0, 250])
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined })
    await expect(web.buzz({ pattern: [0, 250] })).resolves.toBeUndefined()
  })

  it('AU-IRA-10 setMarks counts what a replace holds and configure stores [REQ-12]', async () => {
    expect(await web.setMarks({ replace: { visited: ['a', 'b'], wanted: ['c'] } })).toEqual({ visited: 2, wanted: 1, hidden: 0 })
    expect(await web.configure({ settings: {} as never, disclosureVersion: 1, userAgent: 'x', canMarkVisited: false })).toEqual({ stored: true })
  })

  it('AU-IRA-11 the rejection codes are exactly the design list [REQ-12]', () => {
    expect([...REJECTION_CODES]).toEqual([
      'UNAVAILABLE', 'BAD_ARGUMENT', 'DISCLOSURE_REQUIRED', 'NOTIFICATIONS_NOT_ALLOWED', 'LOCATION_NOT_ALLOWED',
      'LOCATION_NOT_PRECISE', 'LOCATION_SERVICES_OFF', 'DATA_NOT_READY', 'DATA_MISMATCH', 'DATA_UNSUPPORTED',
      'NOT_VISIBLE', 'START_REFUSED', 'START_TIMEOUT',
    ])
  })
})
