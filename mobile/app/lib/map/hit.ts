// Which pin or cluster a tap on the canvas means (architecture.md 9.3, ux.md D-UX-18). Pure: the items are given in
// container pixels in the order they were drawn, so the layer holds no rules and the rules run without a browser.

export type HitItem = { kind: 'place'; row: number; x: number; y: number } | { kind: 'cluster'; id: number; x: number; y: number }

export interface HitOptions {
  /** A pin's tap target is 48 px across (REQ-03, brief L): 24 px each way. */
  radiusPx: number
  /** Places within this many pixels of the nearest one are offered together (118 groups share a position). */
  stackPx: number
  /** The most rows returned (default 20). */
  maxRows?: number
}

export type HitResult = { kind: 'places'; rows: number[] } | { kind: 'cluster'; clusterId: number } | null

/**
 * The nearest item within `radiusPx` of the tap; a tie goes to the one drawn last (the selected pin is drawn last).
 * A cluster is returned alone. For a place, every place within `radiusPx` of the tap or within `stackPx` of that
 * nearest place is returned too, nearest to the tap first (a tie again to the one drawn last), so the interface can
 * offer a chooser when 48 px targets overlap, one place when only one is meant.
 */
export function hitTest(items: readonly HitItem[], point: { x: number; y: number }, opts: HitOptions): HitResult {
  let best = -1
  let bestD = Infinity
  const dist: number[] = new Array(items.length)
  for (let i = 0; i < items.length; i++) {
    const it = items[i] as HitItem
    const d = Math.hypot(it.x - point.x, it.y - point.y)
    dist[i] = d
    if (d <= opts.radiusPx && d <= bestD) {
      best = i
      bestD = d
    }
  }
  if (best < 0) return null
  const nearest = items[best] as HitItem
  if (nearest.kind === 'cluster') return { kind: 'cluster', clusterId: nearest.id }

  const picked: number[] = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i] as HitItem
    if (it.kind !== 'place') continue
    if ((dist[i] as number) <= opts.radiusPx || Math.hypot(it.x - nearest.x, it.y - nearest.y) <= opts.stackPx) picked.push(i)
  }
  picked.sort((a, b) => (dist[a] as number) - (dist[b] as number) || b - a)
  const rows = picked.slice(0, opts.maxRows ?? 20).map((i) => (items[i] as { row: number }).row)
  return { kind: 'places', rows }
}
