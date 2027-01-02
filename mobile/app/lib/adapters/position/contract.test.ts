import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fix, PositionError, PositionPort } from '@rocks/core/ports'
import { createBrowserPosition } from './browser'
import { fixFromPosition, mapPositionError } from './convert'
import { FakePosition } from './fake'
import { createPhonePosition, permissionFrom } from './phone'

const geo = vi.hoisted(() => ({
  perm: { location: 'granted', coarseLocation: 'granted' } as { location: string; coarseLocation: string },
  watchOptions: [] as Record<string, unknown>[],
  callbacks: [] as ((p: unknown, err?: unknown) => void)[],
  watchCalls: 0,
  cleared: [] as string[],
  current: null as unknown,
}))
vi.mock('@capacitor/geolocation', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    Geolocation: pluginProxy({
      checkPermissions: async () => geo.perm,
      requestPermissions: async () => geo.perm,
      getCurrentPosition: async () => {
        if (geo.current instanceof Error) throw geo.current
        return geo.current
      },
      watchPosition: async (o: Record<string, unknown>, cb: (p: unknown, err?: unknown) => void) => {
        geo.watchOptions.push(o)
        geo.callbacks.push(cb)
        geo.watchCalls++
        return `w${geo.watchCalls}`
      },
      clearWatch: async ({ id }: { id: string }) => void geo.cleared.push(id),
    }),
  }
})

const position = (lat: number, lon: number, extra: Record<string, number | null> = {}) => ({
  coords: { latitude: lat, longitude: lon, accuracy: 12, altitude: null, speed: null, heading: null, ...extra },
  timestamp: 1_000,
})

/** A navigator whose geolocation can be driven by the test. */
function fakeNavigator() {
  const watchers = new Map<number, [(p: unknown) => void, (e: unknown) => void]>()
  let n = 0
  let permState = 'granted'
  const nav = {
    geolocation: {
      getCurrentPosition: (ok: (p: unknown) => void) => ok(position(51.5, -0.12)),
      watchPosition: (ok: (p: unknown) => void, err: (e: unknown) => void) => {
        watchers.set(++n, [ok, err])
        return n
      },
      clearWatch: (id: number) => void watchers.delete(id),
    },
    permissions: { query: async () => ({ state: permState }) },
  }
  return { nav: nav as unknown as Navigator, watchers, setPerm: (s: string) => (permState = s) }
}

beforeEach(() => {
  geo.perm = { location: 'granted', coarseLocation: 'granted' }
  geo.callbacks.length = 0
  geo.watchCalls = 0
  geo.cleared.length = 0
  geo.current = position(50.8, -2.47, { speed: 1.5, heading: 90 })
})

describe('PositionPort conversions', () => {
  it('AU-ADAPT-40 location granted is granted, only coarse granted is approximate, denied and prompt follow [REQ-06]', () => {
    expect(permissionFrom({ location: 'granted', coarseLocation: 'granted' })).toBe('granted')
    expect(permissionFrom({ location: 'denied', coarseLocation: 'granted' })).toBe('approximate')
    expect(permissionFrom({ location: 'denied', coarseLocation: 'denied' })).toBe('denied')
    expect(permissionFrom({ location: 'prompt', coarseLocation: 'prompt' })).toBe('prompt')
    expect(permissionFrom({ location: 'prompt-with-rationale', coarseLocation: 'prompt-with-rationale' })).toBe('prompt')
  })

  it('AU-ADAPT-41 a fix keeps speed and course only when they are real numbers, and errors map to the three codes [REQ-06]', () => {
    expect(fixFromPosition(position(1, 2))).toEqual({ lat: 1, lon: 2, accuracyM: 12, atMs: 1000 })
    expect(fixFromPosition(position(1, 2, { speed: 2, heading: 270, altitude: 30 }))).toEqual({
      lat: 1, lon: 2, accuracyM: 12, atMs: 1000, speedMps: 2, courseDeg: 270, altitudeM: 30,
    })
    expect(fixFromPosition(position(1, 2, { speed: Number.NaN, heading: -1 })).courseDeg).toBeUndefined()
    expect(mapPositionError({ code: 1 }).code).toBe('denied')
    expect(mapPositionError({ code: 3 }).code).toBe('timeout')
    expect(mapPositionError(new Error('Location services are disabled')).code).toBe('unavailable')
    expect(mapPositionError(new Error('Location permission was denied')).code).toBe('denied')
  })
})

