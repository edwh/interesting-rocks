import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { fakeServices } from '~/lib/adapters/fakes'
import type { FakeServices } from '~/lib/adapters/fakes'
import { makeKit, mountWith } from '~/lib/list/testkit'
import { buildPoints } from '~/lib/map/testkit'
import type { Kit } from '~/lib/list/testkit'
import { useBrowseStore } from '~/lib/list/browse'
import { useConnectivityStore } from '~/stores/connectivity'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import Page from './index.vue'

let kit: Kit
let fake: FakeServices
let w: VueWrapper
beforeEach(async () => {
  fake = fakeServices({ points: { load: async () => buildPoints([{ n: 1, lat5: 5138000, lon5: -236000 }], 2) } })
  kit = makeKit(fake.services, fake.fakes.prefs)
  w = mountWith(kit, Page, { attach: true })
  await flushPromises()
  // The map component's async set-up of an earlier test can still move Pinia's active store after this mount.
  setActivePinia(kit.pinia)
})
afterEach(() => w.unmount())

describe('map screen', () => {
  it('CT-PAGE-01 mounts the map with the top bar, the Places near field and the bottom row [REQ-03]', () => {
    expect(w.find('[data-map-root]').exists()).toBe(true)
    expect(w.get('[data-testid=map-menu]').attributes('aria-label')).toBe(t('menu.open_label'))
    expect(w.get('[data-testid=from-field]').attributes('placeholder')).toBe(t('near.placeholder'))
    expect(w.get('[data-testid=map-filters]').attributes('aria-label')).toBe(t('map.filters_n', { n: 1 }))
    expect(w.get('[data-testid=map-list]').attributes('aria-label')).toBe(t('map.list'))
    expect(w.get('[data-testid=map-locate]').attributes('aria-label')).toBe(t('locate.show'))
  })

  it('CT-PAGE-02 Menu, Filters and List each open their own layer [REQ-03]', async () => {
    const ui = useUiStore()
    await w.get('[data-testid=map-menu]').trigger('click')
    expect(ui.has(LAYER.MENU)).toBe(true)
    await w.get('[data-testid=map-filters]').trigger('click')
    expect(ui.has(LAYER.FILTERS)).toBe(true)
    expect(ui.has(LAYER.MENU)).toBe(false)
    await w.get('[data-testid=map-list]').trigger('click')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.LIST])
  })

  it('CT-PAGE-03 the browse source is attached for the sheets and taken away when the page goes [REQ-03]', () => {
    const browse = useBrowseStore()
    expect(browse.source).not.toBeNull()
    expect(browse.source?.units()).toBe('mi')
    w.unmount()
    expect(browse.source).toBeNull()
    w = mountWith(kit, Page, { attach: true })
  })

  it('CT-PAGE-04 the Filters badge follows the filters and a text search shows its chip with a clear button [REQ-04]', async () => {
    const filters = useFiltersStore()
    filters.setHideVisited(true)
    await flushPromises()
    expect(w.get('[data-testid=map-filters]').attributes('aria-label')).toBe(t('map.filters_n', { n: 2 }))
    filters.setSearch('angel')
    await flushPromises()
    expect(w.get('[data-testid=map-search-chip]').text()).toContain(t('map.search_chip', { text: 'angel' }))
    await w.get('[data-testid=map-search-chip-clear]').trigger('click')
    expect(filters.searchText).toBe('')
    await flushPromises()
    expect(w.find('[data-testid=map-search-chip]').exists()).toBe(false)
  })

  it('CT-PAGE-05 the Offline chip shows when there is no connection and opens the dialog with its words [REQ-03]', async () => {
    const connectivity = useConnectivityStore()
    expect(w.find('[data-testid=map-offline]').exists()).toBe(false)
    connectivity.online = false
    await flushPromises()
    await w.get('[data-testid=map-offline]').trigger('click')
    const ui = useUiStore()
    expect(ui.dialog?.title).toBe(t('map.offline_title'))
    expect(ui.dialog?.body).toBe(t('map.offline_body'))
  })

  it('CT-PAGE-06 the first tap on Locate shows the explainer and does not ask for the position yet [REQ-06][REQ-14]', async () => {
    const ui = useUiStore()
    fake.fakes.position.setPermission('prompt')
    await w.get('[data-testid=map-locate]').trigger('click')
    await flushPromises()
    expect(ui.dialog?.title).toBe(t('loc.explain_title'))
    expect(fake.fakes.position.requested).toBe(0)
    ui.answerDialog('confirm')
    await flushPromises()
    expect(fake.fakes.position.requested).toBe(1)
  })

  it('CT-PAGE-07 a start point saved earlier is restored with its name in the field [REQ-04]', async () => {
    w.unmount()
    await fake.fakes.prefs.set('ir.filters.v1', { v: 1, near: { mode: 'place', placeLabel: 'PR3 2NX', ll: [53.9, -2.7], stepIndex: 5 } })
    w = mountWith(kit, Page, { attach: true })
    await flushPromises()
    expect((w.get('[data-testid=from-field]').element as HTMLInputElement).value).toBe('PR3 2NX')
    expect(w.get('[data-testid=near-label]').text()).toBe('Within 10 miles of PR3 2NX')
  })
})
