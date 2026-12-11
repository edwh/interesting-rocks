// Save report on Log a visit with photos (review 4, A1), the screen's part: the photos the sheet holds at Save are handed over
// with the report; those that cannot be queued (photos switched off, the agreement not given, a refusal) stay in a kept draft of
// the place and the snackbar says so (log.photos_kept); a report the server refuses for good puts the draft back with every
// photo the sheet held, those added since it was last kept too; photo ids take the corrected clock. The service's part, and the
// app stopped mid-send, are in lib/reports/savePhotos.test.ts. Positions are synthetic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION, type PhotoAgreement } from '@rocks/core/photos'
import type { CaptureResult } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { makeTestJpeg } from '@rocks/core/photos/jpeg.testkit'
import LogVisitLayer from '~/components/report/LogVisitLayer.vue'
import { serverError } from '~/lib/account/fake'
import { DraftStore, draftPhotoFiles } from '~/lib/reports/drafts'
import { NOW } from '~/lib/reports/testkit'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useUiStore } from '~/stores/ui'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }
const ME = 'acct-a@example.com'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const photo = (): CaptureResult => ({
  ok: true,
  photo: { data: new Blob([makeTestJpeg({ width: 2048, height: 1536 }) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), width: 2048, height: 1536, filePos: null },
})
const agreement = (env: StoreEnv): PhotoAgreement => ({ version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name: 'Jo Bloggs', account: ME })

async function setUp(): Promise<StoreEnv> {
  const env = await makeStoreEnv({ photos: true })
  await env.services.prefs.set(AGREEMENT_PREF, agreement(env))
  return env
}
async function showLog(env: StoreEnv): Promise<VueWrapper> {
  const w = mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid="log-form"]').exists()).toBe(true))
  await flushPromises()
  return w
}
/** A visit log not looked at, with a note and two photos taken in the sheet. */
async function withTwoPhotos(env: StoreEnv, w: VueWrapper): Promise<string[]> {
  await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
  await w.get('[data-testid="log-note"]').setValue('Photos from the lane.')
  env.fakes.capture.next(photo()).next(photo())
  for (const b of ['take', 'choose']) {
    await w.get(`[data-testid="log-photo-${b}"]`).trigger('click')
    await flushPromises()
  }
  await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(2))
  return w.findAll('[data-testid="log-photo"]').map((x) => x.attributes('data-id')!)
}
async function save(w: VueWrapper): Promise<void> {
  await w.get('[data-testid="log-send"]').trigger('click')
  await flushPromises()
}
const files = (ids: string[]): string[] => ids.map((i) => `${i}.jpg`).sort()
async function sweep(env: StoreEnv): Promise<number> {
  return env.access.photos!.sweepFiles(await draftPhotoFiles(env.user))
}

describe('Save report keeps the photos it cannot send (review 4, A1)', () => {
  it('CT-PHOTO-09 (b) photos switched off before Save: the report goes, the photos stay in a kept draft of the place, and the snackbar says so [REQ-22][REQ-08]', async () => {
    const env = await setUp()
    const w = await showLog(env)
    const ids = await withTwoPhotos(env, w)
    env.access.photosOn.value = false
    await flushPromises()
    await save(w)
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toHaveLength(1)
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('log.photos_kept'))
    expect(await env.user.listMyPhotos({ limit: 10 })).toEqual([])
    const kept = (await new DraftStore(env.user).get(PLACE.id, ME))!
    expect(kept.photosOf).toBe(env.server.createCalls[0])
    expect(kept.photos!.map((p) => p.id)).toEqual(ids)
    expect(await sweep(env)).toBe(0)
    expect(env.fakes.photoFiles.names()).toEqual(files(ids))
  })

  it('CT-PHOTO-09 (c) the agreement no longer this account\'s at Save: it is asked; "Not now" keeps the photos in the draft with the words, "I agree" sends them [REQ-22][REQ-08][REQ-14]', async () => {
    for (const answer of ['later', 'agree'] as const) {
      const env = await setUp()
      const w = await showLog(env)
      const ids = await withTwoPhotos(env, w)
      // someone else agreed on this phone since (or the rules changed): this account's agreement is gone
      await env.services.prefs.set(AGREEMENT_PREF, { ...agreement(env), name: 'Ann Example', account: 'acct-someone-else' })
      const ui = useUiStore()
      void save(w)
      await vi.waitFor(() => expect(ui.has(LAYER.AGREE, PLACE.id)).toBe(true))
      const entry = ui.layers.find((l) => l.kind === LAYER.AGREE)!
      ;(entry.props!.onAnswer as (a: PhotoAgreement | null) => void)(answer === 'agree' ? { ...agreement(env), name: 'Jo B.' } : null)
      ui.closeLayer(LAYER.AGREE, PLACE.id)
      await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
      expect(env.server.createCalls).toHaveLength(1)
      const rows = await env.user.listMyPhotos({ limit: 10 })
      if (answer === 'later') {
        expect(rows).toEqual([])
        expect(ui.toasts.map((x) => x.text)).toContain(t('log.photos_kept'))
        expect((await new DraftStore(env.user).get(PLACE.id, ME))!.photos!.map((p) => p.id)).toEqual(ids)
      } else {
        expect(rows.map((r) => r.clientId).sort()).toEqual([...ids].sort())
        expect(ui.toasts.map((x) => x.text)).not.toContain(t('log.photos_kept'))
        expect(await new DraftStore(env.user).get(PLACE.id, ME)).toBeNull()
      }
      expect(await sweep(env)).toBe(0)
      expect(env.fakes.photoFiles.names()).toEqual(files(ids))
    }
  })

  it('CT-PHOTO-09 (d) the report refused for good: the draft is kept with both photos added in this sheet, so "Keep for later" loses none [REQ-22][REQ-08]', async () => {
    const env = await setUp()
    const w = await showLog(env)
    const ids = await withTwoPhotos(env, w)
    env.server.createFails = serverError(422, 'invalid', { reason: 'move_too_far' })
    await save(w)
    await vi.waitFor(() => expect(w.find('[data-testid="log-error"]').exists()).toBe(true))
    expect(w.emitted('close')).toBeUndefined()
    const kept = (await new DraftStore(env.user).get(PLACE.id, ME))!
    expect(kept.photosOf).toBeUndefined()
    expect(kept.photos!.map((p) => p.id)).toEqual(ids)
    expect(await env.user.listMyPhotos({ limit: 10 })).toEqual([])
    expect(await sweep(env)).toBe(0)
    expect(env.fakes.photoFiles.names()).toEqual(files(ids))
  })

  it('CT-PHOTO-10 (c) a photo\'s id takes the clock corrected by the server\'s offset, as the report\'s does [REQ-22][REQ-08]', async () => {
    const env = await setUp()
    const skewMs = 400 * 86_400_000
    env.fakes.clock.advance(-skewMs)
    await env.user.setSync('marks.skewMs', String(skewMs))
    await env.services.prefs.set(AGREEMENT_PREF, agreement(env))
    const w = await showLog(env)
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    env.fakes.capture.next(photo())
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(1))
    const id = w.get('[data-testid="log-photo"]').attributes('data-id')!
    expect(Math.abs(parseInt(id.slice(0, 8) + id.slice(9, 13), 16) - NOW)).toBeLessThan(5000)
  })
})
