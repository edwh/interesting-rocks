// Add a comment (comments.md section 2 steps 2 to 5, ux.md S-27; CT-COMMENT-02): the way in from the card (signed out, sign-in
// first and on after it; the agreement before the first comment), the form's words in order, the counter (left under 100,
// over and Send disabled when over), 2 to 500 with a letter or digit else "Write a little more.", the public line with the
// credit name, the discard question only when something is typed, and Send saving the comment on the phone and closing onto
// the card at the comment with the saved line. Words and names are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION, type CommentAgreement } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import { reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import { commentKey, commentsFocus, openCommentForm, startAddComment, type CommentPlace } from '~/lib/comments/addComment'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import AddCommentLayer from './AddCommentLayer.vue'

const PLACE: CommentPlace = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  commentsFocus.value = null
})
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}
async function agreed(env: StoreEnv, name = 'Jo Bloggs'): Promise<CommentAgreement> {
  const a = { version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name, account: env.access.accountId()! }
  await env.services.prefs.set(COMMENT_AGREEMENT_PREF, a)
  return a
}
async function open(o: { online?: boolean } = {}) {
  const env = await makeStoreEnv({ comments: true })
  await agreed(env)
  if (o.online === false) useConnectivityStore().online = false
  const w = mount(AddCommentLayer, { props: { placeId: PLACE.id, place: PLACE }, global: env.global, attachTo: document.body })
  wrappers.push(w)
  await settle()
  return { env, w }
}
const field = (w: VueWrapper) => w.get('[data-testid=comment-add-text]')

