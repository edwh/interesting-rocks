// The screens of one's own photos (photos.md sections 2, 7 and 8; build step 8): the agreement (CT-PHOTO-01), the Photos
// row of Log a visit (CT-PHOTO-02), and one's own photos in every state on the place card and in My reports, with Remove
// (CT-PHOTO-03). And that with the server's flag off (or never said) every touched screen is exactly as before photos.
// Positions are synthetic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { AGREEMENT_PREF, PHOTO_AGREEMENT_VERSION, photoRecordOf, type PhotoAgreement as Agreement } from '@rocks/core/photos'
import type { CaptureResult, NewMyPhotoRow } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { makeTestJpeg } from '@rocks/core/photos/jpeg.testkit'
import LogVisitLayer from '~/components/report/LogVisitLayer.vue'
import CardMyReports from '~/components/reports/CardMyReports.vue'
import ReportRow from '~/components/reports/ReportRow.vue'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import type { ReportItem } from '~/lib/reports/service'
import { useUiStore } from '~/stores/ui'
import PhotoAgreeLayer from './PhotoAgreeLayer.vue'
import PhotoAgreement from './PhotoAgreement.vue'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }
const ACCOUNT = 'acct-a@example.com'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

const photo = (w = 2048, h = 1536): CaptureResult => ({
  ok: true,
  photo: { data: new Blob([makeTestJpeg({ width: w, height: h }) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), width: w, height: h, filePos: null },
})

async function agreed(env: StoreEnv, name = 'Jo Bloggs'): Promise<Agreement> {
  const a: Agreement = { version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name, account: ACCOUNT }
  await env.services.prefs.set(AGREEMENT_PREF, a)
  return a
}

/** The agreement layer the sheet opened, answered as the person would. */
async function answerAgreement(a: Agreement | null): Promise<void> {
  const ui = useUiStore()
  await vi.waitFor(() => expect(ui.has(LAYER.AGREE, PLACE.id)).toBe(true))
  const entry = ui.layers.find((l) => l.kind === LAYER.AGREE)!
  ;(entry.props!.onAnswer as (x: Agreement | null) => void)(a)
  ui.closeLayer(LAYER.AGREE, PLACE.id)
}

async function showLog(env: StoreEnv): Promise<VueWrapper> {
  const w = keep(mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE }, attachTo: document.body, global: env.global }))
  await vi.waitFor(() => expect(w.find('[data-testid="log-form"]').exists()).toBe(true))
  await flushPromises()
  return w
}

function standAtPlace(env: StoreEnv): void {
  env.fakes.position.emit({ lat: PLACE.pos[0] + 20 / 111195, lon: PLACE.pos[1], accuracyM: 8, atMs: env.fakes.clock.now() })
}

describe('the photo agreement (CT-PHOTO-01)', () => {
  it('CT-PHOTO-01 shows every word, refuses a name the credit rule refuses, and agrees with the cleaned name [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const w = keep(mount(PhotoAgreement, { props: { rulesUrl: 'https://rocks.example.org/rules' }, global: env.global }))
    for (const k of ['check', 'licence', 'means', 'remove', 'promise_head', 'promise_own', 'promise_people', 'promise_rules', 'name_label', 'name_hint', 'agree', 'later'] as const) {
      expect(w.text()).toContain(t(`photo_agree.${k}`))
    }
    expect(w.get('[data-testid="photo-agree-rules"]').attributes('href')).toBe('https://rocks.example.org/rules')
    expect(w.get('[data-testid="photo-agree-licence"]').attributes('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/')
    expect(w.find('[data-testid="photo-agree-changed"]').exists()).toBe(false)
    for (const bad of ['', 'J', 'jo@example.org', 'https://jo.example']) {
      await w.get('[data-testid="photo-agree-name"]').setValue(bad)
      await w.get('[data-testid="photo-agree-yes"]').trigger('click')
      expect(w.get('[data-testid="photo-agree-name-bad"]').text()).toBe(t('photo_agree.name_bad'))
    }
    expect(w.emitted('agree')).toBeUndefined()
    await w.get('[data-testid="photo-agree-name"]').setValue('  Siobhán O’Neill ')
    await w.get('[data-testid="photo-agree-yes"]').trigger('click')
    expect(w.emitted('agree')).toEqual([['Siobhán O’Neill']])
    await w.get('[data-testid="photo-agree-later"]').trigger('click')
    expect(w.emitted('later')).toHaveLength(1)
  })

  it('CT-PHOTO-01 "I agree" records version, time and name on the phone and answers with it; "Not now" records nothing and answers null [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const answers: (Agreement | null)[] = []
    const w = keep(mount(PhotoAgreeLayer, { props: { onAnswer: (a: Agreement | null) => void answers.push(a) }, global: env.global }))
    await flushPromises()
    expect(w.text()).toContain(t('photo_agree.title'))
    await w.get('[data-testid="photo-agree-name"]').setValue('Jo Bloggs')
    await w.get('[data-testid="photo-agree-yes"]').trigger('click')
    await flushPromises()
    const want = { version: PHOTO_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), name: 'Jo Bloggs', account: ACCOUNT }
    expect(await env.services.prefs.get(AGREEMENT_PREF, null)).toEqual(want)
    expect(answers).toEqual([want])
    expect(w.emitted('close')).toHaveLength(1)

    const env2 = await makeStoreEnv({ photos: true })
    const answers2: (Agreement | null)[] = []
    const later = keep(mount(PhotoAgreeLayer, { props: { onAnswer: (a: Agreement | null) => void answers2.push(a) }, global: env2.global }))
    await flushPromises()
    await later.get('[data-testid="photo-agree-later"]').trigger('click')
    expect(answers2).toEqual([null])
    expect(await env2.services.prefs.get(AGREEMENT_PREF, null)).toBeNull()
    // closed by Back: still an answer, once
    const answers3: (Agreement | null)[] = []
    const back = mount(PhotoAgreeLayer, { props: { onAnswer: (a: Agreement | null) => void answers3.push(a) }, global: env2.global })
    await flushPromises()
    back.unmount()
    expect(answers3).toEqual([null])
  })

  it('CT-PHOTO-01 when the rules changed (an older version kept) it says so and offers the name kept [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await env.services.prefs.set(AGREEMENT_PREF, { version: 0, atMs: 1, name: 'Jo Bloggs', account: ACCOUNT })
    const w = keep(mount(PhotoAgreeLayer, { props: {}, global: env.global }))
    await flushPromises()
    expect(w.get('[data-testid="photo-agree-changed"]').text()).toBe(t('photo_agree.changed'))
    expect((w.get('[data-testid="photo-agree-name"]').element as HTMLInputElement).value).toBe('Jo Bloggs')
  })
})

