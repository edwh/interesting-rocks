import { TransportError } from '@rocks/core/ports'
import type { Clock, HttpPort, HttpRequest, HttpResponse } from '@rocks/core/ports'
import { timeoutAfter } from '../env'

/** fetch, with the timeout raced against the injected clock and the request aborted when it loses. */
export function createBrowserHttp(clock: Clock, fetchFn: typeof fetch = (...a) => globalThis.fetch(...a)): HttpPort {
  return {
    async request(r: HttpRequest): Promise<HttpResponse> {
      const abort = new AbortController()
      const limit = timeoutAfter(clock, r.timeoutMs, () => {
        abort.abort()
        return new TransportError('timeout', `no answer in ${r.timeoutMs} ms`)
      })
      try {
        const res = await Promise.race([
          (async () => {
            const response = await fetchFn(r.url, { method: r.method, headers: r.headers, body: r.body, signal: abort.signal })
            const headers: Record<string, string> = {}
            response.headers.forEach((v, k) => {
              headers[k.toLowerCase()] = v
            })
            return { status: response.status, headers, text: await response.text() }
          })(),
          limit.promise,
        ])
        return res
      } catch (e) {
        if (e instanceof TransportError) throw e
        if (e instanceof DOMException && e.name === 'AbortError') throw new TransportError('timeout', 'aborted')
        throw new TransportError('unreachable', e instanceof Error ? e.message : String(e))
      } finally {
        limit.cancel()
      }
    },
  }
}
