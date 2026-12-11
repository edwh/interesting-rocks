import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { MemoryFiles } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { useBrowseStore } from '~/lib/list/browse'
import { fakeBrowse, MemoryPlaces, place } from '~/lib/list/fixtures'
import { makeKit, mountWith } from '~/lib/list/testkit'
import type { Kit } from '~/lib/list/testkit'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import ListSheet from './ListSheet.vue'

const A = place({ id: 'a-gold', name: 'Sheepfold at Rydal', layer: 0, lat5: 5405000, lon5: -250000, place: 'Cumbria' })
const B = place({ id: 'b-well', name: 'Angel well', layer: 1, lat5: 5402000, lon5: -251000 })
const C = place({ id: 'c-well', name: 'Minor well', layer: 1, lat5: 5403000, lon5: -252000 })
const D = place({ id: 'd-rock', name: 'Angel rock', layer: 2, lat5: 5404000, lon5: -249000 })

let kit: Kit
let files: MemoryFiles
let wrappers: VueWrapper[] = []
beforeEach(() => {
  files = new MemoryFiles()
  kit = makeKit({ files })
  document.body.innerHTML = '<div data-map-root></div>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function openList(rows = [A, B, C, D], o: Parameters<typeof fakeBrowse>[1] = {}) {
  const places = new MemoryPlaces(rows)
  const fake = fakeBrowse(places, o)
  useBrowseStore().attach(fake.source)
  const filters = useFiltersStore()
  await filters.load()
  filters.setHighlights(false)
  const w = mountWith(kit, ListSheet, { attach: true })
  wrappers.push(w)
  await settle()
  return { w, fake, filters, places }
}
async function settle() {
  for (let i = 0; i < 6; i++) await flushPromises()
}
const advance = (ms: number) => (kit.clock as unknown as { advance(ms: number): void }).advance(ms)
const ids = (w: VueWrapper) => w.findAll('[data-testid^=place-row-]').map((r) => r.attributes('data-testid')?.replace('place-row-', ''))

describe('ListSheet', () => {
  it('CT-LIST-01 in view it shows the count line, the progress line with the visited number bold and rows under layer headings [REQ-03][REQ-04]', async () => {
    const { w } = await openList([A, B, C, D], { visited: new Map([['a-gold', '2026-12-05']]) })
    expect(w.get('h2').text()).toBe(t('list.title'))
    expect(w.get('[data-testid=list-count]').text()).toBe('3 in view')
    const progress = w.get('[data-testid=list-progress]')
    expect(progress.text()).toBe('Visited 1 of the 3 places shown')
    expect(progress.find('b').text()).toBe('1')
    expect(progress.attributes('role')).toBe('progressbar')
    expect(ids(w)).toEqual(['a-gold', 'c-well', 'b-well'])
    expect(w.findAll('[data-testid=layer-heading]').map((h) => h.text())).toEqual(['Andy Goldsworthy · 1', 'Holy wells · 2'])
  })

  it('CT-LIST-02 each mode has its own empty message [REQ-03][REQ-04]', async () => {
    const view = await openList([], {})
    expect(view.w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_view'))
    view.filters.setSearch('zzzz')
    await settle()
    expect(view.w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_search'))
    view.filters.setSearch('')
    view.filters.setNearPlace({ label: 'Nowhere', ll: [58, -5] })
    await settle()
    expect(view.w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_near'))
    view.filters.clearNear()
    view.filters.setWantedOnly(true)
    await settle()
    expect(view.w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_wanted'))
    view.filters.setNearPlace({ label: 'Nowhere', ll: [58, -5] })
    await settle()
    expect(view.w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_wanted_near'))
  })

  it('CT-LIST-03 the hidden-by-filters line has the right plural and the Search everything link widens the search [REQ-04]', async () => {
    const { w, filters } = await openList([A, B, C, D])
    filters.setSearch('angel')
    await settle()
    expect(w.get('[data-testid=list-hidden-more]').text()).toContain(t('list.hidden_more_one'))
    expect(ids(w)).toEqual(['b-well'])
    await w.get('[data-testid=list-hidden-show]').trigger('click')
    await settle()
    expect(ids(w)).toEqual(['b-well', 'd-rock'])
    expect(w.find('[data-testid=list-hidden-more]').exists()).toBe(false)
    expect((w.get('[data-testid=list-scope-all]').element as HTMLInputElement).checked).toBe(true)
  })

  it('CT-LIST-04 the scope choice shows only with search text and clearing returns the default scope [REQ-04]', async () => {
    const { w, filters } = await openList()
    expect(w.find('[data-testid=list-scope]').exists()).toBe(false)
    filters.setSearch('well')
    await settle()
    expect(w.find('[data-testid=list-scope]').exists()).toBe(true)
    expect(w.get('[data-testid=list-scope]').element.tagName).toBe('FIELDSET')
    expect(w.get('[data-testid=list-scope] legend').text()).toBe(t('list.search_label'))
    filters.setScope('everything')
    filters.setSearch('')
    await settle()
    expect(filters.searchScope).toBe('shown')
    expect(w.find('[data-testid=list-scope]').exists()).toBe(false)
  })

  it('CT-LIST-05 typing in the box searches after 300 ms and one hit moves the map to it [REQ-04]', async () => {
    const { w, fake, filters } = await openList()
    await w.get('[data-testid=list-search]').setValue('rydal')
    expect(filters.searchText).toBe('')
    expect(filters.searchText).toBe('')
    advance(299)
    await settle()
    expect(w.get('[data-testid=list-count]').text()).toBe('3 in view')
    advance(1)
    await settle()
    expect(w.get('[data-testid=list-count]').text()).toBe(t('list.count_match_one'))
    expect(ids(w)).toEqual(['a-gold'])
    expect(fake.moves).toEqual([{ kind: 'fly', point: [54.05, -2.5], minZoom: 14 }])
  })

  it('CT-LIST-06 tapping a row opens its card, closes the list and centres the map at zoom 14 or closer [REQ-03]', async () => {
    const { w, fake } = await openList()
    const ui = useUiStore()
    ui.openLayer(LAYER.LIST)
    await w.get('[data-testid=place-row-b-well]').trigger('click')
    expect(ui.has(LAYER.CARD, 'b-well')).toBe(true)
    expect(ui.has(LAYER.LIST)).toBe(false)
    expect(fake.moves.at(-1)).toEqual({ kind: 'fly', point: [54.02, -2.51], minZoom: 14 })
  })

  it('CT-LIST-07 a heading switch turns the layer off with an Undo that brings it back [REQ-04]', async () => {
    const { w, filters } = await openList()
    const ui = useUiStore()
    await w.get('[data-testid=layer-switch-wells]').trigger('click')
    await settle()
    expect(ui.toasts[0]?.text).toBe(t('list.layer_off', { layer: 'Holy wells' }))
    expect(ids(w)).toEqual(['a-gold'])
    ui.toasts[0]?.onAction?.()
    await settle()
    expect(ids(w)).toEqual(['a-gold', 'c-well', 'b-well'])
    expect(filters.filters.layerOverrides.wells).toBe(true)
  })

  it('CT-LIST-08 near my location lists by distance under one Nearest first heading with chips and distances [REQ-04][REQ-06]', async () => {
    const { w, filters } = await openList([A, B, C, D], { position: [54.02, -2.51] })
    expect(w.find('[data-testid=list-near-me]').exists()).toBe(true)
    await w.get('[data-testid=list-near-me]').trigger('click')
    await settle()
    expect(filters.filters.near.mode).toBe('me')
    expect(w.find('[data-testid=list-near-me]').exists()).toBe(false)
    expect(ids(w)).toEqual(['b-well', 'c-well', 'a-gold'])
    expect(w.get('[data-testid=layer-heading]').text()).toContain(t('list.nearest'))
    expect(w.get('[data-testid=near-chips]').findAll('[role=switch]')).toHaveLength(2)
    expect(w.get('[data-testid=place-row-b-well] .tag-distance').text()).toMatch(/yd$/)
    expect(w.get('[data-testid=list-count]').text()).toBe('3 within 10 miles of your location')
  })

  it('CT-LIST-09 with no fix there is no Near me button and with a start point already chosen there is none either [REQ-06]', async () => {
    const none = await openList()
    expect(none.w.find('[data-testid=list-near-me]').exists()).toBe(false)
    const chosen = await openList([A, B], { position: [54, -2] })
    chosen.filters.setNearPlace({ label: 'Lancaster', ll: [54.05, -2.8] })
    await settle()
    expect(chosen.w.find('[data-testid=list-near-me]').exists()).toBe(false)
  })

  it('CT-LIST-10 a store that fails shows the error with Try again, and trying again draws the list [REQ-03]', async () => {
    const { w, places } = await openList()
    const real = places.box.bind(places)
    places.box = async () => {
      throw new Error('disk')
    }
    useFiltersStore().setHideVisited(true)
    await settle()
    const err = w.get('[data-testid=empty-state]')
    expect(err.attributes('role')).toBe('alert')
    expect(err.text()).toContain(t('list.error'))
    places.box = real
    await w.get('[data-testid=empty-action]').trigger('click')
    await settle()
    expect(ids(w).length).toBe(3)
  })

  it('CT-LIST-11 Share GPX file hands the whole list to the share sheet and is disabled when the list is empty [REQ-03][REQ-04]', async () => {
    const { w } = await openList()
    await w.get('[data-testid=list-gpx]').trigger('click')
    await settle()
    expect(files.exported).toHaveLength(1)
    expect(files.exported[0]?.fileName).toBe('interesting-rocks.gpx')
    expect(files.exported[0]?.text.match(/<wpt /g)).toHaveLength(3)
    const empty = await openList([])
    expect(empty.w.get('[data-testid=list-gpx]').attributes('disabled')).toBeDefined()
  })

  it('CT-LIST-12 the list asks again 250 ms after the map stops moving, not on every move [REQ-03]', async () => {
    const { w, fake } = await openList()
    fake.state.box = { la0: 5401500, la1: 5402500, lo0: -251500, lo1: -250500 }
    await settle()
    expect(ids(w)).toHaveLength(3)
    advance(249)
    await settle()
    expect(ids(w)).toHaveLength(3)
    advance(1)
    await settle()
    expect(ids(w)).toEqual(['b-well'])
  })

  it('CT-LIST-13 the close button raises close [REQ-03]', async () => {
    const { w } = await openList()
    await w.get('[data-testid=sheet-close]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-LIST-14 until the places are open it says it is loading as a status, and the rows come when they are [REQ-03]', async () => {
    const { w, fake, places } = await openList([A, B, C, D])
    fake.state.places = null
    fake.state.dataVersion = 'v2'
    await settle()
    // The earlier rows stay on screen while a newer answer is awaited; with none yet, the loading bars show.
    expect(ids(w)).toHaveLength(3)
    const fresh = await openList([A], { places: null })
    expect(fresh.w.get('[data-testid=list-loading]').attributes('role')).toBe('status')
    expect(fresh.w.get('[data-testid=list-loading]').text()).toContain(t('list.loading'))
    fresh.fake.state.places = places
    await settle()
    expect(fresh.w.find('[data-testid=list-loading]').exists()).toBe(false)
    expect(ids(fresh.w)).toHaveLength(3)
  })
})
