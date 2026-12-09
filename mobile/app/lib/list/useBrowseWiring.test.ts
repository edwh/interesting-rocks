// AU-WIRE-01: the browse source is made from the data store, the map store and the other stores, and lives as long as
// the app frame that asks for it (not the map page).
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises } from '@vue/test-utils'
import type { PlacesStore } from '@rocks/core/ports'
import { fakeServices } from '~/lib/adapters/fakes'
import { useDataStore } from '~/stores/data'
import { useMapStore } from '~/stores/map'
import { useBrowseStore } from './browse'
import { makeKit, mountWith } from './testkit'
import { useBrowseWiring } from './useBrowseWiring'

const Frame = defineComponent({
  setup() {
    useBrowseWiring()
    return () => h('div')
  },
})

let wrapper: ReturnType<typeof mountWith> | null = null
afterEach(() => wrapper?.unmount())

describe('browse wiring', () => {
  it('AU-WIRE-01 attaches a source that reads the open places, the layers and the map view, and takes it away with the frame [REQ-03]', async () => {
    const kit = makeKit(fakeServices().services)
    wrapper = mountWith(kit, Frame)
    const browse = useBrowseStore(kit.pinia)
    expect(browse.source).not.toBeNull()
    expect(browse.source?.places()).toBeNull()
    expect(browse.source?.dataVersion()).toBe('')
    expect(browse.source?.view()).toEqual({ box: null, centre: null })

    const store = { info: { dataVersion: 'v7', dataDate: '2026-12-01', layers: [{ idx: 0, key: 'art' }] } } as unknown as PlacesStore
    useDataStore(kit.pinia).places = store
    await flushPromises()
    expect(browse.source?.places()).toBe(store)
    expect(browse.source?.dataVersion()).toMatch(/^v7/)

    const move = { centre: [51.5, -2.5] as [number, number], zoom: 12, box: { la0: 1, la1: 2, lo0: 3, lo1: 4 } }
    useMapStore(kit.pinia).reportMove(move)
    expect(browse.source?.view()).toEqual({ box: move.box, centre: move.centre })

    wrapper.unmount()
    wrapper = null
    expect(browse.source).toBeNull()
  })

  it('AU-WIRE-02 the site address the list\'s file and the share button use is the website\'s map page, where #<id> opens a place [REQ-03][REQ-04]', () => {
    const kit = makeKit(fakeServices({}, { websiteUrl: 'https://interesting-rocks.org/' }).services)
    wrapper = mountWith(kit, Frame)
    expect(useBrowseStore(kit.pinia).source?.siteUrl()).toBe('https://interesting-rocks.org/map/')
  })
})
