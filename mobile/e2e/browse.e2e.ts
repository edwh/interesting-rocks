import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, nav, startApp, testid } from './support/harness'
import { closeSheet, expectPlacesDrawn, goOffline, listCount, mapSettled, markAsBefore, openCardFromList, reloadApp, startOnMap, zoomAtRest } from './support/map'

/** A distance as the list writes it ("210 yd", "0.7 mi"), in metres. */
function metres(text: string): number {
  const m = /([\d.,]+)\s*(yd|mi|ft|km|m)\b/.exec(text)
  if (!m) throw new Error(`not a distance: ${text}`)
  const n = Number(m[1].replace(/,/g, ''))
  return n * ({ yd: 0.9144, mi: 1609.344, ft: 0.3048, km: 1000, m: 1 } as Record<string, number>)[m[2]]
}

async function hermetic(page: Page): Promise<string[]> {
  const tried: string[] = []
  await page.context().route(
    (url) => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost',
    (route) => {
      tried.push(route.request().url())
      return route.abort('internetdisconnected')
    },
  )
  return tried
}

test.describe('search, places near and the place card', () => {
  test('BE-SEARCH-01 a typed word with no apostrophe finds a place whose name has one, and its row opens the card [REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-list').click()
    // "Kings" is folded to the same letters as "King’s": the place is found by a word typed the easy way.
    await testid(page, 'list-search').fill('kings tunnel')
    // "1" alone would match "178 in view" before the words have been applied; the line says "1 match" once they have.
    await expect(testid(page, 'list-count').first()).toHaveText('1 match')
    const row = testid(page, 'place-row-wd-q121677764')
    await expect(row).toContainText('King’s Cross Light Tunnel')
    await row.click()
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'King’s Cross Light Tunnel' })).toBeVisible()
    // The map follows: the words are a chip and the search leaves only that place drawn.
    await closeSheet(page)
    await expect(testid(page, 'map-search-chip')).toContainText('kings tunnel')
    await expect.poll(() => listCount(page)).toBe(1)
    await expectPlacesDrawn(page, 1)
  })

  test('BE-NEAR-01 places near my position are listed nearest first with their distances [REQ-04][REQ-06]', async ({ page, context }) => {
    // Central London; the browser's own position is given by the test, nothing inside the app is faked.
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278, accuracy: 20 })
    await startOnMap(page)
    await testid(page, 'map-locate').click()
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')

    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 miles of your location')
    const rows = page.locator('[data-testid^=place-row-]')
    await expect.poll(() => rows.count()).toBeGreaterThan(3)
    const texts = await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText))
    const distances = texts.map((t) => metres(t))
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
    expect(distances[0]).toBeLessThan(1000)
    expect(distances.at(-1)).toBeLessThan(10 * 1609.344)
    // The words say which way and how far, from my position, with units from the settings.
    // (number and unit joined by a no-break space, so a line never ends between them: D-UX-05)
    expect(texts[0]).toMatch(/\d+ (yd|mi)/)
  })

  test('BE-NEAR-03 "My location" for a person far from the places says where they are and draws no empty circle [REQ-04][REQ-06]', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 40.7128, longitude: -74.006, accuracy: 20 })
    await startOnMap(page)
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await expect(testid(page, 'snackbar')).toContainText("You're a long way from these places. They're all in Britain and Northern Ireland.")
    await expect(testid(page, 'near-label')).toHaveCount(0)
    await expect(page.locator('path.ir-near')).toHaveCount(0)
    // The places are still all there to see.
    await expect.poll(() => listCount(page), { timeout: 15_000 }).toBeGreaterThan(100)
  })
})

test.describe('the place card', () => {
  test('BE-CARD-01 the card of a fixture place shows its facts, when it was last seen, its sources and the credit of each photo, with no connection [REQ-03][REQ-13]', async ({ page, context }) => {
    const tried = await goOffline(context)
    await startOnMap(page)
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    const card = testid(page, 'layer-card')
    await expect(card.getByRole('heading', { name: 'Angel of the North' })).toBeVisible()
    const facts = testid(page, 'card-facts')
    await expect(facts).toContainText('Artist')
    await expect(facts).toContainText('Antony Gormley')
    await expect(facts).toContainText('Weathering steel figure with wings')
    await expect(facts).toContainText('1998')
    await expect(facts).toContainText('Free public access')
    await expect(facts).toContainText('Last seen')
    await expect(facts).toContainText('12 Aug 2016')
    await expect(facts).toContainText('Wikidata Q1325290')
    await expect(facts).toContainText('54.91412, -1.58952')
    // The layer's data line and the photo's author, licence and host, as links the person can follow later.
    await expect(testid(page, 'card-data')).toContainText('© OpenStreetMap contributors (ODbL)')
    const credit = testid(page, 'card-credit')
    await expect(credit).toContainText('David Wilson Clarke')
    await expect(credit).toContainText('CC BY 2.5')
    await expect(credit).toContainText('Wikimedia Commons')
    await expect(credit.getByRole('link', { name: 'CC BY 2.5' })).toHaveAttribute('href', /creativecommons\.org/)
    // No connection: no photo was fetched, the actions are there.
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await expect(testid(page, 'card-want')).toBeVisible()
    await expect(testid(page, 'card-directions')).toBeVisible()
    expect(tried).toEqual([])
  })

  test('BE-CARD-02 a tapped pin opens the card of that place [REQ-03]', async ({ page }) => {
    await hermetic(page)
    await startOnMap(page)
    // Go to Angel of the North, close the card and tap the pin that is left where the card was.
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await closeSheet(page)
    await testid(page, 'map-search-chip-clear').click()
    const pin = page.locator('.leaflet-marker-icon .pin').first()
    await expect(pin).toBeVisible()
    await pin.click()
    await expect(testid(page, 'layer-card')).toBeVisible()
    // The sheet's title (level 2) is the place's name; the card's sections below it (Recent visits) have their own headings.
    await expect(testid(page, 'layer-card').getByRole('heading', { level: 2 })).not.toHaveText('')
  })
})

