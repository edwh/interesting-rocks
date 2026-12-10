// The upload port (photos.md section 3): Uppy's core with its XHR upload, against a fake XMLHttpRequest, and the fake the
// outbox tests use, held to the same contract (D-ARCH-04).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TransportError } from '@rocks/core/ports'
import type { UploadPort, UploadRequest } from '@rocks/core/ports'
import { FakeUpload } from './fake'
import { createUppyUpload, ensureAbortSignalAny, fetchImageWith, parseHeaderLines } from './uppy'

type Reply = { status: number; text: string; headers?: string; progress?: number[] } | 'never' | 'no_answer'

class FakeXhr {
  static made: FakeXhr[] = []
  static reply: Reply = { status: 201, text: '{}' }
  method = ''
  url = ''
  readonly headers: Record<string, string> = {}
  body: unknown = null
  status = 0
  statusText = ''
  readyState = 0
  responseText = ''
  response: unknown = ''
  responseType = ''
  withCredentials = false
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null }
  private replyHeaders = ''
  constructor() {
    FakeXhr.made.push(this)
  }
  open(method: string, url: string): void {
    this.method = method
    this.url = url
    this.readyState = 1
  }
  setRequestHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value
  }
  getAllResponseHeaders(): string {
    return this.replyHeaders
  }
  abort(): void {
    this.readyState = 0
  }
  send(body: unknown): void {
    this.body = body
    const r = FakeXhr.reply
    if (r === 'never') return
    setTimeout(() => {
      if (r === 'no_answer') {
        this.readyState = 4
        this.status = 0
        this.onerror?.()
        return
      }
      for (const loaded of r.progress ?? []) this.upload.onprogress?.({ lengthComputable: true, loaded, total: 100 })
      this.readyState = 4
      this.status = r.status
      this.responseText = r.text
      this.response = r.text
      this.replyHeaders = r.headers ?? ''
      this.onload?.()
    }, 1)
  }
}

const file = (): Blob => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6])], { type: 'image/jpeg' })
const request = (over: Partial<UploadRequest> = {}): UploadRequest => ({
  url: 'https://rocks.example.org/v1/photos',
  token: 'tok-1',
  record: '{"id":"01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d","v":1}',
  file: file(),
  fileName: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d.jpg',
  stallMs: 60000,
  ...over,
})

let saved: unknown
beforeEach(() => {
  saved = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest
  ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr
  FakeXhr.made = []
  FakeXhr.reply = { status: 201, text: '{}' }
})
afterEach(() => {
  ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = saved
})

