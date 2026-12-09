import type { SharePort } from '@rocks/core/ports'

export type ShareArgs = Parameters<SharePort['share']>[0]

/** Records every share and answers `result`; the failure switch rejects. */
export class FakeShare implements SharePort {
  readonly calls: ShareArgs[] = []
  result: 'shared' | 'cancelled' | 'unsupported' = 'shared'
  private failing = false

  async share(o: ShareArgs): Promise<'shared' | 'cancelled' | 'unsupported'> {
    this.calls.push(o)
    if (this.failing) throw new Error('FakeShare: failure switch is on')
    return this.result
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
}
