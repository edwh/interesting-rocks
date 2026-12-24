import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, apiWith, nav, startApp, testid } from './support/harness'
import { closeSheet, markAsBefore, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'

// The Android back button through the test seam (architecture.md 7.3): the top layer closes first, then the route goes
// back, then the map goes to the background. Escape does the same for layers in a browser. And the links that open the
// app at a place (architecture.md 7.4) [REQ-03][REQ-04].

type Back = { action: string; layer?: string }
const press = (page: Page) => api(page, (a) => (a as { pressBack(): Promise<Back> }).pressBack())
const stack = (page: Page) => api(page, (a) => (a as { layers: { stack(): string[] } }).layers.stack())
const path = (page: Page) => api(page, (a) => (a as { router: { path(): string } }).router.path())
const openLink = (page: Page, url: string) => apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), url)

const mapZoom = (page: Page) => api(page, (a) => (a as { map: { view(): { zoom: number } } }).map.view().zoom)

test.describe('the back order', () => {
  test('BE-BACK-01 back closes the layers one by one, the newest first, and only then leaves the map for the background; Escape closes a layer too [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    // The list closes when a row opens its card (ux.md S-07); Which way? and the photo viewer open over the card.
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    expect(await stack(page)).toEqual(['card'])

    await testid(page, 'card-photo').click()
    await expect(testid(page, 'layer-viewer')).toBeVisible()
    expect(await stack(page)).toEqual(['card', 'viewer'])
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'viewer' })
    await expect(testid(page, 'layer-viewer')).toHaveCount(0)
    await expect(testid(page, 'layer-card')).toBeVisible()

    await testid(page, 'card-directions').click()

    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'layer-way')).toBeVisible()
    expect(await stack(page)).toEqual(['card', 'way', 'dialog'])
    // With no position yet, Which way? asked first (the explainer): back answers "Not now" before anything else.
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'dialog' })
    expect(await stack(page)).toEqual(['card', 'way'])
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'way' })
    await expect(testid(page, 'layer-way')).toHaveCount(0)
    await expect(testid(page, 'layer-card')).toBeVisible()
    expect(await path(page)).toBe('/')

    // Escape is the browser's back for layers.
    await page.keyboard.press('Escape')
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    expect(await stack(page)).toEqual([])

    // Nothing open and on the map: the app goes to the background (the minimise call).
    expect(await press(page)).toEqual({ action: 'minimize' })
    await expect(testid(page, 'page-map')).toBeVisible()
  })

  test('BE-BACK-02 a layer opened over a screen closes before the screen does, and a screen reached by the menu goes back to the map [REQ-03][REQ-09]', async ({ page }) => {
    await startOnMap(page)
    // One place visited, so Your places has a row to open (on the phone from before I-25: signed out the app marks nothing).
    await markAsBefore(page, 'angel-of-the-north')

    await testid(page, 'map-menu').click()
    await testid(page, 'menu-places').click()
    await expect(testid(page, 'page-places')).toBeVisible()
    expect(await stack(page)).toEqual([])

    // A place opens on the map, as a card over it (ux.md S-11); the screen it came from is replaced, not kept.
    await testid(page, 'places-row-angel-of-the-north').click()
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(testid(page, 'page-map')).toBeVisible()
    expect(await path(page)).toBe('/')
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'card' })
    expect(await press(page)).toEqual({ action: 'minimize' })
  })

  test('BE-BACK-04 back from Your places or My reports, reached by the menu, comes back to the menu over the map; back again closes it [REQ-03][REQ-09]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-places').click()
    await expect(testid(page, 'page-places')).toBeVisible()
    expect(await press(page)).toEqual({ action: 'router-back' })
    await expect(testid(page, 'page-map')).toBeVisible()
    expect(await path(page)).toBe('/')
    await expect(testid(page, 'layer-menu')).toBeVisible()
    expect(await stack(page)).toEqual(['menu'])

    // My reports, left by its arrow: the menu again.
    await testid(page, 'menu-reports').click()
    await expect(testid(page, 'page-reports')).toBeVisible()
    await testid(page, 'route-back').click()
    await expect(testid(page, 'layer-menu')).toBeVisible()
    expect(await path(page)).toBe('/')

    // Back closes the menu, and the map is left as it was: a second visit to the map does not bring the menu back.
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'menu' })
    expect(await stack(page)).toEqual([])
    await nav(page, '/settings')
    await expect(testid(page, 'settings')).toBeVisible()
    expect(await press(page)).toEqual({ action: 'router-back' })
    await expect(testid(page, 'page-map')).toBeVisible()
    expect(await stack(page)).toEqual([])
  })

  test('BE-BACK-03 the Welcome sheet is a layer, so back closes it first; screens opened one from another go back one at a time [REQ-03]', async ({ page }) => {
    await startApp(page)
    expect(await stack(page)).toEqual(['welcome'])
    expect(await press(page)).toEqual({ action: 'close-layer', layer: 'welcome' })
    await expect(testid(page, 'layer-welcome')).toHaveCount(0)

    await nav(page, '/settings')
    await nav(page, '/settings/credits')
    await expect(testid(page, 'credits')).toBeVisible()
    expect(await press(page)).toEqual({ action: 'router-back' })
    await expect(testid(page, 'settings')).toBeVisible()
    expect(await path(page)).toBe('/settings')
    expect(await press(page)).toEqual({ action: 'router-back' })
    await expect(testid(page, 'page-map')).toBeVisible()
  })
})

