import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, apiWith, startApp, testid } from './support/harness'
import { closeSheet, mapSettled, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork, tileZooms, tilesOf } from './support/net'

// Settings (ux.md S-20): distances in miles or kilometres everywhere they are shown, the look, the text size, and the
// online map detail, which must never ask OpenStreetMap for a tile when it is off and only from zoom 10 when it is on
// [REQ-04][REQ-06][REQ-13].

async function openSettings(page: Page): Promise<void> {
  await testid(page, 'map-menu').click()
  await testid(page, 'menu-settings').click()
  await expect(testid(page, 'settings')).toBeVisible()
}
/** Back from Settings (reached by the Menu) brings the Menu back over the map (ux.md, BE-BACK-04); Back again closes it. */
async function backToMap(page: Page): Promise<void> {
  await testid(page, 'route-back').click()
  await expect(testid(page, 'page-map')).toBeVisible()
  await expect(testid(page, 'layer-menu')).toBeVisible()
  expect(await api(page, (a) => (a as { pressBack(): Promise<unknown> }).pressBack())).toEqual({ action: 'close-layer', layer: 'menu' })
  await expect(testid(page, 'layer-menu')).toBeHidden()
}
const choose = (page: Page, group: string, label: string) => testid(page, group).getByLabel(label, { exact: true }).check()
const setView = (page: Page, lat: number, lon: number, zoom: number) =>
  apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, v.zoom), { lat, lon, zoom })
const mapIdle = (page: Page) => api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())

