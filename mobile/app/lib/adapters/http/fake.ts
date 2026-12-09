import { TransportError } from '@rocks/core/ports'
import type { Clock, HttpPort, HttpRequest, HttpResponse } from '@rocks/core/ports'

export type FakeReply = { status: number; text?: string; headers?: Record<string, string> }
export type FakeHandler = FakeReply | ((r: HttpRequest) => FakeReply | Promise<FakeReply>)

interface Route {
  method: string
  match: string | RegExp
  handler: FakeHandler
}

/**
 * A scriptable HttpPort: a route table, an optional delay (of the injected clock), `drop` (the server answered but
 * the answer is lost: the request is recorded, then it times out), `failNext` (a transport error) and a record of
 * every request. A request no route matches rejects as unreachable, so a test notices an unexpected call.
 */
export class FakeHttp implements HttpPort {
  readonly requests: HttpRequest[] = []
  /** Milliseconds of the injected clock every answer waits. */
  delayMs = 0
  private routes: Route[] = []
  private dropNext = 0
  private failures: TransportError['kind'][] = []

  constructor(private readonly clock?: Clock) {}

  /** Answers requests whose method matches and whose url equals the text or matches the pattern. */
  on(method: HttpRequest['method'], match: string | RegExp, handler: FakeHandler): this {
    this.routes.push({ method, match, handler })
    return this
  }
  /** The next request is recorded and then rejects with a timeout, as a lost answer does. */
  drop(count = 1): void {
    this.dropNext = count
  }
  /** The next request rejects with this transport error without reaching any route. */
  failNext(kind: TransportError['kind'] = 'unreachable'): void {
    this.failures.push(kind)
  }
  /** Forget the routes and the record. */
  reset(): void {
    this.routes = []
    this.requests.length = 0
    this.dropNext = 0
    this.failures = []
  }

  async request(r: HttpRequest): Promise<HttpResponse> {
    this.requests.push(r)
    const fail = this.failures.shift()
    if (fail) throw new TransportError(fail, 'FakeHttp: failure switch')
    if (this.delayMs > 0 && this.clock) await new Promise<void>((resolve) => this.clock!.after(this.delayMs, resolve))
    if (this.dropNext > 0) {
      this.dropNext--
      throw new TransportError('timeout', 'FakeHttp: the answer was lost')
    }
    const route = [...this.routes]
      .reverse()
      .find((x) => x.method === r.method && (typeof x.match === 'string' ? x.match === r.url : x.match.test(r.url)))
    if (!route) throw new TransportError('unreachable', `FakeHttp: no route for ${r.method} ${r.url}`)
    const reply = typeof route.handler === 'function' ? await route.handler(r) : route.handler
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(reply.headers ?? {})) headers[k.toLowerCase()] = v
    return { status: reply.status, headers, text: reply.text ?? '' }
  }
}
