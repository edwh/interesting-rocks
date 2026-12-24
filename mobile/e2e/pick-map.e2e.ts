// Pick mode moves the map (review 7, ux.md section B "Choose on the map", S-12 and S-26): opened from a layer that hides
// itself, the map under the cross must move for a finger or a mouse (a real drag through the browser's own input, never the
// test seam's setView) and for the keyboard, and focus must come back to the control that opened it. Before review 7 the
// hidden layer still held the map `inert`, so a drag moved nothing; these tests failed then. BE-PICK-01 to 02 (REQ-08,
// REQ-23); EM-PICK-01 is the same on a real touch screen.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { closeSheet, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { MAIL_DIR, STATE_DIR, signInAs } from './support/people'

interface View {
  lat: number
  lon: number
  zoom: number
}
const view = (page: Page): Promise<View> => api(page, (a) => (a as { map: { view(): View } }).map.view())
const focusedTestid = (page: Page): Promise<string | null> => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)
/** How far the map's centre moved, in metres. */
const metres = (a: View, b: View): number => Math.hypot((b.lat - a.lat) * 111_195, (b.lon - a.lon) * 111_195 * Math.cos((a.lat * Math.PI) / 180))

/** A drag with the mouse across the upper part of the map, clear of the search bar and of the pick bar. */
async function dragMap(page: Page): Promise<void> {
  const size = page.viewportSize()!
  const from = { x: Math.round(size.width * 0.7), y: Math.round(size.height * 0.35) }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x - i * 15, from.y + i * 6, { steps: 4 })
  await page.mouse.up()
}

/** Pick mode is open: a drag moves the map under the cross, and so do the arrow keys on the map. */
async function mapMovesUnderTheCross(page: Page): Promise<void> {
  await expect(testid(page, 'pick-cross')).toBeVisible()
  // focus is on the bar's words, which say what to do
  expect(await focusedTestid(page)).toBe('pick-text')
  // pick mode flies the map to the place first: wait until it has stood still for over a second (a busy machine draws the
  // flight slowly), or the flight would undo the drag
  let last = await view(page)
  let stillFor = 0
  await expect
    .poll(async () => {
      const now = await view(page)
      stillFor = metres(last, now) < 0.5 && now.zoom === last.zoom ? stillFor + 1 : 0
      last = now
      return stillFor >= 4
    }, { message: 'the map to stop moving', intervals: [350], timeout: 20_000 })
    .toBe(true)
  // the keyboard: the map is reachable, and its arrow keys move it
  const before = await view(page)
  await testid(page, 'map').focus()
  expect(await focusedTestid(page)).toBe('map')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => metres(before, await view(page)), { message: 'the map moved under the arrow keys' }).toBeGreaterThan(5)
  // a drag
  const beforeDrag = await view(page)
  await dragMap(page)
  await expect.poll(async () => metres(beforeDrag, await view(page)), { message: 'the map moved under a drag', timeout: 15_000 }).toBeGreaterThan(20)
  // and nothing on the page is held inert meanwhile
  await expect(page.locator('[data-map-root][inert]')).toHaveCount(0)
}