describe('Add a comment (CT-COMMENT-02)', () => {
  it('CT-COMMENT-02 the form in order: title, the place, the field with its label and placeholder, the hint, the public line with the credit name, Send [REQ-22][REQ-13]', async () => {
    const { w } = await open()
    expect(w.get('[data-testid=layer-comment-add]').text()).toContain(t('comment_add.title'))
    const order = ['comment-add-about', 'comment-add-label', 'comment-add-text', 'comment-add-hint', 'comment-add-public', 'comment-add-send']
    const ids = w.findAll('[data-testid^=comment-add-]').map((e) => e.attributes('data-testid')).filter((id) => order.includes(id!))
    expect(ids).toEqual(order)
    expect(w.get('[data-testid=comment-add-about]').text()).toBe(t('comment_add.about', { place: PLACE.name }))
    expect(w.get('[data-testid=comment-add-label]').text()).toBe(t('comment_add.label'))
    expect(field(w).attributes('placeholder')).toBe(t('comment_add.placeholder'))
    expect(field(w).element.tagName).toBe('TEXTAREA')
    expect(w.get('[data-testid=comment-add-hint]').text()).toBe(t('comment_add.hint'))
    expect(w.get('[data-testid=comment-add-public]').text()).toBe(t('comment_add.public', { name: 'Jo Bloggs' }))
    expect(w.get('[data-testid=comment-add-send]').text()).toBe(t('comment_add.send'))
    // no counter while more than 99 are left
    expect(w.find('[data-testid=comment-add-counter]').exists()).toBe(false)
  })

  it('CT-COMMENT-02 the counter shows what is left under 100 and how many too many over 500, and Send is then disabled [REQ-22]', async () => {
    const { w } = await open()
    await field(w).setValue('a'.repeat(400))
    expect(w.find('[data-testid=comment-add-counter]').exists()).toBe(false)
    await field(w).setValue(`  ${'a'.repeat(402)}  `)
    expect(w.get('[data-testid=comment-add-counter]').text()).toBe(t('comment_add.left', { n: 98 }))
    await field(w).setValue('a'.repeat(500))
    expect(w.get('[data-testid=comment-add-counter]').text()).toBe(t('comment_add.left', { n: 0 }))
    expect(w.get('[data-testid=comment-add-send]').attributes('disabled')).toBeUndefined()
    await field(w).setValue('a'.repeat(507))
    expect(w.get('[data-testid=comment-add-counter]').text()).toBe(t('comment_add.over', { n: 7 }))
    expect(w.get('[data-testid=comment-add-send]').attributes('disabled')).toBeDefined()
  })

  it('CT-COMMENT-02 under 2 characters, or no letter or digit, is "Write a little more." and nothing is saved; a character the server refuses says why [REQ-22]', async () => {
    const { env, w } = await open()
    for (const short of ['a', '   b  ', '?!', '…  ']) {
      await field(w).setValue(short)
      await w.get('[data-testid=comment-add-send]').trigger('click')
      await settle()
      expect(w.get('[data-testid=comment-add-short]').text(), short).toBe(t('comment_add.short'))
    }
    await field(w).setValue('Ten lines\n\n\n\n\n\n\n\n\nis too many')
    await w.get('[data-testid=comment-add-send]').trigger('click')
    await settle()
    expect(w.get('[data-testid=comment-add-error]').text()).toBe(t('comment_add.err.invalid', { reason: reasonWords('too_many_lines') }))
    expect(await env.access.comments!.mine()).toEqual([])
    expect(w.emitted('close')).toBeUndefined()
  })

  it('CT-COMMENT-02 Send saves the comment on the phone under the account, closes, says it is saved and asks the card to show it [REQ-22][REQ-05]', async () => {
    const { env, w } = await open()
    await field(w).setValue('  The gate on the north side is locked;\nuse the stile.  ')
    await w.get('[data-testid=comment-add-send]').trigger('click')
    await settle()
    const rows = await env.access.comments!.mine()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ state: 'queued', placeId: PLACE.id, text: 'The gate on the north side is locked;\nuse the stile.', credit: 'Jo Bloggs', account: 'acct-a@example.com' })
    expect(JSON.parse(rows[0]!.body)).toMatchObject({ place: { id: PLACE.id, layer: PLACE.layer, name: PLACE.name, pos: [54.45123, -2.99871] }, licence: 'CC-BY-SA-4.0', agreement: { version: COMMENT_AGREEMENT_VERSION } })
    expect(w.emitted('close')).toHaveLength(1)
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('comment_add.saved')])
    expect(commentsFocus.value).toEqual({ placeId: PLACE.id, clientId: rows[0]!.clientId })
    expect(env.access.triggers).toContain('enqueue')
  })

  it('CT-COMMENT-02 offline it is saved all the same, with the offline line [REQ-22][REQ-05]', async () => {
    const { env, w } = await open({ online: false })
    await field(w).setValue('Written with no signal.')
    await w.get('[data-testid=comment-add-send]').trigger('click')
    await settle()
    expect(await env.access.comments!.mine()).toHaveLength(1)
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('comment_add.saved_offline')])
  })

  it('CT-COMMENT-02 closing with nothing typed just closes; with something typed it asks, Carry on keeps it, Throw it away closes with nothing kept [REQ-22]', async () => {
    const { env, w } = await open()
    const ui = useUiStore()
    await w.get('[data-testid=layer-back]').trigger('click')
    await settle()
    expect(ui.dialog).toBeNull()
    expect(w.emitted('close')).toHaveLength(1)

    const typed = await open()
    const ui2 = useUiStore()
    expect(ui2).not.toBe(ui)
    await field(typed.w).setValue('Half a thought')
    await typed.w.get('[data-testid=layer-back]').trigger('click')
    await vi.waitFor(() =>
      expect(ui2.dialog).toMatchObject({ title: t('comment_add.discard_title'), body: t('comment_add.discard_body'), confirmLabel: t('comment_add.discard_drop'), cancelLabel: t('comment_add.discard_back') }),
    )
    ui2.answerDialog('cancel')
    await settle()
    expect(typed.w.emitted('close')).toBeUndefined()
    expect((field(typed.w).element as HTMLTextAreaElement).value).toBe('Half a thought')
    await typed.w.get('[data-testid=layer-back]').trigger('click')
    await vi.waitFor(() => expect(ui2.dialog).not.toBeNull())
    ui2.answerDialog('confirm')
    await settle()
    expect(typed.w.emitted('close')).toHaveLength(1)
    expect(await typed.env.access.comments!.mine()).toEqual([])
    expect(await env.access.comments!.mine()).toEqual([])
  })

  it('CT-COMMENT-02 the Back button asks the same question only while something is typed (the layer\'s guard) [REQ-22]', async () => {
    const { w } = await open()
    const ui = useUiStore()
    openCommentForm(ui, PLACE)
    expect(ui.topGuarded()).toBe(false)
    await field(w).setValue('x')
    expect(ui.topGuarded()).toBe(true)
    await field(w).setValue('')
    expect(ui.topGuarded()).toBe(false)
  })
})

