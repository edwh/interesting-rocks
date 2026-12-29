import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { useBrowseStore } from '~/lib/list/browse'
import { COUNT_DEBOUNCE_MS } from '~/lib/list/filterview'
import { fakeBrowse, MemoryPlaces, place } from '~/lib/list/fixtures'
import { makeKit, mountWith } from '~/lib/list/testkit'
import type { Kit } from '~/lib/list/testkit'
import { useFiltersStore } from '~/stores/filters'
import FiltersSheet from './FiltersSheet.vue'

const rows = [
  place({ id: 'a1', name: 'Arch', layer: 0, tier: 1 }),
  place({ id: 'a2', name: 'Arch two', layer: 0, tier: 2 }),
  place({ id: 'w1', name: 'Well', layer: 1, tier: 1, access: 3 }),
  place({ id: 'r1', name: 'Rock', layer: 2, tier: 1 }),
]
let kit: Kit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makeKit()
  document.body.innerHTML = '<div data-map-root></div>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
async function settle() {
  for (let i = 0; i < 6; i++) await flushPromises()
}
const advance = (ms: number) => (kit.clock as unknown as { advance(ms: number): void }).advance(ms)
async function open(o: Parameters<typeof fakeBrowse>[1] = {}) {
  const fake = fakeBrowse(new MemoryPlaces(rows), o)
  useBrowseStore().attach(fake.source)
  const filters = useFiltersStore()
  await filters.load()
  const w = mountWith(kit, FiltersSheet, { attach: true })
  wrappers.push(w)
  await settle()
  return { w, fake, filters }
}

