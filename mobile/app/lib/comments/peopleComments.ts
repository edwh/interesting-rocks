// Other people's comments on a place (comments.md section 3.3, decision I-52): when a card opens online and comments are on,
// E46 is asked once, with the one retry of an interactive read (architecture.md 8.2), and the answer is kept in memory for
// ten minutes for that place, as E33 for photos. Nothing of it is written to the phone. Each item is checked before use;
// anything malformed is left out. Comments reported on this phone and those of a hidden person are left out by the one
// hidden list of photos (comments.md 3.4). Framework-free: the store holds the reactive copy, the card reads it.
import type { PlaceCommentItem, PlaceCommentsResponse } from '@rocks/core/api'
import type { HiddenPhotos } from '~/lib/photos/hidden'

/** E46 gives at most twenty. */
export const MAX_PEOPLE_COMMENTS = 20

export type PeopleComment = PlaceCommentItem

const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The usable items of an E46 answer, in the server's order (newest day first), at most twenty; `more` as the server said. */
export function cleanPlaceComments(res: PlaceCommentsResponse | null | undefined): { comments: PeopleComment[]; more: boolean } {
  const raw: unknown[] = Array.isArray(res?.comments) ? (res as PlaceCommentsResponse).comments : []
  const out: PeopleComment[] = []
  for (const v of raw) {
    const c = v as Partial<PlaceCommentItem> | null
    if (c === null || typeof c !== 'object') continue
    if (!text(c.key) || !text(c.text) || !text(c.credit) || !text(c.author) || !text(c.licence) || typeof c.day !== 'string' || !DAY.test(c.day)) continue
    out.push({ key: c.key, text: c.text, credit: c.credit.trim(), licence: c.licence, day: c.day, author: c.author })
    if (out.length === MAX_PEOPLE_COMMENTS) break
  }
  return { comments: out, more: res?.more === true }
}

/** People's comments as this phone shows them: those reported here and those of a hidden person left out. */
export function visiblePeopleComments(list: readonly PeopleComment[], hidden: Pick<HiddenPhotos, 'comments' | 'authors'>): PeopleComment[] {
  if (hidden.comments.length === 0 && hidden.authors.length === 0) return [...list]
  const comments = new Set(hidden.comments)
  const authors = new Set(hidden.authors)
  return list.filter((c) => !comments.has(c.key) && !authors.has(c.author))
}
