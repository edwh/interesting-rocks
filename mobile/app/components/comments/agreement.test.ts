// The agreement for comments (comments.md sections 2.3 and 5, decision I-49; ux.md S-27 "The agreement for comments"): the
// photo agreement's layer with the comment_agree.* words; the name field prefilled from the photo agreement or empty and
// required; "I agree" records ir.comments.agreement (version, time, name) and writes the name into the photo agreement too;
// "Not now" makes nothing; a raised version asks again, headed by comment_agree.changed. The photo agreement prefills from
// this one and writes both (CT-COMMENT-01). Names are made up.
import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION, type CommentAgreement } from '@rocks/core/comments'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION, type PhotoAgreement as PhotoRecord } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import PhotoAgreeLayer from '~/components/photos/PhotoAgreeLayer.vue'
import PhotoAgreement from '~/components/photos/PhotoAgreement.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)
/** The account signed in (the store test kit names it by the fake's address): every agreement here is its own. */
const ME = 'acct-a@example.com'
const KEYS = ['check', 'licence', 'means', 'remove', 'promise_head', 'promise_own', 'promise_people', 'promise_rules', 'name_label', 'name_hint', 'agree', 'later'] as const

async function layer(o: { photo?: PhotoRecord; comment?: unknown } = {}) {
  const env = await makeStoreEnv({ comments: true })
  if (o.photo !== undefined) await env.services.prefs.set(AGREEMENT_PREF, o.photo)
  if (o.comment !== undefined) await env.services.prefs.set(COMMENT_AGREEMENT_PREF, o.comment)
  const answers: (CommentAgreement | null)[] = []
  const w = keep(mount(PhotoAgreeLayer, { props: { topic: 'comments', onAnswer: (a: CommentAgreement | null) => void answers.push(a) }, global: env.global }))
  await flushPromises()
  return { env, w, answers }
}
const nameOf = (w: VueWrapper) => (w.get('[data-testid="comment-agree-name"]').element as HTMLInputElement).value

describe('the agreement for comments (CT-COMMENT-01)', () => {
  it('CT-COMMENT-01 shows every comment_agree word with the rules and the deed; an empty name is refused with the photo rule words [REQ-22][REQ-13]', async () => {
    const env = await makeStoreEnv({ comments: true })
    const w = keep(mount(PhotoAgreement, { props: { topic: 'comments', rulesUrl: 'https://rocks.example.org/rules' }, global: env.global }))
    for (const k of KEYS) expect(w.text()).toContain(t(`comment_agree.${k}`))
    expect(w.text()).not.toContain(t('photo_agree.check'))
    expect(w.get('[data-testid="comment-agree-rules"]').text()).toBe(t('comment_agree.rules_link'))
    expect(w.get('[data-testid="comment-agree-rules"]').attributes('href')).toBe('https://rocks.example.org/rules')
    expect(w.get('[data-testid="comment-agree-licence"]').text()).toBe(t('comment_agree.licence_link'))
    expect(w.get('[data-testid="comment-agree-licence"]').attributes('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/')
    expect(w.find('[data-testid="comment-agree-changed"]').exists()).toBe(false)
    await w.get('[data-testid="comment-agree-yes"]').trigger('click')
    expect(w.get('[data-testid="comment-agree-name-bad"]').text()).toBe(t('photo_agree.name_bad'))
    expect(w.emitted('agree')).toBeUndefined()
  })

  it('CT-COMMENT-01 with no photo agreement the name is empty and asked; "I agree" records version, time and name and answers with it [REQ-22]', async () => {
    const { env, w, answers } = await layer()
    expect(w.text()).toContain(t('comment_agree.title'))
    expect(nameOf(w)).toBe('')
    await w.get('[data-testid="comment-agree-name"]').setValue('  Jo Bloggs ')
    await w.get('[data-testid="comment-agree-yes"]').trigger('click')
    await flushPromises()
    const want = { version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Jo Bloggs', account: ME }
    expect(await env.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual(want)
    // no photo agreement: none is made
    expect(await env.services.prefs.get(AGREEMENT_PREF, null)).toBeNull()
    expect(answers).toEqual([want])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-COMMENT-01 a person who sends photos sees their name already there; agreeing with a new one writes it into the photo agreement too [REQ-22][REQ-13]', async () => {
    const photo = { version: PHOTO_AGREEMENT_VERSION, atMs: 1000, name: 'Ada L.', account: ME }
    const { env, w, answers } = await layer({ photo })
    expect(nameOf(w)).toBe('Ada L.')
    await w.get('[data-testid="comment-agree-name"]').setValue('Ada Lovelace')
    await w.get('[data-testid="comment-agree-yes"]').trigger('click')
    await flushPromises()
    expect(answers).toEqual([{ version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Ada Lovelace', account: ME }])
    expect(await env.services.prefs.get(AGREEMENT_PREF, null)).toEqual({ ...photo, name: 'Ada Lovelace' })
  })

  it('CT-COMMENT-01 "Not now" and Back make nothing and answer null, once [REQ-22]', async () => {
    const { env, w, answers } = await layer()
    await w.get('[data-testid="comment-agree-later"]').trigger('click')
    expect(answers).toEqual([null])
    expect(w.emitted('close')).toHaveLength(1)
    expect(await env.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toBeNull()
    const back = await layer()
    back.w.unmount()
    wrappers = wrappers.filter((x) => x !== back.w)
    expect(back.answers).toEqual([null])
    expect(await back.env.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toBeNull()
  })

  it('CT-COMMENT-01 a raised version asks again, headed by comment_agree.changed, with the name kept [REQ-22]', async () => {
    const { w } = await layer({ comment: { version: COMMENT_AGREEMENT_VERSION - 1, atMs: 1000, name: 'Jo Bloggs', account: ME } })
    expect(w.get('[data-testid="comment-agree-changed"]').text()).toBe(t('comment_agree.changed'))
    expect(nameOf(w)).toBe('Jo Bloggs')
  })

  it('CT-COMMENT-01 the photo agreement prefills from the comment agreement, and its "I agree" writes the one name into both [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true, comments: true })
    const comment = { version: COMMENT_AGREEMENT_VERSION, atMs: 1000, name: 'Jo Bloggs', account: ME }
    await env.services.prefs.set(COMMENT_AGREEMENT_PREF, comment)
    const answers: (PhotoRecord | null)[] = []
    const w = keep(mount(PhotoAgreeLayer, { props: { onAnswer: (a: PhotoRecord | null) => void answers.push(a) }, global: env.global }))
    await flushPromises()
    expect((w.get('[data-testid="photo-agree-name"]').element as HTMLInputElement).value).toBe('Jo Bloggs')
    // the photo agreement was never given: its "rules changed" line is not shown
    expect(w.find('[data-testid="photo-agree-changed"]').exists()).toBe(false)
    await w.get('[data-testid="photo-agree-name"]').setValue('Jo B.')
    await w.get('[data-testid="photo-agree-yes"]').trigger('click')
    await flushPromises()
    expect(answers).toEqual([{ version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Jo B.', account: ME }])
    expect(await env.services.prefs.get(COMMENT_AGREEMENT_PREF, null)).toEqual({ ...comment, name: 'Jo B.' })
  })
})
