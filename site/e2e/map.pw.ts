import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { LAYERS, START_LAYERS, START_TOTAL, answerOutside, fmt, tier1Count, tier1Places, waitForMap } from './helpers'
import type { PlaceInfo } from './helpers'

// The reduced map (REQ-19): the best-known places only, drawn from the real tier 1 data, none of the removed controls,
// pointers to the app where they were, a place card with its photo credit, and links of the form /map/#place-id.

test.beforeEach(async ({ context }) => {
  await answerOutside(context)
})

/** What the map has drawn in view: the places the clusters stand for and the single pins. */
async function drawn(page: Page) {
  return page.evaluate(() => {
    const clusters = [...document.querySelectorAll('#map .cluster')].reduce((n, e) => n + Number((e.textContent || '0').replace(/,/g, '')), 0)
    const pins = document.querySelectorAll('#map .leaflet-marker-icon .pin').length
    return { clusters, pins, sum: clusters + pins }
  })
}

test.describe('the reduced map draws the real tier 1 data', () => {
  test('starts with the best-known places of the layers that are on by default, none of the large layers', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    expect(START_LAYERS.length).toBeGreaterThan(5)
    await expect(page.getByTestId('count')).toHaveText(`${fmt(START_TOTAL)} places on the map`)
    await expect(page.locator('#map')).toHaveAttribute('data-shown', String(START_TOTAL))
    await expect(page.getByTestId('layersum')).toHaveText(`${START_LAYERS.length} of ${LAYERS.length} on`)
    // what is drawn in view adds up to what was loaded (a few outliers may lie outside Britain's frame)
    await expect.poll(async () => (await drawn(page)).sum).toBeGreaterThan(START_TOTAL * 0.97)
    expect((await drawn(page)).sum).toBeLessThanOrEqual(START_TOTAL)
    // never the places of tier 2: the first start loads exactly the tier 1 files of the layers that are on
    expect(START_TOTAL).toBeLessThan(10_000)
  })

  test('a single pin is drawn at the place, with the layer\'s colour and its name', async ({ page }) => {
    const angel = tier1Places('gormley').find((p) => p.id === 'angel-of-the-north') as NonNullable<ReturnType<typeof tier1Places>[number]>
    await page.goto(`/map/#${angel.id}`)
    await waitForMap(page)
    await page.getByRole('button', { name: 'Close' }).click()
    const pin = page.locator(`#map .leaflet-marker-icon[title="${angel.name}"]`)
    await expect(pin).toBeVisible()
    expect(await pin.locator('.pin').getAttribute('style')).toContain('--c:#e34948')
    await expect(page.locator('#map .leaflet-tile-loaded').first()).toBeAttached()
  })

  test('a layer is switched on from the list, loads its tier 1 file and credits its source in the footer', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    const wells = LAYERS.find((l) => l.key === 'wells') as (typeof LAYERS)[number]
    await page.getByRole('button', { name: 'All off' }).click()
    await expect(page.getByTestId('count')).toHaveText('0 places on the map')
    await expect(page.getByTestId('attrib')).toHaveText('')
    await page.locator('[data-layer="wells"]').click()
    await expect(page.getByTestId('count')).toHaveText(`${fmt(tier1Count(wells))} places on the map`)
    await expect(page.getByTestId('attrib')).toHaveText(`${wells.name}: ${wells.attribution}`)
    await expect(page.locator('[data-layer="wells"]')).toHaveAttribute('aria-pressed', 'true')
    const golds = LAYERS.find((l) => l.key === 'goldsworthy') as (typeof LAYERS)[number]
    await page.locator('[data-layer="goldsworthy"]').click()
    await expect(page.getByTestId('attrib')).toContainText(`${golds.name}: ${golds.attribution}`)
    await expect(page.getByTestId('attrib')).toContainText(`${wells.name}: ${wells.attribution}`)
    // the fixed credit lines of the full map
    const foot = await page.getByTestId('foot').innerText()
    for (const t of ['Wikimedia Commons', 'Geograph', 'Wikidata', 'OpenStreetMap', 'Map © OpenStreetMap contributors']) expect(foot).toContain(t)
    await expect(page.getByTestId('foot').getByRole('link', { name: 'Every source and licence' })).toHaveAttribute('href', '/credits/')
  })

  test('a large layer starts off, says so, and loads when it is switched on', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    const plaques = LAYERS.find((l) => l.key === 'plaques') as (typeof LAYERS)[number]
    const btn = page.locator('[data-layer="plaques"]')
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
    await expect(btn).toContainText('A large layer, so it loads when you switch it on')
    await btn.click()
    await expect(page.getByTestId('count')).toHaveText(`${fmt(START_TOTAL + tier1Count(plaques))} places on the map`, { timeout: 30_000 })
    await expect(btn).toHaveAttribute('aria-pressed', 'true')
  })

  test('searches the places of the layers that are on, and opens the card of the one picked', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    await page.getByLabel('Search the places on the map').fill('arbor low')
    const results = page.getByTestId('results')
    await expect(results).toContainText('Arbor Low')
    await results.getByRole('button', { name: /Arbor Low/ }).first().click()
    await expect(page.getByTestId('card-name')).toHaveText('Arbor Low')
    await expect(page).toHaveURL(/#wd-q630312$/)
  })
})

