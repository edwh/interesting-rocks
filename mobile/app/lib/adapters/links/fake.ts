import type { LinksPort } from '@rocks/core/ports'
import { isOpenable } from './urls'

/** Records what would have been opened; refuses the same addresses the real ones do. The failure switch rejects. */
export class FakeLinks implements LinksPort {
  readonly opened: string[] = []
  readonly directionsFor: { lat: number; lon: number; name: string }[] = []
  readonly refused: string[] = []
  private failing = false

  async openExternal(url: string): Promise<void> {
    if (this.failing) throw new Error('FakeLinks: failure switch is on')
    if (!isOpenable(url)) {
      this.refused.push(url)
      return
    }
    this.opened.push(url)
  }
  async directions(p: { lat: number; lon: number; name: string }): Promise<void> {
    if (this.failing) throw new Error('FakeLinks: failure switch is on')
    this.directionsFor.push(p)
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
}
