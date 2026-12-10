// "Report this comment" (comments.md section 3.4, decision I-50; ux.md S-09 "Report this comment"; CT-COMMENT-04): the photo
// report's layer with the comment_flag.* words: six reasons, an optional note of up to 300 characters, the tick that hides the
// writer's photos and comments on this phone, the rules and the contact line; signed in or not; the comment hidden here at
// once whatever the answer; offline, hidden with the offline line and the report sent when the next card opens online.
// Keys and authors are made up.
import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { CommentFlagRequest } from '@rocks/core/api'
import { ServerError } from '@rocks/core/server'
import { t } from '@rocks/core/text'
import { COMMENT_FLAG_REASONS } from '~/lib/photos/hidden'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import PhotoFlagForm from '~/components/photos/PhotoFlagForm.vue'
import PhotoFlagLayer from '~/components/photos/PhotoFlagLayer.vue'
import CardComments from './CardComments.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

async function openFlag(o: { signedIn?: boolean; online?: boolean; answer?: () => Promise<{ ok: true }> } = {}) {
  const env = await makeStoreEnv({ comments: true, signedIn: o.signedIn ?? true })
  const flags: [string, CommentFlagRequest][] = []
  const places: string[] = []
  const api = env.access.api!
  api.comments = {
    ...api.comments,
    flag: async (key: string, body: CommentFlagRequest) => (flags.push([key, body]), (o.answer ?? (async () => ({ ok: true as const })))()),
    place: async (id: string) => (places.push(id), { comments: [], more: false }),
    mine: async () => ({ comments: [], next: null }),
  }
  if (o.online === false) useConnectivityStore().online = false
  // attached, so the submit button submits the form
  const w = keep(mount(PhotoFlagLayer, { props: { topic: 'comment', commentKey: 'k1', author: 'auth-a', layerKey: 'comment:k1' }, global: env.global, attachTo: document.body }))
  await flushPromises()
  return { env, w, flags, places }
}

