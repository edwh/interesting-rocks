import { fold } from '../text/fold'

/** The fields searched, as `PlaceRow` and `PlaceDetail` have them (the record's own kind, not the layer's). */
export interface SearchFields {
  name: string
  place?: string | null
  artist?: string | null
  author?: string | null
  groupName?: string | null
  kind?: string | null
}

export const SEARCH_MIN_CHARS = 2
export const SEARCH_MAX_WORDS = 8
export const SEARCH_MAX_WORD_LENGTH = 64
/** Suggestions for Places near need this many typed characters (WEB-043). */
export const SUGGEST_MIN_CHARS = 3
export const SUGGEST_LIMIT = 4

export interface SearchQuery {
  /** Folded, at least 2 characters each, at most 8, each at most 64 long. */
  words: string[]
}

/**
 * Turns what was typed into words (data.md D-DATA-33). Null means no search is active: the text is shorter than
 * two characters, or has no word of two. One-character words in a longer search are ignored.
 */
export function parseSearch(text: string): SearchQuery | null {
  const folded = fold(text)
  if (folded.length < SEARCH_MIN_CHARS) return null
  const words = folded
    .split(' ')
    .filter((w) => w.length >= SEARCH_MIN_CHARS)
    .slice(0, SEARCH_MAX_WORDS)
    .map((w) => w.slice(0, SEARCH_MAX_WORD_LENGTH))
  return words.length ? { words } : null
}

/**
 * The folded text a place is searched through: name, place, artist, author, group and kind, the ones that have a
 * value, one to a line, exactly as the build writes `place_search.q` (D-DATA-33, WEB-031). Nothing else is searched.
 */
export function placeSearchText(p: SearchFields): string {
  return [p.name, p.place, p.artist, p.author, p.groupName, p.kind]
    .map((v) => (v ? fold(v) : ''))
    .filter((v) => v !== '')
    .join('\n')
}

/** Every word must appear in the text, in any order and in any field. No search matches everything. */
export function matchesSearch(foldedText: string, query: SearchQuery | null): boolean {
  if (!query) return true
  for (const w of query.words) if (!foldedText.includes(w)) return false
  return true
}

export type SearchMapAction =
  | { kind: 'none' }
  | { kind: 'zoom'; minZoom: number }
  | { kind: 'fit'; padding: number; maxZoom: number }

/** What the map does when a search settles (WEB-032): one hit zooms to it, several are fitted, none leaves it. */
export function searchMapAction(query: SearchQuery | null, hits: number): SearchMapAction {
  if (!query || hits <= 0) return { kind: 'none' }
  if (hits === 1) return { kind: 'zoom', minZoom: 14 }
  return { kind: 'fit', padding: 40, maxZoom: 14 }
}

/**
 * The places offered under the "Places near" field: from 3 characters, up to 4 whose name contains the text,
 * shortest names first (WEB-043). Equal lengths keep the order given.
 */
export function localSuggestions<T extends { name: string }>(items: readonly T[], text: string): T[] {
  const q = fold(text)
  if (q.length < SUGGEST_MIN_CHARS) return []
  return items
    .map((item, i) => ({ item, i, folded: fold(item.name) }))
    .filter((x) => x.folded.includes(q))
    .sort((a, b) => a.item.name.length - b.item.name.length || a.i - b.i)
    .slice(0, SUGGEST_LIMIT)
    .map((x) => x.item)
}
