// The form of Add a place (new-places.md section 2 step 5, ux.md S-26): where it is with Change, the places already nearby with
// "This is the one", the open layers and "I am not sure" with the closed line, the name and note rules, the day, the tick for
// the phone's position only for a place put by hand, Send. CT-PLACE-03.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { fmtDistance } from '@rocks/core/format'
import { LAYER } from '@rocks/core/nav'
import { todayLocal } from '@rocks/core/places'
import type { Fix } from '@rocks/core/ports'
import { OPEN_LAYERS, PLACE_AGREEMENT_PREF, PLACE_AGREEMENT_VERSION, makePlaceAgreement, type NearbyPlace, type ProposalPos } from '@rocks/core/proposals'
import { hasText, t } from '@rocks/core/text'
import { layerChoices } from '~/lib/places/form'
import { useBrowseStore } from '~/lib/list/browse'
import { fakeBrowse, LAYERS, MemoryPlaces } from '~/lib/list/fixtures'
import { CID, FakePlaceOutbox } from '~/lib/places/testkit'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import AddPlaceLayer from './AddPlaceLayer.vue'

const BY_HAND: ProposalPos = { lat: 54.45123, lon: -2.99872, method: 'map' }
const BY_GPS: ProposalPos = { lat: 54.45123, lon: -2.99872, method: 'gps', accuracyM: 7 }
const WELL: NearbyPlace = { id: 'wd-q1', name: 'Angel well', layer: 'wells', distM: 40, n: 5 }
const MINE: NearbyPlace = { id: `ir-${CID.b}`, name: 'Trough by the gate', layer: null, distM: 90, clientId: CID.b }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}

interface Opened {
  env: StoreEnv
  w: VueWrapper
  outbox: FakePlaceOutbox
  flown: [number, number, number][]
}
async function open(o: { pos?: ProposalPos; nearby?: NearbyPlace[] } = {}): Promise<Opened> {
  const env = await makeStoreEnv({ places: true })
  const outbox = new FakePlaceOutbox()
  outbox.nearbyRows = o.nearby ?? []
  env.access.places = outbox.asOutbox()
  env.access.placesOn.value = true
  await env.services.prefs.set(PLACE_AGREEMENT_PREF, makePlaceAgreement(env.fakes.clock.now() - 1000, env.access.accountId()!))
  // the data's own version; the browse seam's carries a change counter after it ("v#n"), which is not a data version
  const places = new MemoryPlaces([])
  Object.defineProperty(places, 'info', { value: { layers: LAYERS, dataVersion: '2026-11-30.0.6c13c002' }, writable: true, configurable: true })
  useBrowseStore().attach(fakeBrowse(places, { dataVersion: '2026-11-30.0.6c13c002#2' }).source)
  const flown: [number, number, number][] = []
  useMapStore().bind({ flyTo: (p, z) => flown.push([p[0], p[1], z]), fit: () => undefined, zoomBy: () => undefined, reveal: () => undefined })
  const w = mount(AddPlaceLayer, { props: { pos: o.pos ?? BY_HAND }, global: env.global, attachTo: document.body })
  wrappers.push(w)
  await settle()
  return { env, w, outbox, flown }
}
function giveFix(env: StoreEnv, o: Partial<Fix> = {}): void {
  const loc = useLocationStore()
  loc.state = { ...loc.state, permission: 'granted', fix: { lat: 54.45133, lon: -2.99872, accuracyM: 8, atMs: env.fakes.clock.now(), ...o } }
}
async function fill(w: VueWrapper, o: { layer?: string; name?: string; note?: string } = {}): Promise<void> {
  await w.get(`[data-testid=propose-layer-${o.layer ?? 'wells'}]`).setValue(true)
  await w.get('[data-testid=propose-name]').setValue(o.name ?? 'Trough by the lych gate')
  await w.get('[data-testid=propose-note]').setValue(o.note ?? 'A stone trough under the holly, left of the gate.')
}
const send = async (w: VueWrapper): Promise<void> => {
  await w.get('[data-testid=propose-send]').trigger('click')
  await settle()
}