test.describe('links to a place', () => {
  test('BE-LINK-01 a link to a place on a layer that is off opens its card on the map without changing the filters, whichever screen is open [REQ-03][REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await expect(testid(page, 'layer-switch-gormley')).toHaveAttribute('aria-checked', 'false')
    await closeSheet(page)
    const badge = await testid(page, 'map-filters').getAttribute('aria-label')

    await openLink(page, 'https://edwh.github.io/interesting-rocks/#angel-of-the-north')
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(testid(page, 'layer-card').getByRole('heading', { name: 'Angel of the North' })).toBeVisible()
    await expect(testid(page, 'card-hidden')).toBeVisible()
    await expect.poll(() => mapZoom(page)).toBeGreaterThanOrEqual(14)

    // The layer is still off, and the Filters button still says the same.
    await closeSheet(page)
    await expect(testid(page, 'map-filters')).toHaveAttribute('aria-label', badge as string)
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'layer-switch-gormley')).toHaveAttribute('aria-checked', 'false')
    await closeSheet(page)

    // The app's own form of the link works as well.
    await openLink(page, 'interestingrocks://place/kelpies')
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(testid(page, 'card-kelpies')).toBeVisible()
  })

  test('BE-LINK-03 a link opened while another screen is showing takes the person to the map, with the card open and the map at the place [REQ-03]', async ({ page }) => {
    await startOnMap(page)
    await nav(page, '/settings')
    await expect(testid(page, 'settings')).toBeVisible()
    await openLink(page, 'interestingrocks://place/angel-of-the-north')
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'layer-card').getByRole('heading', { name: 'Angel of the North' })).toBeVisible()
    await expect.poll(() => mapZoom(page)).toBeGreaterThanOrEqual(14)
    const view = await api(page, (a) => (a as { map: { view(): { lat: number; lon: number } } }).map.view())
    expect(view.lat).toBeCloseTo(54.91412, 1)
    expect(view.lon).toBeCloseTo(-1.58952, 1)
  })

  test('BE-LINK-02 a link to a place that is not in this version of the map says so and opens nothing; a link that means nothing is ignored [REQ-03]', async ({ page }) => {
    await startOnMap(page)
    await openLink(page, 'interestingrocks://place/no-such-place-anywhere')
    await expect(testid(page, 'snackbar')).toContainText("That place isn't in this version of the map.")
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    expect(await stack(page)).toEqual([])

    await openLink(page, 'https://example.test/#angel-of-the-north')
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    await expect(testid(page, 'page-map')).toBeVisible()
  })
})