describe('the Photos row of Log a visit (CT-PHOTO-02)', () => {
  it('CT-PHOTO-02 the first tap asks for the agreement first; "Not now" adds nothing and opens no camera [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const w = await showLog(env)
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    expect(w.find('[data-testid="log-row-photos"]').exists()).toBe(true)
    env.fakes.capture.next(photo())
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await answerAgreement(null)
    await flushPromises()
    expect(env.fakes.capture.calls).toEqual([])
    expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(0)
    // agreed: the camera opens next and the photo is added
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await answerAgreement({ version: PHOTO_AGREEMENT_VERSION, atMs: 1, name: 'Jo Bloggs', account: ACCOUNT })
    await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(1))
    expect(env.fakes.capture.calls).toEqual(['camera'])
  })

  it('CT-PHOTO-02 up to four photos, one position line each, the switch, remove; Save queues the report and then its photos [REQ-22][REQ-14]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await agreed(env)
    const w = await showLog(env)
    standAtPlace(env)
    await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
    await w.get('[data-testid="log-note"]').setValue('Photos from the lane.')
    // a camera photo with the fresh fix, a chosen one with its file's position, a chosen one with none, another camera one
    env.fakes.capture
      .next(photo())
      .next({ ok: true, photo: { ...(photo() as { photo: object }).photo, filePos: { lat: 54.4, lon: -3.0 } } as never })
      .next(photo(1600, 1200))
      .next(photo())
    for (const b of ['take', 'choose', 'choose', 'take']) {
      await w.get(`[data-testid="log-photo-${b}"]`).trigger('click')
      await flushPromises()
    }
    await vi.waitFor(() => expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(4))
    const lines = () => w.findAll('[data-testid="log-photo-pos"]').map((x) => x.text())
    expect(lines()).toEqual([t('photo.pos.camera', { n: 8 }), t('photo.pos.file'), t('photo.pos.none'), t('photo.pos.camera', { n: 8 })])
    // the switch only where there is a position; the default follows the report's own box (on)
    expect(w.findAll('[data-testid="log-photo-send"]').map((x) => (x.element as HTMLInputElement).checked)).toEqual([true, true, true])
    expect(w.text()).toContain(t('log.photo.public_warn'))
    // a fifth: refused with words, no camera
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="log-photo-max"]').text()).toBe(t('log.photo.max'))
    expect(env.fakes.capture.calls).toHaveLength(4)
    // the first photo's position switched off; the third removed
    await w.findAll('[data-testid="log-photo-send"]')[0]!.setValue(false)
    expect(lines()[0]).toBe(t('photo.pos.off'))
    const ids = w.findAll('[data-testid="log-photo"]').map((x) => x.attributes('data-id')!)
    await w.findAll('[data-testid="log-photo-remove"]')[2]!.trigger('click')
    expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(3)
    expect(w.find('[data-testid="log-photo-max"]').exists()).toBe(false)
    // Save: the report first, then its three photos, each under the agreement, the first with no position
    await w.get('[data-testid="log-send"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="log-error"]').exists() ? w.get('[data-testid="log-error"]').text() : null).toBeNull()
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toHaveLength(1)
    const reportId = env.server.createCalls[0]!
    const rows = await env.user.listMyPhotos({ account: ACCOUNT, limit: 10 })
    expect(rows.map((r) => r.clientId).sort()).toEqual([ids[0], ids[1], ids[3]].sort())
    const recs = Object.fromEntries(rows.map((r) => [r.clientId, photoRecordOf(r)!]))
    for (const r of rows) expect(r).toMatchObject({ reportClientId: reportId, placeId: PLACE.id, state: 'waiting' })
    expect(recs[ids[0]!]).toMatchObject({ report: reportId, source: 'camera', credit: 'Jo Bloggs', licence: 'CC-BY-SA-4.0' })
    expect(recs[ids[0]!]!.pos).toBeUndefined()
    expect(recs[ids[1]!]!.pos).toEqual({ lat: 54.4, lon: -3, from: 'file' })
    expect(recs[ids[3]!]!.pos).toMatchObject({ from: 'phone', accuracyM: 8 })
    expect(env.fakes.photoFiles.names()).toEqual([ids[0], ids[1], ids[3]].map((i) => `${i}.jpg`).sort())
  })

  it('CT-PHOTO-02 camera refused gives the dialog; with photos off the row is not there at all [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await agreed(env)
    const w = await showLog(env)
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    env.fakes.capture.next({ ok: false, problem: 'camera_denied' })
    await w.get('[data-testid="log-photo-take"]').trigger('click')
    await vi.waitFor(() => expect(useUiStore().dialog?.title).toBe(t('photo.camera_off_title')))
    useUiStore().answerDialog('cancel')
    await flushPromises()
    expect(w.findAll('[data-testid="log-photo"]')).toHaveLength(0)

    const off = await makeStoreEnv()
    await agreed(off)
    const w2 = await showLog(off)
    for (const o of ['found', 'not_found', 'not_looked']) {
      await w2.get(`[data-testid="log-outcome-${o}"]`).setValue(true)
      expect(w2.find('[data-testid="log-row-photos"]').exists()).toBe(false)
    }
    expect(w2.text()).not.toContain(t('log.photo.head'))
  })
})

