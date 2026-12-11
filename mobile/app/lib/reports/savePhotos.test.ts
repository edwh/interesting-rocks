// Save report with photos (review 4, A1): from the moment a photo's file is written until the person removes the photo or it
// has been sent, something that survives the app being stopped at any instant names that file (a kept draft, or a my_photos
// row), and Save never ends with the report queued or sent and its photos gone without the person being told. The reviewer's
// four ways to lose them: (a) the app stopped while the report is being sent; (b) photos off, or not yet known to be on; (c) a
// photo refused when it is queued (a wrong phone clock, the agreement to ask again); (d) the report refused by the server.
// Each is closed here at the level of the service and the photo outbox over one real user database; the screen's part is in
// components/photos/savePhotos.test.ts. Positions are synthetic.
import { describe, expect, it } from 'vitest'
import type { Presence } from '@rocks/core/api'
import { PHOTO_AGREEMENT_VERSION, PhotoOutbox, type PhotoAgreement } from '@rocks/core/photos'
import { newReportId } from '@rocks/core/reports'
import { MemoryPhotoFiles } from '~/lib/adapters/photoFiles/fake'
import { FakeUpload } from '~/lib/adapters/upload/fake'
import { serverError } from '~/lib/account/fake'
import { handOverPhotos } from '~/lib/photos/logPhotos'
import { draftPhotoFiles, newDraftState, type DraftState, type KeptDraftPhoto } from './drafts'
import { PLACE, makeHarness, NOW, type Harness } from './testkit'

const ID = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51'
const AT: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }
const DAY = 86_400_000
const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }
const AGREED: PhotoAgreement = { version: PHOTO_AGREEMENT_VERSION, atMs: NOW - 1000, name: 'Jo Bloggs', account: 'acct-1' }

interface Env {
  h: Harness
  files: MemoryPhotoFiles
  photos: PhotoOutbox
}

async function setup(o: { online?: boolean; skewMs?: number } = {}): Promise<Env> {
  const h = await makeHarness({ online: o.online ?? true }, { skewMs: o.skewMs ?? 0 })
  const files = new MemoryPhotoFiles()
  const photos = new PhotoOutbox({
    store: h.user, files, upload: new FakeUpload(), api: { photos: {} as never }, clock: h.clock, log: quiet,
    account: () => (h.state.signedIn ? h.state.account : null), baseUrl: () => null, token: async () => null, enabled: () => true,
    clockCorrectionMs: () => o.skewMs ?? 0,
  })
  return { h, files, photos }
}

let seed = 11
const rand = (): number => ((seed = (seed * 16807) % 2147483647), (seed - 1) / 2147483646)

