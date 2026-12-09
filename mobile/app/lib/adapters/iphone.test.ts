import { afterEach, describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { Heading } from '@rocks/core/ports'
import { FakePosition } from './position/fake'
import { isIosPlatform, isNativePlatform, nativePlatform } from './env'
import { createAlerts } from './alerts/index'
import { MAX_PULSES, createIosAlerts, playPattern } from './alerts/ios'
import { createPhoneAppLife } from './appLife/phone'
import { createCompassHeading } from './heading/browser'
import { createPhoneLinks } from './links/phone'
import { appleMapsUrl } from './links/urls'

// Decision I-22: every adapter that asks which platform it is on takes a path that works on an iPhone, with no native
// code of ours. The platform is faked through the global the Capacitor bridge installs.
const g = globalThis as { Capacitor?: unknown }
const shell = (platform: string | null) => {
  g.Capacitor = platform === null ? undefined : { isNativePlatform: () => true, getPlatform: () => platform }
}
afterEach(() => shell(null))

describe('which phone the shell runs on', () => {
  it('AU-IOS-ENV-01 an iPhone, an Android phone and a browser are told apart; a bridge that throws is not an iPhone [REQ-20][REQ-15]', () => {
    shell('ios')
    expect([isNativePlatform(), nativePlatform(), isIosPlatform()]).toEqual([true, 'ios', true])
    shell('android')
    expect([nativePlatform(), isIosPlatform()]).toEqual(['android', false])
    shell(null)
    expect([isNativePlatform(), nativePlatform(), isIosPlatform()]).toEqual([false, 'web', false])
    g.Capacitor = { isNativePlatform: () => true, getPlatform: () => { throw new Error('x') } }
    expect(nativePlatform()).toBe('android')
  })

  it('AU-IOS-ENV-02 the app reports itself as an iPhone (device registration, reports, the app info) [REQ-07][REQ-08]', async () => {
    expect((await createPhoneAppLife('ios').info()).platform).toBe('ios')
    shell('ios')
    expect((await createPhoneAppLife().info()).platform).toBe('ios')
    shell('android')
    expect((await createPhoneAppLife().info()).platform).toBe('android')
  })
})

describe('the alerts port on an iPhone', () => {
  const deps = (over: Partial<Parameters<typeof createIosAlerts>[0]> = {}) => {
    const log: string[] = []
    const store = new Map<string, string>()
    return {
      log,
      d: {
        position: new FakePosition('prompt'),
        vibrateOnce: async () => void log.push('buzz'),
        sleep: async (ms: number) => void log.push(`wait ${ms}`),
        openAppSettings: async () => void log.push('settings'),
        storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
        ...over,
      },
    }
  }

  it('AU-IOS-ALERT-10 is the page\'s own (not available, no exploring, no notifications) and says it is an iPhone; the factory picks it on an iPhone only [REQ-20][REQ-12]', async () => {
    const { d } = deps()
    const a = createIosAlerts(d)
    expect(a.available).toBe(false)
    const c = await a.getCapabilities()
    expect(c).toMatchObject({ platform: 'ios', backgroundService: false, nativeNotifications: false, canBuzz: true })
    expect((await a.checkPermissions()).notifications).toBe('unavailable')
    await expect(a.start()).rejects.toBeTruthy()
    // the factory: an iPhone gets this port, a browser its own
    expect((await createAlerts({ native: true, ios: true }).getCapabilities()).platform).toBe('ios')
    expect((await createAlerts({ native: false }).getCapabilities()).platform).toBe('web')
    expect(createAlerts({ native: true, ios: false }).available).toBe(true)
  })

  it('AU-IOS-ALERT-11 asks the location question through the phone\'s position plugin and opens the app\'s page in Settings [REQ-12]', async () => {
    const { d, log } = deps()
    const a = createIosAlerts(d)
    expect((await a.requestPermissions({ location: true })).location).toBe('precise')
    expect((d.position as FakePosition).requested).toBe(1)
    await a.openSettings({ target: 'location' })
    expect(log).toEqual(['settings'])
  })

  it('AU-IOS-ALERT-12 a buzz plays the pattern as single pulses with its pauses, at most three; a failing vibration is quiet [REQ-12]', async () => {
    const { d, log } = deps()
    await createIosAlerts(d).buzz({ pattern: [0, 200, 100, 200, 100, 200, 100, 200] })
    expect(log).toEqual(['buzz', 'wait 200', 'buzz', 'wait 300', 'buzz'])
    expect(log.filter((l) => l === 'buzz').length).toBe(MAX_PULSES)
    expect(await playPattern([300], d)).toBe(1)
    const failing = deps({ vibrateOnce: async () => { throw new Error('no haptics') } })
    await expect(createIosAlerts(failing.d).buzz({ pattern: [100] })).resolves.toBeUndefined()
  })

  it('AU-IOS-ALERT-13 the told places are kept between starts, as in the browser [REQ-12]', async () => {
    const { d } = deps()
    const a = createIosAlerts(d)
    await a.applyStateOps({ ops: [{ op: 'fire', placeId: 'p1' as never, firedMs: 1000, rearmMs: 9000, lat5: 5400000, lon5: -200000, radiusM: 50 }, { op: 'log', atMs: 1000 }] })
    const b = createIosAlerts(d)
    const s = await b.loadEngineState()
    expect(s.fired.map((f) => f.placeId)).toEqual(['p1'])
    expect(s.alertLog.length).toBe(1)
    await b.clearHistory()
    expect((await createIosAlerts(d).loadEngineState()).fired).toEqual([])
  })
})

describe('links on an iPhone', () => {
  it('AU-IOS-LINK-01 directions open Apple Maps at the place (an iPhone has no geo: handler); Android keeps geo:; other links are unchanged [REQ-20][REQ-03][REQ-06]', async () => {
    const opened: string[] = []
    const win = { open: (u: string | URL | undefined) => (opened.push(String(u)), null), location: { href: '' } } as unknown as Pick<Window, 'open' | 'location'>
    const log = { warn: () => undefined }
    const place = { lat: 54.4609, lon: -3.0886, name: 'Stone (circle)' }
    await createPhoneLinks(log, win, true).directions(place)
    expect(opened).toEqual(['https://maps.apple.com/?ll=54.4609,-3.0886&q=Stone%20circle'])
    expect(appleMapsUrl(place)).toBe(opened[0])
    await createPhoneLinks(log, win, false).directions(place)
    expect(win.location.href).toMatch(/^geo:0,0\?q=54\.4609,-3\.0886/)
    await createPhoneLinks(log, win, true).openExternal('mailto:hello@example.org')
    expect(win.location.href).toBe('mailto:hello@example.org')
  })
})

describe('the compass on an iPhone', () => {
  it('AU-IOS-HEAD-01 listens to deviceorientation, asks for the sensor once per watch, and reads webkitCompassHeading [REQ-20][REQ-06]', async () => {
    const listeners = new Map<string, (e: Event) => void>()
    const win = {
      addEventListener: (n: string, f: (e: Event) => void) => void listeners.set(n, f),
      removeEventListener: (n: string) => void listeners.delete(n),
      screen: { orientation: { angle: 0 } },
    }
    let asked = 0
    const h = createCompassHeading(new FakeClock({ nowMs: 5 }), win as never, { requestPermission: async () => (asked++, 'granted') })
    const seen: Heading[] = []
    const stop = h.watch((x) => seen.push(x))
    expect([...listeners.keys()]).toEqual(['deviceorientation'])
    expect(asked).toBe(1)
    listeners.get('deviceorientation')!({ alpha: 10, webkitCompassHeading: 92, webkitCompassAccuracy: 10 } as never)
    expect(seen).toEqual([{ deg: 92, accuracy: 'high', atMs: 5 }])
    expect(h.available()).toBe(true)
    stop()
    expect(listeners.size).toBe(0)
    // a refusal is quiet: no compass, nothing thrown
    const refused = createCompassHeading(new FakeClock(), win as never, { requestPermission: async () => { throw new Error('NotAllowedError') } })
    expect(() => refused.watch(() => undefined)()).not.toThrow()
    // Android and the browser keep deviceorientationabsolute
    createCompassHeading(new FakeClock(), win as never).watch(() => undefined)
    expect([...listeners.keys()]).toEqual(['deviceorientationabsolute'])
  })
})
