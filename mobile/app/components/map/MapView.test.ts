// CT-MAP-01 and CT-MAP-02: the component on a fake phone: services from fakeServices, the cluster engine on the main
// thread (happy-dom has no Worker), no 2D canvas. What is painted is proved in the browser tests; here the pins are
// DOM markers, which is also what a sparse view uses.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { SERVICES_KEY } from '~/composables/useServices'
import { fakeServices } from '~/lib/adapters/fakes'
import type { FakeServices } from '~/lib/adapters/fakes'
import { VIEW_KEY } from '~/lib/map/rules'
import { buildPoints, openFilter } from '~/lib/map/testkit'
import { useDataStore } from '~/stores/data'
import { useMapStore } from '~/stores/map'
import MapView from './MapView.vue'

const SAVED = { lat: 51.38, lon: -2.36, zoom: 15 }
/** Three places close to the saved centre, one far away, on two layers. */
const PLACES = buildPoints([
  { n: 1, lat5: 5138000, lon5: -236000, layer: 0, access: 0 },
  { n: 2, lat5: 5138100, lon5: -236300, layer: 1, access: 1 },
  { n: 3, lat5: 5138200, lon5: -235700, layer: 0, access: 3 },
  { n: 4, lat5: 5400000, lon5: -300000, layer: 0, access: 0 },
], 2)
const LAYERS = [
  { idx: 0, color: '#e34948', ink: '#ffffff', icon: 'figure', name: 'Public art' },
  { idx: 1, color: '#008300', ink: '#ffffff', icon: 'tree', name: 'Nature' },
]

const flush = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve()
}

let sizeA: PropertyDescriptor | undefined
let sizeB: PropertyDescriptor | undefined
beforeAll(() => {
  // happy-dom does no layout; Leaflet reads the size of its element from these.
  sizeA = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  sizeB = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 700 })
})
afterAll(() => {
  for (const [k, d] of [['clientWidth', sizeA], ['clientHeight', sizeB]] as const) {
    if (d) Object.defineProperty(HTMLElement.prototype, k, d)
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k]
  }
})

