// Other people's comments on the card (comments.md section 3.3, decision I-52; AU-COMMENT-06): E46 once per online opening of
// a place, kept ten minutes in memory, those reported here and those of a hidden person left out, the person's own accepted
// comment drawn once, offline the own ones only, and nothing of other people's written to the phone. No screen draws any of
// this yet (step 6): the composable is mounted in a bare component. Names and words are made up.
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h as render, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { PlaceCommentsResponse } from '@rocks/core/api'
import { COMMENT_AGREEMENT_VERSION } from '@rocks/core/comments'
import { FakeClock, type MyCommentRow } from '@rocks/core/ports'
import { newReportId } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { NOW } from '~/lib/reports/testkit'
import { usePeoplePhotosStore } from '~/stores/peoplePhotos'
import { useSettingsStore } from '~/stores/settings'
import { PEOPLE_COMMENTS_TTL_MS, PeopleCommentCache, cardComments, type PeopleComment } from './peopleComments'
import { usePeopleComments, type PeopleCommentsView } from './usePeopleComments'

const PLACE = 'goldsworthy-12'
const theirs = (key: string, author: string, day = '2026-12-07', text = `Words of ${key}.`): PeopleComment => ({ key, author, text, credit: 'Ada L.', licence: 'CC-BY-SA-4.0', day })
const own = (o: Partial<MyCommentRow>): MyCommentRow => ({
  clientId: 'c-own',
  account: 'acct-a',
  state: 'sent',
  body: '{}',
  placeId: PLACE,
  placeSnapshot: '{"name":"Sheepfold","layer":"goldsworthy"}',
  text: 'My own words.',
  credit: 'Jo Bloggs',
  day: '2026-12-08',
  serverKey: null,
  serverState: 'pending',
  reason: null,
  decidedDay: null,
  attempts: 1,
  nextAttemptAt: null,
  lastError: null,
  createdAt: 10,
  updatedAt: 10,
  ...o,
})
const none = { comments: [] as string[], authors: [] as string[] }
const keys = (v: ReturnType<typeof cardComments>): string[] => v.items.map((i) => (i.kind === 'own' ? `own:${i.row.clientId}` : i.mine ? `mine:${i.comment.key}` : `people:${i.comment.key}`))

