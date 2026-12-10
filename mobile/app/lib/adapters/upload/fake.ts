// A scriptable UploadPort (D-ARCH-04): it records every send (with the record text, the file's size and the bearer), answers
// with a handler or a queue of scripted replies, can fail without an answer, and reports progress as a real upload does.
import { TransportError } from '@rocks/core/ports'
import type { HttpResponse, UploadPort, UploadRequest } from '@rocks/core/ports'

export interface FakeUploadSend {
  url: string
  token: string | null
  record: string
  size: number
  fileName: string
  stallMs: number
}
export type FakeUploadHandler = (r: UploadRequest) => HttpResponse | Promise<HttpResponse>

export class FakeUpload implements UploadPort {
  readonly sends: FakeUploadSend[] = []
  /** Answers given to the next sends instead of the handler, in order. */
  readonly scripted: HttpResponse[] = []
  private failures: TransportError['kind'][] = []
  /** Answers every send that nothing scripted; by default the server is not there. */
  handler: FakeUploadHandler | null = null

  /** The next send rejects with this transport error after it is recorded (no answer came). */
  failNext(kind: TransportError['kind'] = 'unreachable'): void {
    this.failures.push(kind)
  }

  async send(r: UploadRequest): Promise<HttpResponse> {
    this.sends.push({ url: r.url, token: r.token, record: r.record, size: r.file.size, fileName: r.fileName, stallMs: r.stallMs })
    const failure = this.failures.shift()
    if (failure !== undefined) throw new TransportError(failure, 'FakeUpload.failNext')
    r.onProgress?.(Math.floor(r.file.size / 2), r.file.size)
    const scripted = this.scripted.shift()
    const res = scripted ?? (this.handler ? await this.handler(r) : null)
    if (res === null) throw new TransportError('unreachable', 'FakeUpload: no handler and nothing scripted')
    r.onProgress?.(r.file.size, r.file.size)
    return { status: res.status, headers: res.headers ?? {}, text: res.text ?? '' }
  }
}
