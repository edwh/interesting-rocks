import type { BeaconPort } from '@rocks/core/ports'

export interface BeaconEvent {
  name: string
  data?: Record<string, string | number | boolean>
}

/** Records every beacon. The failure switch makes emit throw, to prove callers survive it. */
export class FakeBeacon implements BeaconPort {
  readonly events: BeaconEvent[] = []
  private failing = false

  emit(name: string, data?: Record<string, string | number | boolean>): void {
    if (this.failing) throw new Error('FakeBeacon: failure switch is on')
    this.events.push(data === undefined ? { name } : { name, data })
  }
  names(): string[] {
    return this.events.map((e) => e.name)
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
}
