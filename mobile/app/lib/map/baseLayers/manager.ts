// Decides which base layers are drawn and what credit is shown for them (architecture.md 9.5, D-ARCH-26). The plain
// background is always there; the overview goes over it, and the online tiles over that when wanted. No Leaflet
// here: the layers are behind the BaseLayer interface, so the fallback rule is tested with fakes.
import type L from 'leaflet'
import type { AttributionItem, BaseLayer } from './BaseLayer'

export interface BaseState {
  overview: 'ok' | 'failed' | 'off'
  osm: 'ok' | 'failed' | 'off'
  /** True once the overview failed this run: the map shows `map.overview_off` once. */
  overviewOff: boolean
}

/** Online tiles are wanted only when online, switched on in settings, and an address is set. */
export function osmWanted(s: { online: boolean; onlineTiles: boolean; tileUrl: string }): boolean {
  return s.online && s.onlineTiles && s.tileUrl !== ''
}

export interface ManagerDeps {
  overview: BaseLayer
  osm: BaseLayer
  plain: BaseLayer
  log: (msg: string) => void
  onChange: (s: BaseState) => void
}

export class BaseLayerManager {
  private map: L.Map | null = null
  private overviewOff = false
  /** Settles when the background and the overview are down (or the overview has failed): the online tiles wait for it. */
  private down: Promise<void> = Promise.resolve()

  constructor(private readonly d: ManagerDeps) {}

  /** Puts the plain background down, then the overview; a failure of the overview is logged and not thrown. */
  attach(map: L.Map): Promise<void> {
    this.map = map
    this.down = this.putDown(map)
    return this.down
  }

  private async putDown(map: L.Map): Promise<void> {
    await this.d.plain.attach(map)
    if (this.d.overview.status() !== 'ok') {
      try {
        await this.d.overview.attach(map)
      } catch (e) {
        if (!this.overviewOff) this.d.log(`the overview map could not be drawn: ${e instanceof Error ? e.message : String(e)}`)
        this.overviewOff = true
      }
    }
    this.d.onChange(this.state())
  }

  /** Puts the online tiles over the map or takes them off. A failure is logged; the overview stays. */
  async setOsm(wanted: boolean): Promise<void> {
    if (this.map === null) return
    // Leaflet draws the layers of one pane in the order they were added. The map screen asks for the online tiles as
    // soon as it has a map, while the overview is still reading its file: tiles added then lay hidden under the
    // overview for good (found 9 December 2026: the tiles were fetched and never seen). So wait for the overview.
    await this.down.catch(() => undefined)
    const map = this.map
    if (map === null) return
    const on = this.d.osm.status() === 'ok'
    if (wanted && !on) {
      try {
        await this.d.osm.attach(map)
      } catch (e) {
        this.d.log(`the online map tiles could not be drawn: ${e instanceof Error ? e.message : String(e)}`)
      }
    } else if (!wanted && on) {
      this.d.osm.detach()
    }
    this.d.onChange(this.state())
  }

  /** The map follows the person or stops: the layers that ask a third party for map pictures hold back the fine ones. */
  setFollowing(on: boolean): void {
    this.d.osm.setFollowing?.(on)
  }

  state(): BaseState {
    return { overview: this.d.overview.status(), osm: this.d.osm.status(), overviewOff: this.overviewOff }
  }

  /** The credit for what is drawn now, each once. */
  attribution(): AttributionItem[] {
    const out: AttributionItem[] = []
    for (const layer of [this.d.overview, this.d.osm, this.d.plain]) {
      for (const a of layer.attribution()) if (!out.some((o) => o.href === a.href && o.text === a.text)) out.push(a)
    }
    return out
  }

  dispose(): void {
    this.d.osm.detach()
    this.d.overview.detach()
    this.d.plain.detach()
    this.map = null
  }
}
