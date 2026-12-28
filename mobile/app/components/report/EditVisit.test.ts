// "Edit my visit" (ux.md S-12b): the visit as it was sent, filled in on one page, and Save sending only what has changed. Over
// the real outboxes for the report, the photos and the comment, a fake server and the real marks store. Words are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Report } from '@rocks/core/api'
import { COMMENT_AGREEMENT_PREF, COMMENT_AGREEMENT_VERSION } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { signInForTest } from '~/lib/account/testSignIn'
import { openLogVisit } from '~/lib/reports/openLog'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useAccountStore } from '~/stores/account'
import { useMarksStore } from '~/stores/marks'
import { useReportsStore } from '~/stores/reports'
import { useUiStore } from '~/stores/ui'
import LogVisitLayer from './LogVisitLayer.vue'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }
const SNAP = { placeId: PLACE.id, name: PLACE.name, layer: PLACE.layer, lat5: 5445123, lon5: -299871 }
const TODAY = '2026-12-08'
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await flushPromises()
}

/** A visit already made: marked, reported as fair from 25 m away, with a comment and a photo sent. */
async function visited(o: { comment?: string; photo?: boolean; condition?: 'fair' | null } = {}): Promise<StoreEnv> {
  const env = await makeStoreEnv({ comments: true, photos: true })
  await env.services.prefs.set(COMMENT_AGREEMENT_PREF, { version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000, name: 'Jo Bloggs', account: env.access.accountId()! })
  useAccountStore().configured = true
  signInForTest(env.pinia)
  const marks = useMarksStore()
  await marks.attach(env.user)
  await marks.markVisited(SNAP, TODAY)
  const reports = useReportsStore()
  const d = await reports.openDraft({ id: PLACE.id, layer: PLACE.layer, name: PLACE.name, pos: PLACE.pos }, TODAY)
  const draft = { ...d.draft, outcome: 'found' as const, ...(o.condition === null ? {} : { condition: o.condition ?? ('fair' as const) }) }
  expect((await reports.submit({ ...d, draft }, { band: 'at', distanceM: 25, accuracyM: 10 }, { fix: { lat: 54.4514, lon: -2.99871, accuracyM: 8 }, sendFix: true })).kind).toBe('sent')
  if (o.comment !== undefined) {
    const r = await env.access.comments!.add({
      id: await reports.newId(), place: PLACE, day: TODAY, text: o.comment, credit: 'Jo Bloggs', agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: env.fakes.clock.now() },
    })
    expect(r.ok).toBe(true)
  }
  if (o.photo === true) {
    const r = await env.access.photos!.add(
      { id: await reports.newId(), place: PLACE, report: d.id, takenDay: TODAY, source: 'camera', pos: null, credit: 'Jo Bloggs', agreement: { version: 1, atMs: env.fakes.clock.now() } } as never,
      new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' }),
    )
    expect(r).toEqual({ ok: true })
  }
  return env
}
async function edit(env: StoreEnv): Promise<VueWrapper> {
  const w = mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE, flow: 'edit' }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid=visit-edit]').exists()).toBe(true))
  await settle()
  return w
}
const save = async (w: VueWrapper): Promise<void> => {
  await w.get('[data-testid=log-send]').trigger('click')
  await settle()
}
const field = (w: VueWrapper) => w.get('[data-testid=comment-add-text]')
const value = (w: VueWrapper, id: string): string => (w.get(`[data-testid=${id}]`).element as HTMLInputElement).value
const checked = (w: VueWrapper, id: string): boolean => (w.get(`[data-testid=${id}]`).element as HTMLInputElement).checked
const reportOf = (env: StoreEnv, n: number): Report => JSON.parse(env.server.stored.get(env.server.createCalls[n]!)!.text) as Report
const comments = async (env: StoreEnv): Promise<string[]> => (await env.access.comments!.mine()).map((r) => r.text)