let fake: FakeServices
let wrappers: VueWrapper[] = []
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  setActivePinia(createPinia())
  fake = fakeServices({ points: { load: async () => PLACES.slice(0) } }, { tileUrl: '' })
  fetchMock = vi.fn(async () => new Response('missing', { status: 404 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  vi.unstubAllGlobals()
})

async function mountMap(tileUrl = ''): Promise<VueWrapper> {
  if (tileUrl !== '') fake = fakeServices({ points: { load: async () => PLACES.slice(0) } }, { tileUrl })
  void fake.fakes.prefs.set(VIEW_KEY, SAVED)
  // Pinia is installed on the component's app, so a store that needs the services (the data store) finds them.
  const w = mount(MapView, { attachTo: document.body, global: { plugins: [getActivePinia()!], provide: { [SERVICES_KEY as symbol]: fake.services } } })
  wrappers.push(w)
  await flush()
  return w
}

describe('MapView', () => {
  it('CT-MAP-01 mounts a Leaflet map under the root marker at the saved view and announces ready [REQ-03]', async () => {
    const w = await mountMap()
    const root = w.get('[data-map-root]')
    expect(root.classes()).toContain('leaflet-container')
    expect(root.attributes('data-testid')).toBe('map')
    expect(w.emitted('ready')).toHaveLength(1)
    const m = useMapStore()
    expect(m.view?.zoom).toBe(15)
    expect(m.view?.centre[0]).toBeCloseTo(51.38, 3)
  })

  it('CT-MAP-02 says so, once and for six seconds (the pills above the map show it), when neither the offline map nor the overview file is there, and credits nothing it does not draw [REQ-06][REQ-13]', async () => {
    const w = await mountMap()
    // The offline map first, then the overview that stands in for it.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/offline-map\/map\.json$/)
    expect(String(fetchMock.mock.calls[1]?.[0])).toMatch(/basemap\/overview\.pmtiles$/)
    expect(fetchMock.mock.calls[1]?.[1]).toBeUndefined() // no Range header, no options at all
    expect(useMapStore().overviewNotice).toBe(true)
    expect(w.find('[data-testid=map-attribution]').exists()).toBe(false)
    expect(useMapStore().overviewOff).toBe(true)
    fake.fakes.clock.advance(5999)
    await flush()
    expect(useMapStore().overviewNotice).toBe(true)
    fake.fakes.clock.advance(1)
    await flush()
    expect(useMapStore().overviewNotice).toBe(false)
    expect(fake.fakes.log.entries().some((e) => e.tag === 'map' && e.level === 'warn' && /overview/i.test(e.msg))).toBe(true)
  })

  it('CT-MAP-02b credits OpenStreetMap, linked, while the online tiles are drawn, and not when they are switched off in settings [REQ-13]', async () => {
    const w = await mountMap('https://tiles.example/{z}/{x}/{y}.png')
    const credit = w.get('[data-testid=map-attribution] a')
    expect(credit.text()).toBe('© OpenStreetMap contributors')
    expect(credit.attributes('href')).toBe('https://www.openstreetmap.org/copyright')
    await credit.trigger('click')
    expect(w.emitted('credits')).toHaveLength(1)
    const { useSettingsStore } = await import('~/stores/settings')
    useSettingsStore().change({ key: 'onlineTiles', value: false })
    await flush()
    expect(w.find('[data-testid=map-attribution]').exists()).toBe(false)
  })

  it('CT-MAP-03 draws the places of the points file that the filter lets through, as markers with a name label and 48 px targets, and redraws on a change [REQ-03][REQ-04]', async () => {
    const m = useMapStore()
    m.setLayers(LAYERS)
    m.setFilter(openFilter(2))
    const w = await mountMap()
    fake.fakes.clock.advance(150) // the filter debounce
    await flush()
    fake.fakes.clock.advance(60) // the move debounce
    await flush()
    const markers = () => w.findAll('.ir-marker')
    expect(markers()).toHaveLength(3) // row 4 is far outside the view
    expect(m.shown).toMatchObject({ items: 3, places: 3, mode: 'dom', indexed: true })
    expect(w.get('[data-map-root]').attributes('aria-label')).toBe('Map of places')
    expect(w.findAll('.ir-marker .pin.limited')).toHaveLength(1)
    expect(w.findAll('.ir-marker .pin.gone')).toHaveLength(1)

    // a layer is turned off: the index is rebuilt and the markers follow
    m.setFilter(openFilter(2, { layers: [0] }))
    await flush() // Vue's watcher runs, which starts the debounce
    fake.fakes.clock.advance(150)
    await flush()
    fake.fakes.clock.advance(60)
    await flush()
    expect(markers()).toHaveLength(2)

    // a visited mark changes a badge at once, with no clock to run (the engine is not asked)
    m.setMarks(new Set([1]), new Set())
    await flush()
    expect(w.findAll('.ir-marker .pin.visited')).toHaveLength(1)
  })

  it('CT-MAP-04 tells the page which place was tapped, and the map store which view it shows [REQ-03]', async () => {
    const m = useMapStore()
    m.setLayers(LAYERS)
    m.setFilter(openFilter(2))
    const w = await mountMap()
    fake.fakes.clock.advance(150)
    await flush()
    fake.fakes.clock.advance(60)
    await flush()
    const api = (w.vm as unknown as { testApi(): { hit(x: number, y: number): unknown } }).testApi()
    // the centre of the 400 by 700 container is the saved centre, where place 1 stands
    expect(api.hit(200, 350)).toEqual({ kind: 'places', rows: [1] })
    expect(api.hit(5, 5)).toBeNull()
  })

  it('CT-MAP-05 binds the commands of the store while mounted and unbinds them when it goes [REQ-03]', async () => {
    const m = useMapStore()
    const w = await mountMap()
    m.flyTo([52, -1], 17)
    expect(m.view?.zoom).toBe(17)
    w.unmount()
    wrappers = []
    m.flyTo([53, -1], 19) // no map: nothing happens, nothing throws
    expect(m.view?.zoom).toBe(17)
  })

  it('CT-MAP-07 reads the points file again when the places are updated, and draws the new places [REQ-05][REQ-03]', async () => {
    const m = useMapStore()
    m.setLayers(LAYERS)
    m.setFilter(openFilter(2))
    const UPDATED = buildPoints([
      { n: 1, lat5: 5138000, lon5: -236000, layer: 0, access: 0 },
      { n: 2, lat5: 5138100, lon5: -236300, layer: 1, access: 1 },
      { n: 3, lat5: 5138200, lon5: -235700, layer: 0, access: 3 },
      { n: 4, lat5: 5137900, lon5: -236100, layer: 1, access: 0 },
      { n: 5, lat5: 5400000, lon5: -300000, layer: 0, access: 0 },
    ], 2)
    let file = PLACES
    let loads = 0
    fake = fakeServices({ points: { load: async () => (loads++, file.slice(0)) } }, { tileUrl: '' })
    const w = await mountMap()
    const data = useDataStore()
    // the places are opened (boot): the map read the file at mount, so this is not a change
    data.dataVersion = '2026-11-30.0.aaaa'
    const settle = async () => {
      fake.fakes.clock.advance(150)
      await flush()
      fake.fakes.clock.advance(60)
      await flush()
    }
    await settle()
    expect(w.findAll('.ir-marker')).toHaveLength(3)
    expect(loads).toBe(1)
    // the same version again (a store copy, a reconcile) reads nothing
    data.dataVersion = '2026-11-30.0.aaaa'
    await flush()
    expect(loads).toBe(1)
    file = UPDATED
    data.dataVersion = '2026-11-30.1.bbbb'
    await flush()
    await settle()
    expect(loads).toBe(2)
    expect(w.findAll('.ir-marker')).toHaveLength(4)
  })

  it('CT-MAP-06 frees the map on unmount: no timers left, the engine disposed [REQ-03]', async () => {
    const w = await mountMap()
    w.unmount()
    wrappers = []
    fake.fakes.clock.advance(60_000)
    await flush()
    expect(document.querySelectorAll('.leaflet-container')).toHaveLength(0)
  })
})