describe('what the card\'s Comments section shows (comments.md 3.3, its table of cases)', () => {
  it('AU-COMMENT-06 answered: own not accepted first, newest first; an own accepted one E46 returned drawn once in its place as the person\'s; one E46 did not return kept with the own; hidden people and reported comments left out; more, none and the licence line [REQ-22][REQ-13]', () => {
    const pending = own({ clientId: 'c-pend', createdAt: 30 })
    const acceptedShown = own({ clientId: 'c-acc', serverKey: 'k-mine', serverState: 'accepted', createdAt: 20 })
    const acceptedHidden = own({ clientId: 'c-acc2', serverKey: 'k-gone', serverState: 'accepted', createdAt: 5 })
    const queued = own({ clientId: 'c-q', state: 'queued', serverState: null, createdAt: 40 })
    const answer = { comments: [theirs('k1', 'auth-a', '2026-12-08'), theirs('k-mine', 'auth-me'), theirs('k2', 'auth-b'), theirs('k3', 'auth-c')], more: true }
    const v = cardComments({ own: [acceptedHidden, pending, acceptedShown, queued], answer, mode: 'answered', hidden: { comments: ['k3'], authors: ['auth-b'] } })
    expect(keys(v)).toEqual(['own:c-q', 'own:c-pend', 'own:c-acc2', 'people:k1', 'mine:k-mine'])
    expect(v.items.find((i) => i.kind === 'people' && i.mine)).toMatchObject({ mine: { clientId: 'c-acc' } })
    expect(v).toMatchObject({ mode: 'answered', more: true, none: false, licence: true })
    // the person's own accepted comment is never left out by the hidden list (they cannot report or hide themselves away)
    expect(keys(cardComments({ own: [acceptedShown], answer, mode: 'answered', hidden: { comments: ['k-mine'], authors: ['auth-me'] } }))).toContain('mine:k-mine')
    // nothing at all: none, and no licence line
    expect(cardComments({ own: [], answer: { comments: [], more: false }, mode: 'answered', hidden: none })).toMatchObject({ items: [], none: true, licence: false })
    // only others' comments, all hidden here: none
    expect(cardComments({ own: [], answer: { comments: [theirs('k1', 'auth-a')], more: false }, mode: 'answered', hidden: { comments: [], authors: ['auth-a'] } })).toMatchObject({ none: true })
    // own pending only: shown, no licence line (nothing shared under it yet)
    expect(cardComments({ own: [pending], answer: { comments: [], more: false }, mode: 'answered', hidden: none })).toMatchObject({ none: false, licence: false })
  })

  it('AU-COMMENT-08 an own comment whose answer was lost (tried, no key yet) and that E46 returns is drawn once, as the person\'s, never as another\'s with Report [REQ-22][REQ-13]', () => {
    const lost = own({ clientId: 'c-lost', state: 'queued', serverState: null, serverKey: null, attempts: 1, text: 'The fold is in good repair.', createdAt: 20 })
    const answer = { comments: [theirs('k1', 'auth-a', '2026-12-08'), { ...theirs('k-lost', 'auth-me', '2026-12-08', 'The fold is in good repair.'), credit: 'Jo Bloggs' }], more: false }
    const v = cardComments({ own: [lost], answer, mode: 'answered', hidden: none })
    expect(keys(v)).toEqual(['people:k1', 'mine:k-lost'])
    expect(v.items.find((i) => i.kind === 'people' && i.comment.key === 'k-lost')).toMatchObject({ mine: { clientId: 'c-lost' } })
    // the same for one refused on a later try, or being sent again now
    for (const state of ['failed', 'sending']) expect(keys(cardComments({ own: [{ ...lost, state }], answer, mode: 'answered', hidden: none })), state).toEqual(['people:k1', 'mine:k-lost'])
    // one never tried cannot be on the server: the same words from someone else stay theirs
    expect(keys(cardComments({ own: [{ ...lost, attempts: 0 }], answer, mode: 'answered', hidden: none }))).toEqual(['own:c-lost', 'people:k1', 'people:k-lost'])
    // other words, another day or another name are not the person's
    for (const other of [{ text: 'Other words.' }, { day: '2026-12-07' }, { credit: 'Jo B.' }]) {
      expect(keys(cardComments({ own: [{ ...lost, ...other }], answer, mode: 'answered', hidden: none })), JSON.stringify(other)).toEqual(['own:c-lost', 'people:k1', 'people:k-lost'])
    }
  })

  it('AU-COMMENT-06 loading, failed and offline: the own comments in every state only, an own accepted one from the phone\'s row [REQ-22][REQ-05]', () => {
    const rows = [own({ clientId: 'c1', createdAt: 1 }), own({ clientId: 'c2', serverKey: 'k', serverState: 'accepted', createdAt: 2 }), own({ clientId: 'c3', state: 'failed', serverState: null, createdAt: 3 })]
    for (const mode of ['loading', 'failed', 'offline'] as const) {
      const v = cardComments({ own: rows, answer: null, mode, hidden: none })
      expect(keys(v), mode).toEqual(['own:c3', 'own:c2', 'own:c1'])
      expect(v, mode).toMatchObject({ mode, more: false, none: false, licence: true })
    }
    expect(cardComments({ own: [], answer: null, mode: 'offline', hidden: none })).toMatchObject({ items: [], none: false })
  })

  it('AU-COMMENT-06 E46 is asked once per place and kept ten minutes; a failure that may pass is tried once more; a refusal keeps nothing [REQ-22]', async () => {
    const clock = new FakeClock()
    clock.advance(NOW)
    const calls: string[] = []
    const fails: Error[] = []
    const api = {
      comments: {
        place: async (id: string): Promise<PlaceCommentsResponse> => {
          calls.push(id)
          const f = fails.shift()
          if (f) throw f
          return { comments: [theirs('k1', 'auth-a')], more: false }
        },
      },
    }
    const cache = new PeopleCommentCache({ api: () => api, clock, log: { debug: () => undefined }, wait: async () => undefined })
    const [a, b] = await Promise.all([cache.load(PLACE), cache.load(PLACE)])
    expect(a).toBe(b)
    expect(calls).toEqual([PLACE])
    clock.advance(PEOPLE_COMMENTS_TTL_MS - 1)
    await cache.load(PLACE)
    expect(calls).toHaveLength(1)
    clock.advance(1)
    await cache.load(PLACE)
    expect(calls).toHaveLength(2)
    fails.push(new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'x' }))
    expect(await cache.load('artwork-88')).toMatchObject({ comments: [{ key: 'k1' }] })
    expect(calls.slice(2)).toEqual(['artwork-88', 'artwork-88'])
    fails.push(new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, status: 400, detail: 'x' }))
    expect(await cache.load('plaques-1')).toBeNull()
    expect(cache.cached('plaques-1')).toBeNull()
  })
})

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

