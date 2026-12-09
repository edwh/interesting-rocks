// CT-MAP-01: the map mounts on the plain background and says so. Pins, base layers and position have their own
// tests beside their code; the drawing itself is proved in the browser tests.
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MapView from './MapView.vue'

describe('MapView', () => {
  it('CT-MAP-01 mounts a Leaflet map under the root marker and announces ready and its first view [REQ-03]', async () => {
    const w = mount(MapView, { attachTo: document.body })
    expect(w.attributes('data-map-root')).toBeDefined()
    expect(w.find('.leaflet-container').exists() || w.classes().includes('leaflet-container')).toBe(true)
    expect(w.emitted('ready')).toHaveLength(1)
    const moves = w.emitted('move') ?? []
    expect(moves.length).toBeGreaterThanOrEqual(1)
    const first = moves[0]?.[0] as { zoom: number; centre: [number, number] }
    expect(Number.isFinite(first.zoom)).toBe(true)
    expect(Number.isFinite(first.centre[0])).toBe(true)
    w.unmount()
  })
})
