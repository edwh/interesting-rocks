import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Report } from '@rocks/core/api'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { serverError } from '~/lib/account/fake'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useReportsStore } from '~/stores/reports'
import { useUiStore } from '~/stores/ui'
import LogVisitLayer from './LogVisitLayer.vue'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function show(env: StoreEnv, o: { flow?: 'visit'; ready?: string } = {}): Promise<VueWrapper> {
  const w = mount(LogVisitLayer, { props: { placeId: PLACE.id, place: PLACE, flow: o.flow ?? 'report' }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find(`[data-testid="${o.ready ?? 'log-form'}"]`).exists()).toBe(true))
  return w
}

/** The fix the phone has: 20 m from the place, ±8 m, just now. */
function standAtPlace(env: StoreEnv): void {
  env.fakes.position.emit({ lat: PLACE.pos[0] + 20 / 111195, lon: PLACE.pos[1], accuracyM: 8, atMs: env.fakes.clock.now() })
}

async function fillFound(w: VueWrapper): Promise<void> {
  await w.get('[data-testid="log-outcome-found"]').setValue(true)
  await w.get('[data-testid="log-note"]').setValue('Moss on the top stones.')
}

const sentReport = (env: StoreEnv, id: string): Report => JSON.parse(env.server.stored.get(id)!.text) as Report

