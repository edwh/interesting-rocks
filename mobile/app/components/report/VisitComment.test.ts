// The comment in the visit flow (comments.md section 2 steps 2 to 5, ux.md S-27 and S-12a; CT-COMMENT-02): the box beside the
// photos while comments are on, its words, the counter, 2 to 500 with a letter or digit, the agreement before the first one,
// Next saving it on the phone under the account and going on, and leaving with one typed asking first. Words and names are
// made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION, type CommentAgreement } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import { reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import { commentKey } from '~/lib/comments/addComment'
import { openLogVisit } from '~/lib/reports/openLog'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import LogVisitLayer from './LogVisitLayer.vue'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}
async function agreed(env: StoreEnv, name = 'Jo Bloggs'): Promise<void> {
  await env.services.prefs.set(COMMENT_AGREEMENT_PREF, { version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name, account: env.access.accountId()! })
}
async function open(o: { online?: boolean; photos?: boolean; agree?: boolean } = {}) {
  const env = await makeStoreEnv({ comments: true, photos: o.photos ?? false })
  if (o.agree !== false) await agreed(env)
  if (o.online === false) useConnectivityStore().online = false
  const w = mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE, flow: 'visit' }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid=visit-first]').exists()).toBe(true))
  await settle()
  return { env, w }
}
const field = (w: VueWrapper) => w.get('[data-testid=comment-add-text]')
const next = async (w: VueWrapper): Promise<void> => {
  await w.get('[data-testid=visit-next]').trigger('click')
  await settle()
}

