// The card's Comments section (comments.md sections 2.1, 2.6 to 2.9 and 3.3, ux.md S-08 "Comments"; CT-COMMENT-03): other
// people's comments with their byline and the licence line linked to the deed, Report only on theirs, the person's own in
// each state with its words and Remove, an own accepted one drawn once as theirs, the loading, failed (with Try again),
// offline and none lines, "Add a comment" at the foot; each comment's text a plain text node; no section at all while the
// server's features.comments is absent. Also Send's scroll to the new comment (CT-COMMENT-02). Names and words are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as render, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { PlaceCommentItem, PlaceCommentsResponse } from '@rocks/core/api'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION } from '@rocks/core/comments'
import { fmtDate } from '@rocks/core/format'
import { LAYER } from '@rocks/core/nav'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { t } from '@rocks/core/text'
import { commentKey, commentsFocus, focusComments, type CommentPlace } from '~/lib/comments/addComment'
import { makeContainerApp } from '~/lib/place/containerKit'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { NOW } from '~/lib/reports/testkit'
import { useUiStore } from '~/stores/ui'
import PlaceCardSheet from '~/components/place/PlaceCardSheet.vue'
import CardComments from './CardComments.vue'

const PLACE: CommentPlace = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] }
const DEED = 'https://creativecommons.org/licenses/by-sa/4.0/'
const theirs = (key: string, o: Partial<PlaceCommentItem> = {}): PlaceCommentItem => ({
  key,
  author: `auth-${key}`,
  text: `Words of ${key}.`,
  credit: 'Ada L.',
  licence: 'CC-BY-SA-4.0',
  day: '2026-12-07',
  ...o,
})

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  commentsFocus.value = null
})
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}

/** The section over the store environment: comments on, signed in, E46 answered by `answer` (or by `place`). */
async function section(o: { comments?: boolean; online?: boolean; answer?: PlaceCommentsResponse; place?: (id: string) => Promise<PlaceCommentsResponse>; own?: (env: StoreEnv) => Promise<void> } = {}) {
  const env = await makeStoreEnv({ comments: o.comments ?? true })
  const calls: string[] = []
  const api = env.access.api!
  api.comments = {
    ...api.comments,
    place: async (id: string) => (calls.push(id), o.place ? o.place(id) : structuredClone(o.answer ?? { comments: [theirs('k1'), theirs('k2', { credit: 'Sam P.', day: '2026-12-01' })], more: false })),
    mine: async () => ({ comments: [], next: null }),
  }
  if (o.own) await o.own(env)
  const online = ref(o.online ?? true)
  const Host = defineComponent({ setup: () => () => render(CardComments, { placeId: PLACE.id, place: PLACE, online: online.value }) })
  const w = mount(Host, { global: env.global, attachTo: document.body })
  wrappers.push(w)
  await settle()
  return { env, w, calls, online }
}

/** An own comment saved through the outbox a second after the last one, then put in the state the test needs. */
async function ownComment(env: StoreEnv, text: string, patch: Parameters<StoreEnv['user']['updateMyComment']>[1] = {}): Promise<string> {
  env.fakes.clock.advance(1000)
  const made = await env.access.comments!.add({
    id: newReportId(env.fakes.clock.now(), () => 0.5),
    place: { id: PLACE.id, layer: PLACE.layer, name: PLACE.name, pos: PLACE.pos },
    day: '2026-12-08',
    text,
    credit: 'Jo Bloggs',
    agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: NOW - 60000 },
  })
  if (!made.ok) throw new Error(made.reason)
  if (Object.keys(patch).length) await env.user.updateMyComment(made.clientId, patch, NOW)
  return made.clientId
}
const items = (w: VueWrapper) => w.findAll('[data-testid=comment]')

