import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { sampleCard } from '~/lib/place/testkit'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import PlaceCardSheet from './PlaceCardSheet.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function open(o: Parameters<typeof makeContainerApp>[0] = {}, placeId = 'wd-q123') {
  const app = await makeContainerApp(o)
  const w = mount(PlaceCardSheet, { props: { placeId }, ...app.mountOptions })
  wrappers.push(w)
  await flushPromises()
  return { app, w }
}

describe('PlaceCardSheet', () => {
  it('CT-CARDSHEET-01 it reads the place and shows its name as the heading, with the facts and the credit [REQ-03]', async () => {
    const { w } = await open()
    expect(w.get('h2').text()).toBe('Sheepfold at Rydal')
    expect(w.find('[data-testid=layer-card]').exists()).toBe(true)
    expect(w.findAll('[data-fact]').length).toBeGreaterThan(3)
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Geograph')
    expect(w.get('[data-testid=card-data]').text()).toContain('Wikidata (CC0)')
  })

  it('CT-CARDSHEET-02 Mark as visited writes today with a snapshot, shows the done button, opens the visit flow in place of a snackbar (I-70), and survives a reload of the marks [REQ-09]', async () => {
    const { app, w } = await open()
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    await flushPromises()
    expect(app.user.visited.get('wd-q123')).toMatchObject({ visitedOn: '2026-12-09', snapName: 'Sheepfold at Rydal', snapLayer: 'sheepfolds', snapLat5: 5445123 })
    expect(w.get('[data-testid=card-visit-done]').text()).toBe(t('card.visit.done', { date: '9 Dec 2026' }))
    expect(useUiStore().currentToast).toBeFalsy()
    expect(useUiStore().top).toMatchObject({ kind: LAYER.LOG, key: 'wd-q123', props: { flow: 'visit' } })
    await app.marks.attach(app.user)
    expect(app.marks.visited.get('wd-q123')?.on).toBe('2026-12-09')
  })

  it('CT-CARDSHEET-03 the done button removes the visit with an Undo that puts it back [REQ-09]', async () => {
    const { app, w } = await open()
    await app.marks.markVisited({ placeId: 'wd-q123', name: 'Sheepfold at Rydal', layer: 'sheepfolds', lat5: 5445123, lon5: -299871 }, '2026-11-02')
    await flushPromises()
    await w.get('[data-testid=card-visit-done]').trigger('click')
    await flushPromises()
    expect(app.marks.visited.has('wd-q123')).toBe(false)
    const toast = useUiStore().currentToast!
    expect(toast.text).toBe(t('card.visit.removed'))
    toast.onAction!()
    await vi.waitFor(() => expect(app.marks.visited.get('wd-q123')?.on).toBe('2026-11-02'))
  })

  it('CT-CARDSHEET-04 Want to visit toggles, and the marks work with the network off [REQ-09]', async () => {
    const { app, w } = await open({ online: false })
    await w.get('[data-testid=card-want]').trigger('click')
    await flushPromises()
    expect(app.marks.wanted.has('wd-q123')).toBe(true)
    expect(w.get('[data-testid=card-want]').attributes('aria-pressed')).toBe('true')
    expect(app.user.wishlist.get('wd-q123')?.removed).toBe(0)
    await w.get('[data-testid=card-want]').trigger('click')
    await flushPromises()
    expect(app.marks.wanted.has('wd-q123')).toBe(false)
  })

  it('CT-CARDSHEET-05 offline the photo is a placeholder and its credit still shows [REQ-03][REQ-13]', async () => {
    const { w } = await open({ online: false })
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('[data-testid=card-photo-offline]').text()).toBe(t('card.photo_offline'))
    expect(w.get('[data-testid=card-credit]').text()).toContain('Jane Doe')
  })

  it('CT-CARDSHEET-06 the distance chip appears with a fix and opens Which way?; the photo opens the viewer [REQ-06]', async () => {
    const { app, w } = await open()
    expect(w.find('[data-testid=card-chip]').exists()).toBe(false)
    app.fakes.position.emit({ lat: 54.45117, lon: -3.0, accuracyM: 8, atMs: 1 })
    const { useLocationStore } = await import('~/stores/location')
    const loc = useLocationStore()
    await loc.refreshPermission()
    loc.start()
    app.fakes.position.emit({ lat: 54.45117, lon: -3.0, accuracyM: 8, atMs: 2 })
    await flushPromises()
    expect(w.get('[data-testid=card-chip]').text()).toMatch(/yd|mi/)
    await w.get('[data-testid=card-chip]').trigger('click')
    await w.get('[data-testid=card-photo]').trigger('click')
    const ui = useUiStore()
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.WAY, LAYER.VIEWER])
    expect(ui.layers[1]?.props).toEqual({ placeId: 'wd-q123', index: 0 })
  })

  it('CT-CARDSHEET-07 Directions asks which kind over the card; Open maps app goes through the links port [REQ-06]', async () => {
    const { app, w } = await open()
    await w.get('[data-testid=card-directions]').trigger('click')
    const ui = useUiStore()
    expect(ui.dialog).toMatchObject({ title: t('card.dir'), body: t('card.dir_body'), confirmLabel: t('card.dir_maps'), thirdLabel: t('card.dir_way'), cancelLabel: t('common.cancel') })
    ui.answerDialog('confirm')
    await flushPromises()
    expect(app.fakes.links.directionsFor).toEqual([{ lat: 54.45123, lon: -2.99871, name: 'Sheepfold at Rydal' }])
    expect(w.emitted('close')).toBeUndefined()
  })

  it('CT-CARDSHEET-07b Directions, then Which way? opens the arrow screen over the card; Cancel does nothing [REQ-06]', async () => {
    const { app, w } = await open()
    const ui = useUiStore()
    await w.get('[data-testid=card-directions]').trigger('click')
    ui.answerDialog('cancel')
    await flushPromises()
    expect(ui.layers.map((l) => l.kind)).toEqual([])
    expect(app.fakes.links.directionsFor).toEqual([])
    await w.get('[data-testid=card-directions]').trigger('click')
    ui.answerDialog('third')
    await flushPromises()
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.WAY])
    expect(ui.layers[0]?.props).toEqual({ placeId: 'wd-q123' })
    expect(app.fakes.links.directionsFor).toEqual([])
    expect(w.emitted('close')).toBeUndefined()
  })

  it('CT-CARDSHEET-08 Hide switches the place\'s layer off, closes the card and offers Undo; the card has no Show on map [REQ-04]', async () => {
    const { w } = await open()
    expect(w.find('[data-testid=card-zoom]').exists()).toBe(false)
    const filters = useFiltersStore()
    const layer = { key: 'sheepfolds', defaultOn: true }
    expect(filters.layerOn(layer)).toBe(true)
    expect(w.get('[data-testid=card-hide]').text()).toBe(t('card.hide', { layer: 'sheepfolds' }))
    await w.get('[data-testid=card-hide]').trigger('click')
    expect(filters.layerOn(layer)).toBe(false)
    expect(w.emitted('close')).toHaveLength(1)
    const ui = useUiStore()
    expect(ui.currentToast?.text).toBe(t('list.layer_off', { layer: 'Sheepfolds' }))
    ui.currentToast?.onAction?.()
    expect(filters.layerOn(layer)).toBe(true)
  })

  it('CT-CARDSHEET-08b with the layer already off, the card has no Hide button [REQ-04]', async () => {
    const { w } = await open()
    useFiltersStore().setLayer('sheepfolds', false)
    await flushPromises()
    expect(w.find('[data-testid=card-hide]').exists()).toBe(false)
  })

  it('CT-CARDSHEET-09 More info opens the link online, and says it needs a connection offline [REQ-03]', async () => {
    const on = await open()
    await on.w.get('[data-testid=card-more]').trigger('click')
    await flushPromises()
    expect(on.app.fakes.links.opened).toEqual(['https://www.wikidata.org/wiki/q123'])
    const off = await open({ online: false })
    await off.w.get('[data-testid=card-more]').trigger('click')
    await flushPromises()
    expect(off.app.fakes.links.opened).toEqual([])
    expect(useUiStore().currentToast?.text).toBe(t('card.more_offline'))
  })

  it('CT-CARDSHEET-10 a place the filters hide shows the line that says so [REQ-03][REQ-04]', async () => {
    const app = await makeContainerApp({ withPlace: false })
    app.db.add(sampleCard({ place: { id: 'x-1', n: 9, layer: 1, tier: 2 } }))
    const w = mount(PlaceCardSheet, { props: { placeId: 'x-1' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=card-hidden]').text()).toBe(t('card.hidden'))
  })

  it('CT-CARDSHEET-11 a place that left the map shows its saved name and the removed line, with the two marks and no map actions [REQ-09]', async () => {
    const app = await makeContainerApp({ withPlace: false })
    await app.marks.markVisited({ placeId: 'gone-1', name: 'Lost cairn', layer: 'sheepfolds', lat5: 1, lon5: 2 }, '2026-10-01')
    const w = mount(PlaceCardSheet, { props: { placeId: 'gone-1' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('h2').text()).toBe('Lost cairn')
    expect(w.get('[data-testid=card-removed]').text()).toBe(t('card.removed'))
    for (const gone of ['card-directions', 'card-hide', 'card-zoom']) expect(w.find(`[data-testid=${gone}]`).exists()).toBe(false)
    expect(w.get('[data-testid=card-visit-done]').text()).toContain('1 Oct 2026')
    await w.get('[data-testid=card-want]').trigger('click')
    await flushPromises()
    expect(app.marks.wanted.has('gone-1')).toBe(true)
    expect(app.user.wishlist.get('gone-1')).toMatchObject({ snapName: 'Lost cairn', snapLat5: 1 })
  })

  it('CT-CARDSHEET-12 a place id that was renamed in a data update opens under its new id [REQ-09]', async () => {
    const app = await makeContainerApp()
    app.db.aliasMap.set('old-id', 'wd-q123')
    const w = mount(PlaceCardSheet, { props: { placeId: 'old-id' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('h2').text()).toBe('Sheepfold at Rydal')
  })

  it('CT-CARDSHEET-13 the layer key is used when no placeId prop is given, and the close button closes [REQ-03]', async () => {
    const app = await makeContainerApp()
    const w = mount(PlaceCardSheet, { props: { layerKey: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('h2').text()).toBe('Sheepfold at Rydal')
    await w.get('[data-testid=sheet-close]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-CARDSHEET-14 "Couldn\'t find it" opens the whole report form over the card; Mark as visited opens the visit flow, and so does Add photos or info once visited (I-70) [REQ-08][REQ-09]', async () => {
    const { w } = await open()
    const ui = useUiStore()
    await w.get('[data-testid=card-log]').trigger('click')
    expect(ui.top).toMatchObject({ kind: LAYER.LOG, key: 'wd-q123', props: { placeId: 'wd-q123', flow: 'report', place: { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871], approx: false } } })
    ui.closeLayer(LAYER.LOG)
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    await flushPromises()
    expect(ui.top).toMatchObject({ kind: LAYER.LOG, key: 'wd-q123', props: { flow: 'visit' } })
    ui.closeLayer(LAYER.LOG)
    await w.get('[data-testid=card-visit-more]').trigger('click')
    await flushPromises()
    expect(ui.top).toMatchObject({ kind: LAYER.LOG, key: 'wd-q123', props: { flow: 'visit' } })
  })
})

describe('PlaceCardSheet signed out (I-25)', () => {
  it('CT-CARDSHEET-15 signed out, the buttons stay with a note; Mark as visited goes to sign-in and the mark is made once signed in [REQ-09]', async () => {
    const { app, w } = await open({ signedIn: false })
    expect(w.get('[data-testid=card-signin-note]').text()).toBe(t('card.signin_note'))
    expect(w.find('[data-testid=card-visit-mark]').exists()).toBe(true)
    expect(w.find('[data-testid=card-want]').exists()).toBe(true)
    expect(w.find('[data-testid=card-log]').exists()).toBe(true)
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    await flushPromises()
    expect(app.signInScreens).toEqual(['marks'])
    expect(app.user.visited.get('wd-q123')).toMatchObject({ visitedOn: '2026-12-09' })
    expect(w.find('[data-testid=card-signin-note]').exists()).toBe(false)
  })

  it('CT-CARDSHEET-16 signed out and back without signing in: Mark as visited, Want to visit and Log a visit write nothing and open nothing [REQ-09][REQ-08]', async () => {
    const { app, w } = await open({ signedIn: false, signInResult: false })
    const ui = useUiStore()
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    await w.get('[data-testid=card-want]').trigger('click')
    await w.get('[data-testid=card-log]').trigger('click')
    await flushPromises()
    expect(app.signInScreens).toEqual(['marks', 'marks', 'report'])
    expect(app.user.log).toEqual([])
    expect(ui.has(LAYER.LOG)).toBe(false)
    expect(w.get('[data-testid=card-want]').attributes('aria-pressed')).toBe('false')
    expect(ui.currentToast).toBeFalsy()
  })

  it('CT-CARDSHEET-17 signed out, Log a visit asks for sign-in before the sheet opens, and opens once signed in [REQ-08][REQ-09]', async () => {
    const { app, w } = await open({ signedIn: false })
    const ui = useUiStore()
    await w.get('[data-testid=card-log]').trigger('click')
    await flushPromises()
    expect(app.signInScreens).toEqual(['report'])
    expect(ui.top).toMatchObject({ kind: LAYER.LOG, key: 'wd-q123' })
  })

  it('CT-CARDSHEET-18 a copy with no server address says marking is not switched on [REQ-09]', async () => {
    const { w } = await open({ signedIn: false, configured: false })
    expect(w.get('[data-testid=card-noserver-note]').text()).toBe(t('card.noserver_note'))
    expect(w.find('[data-testid=card-signin-note]').exists()).toBe(false)
  })
})
