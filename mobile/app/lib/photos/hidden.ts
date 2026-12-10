// What this phone hides of people's photos and comments (photos.md section 9.2, build step 9; comments.md section 3.4,
// decision I-50): the photos and the comments reported here, the authors whose photos and comments the person chose to hide
// (by E33's `author`, which E46 gives the same for every photo and comment of one account and nothing else), and the reports
// made with no connection, sent when the next place card opens online. Kept in the prefs under one key of its own and
// nowhere else; the settings store holds the live copy. Framework-free: every change gives a new value.
//
// The key and `v` stay as they were before comments: `comments` and each queued report's `kind` (`photo` when absent, or
// `comment`) were added so that a value written by an older app reads exactly as before.
import type { CommentFlagReason, PhotoFlagReason } from '@rocks/core/api'

export const HIDDEN_PREF = 'ir.photos.hidden.v1'

/** Kept at most: the oldest go first (a phone that reported more than this has long forgotten the first). */
const MAX_PHOTOS = 500
const MAX_COMMENTS = 500
const MAX_AUTHORS = 200
const MAX_FLAGS = 50
const PHOTO_REASONS: readonly PhotoFlagReason[] = ['person', 'offensive', 'unlawful', 'private', 'copy', 'wrong_place', 'other']
export const COMMENT_FLAG_REASONS: readonly CommentFlagReason[] = ['offensive', 'private', 'spam', 'misleading', 'unlawful', 'other']

/** A report made with no connection, waiting to be sent: of a photo (E34) or, with `kind: 'comment'`, of a comment (E49). */
export type QueuedFlag =
  | {
      kind?: 'photo'
      key: string
      reason: PhotoFlagReason
      note?: string
      /** When it was made, epoch ms. */
      at: number
    }
  | {
      kind: 'comment'
      key: string
      reason: CommentFlagReason
      note?: string
      at: number
    }

export interface HiddenPhotos {
  v: 1
  /** Keys of photos reported on this phone. */
  photos: string[]
  /** Keys of comments reported on this phone. */
  comments: string[]
  /** E33 and E46 authors whose photos and comments are hidden on this phone. */
  authors: string[]
  /** Reports not yet sent, oldest first, one per photo and one per comment. */
  flags: QueuedFlag[]
}

export const emptyHidden = (): HiddenPhotos => ({ v: 1, photos: [], comments: [], authors: [], flags: [] })

/** What a queued report is known by: a photo's key (as before comments), or `comment:` and a comment's key. */
export const flagId = (f: Pick<QueuedFlag, 'kind' | 'key'>): string => (f.kind === 'comment' ? `comment:${f.key}` : f.key)

const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(-max) : [])

function readFlag(v: unknown): QueuedFlag | null {
  const f = v as { kind?: unknown; key?: unknown; reason?: unknown; note?: unknown; at?: unknown } | null
  if (f === null || typeof f !== 'object' || typeof f.key !== 'string' || f.key === '') return null
  const at = typeof f.at === 'number' && Number.isFinite(f.at) ? f.at : 0
  let out: QueuedFlag
  if (f.kind === 'comment') {
    if (!COMMENT_FLAG_REASONS.includes(f.reason as CommentFlagReason)) return null
    out = { kind: 'comment', key: f.key, reason: f.reason as CommentFlagReason, at }
  } else if (f.kind === undefined || f.kind === 'photo') {
    if (!PHOTO_REASONS.includes(f.reason as PhotoFlagReason)) return null
    out = { key: f.key, reason: f.reason as PhotoFlagReason, at }
  } else {
    return null
  }
  if (typeof f.note === 'string' && f.note.trim() !== '') out.note = f.note
  return out
}

/** The kept value, however damaged: anything that cannot be used is left out. An older value (no comments, no kind) reads as before. */
export function readHidden(raw: unknown): HiddenPhotos {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return emptyHidden()
  const r = raw as Record<string, unknown>
  const flags: QueuedFlag[] = []
  for (const f of Array.isArray(r.flags) ? r.flags : []) {
    const q = readFlag(f)
    if (q !== null && !flags.some((x) => flagId(x) === flagId(q))) flags.push(q)
  }
  return {
    v: 1,
    photos: strings(r.photos, MAX_PHOTOS),
    comments: strings(r.comments, MAX_COMMENTS),
    authors: strings(r.authors, MAX_AUTHORS),
    flags: flags.slice(-MAX_FLAGS),
  }
}

const add = (list: readonly string[], v: string, max: number): string[] => (list.includes(v) ? [...list] : [...list, v].slice(-max))

/** A photo reported on this phone: hidden here at once, whatever the server answers. */
export const hidePhoto = (h: HiddenPhotos, key: string): HiddenPhotos => ({ ...h, photos: add(h.photos, key, MAX_PHOTOS) })
/** A comment reported on this phone: hidden here at once, whatever the server answers. */
export const hideComment = (h: HiddenPhotos, key: string): HiddenPhotos => ({ ...h, comments: add(h.comments, key, MAX_COMMENTS) })
/** "Also hide photos and comments by this person on this phone". */
export const hideAuthor = (h: HiddenPhotos, author: string): HiddenPhotos => (author === '' ? h : { ...h, authors: add(h.authors, author, MAX_AUTHORS) })
/** "Show them again": every hidden person's photos and comments come back; those reported here stay hidden. */
export const unhideAuthors = (h: HiddenPhotos): HiddenPhotos => ({ ...h, authors: [] })
/** A report to send later; a second one of the same photo or comment replaces nothing (the server keeps one per device and item). */
export const queueFlag = (h: HiddenPhotos, f: QueuedFlag): HiddenPhotos =>
  h.flags.some((x) => flagId(x) === flagId(f)) ? h : { ...h, flags: [...h.flags, f].slice(-MAX_FLAGS) }
/** The reports that went, or that the server will never take, by flagId (a photo's is its key). */
export const dropFlags = (h: HiddenPhotos, ids: readonly string[]): HiddenPhotos => ({ ...h, flags: h.flags.filter((f) => !ids.includes(flagId(f))) })
