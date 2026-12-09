import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, apiWith } from './support/harness'
import { mapSettled, reloadApp, startOnMap } from './support/map'
import { controlNetwork, tilesOf } from './support/net'

// The online map detail must be SEEN, not only asked for: Leaflet draws the layers of the tile pane in the order they
// were added, and the offline overview (a canvas layer) once went on after the online tiles and hid them at every zoom,
// while the tiles were still fetched (found 9 December 2026). [REQ-13][REQ-06]

const setView = (page: Page, lat: number, lon: number, zoom: number) =>
  apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, v.zoom), { lat, lon, zoom })
const mapIdle = (page: Page) => api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())

test.describe('the order of the map layers', () => {
  test('BE-TILES-01 with online detail on, the online tiles are drawn above the offline overview, at a first start and after a reload [REQ-13][REQ-06]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    for (const round of ['first start', 'after a reload']) {
      // A second start has no Welcome sheet to close: the helper for a restart waits for the map itself.
      if (round === 'first start') await startOnMap(page)
      else await reloadApp(page)
      await mapSettled(page)
      await setView(page, 54.9, -1.6, 13)
      await expect.poll(() => tilesOf(net.answered).length, { message: round }).toBeGreaterThan(0)
      await mapIdle(page)
      const order = await page.evaluate(() => {
        const pane = document.querySelector('.leaflet-tile-pane') as HTMLElement
        const layers = Array.from(pane.children) as HTMLElement[]
        // The online layer holds <img> tiles from the tile server; the overview draws on <canvas>.
        const online = layers.findIndex((l) => l.querySelector('img.leaflet-tile') !== null)
        const overview = layers.findIndex((l) => l.querySelector('canvas') !== null || l.tagName === 'CANVAS')
        const z = (i: number) => (i < 0 ? null : Number(getComputedStyle(layers[i] as HTMLElement).zIndex) || 0)
        return { count: layers.length, online, overview, zOnline: z(online), zOverview: z(overview) }
      })
      expect(order.online, `${round}: an online tile layer is in the tile pane`).toBeGreaterThanOrEqual(0)
      expect(order.overview, `${round}: the overview is in the tile pane`).toBeGreaterThanOrEqual(0)
      // Above means: a higher z-index, or the same z-index and later in the pane.
      const above = (order.zOnline ?? 0) > (order.zOverview ?? 0) || ((order.zOnline ?? 0) === (order.zOverview ?? 0) && order.online > order.overview)
      expect(above, `${round}: online tiles above the overview (${JSON.stringify(order)})`).toBe(true)
    }
  })
})
