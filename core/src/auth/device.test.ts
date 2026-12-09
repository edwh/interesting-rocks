import { describe, expect, it } from 'vitest'
import { FakeClock, MemoryPrefs, MemorySecureStore } from '../ports/fakes'
import { ServerError } from '../server/error'
import { jsonResponse, ScriptedHttp } from '../server/scriptedHttp.testkit'
import { ServerClient } from '../server/client'
import { createServerApi } from '../server/api'
import { QuietLog } from '../sync/engine.testkit'
import { DeviceIdentity, DEVICE_KEYS } from './device'

const T0 = 1796731200000

async function flush(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function make(o: { prefs?: MemoryPrefs; secure?: MemorySecureStore; clock?: FakeClock; http?: ScriptedHttp } = {}) {
  const clock = o.clock ?? new FakeClock({ nowMs: T0 })
  const prefs = o.prefs ?? new MemoryPrefs()
  const secure = o.secure ?? new MemorySecureStore()
  const http = o.http ?? new ScriptedHttp()
  const log = new QuietLog()
  let identity!: DeviceIdentity
  const client = new ServerClient({ http, clock, baseUrl: () => 'https://rocks.example.org', token: () => identity.token(), appVersion: '1.0.0', platform: 'android' })
  identity = new DeviceIdentity({ secure, prefs, clock, api: createServerApi(client), log, appVersion: '1.0.0', platform: 'android', label: 'Pixel 8' })
  return { clock, prefs, secure, http, log, identity }
}
let n = 0
const registered = () => jsonResponse(201, { deviceId: `dev${++n}`, token: `token-${n}-` + 'x'.repeat(30) })

/** Runs ensure() while moving the fake clock forward until it settles. */
async function ensureWith(h: ReturnType<typeof make>, stepMs: number, maxMs: number): Promise<{ ok: boolean; error?: unknown; deviceId?: string | null }> {
  let result: { ok: boolean; error?: unknown; deviceId?: string | null } | null = null
  h.identity.ensure().then(
    (r) => (result = { ok: true, deviceId: r.deviceId }),
    (e) => (result = { ok: false, error: e }),
  )
  for (let t = 0; t <= maxMs && result === null; t += stepMs) {
    await flush()
    h.clock.advance(stepMs)
  }
  await flush()
  if (result === null) throw new Error('ensure did not settle')
  return result
}

describe('DeviceIdentity', () => {
  it('CU-DEV-01 a first start registers once and keeps the token only in the secure store [REQ-07][REQ-14]', async () => {
    const h = make()
    h.http.enqueue(registered())
    const r = await h.identity.ensure()
    expect(r.deviceId).toMatch(/^dev/)
    expect(h.http.requests).toHaveLength(1)
    expect(h.http.requests[0]!.url).toBe('https://rocks.example.org/v1/devices')
    expect(JSON.parse(h.http.requests[0]!.body!)).toEqual({ platform: 'android', appVersion: '1.0.0', label: 'Pixel 8' })
    expect(h.http.requests[0]!.headers?.authorization).toBeUndefined()
    expect(await h.secure.get(DEVICE_KEYS.token)).toMatch(/^token-/)
    const marker = await h.prefs.get<{ at: number } | null>(DEVICE_KEYS.issued, null)
    expect(marker).toEqual({ at: T0 })
    expect(h.prefs.keys().map((k) => k).join(' ')).not.toContain('token-')
    await h.identity.ensure()
    expect(h.http.requests).toHaveLength(1)
  })

  it('CU-DEV-02 with a token in hand no request is made [REQ-07]', async () => {
    const h = make()
    await h.secure.set(DEVICE_KEYS.token, 'known-token')
    const r = await h.identity.ensure()
    expect(h.http.requests).toHaveLength(0)
    expect(r.deviceId).toBeNull()
    expect(await h.identity.token()).toBe('known-token')
  })

  it('CU-DEV-03 token() never registers: it answers null when there is no token [REQ-07]', async () => {
    const h = make()
    expect(await h.identity.token()).toBeNull()
    expect(h.http.requests).toHaveLength(0)
  })

  it('CU-DEV-04 a marker with an unreadable keystore re-reads at 1, 2, 4 and 8 s and uses the token when it appears [REQ-14]', async () => {
    const h = make()
    await h.secure.set(DEVICE_KEYS.token, 'kept-token')
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 86400000 })
    h.secure.failNextGet(3) // the first read and the first two re-reads answer null
    const r = await ensureWith(h, 500, 20000)
    expect(r.ok).toBe(true)
    expect(h.http.requests).toHaveLength(0)
    expect(await h.identity.token()).toBe('kept-token')
    expect(h.log.lines.some((l) => l.includes('secure store empty for an issued device'))).toBe(true)
  })

  it('CU-DEV-05 an empty keystore for an issued device does not register for ten minutes [REQ-14]', async () => {
    const h = make()
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 86400000 })
    const first = await ensureWith(h, 500, 20000)
    expect(first.ok).toBe(false)
    expect(first.error).toBeInstanceOf(ServerError)
    expect((first.error as ServerError).action).toBe('wait_retry_after')
    expect(h.http.requests).toHaveLength(0)
    h.clock.advance(9 * 60000)
    const second = await ensureWith(h, 500, 20000)
    expect(second.ok).toBe(false)
    expect(h.http.requests).toHaveLength(0)
  })

  it('CU-DEV-06 after the ten minutes a new device is registered and the old marker time is logged [REQ-14]', async () => {
    const h = make()
    const old = T0 - 86400000
    await h.prefs.set(DEVICE_KEYS.issued, { at: old })
    await ensureWith(h, 500, 20000)
    h.clock.advance(10 * 60000)
    h.http.enqueue(registered())
    const r = await ensureWith(h, 500, 20000)
    expect(r.ok).toBe(true)
    expect(h.http.requests).toHaveLength(1)
    expect(h.log.lines.some((l) => l.includes(`previous device issued at ${old}`))).toBe(true)
    expect(await h.secure.get(DEVICE_KEYS.token)).toMatch(/^token-/)
    const issuedAt = (await h.prefs.get<{ at: number }>(DEVICE_KEYS.issued, { at: 0 })).at
    expect(issuedAt).toBeGreaterThanOrEqual(T0 + 10 * 60000)
    expect(issuedAt).toBeLessThanOrEqual(h.clock.now())
    expect(await h.prefs.get(DEVICE_KEYS.grace, null)).toBeNull()
  })

  it('CU-DEV-07 the guard survives a restart: a new object with the same stores still waits [REQ-14]', async () => {
    const first = make()
    await first.prefs.set(DEVICE_KEYS.issued, { at: T0 - 86400000 })
    await ensureWith(first, 500, 20000)
    const second = make({ prefs: first.prefs, secure: first.secure, clock: first.clock })
    first.clock.advance(2 * 60000)
    const r = await ensureWith(second, 500, 20000)
    expect(r.ok).toBe(false)
    expect(second.http.requests).toHaveLength(0)
  })

  it('CU-DEV-08 a token that turns up during the guard ends it [REQ-14]', async () => {
    const h = make()
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 86400000 })
    await ensureWith(h, 500, 20000)
    await h.secure.set(DEVICE_KEYS.token, 'back-again')
    await h.identity.ensure()
    expect(await h.identity.token()).toBe('back-again')
    expect(await h.prefs.get(DEVICE_KEYS.grace, null)).toBeNull()
    expect(h.http.requests).toHaveLength(0)
  })

  it('CU-DEV-10 two ensure calls at once register once [REQ-07]', async () => {
    const h = make()
    h.http.respond(() => registered())
    const [a, b] = await Promise.all([h.identity.ensure(), h.identity.ensure()])
    expect(a.deviceId).toBe(b.deviceId)
    expect(h.http.requests).toHaveLength(1)
  })

  it('CU-DEV-11 a failed registration stores nothing and the next call tries again [REQ-07]', async () => {
    const h = make()
    h.http.enqueue(jsonResponse(500, { error: 'internal' }), registered())
    await expect(h.identity.ensure()).rejects.toBeInstanceOf(ServerError)
    expect(await h.secure.get(DEVICE_KEYS.token)).toBeNull()
    expect(await h.prefs.get(DEVICE_KEYS.issued, null)).toBeNull()
    await h.identity.ensure()
    expect(h.http.requests).toHaveLength(2)
  })

  it('CU-DEV-12 a secure store that cannot be written is a local error and no marker is kept [REQ-14]', async () => {
    const h = make()
    h.secure.setFailing(true)
    h.http.enqueue(registered())
    const e = await h.identity.ensure().catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e).not.toBeInstanceOf(ServerError)
    expect(await h.prefs.get(DEVICE_KEYS.issued, null)).toBeNull()
  })

  it('CU-DEV-13 no log line holds the token [REQ-14]', async () => {
    const h = make()
    h.http.enqueue(registered())
    await h.identity.ensure()
    const token = (await h.secure.get(DEVICE_KEYS.token))!
    expect(h.log.lines.join('\n')).not.toContain(token)
  })

  it('CU-DEV-14 the device id is kept for stamping rows and read back [REQ-09]', async () => {
    const h = make()
    h.http.enqueue(registered())
    const { deviceId } = await h.identity.ensure()
    expect(await h.identity.deviceId()).toBe(deviceId)
    const again = make({ prefs: h.prefs, secure: h.secure })
    expect(await again.identity.deviceId()).toBe(deviceId)
  })
})

