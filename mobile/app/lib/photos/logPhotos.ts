// The photos of a visit log being written (photos.md section 2 steps 1, 2 and 6): the agreement asked for before the first
// photo and again when its version rises, at most four photos, and Save report queueing them after their report, each under
// the agreement and the credit name it was taken under. Framework-free; LogVisitLayer hands in what it has.
import type { PhotoData, Prefs } from '@rocks/core/ports'
import { AGREEMENT_PREF, needsAgreement, positionLine, type PhotoAgreement, type PhotoOutbox } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import type { DraftPhoto } from './captureFlow'

/** One thumbnail of the Photos row (components/photos/LogPhotos.vue). */
export interface LogPhotoView {
  id: string
  /** An object URL of the picture, or null. */
  src: string | null
  /** The position line (photo.pos.*). */
  line: string
  /** There is a position that could be sent: the switch is offered. */
  hasPos: boolean
  send: boolean
}

/** At most this many photos to one visit log (photos.md section 2 step 1). */
export const MAX_LOG_PHOTOS = 4

/**
 * The agreement kept on the phone when it is the signed-in account's and still holds (review 4, A2: another account's, or one
 * of no account, counts as absent); else the agreement screen's answer (null: "Not now").
 */
export async function ensureAgreement(prefs: Pick<Prefs, 'get'>, account: string | null, open: () => Promise<PhotoAgreement | null>): Promise<PhotoAgreement | null> {
  const kept = await keptAgreement(prefs, account)
  return kept ?? open()
}

/** The signed-in account's photo agreement when it holds, else null: what a photo may be queued under. */
export async function keptAgreement(prefs: Pick<Prefs, 'get'>, account: string | null): Promise<PhotoAgreement | null> {
  const kept = await prefs.get<unknown>(AGREEMENT_PREF, null)
  return needsAgreement(kept, account) ? null : (kept as PhotoAgreement)
}

/** The words under one thumbnail: which position goes with it, or that none does. */
export function photoLine(p: Pick<DraftPhoto, 'pos' | 'send'>): string {
  const l = positionLine(p.pos, { send: p.send })
  return t(l.key, l.params)
}

export interface QueueContext {
  report: { id: string; day: string; place: { id: string; layer: string; name: string; pos: readonly [number, number] } }
  agreement: PhotoAgreement
}

/**
 * Hands the photos of a report just queued to the photo outbox, in the order they were added, each with its position
 * only when its switch is on. Returns the ids that could not be queued (their reasons are logged).
 */
export async function queuePhotos(
  outbox: Pick<PhotoOutbox, 'add'>,
  photos: readonly DraftPhoto[],
  c: QueueContext,
  log?: { warn(area: string, message: string, data?: Record<string, unknown>): void },
): Promise<string[]> {
  const failed: string[] = []
  for (const p of photos) {
    const r = await outbox.add(
      {
        id: p.id,
        place: { id: c.report.place.id, layer: c.report.place.layer, name: c.report.place.name, pos: [c.report.place.pos[0], c.report.place.pos[1]] },
        report: c.report.id,
        takenDay: c.report.day,
        source: p.source,
        pos: p.send ? p.pos : null,
        credit: c.agreement.name,
        agreement: { version: c.agreement.version, atMs: c.agreement.atMs },
      },
      p.data as PhotoData,
    )
    if (!r.ok) {
      failed.push(p.id)
      log?.warn('photos', `a photo could not be queued: ${r.field} ${r.reason}`)
    }
  }
  return failed
}
