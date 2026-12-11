// Layers lie over the current route and are dismissed to return to the screen underneath (D-ARCH-20).
// The values and kinds are owned by ux.md section 1.4.

export const LAYER = {
  WELCOME: 'welcome',
  MENU: 'menu',
  LIST: 'list',
  FILTERS: 'filters',
  CARD: 'card',
  CHOOSER: 'chooser',
  VIEWER: 'viewer',
  WAY: 'way',
  LOG: 'log',
  PICK: 'pick',
  DIALOG: 'dialog',
  OFFER: 'offer',
  /** The photo agreement over Log a visit (photos.md section 8). */
  AGREE: 'agree',
  /** "Report this photo" over the photo viewer (photos.md section 9.2). */
  FLAG: 'flag',
  /** Add a place, the form (new-places.md section 2 step 5, ux.md S-26). */
  PROPOSE: 'propose',
  /** Add a comment, the form over the card (comments.md section 2, ux.md S-27). */
  COMMENT: 'comment',
} as const

export type LayerKind = (typeof LAYER)[keyof typeof LAYER]
export type LayerStyle = 'sheet' | 'full' | 'bar' | 'dialog'

export const LAYER_KIND: Readonly<Record<LayerKind, LayerStyle>> = {
  welcome: 'sheet',
  menu: 'sheet',
  list: 'sheet',
  filters: 'sheet',
  card: 'sheet',
  chooser: 'sheet',
  viewer: 'full',
  way: 'full',
  log: 'full',
  pick: 'bar',
  dialog: 'dialog',
  offer: 'full',
  agree: 'full',
  flag: 'full',
  propose: 'full',
  comment: 'full',
}

export interface LayerEntry {
  kind: string
  key?: string
  /** 'confirm' means a back press asks first (an unsent log-a-visit draft). */
  guard?: () => 'ok' | 'confirm'
}

/**
 * Pick mode (LAYER.PICK, ux.md section B "Choose on the map", review 7): every layer under the topmost pick mode steps
 * aside until it closes, so the whole map is there to move under the cross: hidden (the layer host), and holding nothing
 * inert and trapping no focus (useModalFocus). A layer opened above pick mode does not. One flag per kind, bottom first.
 */
export function asideForPick(kinds: readonly string[]): boolean[] {
  const top = kinds.lastIndexOf(LAYER.PICK)
  return kinds.map((_, i) => i < top)
}

/** The most layers kept at once. */
export const MAX_LAYER_DEPTH = 4

/** Plain state, not history entries (D-ARCH-21). */
export class LayerStack {
  private entries: LayerEntry[] = []

  /**
   * The same kind and key already present: it moves to the top (with the new guard), nothing is duplicated.
   * At most four deep: the oldest (bottom) entry is dropped.
   */
  push(e: LayerEntry): void {
    this.entries = this.entries.filter((x) => !(x.kind === e.kind && x.key === e.key))
    this.entries.push(e)
    if (this.entries.length > MAX_LAYER_DEPTH) this.entries = this.entries.slice(-MAX_LAYER_DEPTH)
  }
  pop(): LayerEntry | undefined {
    return this.entries.pop()
  }
  top(): LayerEntry | undefined {
    return this.entries[this.entries.length - 1]
  }
  closeAll(): void {
    this.entries = []
  }
  depth(): number {
    return this.entries.length
  }
  /** Kinds, bottom first. A copy. */
  kinds(): string[] {
    return this.entries.map((e) => e.kind)
  }
  /** True when the top layer has a guard that answers 'confirm'. */
  topGuarded(): boolean {
    return this.top()?.guard?.() === 'confirm'
  }
}
