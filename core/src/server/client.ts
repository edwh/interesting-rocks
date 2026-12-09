// ServerClient: the one place that talks HTTP to the server (architecture 2.3). It adds the base address, the bearer
// token and the user agent (D-API-07), encodes JSON, races every request against the injected clock so an aborted
// native call that never rejects cannot hang a job, and maps every outcome to ServerError. It never retries.

import type { ClientPlatform } from '../api/types'
import type { Clock } from '../ports/clock'
import type { HttpPort, HttpResponse } from '../ports/http'
import { badResponse, classifyResponse, classifyTransport, notConfigured, ServerError } from './error'

export const USER_AGENT_PREFIX = 'InterestingRocks'
export const DEFAULT_TIMEOUT_MS = 20000
export const POLL_TIMEOUT_MS = 15000

export interface ServerClientDeps {
  http: HttpPort
  clock: Clock
  /** The server address from the runtime config, or null/empty when none is set. Read for every request. */
  baseUrl: () => string | null
  /** The device token, or null when this install has none yet. Read for every request. */
  token: () => Promise<string | null>
  appVersion: string
  platform: ClientPlatform
}

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Starts with a slash, query string included. */
  path: string
  body?: unknown
  /** 'none' never sends the bearer (device registration, a link opened by someone else). Default 'device'. */
  auth?: 'device' | 'none'
  timeoutMs?: number
}

export class ServerClient {
  private readonly deps: ServerClientDeps
  constructor(deps: ServerClientDeps) {
    this.deps = deps
  }

  /** The parsed JSON object of a 2xx answer; throws ServerError for everything else. */
  async request<T = Record<string, unknown>>(o: RequestOptions): Promise<T> {
    const base = this.deps.baseUrl()
    if (base === null || base.trim() === '') throw notConfigured()
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': `${USER_AGENT_PREFIX}/${this.deps.appVersion} (${this.deps.platform})`,
    }
    if (o.auth !== 'none') {
      const token = await this.deps.token()
      if (token) headers.authorization = `Bearer ${token}`
    }
    let body: string | undefined
    if (o.body !== undefined) {
      body = JSON.stringify(o.body)
      headers['content-type'] = 'application/json'
    }
    const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const res = await this.send(`${base.replace(/\/+$/, '')}${o.path}`, o.method, headers, body, timeoutMs)
    const err = classifyResponse(res.status, res.headers, res.text)
    if (err) throw err
    return parseObject<T>(res.text)
  }

  private async send(url: string, method: RequestOptions['method'], headers: Record<string, string>, body: string | undefined, timeoutMs: number): Promise<HttpResponse> {
    let cancel: () => void = () => {}
    const timeout = new Promise<never>((_, reject) => {
      cancel = this.deps.clock.after(timeoutMs, () =>
        reject(new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: `no answer in ${timeoutMs} ms` })),
      )
    })
    timeout.catch(() => {})
    const sent = this.deps.http.request({ method, url, headers, ...(body !== undefined ? { body } : {}), timeoutMs })
    sent.catch(() => {})
    try {
      return await Promise.race([sent, timeout])
    } catch (e) {
      throw classifyTransport(e)
    } finally {
      cancel()
    }
  }
}

function parseObject<T>(text: string): T {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw badResponse('the answer is not JSON')
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw badResponse('the answer is not a JSON object')
  return v as T
}
