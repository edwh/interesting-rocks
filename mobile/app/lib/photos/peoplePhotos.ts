// People's accepted photos of a place (photos.md section 6.7 "How a card learns of people's photos", sections 7 and 9; build
// step 9). When a card opens online and photos are on, E33 is asked once, with one retry after a short wait for a failure that
// may pass (the interactive read of architecture.md 8.2), and the answer is kept in memory for ten minutes for that place. It
// is written nowhere. Each item is checked before use; anything malformed is left out. Framework-free: the store holds the
// reactive copy, the card and the viewer read it.
import type { CommentFlagRequest, PhotoFlagRequest, PlacePhotoItem, PlacePhotosResponse } from '@rocks/core/api'
import type { Clock } from '@rocks/core/ports'
import { classifyTransport, type ServerApi } from '@rocks/core/server'
import type { HiddenPhotos, QueuedFlag } from './hidden'

/** E33's answer is kept this long per place. */
export const PEOPLE_PHOTOS_TTL_MS = 10 * 60000
/** The wait before the one retry. */
export const PEOPLE_PHOTOS_RETRY_MS = 2000
/** E33 gives at most eight. */
const MAX_PEOPLE_PHOTOS = 8

export type PeoplePhoto = PlacePhotoItem

const web = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\/[^\s]+$/i.test(v)
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** The usable items of an E33 answer, in the server's order (newest decided first), at most eight. */
export function cleanPlacePhotos(res: PlacePhotosResponse | null | undefined): PeoplePhoto[] {
  const raw: unknown[] = Array.isArray(res?.photos) ? (res as PlacePhotosResponse).photos : []
  const out: PeoplePhoto[] = []
  for (const v of raw) {
    const p = v as Partial<PlacePhotoItem> | null
    if (p === null || typeof p !== 'object') continue
    if (!text(p.key) || !web(p.url) || !web(p.thumbUrl) || !text(p.credit) || !text(p.author) || !text(p.licence)) continue
    const item: PeoplePhoto = {
      key: p.key,
      url: p.url,
      thumbUrl: p.thumbUrl,
      w: typeof p.w === 'number' ? p.w : 0,
      h: typeof p.h === 'number' ? p.h : 0,
      credit: p.credit.trim(),
      licence: p.licence,
      author: p.author,
    }
    if (typeof p.takenDay === 'string') item.takenDay = p.takenDay
    out.push(item)
    if (out.length === MAX_PEOPLE_PHOTOS) break
  }
  return out
}

/** People's photos as this phone shows them: those reported here and those of a hidden author left out. */
export function visiblePeoplePhotos(list: readonly PeoplePhoto[], hidden: Pick<HiddenPhotos, 'photos' | 'authors'>): PeoplePhoto[] {
  if (hidden.photos.length === 0 && hidden.authors.length === 0) return [...list]
  const photos = new Set(hidden.photos)
  const authors = new Set(hidden.authors)
  return list.filter((p) => !photos.has(p.key) && !authors.has(p.author))
}

/**
 * People's photos without the person's own (review 4): E33 holds their accepted photos too, which "Your photos" already
 * draws, and which must never be offered for a report or for hiding their sender. Known by the server's key of an own row
 * of the place, and so by its author, which covers an own photo whose key this phone does not hold yet (its answer lost).
 */
export function withoutOwnPhotos(list: readonly PeoplePhoto[], ownKeys: ReadonlySet<string>): PeoplePhoto[] {
  if (ownKeys.size === 0) return [...list]
  const authors = new Set(list.filter((p) => ownKeys.has(p.key)).map((p) => p.author))
  return list.filter((p) => !ownKeys.has(p.key) && !authors.has(p.author))
}

export interface PeoplePhotoDeps {
  /** The server API (E33 is all it needs); null with no server address. */
  api: () => { photos: Pick<ServerApi['photos'], 'place'> } | null
  clock: Pick<Clock, 'now'>
  log: { debug(area: string, message: string, data?: Record<string, unknown>): void }
  /** Waits before the retry (a timer in the app; nothing in tests). */
  wait?: (ms: number) => Promise<void>
}

export class PeoplePhotoCache {
  private readonly d: PeoplePhotoDeps
  private readonly kept = new Map<string, { at: number; photos: PeoplePhoto[] }>()
  private readonly running = new Map<string, Promise<PeoplePhoto[] | null>>()

  constructor(d: PeoplePhotoDeps) {
    this.d = d
  }

  /** The answer kept for the place, while it is under ten minutes old; null otherwise. */
  cached(placeId: string): PeoplePhoto[] | null {
    const k = this.kept.get(placeId)
    if (k === undefined) return null
    const age = this.d.clock.now() - k.at
    if (age < 0 || age >= PEOPLE_PHOTOS_TTL_MS) {
      this.kept.delete(placeId)
      return null
    }
    return k.photos
  }

  /** The kept answer, or one asked for now (one call at a time per place); null when it could not be had. */
  load(placeId: string): Promise<PeoplePhoto[] | null> {
    const have = this.cached(placeId)
    if (have !== null) return Promise.resolve(have)
    const going = this.running.get(placeId)
    if (going) return going
    const p = this.ask(placeId).finally(() => this.running.delete(placeId))
    this.running.set(placeId, p)
    return p
  }

  /** Forgets every answer (the server address or the feature changed). */
  clear(): void {
    this.kept.clear()
  }

  private async ask(placeId: string): Promise<PeoplePhoto[] | null> {
    const api = this.d.api()
    if (api === null) return null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const photos = cleanPlacePhotos(await api.photos.place(placeId))
        this.kept.set(placeId, { at: this.d.clock.now(), photos })
        return photos
      } catch (e) {
        const err = classifyTransport(e)
        this.d.log.debug('photos', `people's photos could not be read: ${err.kind}`)
        if (!err.retryable || attempt > 0) return null
        await (this.d.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(PEOPLE_PHOTOS_RETRY_MS)
      }
    }
    return null
  }
}

/**
 * Sends one report: of a photo (E34), or of a comment (E49) for a report of `kind: 'comment'` (comments.md 3.4; the two go
 * out together, oldest first, when a card opens online). 'done' when the server took it, and when it refused it for good
 * (404: the photo or comment is no longer shown, or anything else a repeat cannot change); 'later' when it may pass (no
 * connection, a timeout, the hourly limit shared by both kinds, a busy server) or when `api` lacks the half it needs. Never
 * rejects.
 */
export async function sendFlag(
  api: { photos?: Pick<ServerApi['photos'], 'flag'>; comments?: Pick<ServerApi['comments'], 'flag'> },
  f: QueuedFlag,
): Promise<'done' | 'later'> {
  const note = f.note !== undefined && f.note.trim() !== '' ? f.note.trim() : undefined
  try {
    if (f.kind === 'comment') {
      if (api.comments === undefined) return 'later'
      const body: CommentFlagRequest = { reason: f.reason, ...(note !== undefined ? { note } : {}) }
      await api.comments.flag(f.key, body)
    } else {
      if (api.photos === undefined) return 'later'
      const body: PhotoFlagRequest = { reason: f.reason, ...(note !== undefined ? { note } : {}) }
      await api.photos.flag(f.key, body)
    }
    return 'done'
  } catch (e) {
    const err = classifyTransport(e)
    return err.retryable || err.action === 're_register' || err.action === 'upgrade' ? 'later' : 'done'
  }
}
