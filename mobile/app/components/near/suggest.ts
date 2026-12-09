// What the Places near suggestion panel lists (ux.md S-06) and how the keys move through it. Plain data, no Vue.
import type { GeoHit } from '@rocks/core/ports'
import { SUGGEST_MIN_CHARS } from '@rocks/core/filters'
import { fold } from '@rocks/core/text'

/** The lookup row appears from this many typed characters (the text is sent only when it is chosen). */
export const LOOKUP_MIN_CHARS = 2

/** A place of the map offered while typing: its name, "layer · place" and where it is. */
export interface LocalPlace {
  id: string
  name: string
  sub: string
  lat5: number
  lon5: number
  icon: string
  color: string
  ink: string
}

export type SuggestRow =
  | { kind: 'mine' }
  | { kind: 'place'; place: LocalPlace }
  | { kind: 'lookup'; text: string; disabled: boolean }
  | { kind: 'hit'; hit: GeoHit }

export interface SuggestInput {
  text: string
  local: readonly LocalPlace[]
  /** Results of an explicit lookup for the text, or null when none was made. */
  hits: readonly GeoHit[] | null
  online: boolean
}

/**
 * The rows in order: My location first, then the places of the map whose name has the text (from 3 characters),
 * then the lookup row (from 2 characters) or, once looked up, the towns and postcodes found.
 */
export function suggestRows(i: SuggestInput): SuggestRow[] {
  const text = i.text.trim()
  const rows: SuggestRow[] = [{ kind: 'mine' }]
  if (fold(text).length >= SUGGEST_MIN_CHARS) for (const place of i.local) rows.push({ kind: 'place', place })
  if (i.hits !== null) for (const hit of i.hits) rows.push({ kind: 'hit', hit })
  else if (text.length >= LOOKUP_MIN_CHARS) rows.push({ kind: 'lookup', text, disabled: !i.online })
  return rows
}

/** Up and Down move through the rows and wrap; nothing highlighted (-1) goes to the first or the last. */
export function moveActive(current: number, count: number, key: 'ArrowDown' | 'ArrowUp'): number {
  if (count <= 0) return -1
  if (key === 'ArrowDown') return current < 0 || current >= count - 1 ? 0 : current + 1
  return current <= 0 ? count - 1 : current - 1
}

/** Whether a row can be chosen: the lookup row cannot be offline. */
export function rowEnabled(r: SuggestRow): boolean {
  return !(r.kind === 'lookup' && r.disabled)
}
