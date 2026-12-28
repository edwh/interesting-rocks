import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { Heading, HeadingPort } from '@rocks/core/ports'
import { createCompassHeading, headingFromEvent } from './browser'
import { FakeHeading } from './fake'
import { NATIVE_PREFERRED_MS, createAndroidHeading } from './phone'

function fakeWindow(angle = 0) {
  const handlers = new Set<(e: unknown) => void>()
  return {
    win: {
      addEventListener: (_t: string, h: (e: unknown) => void) => handlers.add(h),
      removeEventListener: (_t: string, h: (e: unknown) => void) => handlers.delete(h),
      screen: { orientation: { angle } },
    } as unknown as Window,
    fire: (e: { alpha: number | null }) => handlers.forEach((h) => h(e)),
    count: () => handlers.size,
  }
}

const makers: [string, () => { port: HeadingPort; emit: (deg: number) => void }][] = [
  ['fake', () => { const f = new FakeHeading(false); return { port: f, emit: (d) => { f.setAvailable(true); f.emit(d) } } }],
  ['browser', () => { const w = fakeWindow(); return { port: createCompassHeading(new FakeClock(), w.win), emit: (d) => w.fire({ alpha: (360 - d) % 360 }) } }],
]

describe.each(makers)('HeadingPort contract: %s', (_n, make) => {
  it('AU-ADAPT-50 it is unavailable until a reading arrives, then readings reach the watcher until cancelled [REQ-06]', () => {
    const { port, emit } = make()
    const got: Heading[] = []
    expect(port.available()).toBe(false)
    const stop = port.watch((h) => got.push(h))
    emit(90)
    expect(port.available()).toBe(true)
    expect(got.map((h) => Math.round(h.deg))).toEqual([90])
    stop()
    emit(180)
    expect(got).toHaveLength(1)
  })
})

describe('Heading conversions', () => {
  it('AU-ADAPT-51 alpha counts anticlockwise, so the heading is 360 minus alpha plus the screen angle, modulo 360 [REQ-06]', () => {
    expect(headingFromEvent({ alpha: 0 }, 0)).toBe(0)
    expect(headingFromEvent({ alpha: 90 }, 0)).toBe(270)
    expect(headingFromEvent({ alpha: 90 }, 90)).toBe(0)
    expect(headingFromEvent({ alpha: 350 }, 0)).toBe(10)
    expect(headingFromEvent({ alpha: null }, 0)).toBeNull()
  })

  it('AU-ADAPT-52 a reading with no alpha is ignored and leaves the compass unavailable [REQ-06]', () => {
    const w = fakeWindow()
    const port = createCompassHeading(new FakeClock(), w.win)
    port.watch(() => undefined)
    w.fire({ alpha: null })
    expect(port.available()).toBe(false)
  })

  it('AU-ADAPT-53 a desktop with no window events gives a port that is never available and does not throw [REQ-06]', () => {
    const port = createCompassHeading(new FakeClock(), {} as unknown as Window)
    expect(port.watch(() => undefined)).toBeTypeOf('function')
    expect(port.available()).toBe(false)
  })

  it('AU-ADAPT-54 the screen angle is read at the moment of each reading, and the fake can be switched off [REQ-06]', () => {
    const w = fakeWindow(90)
    const port = createCompassHeading(new FakeClock(), w.win)
    const got: number[] = []
    port.watch((h) => got.push(h.deg))
    w.fire({ alpha: 90 })
    expect(got).toEqual([0])
    const f = new FakeHeading()
    f.setFailing(true)
    expect(f.available()).toBe(false)
  })
})

describe('The Android compass: the plugin first, the web view second', () => {
  function plugin() {
    let listener: ((r: { deg: number; accuracy: Heading['accuracy'] }) => void) | null = null
    const calls: string[] = []
    const p = {
      startCompass: async () => {
        calls.push('start')
        return { available: true }
      },
      stopCompass: async () => {
        calls.push('stop')
      },
      addListener: async (_e: 'compass', fn: (r: { deg: number; accuracy: Heading['accuracy'] }) => void) => {
        listener = fn
        return { remove: async () => { calls.push('remove'); listener = null } }
      },
    }
    return { loader: async () => ({ p }), send: (deg: number, accuracy: Heading['accuracy'] = 'high') => listener?.({ deg, accuracy }), calls, live: () => listener !== null }
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('AU-ADAPT-97 the plugin\'s readings are used with their accuracy, and the sensors are switched off when the watch ends [REQ-06]', async () => {
    const clock = new FakeClock()
    const w = fakeWindow()
    const pl = plugin()
    const port = createAndroidHeading(clock, createCompassHeading(clock, w.win), pl.loader)
    const got: Heading[] = []
    const stop = port.watch((h) => got.push(h))
    await settle()
    expect(pl.calls).toEqual(['start'])
    expect(port.available()).toBe(false)
    pl.send(370, 'low')
    expect(port.available()).toBe(true)
    expect(got.map((h) => [h.deg, h.accuracy])).toEqual([[10, 'low']])
    // The web view's reading is dropped while the plugin speaks.
    clock.advance(200)
    w.fire({ alpha: 90 })
    expect(got).toHaveLength(1)
    stop()
    expect(pl.calls).toEqual(['start', 'remove', 'stop'])
    expect(w.count()).toBe(0)
  })

  it('AU-ADAPT-98 with the plugin silent or missing the web view\'s event is used, as before [REQ-06]', async () => {
    const clock = new FakeClock()
    const w = fakeWindow()
    const pl = plugin()
    const port = createAndroidHeading(clock, createCompassHeading(clock, w.win), pl.loader)
    const got: number[] = []
    port.watch((h) => got.push(h.deg))
    await settle()
    w.fire({ alpha: 90 })
    expect(got).toEqual([270])
    // The plugin speaks, then falls silent for over a second: the web view's readings count again.
    pl.send(45)
    w.fire({ alpha: 90 })
    clock.advance(NATIVE_PREFERRED_MS)
    w.fire({ alpha: 180 })
    expect(got).toEqual([270, 45, 180])

    const w2 = fakeWindow()
    const broken = createAndroidHeading(clock, createCompassHeading(clock, w2.win), () => Promise.reject(new Error('no plugin')))
    const got2: number[] = []
    broken.watch((h) => got2.push(h.deg))
    await settle()
    w2.fire({ alpha: 0 })
    expect(got2).toEqual([0])
  })

  it('AU-ADAPT-99 a watch ended before the plugin has loaded never leaves the sensors on [REQ-06]', async () => {
    const clock = new FakeClock()
    const pl = plugin()
    const port = createAndroidHeading(clock, createCompassHeading(clock, fakeWindow().win), pl.loader)
    const stop = port.watch(() => undefined)
    stop()
    await settle()
    await settle()
    expect(pl.calls.filter((c) => c === 'start').length).toBe(pl.calls.filter((c) => c === 'stop').length)
    expect(pl.live()).toBe(false)
  })
})
