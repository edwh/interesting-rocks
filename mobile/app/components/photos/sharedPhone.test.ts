// Two people on one phone (review 4, A2 and P1): an agreement, and the name in it, belong to the account that made it. When a
// second person signs in where the first agreed, the second is shown the rules before their first photo, comment or place, with
// the name field empty, and what they send is credited with their own name. A record kept by 0.6.0 or before has no account and
// is treated the same: everyone is asked once more. Names are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION, type CommentAgreement } from '@rocks/core/comments'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION, type PhotoAgreement } from '@rocks/core/photos'
import { PLACE_AGREEMENT_PREF, PLACE_AGREEMENT_VERSION, type PlaceAgreement } from '@rocks/core/proposals'
import type { CaptureResult } from '@rocks/core/ports'
import { makeTestJpeg } from '@rocks/core/photos/jpeg.testkit'
import LogVisitLayer from '~/components/report/LogVisitLayer.vue'
import { ensureCommentAgreement } from '~/lib/comments/addComment'
import { ensurePlaceAgreement } from '~/lib/places/addPlace'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useUiStore } from '~/stores/ui'
import PhotoAgreeLayer from './PhotoAgreeLayer.vue'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }
/** The first person, who agreed on this phone, and the second, signed in now (the fake names an account by its address). */
const ANN = 'acct-ann@example.com'
const BEA_EMAIL = 'bea@example.com'
const BEA = `acct-${BEA_EMAIL}`

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

