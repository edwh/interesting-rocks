import { describe, expect, it } from 'vitest'
import { FakeClock } from '../ports/fakes'
import { TransportError } from '../ports/http'
import { ServerClient, USER_AGENT_PREFIX } from './client'
import { ServerError } from './error'
import { createServerApi } from './api'
import { jsonResponse, ScriptedHttp } from './scriptedHttp.testkit'

function make(over: { baseUrl?: string | null; token?: string | null } = {}) {
  const http = new ScriptedHttp()
  const clock = new FakeClock({ nowMs: 1796731200000 })
  const client = new ServerClient({
    http,
    clock,
    baseUrl: () => (over.baseUrl === undefined ? 'https://rocks.example.org' : over.baseUrl),
    token: async () => (over.token === undefined ? 'tok-123' : over.token),
    appVersion: '1.2.3',
    platform: 'android',
  })
  return { http, clock, client, api: createServerApi(client) }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

async function failure(p: Promise<unknown>): Promise<ServerError> {
  try {
    await p
  } catch (e) {
    if (e instanceof ServerError) return e
    throw e
  }
  throw new Error('expected a ServerError')
}

describe('ServerClient', () => {
  it('CU-SRV-01 adds the base url, bearer, user agent and JSON headers [REQ-07]', async () => {
    const { http, client } = make()
    http.enqueue(jsonResponse(200, { ok: true }))
    await client.request({ method: 'POST', path: '/v1/auth/signout' })
    const r = http.requests[0]!
    expect(r.url).toBe('https://rocks.example.org/v1/auth/signout')
    expect(r.headers).toMatchObject({ authorization: 'Bearer tok-123', accept: 'application/json', 'user-agent': `${USER_AGENT_PREFIX}/1.2.3 (android)` })
    expect(r.headers?.['content-type']).toBeUndefined()
  })

  it('CU-SRV-02 a body is sent as JSON text with a content type [REQ-07]', async () => {
    const { http, client } = make()
    http.enqueue(jsonResponse(200, {}))
    await client.request({ method: 'POST', path: '/v1/x', body: { a: 1 } })
    expect(http.requests[0]!.body).toBe('{"a":1}')
    expect(http.requests[0]!.headers?.['content-type']).toBe('application/json')
  })

  it('CU-SRV-03 a trailing slash on the base address does not double up [REQ-07]', async () => {
    const { http, client } = make({ baseUrl: 'https://rocks.example.org/' })
    http.enqueue(jsonResponse(200, {}))
    await client.request({ method: 'GET', path: '/v1/me' })
    expect(http.requests[0]!.url).toBe('https://rocks.example.org/v1/me')
  })

  it('CU-SRV-04 with no token no Authorization header is sent [REQ-07]', async () => {
    const { http, client } = make({ token: null })
    http.enqueue(jsonResponse(201, { deviceId: 'd', token: 't' }))
    await client.request({ method: 'POST', path: '/v1/devices', body: {} })
    expect(http.requests[0]!.headers?.authorization).toBeUndefined()
  })

  it('CU-SRV-05 auth none never sends the token even when one is held [REQ-07]', async () => {
    const { http, client } = make()
    http.enqueue(jsonResponse(200, {}))
    await client.request({ method: 'POST', path: '/v1/auth/approve', body: { link: 'x' }, auth: 'none' })
    expect(http.requests[0]!.headers?.authorization).toBeUndefined()
  })

  it('CU-SRV-06 no server address: nothing is sent and the error says so [REQ-08]', async () => {
    const { http, client } = make({ baseUrl: null })
    const e = await failure(client.request({ method: 'GET', path: '/v1/me' }))
    expect(e.kind).toBe('not_configured')
    expect(e.action).toBe('skip')
    expect(http.requests).toHaveLength(0)
    const empty = make({ baseUrl: '' })
    expect((await failure(empty.client.request({ method: 'GET', path: '/v1/me' }))).kind).toBe('not_configured')
  })

  it('CU-SRV-07 a non-2xx answer becomes a ServerError and is never retried by the client [REQ-08]', async () => {
    const { http, client } = make()
    http.enqueue(jsonResponse(500, { error: 'internal', message: 'x' }), jsonResponse(200, {}))
    const e = await failure(client.request({ method: 'GET', path: '/v1/me' }))
    expect(e.kind).toBe('server')
    expect(e.retryable).toBe(true)
    expect(http.requests).toHaveLength(1)
  })

  it('CU-SRV-08 a request that never answers times out by the injected clock, 20 s by default [REQ-05]', async () => {
    const { http, clock, client } = make()
    http.enqueue('hang')
    const p = failure(client.request({ method: 'GET', path: '/v1/me' }))
    await flush()
    expect(http.requests[0]!.timeoutMs).toBe(20000)
    clock.advance(19999)
    clock.advance(1)
    const e = await p
    expect(e.kind).toBe('timeout')
    expect(e.retryable).toBe(true)
    http.releaseHung()
  })

  it('CU-SRV-09 the sign-in poll waits 15 s, not 20 [REQ-07]', async () => {
    const { http, clock, api } = make()
    http.enqueue('hang')
    const p = failure(api.signIn.poll('Zk2n0wQ8c5Jt7LfV3bYh1pRa'))
    await flush()
    expect(http.requests[0]!.timeoutMs).toBe(15000)
    clock.advance(15000)
    expect((await p).kind).toBe('timeout')
    http.releaseHung()
  })

  it('CU-SRV-10 a transport failure becomes unreachable or timeout, retryable [REQ-05]', async () => {
    const { http, client } = make()
    http.enqueue(new TransportError('unreachable', 'no route'))
    const e = await failure(client.request({ method: 'GET', path: '/v1/me' }))
    expect(e.kind).toBe('unreachable')
    expect(e.retryable).toBe(true)
  })

  it('CU-SRV-11 a thrown non-ServerError from the port is wrapped as unreachable [REQ-05]', async () => {
    const { http, client } = make()
    http.respond(() => {
      throw new TypeError('Failed to fetch')
    })
    const e = await failure(client.request({ method: 'GET', path: '/v1/me' }))
    expect(e.kind).toBe('unreachable')
    expect(e.message).not.toContain('Failed to fetch')
  })

  it('CU-SRV-12 a 2xx that is not JSON is bad_response [REQ-08]', async () => {
    const { http, client } = make()
    http.enqueue({ status: 200, headers: {}, text: '<html>Sign in to the wifi</html>' })
    const e = await failure(client.request({ method: 'GET', path: '/v1/me' }))
    expect(e.kind).toBe('bad_response')
  })

  it('CU-SRV-13 a 2xx whose JSON is not an object is bad_response [REQ-08]', async () => {
    const { http, client } = make()
    http.enqueue(jsonResponse(200, 'null'), jsonResponse(200, '[1]'), jsonResponse(200, ''))
    for (let i = 0; i < 3; i++) expect((await failure(client.request({ method: 'GET', path: '/v1/me' }))).kind).toBe('bad_response')
  })

  it('CU-SRV-14 the timer is cancelled when the answer arrives [REQ-05]', async () => {
    const { http, clock, client } = make()
    http.enqueue(jsonResponse(200, { ok: true }))
    await client.request({ method: 'GET', path: '/v1/me' })
    expect(clock.pending()).toBe(0)
  })

  it('CU-SRV-15 the token is read for every request, so a new device token is used at once [REQ-07]', async () => {
    let tok: string | null = 'one'
    const http = new ScriptedHttp().respond(() => jsonResponse(200, {}))
    const client = new ServerClient({ http, clock: new FakeClock(), baseUrl: () => 'https://x.example', token: async () => tok, appVersion: '1.0.0', platform: 'android' })
    await client.request({ method: 'GET', path: '/v1/me' })
    tok = 'two'
    await client.request({ method: 'GET', path: '/v1/me' })
    expect(http.requests.map((r) => r.headers?.authorization)).toEqual(['Bearer one', 'Bearer two'])
  })
})

describe('ServerApi', () => {
  it('CU-SRV-20 every endpoint method uses the method, path and body of api.md [REQ-07][REQ-08][REQ-09]', async () => {
    const { http, api } = make()
    http.respond(() => jsonResponse(200, { ok: true, status: [], reports: [], suggestions: [], devices: [], items: [] }))
    const report = { v: 1 } as never
    await api.health()
    await api.devices.register({ platform: 'android', appVersion: '1.0.0', label: 'Pixel 8' })
    await api.me()
    await api.signIn.start('a@b.org')
    await api.signIn.poll('req1')
    await api.signIn.approve('link1')
    await api.signIn.signOut()
    await api.account.devices()
    await api.account.signOutDevice('dev1')
    await api.sync({ cursor: 'c.1', items: [] })
    await api.reports.create(report)
    await api.reports.list({ cursor: '5', limit: 10, place: 'p-1' })
    await api.reports.get('rid')
    await api.reports.withdraw('rid')
    await api.status(['a', 'b'])
    await api.statusChanges({ since: '4711', limit: 100 })
    await api.suggestions.create({ id: 's', name: 'n', covers: 'c' })
    await api.suggestions.list()
    await api.account.requestDeletion()
    await api.account.deleteAccount('123456')
    const seen = http.requests.map((r) => `${r.method} ${r.url.replace('https://rocks.example.org', '')}${r.body ? ' ' + r.body : ''}`)
    expect(seen).toEqual([
      'GET /v1/health',
      'POST /v1/devices {"platform":"android","appVersion":"1.0.0","label":"Pixel 8"}',
      'GET /v1/me',
      'POST /v1/auth/start {"email":"a@b.org"}',
      'GET /v1/auth/poll/req1',
      'POST /v1/auth/approve {"link":"link1"}',
      'POST /v1/auth/signout',
      'GET /v1/me/devices',
      'POST /v1/me/devices/dev1/signout',
      'POST /v1/sync {"cursor":"c.1","items":[]}',
      'POST /v1/reports {"v":1}',
      'GET /v1/reports?cursor=5&limit=10&place=p-1',
      'GET /v1/reports/rid',
      'DELETE /v1/reports/rid',
      'GET /v1/status?ids=a,b',
      'GET /v1/status/changes?since=4711&limit=100',
      'POST /v1/suggestions {"id":"s","name":"n","covers":"c"}',
      'GET /v1/suggestions',
      'POST /v1/me/deletion',
      'POST /v1/me/delete {"code":"123456"}',
    ])
  })

  it('CU-SRV-20b the photo endpoints use the method, path and body of api.md section 18, with the device bearer [REQ-22]', async () => {
    const { http, api } = make()
    http.respond(() => jsonResponse(200, { ok: true, photos: [], next: null }))
    await api.photos.mine({ limit: 100, place: 'p-1' })
    await api.photos.remove('0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4f01')
    await api.photos.place('wd-q1/2')
    await api.photos.flag('Jm3x9Qe2kTzA1bC4dE5fGh', { reason: 'offensive', note: 'Rude words.' })
    await api.photos.flag('k-2', { reason: 'other' })
    expect(http.requests.map((r) => `${r.method} ${r.url.replace('https://rocks.example.org', '')}${r.body ? ' ' + r.body : ''}`)).toEqual([
      'GET /v1/me/photos?limit=100&place=p-1',
      'DELETE /v1/photos/0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4f01',
      'GET /v1/places/wd-q1%2F2/photos',
      'POST /v1/photos/Jm3x9Qe2kTzA1bC4dE5fGh/flags {"reason":"offensive","note":"Rude words."}',
      'POST /v1/photos/k-2/flags {"reason":"other"}',
    ])
    expect(http.requests.map((r) => r.headers?.authorization)).toEqual(Array(5).fill('Bearer tok-123'))
  })

  it('CU-SRV-21 sign-in approve and device registration are sent with the token rules of api.md [REQ-07]', async () => {
    const { http, api } = make()
    http.respond(() => jsonResponse(200, { ok: true, deviceId: 'd', token: 't', signedIn: false }))
    await api.devices.register({ platform: 'android', appVersion: '1.0.0' })
    await api.signIn.approve('l', { asDevice: false })
    await api.signIn.approve('l')
    expect(http.requests.map((r) => r.headers?.authorization)).toEqual([undefined, undefined, 'Bearer tok-123'])
  })

  it('CU-SRV-22 report ids and place ids in a path are escaped [REQ-08]', async () => {
    const { http, api } = make()
    http.respond(() => jsonResponse(200, { reports: [], next: null }))
    await api.reports.get('a/b c')
    expect(http.requests[0]!.url).toBe('https://rocks.example.org/v1/reports/a%2Fb%20c')
  })

  it('CU-SRV-23 an answer is returned as the server sent it, extra fields kept and ignored by callers [REQ-08]', async () => {
    const { http, api } = make()
    http.enqueue(jsonResponse(200, { ok: true, version: '1.0.0', schemaVersion: 4, dataVersion: null, serverNowMs: 5, brandNew: [1] }))
    const h = await api.health()
    expect(h.serverNowMs).toBe(5)
  })

  it('CU-SRV-24 status ids over 100 are refused before anything is sent [REQ-08]', async () => {
    const { http, api } = make()
    const ids = Array.from({ length: 101 }, (_, i) => `p-${i}`)
    const e = await failure(api.status(ids))
    expect(e.kind).toBe('invalid')
    expect(http.requests).toHaveLength(0)
  })
})