describe('LogVisitLayer', () => {
  it('CT-LOGL-01 signed in and online: one tap sends the report once with presence and, since decision I-31, the phone\'s position by default, then closes with log.sent [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await flushPromises()
    standAtPlace(env)
    await fillFound(w)
    await vi.waitFor(() => expect(w.get('[data-testid="log-presence"]').text()).toMatch(/^You're at the place/))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toHaveLength(1)
    const r = sentReport(env, env.server.createCalls[0]!)
    expect(r.presence).toEqual({ band: 'at', distanceM: 25, accuracyM: 10 })
    expect(r.position).toBeUndefined()
    expect(r.fix).toEqual({ lat: 54.45141, lon: -2.99871, accuracyM: 8 })
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('log.sent'))
  })

  it('CT-LOGL-08 the sheet says the position is sent with its accuracy; switched off, the report carries none and the next sheet opens switched off (I-31) [REQ-14][REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await flushPromises()
    standAtPlace(env)
    await fillFound(w)
    await vi.waitFor(() => expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.on', { n: 8 })))
    await w.get('[data-testid="log-fix-send"]').setValue(false)
    await vi.waitFor(() => expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.off')))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    const r = sentReport(env, env.server.createCalls[0]!)
    expect(r.fix).toBeUndefined()
    expect(r.presence).toEqual({ band: 'at', distanceM: 25, accuracyM: 10 })
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    const again = await show(env)
    await flushPromises()
    await again.get('[data-testid="log-outcome-not_found"]').setValue(true)
    await vi.waitFor(() => expect((again.get('[data-testid="log-fix-send"]').element as HTMLInputElement).checked).toBe(false))
    expect(again.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.off'))
  })

  it('CT-LOGL-09 with no up-to-date position the sheet says none will be sent, and the report carries none (I-31) [REQ-14]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await flushPromises()
    await fillFound(w)
    expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.none'))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(sentReport(env, env.server.createCalls[0]!).fix).toBeUndefined()
  })

  it('CT-LOGL-10 a position Android flags as mock gives presence unknown and the report carries no fix; a real one on the same phone does (api.md 8.0.2) [REQ-14][REQ-08]', async () => {
    const env = await makeStoreEnv()
    env.fakes.alerts.setAvailable(true)
    env.fakes.alerts.mockFix = true
    const w = await show(env)
    await flushPromises()
    standAtPlace(env)
    await fillFound(w)
    await vi.waitFor(() => expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.none')))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    const r = sentReport(env, env.server.createCalls[0]!)
    expect(r.presence).toEqual({ band: 'unknown' })
    expect(r.fix).toBeUndefined()
    expect(env.fakes.alerts.calls).toContain('lastFixMock')
    // the mock app is switched off: the next report has the real position
    env.fakes.alerts.mockFix = false
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    const again = await show(env)
    await flushPromises()
    standAtPlace(env)
    await again.get('[data-testid="log-outcome-not_found"]').setValue(true)
    await vi.waitFor(() => expect(again.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.on', { n: 8 })))
  })

  it('CT-LOGL-11 where the platform cannot tell (an iPhone, a browser) the position counts as real [REQ-14][REQ-08]', async () => {
    const env = await makeStoreEnv()
    env.fakes.alerts.setAvailable(true)
    env.fakes.alerts.mockFix = null
    const w = await show(env)
    await flushPromises()
    standAtPlace(env)
    await fillFound(w)
    await vi.waitFor(() => expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.on', { n: 8 })))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(sentReport(env, env.server.createCalls[0]!).presence).toMatchObject({ band: 'at' })
  })

  it('CT-LOGL-02 signed out (the sheet opens only signed in; this is the backstop if it is open): Send writes nothing, says sign-in is needed and stays open (I-25) [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv({ signedIn: false })
    env.access.signedIn.value = false
    const w = await show(env)
    await fillFound(w)
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(w.get('[data-testid="log-error"]').text()).toBe(t('log.signin_needed')))
    expect(w.emitted('close')).toBeUndefined()
    expect(env.server.createCalls).toEqual([])
    const store = useReportsStore()
    await store.refresh()
    expect(store.items).toEqual([])
  })

  it('CT-LOGL-03 offline: Save keeps the report on the phone, says log.saved and sends nothing [REQ-08][REQ-05]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    const { useConnectivityStore } = await import('~/stores/connectivity')
    useConnectivityStore().online = false
    await fillFound(w)
    expect(w.get('[data-testid="log-hint"]').text()).toBe(t('log.hint_offline'))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toEqual([])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('log.saved'))
    const store = useReportsStore()
    await store.refresh()
    expect(store.items.map((i) => i.status)).toEqual(['waiting'])
  })

  it('CT-LOGL-04 what is written is kept as a draft and reopens with every field [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await fillFound(w)
    await w.get('[data-testid="log-cond-fair"]').setValue(true)
    await flushPromises()
    w.unmount()
    wrappers = []
    const again = await show(env)
    expect((again.get('[data-testid="log-outcome-found"]').element as HTMLInputElement).checked).toBe(true)
    expect((again.get('[data-testid="log-cond-fair"]').element as HTMLInputElement).checked).toBe(true)
    expect((again.get('[data-testid="log-note"]').element as HTMLTextAreaElement).value).toBe('Moss on the top stones.')
  })

  it('CT-LOGL-05 Close with something entered asks first; Throw it away drops the draft [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await fillFound(w)
    await w.get('[data-testid="layer-back"]').trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('log.discard_title')))
    ui.answerDialog('third')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    await flushPromises()
    const store = useReportsStore()
    await vi.waitFor(async () => {
      await store.refresh()
      expect(store.items).toEqual([])
    })
  })

  it('CT-LOGL-06 a refusal for good stays open with its words and keeps what was written [REQ-08]', async () => {
    const env = await makeStoreEnv()
    env.server.createFails = serverError(409, 'too_many_for_place')
    const w = await show(env)
    await fillFound(w)
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(w.get('[data-testid="log-error"]').text()).toBe(t('log.err.too_many_for_place')))
    expect(w.emitted('close')).toBeUndefined()
    expect((w.get('[data-testid="log-note"]').element as HTMLTextAreaElement).value).toBe('Moss on the top stones.')
  })

  it('CT-LOGL-07 "Use my position" with a good fix puts it in the report with its accuracy; a rough one is refused [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env)
    await flushPromises()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-position-fixed"]').setValue(true)
    env.fakes.position.emit({ lat: PLACE.pos[0] + 80 / 111195, lon: PLACE.pos[1], accuracyM: 70, atMs: env.fakes.clock.now() })
    await flushPromises()
    await w.get('[data-testid="log-position-mine"]').trigger('click')
    await vi.waitFor(() => expect(w.get('[data-testid="log-position-message"]').text()).toBe(t('log.position.rough', { n: 70 })))
    env.fakes.position.emit({ lat: PLACE.pos[0] + 80 / 111195, lon: PLACE.pos[1], accuracyM: 6, atMs: env.fakes.clock.now() })
    await flushPromises()
    await w.get('[data-testid="log-position-mine"]').trigger('click')
    await vi.waitFor(() => expect(w.find('[data-testid="log-position-set"]').exists()).toBe(true))
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(sentReport(env, env.server.createCalls[0]!).position).toMatchObject({ method: 'gps', accuracyM: 6 })
  })

  it('CT-LOGL-40 "Use my position" on an iPhone: the phone asks at once, with no message of ours first (Apple 5.1.1(iv), I-100) [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    env.fakes.position.setPermission('prompt')
    env.fakes.position.asksPlainly = true
    const w = await show(env)
    await flushPromises()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-position-fixed"]').setValue(true)
    expect(env.fakes.position.requested).toBe(0)
    await w.get('[data-testid="log-position-mine"]').trigger('click')
    await vi.waitFor(() => expect(env.fakes.position.requested).toBe(1))
    expect(useUiStore(env.pinia).dialog).toBeNull()
  })

  // (the visit log is hidden meanwhile by the layer host, CU-NAV-20 and BE-PICK-01)
  it('CT-LOGL-12 review 7: "Choose on the map" lets go of the map, so it moves under the cross; the map is held again when pick mode closes [REQ-08]', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<main data-map-root data-testid="test-map-root"></main>')
    const mapRoot = document.querySelector('[data-testid="test-map-root"]') as HTMLElement
    try {
      const env = await makeStoreEnv()
      const w = await show(env)
      await flushPromises()
      expect(mapRoot.hasAttribute('inert')).toBe(true)
      await w.get('[data-testid="log-outcome-found"]').setValue(true)
      await w.get('[data-testid="log-position-fixed"]').setValue(true)
      await w.get('[data-testid="log-position-pick"]').trigger('click')
      await flushPromises()
      const ui = useUiStore()
      expect(ui.has(LAYER.PICK, PLACE.id)).toBe(true)
      expect(mapRoot.hasAttribute('inert')).toBe(false)
      ui.closeLayer(LAYER.PICK, PLACE.id)
      await flushPromises()
      expect(mapRoot.hasAttribute('inert')).toBe(true)
    } finally {
      mapRoot.remove()
    }
  })

  // ---- the visit flow after Mark as visited (decision I-70) ----

  it('CT-LOGL-13 the visit flow: no "What happened?", the mark is confirmed, and Skip still sends a found visit with presence, then says visit.sent [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env, { flow: 'visit' })
    await flushPromises()
    standAtPlace(env)
    expect(w.find('[data-testid="log-outcome"]').exists()).toBe(false)
    expect(w.find('[data-testid="log-day-change"]').exists()).toBe(false)
    expect(w.find('[data-testid="log-row-also-visited"]').exists()).toBe(false)
    expect(w.get('[data-testid="visit-done"]').text()).toBe(t('visit.done_today'))
    expect(w.get('[data-testid="log-visit-pitch"]').text()).toBe(t('visit.info.pitch'))
    expect(w.find('[data-testid="log-send"]').exists()).toBe(false)
    await vi.waitFor(() => expect(w.get('[data-testid="log-presence"]').text()).toMatch(/^You're at the place/))
    await w.get('[data-testid="log-skip"]').trigger('click')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(env.server.createCalls).toHaveLength(1)
    const r = sentReport(env, env.server.createCalls[0]!)
    expect(r.outcome).toBe('found')
    expect(r.presence?.band).toBe('at')
    // "saved", with Share, which opens Share your visit (ux.md S-29)
    const note = useUiStore().toasts.find((x) => x.text === t('visit.sent'))!
    expect(note.actionLabel).toBe(t('card.visit.share'))
    note.onAction!()
    expect(useUiStore().top).toMatchObject({ kind: LAYER.SHARE, key: PLACE.id, props: { placeId: PLACE.id } })
  })

  it('CT-LOGL-14 the visit flow: anything entered turns Skip into Send, and it goes with the visit [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env, { flow: 'visit' })
    await flushPromises()
    await w.get('[data-testid="log-note"]').setValue('Moss on the top stones.')
    expect(w.find('[data-testid="log-skip"]').exists()).toBe(false)
    await w.get('[data-testid="log-send"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    const r = sentReport(env, env.server.createCalls[0]!)
    expect([r.outcome, r.note]).toEqual(['found', 'Moss on the top stones.'])
  })

  it('CT-LOGL-15 the visit flow: Close sends the visit without asking, so every mark reaches the server [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env, { flow: 'visit' })
    await flushPromises()
    await w.get('[data-testid="log-note"]').setValue('Gate on the north side.')
    await w.get('[data-testid="layer-back"]').trigger('click')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect(useUiStore().dialog).toBeFalsy()
    expect(env.server.createCalls).toHaveLength(1)
    expect(sentReport(env, env.server.createCalls[0]!).note).toBe('Gate on the north side.')
  })

  it('CT-LOGL-16 the visit flow: taken away by the layer stack (Back) it still sends the visit once [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv()
    const w = await show(env, { flow: 'visit' })
    await flushPromises()
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(sentReport(env, env.server.createCalls[0]!).outcome).toBe('found')
  })

  it('CT-LOGL-17 the visit flow with photos on: photos first, with Skip; the visit sent from there carries no phone position, since its switch was never shown (I-31) [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const w = await show(env, { flow: 'visit', ready: 'visit-first' })
    await flushPromises()
    standAtPlace(env)
    expect(w.find('[data-testid="log-form"]').exists()).toBe(false)
    expect(w.get('[data-testid="visit-photos-pitch"]').text()).toBe(t('visit.photos.pitch'))
    expect(w.find('[data-testid="visit-next"]').exists()).toBe(false)
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    const r = sentReport(env, env.server.createCalls[0]!)
    expect(r.outcome).toBe('found')
    expect(r.fix).toBeUndefined()
  })

  it('CT-LOGL-18 the visit flow with photos on: Skip goes on to Add more info, where the position switch is shown and the fix goes [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv({ photos: true })
    const w = await show(env, { flow: 'visit', ready: 'visit-first' })
    await flushPromises()
    standAtPlace(env)
    const page = w.get('.full-body').element
    page.scrollTop = 400
    await w.get('[data-testid="visit-skip"]').trigger('click')
    await vi.waitFor(() => expect(w.find('[data-testid="log-form"]').exists()).toBe(true))
    expect(w.get('[data-testid="log-visit-head"]').text()).toBe(t('visit.info.head'))
    // the second step starts at its top, with its heading read out
    await vi.waitFor(() => expect(page.scrollTop).toBe(0))
    expect(document.activeElement).toBe(w.get('[data-testid="log-visit-head"]').element)
    await vi.waitFor(() => expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.on', { n: 8 })))
    await w.get('[data-testid="log-skip"]').trigger('click')
    await vi.waitFor(() => expect(env.server.createCalls).toHaveLength(1))
    expect(sentReport(env, env.server.createCalls[0]!).fix).toEqual({ lat: 54.45141, lon: -2.99871, accuracyM: 8 })
  })
})
