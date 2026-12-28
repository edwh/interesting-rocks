import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { makeContainerApp } from '~/lib/place/containerKit'
import WhichWay from './WhichWay.vue'

// A map that cannot be made: Leaflet throwing as the screen opens.
vi.mock('./WayMap.vue', () => ({
  default: defineComponent({
    setup() {
      throw new Error('no map today')
    },
    template: '<div />',
  }),
}))

describe('WhichWay without its map', () => {
  it('CT-WAYLAYER-10 a map that cannot be made is left out, and the arrow, the distance and Open maps app still work [REQ-06]', async () => {
    const app = await makeContainerApp()
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    await flushPromises()
    const PLACE = { lat: 54.45123, lon: -2.99871 }
    const START = { lat: PLACE.lat - 271.5 / 111194.9, lon: PLACE.lon - 271.5 / (111194.9 * Math.cos((PLACE.lat * Math.PI) / 180)) }
    app.fakes.position.emit({ ...START, accuracyM: 8, atMs: 1 })
    await flushPromises()
    expect(w.find('[data-testid=way-mapview]').exists()).toBe(false)
    expect(w.get('[data-testid=way-distance]').text()).toBe('420\u00a0yd')
    expect(w.find('[data-testid=bearing-arrow]').exists()).toBe(true)
    await w.get('[data-testid=way-directions]').trigger('click')
    await flushPromises()
    expect(app.fakes.links.directionsFor).toHaveLength(1)
    w.unmount()
  })
})
