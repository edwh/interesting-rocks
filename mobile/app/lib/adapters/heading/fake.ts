import type { Cancel, Heading, HeadingPort } from '@rocks/core/ports'

/** A scriptable compass: emit(deg), setAvailable(on), and a count of live watchers. */
export class FakeHeading implements HeadingPort {
  private on = new Set<(h: Heading) => void>()
  private isAvailable: boolean
  private failing = false
  /** Epoch milliseconds put on each emitted reading. */
  nowMs = 0

  constructor(available = true) {
    this.isAvailable = available
  }
  available(): boolean {
    return this.isAvailable && !this.failing
  }
  watch(on: (h: Heading) => void): Cancel {
    this.on.add(on)
    return () => this.on.delete(on)
  }
  emit(deg: number, accuracy: Heading['accuracy'] = 'high'): void {
    if (this.failing) return
    for (const f of [...this.on]) f({ deg, accuracy, atMs: this.nowMs })
  }
  setAvailable(on: boolean): void {
    this.isAvailable = on
  }
  /** On: the compass is gone (no readings, available() false). */
  setFailing(on: boolean): void {
    this.failing = on
  }
  get watcherCount(): number {
    return this.on.size
  }
}