/** The composable in a bare component over the store environment: comments on, signed in, E46 answered by `answer`. */
async function section(o: { comments?: boolean; online?: boolean; answer?: PlaceCommentsResponse } = {}) {
  const env: StoreEnv = await makeStoreEnv({ comments: o.comments ?? true })
  const calls: string[] = []
  const flags: string[] = []
  const api = env.access.api!
  api.comments = {
    ...api.comments,
    place: async (id: string) => (calls.push(id), structuredClone(o.answer ?? { comments: [theirs('k1', 'auth-a'), theirs('k2', 'auth-b')], more: false })),
    flag: async (key: string) => (flags.push(key), { ok: true as const }),
    mine: async () => ({ comments: [], next: null }),
  }
  const online = ref(o.online ?? true)
  const placeId = ref(PLACE)
  let view!: PeopleCommentsView
  const Probe = defineComponent({
    setup() {
      view = usePeopleComments({ placeId: () => placeId.value, online: () => online.value, sendQueued: true })
      return () => render('div')
    },
  })
  wrappers.push(mount(Probe, { global: env.global }))
  await flushPromises()
  return { env, calls, flags, online, placeId, view: () => view }
}

const ownInput = (env: StoreEnv, text: string, offset = 0) => ({
  id: newReportId(env.fakes.clock.now() + offset, () => 0.5),
  place: { id: PLACE, layer: 'goldsworthy', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as [number, number] },
  day: '2026-12-08',
  text,
  credit: 'Jo Bloggs',
  agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: NOW - 60000 },
})

describe('reports of comments made offline (E49, comments.md 3.4)', () => {
  it('AU-COMMENT-06 a queued report of a comment goes by E49 with its reason and note; 404 is done; it waits while comments are off, without holding up the photos\' reports [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true, photos: true })
    const sent: string[] = []
    const settings = useSettingsStore()
    await settings.hideComment({ key: 'c1', queue: { kind: 'comment', key: 'c1', reason: 'misleading', note: ' Says to climb the wall. ', at: 1 } })
    await settings.hide({ key: 'p1', queue: { key: 'p1', reason: 'copy', at: 2 } })
    await settings.hideComment({ key: 'c-gone', queue: { kind: 'comment', key: 'c-gone', reason: 'other', at: 3 } })
    const store = usePeoplePhotosStore()
    const photos = { flag: async (key: string) => (sent.push(`photo ${key}`), { ok: true as const }) }
    const comments = {
      flag: async (key: string, body: { reason: string; note?: string }) => {
        if (key === 'c-gone') throw new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, detail: 'x' })
        sent.push(`comment ${key} ${body.reason} ${body.note ?? ''}`)
        return { ok: true as const }
      },
    }
    // from a photo card while comments are off: the photo's report goes, the comments' wait
    await store.sendQueued({ photos: photos as never })
    expect(sent).toEqual(['photo p1'])
    expect(settings.hidden.flags.map((f) => f.key)).toEqual(['c1', 'c-gone'])
    // from a comment card: they go; the one no longer shown (404) is done too
    await store.sendQueued({ comments: comments as never })
    expect(sent).toEqual(['photo p1', 'comment c1 misleading Says to climb the wall.'])
    expect(settings.hidden.flags).toEqual([])
    // the comments stay hidden here whatever the server said
    expect(settings.hidden.comments).toEqual(['c1', 'c-gone'])
    void env
  })
})