describe('the comment in the visit flow (CT-COMMENT-02)', () => {
  it('CT-COMMENT-02 the box with its heading, placeholder, hint and the public line with the credit name, beside the photos when those are on; Skip until something is typed, then Next [REQ-22][REQ-13]', async () => {
    const { w } = await open({ photos: true })
    expect(w.get('[data-testid=visit-done]').text()).toBe(t('visit.done_today'))
    expect(w.find('[data-testid=log-row-photos]').exists()).toBe(true)
    const label = w.get('[data-testid=comment-add-label]')
    expect(label.text()).toBe(t('comment_add.title'))
    expect(label.attributes('for')).toBe(field(w).attributes('id'))
    expect(field(w).attributes('placeholder')).toBe(t('comment_add.placeholder'))
    expect(w.get('[data-testid=comment-add-hint]').text()).toBe(t('comment_add.hint'))
    expect(w.get('[data-testid=comment-add-public]').text()).toBe(t('comment_add.public', { name: 'Jo Bloggs' }))
    expect(w.get('[data-testid=visit-skip]').text()).toBe(t('visit.skip'))
    await field(w).setValue('Half')
    expect(w.find('[data-testid=visit-skip]').exists()).toBe(false)
    expect(w.get('[data-testid=visit-next]').text()).toBe(t('visit.next'))
    // before the first comment there is no name yet, so no line about it: the agreement asks
    const first = await open({ agree: false })
    expect(first.w.find('[data-testid=log-row-photos]').exists()).toBe(false)
    expect(first.w.find('[data-testid=comment-add-public]').exists()).toBe(false)
  })

  it('CT-COMMENT-02 the counter shows what is left under 100 and how many too many over 500, and Next then goes nowhere [REQ-22]', async () => {
    const { env, w } = await open()
    expect(w.find('[data-testid=comment-add-counter]').exists()).toBe(false)
    await field(w).setValue('a'.repeat(402))
    expect(w.get('[data-testid=comment-add-counter]').text()).toBe(t('comment_add.left', { n: 98 }))
    await field(w).setValue('a'.repeat(507))
    expect(w.get('[data-testid=comment-add-counter]').text()).toBe(t('comment_add.over', { n: 7 }))
    await next(w)
    expect(w.find('[data-testid=visit-first]').exists()).toBe(true)
    expect(await env.access.comments!.mine()).toEqual([])
  })

  it('CT-COMMENT-02 under 2 characters, or no letter or digit, asks for a bit more; a line count the server refuses says why; nothing is saved [REQ-22]', async () => {
    const { env, w } = await open()
    for (const short of ['x', '?!', '...']) {
      await field(w).setValue(short)
      await next(w)
      expect(w.get('[data-testid=comment-add-short]').text(), short).toBe(t('comment_add.short'))
    }
    await field(w).setValue(Array.from({ length: 11 }, (_, i) => `line ${i}`).join('\n'))
    await next(w)
    expect(w.get('[data-testid=comment-add-error]').text()).toBe(t('comment_add.err.invalid', { reason: reasonWords('too_many_lines') }))
    await field(w).setValue('Fine now')
    expect(w.find('[data-testid=comment-add-error]').exists()).toBe(false)
    expect(await env.access.comments!.mine()).toEqual([])
  })

  it('CT-COMMENT-02 Next saves it on the phone under the account, goes on, and says it is saved; the visit is sent on its own, with no note asked for as well [REQ-22][REQ-05][REQ-08]', async () => {
    const { env, w } = await open()
    await field(w).setValue('  The gate on the north side is locked;\nuse the stile.  ')
    await next(w)
    const rows = await env.access.comments!.mine()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ state: 'queued', placeId: PLACE.id, text: 'The gate on the north side is locked;\nuse the stile.', credit: 'Jo Bloggs', account: 'acct-a@example.com' })
    expect(JSON.parse(rows[0]!.body)).toMatchObject({ place: { id: PLACE.id, layer: PLACE.layer, name: PLACE.name, pos: [54.45123, -2.99871] }, licence: 'CC-BY-SA-4.0', agreement: { version: COMMENT_AGREEMENT_VERSION } })
    expect(env.access.triggers).toContain('enqueue')
    expect(w.get('[data-testid=visit-comment-saved]').text()).toBe(t('comment_add.saved'))
    expect(w.find('[data-testid=log-form]').exists()).toBe(true)
    expect(w.find('[data-testid=log-row-note]').exists()).toBe(false)
    await w.get('[data-testid=log-skip]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(JSON.parse(env.server.stored.get(env.server.createCalls[0]!)!.text)).not.toHaveProperty('note')
    expect(await env.access.comments!.mine()).toHaveLength(1)
  })

  it('CT-COMMENT-02 offline it is saved all the same, with the offline line [REQ-22][REQ-05]', async () => {
    const { env, w } = await open({ online: false })
    await field(w).setValue('Written with no signal.')
    await next(w)
    expect(await env.access.comments!.mine()).toHaveLength(1)
    expect(w.get('[data-testid=visit-comment-saved]').text()).toBe(t('comment_add.saved_offline'))
  })

  it('CT-COMMENT-02 the first comment asks for the agreement: "Not now" comes back with the text still there and nothing made; "I agree" saves it and goes on [REQ-22]', async () => {
    const { env, w } = await open({ agree: false })
    const ui = useUiStore()
    await field(w).setValue('Best seen from the lane.')
    const answer = (a: CommentAgreement | null): void => {
      const entry = ui.layers.find((l) => l.kind === LAYER.AGREE && l.key === commentKey(PLACE.id))!
      expect(entry.props).toMatchObject({ topic: 'comments' })
      ;(entry.props.onAnswer as (a: CommentAgreement | null) => void)(a)
      ui.closeLayer(LAYER.AGREE, commentKey(PLACE.id))
    }
    await next(w)
    answer(null)
    await settle()
    expect((field(w).element as HTMLTextAreaElement).value).toBe('Best seen from the lane.')
    expect(await env.access.comments!.mine()).toEqual([])
    await next(w)
    answer({ version: COMMENT_AGREEMENT_VERSION, atMs: 1, name: 'Jo Bloggs', account: 'acct-a@example.com' })
    await vi.waitFor(() => expect(w.find('[data-testid=log-form]').exists()).toBe(true))
    expect((await env.access.comments!.mine()).map((r) => r.text)).toEqual(['Best seen from the lane.'])
  })

  it('CT-COMMENT-02 leaving with a comment typed asks: Carry on keeps it, Throw it away sends the visit without it; with nothing typed it just sends the visit [REQ-22][REQ-08]', async () => {
    const { env, w } = await open()
    const ui = useUiStore()
    await field(w).setValue('Half a thought')
    await w.get('[data-testid=layer-back]').trigger('click')
    await vi.waitFor(() =>
      expect(ui.dialog).toMatchObject({ title: t('comment_add.discard_title'), body: t('comment_add.discard_body'), confirmLabel: t('comment_add.discard_drop'), cancelLabel: t('comment_add.discard_back') }),
    )
    ui.answerDialog('cancel')
    await settle()
    expect(w.emitted('close')).toBeUndefined()
    expect((field(w).element as HTMLTextAreaElement).value).toBe('Half a thought')
    await w.get('[data-testid=layer-back]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toHaveLength(1)
    expect(await env.access.comments!.mine()).toEqual([])
  })

  it('CT-COMMENT-02 the Back button asks the same question, and only while something is typed (the layer\'s guard) [REQ-22]', async () => {
    const { env, w } = await open()
    const ui = useUiStore()
    await openLogVisit(ui, { placeId: PLACE.id, place: PLACE, flow: 'visit' }, env.access)
    expect(ui.topGuarded()).toBe(false)
    await field(w).setValue('x')
    expect(ui.topGuarded()).toBe(true)
    void ui.askGuard()
    await settle()
    expect(ui.dialog?.title).toBe(t('comment_add.discard_title'))
    ui.answerDialog('cancel')
    await field(w).setValue('')
    expect(ui.topGuarded()).toBe(false)
  })
})
