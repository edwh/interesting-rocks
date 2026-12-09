import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeClock, TransportError } from '@rocks/core/ports'
import type { HttpPort, HttpRequest } from '@rocks/core/ports'
import { createBrowserHttp } from './browser'
import { FakeHttp } from './fake'
import { createPhoneHttp } from './phone'

const native = vi.hoisted(() => ({
  seen: [] as unknown[],
  mode: 'ok' as 'ok' | 'hang' | 'throw',
}))
vi.mock('@capacitor/core', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    CapacitorHttp: pluginProxy({
      request: async (o: { url: string; data?: string }) => {
        native.seen.push(o)
        if (native.mode === 'hang') return new Promise(() => undefined)
        if (native.mode === 'throw') throw new Error('Unable to resolve host')
        return { status: 201, headers: { 'Content-Type': 'application/json', 'Retry-After': '3' }, data: '{"ok":true}' }
      },
    }),
  }
})

let clock: FakeClock
beforeEach(() => {
  clock = new FakeClock()
  native.seen.length = 0
  native.mode = 'ok'
})

const post: HttpRequest = { method: 'POST', url: 'https://x.test/v1/a', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}', timeoutMs: 5000 }

function fetchOk(): typeof fetch {
  return (async (_url: string, init?: RequestInit) =>
    new Response('{"ok":true}', { status: 201, headers: { 'Content-Type': 'application/json', 'Retry-After': '3' }, ...(init ? {} : {}) })) as unknown as typeof fetch
}

const makers: [string, () => HttpPort][] = [
  ['fake', () => new FakeHttp(clock).on('POST', 'https://x.test/v1/a', { status: 201, text: '{"ok":true}', headers: { 'Content-Type': 'application/json', 'Retry-After': '3' } })],
  ['browser', () => createBrowserHttp(clock, fetchOk())],
  ['phone', () => createPhoneHttp(clock)],
]

describe.each(makers)('HttpPort contract: %s', (_n, make) => {
  it('AU-ADAPT-30 an answer carries its status, lower-case header names and the body text [REQ-15]', async () => {
    const res = await make().request(post)
    expect(res.status).toBe(201)
    expect(res.text).toBe('{"ok":true}')
    expect(res.headers['content-type']).toBe('application/json')
    expect(res.headers['retry-after']).toBe('3')
  })
})

describe('HttpPort failures', () => {
  it('AU-ADAPT-31 an HTTP error status is a normal answer, not a rejection [REQ-15]', async () => {
    const f = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch
    const res = await createBrowserHttp(clock, f).request({ ...post, method: 'GET' })
    expect(res.status).toBe(503)
  })

  it('AU-ADAPT-32 a network failure rejects with TransportError unreachable in the browser and on the phone [REQ-05]', async () => {
    const f = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    await expect(createBrowserHttp(clock, f).request(post)).rejects.toMatchObject({ name: 'TransportError', kind: 'unreachable' })
    native.mode = 'throw'
    await expect(createPhoneHttp(clock).request(post)).rejects.toMatchObject({ name: 'TransportError', kind: 'unreachable' })
  })

  it('AU-ADAPT-33 a native call that never answers rejects with timeout when the clock reaches the limit [REQ-05]', async () => {
    native.mode = 'hang'
    const p = createPhoneHttp(clock).request(post)
    const settled = expect(p).rejects.toMatchObject({ kind: 'timeout' })
    clock.advance(4999)
    clock.advance(1)
    await settled
    expect(clock.pending()).toBe(0)
  })

  it('AU-ADAPT-34 a fetch that never answers is aborted and rejects with timeout [REQ-05]', async () => {
    let aborted = false
    const f = ((_url: string, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          rej(new DOMException('aborted', 'AbortError'))
        })
      })) as unknown as typeof fetch
    const p = createBrowserHttp(clock, f).request(post)
    const settled = expect(p).rejects.toMatchObject({ kind: 'timeout' })
    clock.advance(5000)
    await settled
    expect(aborted).toBe(true)
  })

  it('AU-ADAPT-35 the phone sends the body as JSON text through the explicit native call, with the timeout as both limits [REQ-08]', async () => {
    await createPhoneHttp(clock).request(post)
    expect(native.seen[0]).toMatchObject({
      url: 'https://x.test/v1/a',
      method: 'POST',
      data: '{"a":1}',
      responseType: 'text',
      connectTimeout: 5000,
      readTimeout: 5000,
    })
  })

  it('AU-ADAPT-36 the fake records every request, can lose an answer after recording it, and fails on demand [REQ-08]', async () => {
    const f = new FakeHttp(clock).on('POST', /\/v1\//, { status: 200 })
    f.drop()
    await expect(f.request(post)).rejects.toBeInstanceOf(TransportError)
    expect(f.requests).toHaveLength(1)
    f.failNext('timeout')
    await expect(f.request(post)).rejects.toMatchObject({ kind: 'timeout' })
    expect((await f.request(post)).status).toBe(200)
    await expect(f.request({ ...post, url: 'https://other.test/' })).rejects.toMatchObject({ kind: 'unreachable' })
    expect(f.requests).toHaveLength(4)
  })
})
