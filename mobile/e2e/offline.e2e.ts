import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { clearHostRequests, nav, startApp, testid } from './support/harness'
import { closeSheet, expectPlacesDrawn, listCount, mapSettled, settledCount, startOnMap, viewBritain } from './support/map'
import { controlNetwork, isLocal, pageText, RAW_WORDS, serverRequests } from './support/net'
import type { Network } from './support/net'

// The phone carries everything it needs: with the network switched off after the first start each milestone-1 screen
// still works, nothing is asked of the network, and a photo shows its placeholder with the credit that is kept in the
// database [REQ-05][REQ-06]. "Off" means the browser says it is offline and every third-party address is refused and
// remembered; the app's own files stay reachable, as they are on the phone.

/** Starts online, lets the map settle, then switches the network off. */
async function startThenOffline(page: Page, context: BrowserContext): Promise<Network> {
  const net = await controlNetwork(context)
  await startOnMap(page)
  await viewBritain(page)
  await mapSettled(page)
  await clearHostRequests(page)
  await net.off(page)
  await expect(testid(page, 'map-offline')).toBeVisible()
  net.answered.length = 0
  net.refused.length = 0
  return net
}

/** What tried to leave the phone since the network went off: refused third parties and calls for a server or the data address. */
async function leftThePhone(page: Page, net: Network): Promise<string[]> {
  return [...net.answered, ...net.refused, ...(await serverRequests(page))]
}

async function expectCleanText(page: Page, where: string): Promise<void> {
  const text = await pageText(page)
  expect(text, `${where}: ${text.slice(0, 200)}`).not.toMatch(RAW_WORDS)
}

