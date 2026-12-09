import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { nav, startApp, testid, waitBeacon } from './support/harness'
import { goOffline, mapSettled, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { repoRoot } from './support/ports'

// The advertisement slot (ux.md S-25, decisions.md I-21) on the generated site: stuck to the bottom of the frame, the
// map's bottom row and credit wholly above it, uncovered by sheets, layers and pages, the same box with an advertisement
// and with the placeholder, absent on first start and on sign-in, and a tap hands exactly the list's address to the links
// port [REQ-18].

interface FixtureAd {
  id: string
  advertiser: string
  title: string
  text?: string
  url: string
  image?: string
}
const fixture = JSON.parse(readFileSync(join(repoRoot(), 'core', 'fixtures', 'ads', 'valid.json'), 'utf8')) as { v: 1; ads: FixtureAd[] }
// One entry, so the turn of the real clock cannot change what shows during a test: the one with a text and a picture.
const WALKS = fixture.ads[0] as FixtureAd
const ONE = { v: 1, ads: [WALKS] }
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

/** The data address answers ads.json with `list` (and its picture), or leaves it to the host, which answers 404. */
async function publish(context: BrowserContext, list: object | null): Promise<string[]> {
  const asked: string[] = []
  await context.route(/\/__data__\/ads(\.json|\/.*)$/, (route) => {
    const url = route.request().url()
    asked.push(url)
    if (list === null) return route.fallback()
    if (url.endsWith('/ads.json')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list) })
    return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
  })
  return asked
}

/** Records what the browser's links port hands to window.open, instead of opening it. */
async function catchOpens(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __opened: string[] }
    w.__opened = []
    window.open = ((url?: string | URL) => {
      w.__opened.push(String(url))
      return null
    }) as typeof window.open
  })
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)

type Box = { x: number; y: number; width: number; height: number }
async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox()
  expect(b, 'the element has a box').not.toBeNull()
  return b as Box
}
const viewportHeight = (page: Page): number => (page.viewportSize() as { height: number }).height

/** The slot is at the bottom edge, 50 px high, full width, and what is drawn at its middle is the slot itself. */
async function expectSlotUncovered(page: Page, what: string): Promise<Box> {
  const slot = testid(page, 'ad-slot')
  await expect(slot, `the slot with ${what}`).toBeVisible()
  const b = await box(slot)
  expect(b.x, `the slot starts at the left edge with ${what}`).toBeCloseTo(0, 0)
  expect(b.width, `the slot is the full width with ${what}`).toBeCloseTo((page.viewportSize() as { width: number }).width, 0)
  expect(b.y + b.height, `the slot ends at the bottom edge with ${what}`).toBeCloseTo(viewportHeight(page), 0)
  expect(b.height, `the slot is 50 px high with ${what}`).toBeCloseTo(50, 0)
  for (const x of [0.1, 0.5, 0.9]) {
    const inside = await page.evaluate(
      ({ px, py }) => {
        const el = document.elementFromPoint(px, py)
        return el !== null && el.closest('[data-testid="ad-slot"]') !== null
      },
      { px: b.x + b.width * x, py: b.y + b.height / 2 },
    )
    expect(inside, `nothing covers the slot at ${Math.round(x * 100)}% across with ${what}`).toBe(true)
  }
  return b
}

/** Everything in `ids` ends at or above the slot's top. */
async function expectAbove(page: Page, slot: Box, ids: string[]): Promise<void> {
  for (const id of ids) {
    const b = await box(testid(page, id).first())
    expect(b.y + b.height, `${id} ends above the slot`).toBeLessThanOrEqual(slot.y + 0.5)
    expect(b.y, `${id} is on the screen`).toBeGreaterThanOrEqual(0)
  }
}

