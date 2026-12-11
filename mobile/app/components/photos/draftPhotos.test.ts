// A visit log put aside with "Keep for later" keeps its photos (left open by build step 8, done in step 9): each photo is
// written to the app's photo files when it is added and named in the draft, read back when the draft opens again, deleted when
// the draft is discarded, and handed to the photo outbox on Save report; the start-up sweep of files leaves a kept draft's
// photos alone (CT-PHOTO-07). Positions are synthetic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION } from '@rocks/core/photos'
import type { CaptureResult } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { makeTestJpeg } from '@rocks/core/photos/jpeg.testkit'
import LogVisitLayer from '~/components/report/LogVisitLayer.vue'
import { draftKey, draftPhotoFiles } from '~/lib/reports/drafts'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useUiStore } from '~/stores/ui'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const photo = (): CaptureResult => ({
  ok: true,
  photo: { data: new Blob([makeTestJpeg({ width: 2048, height: 1536 }) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), width: 2048, height: 1536, filePos: null },
})

async function setUp(): Promise<StoreEnv> {
  const env = await makeStoreEnv({ photos: true })
  await env.services.prefs.set(AGREEMENT_PREF, { version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name: 'Jo Bloggs', account: env.access.accountId() })
  return env
}
async function showLog(env: StoreEnv): Promise<VueWrapper> {
  const w = mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid="log-form"]').exists()).toBe(true))
  await flushPromises()
  return w
}
async function addTwo(env: StoreEnv, w: VueWrapper): Promise<string[]> {
  await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
  await w.get('[data-testid="log-note"]').setValue('Photos from the lane.')
  env.fakes.capture.next(photo()).next({ ok: true, photo: { ...(photo() as { photo: object }).photo, filePos: { lat: 54.4, lon: -3.0 } } as never })
  for (const b of ['take', 'choose']) {
    await w.get(`[data-testid="log-photo-${b}"]`).trigger('click')
    await flushPromises()
  }
  await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(2))
  return w.findAll('[data-testid="log-photo"]').map((x) => x.attributes('data-id')!)
}
async function closeAnswering(w: VueWrapper, answer: 'confirm' | 'third'): Promise<void> {
  await w.get('[data-testid="layer-back"]').trigger('click')
  const ui = useUiStore()
  await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('log.discard_title')))
  ui.answerDialog(answer)
  await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
  await flushPromises()
}
async function draftOf(env: StoreEnv): Promise<{ photos?: { id: string; file: string; send: boolean }[] } | null> {
  const text = await env.user.getSetting(draftKey(PLACE.id, env.access.accountId()!))
  return text ? JSON.parse(text) : null
}

describe('a visit log kept for later keeps its photos (CT-PHOTO-07)', () => {
  it('CT-PHOTO-07 "Keep for later" keeps the photos on the phone, named in the draft; opened again, they are back with their switches [REQ-22]', async () => {
    const env = await setUp()
    const w = await showLog(env)
    const ids = await addTwo(env, w)
    await w.findAll('[data-testid="log-photo-send"]')[0]?.setValue(false)
    await closeAnswering(w, 'confirm')
    expect(env.fakes.photoFiles.names()).toEqual(ids.map((i) => `${i}.jpg`).sort())
    expect((await draftOf(env))?.photos?.map((p) => [p.id, p.file])).toEqual(ids.map((i) => [i, `${i}.jpg`]))
    expect(await env.user.listMyPhotos({ limit: 10 })).toEqual([])
    // the start-up sweep leaves them: a kept draft names them
    expect(await env.access.photos!.sweepFiles(await draftPhotoFiles(env.user))).toBe(0)
    expect(env.fakes.photoFiles.names()).toHaveLength(2)

    const again = await showLog(env)
    await vi.waitFor(() => expect(again.findAll('[data-testid="log-photo"]').map((x) => x.attributes('data-id'))).toEqual(ids))
    expect(again.findAll('[data-testid="log-photo-pos"]').map((x) => x.text())).toEqual([t('photo.pos.none'), t('photo.pos.off')])
    // Save report: the report, then the same two photos from the same files
    await again.get('[data-testid="log-send"]').trigger('click')
    await flushPromises()
    expect(again.find('[data-testid="log-error"]').exists() ? again.get('[data-testid="log-error"]').text() : null).toBeNull()
    await vi.waitFor(() => expect(again.emitted('close')).toHaveLength(1))
    const rows = await env.user.listMyPhotos({ limit: 10 })
    expect(rows.map((r) => r.clientId).sort()).toEqual([...ids].sort())
    expect(rows.every((r) => r.file === `${r.clientId}.jpg`)).toBe(true)
    expect(env.fakes.photoFiles.names()).toEqual(ids.map((i) => `${i}.jpg`).sort())
    expect(await draftOf(env)).toBeNull()
  })

  it('CT-PHOTO-07 a photo removed from the draft goes from the phone at once; "Discard" deletes the rest with the draft [REQ-22]', async () => {
    const env = await setUp()
    const w = await showLog(env)
    const ids = await addTwo(env, w)
    await w.findAll('[data-testid="log-photo-remove"]')[0]!.trigger('click')
    await flushPromises()
    expect(env.fakes.photoFiles.names()).toEqual([`${ids[1]}.jpg`])
    await closeAnswering(w, 'third')
    expect(env.fakes.photoFiles.names()).toEqual([])
    expect(await draftOf(env)).toBeNull()
  })

  it('CT-PHOTO-07 a draft with only photos is kept as a draft too, and asks before closing [REQ-22]', async () => {
    const env = await setUp()
    const w = await showLog(env)
    env.fakes.capture.next(photo())
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(1))
    await closeAnswering(w, 'confirm')
    expect((await draftOf(env))?.photos).toHaveLength(1)
  })
})
