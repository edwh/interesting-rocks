// A scriptable HttpPort for core tests: queued answers, or a function, and a record of every request.
import { TransportError, type HttpPort, type HttpRequest, type HttpResponse } from '../ports/http'

export type Answer = HttpResponse | TransportError | 'hang'
export type Responder = (req: HttpRequest, n: number) => Answer | Promise<Answer>

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return { status, headers: { 'content-type': 'application/json', ...headers }, text: typeof body === 'string' ? body : JSON.stringify(body) }
}

export class ScriptedHttp implements HttpPort {
  readonly requests: HttpRequest[] = []
  private queue: Answer[] = []
  private responder: Responder | null = null
  /** Requests whose answer was 'hang' never settle until released. */
  private hung: (() => void)[] = []

  /** Answers the next requests in order. */
  enqueue(...answers: Answer[]): this {
    this.queue.push(...answers)
    return this
  }
  /** Answers every request (after the queue is empty). */
  respond(fn: Responder): this {
    this.responder = fn
    return this
  }

  async request(r: HttpRequest): Promise<HttpResponse> {
    this.requests.push(r)
    const n = this.requests.length
    const a = this.queue.length > 0 ? this.queue.shift()! : this.responder ? await this.responder(r, n) : jsonResponse(500, { error: 'internal' })
    if (a === 'hang') {
      await new Promise<void>((resolve) => this.hung.push(resolve))
      throw new TransportError('timeout', 'released')
    }
    if (a instanceof TransportError) throw a
    return a
  }

  releaseHung(): void {
    for (const f of this.hung) f()
    this.hung = []
  }
}