test.describe('the removed functions are gone, and a pointer to the app stands where each was', () => {
  const removed = [/places near/i, /download gpx|share gpx|gpx/i, /mark as visited/i, /want to visit|wishlist|wish list/i, /move pin/i, /mark as gone/i, /share changes/i, /your corrections/i, /hide visited/i, /highlights only/i, /use my location/i]

  test('the page has no near search, no visited list or wishlist, no corrections, no GPX, no filters', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    expect(await page.locator('#from-q, #m-visit, #m-want, #m-move, #m-gone, #gpx, #filterbtn, #share-edits, textarea, input[type="range"]').count()).toBe(0)
    // the controls that are there: the search, layer switches, the zoom buttons and the pointers
    const controls = await page.locator('button, input, select, a[href]').evaluateAll((els) => els.map((e) => ((e as HTMLElement).getAttribute('aria-label') || (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder || '').trim()))
    for (const re of removed) {
      const hit = controls.filter((c) => re.test(c) && !/^Get the app|use the app/i.test(c))
      expect(hit, String(re)).toEqual([])
    }
  })

  test('where the near search was, one short pointer to the app; another where the export row was; and the bar', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    const near = page.getByTestId('pointer-near')
    await expect(near).toContainText('To see places near a town or postcode')
    await expect(near.getByRole('link', { name: 'use the app' })).toHaveAttribute('href', '/#section-get')
    const side = page.getByTestId('pointer-side')
    await expect(side).toContainText('The app adds search near a town or postcode, a visited list, a wishlist and GPX files')
    await expect(side.getByRole('link', { name: 'Get the app' })).toHaveAttribute('href', '/#section-get')
    const bar = page.getByTestId('appbar')
    await expect(bar).toContainText('Get the app')
    await expect(page.getByTestId('bar-android')).toHaveText('Android beta: ask to join')
    await expect(page.getByTestId('bar-android')).toHaveAttribute('href', '/#section-get')
    await expect(page.getByTestId('bar-iphone')).toContainText('iPhone app to follow')
  })

  test('the bar stays on screen while the map is moved and the list is scrolled', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    const vh = page.viewportSize()?.height as number
    const inView = async () => {
      const b = await page.getByTestId('appbar').boundingBox()
      expect(b).not.toBeNull()
      expect((b?.y ?? 0) + (b?.height ?? 0)).toBeLessThanOrEqual(vh + 1)
      expect(b?.y ?? 0).toBeGreaterThan(vh / 2)
    }
    await inView()
    await page.locator('#map').dragTo(page.locator('#map'), { sourcePosition: { x: 300, y: 300 }, targetPosition: { x: 150, y: 200 } })
    await page.mouse.wheel(0, 400)
    await inView()
    await expect(page.getByTestId('appbar')).toBeVisible()
  })

  test('the place card has none of the removed functions, and follows with what the app adds and the calls to install', async ({ page }) => {
    await page.goto('/map/#angel-of-the-north')
    await expect(page.getByTestId('card')).toBeVisible()
    const card = page.getByTestId('card')
    const text = await card.innerText()
    for (const re of [/mark as visited\b/i, /want to visit/i, /move pin/i, /mark as gone/i, /add note/i, /your corrections/i, /directions\b/i]) {
      expect(text.split('\n').filter((l) => re.test(l) && !/^Mark as visited, and keep a wishlist\.$/.test(l.trim())), String(re)).toEqual([])
    }
    expect(await card.locator('button, textarea, form').evaluateAll((e) => e.map((x) => (x as HTMLElement).getAttribute('aria-label') || (x as HTMLElement).innerText))).not.toContain('Mark as visited')
    const app = page.getByTestId('card-app')
    await expect(app).toContainText('In the app')
    await expect(app).toContainText('Which way?')
    await expect(app.getByTestId('call-android')).toContainText('Ask to join by email')
    await expect(app.getByTestId('call-android')).toHaveAttribute('href', /^mailto:hello@interesting-rocks\.org\?/)
    await expect(app.getByTestId('call-iphone')).toContainText('iPhone app to follow')
    // the order: the facts, then what the app adds, then the calls
    const order = await card.evaluate((c) => {
      const pos = (sel: string) => (c.querySelector(sel) as HTMLElement).getBoundingClientRect().top
      return [pos('[data-testid=card-source]'), pos('[data-testid=card-app]'), pos('[data-testid=call-android]')]
    })
    expect(order[0]).toBeLessThan(order[1] as number)
    expect(order[1]).toBeLessThan(order[2] as number)
  })
})