/** A visit log kept with `n` photos, each written to the photo files first, as the sheet does. */
async function keptWithPhotos(e: Env, n: number, o: { id?: string; photoIds?: string[] } = {}): Promise<DraftState> {
  const s: DraftState = { ...newDraftState({ id: o.id ?? ID, place: PLACE, day: '2026-12-08', nowMs: e.h.clock.now(), account: e.h.state.account }) }
  s.draft = { ...s.draft, outcome: 'found', condition: 'fair', note: 'Moss on the lower half.' }
  const list: KeptDraftPhoto[] = []
  for (let i = 0; i < n; i++) {
    const pid = o.photoIds?.[i] ?? newReportId(NOW, rand)
    await e.files.write(`${pid}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff, i])], { type: 'image/jpeg' }))
    list.push({ id: pid, source: 'camera', width: 2048, height: 1536, pos: { lat: 51.50731, lon: -0.12761, accuracyM: 6, from: 'phone' }, send: true, takenDay: '2026-12-08', file: `${pid}.jpg` })
  }
  s.photos = list
  await e.h.service.drafts.put(s)
  return s
}

/** The screen's hand-over (lib/photos/logPhotos.ts), photos on and agreed unless told otherwise. */
const handOver = (e: Env, over: Partial<Parameters<typeof handOverPhotos>[0]> = {}) => (s: DraftState, reportId: string) =>
  handOverPhotos({ outbox: e.photos, on: true, agreement: AGREED, files: e.files, log: quiet, ...over }, s, reportId)

/** What the start-up sweep would delete now, and the files left after it. */
async function sweep(e: Env): Promise<{ deleted: number; left: string[] }> {
  const deleted = await e.photos.sweepFiles(await draftPhotoFiles(e.h.user))
  return { deleted, left: e.files.names() }
}

const fileNames = (s: DraftState): string[] => (s.photos ?? []).map((p) => p.file).sort()

describe('Save report with photos: the photos are never lost (review 4, A1)', () => {
  it('AU-REPORTS-59 the invariant at every step: a kept draft names each photo file until it has its photo row; the rows name them after; the draft goes only then [REQ-22][REQ-08]', async () => {
    const e = await setup()
    const s = await keptWithPhotos(e, 2)
    const named = async (): Promise<string[]> => {
      const rows = await e.h.user.listMyPhotos({ limit: 10 })
      return [...new Set([...(await draftPhotoFiles(e.h.user)), ...rows.map((r) => r.file).filter((f): f is string => f !== null)])].sort()
    }
    const want = fileNames(s)
    // while the report is being sent
    let atSend: string[] = []
    e.h.server.onCreate = async () => void (atSend = await named())
    // while the photos are handed to the photo outbox: before, and after they have their rows
    const hand = handOver(e)
    let beforeAdd: string[] = []
    let afterAdd: string[] = []
    const r = await e.h.service.submit(s, AT, undefined, async (d, id) => {
      beforeAdd = await named()
      const kept = await hand(d, id)
      afterAdd = await named()
      return kept
    })
    expect(r).toEqual({ kind: 'sent' })
    expect(atSend).toEqual(want)
    expect(beforeAdd).toEqual(want)
    expect(afterAdd).toEqual(want)
    // after Save: the rows name the files, no draft is left, and the sweep deletes nothing
    expect(await draftPhotoFiles(e.h.user)).toEqual(new Set())
    expect((await e.h.user.listMyPhotos({ limit: 10 })).map((p) => p.reportClientId)).toEqual([ID, ID])
    expect(await sweep(e)).toEqual({ deleted: 0, left: want })
  })

  it('AU-REPORTS-59 (a) the app stopped while the report is being sent: the photos are still named by a kept draft, the sweep keeps them, and that draft\'s Save queues them under the report [REQ-22][REQ-08]', async () => {
    const e = await setup()
    const s = await keptWithPhotos(e, 2)
    // the send is under way when the app is stopped: nothing after it runs (here, the request never comes back)
    e.h.server.onCreate = () => {
      throw new Error('the app was stopped')
    }
    await expect(e.h.service.submit(s, AT, undefined, handOver(e))).rejects.toThrow('the app was stopped')
    e.h.server.onCreate = null
    expect([...(await draftPhotoFiles(e.h.user))].sort()).toEqual(fileNames(s))
    // the next start: the sweep deletes none of them
    expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(s) })
    // My reports: the report, and a draft of the same place holding the photos (its own id, the report's named)
    const items = await e.h.service.list()
    expect(items.map((i) => i.kind).sort()).toEqual(['draft', 'report'])
    const left = (await e.h.service.openDraft(PLACE, '2026-12-08'))!
    expect(left).toMatchObject({ photosOf: ID, account: 'acct-1' })
    expect(left.id).not.toBe(ID)
    expect(fileNames(left)).toEqual(fileNames(s))
    // its Save hands the photos over under the report's id and the draft goes
    expect(await e.h.service.submit(left, AT, undefined, handOver(e))).toMatchObject({ kind: 'sent' })
    expect((await e.h.user.listMyPhotos({ limit: 10 })).map((p) => p.reportClientId)).toEqual([ID, ID])
    expect(await e.h.service.list()).toMatchObject([{ kind: 'report', id: ID }])
    expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(s) })
  })

  it('AU-REPORTS-60 (b) photos off, not yet known to be on, or no photo outbox at Save: the report goes, the photos stay in a kept draft of the place, and the outcome says so [REQ-22][REQ-08]', async () => {
    for (const over of [{ on: false }, { outbox: null }]) {
      const e = await setup()
      const s = await keptWithPhotos(e, 2)
      expect(await e.h.service.submit(s, AT, undefined, handOver(e, over))).toEqual({ kind: 'sent', photosKept: 2 })
      expect(e.h.server.createCalls).toEqual([ID])
      expect(await e.h.user.listMyPhotos({ limit: 10 })).toEqual([])
      expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(s) })
      const left = (await e.h.service.openDraft(PLACE, '2026-12-08'))!
      expect(left.photosOf).toBe(ID)
      // once photos are on, that draft's Save sends them under the report
      expect(await e.h.service.submit(left, AT, undefined, handOver(e))).toMatchObject({ kind: 'sent' })
      expect((await e.h.user.listMyPhotos({ limit: 10 })).map((p) => p.reportClientId)).toEqual([ID, ID])
      expect(await e.h.service.list()).toMatchObject([{ kind: 'report' }])
    }
  })

  it('AU-REPORTS-61 (c) a photo refused when it is queued, or no agreement of this account: the report goes, the refused photos stay in the kept draft, the others are queued [REQ-22][REQ-08]', async () => {
    // one photo's id the record refuses (made before 2026, as a wrong phone clock made them): that one is kept
    const e = await setup()
    const bad = newReportId(Date.UTC(2025, 5, 1), rand)
    const s = await keptWithPhotos(e, 2, { photoIds: [bad, newReportId(NOW, rand)] })
    expect(await e.h.service.submit(s, AT, undefined, handOver(e))).toEqual({ kind: 'sent', photosKept: 1 })
    expect((await e.h.user.listMyPhotos({ limit: 10 })).map((p) => p.clientId)).toEqual([s.photos![1]!.id])
    expect((await e.h.service.openDraft(PLACE, '2026-12-08')).photos!.map((p) => p.id)).toEqual([bad])
    expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(s) })
    // no agreement of the account signed in (another account's, or the rules changed): every photo is kept
    const f = await setup()
    const t = await keptWithPhotos(f, 2)
    expect(await f.h.service.submit(t, AT, undefined, handOver(f, { agreement: null }))).toEqual({ kind: 'sent', photosKept: 2 })
    expect(await f.h.user.listMyPhotos({ limit: 10 })).toEqual([])
    expect(await sweep(f)).toEqual({ deleted: 0, left: fileNames(t) })
  })

  it('AU-REPORTS-61 (c) photo and report ids take the clock corrected by the server\'s offset: a phone whose clock is a year behind still queues both [REQ-22][REQ-08]', async () => {
    const skewMs = 400 * DAY
    const e = await setup({ online: false, skewMs })
    e.h.clock.advance(-skewMs)
    await e.h.user.setSync('marks.skewMs', String(skewMs))
    const opened = await e.h.service.openDraft(PLACE, '2026-12-08')
    const idMs = (id: string): number => parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
    expect(Math.abs(idMs(opened.id) - NOW)).toBeLessThan(1000)
    const photoId = await e.h.service.newId()
    expect(Math.abs(idMs(photoId) - NOW)).toBeLessThan(1000)
    const s = await keptWithPhotos(e, 1, { id: opened.id, photoIds: [photoId] })
    expect(await e.h.service.submit(s, AT, undefined, handOver(e))).toEqual({ kind: 'saved', why: 'offline' })
    expect((await e.h.user.listMyPhotos({ limit: 10 })).map((p) => p.clientId)).toEqual([photoId])
  })

  it('AU-REPORTS-62 (d) the report kept because the app is too old (report_version_unsupported): its photos stay in a kept draft, named, until it can go [REQ-22][REQ-08]', async () => {
    const e = await setup()
    const s = await keptWithPhotos(e, 2)
    e.h.server.createFails = serverError(422, 'invalid', { reason: 'report_version_unsupported' })
    expect(await e.h.service.submit(s, AT, undefined, handOver(e))).toMatchObject({ kind: 'refused', code: 'upgrade_required', photosKept: 2 })
    expect(await e.h.user.listMyPhotos({ limit: 10 })).toEqual([])
    expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(s) })
    expect((await e.h.service.openDraft(PLACE, '2026-12-08')).photosOf).toBe(ID)
  })

  it('AU-REPORTS-62 (d) the report refused for good: the draft is put back with every photo it had at Save, none queued, every file kept [REQ-22][REQ-08]', async () => {
    const e = await setup()
    const s = await keptWithPhotos(e, 1)
    // a second photo added since the draft was last kept: the sheet hands Save the draft with both
    const added = newReportId(NOW, rand)
    await e.files.write(`${added}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 9])]))
    const atSave: DraftState = { ...s, photos: [...s.photos!, { ...s.photos![0]!, id: added, file: `${added}.jpg` }] }
    e.h.server.createFails = serverError(422, 'invalid', { reason: 'move_too_far' })
    expect(await e.h.service.submit(atSave, AT, undefined, handOver(e))).toMatchObject({ kind: 'refused' })
    const back = (await e.h.service.drafts.get(PLACE.id, 'acct-1'))!
    expect(back.id).toBe(ID)
    expect(back.photosOf).toBeUndefined()
    expect(fileNames(back)).toEqual(fileNames(atSave))
    expect(await e.h.user.listMyPhotos({ limit: 10 })).toEqual([])
    expect(await sweep(e)).toEqual({ deleted: 0, left: fileNames(atSave) })
  })
})