test.describe('the advertisement slot', () => {
  test('BE-ADS-01 with a list, the advertisement shows at the bottom of the map and the bottom row and the credit strip are wholly above it [REQ-18]', async ({ page, context }) => {
    await controlNetwork(context)
    const asked = await publish(context, ONE)
    await startOnMap(page)
    await mapSettled(page)
    await expect(testid(page, 'ad-slot')).toHaveAttribute('data-fill', 'ad')
    const slot = await expectSlotUncovered(page, 'the map')
    await expectAbove(page, slot, ['map-filters', 'map-list', 'map-locate', 'map-attribution', 'map-zoom-out'])
    await expect(testid(page, 'ad-slot-label')).toHaveText(`Advertisement · ${WALKS.advertiser}`)
    await expect(testid(page, 'ad-slot-title')).toHaveText(WALKS.title)
    await expect(testid(page, 'ad-slot-text')).toHaveText(WALKS.text as string)
    await expect(testid(page, 'ad-slot-picture')).toHaveAttribute('src', /\/__data__\/ads\/stone-walks\.png$/)
    await expect(testid(page, 'ad-slot-link')).toHaveAttribute('aria-label', `Advertisement from ${WALKS.advertiser}: ${WALKS.title}. Opens in your browser.`)
    // the list and its picture come from the data address, and nothing else was asked for them
    expect(asked.every((u) => new URL(u).pathname.startsWith('/__data__/ads'))).toBe(true)
  })

  test('BE-ADS-02 a tap hands exactly the list\'s address to the links port, with nothing added [REQ-18]', async ({ page, context }) => {
    await controlNetwork(context)
    await catchOpens(context)
    await publish(context, ONE)
    await startOnMap(page)
    await expect(testid(page, 'ad-slot')).toHaveAttribute('data-fill', 'ad')
    await testid(page, 'ad-slot-link').click()
    await expect.poll(() => opened(page)).toEqual([WALKS.url])
    expect(WALKS.url).toBe('https://walks.example.org/sculpture-trail?from=app')
  })

  // The same box in every state: expectSlotUncovered checks the full width, the bottom edge and the 50 px each time.
  test('BE-ADS-03 with no list (the address answers 404) the placeholder is there, in the same place at the same height, and is no link [REQ-18]', async ({ page, context }) => {
    await controlNetwork(context)
    const asked = await publish(context, null)
    await startOnMap(page)
    const listed = await waitBeacon(page, 'ads-list')
    expect(listed.outcome).toBe('none')
    expect(asked.some((u) => u.endsWith('/__data__/ads.json'))).toBe(true)
    await expect(testid(page, 'ad-slot')).toHaveAttribute('data-fill', 'placeholder')
    await expect(testid(page, 'ad-slot-placeholder')).toContainText('Advertisements help keep Interesting Rocks free.')
    await expect(testid(page, 'ad-slot').locator('a, button, [tabindex]')).toHaveCount(0)
    const slot = await expectSlotUncovered(page, 'no list')
    await expectAbove(page, slot, ['map-filters', 'map-list', 'map-locate', 'map-attribution'])
  })

  test('BE-ADS-04 with the network off the placeholder is there in the same place, and the list is not asked for [REQ-18]', async ({ page, context }) => {
    await goOffline(context)
    const asked = await publish(context, ONE)
    await startOnMap(page)
    await mapSettled(page)
    await expect(testid(page, 'ad-slot')).toHaveAttribute('data-fill', 'placeholder')
    const slot = await expectSlotUncovered(page, 'the network off')
    await expectAbove(page, slot, ['map-filters', 'map-list', 'map-locate', 'map-attribution'])
    expect(asked).toEqual([])
  })

  test('BE-ADS-05 the slot is present and uncovered with the list sheet, the place card and the photo viewer open and on Settings [REQ-18]', async ({ page, context }) => {
    await controlNetwork(context)
    await publish(context, ONE)
    await startOnMap(page)
    await expect(testid(page, 'ad-slot')).toHaveAttribute('data-fill', 'ad')

    await testid(page, 'map-list').click()
    await expect(testid(page, 'layer-list')).toBeVisible()
    let slot = await expectSlotUncovered(page, 'the list sheet')
    await expectAbove(page, slot, ['layer-list'])
    await testid(page, 'sheet-close').click()

    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    slot = await expectSlotUncovered(page, 'the place card')
    await expectAbove(page, slot, ['layer-card'])

    await testid(page, 'card-photo').click()
    await expect(testid(page, 'layer-viewer')).toBeVisible()
    slot = await expectSlotUncovered(page, 'the photo viewer')
    await expectAbove(page, slot, ['layer-viewer'])
    await testid(page, 'viewer-close').click()
    await expect(testid(page, 'layer-viewer')).toHaveCount(0)
    await testid(page, 'sheet-close').click()

    await nav(page, '/settings')
    await expect(testid(page, 'settings')).toBeVisible()
    slot = await expectSlotUncovered(page, 'Settings')
    await expectAbove(page, slot, ['settings'])
  })

  test('BE-ADS-06 the slot is absent on first start and on the sign-in page, and the frame then reaches the bottom edge [REQ-18]', async ({ page, context }) => {
    await controlNetwork(context)
    await publish(context, ONE)
    await startApp(page)
    await expect(testid(page, 'layer-welcome')).toBeVisible()
    await expect(testid(page, 'ad-slot')).toHaveCount(0)
    expect((await box(testid(page, 'app-frame'))).height).toBeCloseTo(viewportHeight(page), 0)
    await testid(page, 'welcome-go').click()
    await expect(testid(page, 'ad-slot')).toBeVisible()
    expect((await box(testid(page, 'app-frame'))).height).toBeCloseTo(viewportHeight(page) - 50, 0)

    await nav(page, '/signin')
    await expect(testid(page, 'signin')).toBeVisible()
    await expect(testid(page, 'ad-slot')).toHaveCount(0)
    await nav(page, '/')
    await expect(testid(page, 'ad-slot')).toBeVisible()
  })
})
