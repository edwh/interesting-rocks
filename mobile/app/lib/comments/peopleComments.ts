// Other people's comments on a place (comments.md section 3.3, decision I-52): when a card opens online and comments are on,
// E46 is asked once, with the one retry of an interactive read (architecture.md 8.2), and the answer is kept in memory for
// ten minutes for that place, as E33 for photos. Nothing of it is written to the phone. Each item is checked before use;
// anything malformed is left out. Comments reported on this phone and those of a hidden person are left out by the one
// hidden list of photos (comments.md 3.4). Framework-free: the store holds the reactive copy, the card reads it.
import type { PlaceCommentItem, PlaceCommentsResponse } from '@rocks/core/api'
import type { Clock, MyCommentRow } from '@rocks/core/ports'
import { classifyTransport, type ServerApi } from '@rocks/core/server'
import type { HiddenPhotos } from '~/lib/photos/hidden'

/** E46's answer is kept this long per place (comments.md 3.3, as E33's for photos). */
export const PEOPLE_COMMENTS_TTL_MS = 10 * 60000
/** The wait before the one retry. */
export const PEOPLE_COMMENTS_RETRY_MS = 2000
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

/** E46's answer for one place, as kept. */
export interface PlaceComments {
  comments: PeopleComment[]
  more: boolean
}

export interface PeopleCommentDeps {
  /** The server API (E46 is all it needs); null with no server address. */
  api: () => { comments: Pick<ServerApi['comments'], 'place'> } | null
  clock: Pick<Clock, 'now'>
  log: { debug(area: string, message: string, data?: Record<string, unknown>): void }
  /** Waits before the retry (a timer in the app; nothing in tests). */
  wait?: (ms: number) => Promise<void>
}

/** E46 once per online opening of a place, kept ten minutes in memory (comments.md 3.3). Written nowhere. */
export class PeopleCommentCache {
  private readonly d: PeopleCommentDeps
  private readonly kept = new Map<string, { at: number; answer: PlaceComments }>()
  private readonly running = new Map<string, Promise<PlaceComments | null>>()

  constructor(d: PeopleCommentDeps) {
    this.d = d
  }

  /** The answer kept for the place, while it is under ten minutes old; null otherwise. */
  cached(placeId: string): PlaceComments | null {
    const k = this.kept.get(placeId)
    if (k === undefined) return null
    const age = this.d.clock.now() - k.at
    if (age < 0 || age >= PEOPLE_COMMENTS_TTL_MS) {
      this.kept.delete(placeId)
      return null
    }
    return k.answer
  }

  /** The kept answer, or one asked for now (one call at a time per place); null when it could not be had. */
  load(placeId: string): Promise<PlaceComments | null> {
    const have = this.cached(placeId)
    if (have !== null) return Promise.resolve(have)
    const going = this.running.get(placeId)
    if (going) return going
    const p = this.ask(placeId).finally(() => this.running.delete(placeId))
    this.running.set(placeId, p)
    return p
  }

  /**
   * The kept answer for the place without one comment (the person removed their own accepted comment: it leaves the card at
   * once and must not come back from the answer kept, comments.md 2.8); its time is kept. Null when nothing is kept.
   */
  without(placeId: string, key: string): PlaceComments | null {
    const k = this.kept.get(placeId)
    if (k === undefined) return null
    const answer = { ...k.answer, comments: k.answer.comments.filter((c) => c.key !== key) }
    this.kept.set(placeId, { at: k.at, answer })
    return answer
  }

  /** Forgets the answer for one place (Try again after a failure asks at once) or every answer (comments switched off). */
  clear(placeId?: string): void {
    if (placeId === undefined) this.kept.clear()
    else this.kept.delete(placeId)
  }

  private async ask(placeId: string): Promise<PlaceComments | null> {
    const api = this.d.api()
    if (api === null) return null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const answer = cleanPlaceComments(await api.comments.place(placeId))
        this.kept.set(placeId, { at: this.d.clock.now(), answer })
        return answer
      } catch (e) {
        const err = classifyTransport(e)
        this.d.log.debug('comments', `people's comments could not be read: ${err.kind}`)
        if (!err.retryable || attempt > 0) return null
        await (this.d.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(PEOPLE_COMMENTS_RETRY_MS)
      }
    }
    return null
  }
}