const makers: [string, () => { port: PositionPort; emit: (f: Fix) => void }][] = [
  ['fake', () => { const f = new FakePosition(); f.emit({ lat: 51.5, lon: -0.12, accuracyM: 12, atMs: 1000 }); return { port: f, emit: (x) => f.emit(x) } }],
  ['browser', () => { const d = fakeNavigator(); return { port: createBrowserPosition(d.nav), emit: (x) => { for (const [ok] of d.watchers.values()) ok(position(x.lat, x.lon)) } } }],
  ['phone', () => ({ port: createPhonePosition(), emit: (x) => { for (const cb of geo.callbacks) cb(position(x.lat, x.lon)) } })],
]

describe.each(makers)('PositionPort contract: %s', (_n, make) => {
  it('AU-ADAPT-42 watch delivers each fix and stops delivering after cancel [REQ-06]', async () => {
    const { port, emit } = make()
    const got: Fix[] = []
    const stop = port.watch({ highAccuracy: true }, (f) => got.push(f), () => undefined)
    await vi.waitFor(() => expect(typeof stop).toBe('function'))
    await vi.waitFor(() => {
      emit({ lat: 52, lon: -1, accuracyM: 5, atMs: 2 })
      expect(got.length).toBeGreaterThan(0)
    })
    const n = got.length
    stop()
    await Promise.resolve()
    emit({ lat: 53, lon: -1, accuracyM: 5, atMs: 3 })
    expect(got).toHaveLength(n)
    expect(got[0]?.lat).toBe(52)
  })
})

