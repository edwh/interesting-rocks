// The person's own places in the list, in Your places and on their own card (new-places.md section 2 steps 6 and 8, ux.md
// S-07, S-08 and S-11): merged into the list by distance with the square mini pin, the badge and the state word; the tab
// "Added by you" with its empty words and Add a place; MyPlaceCard in each state with Remove and its dialog; a public place
// added through the app says so on its card. CT-PLACE-05.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { PLACE_AGREEMENT_PREF, makePlaceAgreement } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import { useBrowseStore } from '~/lib/list/browse'
import { fakeBrowse, MemoryPlaces, place } from '~/lib/list/fixtures'
import { makeContainerApp } from '~/lib/place/containerKit'
import { sampleCard } from '~/lib/place/testkit'
import { CID, FakePlaceOutbox, myRow } from '~/lib/places/testkit'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { useAccountStore } from '~/stores/account'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import ListSheet from '~/components/list/ListSheet.vue'
import YourPlacesPage from '~/components/marks/YourPlacesPage.vue'
import PlaceCardSheet from '~/components/place/PlaceCardSheet.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await flushPromises()
}

// ---- the list ------------------------------------------------------------------------------------------------------

const A = place({ id: 'a-gold', name: 'Sheepfold at Rydal', layer: 0, lat5: 5405000, lon5: -250000 })
const B = place({ id: 'b-well', name: 'Angel well', layer: 1, lat5: 5402000, lon5: -251000 })
const C = place({ id: 'c-well', name: 'Minor well', layer: 1, lat5: 5403000, lon5: -252000 })

async function openList(rows: ReturnType<typeof myRow>[], o: { placesOn?: boolean } = {}) {
  const env = await makeStoreEnv()
  env.access.places = new FakePlaceOutbox(rows).asOutbox()
  env.access.placesOn.value = o.placesOn ?? true
  const fake = fakeBrowse(new MemoryPlaces([A, B, C]))
  useBrowseStore().attach(fake.source)
  const filters = useFiltersStore()
  await filters.load()
  filters.setHighlights(false)
  const w = keep(mount(ListSheet, { attachTo: document.body, global: env.global }))
  await settle()
  return { env, w, filters, fake }
}
const ids = (w: VueWrapper) => w.findAll('[data-testid^=place-row-]').map((r) => r.attributes('data-testid')?.replace('place-row-', ''))

describe('one\'s own places in the list (CT-PLACE-05)', () => {
  it('CT-PLACE-05 in view, one\'s own places not yet on the map are merged into their layer by distance, with the square pin, the badge and the state word [REQ-23]', async () => {
    const { w } = await openList([
      myRow({ clientId: CID.a, lat5: 5404000, lon5: -250000 }),
      myRow({ clientId: CID.b, lat5: 5600000, lon5: -250000, name: 'Far away' }),
      myRow({ clientId: CID.c, onMap: 1, name: 'Already on the map' }),
    ])
    expect(ids(w)).toEqual(['a-gold', `ir-${CID.a}`, 'c-well', 'b-well'])
    const row = w.get(`[data-testid=place-row-ir-${CID.a}]`)
    expect(row.text()).toContain('Trough by the gate')
    expect(row.text()).toContain(t('place_mine.badge'))
    expect(row.text()).toContain(t('place_mine.state.pending'))
    expect(row.get('.mini-pin').classes()).toContain('square')
    expect(row.attributes('aria-label')).toContain(t('place_mine.badge'))
  })

  it('CT-PLACE-05 a tap on one\'s own row opens its own card [REQ-23]', async () => {
    const { w } = await openList([myRow({ clientId: CID.a, lat5: 5404000, lon5: -250000 })])
    await w.get(`[data-testid=place-row-ir-${CID.a}]`).trigger('click')
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.CARD, key: `ir-${CID.a}`, props: { placeId: `ir-${CID.a}` } })
  })

  it('CT-PLACE-05 near a start point they are merged by distance with their distance; never in search results or the want-to-visit list [REQ-23]', async () => {
    const { w, filters } = await openList([myRow({ clientId: CID.a, lat5: 5402100, lon5: -251000, layer: null })])
    filters.setNearPlace({ label: 'Here', ll: [54.02, -2.51] })
    await settle()
    expect(ids(w)).toEqual(['b-well', `ir-${CID.a}`, 'c-well', 'a-gold'])
    expect(w.get(`[data-testid=place-row-ir-${CID.a}]`).text()).toMatch(/yd|m\b|mi/)
    filters.clearNear()
    filters.setSearch('Trough')
    await settle()
    expect(ids(w)).not.toContain(`ir-${CID.a}`)
    filters.setSearch('')
    filters.setWantedOnly(true)
    await settle()
    expect(ids(w)).not.toContain(`ir-${CID.a}`)
  })

  it('CT-PLACE-05 with the server\'s switch off, places already added stay in the list [REQ-23]', async () => {
    const { w } = await openList([myRow({ clientId: CID.a, lat5: 5404000, lon5: -250000 })], { placesOn: false })
    expect(ids(w)).toContain(`ir-${CID.a}`)
    expect(w.find('[data-testid=list-add-missing]').exists()).toBe(false)
  })
})