test.describe('pick mode moves the map', () => {
  test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')

  test('BE-PICK-01 review 7: Log a visit, "Choose on the map": the visit log and the card step aside, a drag and the arrow keys move the map under the cross, Use this position sets it and focus returns to "Choose on the map"; on a phone and on a wide window [REQ-08]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const place = fixturePlace('wd-q4274972') // Wookey Hole Caves
    await controlNetwork(context)
    await startOnMap(page)
    await signInAs(page, browser, `pickmap${Date.now()}@example.test`)
    for (const size of [{ width: 412, height: 860 }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(size)
      await nav(page, '/')
      for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
      await openCardFromList(page, { search: 'wookey', id: place.id })
      await testid(page, 'card-log').click()
      await expect(testid(page, 'log-form')).toBeVisible()
      await testid(page, 'log-outcome-found').check()
      await testid(page, 'log-position-fixed').check()
      await testid(page, 'log-position-pick').click()
      await expect(testid(page, 'layer-log')).toBeHidden()
      await mapMovesUnderTheCross(page)
      await testid(page, 'pick-use').click()
      await expect(testid(page, 'layer-pick')).toHaveCount(0)
      await expect(testid(page, 'log-position-set')).toBeVisible()
      await expect.poll(() => focusedTestid(page), { message: 'focus back on "Choose on the map"' }).toBe('log-position-pick')
      await expect(page.locator('[data-map-root][inert]')).not.toHaveCount(0)
      // leave the visit log, throwing the draft away
      await testid(page, 'layer-back').click()
      if (await testid(page, 'dialog-confirm').count()) await testid(page, 'dialog-confirm').click()
      await expect(testid(page, 'layer-log')).toHaveCount(0)
    }
  })

  test('BE-PICK-03 review 7: at the place, Which way?, Log a visit, "Choose on the map": Which way? steps aside too (it covered the whole map before), and a drag moves the map under the cross [REQ-08][REQ-06]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const place = fixturePlace('wd-q4274972') // Wookey Hole Caves
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    // about 15 m south of the place: arrived
    await context.setGeolocation({ latitude: place.lat - 15 / 111_195, longitude: place.lon, accuracy: 8 })
    await startOnMap(page)
    await signInAs(page, browser, `pickway${Date.now()}@example.test`)
    await nav(page, '/')
    for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
    await testid(page, 'map-locate').click()
    await openCardFromList(page, { search: 'wookey', id: place.id })
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    // On arrival "Mark as visited" marks and opens the visit flow (decision I-70); the photos step, if shown, is skipped.
    await expect(testid(page, 'way-visit')).toBeVisible({ timeout: 20_000 })
    await testid(page, 'way-visit').click()
    await expect(testid(page, 'visit-skip-photos').or(testid(page, 'log-form'))).toBeVisible()
    if (await testid(page, 'visit-skip-photos').count()) await testid(page, 'visit-skip-photos').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-position-fixed').check()
    await testid(page, 'log-position-pick').click()
    await expect(testid(page, 'layer-log')).toBeHidden()
    await expect(testid(page, 'layer-way')).toBeHidden()
    await mapMovesUnderTheCross(page)
    await testid(page, 'pick-use').click()
    await expect(testid(page, 'log-position-set')).toBeVisible()
    await expect.poll(() => focusedTestid(page), { message: 'focus back on "Choose on the map"' }).toBe('log-position-pick')
    // Which way? is back under the visit log
    await testid(page, 'layer-log').getByTestId('layer-back').click()
    if (await testid(page, 'dialog-confirm').count()) await testid(page, 'dialog-confirm').click()
    await expect(testid(page, 'layer-way')).toBeVisible()
  })

  test('BE-PICK-02 review 7: Add a place, the form\'s "Change": the form steps aside, a drag and the arrow keys move the map under the cross, Use this position comes back to the form with focus on "Change" [REQ-23]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    await controlNetwork(context)
    await startOnMap(page)
    await signInAs(page, browser, `pickchange${Date.now()}@example.test`)
    await nav(page, '/')
    for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
    await api(page, (a) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(52.90127, -1.20311, 17))
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-add_place').click()
    await testid(page, 'place-agree-yes').click()
    // the first pick: the form does not exist yet, so this one always worked
    await mapMovesUnderTheCross(page)
    await testid(page, 'pick-use').click()
    await expect(testid(page, 'layer-propose')).toBeVisible()
    await testid(page, 'propose-name').fill('Gritstone tor')
    // the second pick, from the form, which hides itself while the cross shows
    await testid(page, 'propose-where-change').click()
    await expect(testid(page, 'layer-propose')).toBeHidden()
    await mapMovesUnderTheCross(page)
    await testid(page, 'pick-use').click()
    await expect(testid(page, 'layer-propose')).toBeVisible()
    await expect(testid(page, 'propose-name')).toHaveValue('Gritstone tor')
    await expect.poll(() => focusedTestid(page), { message: 'focus back on "Change"' }).toBe('propose-where-change')
    await expect(page.locator('[data-map-root][inert]')).not.toHaveCount(0)
  })
})
