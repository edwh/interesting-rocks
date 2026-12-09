export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: string
  headers?: Record<string, string>
  /** JSON text only; no binary over this port. */
  body?: string
  timeoutMs: number
}

/** Header names are lower-case. */
export interface HttpResponse {
  status: number
  headers: Record<string, string>
  text: string
}

export interface HttpPort {
  /** Rejects only with TransportError; an HTTP error status is a normal response. */
  request(r: HttpRequest): Promise<HttpResponse>
}

export type TransportErrorKind = 'unreachable' | 'timeout'

export class TransportError extends Error {
  readonly kind: TransportErrorKind
  readonly detail: string
  constructor(kind: TransportErrorKind, detail: string) {
    super(`${kind}: ${detail}`)
    this.name = 'TransportError'
    this.kind = kind
    this.detail = detail
  }
}