test.describe('the list of layers', () => {
  test('All on and All off look like the side panel\'s links, and All off is greyed out once every layer is off', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    const allOff = page.getByRole('button', { name: 'All off' })
    const link = page.getByTestId('pointer-side').getByRole('link', { name: 'Get the app' })
    const look = (l: typeof link) => l.evaluate((e) => { const s = getComputedStyle(e); return [s.color, s.textDecorationLine] })
    for (const b of [page.getByRole('button', { name: 'All on' }), allOff]) {
      expect(await look(b)).toEqual(await look(link))
      expect(await b.evaluate((e) => getComputedStyle(e).textTransform)).toBe('none')
    }
    await allOff.click()
    await expect(allOff).toBeDisabled()
    expect(await look(allOff)).not.toEqual(await look(link))
  })
})

test.describe('a link of the form /map/#place-id opens that place', () => {
  test('a place of a layer that is on: the card has its name, layer, place, photo with credit and source lines', async ({ page }) => {
    const angel = tier1Places('gormley').find((p) => p.id === 'angel-of-the-north') as NonNullable<ReturnType<typeof tier1Places>[number]>
    const photo = angel.photos?.[0] as NonNullable<typeof angel.photos>[number]
    await page.goto(`/map/#${angel.id}`)
    await expect(page.getByTestId('card-name')).toHaveText(angel.name)
    await expect(page.getByTestId('card-layer')).toContainText('Antony Gormley')
    await expect(page.getByTestId('card-place')).toHaveText(angel.place as string)
    const img = page.getByTestId('card-photo')
    await expect(img).toBeVisible()
    await expect(img).toHaveAttribute('alt', `${angel.name}: photo by ${photo.artist}`)
    const credit = page.getByTestId('card-credit')
    await expect(credit).toContainText(`Photo: ${photo.artist}, ${photo.license}, via Wikimedia Commons`)
    await expect(credit.getByRole('link', { name: photo.artist })).toHaveAttribute('href', photo.page)
    await expect(credit.getByRole('link', { name: photo.license })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/2.5/')
    const src = page.getByTestId('card-source')
    await expect(src.getByRole('link', { name: /^Wikidata Q\d+$/ })).toHaveAttribute('href', /^https:\/\/www\.wikidata\.org\/wiki\/Q\d+$/)
    await expect(src.getByRole('link', { name: 'OpenStreetMap' })).toHaveAttribute('href', /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/)
    await expect(page.getByTestId('card')).toContainText('Data: ')
  })

  test('a photo with next and previous, and the card closing takes the place out of the address', async ({ page }) => {
    await page.goto('/map/#angel-of-the-north')
    await expect(page.getByText('1 / 3')).toBeVisible()
    await page.getByRole('button', { name: 'Next photo' }).click()
    await expect(page.getByText('2 / 3')).toBeVisible()
    await page.getByRole('button', { name: 'Previous photo' }).click()
    await expect(page.getByText('1 / 3')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('card')).not.toBeVisible()
    await expect(page).toHaveURL(/\/map\/$/)
  })

  test('a place of a layer that is off at the start: the layer is loaded, switched on, and the card opens', async ({ page }) => {
    const listed = tier1Places('listed').find((p) => p.name.length > 4) as NonNullable<ReturnType<typeof tier1Places>[number]>
    await page.goto(`/map/#${listed.id}`)
    await expect(page.getByTestId('card-name')).toHaveText(listed.name, { timeout: 30_000 })
    await expect(page.getByTestId('card-layer')).toContainText('Listed buildings')
    await expect(page.locator('[data-layer="listed"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('card-source').getByRole('link', { name: /Historic England list entry|Historic Environment Scotland|Cadw record/ })).toBeVisible()
  })

  test('a place with a Geograph photo is credited to its author and to Geograph', async ({ page }) => {
    const p = tier1Places('greenman').find((x) => x.photos?.[0] && !x.photos[0].src.startsWith('http')) as NonNullable<ReturnType<typeof tier1Places>[number]>
    const photo = (p.photos as NonNullable<typeof p.photos>)[0] as NonNullable<typeof p.photos>[number]
    await page.goto(`/map/#${p.id}`)
    await expect(page.getByTestId('card-credit')).toContainText(`Photo: ${photo.artist}, ${photo.license}, via Geograph`)
    await expect(page.getByTestId('card-credit').getByRole('link', { name: 'Geograph' })).toHaveAttribute('href', photo.page)
  })

  test('a link to a place the web map does not have says so and points to the app', async ({ page }) => {
    await page.goto('/map/#no-such-place-anywhere')
    await expect(page.getByTestId('missing')).toContainText('That place is not on the web map', { timeout: 90_000 })
    await expect(page.getByTestId('missing').getByRole('link', { name: 'Get the app' })).toHaveAttribute('href', '/#section-get')
    await expect(page.getByTestId('card')).not.toBeVisible()
  })

  test('WS-01 a place name with markup shows as text in the tooltip and the card, and a photo page that is not https is not a link [REQ-19]', async ({ page }) => {
    // Names and photo pages come from data anyone can edit (Wikidata, OpenStreetMap, Commons): the layer file is
    // changed in flight to carry what a stranger could write there.
    const name = `<img src=x onerror="document.title='XSS ran'">`
    const hostile = 'javascript:void(document.title="XSS via photo page")'
    await page.route('**/map/data/layers/gormley-1.json', async (route) => {
      const places = (await (await route.fetch()).json()) as PlaceInfo[]
      const angel = places.find((p) => p.id === 'angel-of-the-north') as PlaceInfo
      angel.name = name
      for (const ph of angel.photos ?? []) ph.page = hostile
      await route.fulfill({ json: places })
    })
    await page.goto('/map/#angel-of-the-north')
    await expect(page.getByTestId('card-name')).toHaveText(name)
    const title = await page.title()
    const credit = page.getByTestId('card-credit')
    await expect(credit).toContainText('Photo: ')
    expect(await credit.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))).not.toContainEqual(expect.stringMatching(/^(?!https:\/\/)/))
    await page.getByRole('button', { name: 'Close' }).click()
    const pin = page.locator(`#map .leaflet-marker-icon[title=${JSON.stringify(name)}]`)
    await pin.hover()
    const tip = page.locator('.leaflet-tooltip')
    await expect(tip).toHaveText(name)
    expect(await tip.locator('img').count()).toBe(0)
    expect(await page.title()).toBe(title)
  })

  test('WS-01 a real name in angle brackets (OpenStreetMap node 3388106108) is shown as written in its tooltip [REQ-19]', async ({ page }) => {
    const p = tier1Places('plaques').find((x) => x.id === 'osm-n3388106108') as PlaceInfo
    expect(p.name).toMatch(/^<.*>$/)
    await page.goto(`/map/#${p.id}`)
    await expect(page.getByTestId('card-name')).toHaveText(p.name, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Close' }).click()
    // its neighbour, node 3388106109, is a few metres away and may lie over it: the pointer's event goes to this pin itself
    await page.locator(`#map .leaflet-marker-icon[title=${JSON.stringify(p.name)}]`).dispatchEvent('mouseover')
    await expect(page.locator('.leaflet-tooltip')).toHaveText(p.name)
  })

  test('the hash changing while the map is open opens the next place', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    await page.evaluate(() => { location.hash = '#angel-of-the-north' })
    await expect(page.getByTestId('card-name')).toHaveText('Angel of the North')
  })
})

test.describe('the map page has one top heading on any screen', () => {
  for (const [name, width] of [['desktop', 1280], ['phone', 390]] as const) {
    test(`${name}: exactly one h1, "The map", whether the layers panel is open or not`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/map/')
      await waitForMap(page)
      const h1 = page.getByRole('heading', { level: 1 })
      await expect(h1).toHaveCount(1)
      await expect(h1).toHaveText('The map')
      if (width < 861) {
        await page.getByRole('button', { name: 'Layers and search' }).click()
        await expect(h1).toHaveCount(1)
        await expect(h1).toBeVisible()
      }
    })
  }
})
