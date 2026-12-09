import type { BuzzKind, HapticsPort } from '@rocks/core/ports'

/** Records every buzz. Its failure switch makes the (otherwise silent) call throw, to prove callers never rely on it. */
export class FakeHaptics implements HapticsPort {
  readonly calls: BuzzKind[] = []
  enabled = true
  private failing = false

  buzz(kind: BuzzKind): void {
    if (this.failing) throw new Error('FakeHaptics: failure switch is on')
    if (this.enabled) this.calls.push(kind)
  }
  setEnabled(on: boolean): void {
    this.enabled = on
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
}
