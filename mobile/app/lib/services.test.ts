import { describe, expect, it } from 'vitest'
import { FakeClock, MemoryPrefs } from '@rocks/core/ports'
import type { BuildDefaults } from '@rocks/core/config'
import { fakeServices } from './adapters/fakes'
import { FakeAppLife } from './adapters/appLife/fake'
import { FakeHeading } from './adapters/heading/fake'
import { FakeLog } from './adapters/log/fake'
import { FakePosition } from './adapters/position/fake'
import { DEV_OVERRIDES_KEY, createServices } from './services'

const defaults: BuildDefaults = {
  version: '0.1.0',
  versionCode: 10000,
  build: 'debug',
  gitDescribe: 'test',
  appId: 'io.github.edwh.interestingrocks',
  scheme: 'interestingrocks',
}

describe('createServices', () => {
  it('AU-SVC-01 it builds every port for the browser from the build defaults, with no server set up [REQ-15]', async () => {
    const { services } = await createServices({ native: false, defaults }, undefined)
    for (const k of ['clock', 'prefs', 'secure', 'http', 'position', 'heading', 'network', 'haptics', 'share', 'files', 'appLife', 'links', 'alerts', 'geocoder', 'log', 'beacon', 'config'] as const) {
      expect(services[k], k).toBeDefined()
    }
    expect(services.config.serverUrl).toBe('')
    expect(services.config.build).toBe('debug')
    expect(services.alerts.available).toBe(false)
  })

  it('AU-SVC-02 a replaced adapter in the hooks wins over the real one, and the hooks clock is the clock of the whole app [REQ-15]', async () => {
    const clock = new FakeClock({ nowMs: 42 })
    const log = new FakeLog()
    const { services } = await createServices({ native: false, defaults }, { clock, adapters: { log } })
    expect(services.clock.now()).toBe(42)
    expect(services.log).toBe(log)
  })

  it('AU-SVC-03 the config is resolved with hooks over developer overrides over build defaults, and a refused address is logged [REQ-02][REQ-17]', async () => {
    const prefs = new MemoryPrefs()
    await prefs.set(DEV_OVERRIDES_KEY, { serverUrl: 'https://dev.example.test', dataUrl: 'ftp://nope.test' })
    const log = new FakeLog()
    const { services, resolved } = await createServices(
      { native: false, defaults },
      { adapters: { prefs, log }, config: { tileUrl: 'https://tiles.example.test/{z}/{x}/{y}.png' } },
    )
    expect(services.config.serverUrl).toBe('https://dev.example.test/')
    expect(services.config.tileUrl).toBe('https://tiles.example.test/{z}/{x}/{y}.png')
    expect(resolved.sources.serverUrl).toBe('override')
    expect(resolved.sources.tileUrl).toBe('hooks')
    expect(services.config.dataUrl).toBe('https://dev.example.test/data/')
    expect(log.find('address refused')).toHaveLength(1)
  })

  it('AU-SEAM-06 the hooks cannot set the build kind in a release build [REQ-15]', async () => {
    const { services } = await createServices({ native: false, defaults: { ...defaults, build: 'release' } }, { config: { build: 'debug', serverUrl: 'http://127.0.0.1:1/' } })
    expect(services.config.build).toBe('release')
    expect(services.config.serverUrl).toBe('')
  })

  it('AU-SVC-04 a storage part nobody wired fails loudly with its name when used, but is never mistaken for a promise [REQ-15]', async () => {
    const { services } = await createServices({ native: false, defaults }, undefined)
    expect(() => services.storage.openUser()).toThrow(/storage factory/)
    expect((services.storage as unknown as { then?: unknown }).then).toBeUndefined()
  })

  it('AU-SVC-05 a geocoder factory is given the real http and the clock; a beacon can be silenced by the hooks [REQ-15]', async () => {
    let got: unknown
    const { services } = await createServices(
      { native: false, defaults },
      { noBeacon: true },
      { geocoder: (d) => ((got = d), { lookup: async () => [] }) },
    )
    expect(got).toMatchObject({ http: services.http, clock: services.clock })
    const lines: unknown[] = []
    const real = console.info
    console.info = (...a: unknown[]) => void lines.push(a)
    try {
      services.beacon.emit('app-ready')
      const loud = (await createServices({ native: false, defaults }, undefined)).services
      loud.beacon.emit('app-ready')
    } finally {
      console.info = real
    }
    expect(lines).toHaveLength(1)
  })

  it('AU-SVC-06 fakeServices gives every port a fake that can be scripted and a debug config with no server [REQ-15]', () => {
    const { services, fakes } = fakeServices()
    expect(services.http).toBe(fakes.http)
    expect(services.config.serverUrl).toBe('')
    fakes.network.set({ online: false, type: 'none' })
    expect(fakes.network.listenerCount).toBe(0)
  })

  it('AU-SVC-07 the position and compass watches of the built services run only while the app is on screen [REQ-06][REQ-12]', async () => {
    const position = new FakePosition('granted')
    const heading = new FakeHeading()
    const appLife = new FakeAppLife()
    const { services } = await createServices({ native: false, defaults }, { adapters: { position, heading, appLife } })
    const stop = services.position.watch({ highAccuracy: true }, () => undefined, () => undefined)
    services.heading.watch(() => undefined)
    expect(position.watcherCount).toBe(1)
    appLife.emitBackground()
    expect(position.watcherCount).toBe(0)
    expect(heading.watcherCount).toBe(0)
    appLife.emitForeground()
    expect(position.watcherCount).toBe(1)
    expect(heading.watcherCount).toBe(1)
    stop()
    expect(position.watcherCount).toBe(0)
  })
})
