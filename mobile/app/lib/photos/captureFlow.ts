// "Take a photo" and "Choose from phone" in Log a visit, after the agreement (photos.md section 2 steps 3 to 5): the capture
// port, then what each problem says, then the photo's position. Camera refused, now or before: the dialog
// photo.camera_off_* with "Open settings", which says choosing from the phone still works; nothing else changes. No camera:
// photo.camera_none. A cancel adds nothing and says nothing. A taken photo carries the phone's fix by the report rule, read
// the moment the camera returns; a chosen photo only the position in its own file. Framework-free: the layer hands in the
// dialogs and the fix. Nothing here logs a position.
import type { CapturePort, CaptureProblem, CaptureSource, PhotoData } from '@rocks/core/ports'
import { photoPosition, type PhotoPos } from '@rocks/core/photos'
import type { PresenceContext, PresenceFix } from '@rocks/core/reports'
import { t, type TextKey } from '@rocks/core/text'
import type { DialogAnswer, DialogSpec } from '~/stores/ui'

/**
 * A photo added to the visit log being written, until Save report hands it to the photo outbox; its bytes are also kept in the
 * app's photo files and named in the draft, so a visit log kept for later keeps its photos (LogVisitLayer).
 */
export interface DraftPhoto {
  /** The photo record's client id (UUIDv7), made when it was added. */
  id: string
  source: CaptureSource
  data: PhotoData
  width: number
  height: number
  /** Where it was taken, as it would be sent with the switch on; null when there is none to send. */
  pos: PhotoPos | null
  /** The person's switch for this photo (photo.pos.switch); the default follows the report's own position box. */
  send: boolean
  /** The day it was taken, YYYY-MM-DD: the visit log's day. */
  takenDay: string
}

export interface CaptureFlowDeps {
  capture: CapturePort
  confirm(spec: DialogSpec): Promise<DialogAnswer>
  toast(text: string): void
  /** The phone's settings page for this app ("Open settings"). */
  openSettings(): Promise<void>
  /** The latest fix and the position permission, read when the camera returns. */
  fix(): { fix: PresenceFix | null; permission: PresenceContext['permission'] }
  now(): number
  newId(): string
  /** The report's "Send my phone's position" box. */
  sendDefault: boolean
  takenDay: string
  log?: { warn(area: string, message: string, data?: Record<string, unknown>): void }
}

const SAYS: Partial<Record<CaptureProblem, TextKey>> = {
  camera_none: 'photo.camera_none',
  bad_format: 'photo.bad_format',
  too_small: 'photo.too_small',
  read_failed: 'photo.read_failed',
}

/** Says what a problem means to the person: a dialog for a refused camera, a short message otherwise, nothing for a cancel. */
export async function tellProblem(p: CaptureProblem, d: Pick<CaptureFlowDeps, 'confirm' | 'toast' | 'openSettings' | 'log'>): Promise<void> {
  if (p === 'cancelled') return
  if (p === 'camera_denied') {
    const a = await d.confirm({ title: t('photo.camera_off_title'), body: t('photo.camera_off_body'), confirmLabel: t('photo.camera_settings'), cancelLabel: t('common.ok') })
    if (a === 'confirm') await d.openSettings().catch((e: unknown) => d.log?.warn('photos', 'the settings could not be opened', { error: String(e) }))
    return
  }
  d.toast(t(SAYS[p] ?? 'photo.read_failed'))
}

/** Takes or chooses one photo; null when none was added (cancelled, refused, unusable: the person has been told). */
export async function capturePhoto(source: CaptureSource, d: CaptureFlowDeps): Promise<DraftPhoto | null> {
  const r = await d.capture.capture(source)
  if (!r.ok) {
    await tellProblem(r.problem, d)
    return null
  }
  const at = d.fix()
  const pos = photoPosition({ source, send: true, fix: at.fix, permission: at.permission, nowMs: d.now(), file: r.photo.filePos })
  return { id: d.newId(), source, data: r.photo.data, width: r.photo.width, height: r.photo.height, pos, send: d.sendDefault, takenDay: d.takenDay }
}