// ---- Your places ---------------------------------------------------------------------------------------------------

async function container(rows: ReturnType<typeof myRow>[], o: { placesOn?: boolean } = {}) {
  const app = await makeContainerApp()
  const outbox = new FakePlaceOutbox(rows)
  Object.defineProperty(app.access, 'places', { value: outbox.asOutbox() })
  useAccountStore(app.pinia).placesOn = o.placesOn ?? true
  return { app, outbox }
}

describe('Your places, Added by you (CT-PLACE-05)', () => {
  it('CT-PLACE-05 with the switch off and nothing added, Your places has its two tabs as before [REQ-23]', async () => {
    const { app } = await container([], { placesOn: false })
    const w = keep(mount(YourPlacesPage, app.mountOptions))
    await settle()
    expect(w.findAll('[role=tab]').map((x) => x.attributes('data-testid'))).toEqual(['places-tab-visited', 'places-tab-wanted'])
  })

  it('CT-PLACE-05 the third tab is empty with its words and Add a place, which the page starts adding from [REQ-23]', async () => {
    const { app, outbox } = await container([])
    const w = keep(mount(YourPlacesPage, app.mountOptions))
    await settle()
    const tab = w.get('[data-testid=places-tab-added]')
    expect(tab.text()).toBe(t('places.tab_added', { n: 0 }))
    await tab.trigger('click')
    await settle()
    expect(w.get('[data-testid=places-empty]').text()).toBe(t('places.empty_added'))
    expect(outbox.news).toBe(1)
    await w.get('[data-testid=places-add]').trigger('click')
    expect(w.emitted('add-place')).toHaveLength(1)
  })

  it('CT-PLACE-05 the tab lists one\'s places newest first with the state word; a row opens its card; with the switch off the rows stay and Add a place goes [REQ-23]', async () => {
    const rows = [
      myRow({ clientId: CID.a, name: 'Older one', createdAt: 1000 }),
      myRow({ clientId: CID.b, name: 'Newer one', createdAt: 2000, state: 'sent', serverState: 'rejected', reason: 'private' }),
      myRow({ clientId: CID.c, name: 'On the map now', createdAt: 1500, serverState: 'accepted', onMap: 1 }),
    ]
    const { app } = await container(rows, { placesOn: false })
    const w = keep(mount(YourPlacesPage, { props: { initialTab: 'added' }, ...app.mountOptions }))
    await settle()
    expect(w.get('[data-testid=places-tab-added]').text()).toBe(t('places.tab_added', { n: 3 }))
    expect(w.findAll('[data-testid=places-rows] li button').map((r) => r.attributes('data-testid'))).toEqual([
      `places-row-ir-${CID.b}`, `places-row-ir-${CID.c}`, `places-row-ir-${CID.a}`,
    ])
    expect(w.get(`[data-testid=places-row-ir-${CID.b}]`).text()).toContain(t('place_mine.state.rejected', { reason: t('place_mine.reason.private') }))
    expect(w.get(`[data-testid=places-row-ir-${CID.c}]`).text()).toContain(t('place_mine.state.on_map'))
    expect(w.get(`[data-testid=places-row-ir-${CID.a}]`).text()).toContain(t('place_mine.badge'))
    expect(w.find('[data-testid=places-add]').exists()).toBe(false)
    await w.get(`[data-testid=places-row-ir-${CID.a}]`).trigger('click')
    expect(w.emitted('open-place')).toEqual([[`ir-${CID.a}`]])
  })
})