describe('the way in to Add a comment (CT-COMMENT-02, comments.md 2.2 and 2.3)', () => {
  it('CT-COMMENT-02 agreed: the form opens over the card at once [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true })
    await agreed(env)
    const ui = useUiStore()
    expect(await startAddComment({ ui, access: env.access, prefs: env.services.prefs }, PLACE)).toBe('open')
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.COMMENT, key: commentKey(PLACE.id), props: { placeId: PLACE.id, place: PLACE } })
  })

  it('CT-COMMENT-02 signed out: told, taken to sign-in, and on to the agreement and the form once signed in; back without signing in makes nothing [REQ-22][REQ-09]', async () => {
    const env = await makeStoreEnv({ comments: true, signedIn: false })
    const ui = useUiStore()
    env.access.signInResult = false
    expect(await startAddComment({ ui, access: env.access, prefs: env.services.prefs }, PLACE)).toBe('signed_out')
    expect(ui.toasts.map((x) => x.text)).toEqual([t('comment_add.signin_needed')])
    expect(env.access.signInRequests).toEqual(['comment'])
    expect(ui.layers).toEqual([])

    env.access.signInResult = true
    const going = startAddComment({ ui, access: env.access, prefs: env.services.prefs }, PLACE)
    // first comment: the agreement comes first
    await vi.waitFor(() => expect(ui.has(LAYER.AGREE, commentKey(PLACE.id))).toBe(true))
    const entry = ui.layers.find((l) => l.kind === LAYER.AGREE)!
    expect(entry.props).toMatchObject({ topic: 'comments' })
    ;(entry.props.onAnswer as (a: CommentAgreement | null) => void)({ version: COMMENT_AGREEMENT_VERSION, atMs: 1, name: 'Jo Bloggs', account: 'acct-a@example.com' })
    ui.closeLayer(LAYER.AGREE, commentKey(PLACE.id))
    expect(await going).toBe('open')
    expect(ui.has(LAYER.COMMENT, commentKey(PLACE.id))).toBe(true)
    // The sign-in screen is a page of its own and closed the place's card: it is open again under the form, so that Send
    // lands on the place with the new comment, not on the map (seen in the release check of 0.6.0, 10 December 2026).
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.CARD, LAYER.COMMENT])
    expect(ui.layers[0]).toMatchObject({ kind: LAYER.CARD, key: PLACE.id, props: { placeId: PLACE.id } })
  })

  it('CT-COMMENT-02 with the place\'s card already open, as it is when the person was signed in, no second card is opened [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true })
    await agreed(env)
    const ui = useUiStore()
    ui.openLayer(LAYER.CARD, { key: PLACE.id, props: { placeId: PLACE.id } })
    expect(await startAddComment({ ui, access: env.access, prefs: env.services.prefs }, PLACE)).toBe('open')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.CARD, LAYER.COMMENT])
  })

  it('CT-COMMENT-02 "Not now" on the agreement opens no form; a copy with no server address does nothing [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true })
    const ui = useUiStore()
    const going = startAddComment({ ui, access: env.access, prefs: env.services.prefs }, PLACE)
    await vi.waitFor(() => expect(ui.has(LAYER.AGREE)).toBe(true))
    ;(ui.layers.find((l) => l.kind === LAYER.AGREE)!.props.onAnswer as (a: null) => void)(null)
    expect(await going).toBe('not_agreed')
    expect(ui.has(LAYER.COMMENT)).toBe(false)
    const none = await makeStoreEnv({ comments: true, configured: false })
    expect(await startAddComment({ ui: useUiStore(), access: none.access, prefs: none.services.prefs }, PLACE)).toBe('noserver')
  })
})
