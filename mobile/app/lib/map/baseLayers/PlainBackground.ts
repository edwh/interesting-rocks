// The fallback: nothing is drawn, so the map container's own background (the token `--map-bg`, the same in both
// themes) shows, with the pins, position and distances intact. It draws no map data, so it owes no credit.
import type L from 'leaflet'
import type { AttributionItem, BaseLayer } from './BaseLayer'

export class PlainBackground implements BaseLayer {
  readonly id = 'plain' as const
  private state: 'ok' | 'off' = 'off'

  async attach(_map: L.Map): Promise<void> {
    this.state = 'ok'
  }

  detach(): void {
    this.state = 'off'
  }

  status(): 'ok' | 'off' {
    return this.state
  }

  attribution(): AttributionItem[] {
    return []
  }
}