// ---- the proposal's own card ------------------------------------------------------------------------------------------

async function card(row: ReturnType<typeof myRow>, o: { agreed?: boolean } = {}) {
  const { app, outbox } = await container([row])
  if (o.agreed) await app.services.prefs.set(PLACE_AGREEMENT_PREF, makePlaceAgreement(app.clock.now(), app.access.accountId() ?? 'acct-test'))
  const w = keep(mount(PlaceCardSheet, { props: { placeId: `ir-${row.clientId}` }, ...app.mountOptions }))
  await settle()
  return { app, w, outbox }
}

describe('the proposal\'s own card (CT-PLACE-05)', () => {
  it('CT-PLACE-05 it shows the name, layer, badge, state, the day added, how it was placed and the note that only the checker sees; no marks or Log a visit [REQ-23][REQ-14]', async () => {
    const v1 = JSON.stringify({ note: 'A stone trough under the holly, left of the gate.', pos: { lat: 54.03, lon: -2.505, method: 'map' }, day: '2026-12-08', agreement: { version: 1, atMs: 5 } })
    const { w, outbox } = await card(myRow({ clientId: CID.a, layer: 'sheepfolds', createdAt: Date.UTC(2026, 11, 8, 10), body: v1 }))
    expect(w.get('h2').text()).toBe('Trough by the gate')
    const c = w.get('[data-testid=myplace-card]')
    expect(c.get('[data-testid=myplace-layer]').text()).toBe('Sheepfolds')
    expect(c.get('[data-testid=myplace-badge]').text()).toBe(t('place_mine.badge'))
    expect(c.get('[data-testid=myplace-state]').text()).toBe(t('place_mine.state.pending'))
    expect(c.get('[data-testid=myplace-added]').text()).toBe(t('place_mine.added_on', { date: '8 December 2026' }))
    expect(c.get('[data-testid=myplace-pos]').text()).toBe(t('place_mine.pos_map'))
    expect(c.get('[data-testid=myplace-note]').text()).toBe('A stone trough under the holly, left of the gate.')
    expect(c.text()).toContain(t('place_mine.note_head'))
    // sent under the first rules (agreement version 1 in its record): the note was to stay private
    expect(c.get('[data-testid=myplace-note-line]').text()).toBe(t('place_mine.note_private'))
    expect(c.find('[data-testid=card-directions]').exists()).toBe(true)
    for (const gone of ['card-way', 'card-visit', 'card-want', 'card-log', 'card-more', 'card-zoom', 'card-hide']) expect(c.find(`[data-testid=${gone}]`).exists()).toBe(false)
    expect(outbox.news).toBeGreaterThanOrEqual(1)
    // Directions asks which kind (ux.md S-08); Which way? opens the arrow screen for the person's own place
    await c.get('[data-testid=card-directions]').trigger('click')
    expect(useUiStore().dialog?.thirdLabel).toBe(t('card.dir_way'))
    useUiStore().answerDialog('third')
    await flushPromises()
    expect(useUiStore().layers.at(-1)).toMatchObject({
      kind: LAYER.WAY,
      key: `ir-${CID.a}`,
      props: { own: { name: 'Trough by the gate', lat5: 5403000, lon5: -250500, layerKey: 'sheepfolds' } },
    })
  })

  it('CT-PLACE-05 each state has its words: waiting, sending, failed with why, accepted with what was changed, refused with the reason [REQ-23]', async () => {
    const cases: [ReturnType<typeof myRow>, string, string | null][] = [
      [myRow({ state: 'queued', serverState: null, attempts: 0 }), t('place_mine.state.waiting'), null],
      [myRow({ state: 'queued', serverState: null, lastError: '{"code":"rate_limited","at":1}' }), t('place_mine.state.waiting'), t('propose.limit.day')],
      [myRow({ state: 'sending', serverState: null }), t('place_mine.state.sending'), null],
      [myRow({ state: 'failed', serverState: null, lastError: '{"code":"place_exists","at":1}' }), t('place_mine.state.failed'), t('propose.err.exists')],
      [myRow({ serverState: 'accepted', finalName: 'Lych gate trough' }), t('place_mine.state.accepted'), null],
      [myRow({ serverState: 'rejected', reason: 'exists' }), t('place_mine.state.rejected', { reason: t('place_mine.reason.exists') }), null],
      [myRow({ serverState: 'expired' }), t('place_mine.state.expired'), null],
      [myRow({ serverState: 'taken_down', reason: 'copied' }), t('place_mine.state.taken_down', { reason: t('place_mine.reason.copied') }), null],
    ]
    for (const [row, state, explain] of cases) {
      const { w } = await card(row)
      expect(w.get('[data-testid=myplace-state]').text()).toBe(state)
      if (explain === null) expect(w.find('[data-testid=myplace-explain]').exists()).toBe(false)
      else expect(w.get('[data-testid=myplace-explain]').text()).toBe(explain)
      w.unmount()
    }
    const { w } = await card(myRow({ serverState: 'accepted', finalName: 'Lych gate trough' }))
    expect(w.get('h2').text()).toBe('Lych gate trough')
    expect(w.get('[data-testid=myplace-changed]').text()).toBe(t('place_mine.changed', { what: t('place_mine.changed_name') }))
  })

  it('CT-PLACE-05 Remove asks with the body for its state and removes it [REQ-23][REQ-14]', async () => {
    const bodies: [ReturnType<typeof myRow>, string][] = [
      [myRow({ clientId: CID.a, state: 'queued', serverState: null, attempts: 0 }), 'place_mine.remove_unsent'],
      [myRow({ clientId: CID.b, serverState: 'rejected', reason: 'private' }), 'place_mine.remove_sent'],
      [myRow({ clientId: CID.c, serverState: 'accepted' }), 'place_mine.remove_accepted'],
    ]
    for (const [row, body] of bodies) {
      const { w, outbox } = await card(row)
      const ui = useUiStore()
      await w.get('[data-testid=myplace-remove]').trigger('click')
      await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('place_mine.remove_title'), body: t(body as never), confirmLabel: t('place_mine.remove_yes'), cancelLabel: t('place_mine.remove_no') }))
      ui.answerDialog('cancel')
      await settle()
      expect(outbox.removed).toEqual([])
      await w.get('[data-testid=myplace-remove]').trigger('click')
      await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
      ui.answerDialog('confirm')
      await settle()
      expect(outbox.removed).toEqual([row.clientId])
      expect(ui.toasts.map((x) => x.text)).toContain(t('place_mine.removed'))
      expect(w.emitted('close')).toHaveLength(1)
      w.unmount()
    }
  })

  it('CT-PLACE-05 a place sent under the rules that publish the note (agreement 2) says under the note that it is shown with the place once accepted and may be edited first [REQ-23][REQ-14]', async () => {
    const body = JSON.stringify({ note: 'A stone trough under the holly, left of the gate.', pos: { lat: 54.03, lon: -2.505, method: 'map' }, day: '2026-12-08', agreement: { version: 2, atMs: 5 } })
    const { w } = await card(myRow({ clientId: CID.a, body }))
    expect(w.get('[data-testid=myplace-note]').text()).toBe('A stone trough under the holly, left of the gate.')
    expect(w.get('[data-testid=myplace-note-line]').text()).toBe(t('place_mine.note_public'))
    expect(w.text()).not.toContain(t('place_mine.note_private'))
  })

  it('CT-PLACE-07 a place whose rules are not known (learnt from a list that gives no version) says neither line under the note; one learnt with version 2 says it is shown with the place [REQ-23][REQ-14]', async () => {
    const listed = (agreement?: { version: number }) =>
      JSON.stringify({ id: CID.a, placeId: `ir-${CID.a}`, state: 'pending', name: 'Trough by the gate', note: 'A stone trough under the holly, left of the gate.', pos: { lat: 54.03, lon: -2.505 }, day: '2026-12-08', ...(agreement ? { agreement } : {}) })
    for (const body of [listed(), myRow().body]) {
      const { w } = await card(myRow({ clientId: CID.a, body }))
      expect(w.get('[data-testid=myplace-note]').text()).toBe('A stone trough under the holly, left of the gate.')
      expect(w.find('[data-testid=myplace-note-line]').exists()).toBe(false)
      expect(w.text()).not.toContain(t('place_mine.note_private'))
      expect(w.text()).not.toContain(t('place_mine.note_public'))
      w.unmount()
    }
    const { w } = await card(myRow({ clientId: CID.a, body: listed({ version: 2 }) }))
    expect(w.get('[data-testid=myplace-note-line]').text()).toBe(t('place_mine.note_public'))
  })

  it('CT-PLACE-05 one refused because the rules changed offers Send again, which goes through the agreement and adds it again with a new id [REQ-23]', async () => {
    const row = myRow({ clientId: CID.a, state: 'failed', serverState: null, lastError: '{"code":"agreement_outdated","at":1}' })
    const { w, outbox } = await card(row)
    expect(w.get('[data-testid=myplace-explain]').text()).toBe(t('place_agree.changed'))
    await w.get('[data-testid=myplace-send-again]').trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.AGREE, props: { topic: 'places' } }))
    const agree = ui.layers.at(-1)!.props.onAnswer as (a: unknown) => void
    agree(makePlaceAgreement(5, 'acct-test'))
    await settle()
    expect(outbox.added).toHaveLength(1)
    expect(outbox.added[0]!.id).not.toBe(CID.a)
    expect(outbox.added[0]).toMatchObject({ name: 'Trough by the gate', layer: 'wells', note: 'A stone trough under the holly, left of the gate.', agreement: { version: 2, atMs: 5 } })
    expect(outbox.removed).toEqual([CID.a])
  })
})