describe('Edit my visit (ux.md S-12b)', () => {
  it('CT-EDITV-01 one page holds the visit as it was sent: the date, the photo with where it has got to, the comment and the condition; no question already answered is asked again [REQ-08][REQ-09][REQ-22]', async () => {
    const w = await edit(await visited({ comment: 'Best at low sun.', photo: true }))
    expect(w.get('h2').text()).toBe(t('visit.edit.title'))
    expect(value(w, 'card-visit-date')).toBe(TODAY)
    expect(w.findAll('[data-testid=log-photo]').map((p) => p.get('[data-testid=log-photo-pos]').text())).toEqual([t('photo.state.waiting')])
    expect(w.get('[data-testid=comment-add-label]').text()).toBe(t('visit.edit.comment'))
    expect(value(w, 'comment-add-text')).toBe('Best at low sun.')
    expect(checked(w, 'log-cond-fair')).toBe(true)
    for (const gone of ['log-outcome', 'log-when', 'log-fix-row', 'visit-next', 'visit-skip', 'log-skip', 'log-row-note']) expect(w.find(`[data-testid=${gone}]`).exists(), gone).toBe(false)
    // Save is the page's own, always in sight at its foot, and the only one
    expect(w.findAll('[data-testid=log-send]')).toHaveLength(1)
    expect(w.get('.full-foot [data-testid=log-send]').text()).toBe(t('visit.edit.save'))
  })

  it('CT-EDITV-02 Save with nothing changed sends nothing, and leaving then asks nothing [REQ-08]', async () => {
    const env = await visited({ comment: 'Best at low sun.', photo: true })
    const w = await edit(env)
    await save(w)
    expect([env.server.createCalls.length, env.server.withdrawCalls.length]).toEqual([1, 0])
    expect(await comments(env)).toEqual(['Best at low sun.'])
    expect(w.emitted('close')).toHaveLength(1)
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('visit.edit.saved')])
    const again = await edit(env)
    expect(useUiStore().toasts).toEqual([])
    await again.get('[data-testid=layer-back]').trigger('click')
    await settle()
    expect(useUiStore().dialog).toBeNull()
    expect(again.emitted('close')).toHaveLength(1)
  })

  it('CT-EDITV-03 a changed condition sends one new report, from where the person was at the time, and withdraws the old one; the page says it is saved and offers Share [REQ-08][REQ-14]', async () => {
    const env = await visited()
    const w = await edit(env)
    await w.get('[data-testid=log-cond-poor]').setValue(true)
    await save(w)
    await vi.waitFor(() => expect(env.server.withdrawCalls).toEqual([env.server.createCalls[0]]))
    expect(env.server.createCalls).toHaveLength(2)
    expect(reportOf(env, 1)).toMatchObject({ outcome: 'found', condition: 'poor', day: TODAY, presence: { band: 'at', distanceM: 25, accuracyM: 10 }, fix: { lat: 54.4514, lon: -2.99871, accuracyM: 8 } })
    const ui = useUiStore()
    expect(ui.currentToast?.text).toBe(t('visit.edit.saved'))
    ui.currentToast!.onAction!()
    expect(ui.top).toMatchObject({ kind: LAYER.SHARE, key: PLACE.id })
  })

  it('CT-EDITV-04 a changed comment goes as a new one and the old one is taken away; emptied, it is only taken away; neither sends a report [REQ-22]', async () => {
    const env = await visited({ comment: 'Best at low sun.' })
    const w = await edit(env)
    await field(w).setValue('Best at dusk.')
    await save(w)
    expect(await comments(env)).toEqual(['Best at dusk.'])
    const again = await edit(env)
    expect(value(again, 'comment-add-text')).toBe('Best at dusk.')
    await field(again).setValue('')
    await save(again)
    expect(await comments(env)).toEqual([])
    expect(env.server.createCalls).toHaveLength(1)
    // too short to be a comment: the person stays and nothing is lost
    const third = await edit(env)
    expect(third.get('[data-testid=comment-add-label]').text()).toBe(t('comment_add.title'))
    await field(third).setValue('x')
    await save(third)
    expect(third.get('[data-testid=comment-add-short]').text()).toBe(t('comment_add.short'))
    expect(third.emitted('close')).toBeUndefined()
  })

  it('CT-EDITV-05 a photo taken out goes only when the page is saved [REQ-22]', async () => {
    const env = await visited({ photo: true })
    const w = await edit(env)
    await w.get('[data-testid=log-photo-remove]').trigger('click')
    expect(w.findAll('[data-testid=log-photo]')).toHaveLength(0)
    expect(await env.access.photos!.mine({ placeId: PLACE.id })).toHaveLength(1)
    await save(w)
    expect(await env.access.photos!.mine({ placeId: PLACE.id })).toHaveLength(0)
    expect(env.server.createCalls).toHaveLength(1)
  })

  it('CT-EDITV-06 the date moves the mark and the report with it, no later than today; a visit over a year ago moves the mark alone [REQ-09]', async () => {
    const env = await visited()
    const marks = useMarksStore()
    const w = await edit(env)
    const date = w.get('[data-testid=card-visit-date]')
    expect(date.attributes('max')).toBe(TODAY)
    for (const bad of ['', '2026-12-09']) await date.setValue(bad)
    await date.setValue('2026-12-01')
    await save(w)
    expect(marks.visited.get(PLACE.id)?.on).toBe('2026-12-01')
    const moved = reportOf(env, 1)
    expect([moved.day, moved.condition, moved.presence, moved.fix]).toEqual(['2026-12-01', 'fair', { band: 'unknown' }, undefined])
    await vi.waitFor(() => expect(env.server.withdrawCalls).toHaveLength(1))
    const again = await edit(env)
    await again.get('[data-testid=card-visit-date]').setValue('2019-06-01')
    await save(again)
    expect(marks.visited.get(PLACE.id)?.on).toBe('2019-06-01')
    expect(env.server.createCalls).toHaveLength(2)
  })

  it('CT-EDITV-07 Remove this visit takes the mark off and closes the page, with an Undo that puts it back as it was [REQ-09]', async () => {
    const env = await visited()
    const marks = useMarksStore()
    const w = await edit(env)
    await w.get('[data-testid=card-visit-remove]').trigger('click')
    await settle()
    expect([marks.visited.has(PLACE.id), w.emitted('close')?.length]).toEqual([false, 1])
    const toast = useUiStore().currentToast!
    expect(toast.text).toBe(t('card.visit.removed'))
    toast.onAction!()
    await vi.waitFor(() => expect(marks.visited.get(PLACE.id)?.on).toBe(TODAY))
    expect(env.server.createCalls).toHaveLength(1)
  })

  it('CT-EDITV-08 left with something changed it asks first, by its own arrow and by Back; Carry on stays, Leave loses the changes and sends nothing [REQ-08]', async () => {
    const env = await visited({ comment: 'Best at low sun.' })
    const ui = useUiStore()
    const w = await edit(env)
    await field(w).setValue('Something else.')
    await w.get('[data-testid=layer-back]').trigger('click')
    expect([ui.dialog?.title, ui.dialog?.confirmLabel, ui.dialog?.cancelLabel]).toEqual([t('visit.edit.leave_title'), t('visit.edit.leave_drop'), t('visit.edit.leave_back')])
    ui.answerDialog('cancel')
    await settle()
    expect(w.emitted('close')).toBeUndefined()
    expect(value(w, 'comment-add-text')).toBe('Something else.')
    // Back, through the layer stack's guard
    await openLogVisit(ui, { placeId: PLACE.id, place: PLACE, flow: 'edit' }, env.access)
    void ui.askGuard()
    await settle()
    expect(ui.dialog?.title).toBe(t('visit.edit.leave_title'))
    ui.answerDialog('confirm')
    await settle()
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    await settle()
    expect(await comments(env)).toEqual(['Best at low sun.'])
    expect(env.server.createCalls).toHaveLength(1)
  })
})
