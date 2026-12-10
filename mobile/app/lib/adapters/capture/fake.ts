// The capture port in tests (D-ARCH-04): answers queued in order; with none queued, a cancel. Records every call.
import type { CapturePort, CaptureResult, CaptureSource } from '@rocks/core/ports'

export class FakeCapture implements CapturePort {
  readonly calls: CaptureSource[] = []
  private readonly queue: (CaptureResult | (() => Promise<CaptureResult>))[] = []

  /** The next capture answers this (or what the function resolves to). */
  next(r: CaptureResult | (() => Promise<CaptureResult>)): this {
    this.queue.push(r)
    return this
  }

  async capture(source: CaptureSource): Promise<CaptureResult> {
    this.calls.push(source)
    const r = this.queue.shift()
    if (r === undefined) return { ok: false, problem: 'cancelled' }
    return typeof r === 'function' ? r() : r
  }
}