// ---- a public place added through the app ---------------------------------------------------------------------------

describe('a public place added through the app (CT-PLACE-05)', () => {
  it('CT-PLACE-05 its card says it was added through Interesting Rocks, and by you when it was; an ordinary place says neither [REQ-23][REQ-13]', async () => {
    const id = `ir-${CID.a}`
    const { app } = await container([myRow({ clientId: CID.a, serverState: 'accepted', onMap: 1 })])
    app.db.add(sampleCard({ place: { id, n: 98, name: 'Trough by the gate' } }))
    app.db.add(sampleCard({ place: { id: `ir-${CID.b}`, n: 99, name: 'Someone else\'s' } }))
    const mine = keep(mount(PlaceCardSheet, { props: { placeId: id }, ...app.mountOptions }))
    await settle()
    expect(mine.find('[data-testid=myplace-card]').exists()).toBe(false)
    expect(mine.get('[data-testid=card-added-app]').text()).toBe(t('card.added_app'))
    expect(mine.get('[data-testid=card-added-by-you]').text()).toBe(t('card.added_by_you'))
    const other = keep(mount(PlaceCardSheet, { props: { placeId: `ir-${CID.b}` }, ...app.mountOptions }))
    await settle()
    expect(other.get('[data-testid=card-added-app]').text()).toBe(t('card.added_app'))
    expect(other.find('[data-testid=card-added-by-you]').exists()).toBe(false)
    const plain = keep(mount(PlaceCardSheet, { props: { placeId: 'wd-q123' }, ...app.mountOptions }))
    await settle()
    expect(plain.find('[data-testid=card-added-app]').exists()).toBe(false)
  })
})