describe('the card\'s store of other people\'s comments (usePeopleComments, comments.md 3.3)', () => {
  it('AU-COMMENT-06 online and on: E46 once per opening, kept ten minutes; hidden people and reported comments left out at once; the queued reports go [REQ-22]', async () => {
    const s = await section()
    expect(s.calls).toEqual([PLACE])
    expect(s.view().on.value).toBe(true)
    expect(keys(s.view().view.value!)).toEqual(['people:k1', 'people:k2'])
    // a person hidden and a comment reported here: left out at once, nothing asked again
    const settings = useSettingsStore()
    await settings.hideComment({ key: 'k1' })
    expect(keys(s.view().view.value!)).toEqual(['people:k2'])
    await settings.hideComment({ key: 'k9', author: 'auth-b', queue: { kind: 'comment', key: 'k9', reason: 'spam', at: 1 } })
    expect(s.view().view.value).toMatchObject({ items: [], none: true })
    // the place opened again within ten minutes: not asked again; the queued report goes then
    s.placeId.value = 'artwork-88'
    await flushPromises()
    s.placeId.value = PLACE
    await flushPromises()
    expect(s.calls).toEqual([PLACE, 'artwork-88'])
    expect(s.flags).toEqual(['k9'])
    expect(settings.hidden.flags).toEqual([])
    s.env.fakes.clock.advance(PEOPLE_COMMENTS_TTL_MS)
    s.placeId.value = 'artwork-88'
    await flushPromises()
    s.placeId.value = PLACE
    await flushPromises()
    expect(s.calls.filter((c) => c === PLACE)).toHaveLength(2)
  })

  it('AU-COMMENT-06 the person\'s own comment shows at once with its state, before E46\'s; once accepted and returned by E46 it is drawn once, as theirs; nothing of other people\'s is written to the phone [REQ-22][REQ-14]', async () => {
    const s = await section({ answer: { comments: [theirs('k1', 'auth-a'), theirs('k-mine', 'auth-me', '2026-12-08', 'My own words.')], more: false } })
    const outbox = s.env.access.comments!
    const made = await outbox.add(ownInput(s.env, 'My own words.'))
    expect(made.ok).toBe(true)
    await flushPromises()
    const clientId = made.ok ? made.clientId : ''
    expect(keys(s.view().view.value!)).toEqual([`own:${clientId}`, 'people:k1', 'people:k-mine'])
    // the server accepted it: its key is known; E46's copy is drawn once, as the person's
    await s.env.user.updateMyComment(clientId, { state: 'sent', serverKey: 'k-mine', serverState: 'accepted' }, NOW)
    await s.view().reloadOwn()
    expect(keys(s.view().view.value!)).toEqual(['people:k1', 'mine:k-mine'])
    // nothing of other people's was written: the database holds the person's own comment only, the prefs no comment at all
    const rows = await s.env.user.listMyComments({ limit: 10 })
    expect(rows.map((r) => r.text)).toEqual(['My own words.'])
    const prefs = s.env.fakes.prefs
    for (const k of prefs.keys()) expect(JSON.stringify(await prefs.get(k, null)), k).not.toContain('Words of k1')
    expect(await s.env.user.settingsWithPrefix('')).toEqual({})
  })

  it('AU-COMMENT-06 offline: own comments only, nothing asked; failed: own comments and Try again asks at once; comments off: no section and nothing asked [REQ-22][REQ-05]', async () => {
    const off = await section({ online: false })
    expect(off.calls).toEqual([])
    expect(off.view().view.value).toMatchObject({ mode: 'offline', items: [] })
    await off.env.access.comments!.add(ownInput(off.env, 'Written with no signal.'))
    await flushPromises()
    expect(off.view().view.value!.items.map((i) => i.kind)).toEqual(['own'])
    off.online.value = true
    await flushPromises()
    expect(off.calls).toEqual([PLACE])
    expect(off.view().view.value).toMatchObject({ mode: 'answered' })
    expect(keys(off.view().view.value!)[0]).toMatch(/^own:/)

    const s = await section()
    // the next asking fails twice (the one retry too): failed, own still shown; Try again asks at once
    let fail = 2
    const api = s.env.access.api!
    const place = api.comments.place
    api.comments = {
      ...api.comments,
      place: async (id: string) => {
        if (fail-- > 0) throw new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, status: 400, detail: 'x' })
        return place(id)
      },
    }
    s.env.fakes.clock.advance(PEOPLE_COMMENTS_TTL_MS)
    s.placeId.value = 'artwork-88'
    await flushPromises()
    expect(s.view().view.value).toMatchObject({ mode: 'failed' })
    s.view().retry()
    await flushPromises()
    expect(s.view().view.value).toMatchObject({ mode: 'failed' })
    s.view().retry()
    await flushPromises()
    expect(s.view().view.value).toMatchObject({ mode: 'answered' })

    const notOn = await section({ comments: false })
    expect(notOn.view().on.value).toBe(false)
    expect(notOn.view().view.value).toBeNull()
    expect(notOn.calls).toEqual([])
  })
})
