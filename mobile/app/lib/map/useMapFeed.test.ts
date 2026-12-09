import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { SERVICES_KEY } from '~/composables/useServices'
import { fakeServices } from '~/lib/adapters/fakes'
import { useFiltersStore } from '~/stores/filters'
import { useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useMapFeed } from './useMapFeed'

const LAYERS = [
  { idx: 0, key: 'a', name: 'A', description: '', family: 'art', defaultOn: true, color: '#e34948', ink: '#fff', icon: 'figure' },
  { idx: 1, key: 'b', name: 'B', description: '', family: 'art', defaultOn: true, color: '#008300', ink: '#fff', icon: 'tree' },
]

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

let wrappers: VueWrapper[] = []
beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
})

function page(places: { numbersForIds(ids: readonly string[]): Promise<Map<string, number>> } | null) {
  const store = ref(places)
  const search = ref<number[] | null>(null)
  const w = mount(
    defineComponent({
      setup() {
        useMapFeed({ places: () => store.value, layers: () => LAYERS, near: () => null, searchRows: () => search.value })
        return () => h('div')
      },
    }),
    { global: { provide: { [SERVICES_KEY as symbol]: fakeServices().services } } },
  )
  wrappers.push(w)
  return { w, store, search }
}

describe('useMapFeed', () => {
  it('AU-FEED-01 gives the map store the layers and the filter as soon as the page is set up [REQ-04]', async () => {
    page(null)
    await flush()
    const map = useMapStore()
    expect(map.layers).toHaveLength(2)
    expect(map.pinFilter?.layers).toEqual([0, 1])
    expect(map.pinFilter?.highlightsOnly).toBe(true)
  })

  it('AU-FEED-02 follows a layer being turned off in the filters store [REQ-04]', async () => {
    page(null)
    await flush()
    useFiltersStore().setLayer('b', false)
    await flush()
    expect(useMapStore().pinFilter?.layers).toEqual([0])
  })

  it('AU-FEED-03 turns a visited mark into a row for the badge and for hide visited [REQ-04]', async () => {
    page({ numbersForIds: async (ids) => new Map(ids.map((id) => [id, 77])) })
    await flush()
    const marks = useMarksStore()
    marks.visited = new Map([['some-place', { on: '2026-12-01' } as never]])
    await flush()
    const map = useMapStore()
    expect([...map.visitedRows]).toEqual([77])
    expect(Array.from(map.pinFilter?.visited ?? [])).toEqual([77])
  })

  it('AU-FEED-04 passes a search result as the rows to show [REQ-04]', async () => {
    const p = page(null)
    p.search.value = [12, 4]
    await flush()
    expect(Array.from(useMapStore().pinFilter?.rows ?? [])).toEqual([4, 12])
  })

  it('AU-FEED-05 stops watching when the page goes [REQ-04]', async () => {
    const p = page(null)
    await flush()
    p.w.unmount()
    wrappers = []
    useFiltersStore().setLayer('b', false)
    await flush()
    expect(useMapStore().pinFilter?.layers).toEqual([0, 1])
  })
})
