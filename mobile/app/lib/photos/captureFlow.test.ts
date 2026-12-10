// What the person is told when a photo cannot be taken or chosen, and the position a new photo carries (photos.md section 2
// steps 3 to 5; AU-PHOTO-05). Positions are synthetic.
import { describe, expect, it, vi } from 'vitest'
import type { CaptureResult } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { FakeCapture } from '~/lib/adapters/capture/fake'
import type { DialogSpec } from '~/stores/ui'
import { capturePhoto, type CaptureFlowDeps } from './captureFlow'

const NOW = Date.UTC(2026, 11, 10, 12)
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })
const good = (filePos: { lat: number; lon: number } | null = null): CaptureResult => ({ ok: true, photo: { data: jpeg, width: 2048, height: 1536, filePos } })

function deps(o: Partial<CaptureFlowDeps> & { answer?: 'confirm' | 'cancel' } = {}) {
  const dialogs: DialogSpec[] = []
  const toasts: string[] = []
  const openSettings = vi.fn(async () => undefined)
  const d: CaptureFlowDeps = {
    capture: new FakeCapture(),
    confirm: async (s) => {
      dialogs.push(s)
      return o.answer ?? 'cancel'
    },
    toast: (x) => void toasts.push(x),
    openSettings,
    fix: () => ({ fix: { lat: 51.50741, lon: -0.12771, accuracyM: 7.2, atMs: NOW - 5000, mock: false }, permission: 'granted' }),
    now: () => NOW,
    newId: () => '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d',
    sendDefault: true,
    takenDay: '2026-12-10',
    ...o,
  }
  return { d, dialogs, toasts, openSettings, cap: d.capture as FakeCapture }
}

describe('taking or choosing a photo', () => {
  it('AU-PHOTO-05 camera refused, now or before, gives the dialog with Open settings, and adds nothing [REQ-22]', async () => {
    const { d, dialogs, toasts, openSettings, cap } = deps({ answer: 'confirm' })
    cap.next({ ok: false, problem: 'camera_denied' })
    expect(await capturePhoto('camera', d)).toBeNull()
    expect(dialogs).toEqual([{ title: t('photo.camera_off_title'), body: t('photo.camera_off_body'), confirmLabel: t('photo.camera_settings'), cancelLabel: t('common.ok') }])
    expect(openSettings).toHaveBeenCalledOnce()
    expect(toasts).toEqual([])
    // answered OK: no settings
    const second = deps({ answer: 'cancel' })
    second.cap.next({ ok: false, problem: 'camera_denied' })
    expect(await capturePhoto('camera', second.d)).toBeNull()
    expect(second.openSettings).not.toHaveBeenCalled()
  })

  it('AU-PHOTO-05 a cancel says nothing; no camera, a picture in the wrong format, too small or unreadable each say so [REQ-22]', async () => {
    const { d, dialogs, toasts, cap } = deps()
    cap.next({ ok: false, problem: 'cancelled' })
    cap.next({ ok: false, problem: 'camera_none' })
    cap.next({ ok: false, problem: 'bad_format' })
    cap.next({ ok: false, problem: 'too_small' })
    cap.next({ ok: false, problem: 'read_failed' })
    for (let i = 0; i < 5; i++) expect(await capturePhoto('camera', d)).toBeNull()
    expect(dialogs).toEqual([])
    expect(toasts).toEqual([t('photo.camera_none'), t('photo.bad_format'), t('photo.too_small'), t('photo.read_failed')])
  })

  it('CU-PHOTO-02 a taken photo carries the fresh fix; a chosen one only its file\'s position, never the fix [REQ-22] [REQ-14]', async () => {
    const { d, cap } = deps({ sendDefault: false })
    cap.next(good({ lat: 1, lon: 1 })).next(good({ lat: 52.1, lon: -1.2 })).next(good(null))
    const taken = await capturePhoto('camera', d)
    expect(taken).toMatchObject({ source: 'camera', pos: { lat: 51.50741, lon: -0.12771, accuracyM: 8, from: 'phone' }, send: false, takenDay: '2026-12-10', width: 2048 })
    expect(await capturePhoto('library', d)).toMatchObject({ source: 'library', pos: { lat: 52.1, lon: -1.2, from: 'file' } })
    expect((await capturePhoto('library', d))?.pos).toBeNull()
    // a stale fix sends none with a camera photo
    const stale = deps({ fix: () => ({ fix: { lat: 51.5, lon: -0.1, accuracyM: 5, atMs: NOW - 200000, mock: false }, permission: 'granted' }) })
    stale.cap.next(good())
    expect((await capturePhoto('camera', stale.d))?.pos).toBeNull()
  })
})