test.describe('settings', () => {
  test('BE-SET-01 changing to kilometres changes every distance shown: the card, the list, Which way?, the slider and its label; and it is kept across a restart [REQ-06][REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    // Central London: several places within ten kilometres, and the Angel of the North far to the north.
    await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278, accuracy: 12 })
    await startOnMap(page, { hooks: { keepDb: true } })
    await testid(page, 'map-locate').click()
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')
    await expect(testid(page, 'distance-card')).toContainText('1 mile')
    await expect(testid(page, 'distance-card')).toContainText('100 miles')

    await openSettings(page)
    await choose(page, 'settings-units', 'Kilometres')
    await expect(testid(page, 'settings-units').getByLabel('Kilometres')).toBeChecked()
    await backToMap(page)

    // The distance card and its label.
    await expect(testid(page, 'near-label')).toHaveText('Within 10 kilometres of your location')
    await expect(testid(page, 'distance-card')).toContainText('1 kilometre')
    await expect(testid(page, 'distance-card')).toContainText('100 kilometres')
    await expect(testid(page, 'near-slider')).toHaveAttribute('aria-valuetext', '10 kilometres')

    // The list: the count line and the distance tags.
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 kilometres of your location')
    const rows = page.locator('[data-testid^=place-row-]')
    await expect.poll(() => rows.count()).toBeGreaterThan(1)
    for (const text of await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText))) {
      expect(text).toMatch(/\d(\.\d)? (km|m)\b/)
      expect(text).not.toMatch(/\b(mi|yd)\b/)
    }
    await closeSheet(page)

    // The card chip and Which way? agree, in kilometres, for a place far away.
    await testid(page, 'near-clear').click()
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    const chip = await testid(page, 'card-chip').innerText()
    expect(chip).toMatch(/^[\d,]+ km north/)
    await testid(page, 'card-way').click()
    await expect(testid(page, 'way-distance')).toHaveText(chip.replace(/ north.*$/, ''))
    await expect(testid(page, 'way-distance')).not.toContainText('mi')
    await testid(page, 'layer-back').click()
    await closeSheet(page)

    // Kept: a restart still says kilometres. The settings screen is where the person was, and shows the choice.
    await openSettings(page)
    await reloadApp(page)
    await expect(testid(page, 'settings')).toBeVisible()
    await expect(testid(page, 'settings-units').getByLabel('Kilometres')).toBeChecked()
    await choose(page, 'settings-units', 'Miles')
    await backToMap(page)
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'layer-menu')).toBeVisible()
  })

  test('BE-SET-02 the look and the text size change the page at once and are kept across a restart [REQ-03]', async ({ page }) => {
    await startOnMap(page, { hooks: { keepDb: true } })
    const root = () =>
      page.evaluate(() => ({
        theme: document.documentElement.dataset.theme ?? null,
        contrast: document.documentElement.dataset.contrast ?? null,
        font: parseFloat(getComputedStyle(document.documentElement).fontSize),
        body: parseFloat(getComputedStyle(document.body).fontSize),
        bg: getComputedStyle(document.body).backgroundColor,
        ink: getComputedStyle(document.body).color,
      }))
    const before = await root()
    expect(before.theme).toBeNull()
    expect(before.font).toBeCloseTo(16, 1)

    await openSettings(page)
    await choose(page, 'settings-theme', 'Dark')
    await expect.poll(async () => (await root()).theme).toBe('dark')
    const dark = await root()
    expect(dark.bg).not.toBe(before.bg)
    expect(dark.ink).not.toBe(before.ink)

    await choose(page, 'settings-theme', 'Light')
    await expect.poll(async () => (await root()).theme).toBe('light')
    expect((await root()).bg).toBe(before.bg)

    await testid(page, 'settings-contrast').click()
    await expect.poll(async () => (await root()).contrast).toBe('high')
    await testid(page, 'settings-contrast').click()
    await expect.poll(async () => (await root()).contrast).toBeNull()

    await choose(page, 'settings-text-size', 'Larger')
    await expect.poll(async () => (await root()).font).toBeCloseTo(16 * 1.15, 1)
    await choose(page, 'settings-text-size', 'Largest')
    await expect.poll(async () => (await root()).font).toBeCloseTo(16 * 1.3, 1)
    // Everything is in rem, so the text itself grows with it.
    expect((await root()).body).toBeCloseTo(before.body * 1.3, 0)

    await choose(page, 'settings-theme', 'Dark')
    await expect.poll(async () => (await root()).theme).toBe('dark')
    await reloadApp(page)
    const kept = await root()
    expect(kept.theme).toBe('dark')
    expect(kept.font).toBeCloseTo(16 * 1.3, 1)
    // A restart brings back the screen the person was on.
    await expect(testid(page, 'settings')).toBeVisible()
    await expect(testid(page, 'settings-theme').getByLabel('Dark')).toBeChecked()
    await expect(testid(page, 'settings-text-size').getByLabel('Largest')).toBeChecked()
  })

  test('BE-SET-03 "Match my phone" follows the phone\'s own light or dark setting [REQ-03]', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await startOnMap(page)
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const light = await bg()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(bg).not.toBe(light)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(bg).toBe(light)
  })

  test('BE-SET-04 with Online map detail on, OpenStreetMap tiles are asked for from zoom 10 only; switched off, no tile is ever asked for [REQ-13][REQ-05]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await startOnMap(page)
    await mapSettled(page)

    // Below zoom 10 only the overview map is drawn.
    net.answered.length = 0
    await setView(page, 54.9, -1.6, 9)
    await mapIdle(page)
    await setView(page, 54.9, -1.6, 7)
    await mapIdle(page)
    expect(tilesOf(net.answered)).toEqual([])

    // From zoom 10 up the tiles come from OpenStreetMap, and from nowhere else.
    await setView(page, 54.9, -1.6, 10)
    await expect.poll(() => tilesOf(net.answered).length).toBeGreaterThan(0)
    await setView(page, 54.9, -1.6, 13)
    await expect.poll(() => tileZooms(net.answered)).toContain(13)
    expect(tileZooms(net.answered).every((z) => z >= 10)).toBe(true)
    expect(net.answered.filter((u) => !/(tile\.openstreetmap\.org|wikimedia\.org)/.test(u))).toEqual([])

    // Switched off: the same places at the same zoom ask for nothing.
    await openSettings(page)
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'true')
    await testid(page, 'settings-online').click()
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'false')
    await backToMap(page)
    await mapIdle(page)
    net.answered.length = 0
    await setView(page, 55.95, -3.19, 14)
    await mapIdle(page)
    await setView(page, 51.5, -0.12, 16)
    await mapIdle(page)
    await setView(page, 51.5, -0.12, 11)
    await mapIdle(page)
    expect(tilesOf(net.answered)).toEqual([])
    // The overview is still drawn from the app's own file.
    expect(await page.locator('.leaflet-tile').count()).toBeGreaterThan(0)

    // Switched on again: the tiles come back.
    await openSettings(page)
    await testid(page, 'settings-online').click()
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'true')
    await backToMap(page)
    await setView(page, 52.2, 0.12, 14)
    await expect.poll(() => tilesOf(net.answered).length).toBeGreaterThan(0)
    expect(tileZooms(net.answered).every((z) => z >= 10)).toBe(true)
  })

  test('BE-SET-05 the choice of Online map detail is kept across a restart [REQ-13]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await startApp(page, { hooks: { keepDb: true } })
    await testid(page, 'welcome-go').click()
    await openSettings(page)
    await testid(page, 'settings-online').click()
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'false')
    await backToMap(page)
    await reloadApp(page)
    net.answered.length = 0
    await setView(page, 54.9, -1.6, 14)
    await mapIdle(page)
    expect(tilesOf(net.answered)).toEqual([])
    await openSettings(page)
    await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'false')
  })
})
