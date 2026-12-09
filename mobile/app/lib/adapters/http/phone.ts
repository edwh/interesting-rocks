import { TransportError } from '@rocks/core/ports'
import type { Clock, HttpPort, HttpRequest, HttpResponse } from '@rocks/core/ports'
import { timeoutAfter } from '../env'

interface NativeResponse {
  status: number
  headers?: Record<string, string>
  data?: unknown
}
interface HttpPlugin {
  request(o: {
    url: string
    method: string
    headers?: Record<string, string>
    data?: string
    responseType: 'text'
    connectTimeout: number
    readTimeout: number
  }): Promise<NativeResponse>
}
// {p}, not the plugin itself: a plugin proxy must never be the value of a promise (architecture.md R10).
async function load(): Promise<{ p: HttpPlugin }> {
  const m = await import('@capacitor/core')
  return { p: m.CapacitorHttp as unknown as HttpPlugin }
}

export function lowerHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(h ?? {})) out[k.toLowerCase()] = String(v)
  return out
}

function textOf(data: unknown): string {
  if (typeof data === 'string') return data
  if (data === undefined || data === null) return ''
  return JSON.stringify(data)
}

/**
 * Native HTTP, called explicitly (D-ARCH-05): no CORS, no mixed-content blocking, and the global patch stays off
 * so the app's own files keep using the WebView's fetch. The timeout is a race against the clock, because an
 * aborted native request may never reject.
 */
export function createPhoneHttp(clock: Clock): HttpPort {
  return {
    async request(r: HttpRequest): Promise<HttpResponse> {
      const limit = timeoutAfter(clock, r.timeoutMs, () => new TransportError('timeout', `no answer in ${r.timeoutMs} ms`))
      try {
        const { p } = await load()
        const res = await Promise.race([
          p.request({
            url: r.url,
            method: r.method,
            headers: r.headers,
            data: r.body,
            responseType: 'text',
            connectTimeout: r.timeoutMs,
            readTimeout: r.timeoutMs,
          }),
          limit.promise,
        ])
        return { status: res.status, headers: lowerHeaders(res.headers), text: textOf(res.data) }
      } catch (e) {
        if (e instanceof TransportError) throw e
        throw new TransportError('unreachable', e instanceof Error ? e.message : String(e))
      } finally {
        limit.cancel()
      }
    },
  }
}