test.describe('with the network off', () => {
  test('BE-OFFLINE-01 the map, its filters, search and the list work with the network off, and nothing is asked of the network [REQ-03][REQ-05]', async ({ page, context }) => {
    const net = await startThenOffline(page, context)

    // Pins and clusters over the built-in overview map.
    const d = await mapSettled(page)
    expect(d.items.length).toBeGreaterThan(5)
    await expectPlacesDrawn(page, await settledCount(page))
    await expect(testid(page, 'map-offline')).toContainText('Offline')
    expect(await page.locator('.leaflet-tile').count()).toBeGreaterThan(0)

    // A filter changes what is drawn and counted.
    const all = await settledCount(page)
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await closeSheet(page)
    await expect.poll(() => listCount(page)).toBeLessThan(all)
    await expectPlacesDrawn(page, await settledCount(page))
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await closeSheet(page)
    await expect.poll(() => listCount(page)).toBe(all)

    // The zoom buttons and a search by words, then the list.
    await testid(page, 'map-zoom-in').click()
    await mapSettled(page)
    await viewBritain(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toBeVisible()
    await testid(page, 'list-search').fill('kelpies')
    await expect(testid(page, 'list-count').first()).toHaveText('1 match')
    await expect(testid(page, 'place-row-kelpies')).toBeVisible()
    await expectCleanText(page, 'the list')
    await closeSheet(page)
    await testid(page, 'map-search-chip-clear').click()

    // Your places, from the Menu.
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-places').click()
    await expect(testid(page, 'page-places')).toBeVisible()
    await expectCleanText(page, 'Your places')

    expect(await leftThePhone(page, net)).toEqual([])
  })

  test('BE-OFFLINE-02 a place card with the network off shows its facts, the photo placeholder and the credit, and no photo is asked for [REQ-05][REQ-13]', async ({ page, context }) => {
    const net = await startThenOffline(page, context)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('angel')
    await testid(page, 'place-row-angel-of-the-north').click()
    await expect(testid(page, 'card-place')).toBeVisible()
    const card = testid(page, 'layer-card')
    await expect(card.getByRole('heading', { name: 'Angel of the North' })).toBeVisible()
    await expect(testid(page, 'card-facts')).toContainText('Antony Gormley')
    // The placeholder says why there is no picture; the author and licence stay.
    await expect(testid(page, 'card-photo-offline')).toBeVisible()
    await expect(testid(page, 'card-photo-offline')).toContainText('Photo available online')
    await expect(testid(page, 'card-photo')).toHaveCount(0)
    await expect(testid(page, 'card-credit')).toContainText('David Wilson Clarke')
    await expect(testid(page, 'card-credit')).toContainText('CC BY 2.5')
    await expect(card.locator('img')).toHaveCount(0)
    await expectCleanText(page, 'the card')
    // Signed out (I-25) the marking buttons stay, with the note that they need an account; signed in they work with the
    // network off (that browser test waits for the sign-in harness; CT-CARDSHEET-04 holds it).
    await expect(testid(page, 'card-want')).toBeVisible()
    await expect(testid(page, 'card-signin-note')).toBeVisible()
    await expect(testid(page, 'card-directions')).toBeVisible()
    expect(await leftThePhone(page, net)).toEqual([])
  })

  test('BE-OFFLINE-03 distance and bearing from an injected position work with the network off [REQ-06]', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 54.9051, longitude: -1.58952, accuracy: 15 })
    const net = await startThenOffline(page, context)
    await testid(page, 'map-locate').click()
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('angel')
    await testid(page, 'place-row-angel-of-the-north').click()
    await expect(testid(page, 'card-chip')).toHaveText(/^0\.[56] mi north$/)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'way-distance')).toHaveText(/^0\.[56] mi$/)
    await expect(testid(page, 'way-direction')).toHaveText('north')
    await expectCleanText(page, 'Which way?')
    expect(await leftThePhone(page, net)).toEqual([])
  })

  test('BE-OFFLINE-04 every settings screen opens with the network off, the places status says it is offline and no word is raw [REQ-05]', async ({ page, context }) => {
    const net = await startThenOffline(page, context)
    const screens: Array<[string, string]> = [
      ['/settings', 'settings'],
      ['/settings/data', 'data-page'],
      ['/settings/about', 'about'],
      ['/settings/credits', 'credits'],
      ['/settings/licences', 'licences'],
      ['/settings/privacy', 'privacy-notice'],
    ]
    for (const [path, id] of screens) {
      await nav(page, path)
      await expect(testid(page, id), path).toBeVisible()
      await expectCleanText(page, path)
    }
    // The credits still list the layers and the third-party sources.
    await nav(page, '/settings/credits')
    await expect(testid(page, 'credit-layer-gormley')).toBeVisible()
    // Check for updates, offline: a plain sentence and no error text.
    await nav(page, '/settings/data')
    await testid(page, 'data-check').click()
    await expect(testid(page, 'data-page')).toContainText('You need a connection to check for updates.')
    await expectCleanText(page, 'the places status')
    expect(await leftThePhone(page, net)).toEqual([])
  })

  test('BE-OFFLINE-05 going back online makes the photo of an open card load again [REQ-05][REQ-13]', async ({ page, context }) => {
    const net = await startThenOffline(page, context)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('angel')
    await testid(page, 'place-row-angel-of-the-north').click()
    await expect(testid(page, 'card-photo-offline')).toBeVisible()
    await net.on(page)
    await expect(testid(page, 'card-photo')).toBeVisible()
    await expect(testid(page, 'card-photo-offline')).toHaveCount(0)
    await expect.poll(() => net.answered.filter((u) => u.includes('wikimedia.org'))).toHaveLength(1)
  })

  test('BE-OFFLINE-06 a first start with no connection asks nobody and shows the map [REQ-03][REQ-05]', async ({ page, context }) => {
    // The browser says it is offline and refuses every address but the app's own, from the very first request.
    const tried: string[] = []
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false })
    })
    await context.route(
      (url) => !isLocal(url),
      (route) => {
        tried.push(route.request().url())
        return route.abort('internetdisconnected')
      },
    )
    // The host's list is shared by the whole run: what the tests before this one asked for is not this start's.
    await clearHostRequests(page)
    await startApp(page)
    await expect(testid(page, 'page-map')).toBeVisible()
    await testid(page, 'welcome-go').click()
    await mapSettled(page)
    await expect(testid(page, 'map-offline')).toBeVisible()
    expect(tried).toEqual([])
    expect(await serverRequests(page)).toEqual([])
  })
})