describe('the upload port over Uppy (photos.md section 3)', () => {
  it('AU-PHOTO-04 one multipart POST: the part record before the part file, the bearer, the answer handed back with its status, headers and text [REQ-22]', async () => {
    FakeXhr.reply = { status: 201, text: '{"photo":{"id":"x","key":"k","state":"pending"}}', headers: 'Content-Type: application/json\r\nX-Request-Id: abc\r\n' }
    const res = await createUppyUpload().send(request())
    expect(res).toEqual({ status: 201, headers: { 'content-type': 'application/json', 'x-request-id': 'abc' }, text: '{"photo":{"id":"x","key":"k","state":"pending"}}' })
    expect(FakeXhr.made).toHaveLength(1)
    const x = FakeXhr.made[0]!
    expect([x.method, x.url]).toEqual(['POST', 'https://rocks.example.org/v1/photos'])
    expect(x.headers.authorization).toBe('Bearer tok-1')
    expect(x.headers.accept).toBe('application/json')
    expect(x.body).toBeInstanceOf(FormData)
    const parts = [...(x.body as FormData).entries()]
    expect(parts.map(([k]) => k)).toEqual(['record', 'file']) // no other meta field, the record first
    expect(parts[0]![1]).toBe('{"id":"01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d","v":1}')
    const sent = parts[1]![1] as File
    expect(sent.size).toBe(10)
    expect(sent.type).toBe('image/jpeg')
    // The file's name is given to FormData.append as its third argument (Uppy's meta.name), which a browser uses; this test
    // DOM (happy-dom) names every Blob part "blob" whatever it is given. The server reads neither name nor type.
    expect(['01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d.jpg', 'blob']).toContain(sent.name)
  })

  it('AU-PHOTO-04 progress is reported as it goes; no bearer is sent without a token [REQ-22]', async () => {
    FakeXhr.reply = { status: 200, text: '{}', progress: [25, 50, 100] }
    const seen: [number, number][] = []
    await createUppyUpload().send(request({ token: null, onProgress: (s, t) => void seen.push([s, t]) }))
    expect(FakeXhr.made[0]!.headers.authorization).toBeUndefined()
    expect(seen.map(([s, t]) => Math.round((s / t) * 100))).toEqual([25, 50, 100])
  })

  it('AU-PHOTO-04 Uppy never retries: a refusal or a server error is one request, handed back as it came [REQ-22][REQ-08]', async () => {
    for (const status of [409, 422, 500, 503]) {
      FakeXhr.made = []
      FakeXhr.reply = { status, text: JSON.stringify({ error: 'x' }), headers: 'Retry-After: 30\r\n' }
      const res = await createUppyUpload().send(request())
      expect(res.status).toBe(status)
      expect(res.headers['retry-after']).toBe('30')
      await new Promise((r) => setTimeout(r, 20)) // Uppy's own retry would come after 300 ms; none must come at all
      expect(FakeXhr.made, String(status)).toHaveLength(1)
    }
  })

  it('AU-PHOTO-04 no answer at all rejects as unreachable; no progress for the stall time rejects as a timeout [REQ-22][REQ-05]', async () => {
    FakeXhr.reply = 'no_answer'
    await expect(createUppyUpload().send(request())).rejects.toMatchObject({ name: 'TransportError', kind: 'unreachable' })
    expect(FakeXhr.made).toHaveLength(1)
    FakeXhr.made = []
    FakeXhr.reply = 'never'
    const t0 = Date.now()
    await expect(createUppyUpload().send(request({ stallMs: 60 }))).rejects.toMatchObject({ name: 'TransportError', kind: 'timeout' })
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(FakeXhr.made).toHaveLength(1)
    // the uploader that cannot be loaded (a chunk missing after an update) is a failure to reach, never a crash
    await expect(createUppyUpload(() => Promise.reject(new Error('chunk'))).send(request())).rejects.toBeInstanceOf(TransportError)
  })

  it('AU-PHOTO-04 the small helpers: header lines, and AbortSignal.any where the WebView lacks it [REQ-22]', () => {
    expect(parseHeaderLines('A: 1\r\nB-Two:  x y \r\n\r\nbad\r\n')).toEqual({ a: '1', 'b-two': 'x y' })
    const A = AbortSignal as unknown as { any?: unknown }
    const real = A.any
    try {
      A.any = undefined
      ensureAbortSignalAny()
      const a = new AbortController()
      const b = new AbortController()
      const both = (AbortSignal as unknown as { any: (s: AbortSignal[]) => AbortSignal }).any([a.signal, b.signal])
      expect(both.aborted).toBe(false)
      b.abort()
      expect(both.aborted).toBe(true)
    } finally {
      A.any = real
    }
  })
})

describe('the upload fake keeps the same contract (D-ARCH-04)', () => {
  const contract = async (port: UploadPort, script: (status: number) => void): Promise<void> => {
    script(201)
    const seen: number[] = []
    const res = await port.send(request({ onProgress: (s, t) => void seen.push(s / t) }))
    expect(res.status).toBe(201)
    expect(typeof res.text).toBe('string')
    expect(seen.at(-1)).toBe(1)
    script(422)
    expect((await port.send(request())).status).toBe(422) // an error status is an answer, not a rejection
  }

  it('AU-PHOTO-04 the fake: answers, progress, an error status as an answer, and a transport failure on demand [REQ-15]', async () => {
    const fake = new FakeUpload()
    await contract(fake, (status) => void fake.scripted.push({ status, headers: {}, text: '{}' }))
    fake.failNext('timeout')
    await expect(fake.send(request())).rejects.toMatchObject({ kind: 'timeout' })
    expect(fake.sends.map((s) => s.size)).toEqual([10, 10, 10])
  })

  it('AU-PHOTO-04 Uppy holds the same contract [REQ-22]', async () => {
    await contract(createUppyUpload(), (status) => void (FakeXhr.reply = { status, text: '{}', progress: [100] }))
  })

  it('AU-PHOTO-04 the author\'s small copy (E31) is fetched with the bearer and no cookies; anything but 200, or no answer, is null [REQ-22]', async () => {
    const seen: [string, RequestInit][] = []
    const answer: { r: Response | Error } = { r: new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200 }) }
    const get = fetchImageWith(async (u, i) => {
      seen.push([u, i])
      if (answer.r instanceof Error) throw answer.r
      return answer.r
    })
    const ok = await get({ url: 'https://s.example/v1/me/photos/x/image?size=t', token: 'tok', timeoutMs: 1000 })
    expect(ok.status).toBe(200)
    expect(ok.data?.size).toBe(3)
    expect(seen[0]![1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer tok' }, credentials: 'omit', cache: 'no-store' })
    answer.r = new Response('', { status: 404 })
    expect(await get({ url: 'u', token: null, timeoutMs: 1000 })).toEqual({ status: 404, data: null })
    expect(seen[1]![1].headers).toEqual({})
    answer.r = new TypeError('Failed to fetch')
    expect(await get({ url: 'u', token: 'tok', timeoutMs: 1000 })).toEqual({ status: 0, data: null })
  })
})