/** Where E46 stands for the card: answered, being asked, failed, or not asked because the phone is offline. */
export type CommentsMode = 'answered' | 'loading' | 'failed' | 'offline'

/** One comment the card's section draws, in its order. */
export type CardComment =
  | { kind: 'own'; row: MyCommentRow }
  | { kind: 'people'; comment: PeopleComment; mine: MyCommentRow | null }

export interface CardCommentsView {
  mode: CommentsMode
  /** The comments in the order drawn: the person's own that E46 did not return, newest first, then E46's, newest day first. */
  items: CardComment[]
  /** comment.more: E46 says the place has more than it gave. */
  more: boolean
  /** comment.none: answered, and nothing is left to show. */
  none: boolean
  /** comment.licence, linked to the deed: under any comment shown that is shared under it (another's, or an own accepted one). */
  licence: boolean
}

/**
 * What the card's Comments section shows (comments.md 3.3, its table of cases), from the person's own comments on the place
 * (CommentOutbox.forPlace: the signed-in account's, every state they can see), E46's answer and the hidden list:
 * - answered: own comments not accepted, and own accepted ones E46 did not return (hidden by reports, beyond the newest 20,
 *   or of a muted writer), newest first; then E46's comments, with those reported here and those of a hidden person left
 *   out; an E46 comment whose key is one of the own rows' server keys is the person's own, drawn once, there (`mine`);
 * - loading and failed: own comments only (the screen adds comment.loading, or comment.failed with comment.retry);
 * - offline: own comments in every state, an own accepted one from the phone's row (the screen adds comment.offline).
 */
export function cardComments(o: {
  own: readonly MyCommentRow[]
  answer: PlaceComments | null
  mode: CommentsMode
  hidden: Pick<HiddenPhotos, 'comments' | 'authors'>
}): CardCommentsView {
  const own = [...o.own].sort((a, b) => b.createdAt - a.createdAt || (a.clientId < b.clientId ? -1 : 1))
  if (o.mode !== 'answered' || o.answer === null) {
    const items: CardComment[] = own.map((row) => ({ kind: 'own', row }))
    return { mode: o.mode === 'answered' ? 'loading' : o.mode, items, more: false, none: false, licence: own.some((r) => r.serverState === 'accepted' || r.serverState === 'shown') }
  }
  const byKey = new Map(own.filter((r) => r.serverKey !== null).map((r) => [r.serverKey as string, r]))
  // An own comment tried whose answer was lost has no key yet, though the server may hold it and the reviewer may have
  // accepted it: an E46 comment with its exact words, day and name is the person's, drawn once, as theirs (review 4, A7).
  const unkeyed = own.filter((r) => r.serverKey === null && r.attempts > 0)
  for (const c of o.answer.comments) {
    if (byKey.has(c.key)) continue
    const r = unkeyed.find((x) => x.text.trim() === c.text.trim() && x.day === c.day && x.credit.trim() === c.credit)
    if (r === undefined) continue
    byKey.set(c.key, r)
    unkeyed.splice(unkeyed.indexOf(r), 1)
  }
  const returned = new Set(o.answer.comments.filter((c) => byKey.has(c.key)).map((c) => c.key))
  const matched = new Set([...byKey.entries()].filter(([k]) => returned.has(k)).map(([, r]) => r))
  const ownItems: CardComment[] = own.filter((r) => !matched.has(r) || (r.serverKey !== null && r.serverState !== 'accepted' && r.serverState !== 'shown')).map((row) => ({ kind: 'own', row }))
  const theirs = visiblePeopleComments(
    o.answer.comments.filter((c) => !byKey.has(c.key)),
    o.hidden,
  )
  const peopleItems: CardComment[] = o.answer.comments
    .filter((c) => byKey.has(c.key) || theirs.includes(c))
    .map((c) => ({ kind: 'people', comment: c, mine: byKey.get(c.key) ?? null }))
  const items = [...ownItems, ...peopleItems]
  const licence = peopleItems.length > 0 || ownItems.some((i) => i.kind === 'own' && (i.row.serverState === 'accepted' || i.row.serverState === 'shown'))
  return { mode: 'answered', items, more: o.answer.more, none: items.length === 0, licence }
}