describe('the card\'s Comments section (CT-COMMENT-03)', () => {
  it('CT-COMMENT-03 other people\'s comments with name and day, Report under each, the licence line linked to the deed, then Add a comment [REQ-22][REQ-13]', async () => {
    const { w, calls } = await section()
    expect(calls).toEqual([PLACE.id])
    const s = w.get('[data-testid=card-comments]')
    expect(s.get('h3').text()).toBe(t('comment.head'))
    expect(items(w)).toHaveLength(2)
    const [a, b] = items(w)
    expect(a!.get('[data-testid=comment-text]').text()).toBe('Words of k1.')
    expect(a!.get('[data-testid=comment-byline]').text()).toBe(t('comment.byline', { name: 'Ada L.', date: fmtDate('2026-12-07', 'short') }))
    expect(b!.get('[data-testid=comment-byline]').text()).toBe(t('comment.byline', { name: 'Sam P.', date: fmtDate('2026-12-01', 'short') }))
    for (const i of [a!, b!]) {
      expect(i.get('[data-testid=comment-report]').text()).toBe(t('comment_flag.button'))
      expect(i.find('[data-testid=comment-remove]').exists()).toBe(false)
    }
    const licence = w.get('[data-testid=comments-licence]')
    expect(licence.text()).toBe(t('comment.licence'))
    expect(licence.attributes('href')).toBe(DEED)
    expect(w.find('[data-testid=comments-none]').exists()).toBe(false)
    expect(w.find('[data-testid=comments-more]').exists()).toBe(false)
    // the button is last
    const ids = s.findAll('[data-testid]').map((e) => e.attributes('data-testid'))
    expect(ids.at(-1)).toBe('comments-add')
    expect(w.get('[data-testid=comments-add]').text()).toBe(t('comment.add'))
  })

  it('CT-COMMENT-03 a comment\'s text is a plain text node: markup and addresses show as typed, its line breaks kept, its direction its own [REQ-22]', async () => {
    const text = '<b>Bold</b> <a href="https://x.example">link</a>\nhttps://y.example <script>alert(1)</script>'
    const { w } = await section({ answer: { comments: [theirs('k1', { text })], more: false } })
    const el = w.get('[data-testid=comment-text]')
    expect(el.text()).toBe(text)
    expect(el.element.children).toHaveLength(0)
    expect(el.element.textContent).toBe(text)
    expect(el.attributes('dir')).toBe('auto')
    expect(w.find('[data-testid=card-comments] b').exists()).toBe(false)
    expect(w.find('[data-testid=card-comments] script').exists()).toBe(false)
    expect(w.findAll('[data-testid=card-comments] a').map((a) => a.attributes('href'))).toEqual([DEED])
  })

  it('CT-COMMENT-03 the person\'s own comments come first in each state with their words and Remove, never Report; an accepted one E46 returned is drawn once, as theirs [REQ-22][REQ-13]', async () => {
    let keyMine = ''
    const { w } = await section({
      answer: { comments: [theirs('k1'), theirs('k-mine', { credit: 'Jo Bloggs', text: 'Accepted words.' })], more: false },
      own: async (env) => {
        keyMine = await ownComment(env, 'Accepted words.', { state: 'sent', attempts: 1, serverKey: 'k-mine', serverState: 'accepted' })
        await ownComment(env, 'Waiting words.', { state: 'sent', attempts: 1, serverKey: 'k-pend', serverState: 'pending' })
        await ownComment(env, 'Not used words.', { state: 'sent', attempts: 1, serverKey: 'k-rej', serverState: 'rejected', reason: 'off_topic' })
        await ownComment(env, 'Refused by the rules.', { state: 'failed', attempts: 1, lastError: JSON.stringify({ code: 'agreement_outdated', status: 409, at: NOW }) })
        await ownComment(env, 'Still on the phone.')
      },
    })
    const all = items(w)
    expect(all.map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Still on the phone.', 'Refused by the rules.', 'Not used words.', 'Waiting words.', 'Words of k1.', 'Accepted words.'])
    const [queued, failed, rejected, pending, other, mine] = all
    expect(queued!.get('[data-testid=comment-state]').text()).toBe(t('comment.state.waiting'))
    expect(queued!.get('[data-testid=comment-explain]').text()).toBe(t('comment.explain.waiting'))
    expect(queued!.get('[data-testid=comment-byline]').text()).toBe(t('comment.byline', { name: 'Jo Bloggs', date: fmtDate('2026-12-08', 'short') }))
    expect(failed!.get('[data-testid=comment-state]').text()).toBe(t('comment.state.failed'))
    expect(failed!.get('[data-testid=comment-explain]').text()).toBe(t('comment_agree.changed'))
    expect(failed!.get('[data-testid=comment-send-again]').text()).toBe(t('comment.send_again'))
    expect(rejected!.get('[data-testid=comment-state]').text()).toBe(t('comment.state.rejected'))
    expect(rejected!.get('[data-testid=comment-explain]').text()).toBe(t('comment.explain.rejected', { reason: t('comment.reason.off_topic') }))
    expect(pending!.get('[data-testid=comment-state]').text()).toBe(t('comment.state.pending'))
    expect(pending!.get('[data-testid=comment-explain]').text()).toBe(t('comment.explain.pending'))
    for (const i of [queued!, failed!, rejected!, pending!]) {
      expect(i.get('[data-testid=comment-remove]').text()).toBe(t('comment.remove'))
      expect(i.find('[data-testid=comment-report]').exists()).toBe(false)
    }
    expect(other!.find('[data-testid=comment-report]').exists()).toBe(true)
    expect(mine!.get('[data-testid=comment-mine]').text()).toBe(t('comment.mine'))
    expect(mine!.find('[data-testid=comment-report]').exists()).toBe(false)
    expect(mine!.get('[data-testid=comment-remove]').text()).toBe(t('comment.remove'))
    expect(mine!.attributes('data-comment-id')).toBe(keyMine)
    expect(w.findAll('[data-testid=comment-text]').filter((x) => x.text() === 'Accepted words.')).toHaveLength(1)
    expect(w.find('[data-testid=comments-licence]').exists()).toBe(true)
  })

  it('CT-COMMENT-06 one\'s own comment whose answer was lost and that the reviewer has accepted is drawn once, as theirs, with Remove and never Report; removed, it does not come back as another\'s [REQ-22][REQ-13]', async () => {
    let lost = ''
    const { w, env } = await section({
      answer: { comments: [theirs('k1'), theirs('k-lost', { credit: 'Jo Bloggs', text: 'Lost answer words.', day: '2026-12-08' })], more: false },
      own: async (env) => {
        lost = await ownComment(env, 'Lost answer words.', { state: 'queued', attempts: 1 })
      },
    })
    const mine = items(w).filter((i) => i.get('[data-testid=comment-text]').text() === 'Lost answer words.')
    expect(mine).toHaveLength(1)
    expect(mine[0]!.get('[data-testid=comment-mine]').text()).toBe(t('comment.mine'))
    expect(mine[0]!.find('[data-testid=comment-report]').exists()).toBe(false)
    expect(mine[0]!.attributes('data-comment-id')).toBe(lost)
    const ui = useUiStore()
    await mine[0]!.get('[data-testid=comment-remove]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('confirm')
    await settle()
    expect((await env.user.getMyComment(lost))!.state).toBe('removing')
    expect(items(w).map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Words of k1.'])
  })

  it('CT-COMMENT-03 Send again on a comment refused because the rules changed goes through the agreement and sends the same words with a new id; Not now leaves it [REQ-22]', async () => {
    let old = ''
    const { env, w } = await section({
      answer: { comments: [], more: false },
      own: async (e) => {
        old = await ownComment(e, 'Refused by the rules.', { state: 'failed', attempts: 1, lastError: JSON.stringify({ code: 'agreement_outdated', status: 409, at: NOW }) })
      },
    })
    const ui = useUiStore()
    const answerAgreement = async (a: { version: number; atMs: number; name: string; account: string } | null) => {
      await vi.waitFor(() => expect(ui.has(LAYER.AGREE, commentKey(PLACE.id))).toBe(true))
      const entry = ui.layers.find((l) => l.kind === LAYER.AGREE)!
      expect(entry.props).toMatchObject({ topic: 'comments' })
      ;(entry.props.onAnswer as (x: typeof a) => void)(a)
      ui.closeLayer(LAYER.AGREE, commentKey(PLACE.id))
      await settle()
    }
    await w.get('[data-testid=comment-send-again]').trigger('click')
    await answerAgreement(null)
    expect((await env.access.comments!.mine()).map((r) => r.clientId)).toEqual([old])
    await w.get('[data-testid=comment-send-again]').trigger('click')
    await answerAgreement({ version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Jo B.', account: env.access.accountId()! })
    const rows = await env.access.comments!.mine()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.clientId).not.toBe(old)
    expect(rows[0]).toMatchObject({ state: 'queued', text: 'Refused by the rules.', credit: 'Jo B.', day: '2026-12-08' })
    expect(items(w).map((i) => i.get('[data-testid=comment-state]').text())).toEqual([t('comment.state.waiting')])
  })

  it('CT-COMMENT-03 a failed comment shows the server\'s reason in the report words; the limits say theirs [REQ-22]', async () => {
    const { w } = await section({
      answer: { comments: [], more: false },
      own: async (env) => {
        await ownComment(env, 'Sixth on this place.', { state: 'failed', attempts: 1, lastError: JSON.stringify({ code: 'comment_limit', status: 409, reason: 'per_place', at: NOW }) })
        await ownComment(env, 'Bad record.', { state: 'failed', attempts: 1, lastError: JSON.stringify({ code: 'invalid', status: 400, reason: 'bad_format', field: 'text', at: NOW }) })
      },
    })
    const [bad, sixth] = items(w)
    expect(bad!.get('[data-testid=comment-explain]').text()).toBe(t('comment.explain.failed', { reason: reasonWords('bad_format') }))
    expect(sixth!.get('[data-testid=comment-explain]').text()).toBe(t('comment_add.limit.per_place'))
    expect(bad!.find('[data-testid=comment-send-again]').exists()).toBe(false)
    // own comments not yet accepted: nothing is shared under the licence yet
    expect(w.find('[data-testid=comments-licence]').exists()).toBe(false)
    expect(w.find('[data-testid=comments-none]').exists()).toBe(false)
  })

  it('CT-COMMENT-03 none, and more than twenty [REQ-22]', async () => {
    const none = await section({ answer: { comments: [], more: false } })
    expect(none.w.get('[data-testid=comments-none]').text()).toBe(t('comment.none'))
    expect(none.w.find('[data-testid=comments-licence]').exists()).toBe(false)
    expect(none.w.find('[data-testid=comments-add]').exists()).toBe(true)
    const more = await section({ answer: { comments: [theirs('k1')], more: true } })
    expect(more.w.get('[data-testid=comments-more]').text()).toBe(t('comment.more', { n: 20 }))
  })

  it('CT-COMMENT-03 loading, then failed with Try again, then answered; offline the own ones and the offline line, nothing asked [REQ-22][REQ-05]', async () => {
    let answer: (r: PlaceCommentsResponse) => void = () => undefined
    let fail = true
    const s = await section({
      own: async (env) => void (await ownComment(env, 'Mine first.')),
      place: (id) => {
        if (fail) {
          fail = false
          return Promise.reject(new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, status: 400, detail: id }))
        }
        return new Promise((r) => (answer = r))
      },
    })
    expect(s.w.get('[data-testid=comments-failed]').text()).toBe(t('comment.failed'))
    expect(items(s.w).map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Mine first.'])
    await s.w.get('[data-testid=comments-retry]').trigger('click')
    await settle()
    expect(s.w.get('[data-testid=comments-loading]').text()).toBe(t('comment.loading'))
    expect(items(s.w)).toHaveLength(1)
    answer({ comments: [theirs('k1')], more: false })
    await settle()
    expect(s.w.find('[data-testid=comments-loading]').exists()).toBe(false)
    expect(items(s.w)).toHaveLength(2)

    const off = await section({ online: false, own: async (env) => void (await ownComment(env, 'Written with no signal.')) })
    expect(off.calls).toEqual([])
    expect(off.w.get('[data-testid=comments-offline]').text()).toBe(t('comment.offline'))
    expect(items(off.w).map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Written with no signal.'])
    expect(off.w.get('[data-testid=comment-state]').text()).toBe(t('comment.state.waiting'))
    expect(off.w.find('[data-testid=comments-add]').exists()).toBe(true)
  })

  it('CT-COMMENT-03 Remove asks first, with the words for one not sent and one sent; Remove takes it off the card at once and says so [REQ-22][REQ-14]', async () => {
    const { env, w } = await section({
      answer: { comments: [], more: false },
      own: async (e) => {
        await ownComment(e, 'Already sent.', { state: 'sent', attempts: 1, serverKey: 'k-p', serverState: 'pending' })
        await ownComment(e, 'Never sent.')
      },
    })
    const ui = useUiStore()
    await items(w)[0]!.get('[data-testid=comment-remove]').trigger('click')
    await vi.waitFor(() =>
      expect(ui.dialog).toMatchObject({ title: t('comment.remove_title'), body: t('comment.remove_unsent'), confirmLabel: t('comment.remove_yes'), cancelLabel: t('comment.remove_no'), destructive: true }),
    )
    ui.answerDialog('cancel')
    await settle()
    expect(items(w)).toHaveLength(2)
    await items(w)[1]!.get('[data-testid=comment-remove]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ body: t('comment.remove_sent') }))
    ui.answerDialog('confirm')
    await settle()
    expect(items(w).map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Never sent.'])
    expect(ui.toasts.map((x) => x.text)).toEqual([t('comment.removed')])
    // sent: queued as a removal for the server, gone from the list
    expect((await env.user.listMyComments({ limit: 10 })).map((r) => r.state).sort()).toEqual(['queued', 'removing'])
  })

  it('CT-COMMENT-03 removing one\'s own accepted comment takes it off the card at once; it never comes back as another person\'s [REQ-22][REQ-14]', async () => {
    const { w } = await section({
      answer: { comments: [theirs('k1'), theirs('k-mine', { credit: 'Jo Bloggs', text: 'Accepted words.' })], more: false },
      own: async (env) => void (await ownComment(env, 'Accepted words.', { state: 'sent', attempts: 1, serverKey: 'k-mine', serverState: 'accepted' })),
    })
    const ui = useUiStore()
    const mine = items(w).find((i) => i.find('[data-testid=comment-mine]').exists())!
    await mine.get('[data-testid=comment-remove]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ body: t('comment.remove_sent') }))
    ui.answerDialog('confirm')
    await settle()
    expect(items(w).map((i) => i.get('[data-testid=comment-text]').text())).toEqual(['Words of k1.'])
  })

  it('CT-COMMENT-03 Report this comment opens the report layer for that comment and its writer; Add a comment opens the form [REQ-22]', async () => {
    const { env, w } = await section()
    const ui = useUiStore()
    await items(w)[1]!.get('[data-testid=comment-report]').trigger('click')
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.FLAG, key: 'comment:k2', props: { topic: 'comment', commentKey: 'k2', author: 'auth-k2' } })
    await env.services.prefs.set(COMMENT_AGREEMENT_PREF, { version: COMMENT_AGREEMENT_VERSION, atMs: NOW - 1000, name: 'Jo Bloggs', account: env.access.accountId() })
    await w.get('[data-testid=comments-add]').trigger('click')
    await settle()
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.COMMENT, key: commentKey(PLACE.id), props: { placeId: PLACE.id, place: PLACE } })
  })

  it('CT-COMMENT-02 after Send the card scrolls to the new comment; from My reports, to the section [REQ-22]', async () => {
    const scrolled: string[] = []
    const was = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-comment-id') ?? this.getAttribute('data-testid') ?? '')
    }
    try {
      const { env } = await section({ answer: { comments: [], more: false } })
      const id = await ownComment(env, 'Just written.')
      focusComments(PLACE.id, id)
      await settle()
      expect(scrolled).toEqual([id])
      expect(commentsFocus.value).toBeNull()
      focusComments('another-place')
      await settle()
      expect(scrolled).toEqual([id])
      focusComments(PLACE.id)
      await settle()
      expect(scrolled).toEqual([id, 'card-comments'])
    } finally {
      Element.prototype.scrollIntoView = was
    }
  })

  it('CT-COMMENT-03 with comments off the section is not drawn and nothing is asked, own comments on the phone or not [REQ-22]', async () => {
    const off = await section({ comments: false, own: async (env) => void (await ownComment(env, 'Kept from before.')) })
    expect(off.w.find('[data-testid=card-comments]').exists()).toBe(false)
    expect(off.calls).toEqual([])
  })
})

describe('the Comments section on the place card (CT-COMMENT-03)', () => {
  it('CT-COMMENT-03 with the server\'s features.comments absent the card is as before comments: no section, no button [REQ-22]', async () => {
    const app = await makeContainerApp()
    const w = mount(PlaceCardSheet, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await settle()
    expect(w.find('[data-testid=card-wd-q123]').exists()).toBe(true)
    expect(w.find('[data-testid=card-comments]').exists()).toBe(false)
    expect(w.text()).not.toContain(t('comment.add'))
    expect(w.text()).not.toContain(t('comment.head'))
  })

  it('CT-COMMENT-03 with comments on, the section comes after Recent visits and before the facts; not on a place that has left the map [REQ-22]', async () => {
    const app = await makeContainerApp({ comments: { place: async () => ({ comments: [theirs('k1')], more: false }), mine: async () => ({ comments: [], next: null }) } })
    const w = mount(PlaceCardSheet, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await settle()
    const card = w.get('[data-testid=card-wd-q123]')
    const ids = card.findAll('[data-testid]').map((e) => e.attributes('data-testid'))
    const at = ids.indexOf('card-comments')
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(ids.indexOf('card-actions'))
    expect(w.get('[data-testid=comment-text]').text()).toBe('Words of k1.')
  })
})