test.describe('distance and direction', () => {
  test('BE-WAY-01 the card and Which way? say the same distance and direction from the position the map holds [REQ-06]', async ({ page, context }) => {
    await hermetic(page)
    await context.grantPermissions(['geolocation'])
    // About a kilometre south of the Angel of the North.
    await context.setGeolocation({ latitude: 54.9051, longitude: -1.58952, accuracy: 15 })
    await startOnMap(page)
    await testid(page, 'map-locate').click()
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    const chip = await testid(page, 'card-chip').innerText()
    expect(chip).toMatch(/^0\.[56] mi north$/) // number and unit joined by a no-break space (D-UX-05)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'way-distance')).toHaveText(chip.replace(/ north$/, ''))
    await expect(testid(page, 'way-direction')).toHaveText('north')
    await expect(testid(page, 'way-gps')).toContainText('15')
  })
})

test.describe('marks kept on the phone', () => {
  // Signed out the app writes no mark (I-25; the signed-out taps are BE-READONLY-01). These marks are on the phone from
  // before the rule, which keeps and shows them; marking them signed in through the card waits for the browser sign-in
  // harness.
  test('BE-MARKS-01 visited and want to visit already on the phone survive a reload, show on the map pins and are listed in Your places [REQ-09]', async ({ page }) => {
    await hermetic(page)
    await startOnMap(page)
    await markAsBefore(page, 'angel-of-the-north')
    await markAsBefore(page, 'kelpies', 'wishlist')
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await closeSheet(page)
    await testid(page, 'map-search-chip-clear').click()
    await openCardFromList(page, { search: 'kelpies', id: 'kelpies' })
    await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'true')
    await closeSheet(page)
    // The pins carry the badges at once.
    await expect(page.locator('.leaflet-marker-icon .pin.wanted')).toHaveCount(1)
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())

    await reloadApp(page)
    await expect(testid(page, 'layer-welcome')).toHaveCount(0)
    await nav(page, '/places')
    await expect(testid(page, 'page-places')).toBeVisible()
    await expect(testid(page, 'places-row-angel-of-the-north')).toBeVisible()
    await testid(page, 'places-tab-wanted').click()
    await expect(testid(page, 'places-row-kelpies')).toBeVisible()
    await expect(testid(page, 'places-row-angel-of-the-north')).toHaveCount(0)

    // Back on the map the pins are drawn again from the places the app already holds, with the badges.
    await testid(page, 'places-show-map').click()
    await expect(testid(page, 'page-map')).toBeVisible()
    const d = await mapSettled(page)
    expect(d.items.length).toBeGreaterThan(0)
    await expect(page.locator('.leaflet-marker-icon .pin.wanted').first()).toBeVisible()
  })

  test('BE-MAP-03 the zoom buttons zoom the map in and out [REQ-03]', async ({ page }) => {
    await startOnMap(page)
    await mapSettled(page)
    const zoom = () => page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { map: { view(): { zoom: number } } } } }).__IR_TEST__.api.map.view().zoom)
    const z0 = await zoom()
    await testid(page, 'map-zoom-in').click()
    await expect.poll(zoom).toBe(z0 + 1)
    await zoomAtRest(page)
    await testid(page, 'map-zoom-out').click()
    await expect.poll(zoom).toBe(z0)
  })
})

test.describe('credits', () => {
  test('BE-CREDITS-01 every layer of the places on the phone has its attribution on the credits page [REQ-13]', async ({ page }) => {
    await startApp(page)
    await nav(page, '/settings/credits')
    await expect(testid(page, 'credits')).toBeVisible()
    // Every layer of the fixture data is listed with its name and its attribution, as the data build wrote them.
    const layers = JSON.parse(readFileSync(join(__dirname, '..', '..', 'core', 'fixtures', 'places', 'v1', 'data', 'layers.json'), 'utf8')) as Array<{ key: string; name: string; attribution: string }>
    expect(layers.length).toBe(18)
    for (const l of layers) {
      const row = testid(page, `credit-layer-${l.key}`)
      await expect(row, l.key).toBeVisible()
      await expect(row, l.key).toContainText(l.name)
      await expect(row, l.key).toContainText(l.attribution.replace(/\s+/g, ' ').trim())
    }
    await expect(testid(page, 'credits')).toContainText('OpenStreetMap')
    await expect(testid(page, 'credits')).toContainText('Wikidata')
  })
})