describe('one\'s own photos (CT-PHOTO-03)', () => {
  const REPORT = '01a25546-4bc0-7d1e-8f2a-1b2c3d4e5f60'
  let n = 0
  async function row(env: StoreEnv, state: string, extra: Partial<NewMyPhotoRow> & { lastError?: string } = {}): Promise<string> {
    const id = `01a2554f-7380-7a1b-9c2d-3e4f5a6b7c${(0x80 + n++).toString(16)}`
    const { lastError, ...rest } = extra
    await env.user.insertMyPhoto({
      clientId: id,
      account: ACCOUNT,
      reportClientId: REPORT,
      placeId: PLACE.id,
      placeSnapshot: '{}',
      file: `${id}.jpg`,
      record: JSON.stringify({ credit: 'Jo Bloggs' }),
      sha256: 'x',
      state: state === 'sending' ? 'waiting' : state,
      createdAt: env.fakes.clock.now() + n,
      ...rest,
    })
    if (state === 'sending' || lastError) await env.user.updateMyPhoto(id, { ...(state === 'sending' ? { state: 'sending' } : {}), ...(lastError ? { lastError } : {}) }, env.fakes.clock.now())
    await env.fakes.photoFiles.write(`${id}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))
    return id
  }
  async function everyState(env: StoreEnv): Promise<Record<string, string>> {
    return {
      waiting: await row(env, 'waiting'),
      sending: await row(env, 'sending'),
      failed: await row(env, 'failed', { lastError: JSON.stringify({ code: 'id_conflict', status: 409, at: 1 }) }),
      pending: await row(env, 'sent', { serverKey: 'k1', serverState: 'pending' }),
      accepted: await row(env, 'sent', { serverKey: 'k2', serverState: 'accepted' }),
      rejected: await row(env, 'sent', { serverKey: 'k3', serverState: 'rejected', reason: 'blurry' }),
      expired: await row(env, 'sent', { serverKey: 'k4', serverState: 'expired' }),
      taken_down: await row(env, 'sent', { serverKey: 'k5', serverState: 'taken_down' }),
    }
  }
  const WANT: Record<string, [string, string | null]> = {
    waiting: [t('photo.state.waiting'), t('photo.explain.waiting')],
    sending: [t('photo.state.sending', { percent: 0 }), null],
    failed: [t('photo.state.failed'), t('photo.explain.refused')],
    pending: [t('photo.state.pending'), t('photo.explain.pending')],
    accepted: [t('photo.state.accepted'), t('photo.explain.accepted', { name: 'Jo Bloggs' })],
    rejected: [t('photo.state.rejected'), t('photo.explain.rejected', { reason: t('photo.reason.blurry') })],
    expired: [t('photo.state.expired'), null],
    taken_down: [t('photo.state.taken_down'), null],
  }
  function expectStates(w: VueWrapper, ids: Record<string, string>): void {
    for (const [state, id] of Object.entries(ids)) {
      const el = w.get(`[data-testid="own-photo-${id}"]`)
      expect(el.get('[data-testid="own-photo-state"]').text(), state).toBe(WANT[state]![0])
      const ex = el.find('[data-testid="own-photo-explain"]')
      if (WANT[state]![1] === null) expect(ex.exists(), state).toBe(false)
      else expect(ex.text(), state).toBe(WANT[state]![1])
    }
  }

  it('CT-PHOTO-03 on the place card, "Your photos of this place" shows each in its state, and Remove asks first [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const ids = await everyState(env)
    const w = keep(mount(CardMyReports, { props: { placeId: PLACE.id }, global: env.global }))
    await vi.waitFor(() => expect(w.findAll('[data-testid^="own-photo-0"]')).toHaveLength(8))
    expect(w.get('[data-testid="own-photos"]').text()).toContain(t('photo.mine_head'))
    expectStates(w, ids)
    // Remove a photo never sent: asked, then gone from the phone, file and all
    await w.get(`[data-testid="own-photo-${ids.waiting}"] [data-testid="own-photo-remove"]`).trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('photo.remove_title'), body: t('photo.remove_body'), confirmLabel: t('photo.remove_yes'), cancelLabel: t('photo.remove_no'), destructive: true }))
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.find(`[data-testid="own-photo-${ids.waiting}"]`).exists()).toBe(false))
    expect(await env.user.getMyPhoto(ids.waiting!)).toBeNull()
    expect(env.fakes.photoFiles.names()).not.toContain(`${ids.waiting}.jpg`)
    expect(ui.toasts.map((x) => x.text)).toContain(t('photo.removed'))
    // a sent one: kept until the removal goes, gone from the card at once; "Keep it" changes nothing
    await w.get(`[data-testid="own-photo-${ids.pending}"] [data-testid="own-photo-remove"]`).trigger('click')
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('cancel')
    await flushPromises()
    expect(w.find(`[data-testid="own-photo-${ids.pending}"]`).exists()).toBe(true)
    await w.get(`[data-testid="own-photo-${ids.pending}"] [data-testid="own-photo-remove"]`).trigger('click')
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.find(`[data-testid="own-photo-${ids.pending}"]`).exists()).toBe(false))
    expect((await env.user.getMyPhoto(ids.pending!))!.state).toBe('removing')
  })

  it('CT-PHOTO-03 in My reports the report shows its own photos in their states [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const ids = await everyState(env)
    const item = { id: REPORT, kind: 'report', placeId: PLACE.id, name: PLACE.name, layer: PLACE.layer, at: 1, day: '2026-12-08', status: 'sent', summary: 'Found' } as unknown as ReportItem
    const w = keep(mount(ReportRow, { props: { item, online: true }, global: env.global }))
    await vi.waitFor(() => expect(w.findAll('[data-testid^="own-photo-0"]')).toHaveLength(8))
    expectStates(w, ids)
    // the card's own list of reports leaves them out (the card shows them once, under its own heading)
    const onCard = keep(mount(ReportRow, { props: { item, online: true, showPlace: false, withActions: false }, global: env.global }))
    await flushPromises()
    expect(onCard.find('[data-testid="own-photos"]').exists()).toBe(false)
  })

  it('CT-PHOTO-03 with photos off, the card and My reports show none of them, as before photos [REQ-22]', async () => {
    const env = await makeStoreEnv()
    await everyState(env)
    const card = keep(mount(CardMyReports, { props: { placeId: PLACE.id }, global: env.global }))
    const item = { id: REPORT, kind: 'report', placeId: PLACE.id, name: PLACE.name, layer: PLACE.layer, at: 1, day: '2026-12-08', status: 'sent', summary: 'Found' } as unknown as ReportItem
    const rowW = keep(mount(ReportRow, { props: { item, online: true }, global: env.global }))
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    expect(card.find('[data-testid="own-photos"]').exists()).toBe(false)
    expect(card.text()).not.toContain(t('photo.mine_head'))
    expect(rowW.find('[data-testid="own-photos"]').exists()).toBe(false)
  })
})