describe('FiltersSheet', () => {
  it('CT-FILTERS-01 shows the title, the four switches, the four access boxes and the layers with their sums [REQ-04]', async () => {
    const { w } = await open()
    expect(w.get('h2').text()).toBe(t('filters.title'))
    expect(w.findAll('[data-testid=filter-toggles] [role=switch]')).toHaveLength(4)
    expect(w.findAll('input[type=checkbox]')).toHaveLength(4)
    expect(w.get('#layers-head').text()).toContain(t('filters.layers_sum', { on: 2, total: 3 }))
    expect(w.get('[data-testid=filters-wanted]').text()).toBe(t('filters.wanted'))
  })

  it('CT-FILTERS-02 the switches change the filters, and highlights starts on [REQ-04]', async () => {
    const { w, filters } = await open()
    expect(w.get('[data-testid=filters-highlights]').attributes('aria-checked')).toBe('true')
    await w.get('[data-testid=filters-highlights]').trigger('click')
    await w.get('[data-testid=filters-hide-visited]').trigger('click')
    expect(filters.filters.highlightsOnly).toBe(false)
    expect(filters.filters.hideVisited).toBe(true)
    expect(filters.badge).toBe(1)
    await w.get('[data-testid=filters-wanted]').trigger('click')
    expect(filters.filters.wantedOnly).toBe(true)
    expect(w.get('[data-testid=filters-wanted]').attributes('aria-checked')).toBe('true')
    // Visited only and Want to visit only turn each other off, and Hide visited ends Visited only
    await w.get('[data-testid=filters-visited]').trigger('click')
    expect([filters.filters.visitedOnly, filters.filters.wantedOnly]).toEqual([true, false])
    await w.get('[data-testid=filters-hide-visited]').trigger('click')
    await w.get('[data-testid=filters-hide-visited]').trigger('click')
    expect([filters.filters.visitedOnly, filters.filters.hideVisited]).toEqual([false, true])
  })

  it('CT-FILTERS-03 the access tick boxes include Access not recorded and each unticked value feeds the badge [REQ-04]', async () => {
    const { w, filters } = await open()
    expect(w.text()).toContain(t('filters.access_unknown'))
    await w.get('[data-testid=filters-access-unknown-box]').setValue(false)
    await w.get('[data-testid=filters-access-gone-box]').setValue(false)
    expect(filters.filters.accessShown).toEqual(['open', 'limited'])
    expect(filters.badge).toBe(3)
    await w.get('[data-testid=filters-access-gone-box]').setValue(true)
    expect(filters.filters.accessShown).toEqual(['open', 'limited', 'gone'])
  })

  it('CT-FILTERS-04 layers turn on and off, All on and All off disable correctly and Back to the usual filters keeps the layers [REQ-04]', async () => {
    const { w, filters } = await open()
    await w.get('[data-testid=layer-switch-rocks]').trigger('click')
    expect(filters.filters.layerOverrides.rocks).toBe(true)
    expect(w.get('[data-testid=filters-all-on]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=filters-all-off]').trigger('click')
    expect(w.get('[data-testid=filters-all-off]').attributes('disabled')).toBeDefined()
    expect(w.get('#layers-head').text()).toContain(t('filters.layers_sum', { on: 0, total: 3 }))
    await w.get('[data-testid=filters-highlights]').trigger('click')
    await w.get('[data-testid=filters-reset]').trigger('click')
    expect(filters.filters.highlightsOnly).toBe(true)
    expect(w.get('#layers-head').text()).toContain(t('filters.layers_sum', { on: 0, total: 3 }))
    expect(w.emitted('reset')).toHaveLength(1)
  })

  it('CT-FILTERS-05 no Undo shows for a switch inside the sheet, and the saved open state of a group is kept while find forces it open [REQ-04]', async () => {
    const { w, filters } = await open()
    await w.get('[data-testid=layer-switch-art]').trigger('click')
    const ui = (await import('~/stores/ui')).useUiStore()
    expect(ui.toasts).toHaveLength(0)
    await w.get('[data-testid=filters-group-art] .group-row').trigger('click')
    expect(filters.isGroupOpen('art')).toBe(false)
    await w.get('[data-testid=filters-find]').setValue('sheepfolds')
    expect(w.get('[data-testid=filters-group-art] .group-row').attributes('aria-expanded')).toBe('true')
    expect(filters.isGroupOpen('art')).toBe(false)
  })

  it('CT-FILTERS-06 the footer says Counting first, then how many places are shown, and follows a change 150 ms after it [REQ-04]', async () => {
    const { w, filters } = await open()
    // Highlights only is on: the arch and the gone well are tier 1 on layers that are on.
    expect(w.get('[data-testid=filters-result]').text()).toBe('2 places shown')
    filters.setHighlights(false)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe('2 places shown')
    advance(COUNT_DEBOUNCE_MS - 1)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe('2 places shown')
    advance(1)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe('3 places shown')
    filters.setAccess('open', false)
    filters.setAccess('limited', false)
    filters.setAccess('unknown', false)
    filters.setAccess('gone', false)
    await settle()
    advance(COUNT_DEBOUNCE_MS)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe('0 places shown')
  })

  it('CT-FILTERS-07 before the count arrives it says Counting, one place is the singular, and Done closes the sheet [REQ-04]', async () => {
    const fake = fakeBrowse(null)
    useBrowseStore().attach(fake.source)
    const filters = useFiltersStore()
    await filters.load()
    const w = mountWith(kit, FiltersSheet, { attach: true })
    wrappers.push(w)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe(t('filters.result_busy'))
    await w.get('[data-testid=filters-done]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    fake.state.places = new MemoryPlaces([rows[0] as (typeof rows)[number]])
    await settle()
    advance(COUNT_DEBOUNCE_MS)
    await settle()
    expect(w.get('[data-testid=filters-result]').text()).toBe(t('filters.result_one'))
  })

  it('CT-FILTERS-08 the want to visit label carries the size of the list and layers show done over total for visited ones [REQ-04][REQ-09]', async () => {
    const { w } = await open({ wanted: new Set(['a1', 'r1']), visitedByLayer: new Map([['art', 1]]) })
    expect(w.get('[data-testid=filters-wanted]').text()).toBe(t('filters.wanted_n', { n: 2 }))
    expect(w.get('[data-testid=layer-switch-art]').text()).toContain('1/0')
  })
})
