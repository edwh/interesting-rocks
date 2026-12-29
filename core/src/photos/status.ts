// What a person is told about one of their own photos (photos.md section 2 step 7): one status word for every local state
// of the photo outbox and every state the server reports, and the line that explains it. Pure; the screens render it.

import { parseLastError } from '../reports/outbox'
import { hasText, t, type TextKey, type TextParams } from '../text/text'

/** The states of a row in my_photos (photos.md section 3). */
export const PHOTO_LOCAL_STATES = ['waiting', 'sending', 'sent', 'failed', 'removing', 'removed'] as const
export type PhotoLocalState = (typeof PHOTO_LOCAL_STATES)[number]
/** The states of a photo on the server (photos.md section 6.3), as E30 reports them. */
export const PHOTO_SERVER_STATES = ['pending', 'shown', 'accepted', 'rejected', 'removed', 'taken_down', 'expired'] as const
export type PhotoServerState = (typeof PHOTO_SERVER_STATES)[number]

export type PhotoShown = 'waiting' | 'sending' | 'failed' | 'pending' | 'shown' | 'accepted' | 'rejected' | 'expired' | 'taken_down'

export interface PhotoWords {
  key: TextKey
  params: TextParams
}
export interface PhotoStatusView {
  shown: PhotoShown
  word: PhotoWords
  explain: PhotoWords | null
}

export interface PhotoStatusRow {
  state: string
  serverState: string | null
  /** The reviewer's reason code for a rejected photo. */
  reason: string | null
  lastError: string | null
}

const words = (key: TextKey, params: TextParams = {}): PhotoWords => ({ key, params })

/** Why a photo still waits: the day's limit, the server's space, too many waiting to be checked; otherwise it goes when online. */
function waitingExplain(lastError: string | null): PhotoWords {
  const e = parseLastError(lastError)
  if (e?.code === 'rate_limited') return words('photo.limit.day')
  if (e?.code === 'photos_full') return words('photo.limit.server')
  if (e?.code === 'photo_limit' && e.reason === 'pending') return words('photo.limit.pending')
  return words('photo.explain.waiting')
}

/** Why a photo could not be sent, where the catalogue has words for it. */
function failedExplain(lastError: string | null): PhotoWords | null {
  const e = parseLastError(lastError)
  if (e === null) return null
  if (e.code === 'photo_limit') return e.reason === 'per_visit' ? words('log.photo.max') : words('photo.limit.total')
  if (e.code === 'agreement_outdated') return words('photo_agree.changed')
  if (e.code === 'bad_image' || e.code === 'too_large' || e.code === 'bad_content_type') return words('photo.bad_format')
  if (e.code === 'local_missing' || e.code === 'local_corrupt') return words('photo.explain.missing')
  // the same id with another file, or a record the server would not take: only sending it again as a new photo helps
  if (e.code === 'id_conflict' || e.code === 'invalid' || e.code === 'bad_request') return words('photo.explain.refused')
  return null
}

/**
 * The status of one own photo, or null for one that is removed or being removed (it has left the place on this phone).
 * `percent` is the upload's progress while sending; `credit` the name it was sent with, for an accepted photo.
 */
export function photoStatus(row: PhotoStatusRow, o: { percent?: number; credit?: string } = {}): PhotoStatusView | null {
  switch (row.state) {
    case 'waiting':
      return { shown: 'waiting', word: words('photo.state.waiting'), explain: waitingExplain(row.lastError) }
    case 'sending': {
      const percent = Math.max(0, Math.min(100, Math.floor(o.percent ?? 0)))
      return { shown: 'sending', word: words('photo.state.sending', { percent }), explain: null }
    }
    case 'failed':
      return { shown: 'failed', word: words('photo.state.failed'), explain: failedExplain(row.lastError) }
    case 'removing':
    case 'removed':
      return null
    default:
      break
  }
  // sent: the server's state decides; not yet known is waiting to be checked
  switch (row.serverState) {
    // shown on the place before it is checked (decision I-92): the server says so for one sent under the new agreement
    case 'shown':
      return { shown: 'shown', word: words('photo.state.shown'), explain: words('photo.explain.shown', { name: o.credit ?? '' }) }
    case 'accepted':
      return { shown: 'accepted', word: words('photo.state.accepted'), explain: words('photo.explain.accepted', { name: o.credit ?? '' }) }
    case 'rejected': {
      const key = `photo.reason.${row.reason ?? ''}`
      const reason = t(hasText(key) ? (key as TextKey) : 'photo.reason.rules')
      return { shown: 'rejected', word: words('photo.state.rejected'), explain: words('photo.explain.rejected', { reason }) }
    }
    case 'expired':
      return { shown: 'expired', word: words('photo.state.expired'), explain: null }
    case 'taken_down':
      return { shown: 'taken_down', word: words('photo.state.taken_down'), explain: null }
    case 'removed':
      return null
    default:
      return { shown: 'pending', word: words('photo.state.pending'), explain: words('photo.explain.pending') }
  }
}
