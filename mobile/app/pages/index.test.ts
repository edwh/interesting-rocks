import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { ALERTS_CHROME_KEY } from '~/composables/useAlertsChrome'
import type { AlertsChrome } from '~/composables/useAlertsChrome'
import { SERVICES_KEY } from '~/composables/useServices'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { fakeServices } from '~/lib/adapters/fakes'
import type { FakeServices } from '~/lib/adapters/fakes'
import { makeKit, mountWith } from '~/lib/list/testkit'
import { buildPoints } from '~/lib/map/testkit'
import type { Kit } from '~/lib/list/testkit'
import MapView from '~/components/map/MapView.vue'
import type { PlacesStore } from '@rocks/core/ports'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useMapStore } from '~/stores/map'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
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
    const ui = useUiStore(kit.pinia)
    await w.get('[data-testid=map-menu]').trigger('click')
    expect(ui.has(LAYER.MENU)).toBe(true)
    await w.get('[data-testid=map-filters]').trigger('click')
    expect(ui.has(LAYER.FILTERS)).toBe(true)
    expect(ui.has(LAYER.MENU)).toBe(false)
    await w.get('[data-testid=map-list]').trigger('click')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.LIST])
  })

  // The browse source used to be attached by this page. It moved to the app frame (lib/list/useBrowseWiring.ts, tested
  // as AU-WIRE-01) because Your places and Credits read it while this page is gone; this test now proves what the page
  // does with the map's events, against the open places of the data store.
  it('CT-PAGE-03 a tapped pin opens its place card and pins overlapping under the tap open the chooser, nearest first [REQ-03]', async () => {
    const rows = [
      { n: 11, id: 'a-1', name: 'A', layer: 0 },
      { n: 12, id: 'b-2', name: 'B', layer: 0 },
      { n: 13, id: 'c-3', name: 'C', layer: 0 },
    ]
    const store = {
      info: { dataVersion: 'v1', layers: [] },
      byNumber: async (n: number) => rows.find((r) => r.n === n) ?? null,
      byNumbers: async (ns: number[]) => rows.filter((r) => ns.includes(r.n)),
      byId: async (id: string) => rows.find((r) => r.id === id) ?? null,
      numbersForIds: async () => new Map(),
      namesForNumbers: async () => new Map(),
      countBox: async () => 0,
      search: async () => ({ ns: [], truncated: false }),
    }
    useDataStore(kit.pinia).places = store as unknown as PlacesStore
    await flushPromises()
    const map = w.findComponent(MapView)
    const ui = useUiStore(kit.pinia)
    map.vm.$emit('select', 12)
    await flushPromises()
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.CARD, key: 'b-2', props: { placeId: 'b-2' } })
    map.vm.$emit('choose', [13, 11, 12])
    await flushPromises()
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.CHOOSER, props: { placeIds: ['c-3', 'a-1', 'b-2'] } })
  })

  it('CT-PAGE-03b the zoom buttons zoom the mounted map [REQ-03]', async () => {
    const zooms: number[] = []
    useMapStore(kit.pinia).bind({ flyTo: () => undefined, fit: () => undefined, zoomBy: (d) => void zooms.push(d) })
    await w.get('[data-testid=map-zoom-in]').trigger('click')
    await w.get('[data-testid=map-zoom-out]').trigger('click')
    expect(zooms).toEqual([1, -1])
  })

  it('CT-PAGE-04 the Filters badge follows the filters and a text search shows its chip with a clear button [REQ-04]', async () => {
    const filters = useFiltersStore(kit.pinia)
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

  it('CT-PAGE-04b "Overview map unavailable" is one of the pills, under the search chip, and never a second chip drawn over it; tapping it puts it away [REQ-03]', async () => {
    // The map tries the overview tiles itself, which fail here, and then shows the notice once: wait for that, so it cannot
    // come back after the tap below and make this test flaky.
    await vi.waitFor(() => expect(useMapStore(kit.pinia).overviewOff).toBe(true))
    useFiltersStore(kit.pinia).setSearch('angel')
    useMapStore(kit.pinia).overviewNotice = true
    await flushPromises()
    const pills = w.get('[data-testid=map-pills]')
    expect(pills.findAll('.pill').map((p) => p.attributes('data-testid'))).toEqual(['map-search-chip', 'map-overview-off'])
    expect(w.findAll('[data-testid=map-overview-off]')).toHaveLength(1)
    await w.get('[data-testid=map-overview-off]').trigger('click')
    expect(useMapStore(kit.pinia).overviewNotice).toBe(false)
    await flushPromises()
    expect(w.find('[data-testid=map-overview-off]').exists()).toBe(false)
  })

  it('CT-PAGE-05 the Offline chip shows when there is no connection and opens the dialog with its words [REQ-03]', async () => {
    const connectivity = useConnectivityStore(kit.pinia)
    expect(w.find('[data-testid=map-offline]').exists()).toBe(false)
    connectivity.online = false
    await flushPromises()
    await w.get('[data-testid=map-offline]').trigger('click')
    const ui = useUiStore(kit.pinia)
    expect(ui.dialog?.title).toBe(t('map.offline_title'))
    expect(ui.dialog?.body).toBe(t('map.offline_body'))
  })

  it('CT-PAGE-06 the first tap on Locate shows the explainer and does not ask for the position yet [REQ-06][REQ-14]', async () => {
    const ui = useUiStore(kit.pinia)
    fake.fakes.position.setPermission('prompt')
    await w.get('[data-testid=map-locate]').trigger('click')
    await flushPromises()
    expect(ui.dialog?.title).toBe(t('loc.explain_title'))
    expect(fake.fakes.position.requested).toBe(0)
    ui.answerDialog('confirm')
    await flushPromises()
    expect(fake.fakes.position.requested).toBe(1)
  })

  it('CT-PAGE-08 "Stop exploring" shows while the app\'s alerts chrome says exploring runs, and stops it; not over an open sheet, where a tap closes the sheet [REQ-12]', async () => {
    w.unmount()
    const exploring = ref(false)
    let stops = 0
    const chrome: AlertsChrome = { menuState: ref('off'), exploring, stop: () => void stops++ }
    w = mount(Page, { attachTo: document.body, global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services, [ALERTS_CHROME_KEY as symbol]: chrome } } })
    await flushPromises()
    expect(w.find('[data-testid=map-stop-exploring]').exists()).toBe(false)
    exploring.value = true
    await flushPromises()
    const stop = w.get('[data-testid=map-stop-exploring]')
    await stop.trigger('click')
    expect(stops).toBe(1)
    const ui = useUiStore(kit.pinia)
    ui.openLayer(LAYER.CARD, { key: 'angel-of-the-north', props: { placeId: 'angel-of-the-north' } })
    await flushPromises()
    expect(stop.isVisible()).toBe(false)
    ui.closeLayer(LAYER.CARD)
    await flushPromises()
    expect(stop.isVisible()).toBe(true)
    exploring.value = false
    await flushPromises()
    expect(w.find('[data-testid=map-stop-exploring]').exists()).toBe(false)
  })

  it('CT-PAGE-12 "Start exploring" is on the map while the alerts chrome says it can start, and a tap starts it [REQ-12]', async () => {
    w.unmount()
    const [canStart, exploring] = [ref(true), ref(false)]
    let starts = 0
    const chrome: AlertsChrome = { menuState: ref('off'), exploring, stop: () => undefined, canStart, turning: ref(null), start: () => void starts++ }
    w = mount(Page, { attachTo: document.body, global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services, [ALERTS_CHROME_KEY as symbol]: chrome } } })
    await flushPromises()
    await w.get('[data-testid=map-start-exploring]').trigger('click')
    expect(starts).toBe(1)
    canStart.value = false
    exploring.value = true
    await flushPromises()
    expect(w.find('[data-testid=map-start-exploring]').exists()).toBe(false)
    expect(w.find('[data-testid=map-stop-exploring]').exists()).toBe(true)
  })

  it('CT-PAGE-09 a tap on Locate tells the alerts chrome once the tap has finished, after its explainer, so the one-time offer card never comes over it (I-27) [REQ-12]', async () => {
    w.unmount()
    let used = 0
    const chrome: AlertsChrome = { menuState: ref('off'), exploring: ref(false), stop: () => undefined, locateUsed: () => void used++ }
    // before the page opens: a page that has started with location allowed has nothing to explain, and rightly does not
    fake.fakes.position.setPermission('prompt')
    w = mount(Page, { attachTo: document.body, global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services, [ALERTS_CHROME_KEY as symbol]: chrome } } })
    await flushPromises()
    const ui = useUiStore(kit.pinia)
    await w.get('[data-testid=map-locate]').trigger('click')
    // waited for by name: under a loaded machine one turn of the event loop has not always been enough for the
    // explainer to be up (seen once in a whole-suite run on 10 December 2026; alone the test never failed)
    await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('loc.explain_title')), { timeout: 5_000 })
    expect(used).toBe(0)
    ui.answerDialog('confirm')
    await flushPromises()
    // The tap is finished by the first position (I-26), which says whether the person is near the places (S-04).
    expect(used).toBe(0)
    fake.fakes.position.emit({ lat: 54.328, lon: -2.7285, accuracyM: 10, atMs: 0 })
    await flushPromises()
    expect(used).toBe(1)
  })

  it('CT-PAGE-10 a person far from the places taps Locate: the note, the whole country, no following and no offer of alerts; once in Kendal the button follows [REQ-06][REQ-12]', async () => {
    w.unmount()
    let used = 0
    const chrome: AlertsChrome = { menuState: ref('off'), exploring: ref(false), stop: () => undefined, locateUsed: () => void used++ }
    w = mount(Page, { attachTo: document.body, global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services, [ALERTS_CHROME_KEY as symbol]: chrome } } })
    await flushPromises()
    const moves: string[] = []
    useMapStore(kit.pinia).bind({ flyTo: (p) => void moves.push(`fly ${p[0]}`), fit: (b) => void moves.push(`fit ${b.minLat} ${b.minLon} ${b.maxLat} ${b.maxLon}`), zoomBy: () => undefined })
    const ui = useUiStore(kit.pinia)
    const location = useLocationStore(kit.pinia)
    const nyc = (i: number) => ({ lat: 40.7128 + i * 0.001, lon: -74.006, accuracyM: 10, atMs: Date.now() })
    fake.fakes.position.setPermission('granted')
    await w.get('[data-testid=map-locate]').trigger('click')
    await flushPromises()
    fake.fakes.position.emit(nyc(0))
    await flushPromises()
    expect(ui.toasts.map((x) => x.text)).toEqual([t('loc.far')])
    expect(moves).toEqual(['fit 49.9 -8.2 60.9 1.8'])
    expect(location.follow).toBe(false)
    expect(used).toBe(0)
    for (let i = 1; i <= 3; i++) {
      fake.fakes.position.emit(nyc(i))
      await flushPromises()
    }
    expect(moves).toHaveLength(1)
    expect(ui.toasts).toHaveLength(1)
    // a later tap does the same again, and still offers nothing
    await w.get('[data-testid=map-locate]').trigger('click')
    await flushPromises()
    expect(moves).toEqual(['fit 49.9 -8.2 60.9 1.8', 'fit 49.9 -8.2 60.9 1.8'])
    expect(location.follow).toBe(false)
    expect(used).toBe(0)
    // the person has travelled
    fake.fakes.position.emit({ lat: 54.328, lon: -2.7285, accuracyM: 10, atMs: Date.now() })
    await flushPromises()
    await w.get('[data-testid=map-locate]').trigger('click')
    await flushPromises()
    expect(location.follow).toBe(true)
    expect(moves.at(-1)).toBe('fly 54.328')
    expect(used).toBe(1)
  })

  it('CT-PAGE-11 an empty view over the near Continent says where the places are and its button shows the whole country; an empty view inside their area keeps the ordinary note [REQ-03]', async () => {
    const store = {
      info: { dataVersion: 'v1', layers: [] },
      countBox: async () => 0,
      search: async () => ({ ns: [], truncated: false }),
      byId: async () => null,
      namesForNumbers: async () => new Map(),
    }
    useDataStore(kit.pinia).places = store as unknown as PlacesStore
    const map = useMapStore(kit.pinia)
    const moves: string[] = []
    map.bind({ flyTo: () => undefined, fit: (b) => void moves.push(`fit ${b.minLat} ${b.minLon} ${b.maxLat} ${b.maxLon}`), zoomBy: () => undefined })
    map.view = { centre: [48.8566, 2.3522], zoom: 15, box: { la0: 4885000, la1: 4886000, lo0: 234000, lo1: 236000 } }
    await flushPromises()
    fake.fakes.clock.advance(300) // the count follows the map a moment after it stops
    await flushPromises()
    expect(w.get('[data-testid=map-empty-hint]').text()).toContain(t('map.empty_far'))
    await w.get('[data-testid=map-empty-far]').trigger('click')
    expect(moves).toEqual(['fit 49.9 -8.2 60.9 1.8'])
    map.view = { centre: [55.8, 1.0], zoom: 15, box: { la0: 5579000, la1: 5581000, lo0: 99000, lo1: 101000 } }
    await flushPromises()
    fake.fakes.clock.advance(300)
    await flushPromises()
    expect(w.get('[data-testid=map-empty-hint]').text()).toBe(t('map.empty_hint'))
    expect(w.find('[data-testid=map-empty-far]').exists()).toBe(false)
  })

  it('CT-PAGE-07 a start point saved earlier is restored with its name in the field [REQ-04]', async () => {
    w.unmount()
    await fake.fakes.prefs.set('ir.filters.v1', { v: 1, near: { mode: 'place', placeLabel: 'PR3 2NX', ll: [53.9, -2.7], stepIndex: 5 } })
    // Start-up reads the filters once, before any screen (boot.ts); the page no longer reads them again each time it
    // is shown, which used to wipe what the person had chosen since (BE-MARKS-02, BE-NEAR-02).
    await useFiltersStore(kit.pinia).load()
    w = mountWith(kit, Page, { attach: true })
    await flushPromises()
    expect((w.get('[data-testid=from-field]').element as HTMLInputElement).value).toBe('PR3 2NX')
    expect(w.get('[data-testid=near-label]').text()).toBe('Within 10 miles of PR3 2NX')
  })
})
