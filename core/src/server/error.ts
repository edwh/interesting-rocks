// ServerError and the mapping from an HTTP answer to it (architecture 2.3, api.md D-API-10, decisions I-01). The client
// never retries; it only says whether a retry is wanted (retryable) and what the caller must do (action).

import { isApiErrorCode, parseErrorBody } from '../api/errors'
import { TransportError } from '../ports/http'

export type ServerErrorKind =
  | 'not_configured' // no server address: nothing was sent
  | 'unreachable'
  | 'timeout'
  | 'rate_limited'
  | 'server'
  | 'unauthorised'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'upgrade_required'
  | 'bad_response'

/** What the caller does about it (D-API-10). */
export type ErrorAction =
  | 're_register' // 401: the server forgot this device
  | 'sign_in' // 403 not_signed_in
  | 'wait_retry_after' // 408, 429, 503
  | 'backoff' // other 5xx, timeout, no connection
  | 'upgrade' // 426
  | 'permanent' // any other 4xx
  | 'skip' // no server configured: leave everything queued

export interface ServerErrorInit {
  kind: ServerErrorKind
  action: ErrorAction
  retryable: boolean
  status?: number
  code?: string
  field?: string
  reason?: string
  retryAfterMs?: number
  detail: string
}

export class ServerError extends Error {
  readonly kind: ServerErrorKind
  readonly action: ErrorAction
  /** True when the retry timer schedules another try (back-off table or Retry-After). */
  readonly retryable: boolean
  readonly status: number | undefined
  /** The api.md error code from the body, when there was one. */
  readonly code: string | undefined
  readonly field: string | undefined
  readonly reason: string | undefined
  readonly retryAfterMs: number | undefined
  /** Technical text for the log only; never shown to a person. */
  readonly detail: string

  constructor(init: ServerErrorInit) {
    // The message is fixed text from the kind: nothing from the server or the platform reaches a screen through it.
    super(`server error: ${init.kind}`)
    this.name = 'ServerError'
    this.kind = init.kind
    this.action = init.action
    this.retryable = init.retryable
    this.status = init.status
    this.code = init.code
    this.field = init.field
    this.reason = init.reason
    this.retryAfterMs = init.retryAfterMs
    this.detail = init.detail
  }
}

function kindForStatus(status: number): ServerErrorKind {
  if (status >= 500 && status <= 599) return 'server'
  switch (status) {
    case 401:
      return 'unauthorised'
    case 403:
      return 'forbidden'
    case 404:
      return 'not_found'
    case 408:
      return 'timeout'
    case 409:
      return 'conflict'
    case 426:
      return 'upgrade_required'
    case 429:
      return 'rate_limited'
    default:
      return status >= 400 && status <= 499 ? 'invalid' : 'bad_response'
  }
}

function actionFor(status: number, code: string | undefined): ErrorAction {
  if (status === 401) return 're_register'
  if (status === 403) return code === 'not_signed_in' ? 'sign_in' : 'permanent'
  if (status === 426) return 'upgrade'
  if (status === 408 || status === 429 || status === 503) return 'wait_retry_after'
  if (status === 501) return 'permanent'
  if (status >= 500 && status <= 599) return 'backoff'
  if (status >= 400 && status <= 499) return 'permanent'
  // 1xx and 3xx never come from this server: a captive portal or a proxy. Every send is idempotent, so try again later.
  return 'backoff'
}

function retryAfterMs(headers: Record<string, string>, bodySeconds: number | undefined): number | undefined {
  if (bodySeconds !== undefined) return Math.round(bodySeconds * 1000)
  const h = headers['retry-after']
  if (h !== undefined && /^\d{1,7}$/.test(h.trim())) return Number(h.trim()) * 1000
  return undefined
}

/** null for a 2xx. Header names are lower-case (HttpResponse). */
export function classifyResponse(status: number, headers: Record<string, string>, text: string): ServerError | null {
  if (status >= 200 && status <= 299) return null
  const body = parseErrorBody(text)
  const code = body !== null && isApiErrorCode(body.error) ? body.error : body?.error
  const action = actionFor(status, code)
  const kind = kindForStatus(status)
  const init: ServerErrorInit = {
    kind,
    action,
    retryable: action === 'wait_retry_after' || action === 'backoff',
    status,
    detail: `${status}${code ? ' ' + code : ''}${body?.message ? ': ' + body.message : ''}`,
  }
  if (code !== undefined) init.code = code
  if (body?.field != null && body.field !== '') init.field = body.field
  else if (body?.field === '') init.field = ''
  if (body?.reason !== undefined) init.reason = body.reason
  const ra = retryAfterMs(headers, body?.retryAfterS)
  if (ra !== undefined) init.retryAfterMs = ra
  return new ServerError(init)
}

/** A rejection of HttpPort.request. A TransportError carries its kind; anything else is wrapped as unreachable. */
export function classifyTransport(e: unknown): ServerError {
  if (e instanceof ServerError) return e
  if (e instanceof TransportError) {
    return new ServerError({ kind: e.kind, action: 'backoff', retryable: true, detail: `${e.kind}: ${e.detail}` })
  }
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  return new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: text })
}

export function notConfigured(): ServerError {
  return new ServerError({ kind: 'not_configured', action: 'skip', retryable: false, detail: 'no server address is configured' })
}

export function badResponse(detail: string): ServerError {
  return new ServerError({ kind: 'bad_response', action: 'backoff', retryable: true, detail })
}
