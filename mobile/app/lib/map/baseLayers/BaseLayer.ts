// What a thing drawn behind the pins must be (architecture.md 9.5). The overview, the online tiles and the plain
// background are all this, so the controller knows none of them by name and replacing one is a one-file change.
import type L from 'leaflet'

export interface AttributionItem {
  text: string
  href: string
}

export interface BaseLayer {
  readonly id: 'overview' | 'osm' | 'plain'
  /** Resolves when the layer is usable; rejects on failure (the manager logs it and falls back). */
  attach(map: L.Map): Promise<void>
  /** Optional: told whether the map follows the person, so a layer that asks a third party for a map can ask for less. */
  setFollowing?(on: boolean): void
  detach(): void
  /** 'off' before attach and after detach, 'failed' after an attach that rejected or a drawing error. */
  status(): 'ok' | 'failed' | 'off'
  /** The credit this layer owes while it is drawn; empty when it draws no map data. */
  attribution(): AttributionItem[]
}
