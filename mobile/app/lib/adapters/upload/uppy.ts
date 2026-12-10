// The photo upload over Uppy's core and its plain XHR upload, with no Uppy screens (photos.md section 3, decision I-41).
// The same in the phone's WebView and in the browser: one multipart POST per photo, the part `record` before the part
// `file` (Uppy appends the meta fields first), the device's bearer read for each send, 60 s with no progress ends it as a
// timeout, and Uppy never retries (shouldRetry false): the sync engine's one retry policy decides. Uppy is loaded only when
// the first photo goes, so it costs the app's start nothing. The answer is handed back whatever its status; only a request
// that got no answer at all rejects, with TransportError, as the HTTP port does.
import { TransportError } from '@rocks/core/ports'
import type { HttpResponse, PhotoData, UploadPort, UploadRequest } from '@rocks/core/ports'

type UppyBody = Record<string, unknown>
type UppyMeta = Record<string, unknown>

/** The two Uppy classes, loaded on first use (a separate chunk of the build). */
export interface UppyKit {
  Uppy: typeof import('@uppy/core').default
  XHRUpload: typeof import('@uppy/xhr-upload').default
}

async function loadUppy(): Promise<UppyKit> {
  const [core, xhr] = await Promise.all([import('@uppy/core'), import('@uppy/xhr-upload')])
  return { Uppy: core.default, XHRUpload: xhr.default }
}

/**
 * AbortSignal.any, which Uppy's XHR upload calls for every file, is missing from Safari before 17.4 (iOS 16 and early 17)
 * and from older Android WebViews. This is the whole of what Uppy needs from it.
 */
export function ensureAbortSignalAny(): void {
  const A = AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }
  if (typeof A.any === 'function') return
  A.any = (signals: AbortSignal[]): AbortSignal => {
    const c = new AbortController()
    for (const s of signals) {
      if (s.aborted) {
        c.abort(s.reason)
        break
      }
      s.addEventListener('abort', () => c.abort(s.reason), { once: true })
    }
    return c.signal
  }
}

/** Header lines of XMLHttpRequest.getAllResponseHeaders(), names lower-case. */
export function parseHeaderLines(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
  }
  return out
}

/** A File, so that the part carries its name in every engine (FormData names a bare Blob "blob" in some). */
async function asFile(data: PhotoData, name: string): Promise<File> {
  const blob = data instanceof Blob ? data : new Blob([await data.arrayBuffer()], { type: 'image/jpeg' })
  return new File([blob], name, { type: 'image/jpeg' })
}

export function createUppyUpload(load: () => Promise<UppyKit> = loadUppy): UploadPort {
  return {
    async send(r: UploadRequest): Promise<HttpResponse> {
      ensureAbortSignalAny()
      let kit: UppyKit
      try {
        kit = await load()
      } catch (e) {
        throw new TransportError('unreachable', `the uploader could not be loaded: ${e instanceof Error ? e.name : 'error'}`)
      }
      const headers: Record<string, string> = { accept: 'application/json' }
      if (r.token) headers.authorization = `Bearer ${r.token}`
      let xhr: XMLHttpRequest | null = null
      let stalled = false
      const uppy = new kit.Uppy<UppyMeta, UppyBody>({ autoProceed: false, allowMultipleUploadBatches: false })
      uppy.use(kit.XHRUpload, {
        endpoint: r.url,
        method: 'POST',
        formData: true,
        fieldName: 'file',
        limit: 1,
        timeout: r.stallMs,
        allowedMetaFields: ['record'],
        headers,
        shouldRetry: () => false,
        onBeforeRequest: (x: XMLHttpRequest) => {
          xhr = x
        },
        // The port reads the answer itself (any status, any body): Uppy must not insist on JSON with a url.
        getResponseData: () => ({}),
      })
      // Uppy's own stall timer starts only at the first progress event, so a connection that never moves a byte would hang
      // the sync engine for ever: this one starts with the request and is reset by every progress event.
      let endStall: () => void = () => undefined
      const stall = new Promise<void>((resolve) => {
        endStall = () => {
          stalled = true
          resolve()
        }
      })
      let timer = setTimeout(endStall, r.stallMs)
      uppy.on('upload-progress', (_file, p) => {
        clearTimeout(timer)
        timer = setTimeout(endStall, r.stallMs)
        if (p.bytesTotal != null && p.bytesTotal > 0) r.onProgress?.(p.bytesUploaded, p.bytesTotal)
      })
      uppy.on('upload-stalled', () => endStall())
      try {
        uppy.addFile({ name: r.fileName, type: 'image/jpeg', data: await asFile(r.file, r.fileName), meta: { record: r.record } })
        await Promise.race([uppy.upload().catch(() => undefined), stall])
        if (stalled) uppy.cancelAll()
      } finally {
        clearTimeout(timer)
        try {
          uppy.destroy()
        } catch {
          // already torn down
        }
      }
      if (stalled) throw new TransportError('timeout', `no progress for ${r.stallMs} ms`)
      const x = xhr as XMLHttpRequest | null
      if (x === null || x.readyState !== 4 || x.status === 0) throw new TransportError('unreachable', 'the upload got no answer')
      return { status: x.status, headers: parseHeaderLines(x.getAllResponseHeaders()), text: x.responseText }
    },
    fetchImage: fetchImageWith((u, i) => fetch(u, i)),
  }
}

/**
 * E31 (the author's own small copy) with the WebView's fetch: a GET with the bearer, cross-origin like the upload (the
 * server's CORS allows Authorization for both app origins). No cookies, no cache (the server says no-store).
 */
export function fetchImageWith(f: (url: string, init: RequestInit) => Promise<Response>): UploadPort['fetchImage'] {
  return async (r) => {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), r.timeoutMs)
    try {
      const res = await f(r.url, { method: 'GET', headers: r.token === null ? {} : { Authorization: `Bearer ${r.token}` }, credentials: 'omit', cache: 'no-store', signal: ctl.signal })
      if (res.status !== 200) return { status: res.status, data: null }
      return { status: 200, data: await res.blob() }
    } catch {
      return { status: 0, data: null }
    } finally {
      clearTimeout(timer)
    }
  }
}
