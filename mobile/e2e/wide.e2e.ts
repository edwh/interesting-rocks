import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { api, apiWith, startApp, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { openCardFromList, startOnMap, zoomAtRest } from './support/map'
import { controlNetwork } from './support/net'
import { repoRoot } from './support/ports'

// The wide layout (ux.md 1.5): from 720 CSS px of window width the sheets become a panel at the left with the map
// usable beside it, the menu a drawer, the Welcome sheet and the pages a column of readable width; a change of size
// keeps what is open; a phone's window is exactly as before. Each wide state is also saved as a picture in build/wide/
// (not kept in git) for a person to look at [REQ-03][REQ-04].

const SIDE = 384
const DRAWER = 320
const REM = 16
const ANGEL = fixturePlace('angel-of-the-north')
const OTHER = fixturePlace('another-place')

const SIZES = [
  { label: 'ipad-landscape', width: 1024, height: 768 },
  { label: 'ipad-portrait', width: 768, height: 1024 },
  { label: 'ipad-large', width: 1366, height: 1024 },
] as const
const PHONE = { width: 390, height: 844 }

const shots = join(repoRoot(), 'build', 'wide')
mkdirSync(shots, { recursive: true })
/** A picture of the page once every sheet has finished sliding in. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)))
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

/** Where an element is drawn once its own animation (a sheet sliding in) has ended. */
async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await l.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const b = await l.boundingBox()
  if (b === null) throw new Error('not drawn')
  return b
}
const sheet = (page: Page, layer: string) => testid(page, `layer-${layer}`).locator(':scope > section')
/** The advertisement strip's height: the frame, and so the map, ends above it. */
const AD = 50
const mapView = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())
/** Degrees of longitude per CSS px at a zoom (Web Mercator, 256 px tiles). */
const lonPerPx = (zoom: number) => 360 / (256 * 2 ** zoom)

