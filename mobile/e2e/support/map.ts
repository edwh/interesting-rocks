// Reading the map and the app from a browser test (testing.md 4.5). No test code lives here: only ways to look at what
// the app drew and what it announced, through the test seam (window.__IR_TEST__.api.map) and the page.
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { api, beaconsOf, startApp, testid } from './harness'
import type { Beacon, StartOptions } from './harness'

/**
 * After Back from a screen opened by a Menu row the Menu is open again over the map (ux.md, commit 178b09b, BE-BACK-04):
 * checks it is, then presses Back once more, which closes it, so the map's own controls can be used.
 */
export async function closeReturnedMenu(page: Page): Promise<void> {
  await expect(testid(page, 'page-map')).toBeVisible()
  await expect(testid(page, 'layer-menu')).toBeVisible()
  expect(await api(page, (a) => (a as { pressBack(): Promise<unknown> }).pressBack())).toEqual({ action: 'close-layer', layer: 'menu' })
  await expect(testid(page, 'layer-menu')).toBeHidden()
}

export interface DrawnItem {
  kind: 'cluster' | 'place'
  count?: number
  row?: number
  layer?: number
  lat: number
  lon: number
}
export interface Drawn {
  mode: string | null
  items: DrawnItem[]
}

/** What the map has drawn now: its mode and every pin and cluster. */
export async function drawn(page: Page): Promise<Drawn> {
  return page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { map: { drawn(): unknown } } } }).__IR_TEST__.api.map.drawn()) as Promise<Drawn>
}

/** The number of places the drawn pins and clusters stand for. */
export function placesIn(d: Drawn): number {
  return d.items.reduce((sum, i) => sum + (i.kind === 'cluster' ? (i.count ?? 0) : 1), 0)
}

/** Waits until the map has settled and has drawn at least one item. */
export async function mapSettled(page: Page): Promise<Drawn> {
  await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { map: { idle(): Promise<void> } } } }).__IR_TEST__.api.map.idle())
  await expect.poll(async () => (await drawn(page)).items.length, { timeout: 15_000 }).toBeGreaterThan(0)
  return drawn(page)
}

/** Waits until the places drawn add up to `n`. The map is asked again after each change, so this polls. */
export async function expectPlacesDrawn(page: Page, n: number): Promise<void> {
  await expect.poll(async () => placesIn(await drawn(page)), { timeout: 15_000, message: `places drawn on the map` }).toBe(n)
}

/** The number on the List button (the places in view that the filters let through). */
export async function listCount(page: Page): Promise<number> {
  const label = (await testid(page, 'map-list').getAttribute('aria-label')) ?? ''
  const m = /(\d[\d,]*)/.exec(label)
  return m ? Number(m[1].replace(/,/g, '')) : NaN
}

/** The List button's number once it has one (while the places in view are being counted the button has none). */
export async function settledCount(page: Page): Promise<number> {
  await expect.poll(() => listCount(page), { message: 'the number on the List button' }).not.toBeNaN()
  return listCount(page)
}

/** Starts the app and closes the Welcome sheet, so the map is what is in front. */
export async function startOnMap(page: Page, o: StartOptions = {}): Promise<Beacon[]> {
  const beacons = await startApp(page, o)
  await testid(page, 'welcome-go').click()
  await expect(testid(page, 'layer-welcome')).toHaveCount(0)
  return beacons
}

/**
 * No connection: the browser says it is offline and every request that is not to the app's own address is refused and
 * remembered. Returns the list of addresses that were tried.
 */
export async function goOffline(context: BrowserContext): Promise<string[]> {
  const tried: string[] = []
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false })
  })
  await context.route(
    (url) => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost',
    (route) => {
      tried.push(route.request().url())
      return route.abort('internetdisconnected')
    },
  )
  return tried
}

/** Opens a place's card from the list: Search in the list, then the row of the place with this id. */
export async function openCardFromList(page: Page, o: { search: string; id: string }): Promise<void> {
  await testid(page, 'map-list').click()
  await testid(page, 'list-search').fill(o.search)
  // The words are applied after a short pause; until then the list still shows what is in view, and a row tapped now
  // would open its card without the words ever being searched.
  await expect(testid(page, 'list-count').first()).toContainText(/match/)
  await testid(page, `place-row-${o.id}`).click()
  await expect(testid(page, 'layer-card')).toBeVisible()
  await expect(testid(page, 'card-place')).toBeVisible()
}

/** Closes whatever sheet is on top with its close button. */
export async function closeSheet(page: Page): Promise<void> {
  await testid(page, 'sheet-close').click()
}

/** The whole of Britain in view again, as at the first start (the test seam moves the map and waits for it to settle). */
export async function viewBritain(page: Page): Promise<void> {
  await page.evaluate(() =>
    (window as unknown as { __IR_TEST__: { api: { map: { setView(a: number, o: number, z: number): Promise<void> } } } }).__IR_TEST__.api.map.setView(55.78, -3.2, 5),
  )
}

/** Waits until no zoom animation is running (a zoom asked for during one is ignored by Leaflet). */
export async function zoomAtRest(page: Page): Promise<void> {
  await expect(page.locator('.leaflet-zoom-anim')).toHaveCount(0)
  await expect(page.locator('.leaflet-zoom-animated').first()).not.toHaveClass(/leaflet-zoom-anim(\s|$)/)
}

/** Reloads the page and waits for the app to announce a new start (the beacons of the page before are still held). */
/**
 * A mark already on the phone, as a build from before decision I-25 left it (signed out the app itself writes none):
 * through the debug link the emulator scripts use, which, signed out, writes it straight into the user database and
 * reads the marks again. For the tests of what happens to marks that are there (a restart, a data update, the lists).
 */
export async function markAsBefore(page: Page, id: string, as: 'visited' | 'wishlist' = 'visited'): Promise<void> {
  await page.evaluate(
    (u) => (window as unknown as { __IR_TEST__: { api: { openLink(u: string): Promise<void> } } }).__IR_TEST__.api.openLink(u),
    `interestingrocks://debug/mark?id=${id}&as=${as}`,
  )
}

export async function reloadApp(page: Page): Promise<void> {
  const before = beaconsOf(page).filter((b) => b.name === 'app-ready').length
  // The browser build keeps the user database in memory and writes it to IndexedDB a moment after each change (the
  // phone's database is on disk when a write returns). A reload before that write is done loses the change: on a slow
  // machine a mark just made was gone after the reload (BE-SIGNEDIN-01 in CI, 9 December 2026). So wait for it first.
  await page.evaluate(() => (window as unknown as { __IR_TEST__?: { api?: { idle?: () => Promise<void> } } }).__IR_TEST__?.api?.idle?.())
  await page.reload()
  await expect.poll(() => beaconsOf(page).filter((b) => b.name === 'app-ready').length, { timeout: 20_000 }).toBe(before + 1)
}

/**
 * "Mark as visited" on the open card, then Skip through the visit flow it opens (decision I-70): the photos step when
 * photos are on, then "Add more info". The flow sends its found report on the way out; the card is left showing the mark.
 */
export async function markVisited(page: Page): Promise<void> {
  await testid(page, 'card-visit-mark').click()
  await expect(testid(page, 'layer-log')).toBeVisible()
  const first = testid(page, 'visit-skip-photos').or(testid(page, 'log-skip'))
  await expect(first).toBeVisible()
  if (await testid(page, 'visit-skip-photos').count()) await testid(page, 'visit-skip-photos').click()
  await testid(page, 'log-skip').click()
  await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
  await expect(testid(page, 'card-visit-done')).toBeVisible()
}

