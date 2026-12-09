// A geocoder for tests and the browser build with no network: answers from a table keyed by the typed text
// (folded to lower case), records what was asked, and fails on a switch (architecture.md D-ARCH-04).
import type { GeocoderPort, GeoHit } from '@rocks/core/ports'
import { GeocodeError } from './postcodes'

export class FakeGeocoder implements GeocoderPort {
  /** Every text asked, as given. */
  readonly asked: string[] = []
  private failing = false
  /** When set, lookup waits for it first: lets a test hold an answer back. */
  gate: Promise<void> | null = null

  constructor(private readonly table: Record<string, GeoHit[]> = {}) {}

  setFailing(on: boolean): void {
    this.failing = on
  }

  async lookup(text: string): Promise<GeoHit[]> {
    this.asked.push(text)
    if (this.gate) await this.gate
    if (this.failing) throw new GeocodeError('failure switch is on')
    return (this.table[text.trim().toLowerCase()] ?? []).map((h) => ({ ...h }))
  }
}
