import { describe, expect, it } from 'vitest'
import type { AlertsPlugin, AlertsPort } from '@rocks/core/ports'
import { FakePosition } from '../position/fake'
import { pluginProxy } from '../testing'
import { createBrowserAlerts } from './browser'
import { FakeAlerts } from './fake'
import { createAlerts } from './index'
import { ALERTS_METHODS, codeOf } from './methods'
import { createPhoneAlerts } from './phone'

class MemoryStorage {
  private m = new Map<string, string>()
  getItem = (k: string) => this.m.get(k) ?? null
  setItem = (k: string, v: string) => void this.m.set(k, v)
  removeItem = (k: string) => void this.m.delete(k)
}

describe('alerts adapters', () => {
  it('AU-ADAPT-140 in a browser the port is not available, answers off, refuses to explore and never errors on listeners [REQ-12]', async () => {
    const a = createAlerts({ native: false })
    expect(a.available).toBe(false)
    expect((await a.getStatus()).state).toBe('off')
    await expect(a.start()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(a.openSettings({ target: 'app' })).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    const h = await a.addListener('statusChanged', () => undefined)
    await expect(h.remove()).resolves.toBeUndefined()
  })

  it('AU-ADAPT-141 the browser port reports the web capabilities and maps the position permission to location values, asking only on request [REQ-12][REQ-06]', async () => {
    const position = new FakePosition('prompt')
    const a = createBrowserAlerts({ position, storage: new MemoryStorage(), nav: { vibrate: () => true } })
    expect(await a.getCapabilities()).toMatchObject({ platform: 'web', backgroundService: false, nativeNotifications: false, canBuzz: true })
    expect(await a.checkPermissions()).toEqual({ notifications: 'unavailable', location: 'prompt', locationServices: null, channels: null })
    expect(position.requested).toBe(0)
    expect((await a.requestPermissions({ location: true })).location).toBe('precise')
    expect(position.requested).toBe(1)
    position.setPermission('denied')
    expect((await a.checkPermissions()).location).toBe('denied')
    position.setPermission('approximate')
    expect((await a.checkPermissions()).location).toBe('approximate')
  })

  it('AU-ADAPT-142 the browser port keeps the told places in storage with the plugin store semantics, and clears them [REQ-12]', async () => {
    const storage = new MemoryStorage()
    const a = createBrowserAlerts({ position: new FakePosition(), storage })
    expect(await a.loadEngineState()).toEqual({ fired: [], alertLog: [] })
    await a.applyStateOps({ ops: [{ op: 'fire', placeId: 'p1', firedMs: 10, rearmMs: 99, lat5: 1, lon5: 2, radiusM: 100 }, { op: 'log', atMs: 10 }] })
    await a.applyStateOps({ ops: [{ op: 'rearm', placeId: 'p1', rearmMs: 50 }, { op: 'log', atMs: 10 }] })
    const s = await a.loadEngineState()
    expect(s.fired).toMatchObject([{ placeId: 'p1', rearmMs: 50, left: false }])
    expect(s.alertLog).toEqual([10])
    // a second port over the same storage sees the same state (a reload of the page)
    expect((await createBrowserAlerts({ position: new FakePosition(), storage }).loadEngineState()).fired).toHaveLength(1)
    await a.clearHistory()
    expect(await a.loadEngineState()).toEqual({ fired: [], alertLog: [] })
  })

  it('AU-ADAPT-143 the browser port buzzes with the pattern when it can and does nothing when it cannot or the page may not [REQ-12]', async () => {
    const patterns: number[][] = []
    const a = createBrowserAlerts({ position: new FakePosition(), storage: new MemoryStorage(), nav: { vibrate: (p) => (patterns.push(p as number[]), true) } })
    await a.buzz({ pattern: [200, 100, 200] })
    expect(patterns).toEqual([[200, 100, 200]])
    await expect(createBrowserAlerts({ position: new FakePosition(), storage: new MemoryStorage(), nav: {} }).buzz({ pattern: [1] })).resolves.toBeUndefined()
    const throwing = createBrowserAlerts({
      position: new FakePosition(),
      storage: new MemoryStorage(),
      nav: {
        vibrate: () => {
          throw new Error('not allowed')
        },
      },
    })
    await expect(throwing.buzz({ pattern: [1] })).resolves.toBeUndefined()
  })

  it('AU-ADAPT-144 the phone port calls the plugin by name with the same arguments, returns plain answers and never hangs on the plugin proxy [REQ-12]', async () => {
    const seen: string[] = []
    const plugin = pluginProxy({
      getStatus: async () => (seen.push('getStatus'), { state: 'off' }),
      configure: async (o: unknown) => (seen.push(`configure:${JSON.stringify(o)}`), { stored: true }),
      addListener: async (event: string, _fn: unknown) => (seen.push(`addListener:${event}`), { remove: async () => void seen.push('removed') }),
      removeAllListeners: async () => void seen.push('removeAll'),
    }) as unknown as AlertsPlugin
    const a = createPhoneAlerts(async () => ({ p: plugin }))
    expect(a.available).toBe(true)
    expect(await a.getStatus()).toEqual({ state: 'off' })
    await a.configure({ settings: { x: 1 } as never, disclosureVersion: 1, userAgent: 'ua', canMarkVisited: false })
    const h = await a.addListener('notificationTapped', () => undefined)
    expect(Object.keys(h)).toEqual(['remove'])
    await h.remove()
    await a.removeAllListeners()
    expect(seen).toEqual(['getStatus', 'configure:{"settings":{"x":1},"disclosureVersion":1,"userAgent":"ua","canMarkVisited":false}', 'addListener:notificationTapped', 'removed', 'removeAll'])
  })

  it('AU-ADAPT-145 a plugin rejection reaches the caller with its code [REQ-12]', async () => {
    const plugin = {
      start: async () => {
        throw Object.assign(new Error('app not visible'), { code: 'NOT_VISIBLE' })
      },
    } as unknown as AlertsPlugin
    const a = createPhoneAlerts(async () => ({ p: plugin }))
    await expect(a.start()).rejects.toMatchObject({ code: 'NOT_VISIBLE' })
    expect(codeOf(await a.start().catch((e: unknown) => e))).toBe('NOT_VISIBLE')
    expect(codeOf(new Error('alerts_unavailable'))).toBe('UNAVAILABLE')
    expect(codeOf(new Error('other'))).toBe('')
  })

  it('AU-ADAPT-146 the phone, the browser and the fake all have every method of the plugin and nothing else [REQ-12][REQ-15]', () => {
    const ports: [string, AlertsPort][] = [
      ['phone', createPhoneAlerts(async () => ({ p: {} as AlertsPlugin }))],
      ['browser', createBrowserAlerts({ position: new FakePosition(), storage: new MemoryStorage() })],
      ['fake', new FakeAlerts() as unknown as AlertsPort],
    ]
    for (const [name, port] of ports) {
      const own = Object.keys(port).filter((k) => typeof (port as unknown as Record<string, unknown>)[k] === 'function' && k !== 'handedOver')
      expect(own.sort(), name).toEqual([...ALERTS_METHODS].sort())
    }
  })
})

describe('the fake alerts port', () => {
  it('AU-ADAPT-147 by default it is the milestone 1 stand-in: unavailable, every call rejects, listeners are accepted [REQ-12]', async () => {
    const f = new FakeAlerts()
    expect(f.available).toBe(false)
    await expect(f.getStatus()).rejects.toThrow('alerts_unavailable')
    expect(f.calls).toEqual(['getStatus'])
    await expect((await f.addListener('statusChanged', () => undefined)).remove()).resolves.toBeUndefined()
  })

  it('AU-ADAPT-148 available, it never re-asks a refusal for good and answers what the test scripts [REQ-12]', async () => {
    const f = new FakeAlerts().setAvailable(true)
    f.requestAnswers = { notifications: 'denied', location: 'precise' }
    expect((await f.requestPermissions({ notifications: true, location: true })).notifications).toBe('denied')
    f.requestAnswers = { notifications: 'granted', location: 'precise' }
    // denied stays denied: the phone does not ask again
    expect((await f.requestPermissions({ notifications: true })).notifications).toBe('denied')
    expect((await f.checkPermissions()).location).toBe('precise')
  })

  it('AU-ADAPT-149 start checks what the plugin checks and rejects with its codes, in order [REQ-12]', async () => {
    const f = new FakeAlerts().setAvailable(true)
    const code = async () => codeOf(await f.start().catch((e: unknown) => e))
    expect(await code()).toBe('DISCLOSURE_REQUIRED')
    await f.configure({ settings: {} as never, disclosureVersion: 1, userAgent: 'ua', canMarkVisited: false })
    expect(await code()).toBe('NOTIFICATIONS_NOT_ALLOWED')
    f.setPermissions({ notifications: 'granted', location: 'approximate' })
    expect(await code()).toBe('LOCATION_NOT_PRECISE')
    f.setPermissions({ location: 'precise', locationServices: false })
    expect(await code()).toBe('LOCATION_SERVICES_OFF')
    f.setPermissions({ locationServices: true })
    expect(await code()).toBe('DATA_NOT_READY')
    await f.setDataFiles({ pointsPath: '/p', placesDbPath: '/d', dataVersion: 'v', contentHash: 'h' })
    f.visible = false
    expect(await code()).toBe('NOT_VISIBLE')
    f.visible = true
    expect((await f.start()).state).toBe('running')
    expect((await f.stop()).state).toBe('off')
  })

  it('AU-ADAPT-150 the outbox and the taps stay until acknowledged, and the failure switches reject once, always or never answer [REQ-12]', async () => {
    const f = new FakeAlerts().setAvailable(true)
    f.addOutboxRow({ placeId: 'a' })
    f.addOutboxRow({ placeId: 'b' })
    f.addTap({ tapId: 't1', placeIds: ['a'] })
    expect((await f.drainOutbox({ limit: 1 })).remaining).toBe(1)
    expect((await f.drainOutbox()).rows).toHaveLength(2)
    expect(await f.ackOutbox({ ids: ['row-1'] })).toEqual({ acked: 1 })
    expect((await f.drainOutbox()).rows.map((r) => r.placeId)).toEqual(['b'])
    expect((await f.takeTaps()).taps).toHaveLength(1)
    expect((await f.takeTaps()).taps).toHaveLength(1)
    await f.ackTap({ tapId: 't1' })
    expect((await f.takeTaps()).taps).toHaveLength(0)

    f.failNext('getStatus', 'START_REFUSED')
    await expect(f.getStatus()).rejects.toMatchObject({ code: 'START_REFUSED' })
    await expect(f.getStatus()).resolves.toBeDefined()
    f.failAlways('getStatus')
    await expect(f.getStatus()).rejects.toBeDefined()
    await expect(f.getStatus()).rejects.toBeDefined()
    f.clearFailures()
    f.hang('getStatus')
    const answer = await Promise.race([f.getStatus().then(() => 'answered'), Promise.resolve('waiting')])
    expect(answer).toBe('waiting')
  })

  it('AU-ADAPT-151 events reach listeners, and a removed listener hears nothing [REQ-12]', async () => {
    const f = new FakeAlerts().setAvailable(true)
    const heard: string[] = []
    const h = await f.addListener('notificationTapped', (t) => void heard.push(t.tapId))
    f.addTap({ tapId: 'x' }, true)
    await h.remove()
    f.addTap({ tapId: 'y' }, true)
    expect(heard).toEqual(['x'])
    expect(f.listenerCount('notificationTapped')).toBe(0)
  })
})