describe('the form of Add a place (CT-PLACE-03)', () => {
  it('CT-PLACE-03 the places already nearby are listed with their layer and distance, one\'s own reading "You added this"; with none, nothing within 150 m [REQ-23]', async () => {
    const { w } = await open({ nearby: [WELL, MINE] })
    const units = useSettingsStore().units
    expect(w.get(`[data-testid=propose-near-${WELL.id}]`).text()).toContain(t('propose.near_row', { name: 'Angel well', layer: 'Holy wells', distance: fmtDistance(40, units) }))
    expect(w.get(`[data-testid=propose-same-${WELL.id}]`).text()).toBe(t('propose.near_same'))
    expect(w.get(`[data-testid=propose-near-${MINE.id}]`).text()).toContain(t('propose.near_row', { name: 'Trough by the gate', layer: t('place_mine.layer_none'), distance: fmtDistance(90, units) }))
    expect(w.get(`[data-testid=propose-same-${MINE.id}]`).text()).toBe(t('propose.near_mine'))
    expect(w.get(`[data-testid=propose-near-${MINE.id}] .mini-pin`).classes()).toContain('square')
    expect(w.text()).toContain(t('propose.near_hint'))
    const none = await open()
    expect(none.w.get('[data-testid=propose-near-none]').text()).toBe(t('propose.near_none', { distance: fmtDistance(150, units) }))
  })

  it('CT-PLACE-03 "This is the one" with nothing typed throws the form away, opens that place\'s card and says to log a visit there [REQ-23]', async () => {
    const { w } = await open({ nearby: [WELL, MINE] })
    await w.get(`[data-testid=propose-same-${WELL.id}]`).trigger('click')
    await settle()
    const ui = useUiStore()
    expect(w.emitted('close')).toHaveLength(1)
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.CARD, key: WELL.id, props: { placeId: WELL.id } })
    expect(ui.toasts.map((x) => x.text)).toEqual([t('propose.same_snack')])
  })

  it('CT-PLACE-03 one\'s own place nearby opens its own card [REQ-23]', async () => {
    const { w } = await open({ nearby: [WELL, MINE] })
    await w.get(`[data-testid=propose-same-${MINE.id}]`).trigger('click')
    await settle()
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.CARD, key: `ir-${CID.b}` })
    expect(useUiStore().toasts).toEqual([])
  })

  it('CT-PLACE-03 "This is the one" with something typed asks first; Carry on keeps the form, Throw it away goes to the card [REQ-23]', async () => {
    const { w } = await open({ nearby: [WELL] })
    await w.get('[data-testid=propose-name]').setValue('Trough')
    await w.get(`[data-testid=propose-same-${WELL.id}]`).trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('propose.discard_title'), body: t('propose.discard_body'), confirmLabel: t('propose.discard_drop'), cancelLabel: t('propose.discard_back') }))
    ui.answerDialog('cancel')
    await settle()
    expect(w.emitted('close')).toBeUndefined()
    expect(ui.has(LAYER.CARD)).toBe(false)
    await w.get(`[data-testid=propose-same-${WELL.id}]`).trigger('click')
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('confirm')
    await settle()
    expect(w.emitted('close')).toHaveLength(1)
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.CARD, key: WELL.id })
  })

  it('CT-PLACE-03 the layers are the open ones in the data\'s order and "I am not sure", with the closed line; one must be chosen [REQ-23]', async () => {
    const { w, outbox } = await open()
    const keys = w.findAll('[data-testid^=propose-layer-]').map((x) => x.attributes('data-testid')).filter((k) => k !== 'propose-layer-need')
    // the fixture data's layers: art (closed: not a key open to proposals), wells and rocks (open)
    expect(keys).toEqual(['propose-layer-wells', 'propose-layer-rocks', 'propose-layer-unsure', 'propose-layer-closed'])
    // Each row says what belongs in the layer, in words written for someone adding a place; never the data's own
    // description, which says where the map's existing places came from (the owner, 10 December 2026: "If you are
    // adding, you don't need source info for the existing ones").
    const rows = w.findAll('[data-testid=propose-layer] label.layer-row').map((r) => r.text())
    expect(rows[0]).toContain(t('propose.what.wells'))
    expect(rows[1]).toContain(t('propose.what.rocks'))
    expect(w.get('[data-testid=propose-layer]').text()).not.toContain('Springs with a story')
    expect(w.get('[data-testid=propose-layer-closed]').text()).toBe(t('propose.layer_closed'))
    await w.get('[data-testid=propose-name]').setValue('Trough by the lych gate')
    await w.get('[data-testid=propose-note]').setValue('A stone trough under the holly, left of the gate.')
    await send(w)
    expect(w.get('[data-testid=propose-layer-need]').text()).toBe(t('propose.layer_need'))
    expect(outbox.added).toEqual([])
    await w.get('[data-testid=propose-layer-unsure]').setValue(true)
    await send(w)
    expect(outbox.added).toHaveLength(1)
    expect(outbox.added[0]!.layer).toBeNull()
  })

  it('CT-PLACE-03 every layer open to new places has its own line saying what belongs in it; a layer without one shows its name alone, never the data\'s description [REQ-23]', () => {
    for (const key of OPEN_LAYERS) expect(hasText(`propose.what.${key}`), `propose.what.${key}`).toBe(true)
    const row = (key: string) => ({ ...LAYERS[1]!, key, name: 'A layer', description: 'Places found from somebody\'s photos. Positions are where the photo was taken.' })
    const made = layerChoices(OPEN_LAYERS.map(row))
    expect(made.map((c) => c.key)).toEqual([...OPEN_LAYERS])
    for (const c of made) {
      expect(c.description.length).toBeGreaterThan(10)
      expect(c.description).not.toContain('photos')
    }
    expect(made.find((c) => c.key === 'greenman')!.description).toBe(t('propose.what.greenman'))
  })

  it('CT-PLACE-03 the name needs 2 to 120 characters with no web or email address; the note at least 10 [REQ-23]', async () => {
    const { w, outbox } = await open()
    await fill(w, { name: 'A', note: 'Short' })
    await send(w)
    expect(w.get('[data-testid=propose-name-bad]').text()).toBe(t('propose.name_bad'))
    expect(w.get('[data-testid=propose-note-bad]').text()).toBe(t('propose.note_short'))
    for (const bad of ['see www.example.org', 'me@example.org', 'https://x.example']) {
      await w.get('[data-testid=propose-name]').setValue(bad)
      await send(w)
      expect(w.get('[data-testid=propose-name-bad]').text()).toBe(t('propose.name_bad'))
    }
    expect(outbox.added).toEqual([])
    await fill(w)
    await send(w)
    expect(w.find('[data-testid=propose-name-bad]').exists()).toBe(false)
    expect(outbox.added).toHaveLength(1)
  })

  it('CT-PLACE-03 a place put by hand has the tick for the phone\'s position, on by default, and sends the fix; unticked, none [REQ-23][REQ-14]', async () => {
    const a = await open()
    giveFix(a.env)
    await settle()
    expect((a.w.get('[data-testid=propose-fix-send]').element as HTMLInputElement).checked).toBe(true)
    expect(a.w.get('[data-testid=propose-fix-line]').text()).toBe(t('propose.fix_hint', { n: 8 }))
    await fill(a.w)
    await send(a.w)
    expect(a.outbox.added[0]!.fix).toEqual({ lat: 54.45133, lon: -2.99872, accuracyM: 8 })
    expect(a.outbox.added[0]!.pos).toEqual(BY_HAND)

    const b = await open()
    giveFix(b.env)
    await settle()
    await b.w.get('[data-testid=propose-fix-send]').setValue(false)
    await fill(b.w)
    await send(b.w)
    expect(b.outbox.added[0]!.fix).toBeNull()
  })

  it('CT-PLACE-03 with no recent fix the line says none is sent [REQ-23][REQ-14]', async () => {
    const { w, env } = await open()
    giveFix(env, { atMs: env.fakes.clock.now() - 600_000 })
    await settle()
    expect(w.get('[data-testid=propose-fix-line]').text()).toBe(t('propose.fix_none'))
  })

  it('CT-PLACE-03 a place from the phone\'s position has no tick and sends no separate fix: the position is the fix [REQ-23][REQ-14]', async () => {
    const { w, env, outbox } = await open({ pos: BY_GPS })
    giveFix(env)
    await settle()
    expect(w.get('[data-testid=propose-where-line]').text()).toBe(t('propose.where_gps', { n: 7 }))
    expect(w.find('[data-testid=propose-fix-row]').exists()).toBe(false)
    expect(w.find('[data-testid=propose-fix-line]').exists()).toBe(false)
    await fill(w)
    await send(w)
    expect(outbox.added[0]!.fix).toBeNull()
    expect(outbox.added[0]!.pos).toEqual(BY_GPS)
  })

  it('CT-PLACE-03 Send saves the place with a new id, the list seen, the agreement and the tick, and closes onto the map on its pin [REQ-23]', async () => {
    const { w, env, outbox, flown } = await open({ nearby: [WELL, MINE] })
    await fill(w)
    await w.get('[data-testid=propose-also-visited]').setValue(false)
    await send(w)
    expect(outbox.added).toHaveLength(1)
    const i = outbox.added[0]!
    expect(i.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(i).toMatchObject({
      layer: 'wells',
      name: 'Trough by the lych gate',
      note: 'A stone trough under the holly, left of the gate.',
      day: todayLocal(env.fakes.clock),
      // own proposals of no layer are left out of what is sent (CU-PLACE-03)
      nearby: [{ id: WELL.id, name: 'Angel well', layer: 'wells', distM: 40 }],
      agreement: { version: PLACE_AGREEMENT_VERSION, atMs: env.fakes.clock.now() - 1000 },
      dataVersion: '2026-11-30.0.6c13c002',
      alsoVisited: false,
    })
    expect(w.emitted('close')).toHaveLength(1)
    expect(flown.at(-1)).toEqual([BY_HAND.lat, BY_HAND.lon, 17])
    const words = useConnectivityStore().online ? t('propose.saved') : t('propose.saved_offline')
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([words])
  })

  it('CT-PLACE-03 Change goes back into pick mode with the form kept, and the new position replaces the old [REQ-23]', async () => {
    const { w } = await open()
    await w.get('[data-testid=propose-name]').setValue('Trough by the lych gate')
    await w.get('[data-testid=propose-where-change]').trigger('click')
    const ui = useUiStore()
    const pick = ui.layers.at(-1)!
    expect(pick).toMatchObject({ kind: LAYER.PICK, props: { mode: 'new', start: [BY_HAND.lat, BY_HAND.lon] } })
    ;(pick.props.onPlaced as (p: ProposalPos) => void)(BY_GPS)
    await settle()
    expect(w.get('[data-testid=propose-where-line]').text()).toBe(t('propose.where_gps', { n: 7 }))
    expect((w.get('[data-testid=propose-name]').element as HTMLInputElement).value).toBe('Trough by the lych gate')
  })

  it('CT-PLACE-03 review 7: Change hides the form and lets go of the map, so it moves under the cross; the map is held again, and the form shown, when pick mode closes [REQ-23]', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<main data-map-root data-testid="test-map-root"></main>')
    const mapRoot = document.querySelector('[data-testid="test-map-root"]') as HTMLElement
    try {
      const { w } = await open()
      expect(mapRoot.hasAttribute('inert')).toBe(true)
      await w.get('[data-testid=propose-where-change]').trigger('click')
      await settle()
      const ui = useUiStore()
      expect(ui.has(LAYER.PICK)).toBe(true)
      expect((w.get('[data-testid=layer-propose]').element as HTMLElement).style.display).toBe('none')
      expect(mapRoot.hasAttribute('inert')).toBe(false)
      ui.closeTop()
      await settle()
      expect((w.get('[data-testid=layer-propose]').element as HTMLElement).style.display).toBe('')
      expect(mapRoot.hasAttribute('inert')).toBe(true)
    } finally {
      mapRoot.remove()
    }
  })

  it('CT-PLACE-03 Back with something typed asks before throwing it away; with nothing typed it closes [REQ-23]', async () => {
    const a = await open()
    await a.w.get('[data-testid=layer-back]').trigger('click')
    await settle()
    expect(a.w.emitted('close')).toHaveLength(1)
    const b = await open()
    await b.w.get('[data-testid=propose-note]').setValue('Something')
    await b.w.get('[data-testid=layer-back]').trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('propose.discard_title') }))
    ui.answerDialog('confirm')
    await settle()
    expect(b.w.emitted('close')).toHaveLength(1)
    expect(b.outbox.added).toEqual([])
  })
})