describe('Report this comment (CT-COMMENT-04)', () => {
  it('CT-COMMENT-04 the six reasons, the note, the tick for photos and comments, the rules and the contact; Send waits for a reason [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true })
    const w = keep(mount(PhotoFlagForm, { props: { topic: 'comment', contact: 'hello@rocks.example.org', rulesUrl: 'https://rocks.example.org/rules' }, global: env.global, attachTo: document.body }))
    expect(w.text()).toContain(t('comment_flag.why'))
    expect(w.findAll('[data-testid=flag-reason] input[type=radio]').map((r) => (r.element as HTMLInputElement).value)).toEqual([...COMMENT_FLAG_REASONS])
    expect(COMMENT_FLAG_REASONS).toHaveLength(6)
    for (const r of COMMENT_FLAG_REASONS) expect(w.text()).toContain(t(`comment_flag.${r}`))
    expect(w.text()).not.toContain(t('photo_flag.person'))
    expect(w.text()).toContain(t('comment_flag.note_label'))
    expect(w.get('[data-testid=flag-note]').attributes('maxlength')).toBe('300')
    expect(w.get('[data-testid=flag-hide]').text()).toBe(t('comment_flag.hide'))
    expect(w.get('[data-testid=flag-contact]').text()).toBe(t('comment_flag.contact', { contact: 'hello@rocks.example.org' }))
    expect(w.get('[data-testid=flag-rules]').attributes('href')).toBe('https://rocks.example.org/rules')
    expect(w.get('[data-testid=flag-rules]').text()).toBe(t('comment_agree.rules_link'))
    expect(w.get('[data-testid=flag-send]').text()).toBe(t('comment_flag.send'))
    expect(w.get('[data-testid=flag-cancel]').text()).toBe(t('comment_flag.cancel'))
    expect(w.get('[data-testid=flag-send]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=flag-reason] input[value=misleading]').setValue(true)
    await w.get('[data-testid=flag-note]').setValue('  Says to climb the wall.  ')
    await w.get('[data-testid=flag-hide] input').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    expect(w.emitted('send')).toEqual([[{ reason: 'misleading', note: 'Says to climb the wall.', hideAuthor: true }]])
  })

  it('CT-COMMENT-04 online: E49 gets the reason and the note, the comment is hidden at once, the tick hides the writer, and it says thank you [REQ-22]', async () => {
    const { env, w, flags } = await openFlag()
    expect(w.text()).toContain(t('comment_flag.title'))
    await w.get('[data-testid=flag-reason] input[value=private]').setValue(true)
    await w.get('[data-testid=flag-note]').setValue('Names a neighbour.')
    await w.get('[data-testid=flag-hide] input').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(flags).toEqual([['k1', { reason: 'private', note: 'Names a neighbour.' }]])
    const settings = useSettingsStore()
    expect(settings.hidden.comments).toEqual(['k1'])
    expect(settings.hidden.photos).toEqual([])
    expect(settings.hidden.authors).toEqual(['auth-a'])
    expect(settings.hidden.flags).toEqual([])
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('comment_flag.sent')])
    expect(w.emitted('close')).toHaveLength(1)
    expect(await env.services.prefs.get('ir.photos.hidden.v1', null)).toMatchObject({ comments: ['k1'], authors: ['auth-a'] })
  })

  it('CT-COMMENT-04 signed out it works the same; a comment no longer shown (404) is still hidden here; without the tick the writer stays [REQ-22]', async () => {
    const gone = new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
    const { w, flags } = await openFlag({ signedIn: false, answer: () => Promise.reject(gone) })
    await w.get('[data-testid=flag-reason] input[value=spam]').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(flags).toEqual([['k1', { reason: 'spam' }]])
    const settings = useSettingsStore()
    expect(settings.hidden.comments).toEqual(['k1'])
    expect(settings.hidden.authors).toEqual([])
    expect(settings.hidden.flags).toEqual([])
  })

  it('CT-COMMENT-04 offline: hidden at once with the offline line, nothing sent; the next card opened online sends it, once [REQ-22][REQ-05]', async () => {
    const { env, w, flags } = await openFlag({ online: false })
    await w.get('[data-testid=flag-reason] input[value=offensive]').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(flags).toEqual([])
    const settings = useSettingsStore()
    expect(settings.hidden.comments).toEqual(['k1'])
    expect(settings.hidden.flags).toMatchObject([{ kind: 'comment', key: 'k1', reason: 'offensive' }])
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('comment_flag.offline')])
    useConnectivityStore().online = true
    keep(mount(CardComments, { props: { placeId: 'wd-q123', place: null, online: true }, global: env.global }))
    for (let i = 0; i < 6; i++) await flushPromises()
    expect(flags).toEqual([['k1', { reason: 'offensive' }]])
    expect(settings.hidden.flags).toEqual([])
    keep(mount(CardComments, { props: { placeId: 'wd-q123', place: null, online: true }, global: env.global }))
    for (let i = 0; i < 6; i++) await flushPromises()
    expect(flags).toHaveLength(1)
  })

  it('CT-COMMENT-04 online but it cannot go now: hidden, thanked, kept to send later; Cancel reports and hides nothing [REQ-22]', async () => {
    const limited = new ServerError({ kind: 'rate_limited', action: 'wait_retry_after', retryable: true, status: 429, code: 'rate_limited', detail: '429' })
    const { w } = await openFlag({ answer: () => Promise.reject(limited) })
    await w.get('[data-testid=flag-reason] input[value=other]').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(useSettingsStore().hidden.flags).toMatchObject([{ kind: 'comment', key: 'k1', reason: 'other' }])
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('comment_flag.sent')])

    const c = await openFlag()
    await c.w.get('[data-testid=flag-reason] input[value=other]').setValue(true)
    await c.w.get('[data-testid=flag-cancel]').trigger('click')
    await flushPromises()
    expect(c.w.emitted('close')).toHaveLength(1)
    expect(c.flags).toEqual([])
    expect(useSettingsStore().hidden.comments).toEqual([])
  })
})
