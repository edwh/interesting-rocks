// What this phone hides of people's photos (photos.md section 9.2, build step 9): the photos reported here, the authors whose
// photos the person chose to hide (by E33's `author`, which is the same for every photo of one account and nothing else), and
// the reports made with no connection, sent when the next place card opens online. Kept in the prefs under one key of its
// own and nowhere else; the settings store holds the live copy. Framework-free: every change gives a new value.
import type { PhotoFlagReason } from '@rocks/core/api'

export const HIDDEN_PREF = 'ir.photos.hidden.v1'

/** Kept at most: the oldest go first (a phone that reported more than this has long forgotten the first). */
const MAX_PHOTOS = 500
const MAX_AUTHORS = 200
const MAX_FLAGS = 50
const REASONS: readonly PhotoFlagReason[] = ['person', 'offensive', 'unlawful', 'private', 'copy', 'wrong_place', 'other']

/** A report of a photo made with no connection, waiting to be sent (E34). */
export interface QueuedFlag {
  key: string
  reason: PhotoFlagReason
  note?: string
  /** When it was made, epoch ms. */
  at: number
}

export interface HiddenPhotos {
  v: 1
  /** Keys of photos reported on this phone. */
  photos: string[]
  /** E33 authors whose photos are hidden on this phone. */
  authors: string[]
  /** Reports not yet sent, oldest first, one per photo. */
  flags: QueuedFlag[]
}

export const emptyHidden = (): HiddenPhotos => ({ v: 1, photos: [], authors: [], flags: [] })

const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(-max) : [])

function readFlag(v: unknown): QueuedFlag | null {
  const f = v as Partial<QueuedFlag> | null
  if (f === null || typeof f !== 'object' || typeof f.key !== 'string' || f.key === '' || !REASONS.includes(f.reason as PhotoFlagReason)) return null
  const out: QueuedFlag = { key: f.key, reason: f.reason as PhotoFlagReason, at: typeof f.at === 'number' && Number.isFinite(f.at) ? f.at : 0 }
  if (typeof f.note === 'string' && f.note.trim() !== '') out.note = f.note
  return out
}

/** The kept value, however damaged: anything that cannot be used is left out. */
export function readHidden(raw: unknown): HiddenPhotos {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return emptyHidden()
  const r = raw as Record<string, unknown>
  const flags: QueuedFlag[] = []
  for (const f of Array.isArray(r.flags) ? r.flags : []) {
    const q = readFlag(f)
    if (q !== null && !flags.some((x) => x.key === q.key)) flags.push(q)
  }
  return { v: 1, photos: strings(r.photos, MAX_PHOTOS), authors: strings(r.authors, MAX_AUTHORS), flags: flags.slice(-MAX_FLAGS) }
}

const add = (list: readonly string[], v: string, max: number): string[] => (list.includes(v) ? [...list] : [...list, v].slice(-max))

/** A photo reported on this phone: hidden here at once, whatever the server answers. */
export const hidePhoto = (h: HiddenPhotos, key: string): HiddenPhotos => ({ ...h, photos: add(h.photos, key, MAX_PHOTOS) })
/** "Also hide photos by this person on this phone". */
export const hideAuthor = (h: HiddenPhotos, author: string): HiddenPhotos => (author === '' ? h : { ...h, authors: add(h.authors, author, MAX_AUTHORS) })
/** "Show them again": every hidden person's photos come back; the photos reported here stay hidden. */
export const unhideAuthors = (h: HiddenPhotos): HiddenPhotos => ({ ...h, authors: [] })
/** A report to send later; a second one of the same photo replaces nothing (the server keeps one per device and photo). */
export const queueFlag = (h: HiddenPhotos, f: QueuedFlag): HiddenPhotos =>
  h.flags.some((x) => x.key === f.key) ? h : { ...h, flags: [...h.flags, f].slice(-MAX_FLAGS) }
/** The reports that went, or that the server will never take. */
export const dropFlags = (h: HiddenPhotos, keys: readonly string[]): HiddenPhotos => ({ ...h, flags: h.flags.filter((f) => !keys.includes(f.key)) })