describe('DeviceIdentity after a 401', () => {
  it('CU-DEV-20 a 401 long after the token was issued registers a new device and drops the old token [REQ-07]', async () => {
    const h = make()
    await h.secure.set(DEVICE_KEYS.token, 'old-token')
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 3600000 })
    h.http.enqueue(registered())
    expect(await h.identity.handleUnauthorised()).toBe('registered')
    expect(h.http.requests).toHaveLength(1)
    expect(h.http.requests[0]!.headers?.authorization).toBeUndefined()
    expect(await h.identity.token()).toMatch(/^token-/)
    expect(await h.identity.token()).not.toBe('old-token')
  })

  it('CU-DEV-21 a 401 within ten minutes of issuing waits instead of registering again [REQ-07]', async () => {
    const h = make()
    await h.secure.set(DEVICE_KEYS.token, 'fresh-token')
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 60000 })
    expect(await h.identity.handleUnauthorised()).toBe('wait')
    expect(h.http.requests).toHaveLength(0)
    expect(await h.identity.token()).toBe('fresh-token')
    h.clock.advance(9 * 60000)
    h.http.enqueue(registered())
    expect(await h.identity.handleUnauthorised()).toBe('registered')
  })

  it('CU-DEV-22 two 401s at once register once [REQ-07]', async () => {
    const h = make()
    await h.secure.set(DEVICE_KEYS.token, 'old-token')
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 3600000 })
    h.http.respond(() => registered())
    const [a, b] = await Promise.all([h.identity.handleUnauthorised(), h.identity.handleUnauthorised()])
    expect([a, b]).toEqual(['registered', 'registered'])
    expect(h.http.requests).toHaveLength(1)
  })

  it('CU-DEV-23 the listener hears about a new device so the app can show the person as signed out [REQ-07]', async () => {
    const h = make()
    const heard: (string | null)[] = []
    h.identity.onRegistered((id) => heard.push(id))
    await h.secure.set(DEVICE_KEYS.token, 'old-token')
    await h.prefs.set(DEVICE_KEYS.issued, { at: T0 - 3600000 })
    h.http.enqueue(registered())
    await h.identity.handleUnauthorised()
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatch(/^dev/)
  })
})
