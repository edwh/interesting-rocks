import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, apiWith, testid } from './support/harness'
import { closeReturnedMenu, mapSettled, startOnMap } from './support/map'
import { controlNetwork, tileZooms, tilesOf } from './support/net'

// What the online map tells OpenStreetMap about where the person is (decision I-18, review 2 AP-01; REQ-14).
// Every tile address is the area it covers. While the map follows the person, no tile finer than zoom 14 (about
// 1.5 km across this far north) is asked for, so the tile server learns the area to about a mile and not the spot.
// With online map detail off no tile is asked for at all, and below zoom 10 none either way.
// The position is injected into the browser; nothing inside the app is faked, and no request leaves the machine.

/** The follow cap, as OsmLayer has it (OSM_FOLLOW_MAX_ZOOM); kept here as a number so a change to it is a decision. */
const FOLLOW_CAP = 14
const HOME = { latitude: 54.9712, longitude: -1.6123, accuracy: 12 }

const view = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())
const mapIdle = (page: Page) => api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())
const setView = (page: Page, lat: number, lon: number, zoom: number) =>
  apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, v.zoom), { lat, lon, zoom })

/** The tile of a point at a zoom, as the tile server numbers it. */
function tileOf(lat: number, lon: number, z: number): string {
  const n = 2 ** z
  const x = Math.floor(((lon + 180) / 360) * n)
  const r = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return `${z}/${x}/${y}`
}

/** Locate until the map follows the person (the first tap may only find the position). */
async function follow(page: Page): Promise<void> {
  const button = testid(page, 'map-locate')
  await expect(async () => {
    if (!/locate-following/.test((await button.getAttribute('class')) ?? '')) await button.click()
    await expect(button).toHaveClass(/locate-following/, { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
}

test.describe('privacy: map tiles and the position', () => {
  test('BE-PRIV-01 with online detail on, following an injected position asks for no tile finer than zoom 14, at the map zoom Locate sets and after the person moves [REQ-14]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HOME)
    await startOnMap(page)
    await mapSettled(page)
    net.answered.length = 0

    await follow(page)
    await expect.poll(async () => (await view(page)).zoom).toBe(14)
    // The person looks closer while the map follows them: past the cap, so the cap is what holds the tiles back.
    await testid(page, 'map-zoom-in').click()
    await testid(page, 'map-zoom-in').click()
    await expect.poll(async () => (await view(page)).zoom).toBe(16)
    const v = await view(page)
    expect(Math.abs(v.lat - HOME.latitude)).toBeLessThan(0.005)
    expect(Math.abs(v.lon - HOME.longitude)).toBeLessThan(0.005)
    await mapIdle(page)
    // The tile around the person is asked for, at the cap and at nothing finer.
    await expect.poll(() => tilesOf(net.answered).some((u) => u.includes(`/${tileOf(HOME.latitude, HOME.longitude, FOLLOW_CAP)}.png`))).toBe(true)
    expect(tileZooms(net.answered).length).toBeGreaterThan(0)
    expect(Math.max(...tileZooms(net.answered))).toBeLessThanOrEqual(FOLLOW_CAP)
    expect(Math.min(...tileZooms(net.answered))).toBeGreaterThanOrEqual(10)

    // The person travels on, about 8 km, past the coarse tiles already here: the map follows and still asks for nothing finer.
    net.answered.length = 0
    const next = { latitude: 55.0432, longitude: -1.5904, accuracy: 12 }
    await context.setGeolocation(next)
    await expect
      .poll(async () => {
        const w = await view(page)
        return Math.abs(w.lat - next.latitude) < 0.005 && Math.abs(w.lon - next.longitude) < 0.005
      })
      .toBe(true)
    await expect(testid(page, 'map-locate')).toHaveClass(/locate-following/)
    await mapIdle(page)
    await expect.poll(() => tilesOf(net.answered).length).toBeGreaterThan(0)
    expect(Math.max(...tileZooms(net.answered))).toBeLessThanOrEqual(FOLLOW_CAP)
    // Nothing but OpenStreetMap was asked (no photo host: no card is open).
    expect(net.answered.filter((u) => !/tile\.openstreetmap\.org/.test(u))).toEqual([])

    // Stop following: the map is the area the person looks at again, and finer tiles are allowed (the notice says so).
    await testid(page, 'map-locate').click()
    await expect(testid(page, 'map-locate')).not.toHaveClass(/locate-following/)
    net.answered.length = 0
    await setView(page, 55.95, -3.19, 16)
    await mapIdle(page)
    await expect.poll(() => tileZooms(net.answered)).toContain(16)
  })

  test('BE-PRIV-02 with online detail off, following an injected position asks for no tile at all; and none is asked for below zoom 10 [REQ-14][REQ-05]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HOME)
    await startOnMap(page)
    await mapSettled(page)

    // Below zoom 10, with online detail on: only the app's own overview map is drawn.
    net.answered.length = 0
    for (const z of [9, 8, 6]) {
      await setView(page, HOME.latitude, HOME.longitude, z)
      await mapIdle(page)
    }
    expect(tilesOf(net.answered)).toEqual([])
    expect(await page.locator('.leaflet-tile').count()).toBeGreaterThan(0)

    // Online detail off, then follow the person and let them move.
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-settings').click()
    await testid(page, 'settings-online').click()
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'false')
    await testid(page, 'route-back').click()
    await closeReturnedMenu(page)
    await mapIdle(page)
    net.answered.length = 0

    await follow(page)
    await expect.poll(async () => (await view(page)).zoom).toBe(14)
    await mapIdle(page)
    await context.setGeolocation({ latitude: 54.9852, longitude: -1.5904, accuracy: 12 })
    await expect.poll(async () => Math.abs((await view(page)).lat - 54.9852) < 0.005).toBe(true)
    await mapIdle(page)
    // And by hand, at street zoom and below 10.
    await setView(page, 54.98, -1.6, 18)
    await mapIdle(page)
    await setView(page, 54.98, -1.6, 7)
    await mapIdle(page)
    expect(tilesOf(net.answered)).toEqual([])
    expect(net.answered).toEqual([])
  })
})