/** The map so that a place's pin stands `dx` px right of the map's middle, at zoom 15. */
async function placeAt(page: Page, p: { lat: number; lon: number }, dx: number): Promise<void> {
  await apiWith(page, (a, v) => (a as { map: { setView(lat: number, lon: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, 15), {
    lat: p.lat,
    lon: p.lon - dx * lonPerPx(15),
  })
}

for (const size of SIZES) {
  test.describe(`a wide window, ${size.width} by ${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1 })

    test(`BE-WIDE-01 ${size.label}: the Welcome sheet is a column in the middle; the list and the card are a panel at the left with the map usable beside it; a pin tapped changes the card; Show on map centres the place beside the panel [REQ-03][REQ-04]`, async ({ page, context }) => {
      await controlNetwork(context)
      await startApp(page)
      await expect(page.getByTestId('app-root')).toHaveAttribute('data-layout', 'wide')

      // The Welcome sheet: a card of readable width in the middle, not across the screen.
      const welcome = sheet(page, 'welcome')
      await expect(testid(page, 'layer-welcome')).toHaveAttribute('data-shape', 'column')
      const w = await box(welcome)
      expect(w.width).toBeLessThanOrEqual(34 * REM + 1)
      expect(Math.abs(w.x + w.width / 2 - size.width / 2)).toBeLessThanOrEqual(2)
      expect(w.y).toBeGreaterThan(0)
      await shoot(page, `${size.label}-welcome`)
      await testid(page, 'welcome-go').click()
      await expect(testid(page, 'layer-welcome')).toHaveCount(0)

      // The map alone: the search bar no wider than it reads well, the controls along the bottom, the advertisement strip.
      const bar = await box(testid(page, 'map-top-bar'))
      expect(bar.width).toBeLessThanOrEqual(32 * REM + 1)
      await expect(testid(page, 'ad-slot')).toBeVisible()
      expect((await box(testid(page, 'ad-slot'))).width).toBeCloseTo(size.width, 0)
      await shoot(page, `${size.label}-map`)

      // The list: a panel at the left, as tall as the frame above the advertisement; the map's controls beside it.
      await testid(page, 'map-list').click()
      await expect(testid(page, 'layer-list')).toHaveAttribute('data-shape', 'side')
      const list = await box(sheet(page, 'list'))
      expect(list.x).toBe(0)
      expect(list.width).toBeCloseTo(SIDE, 0)
      expect(list.y).toBe(0)
      expect(list.height).toBeCloseTo(size.height - AD, 0)
      expect((await box(testid(page, 'map-filters'))).x).toBeGreaterThanOrEqual(SIDE)
      expect((await box(testid(page, 'map-menu'))).x).toBeGreaterThanOrEqual(SIDE)
      expect((await box(testid(page, 'map-attribution'))).x).toBeGreaterThanOrEqual(SIDE)
      await expect(testid(page, 'map')).not.toHaveAttribute('inert', '')
      await expect(testid(page, 'sheet-scrim')).toHaveCount(0)
      await shoot(page, `${size.label}-list`)

      // A place from the list: its card takes the panel.
      await testid(page, 'list-search').fill('angel')
      await expect(testid(page, 'list-count').first()).toContainText(/match/)
      await testid(page, 'place-row-angel-of-the-north').click()
      await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'side')
      await expect(testid(page, 'layer-list')).toHaveCount(0)
      const card = page.getByRole('dialog').getByRole('heading', { level: 2 })
      await expect(card).toHaveText(ANGEL.name)
      expect((await box(sheet(page, 'card'))).width).toBeCloseTo(SIDE, 0)
      await shoot(page, `${size.label}-card`)

      // Show on map: the card stays and the place is in the middle of the map beside it.
      await testid(page, 'card-zoom').click()
      await expect.poll(async () => (await mapView(page)).zoom).toBeGreaterThanOrEqual(15)
      await expect(testid(page, 'layer-card')).toBeVisible()
      await expect
        .poll(async () => {
          const v = await mapView(page)
          return Math.round((ANGEL.lon - v.lon) / lonPerPx(v.zoom))
        })
        .toBe(SIDE / 2)

      // The map is still usable with the card open: the search chip, a zoom button, and a pin tapped beside the panel
      // opens its card (the words searched leave only their place drawn: the chip takes them away first).
      await testid(page, 'map-search-chip-clear').click()
      await expect(testid(page, 'map-search-chip')).toHaveCount(0)
      await expect(testid(page, 'layer-card')).toBeVisible()
      const z = (await mapView(page)).zoom
      await testid(page, 'map-zoom-out').click()
      await expect.poll(async () => (await mapView(page)).zoom).toBe(z - 1)
      const dx = Math.round((SIDE + (size.width - SIDE) / 2) - size.width / 2)
      // A move asked for while Leaflet's zoom animation runs is undone when the animation ends.
      await zoomAtRest(page)
      await placeAt(page, OTHER, dx)
      await page.mouse.click(size.width / 2 + dx, (size.height - AD) / 2)
      await expect(card).toHaveText(OTHER.name)
      await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'side')
      await shoot(page, `${size.label}-card-tapped`)
    })

    test(`BE-WIDE-02 ${size.label}: Layers and filters is a panel at the left, the menu a drawer, and a page from the menu a column of readable width [REQ-03][REQ-04]`, async ({ page, context }) => {
      await controlNetwork(context)
      await startOnMap(page)

      await testid(page, 'map-filters').click()
      await expect(testid(page, 'layer-filters')).toHaveAttribute('data-shape', 'side')
      const f = await box(sheet(page, 'filters'))
      expect(f.x).toBe(0)
      expect(f.width).toBeCloseTo(SIDE, 0)
      expect((await box(testid(page, 'filters-done'))).y + 48).toBeLessThanOrEqual(size.height - AD + 1)
      await shoot(page, `${size.label}-filters`)
      await testid(page, 'filters-done').click()
      await expect(testid(page, 'layer-filters')).toHaveCount(0)

      await testid(page, 'map-menu').click()
      await expect(testid(page, 'layer-menu')).toHaveAttribute('data-shape', 'drawer')
      const m = await box(sheet(page, 'menu'))
      expect(m.x).toBe(0)
      expect(m.width).toBeCloseTo(DRAWER, 0)
      await expect(testid(page, 'map')).toHaveAttribute('inert', '')
      await shoot(page, `${size.label}-menu`)

      await testid(page, 'menu-settings').click()
      await expect(testid(page, 'page-settings')).toHaveAttribute('data-shape', 'column')
      const body = await box(testid(page, 'page-settings').locator('.route-body > *').first())
      expect(body.width).toBeLessThanOrEqual(40 * REM + 1)
      expect(Math.abs(body.x + body.width / 2 - size.width / 2)).toBeLessThanOrEqual(2)
      const back = await box(testid(page, 'route-back'))
      expect(back.x).toBeGreaterThan(body.x - 3 * REM)
      await shoot(page, `${size.label}-settings`)
    })
  })
}

test.describe('a change of window size', () => {
  test.use({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 })

  test('BE-WIDE-03 a card open on a wide window stays open as the window narrows to a phone and widens again, in the shape of each [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    const card = page.getByRole('dialog').getByRole('heading', { level: 2 })
    await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'side')

    await page.setViewportSize(PHONE)
    await expect(page.getByTestId('app-root')).toHaveAttribute('data-layout', 'narrow')
    await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'sheet')
    await expect(card).toHaveText(ANGEL.name)
    const narrow = await box(sheet(page, 'card'))
    expect(narrow.x).toBe(0)
    expect(narrow.width).toBeCloseTo(PHONE.width, 0)
    await expect(testid(page, 'map')).toHaveAttribute('inert', '')
    await shoot(page, 'resize-narrow-card')

    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'side')
    await expect(card).toHaveText(ANGEL.name)
    await expect(testid(page, 'map')).not.toHaveAttribute('inert', '')
    // Back still closes the card, as on a phone.
    await page.keyboard.press('Escape')
    await expect(testid(page, 'layer-card')).toHaveCount(0)
  })

  test('BE-WIDE-04 with insets on every side (an iPad\'s corners and home bar, a phone on its side), the panel and the controls keep inside them [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    // The insets a device would give through env(); the app reads them only through these variables.
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style')
        s.textContent = ':root { --safe-top: 24px !important; --safe-right: 40px !important; --safe-bottom: 20px !important; --safe-left: 44px !important; }'
        document.head.appendChild(s)
      })
    })
    await startOnMap(page)
    // The layout measures the insets when the window changes; a nudge of the size, as a turn would give.
    await page.setViewportSize({ width: 1023, height: 768 })
    await page.setViewportSize({ width: 1024, height: 768 })
    const menu = await box(testid(page, 'map-menu'))
    expect(menu.x).toBeGreaterThanOrEqual(44)
    expect(menu.y).toBeGreaterThanOrEqual(24)
    const locate = await box(testid(page, 'map-locate'))
    expect(locate.x + locate.width).toBeLessThanOrEqual(1024 - 40)

    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    const panel = await box(sheet(page, 'card'))
    expect(panel.width).toBeCloseTo(SIDE + 44, 0)
    const close = await box(testid(page, 'sheet-close'))
    expect(close.x).toBeGreaterThanOrEqual(44)
    expect(close.y).toBeGreaterThanOrEqual(24)
    // The map's own controls beside the panel, not under it and not in the safe area again.
    expect((await box(testid(page, 'map-filters'))).x).toBeGreaterThanOrEqual(SIDE + 44)
    expect((await box(testid(page, 'map-menu'))).x).toBeGreaterThanOrEqual(SIDE + 44)
    await shoot(page, 'insets-card')
  })
})

test.describe('the other screens on a wide window', () => {
  test.use({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 })

  test('BE-WIDE-06 Your places, Which way? and a dialog: the pages a column of readable width, the dialog its own size [REQ-03][REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-places').click()
    const first = await box(testid(page, 'places-tab-visited'))
    // With adding a place on (the server says so, as the live one does) the last tab is "Added by you" (new-places.md 2.1).
    const last = await box(testid(page, 'places-tab-added'))
    expect(first.x).toBeCloseTo((1024 - 40 * REM) / 2, 0)
    expect(last.x + last.width).toBeCloseTo((1024 + 40 * REM) / 2, 0)
    await shoot(page, 'ipad-landscape-your-places')
    // Back from a page opened from the Menu comes back to the Menu (S-02), here the drawer.
    await testid(page, 'route-back').click()
    await expect(testid(page, 'layer-menu')).toHaveAttribute('data-shape', 'drawer')
    await testid(page, 'sheet-close').click()
    await expect(testid(page, 'layer-menu')).toHaveCount(0)

    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await testid(page, 'card-way').click()
    // The explanation before asking for the position: a dialog of its own size, in the middle.
    const dialog = await box(testid(page, 'dialog'))
    expect(dialog.width).toBeLessThanOrEqual(320)
    expect(Math.abs(dialog.x + dialog.width / 2 - 512)).toBeLessThanOrEqual(2)
    await shoot(page, 'ipad-landscape-dialog')
    await testid(page, 'dialog-cancel').click()
    await expect(testid(page, 'layer-way')).toHaveAttribute('data-shape', 'column')
    const status = await box(testid(page, 'way-status'))
    expect(status.x).toBeGreaterThanOrEqual((1024 - 40 * REM) / 2 - 1)
    expect(status.x + status.width).toBeLessThanOrEqual((1024 + 40 * REM) / 2 + 1)
    await shoot(page, 'ipad-landscape-which-way')
  })
})

test.describe('a phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 })

  test('BE-WIDE-07 at 844 by 390 the window is wide: the card is a panel beside the map, and Filters and its Done fit the short screen [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await expect(page.getByTestId('app-root')).toHaveAttribute('data-layout', 'wide')
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'side')
    expect((await box(testid(page, 'map-locate'))).x).toBeGreaterThan(SIDE)
    await expect(testid(page, 'map')).not.toHaveAttribute('inert', '')
    await shoot(page, 'phone-sideways-card')
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'layer-filters')).toHaveAttribute('data-shape', 'side')
    const done = await box(testid(page, 'filters-done'))
    expect(done.y + done.height).toBeLessThanOrEqual(390 - AD + 1)
    await shoot(page, 'phone-sideways-filters')
  })
})

test.describe('a phone\'s window', () => {
  test.use({ viewport: PHONE })

  test('BE-WIDE-05 at 390 by 844 the layout is the phone\'s: the list and the card are sheets across the bottom with the map behind them held [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startApp(page)
    await expect(page.getByTestId('app-root')).toHaveAttribute('data-layout', 'narrow')
    await expect(testid(page, 'layer-welcome')).toHaveAttribute('data-shape', 'sheet')
    const welcome = await box(sheet(page, 'welcome'))
    expect(welcome.x).toBe(0)
    expect(welcome.width).toBeCloseTo(PHONE.width, 0)
    await testid(page, 'welcome-go').click()

    const bar = await box(testid(page, 'map-top-bar'))
    expect(bar.x).toBe(0)
    expect(bar.width).toBeCloseTo(PHONE.width, 0)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'layer-list')).toHaveAttribute('data-shape', 'sheet')
    const list = await box(sheet(page, 'list'))
    expect(list.x).toBe(0)
    expect(list.width).toBeCloseTo(PHONE.width, 0)
    expect(list.y + list.height).toBeCloseTo(PHONE.height - AD, 0)
    await expect(testid(page, 'sheet-handle')).toBeVisible()
    await expect(testid(page, 'map')).toHaveAttribute('inert', '')

    await testid(page, 'list-search').fill('angel')
    await expect(testid(page, 'list-count').first()).toContainText(/match/)
    await testid(page, 'place-row-angel-of-the-north').click()
    await expect(testid(page, 'layer-card')).toHaveAttribute('data-shape', 'sheet')
    // Show on map closes the card on a phone and centres the place on the whole map.
    await testid(page, 'card-zoom').click()
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    await expect.poll(async () => Math.abs((await mapView(page)).lon - ANGEL.lon) < 1e-4).toBe(true)
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'layer-menu')).toHaveAttribute('data-shape', 'sheet')
    await testid(page, 'menu-settings').click()
    await expect(testid(page, 'page-settings')).toHaveAttribute('data-shape', 'full')
  })
})