describe('PositionPort phone and browser behaviour', () => {
  it('AU-ADAPT-43 the phone asks for both location permissions and answers the mapped value [REQ-06]', async () => {
    geo.perm = { location: 'denied', coarseLocation: 'granted' }
    const p = createPhonePosition()
    // Android explains first; an iPhone's own question comes at once (Apple 5.1.1(iv), I-100)
    expect([p.asksPlainly, createPhonePosition(true).asksPlainly]).toEqual([false, true])
    expect(await p.permission()).toBe('approximate')
    expect(await p.request()).toBe('approximate')
  })

  it('AU-ADAPT-44 the phone does not deliver fixes when only approximate location is allowed, it reports denied [REQ-06]', async () => {
    geo.perm = { location: 'denied', coarseLocation: 'granted' }
    const errs: PositionError[] = []
    createPhonePosition().watch({ highAccuracy: true }, () => undefined, (e) => errs.push(e))
    await vi.waitFor(() => expect(errs).toHaveLength(1))
    expect(errs[0]?.code).toBe('denied')
    expect(geo.watchCalls).toBe(0)
  })

  it('AU-ADAPT-45 the phone restarts a watch once after a timeout and reports the second one [REQ-06]', async () => {
    const errs: PositionError[] = []
    createPhonePosition().watch({ highAccuracy: true }, () => undefined, (e) => errs.push(e))
    await vi.waitFor(() => expect(geo.callbacks).toHaveLength(1))
    geo.callbacks[0]?.(null, { code: 3, message: 'Timeout expired' })
    await vi.waitFor(() => expect(geo.callbacks).toHaveLength(2))
    expect(errs).toHaveLength(0)
    expect(geo.cleared).toEqual(['w1'])
    geo.callbacks[1]?.(null, { code: 3, message: 'Timeout expired' })
    expect(errs.map((e) => e.code)).toEqual(['timeout'])
  })

  it('AU-ADAPT-50 the phone asks for a position every two seconds while it watches, not every twenty: the plugin takes the timeout as the interval when none is given, and the map then moved in twenty-second jumps [REQ-06]', async () => {
    geo.perm = { location: 'granted', coarseLocation: 'granted' }
    geo.watchOptions.length = 0
    const stop = createPhonePosition().watch({ highAccuracy: true }, () => undefined, () => undefined)
    await vi.waitFor(() => expect(geo.watchOptions).toHaveLength(1))
    expect(geo.watchOptions[0]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0, interval: 2000, minimumUpdateInterval: 1000 })
    // the timeout keeps its own meaning (how long to wait for a position) and is not the interval
    expect(geo.watchOptions[0]?.timeout).toBe(20000)
    stop()
  })

  it('AU-ADAPT-46 current rejects with a PositionError when the plugin throws [REQ-06]', async () => {
    geo.current = new Error('Location permission was denied')
    await expect(createPhonePosition().current({ timeoutMs: 1000, highAccuracy: true })).rejects.toMatchObject({ code: 'denied' })
  })

  it('AU-ADAPT-47 the browser reads permission state from navigator.permissions and falls back to prompt [REQ-06]', async () => {
    const d = fakeNavigator()
    const p = createBrowserPosition(d.nav)
    expect(await p.permission()).toBe('granted')
    d.setPerm('denied')
    expect(await p.permission()).toBe('denied')
    d.setPerm('prompt')
    expect(await p.permission()).toBe('prompt')
    expect(await createBrowserPosition({} as Navigator).permission()).toBe('prompt')
  })

  it('AU-ADAPT-49 the browser shares one watch between watchers and gives a new one the latest fix at once (a browser gives a second watch nothing until the position changes) [REQ-06]', async () => {
    const d = fakeNavigator()
    const p = createBrowserPosition(d.nav)
    const a: Fix[] = []
    const b: Fix[] = []
    const stopA = p.watch({ highAccuracy: true }, (x) => a.push(x), () => undefined)
    for (const [ok] of d.watchers.values()) ok(position(51.5, -0.12))
    expect(a).toHaveLength(1)
    const stopB = p.watch({ highAccuracy: true }, (x) => b.push(x), () => undefined)
    expect(d.watchers.size).toBe(1)
    await Promise.resolve()
    expect(b.map((x) => x.lat)).toEqual([51.5])
    for (const [ok] of d.watchers.values()) ok(position(51.6, -0.12))
    expect(a.map((x) => x.lat)).toEqual([51.5, 51.6])
    expect(b.map((x) => x.lat)).toEqual([51.5, 51.6])
    stopA()
    expect(d.watchers.size).toBe(1)
    for (const [ok] of d.watchers.values()) ok(position(51.7, -0.12))
    expect(a).toHaveLength(2)
    expect(b).toHaveLength(3)
    stopB()
    expect(d.watchers.size).toBe(0)
  })

  it('AU-ADAPT-48 the fake delivers only when granted, can fail on demand and counts its watchers [REQ-06]', async () => {
    const f = new FakePosition('denied')
    const got: Fix[] = []
    const errs: PositionError[] = []
    const stop = f.watch({ highAccuracy: true }, (x) => got.push(x), (e) => errs.push(e))
    expect(f.watcherCount).toBe(1)
    expect(errs[0]?.code).toBe('denied')
    f.emit({ lat: 1, lon: 1, accuracyM: 1, atMs: 1 })
    expect(got).toHaveLength(0)
    f.setPermission('granted')
    f.emit({ lat: 2, lon: 2, accuracyM: 1, atMs: 2 })
    expect(got).toHaveLength(1)
    f.fail('timeout')
    await expect(f.current({ timeoutMs: 1, highAccuracy: true })).rejects.toMatchObject({ code: 'timeout' })
    stop()
    expect(f.watcherCount).toBe(0)
  })
})