const photo = (): CaptureResult => ({
  ok: true,
  photo: { data: new Blob([makeTestJpeg({ width: 2048, height: 1536 }) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), width: 2048, height: 1536, filePos: null },
})

/** A phone where the first person agreed to all three (or, with `account` undefined, a phone updated from 0.6.0), and the second is signed in now. */
async function sharedPhone(o: { account?: string | undefined } = { account: ANN }): Promise<StoreEnv> {
  const env = await makeStoreEnv({ photos: true, comments: true, places: true })
  const acct = 'account' in o ? { account: o.account } : { account: ANN }
  await env.services.prefs.set(AGREEMENT_PREF, { version: PHOTO_AGREEMENT_VERSION, atMs: 1000, name: 'Ann Example', ...acct })
  await env.services.prefs.set(COMMENT_AGREEMENT_PREF, { version: COMMENT_AGREEMENT_VERSION, atMs: 1000, name: 'Ann Example', ...acct })
  await env.services.prefs.set(PLACE_AGREEMENT_PREF, { version: PLACE_AGREEMENT_VERSION, atMs: 1000, ...acct })
  env.access.email.value = BEA_EMAIL
  expect(env.access.accountId()).toBe(BEA)
  return env
}

/** The layers opened, each answered at once with `answer`. */
function answeringUi(answer: unknown) {
  const opened: string[] = []
  return {
    opened,
    ui: {
      openLayer: (kind: string, o: { props?: { onAnswer?: (a: unknown) => void } }) => {
        opened.push(kind)
        o.props?.onAnswer?.(answer)
      },
      toast: () => undefined,
      has: () => false,
    } as never,
  }
}

describe('two people on one phone: the agreements are each account\'s own (review 4, A2 and P1)', () => {
  it('CT-PHOTO-08 the second person\'s first photo asks for the agreement, the name field empty; "I agree" records their account and their name, and the first person\'s name is never theirs [REQ-22][REQ-14]', async () => {
    for (const account of [ANN, undefined]) {
      const env = await sharedPhone({ account })
      const ui = useUiStore()
      const w = keep(mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE }, attachTo: document.body, global: env.global }))
      await vi.waitFor(() => expect(w.find('[data-testid="log-form"]').exists()).toBe(true))
      await flushPromises()
      await w.get('[data-testid="log-outcome-found"]').setValue(true)
      env.fakes.capture.next(photo())
      await w.get('[data-testid="log-photo-take"]').trigger('click')
      // the rules are shown before the camera opens
      await vi.waitFor(() => expect(ui.has(LAYER.AGREE, PLACE.id)).toBe(true))
      expect(env.fakes.capture.calls).toEqual([])
      ui.closeLayer(LAYER.AGREE, PLACE.id)
      // the agreement screen starts with an empty name: nothing of the first person's
      const answers: (PhotoAgreement | null)[] = []
      const a = keep(mount(PhotoAgreeLayer, { props: { onAnswer: (x: PhotoAgreement | null) => void answers.push(x) }, global: env.global }))
      await flushPromises()
      expect((a.get('[data-testid="photo-agree-name"]').element as HTMLInputElement).value).toBe('')
      expect(a.find('[data-testid="photo-agree-changed"]').exists()).toBe(false)
      await a.get('[data-testid="photo-agree-name"]').setValue('Bea Sample')
      await a.get('[data-testid="photo-agree-yes"]').trigger('click')
      await flushPromises()
      expect(answers).toEqual([{ version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Bea Sample', account: BEA }])
      expect(await env.services.prefs.get(AGREEMENT_PREF, null)).toEqual(answers[0])
      // the first person's comment agreement is not theirs to change: it keeps its name
      expect(await env.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toMatchObject({ name: 'Ann Example' })
    }
  })

  it('CT-COMMENT-06 the second person\'s first comment asks for the agreement, with the name field empty [REQ-22][REQ-14]', async () => {
    for (const account of [ANN, undefined]) {
      const env = await sharedPhone({ account })
      const { ui, opened } = answeringUi(null)
      expect(await ensureCommentAgreement({ ui, prefs: env.services.prefs, access: env.access }, PLACE.id)).toBeNull()
      expect(opened).toEqual([LAYER.AGREE])
      const answers: (CommentAgreement | null)[] = []
      const a = keep(mount(PhotoAgreeLayer, { props: { topic: 'comments', onAnswer: (x: CommentAgreement | null) => void answers.push(x) }, global: env.global }))
      await flushPromises()
      expect((a.get('[data-testid="comment-agree-name"]').element as HTMLInputElement).value).toBe('')
      await a.get('[data-testid="comment-agree-name"]').setValue('Bea Sample')
      await a.get('[data-testid="comment-agree-yes"]').trigger('click')
      await flushPromises()
      expect(answers[0]).toMatchObject({ name: 'Bea Sample', account: BEA })
      // now agreed: not asked again, and the agreement used is the second person's
      const again = answeringUi(null)
      expect(await ensureCommentAgreement({ ui: again.ui, prefs: env.services.prefs, access: env.access }, PLACE.id)).toMatchObject({ name: 'Bea Sample', account: BEA })
      expect(again.opened).toEqual([])
    }
  })

  it('CT-PLACE-07 the second person\'s first place asks for the agreement to the rules for places; "I agree" records their account [REQ-23][REQ-14]', async () => {
    for (const account of [ANN, undefined]) {
      const env = await sharedPhone({ account })
      const { ui, opened } = answeringUi(null)
      expect(await ensurePlaceAgreement({ ui, access: env.access, prefs: env.services.prefs })).toBeNull()
      expect(opened).toEqual([LAYER.AGREE])
      const answers: (PlaceAgreement | null)[] = []
      const a = keep(mount(PhotoAgreeLayer, { props: { topic: 'places', onAnswer: (x: PlaceAgreement | null) => void answers.push(x) }, global: env.global }))
      await flushPromises()
      expect(a.find('[data-testid="place-agree-changed"]').exists()).toBe(false)
      await a.get('[data-testid="place-agree-yes"]').trigger('click')
      await flushPromises()
      expect(answers).toEqual([{ version: PLACE_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), account: BEA }])
      expect(await env.services.prefs.get(PLACE_AGREEMENT_PREF, null)).toEqual(answers[0])
    }
  })
})
