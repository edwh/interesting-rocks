// Back to the Menu (ux.md S-02): a screen opened from a Menu row goes back to the map with the Menu open again, as the
// person left it. The Menu is a layer, and layers close when the route changes (architecture.md 7.2), so the map's own
// history entry carries a mark when a Menu row is chosen; arriving back at a marked entry opens the Menu and clears the
// mark. A fresh visit to the map (a link, "Show on the map", a place opened from a list) is a new entry with no mark,
// so the Menu never opens there. The rules of core/src/nav are unchanged: Back still pops one route.

/** The key in the map entry's history state. */
export const MENU_MARK = 'irMenuUnder'

/** The parts of window.history this needs. */
export interface HistoryLike {
  readonly state: unknown
  replaceState(data: unknown, unused: string): void
}

const asRecord = (s: unknown): Record<string, unknown> => (s !== null && typeof s === 'object' ? (s as Record<string, unknown>) : {})

/** Marks the current history entry (the map's) as having had the Menu open, keeping the router's own state. */
export function markMenuUnder(h: HistoryLike): void {
  h.replaceState({ ...asRecord(h.state), [MENU_MARK]: true }, '')
}

/**
 * True once when the current entry carries the mark, which it then loses. The key is set to false rather than removed:
 * the router merges its own copy of the state into the entry at the next push, and a removed key would come back.
 */
export function takeMenuMark(h: HistoryLike): boolean {
  const s = asRecord(h.state)
  if (s[MENU_MARK] !== true) return false
  h.replaceState({ ...s, [MENU_MARK]: false }, '')
  return true
}
