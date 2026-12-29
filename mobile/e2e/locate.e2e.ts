// Zoom to me (decision I-26, REQ-06): a position the person asked for ends with the map on them. The browser's own
// position is given by the test; nothing inside the app is faked.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, beaconsOf, testid } from './support/harness'
import { mapSettled, reloadApp, startOnMap } from './support/map'

const HERE = { latitude: 54.9051, longitude: -1.58952, accuracy: 15 }
const view = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())

async function expectCentredOnHere(page: Page): Promise<void> {
  await expect.poll(async () => (await view(page)).zoom, { timeout: 15_000 }).toBe(14)
  await expect
    .poll(async () => {
      const v = await view(page)
      return Math.max(Math.abs(v.lat - HERE.latitude), Math.abs(v.lon - HERE.longitude))
    }, { timeout: 15_000 })
    .toBeLessThan(0.002)
}

test.describe('Locate: zoom to me', () => {
  test('BE-LOCATE-01 one tap on Locate and the permission: the map is centred on the position at zoom 14 and follows, with no second tap [REQ-06]', async ({ page, context }) => {
    await startOnMap(page)
    await mapSettled(page)
    const button = testid(page, 'map-locate')
    await button.click()
    // The explainer comes first; the browser's permission is given as the person would give it.
    await expect(testid(page, 'dialog')).toContainText('Show where you are')
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await testid(page, 'dialog-confirm').click()
    await expectCentredOnHere(page)
    await expect(button).toHaveClass(/locate-following/)
  })

  test('BE-LOCATE-04 after the centre button the map moves with the person as they walk, also after they have zoomed in or out by hand; a drag is what stops it [REQ-06]', async ({ page, context }) => {
    await startOnMap(page)
    await mapSettled(page)
    const button = testid(page, 'map-locate')
    await button.click()
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await testid(page, 'dialog-confirm').click()
    await expectCentredOnHere(page)
    const centredOn = async (lat: number, lon: number): Promise<void> => {
      await expect
        .poll(async () => {
          const v = await view(page)
          return Math.max(Math.abs(v.lat - lat), Math.abs(v.lon - lon))
        }, { timeout: 15_000 })
        .toBeLessThan(0.0005)
    }
    // a walk of about 300 m north: the map goes with the person
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.003 })
    await centredOn(HERE.latitude + 0.003, HERE.longitude)
    // the person looks closer with the map's own button: still following, at their zoom
    await testid(page, 'map-zoom-in').click()
    await expect.poll(async () => (await view(page)).zoom).toBe(15)
    const zoomed = (await view(page)).zoom
    await expect(button).toHaveClass(/locate-following/)
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.006 })
    await centredOn(HERE.latitude + 0.006, HERE.longitude)
    expect((await view(page)).zoom).toBe(zoomed)
    // and wider again
    await testid(page, 'map-zoom-out').click()
    await testid(page, 'map-zoom-out').click()
    await expect.poll(async () => (await view(page)).zoom).toBeLessThan(zoomed - 1)
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.009 })
    await centredOn(HERE.latitude + 0.009, HERE.longitude)
    await expect(button).toHaveClass(/locate-following/)
    // a drag takes the map away from the person: following stops, and the next position leaves the map alone
    const box = (await testid(page, 'page-map').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 - 60, { steps: 6 })
    await page.mouse.up()
    await expect(button).not.toHaveClass(/locate-following/)
    await mapSettled(page) // the drag glides on for a moment after the finger lifts
    await page.waitForTimeout(600)
    const left = await view(page)
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.012 })
    await page.waitForTimeout(1500)
    const after = await view(page)
    expect(Math.abs(after.lat - left.lat)).toBeLessThan(0.0002)
  })

  test('BE-LOCATE-02 a start with location already allowed opens on the position at zoom 14, without following [REQ-06]', async ({ page, context }) => {
    await startOnMap(page)
    await mapSettled(page)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await reloadApp(page)
    await expectCentredOnHere(page)
    await expect(testid(page, 'map-locate')).not.toHaveClass(/locate-following/)
    // A tap now follows, as before.
    await testid(page, 'map-locate').click()
    await expect(testid(page, 'map-locate')).toHaveClass(/locate-following/)
  })

  test('BE-LOCATE-05 a person far from the places is told where they are, and the map shows the whole country [REQ-06]', async ({ page, context }) => {
    const NEW_YORK = { latitude: 40.7128, longitude: -74.006, accuracy: 15 }
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(NEW_YORK)
    await startOnMap(page)
    await mapSettled(page)
    const button = testid(page, 'map-locate')
    // A tap with the first view moved off, so that the whole country coming back is the app's doing.
    await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { map: { setView(a: number, o: number, z: number): Promise<void> } } } }).__IR_TEST__.api.map.setView(54.33, -2.73, 12))
    await button.click()
    await expect(testid(page, 'snackbar')).toContainText("You're a long way from these places. They're all in Britain and Northern Ireland.")
    await expect(button).not.toHaveClass(/locate-following/)
    // Britain in view: the whole country, as at the first start.
    await expect.poll(async () => (await view(page)).zoom, { timeout: 15_000 }).toBeLessThanOrEqual(7)
    await api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())
    const shown = await view(page)
    expect(shown.lat).toBeGreaterThan(52)
    expect(shown.lat).toBeLessThan(57.5)
    expect(shown.lon).toBeGreaterThan(-6)
    expect(shown.lon).toBeLessThan(0)
    // Three more positions there: the map stays where it is and the button stays idle.
    const fixes = () => beaconsOf(page).filter((b) => b.name === 'fix').length
    for (let i = 1; i <= 3; i++) {
      const before = fixes()
      await context.setGeolocation({ ...NEW_YORK, latitude: NEW_YORK.latitude + i * 0.001 })
      await expect.poll(fixes, { timeout: 15_000 }).toBeGreaterThan(before)
    }
    await api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())
    const still = await view(page)
    expect(still).toEqual(shown)
    await expect(button).not.toHaveClass(/locate-following/)
    await expect(testid(page, 'offer-card')).toHaveCount(0)
    // A later tap does the same again.
    await button.click()
    await expect(testid(page, 'snackbar')).toContainText("You're a long way from these places.")
    await expect(button).not.toHaveClass(/locate-following/)

    // The person has travelled: in Kendal the button follows them as before.
    const KENDAL = { latitude: 54.328, longitude: -2.7285, accuracy: 15 }
    const before = fixes()
    await context.setGeolocation(KENDAL)
    await expect.poll(fixes, { timeout: 15_000 }).toBeGreaterThan(before)
    await button.click()
    await expect(button).toHaveClass(/locate-following/)
    await expect
      .poll(async () => {
        const v = await view(page)
        return Math.max(Math.abs(v.lat - KENDAL.latitude), Math.abs(v.lon - KENDAL.longitude))
      }, { timeout: 15_000 })
      .toBeLessThan(0.002)
  })

  test('BE-LOCATE-03 choosing a found address in Places near while the map follows the person stops the following and leaves the map on the address, also after the next fix [REQ-04][REQ-06]', async ({ page, context }) => {
    // postcodes.io is answered from here (testing.md 2.3).
    await context.route('https://api.postcodes.io/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 200, result: { postcode: 'PR3 2NX', latitude: 53.9, longitude: -2.7, admin_district: 'Wyre' } }) }),
    )
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await startOnMap(page)
    await mapSettled(page)
    await testid(page, 'map-locate').click()
    await expectCentredOnHere(page)
    await expect(testid(page, 'map-locate')).toHaveClass(/locate-following/)

    await testid(page, 'from-field').click()
    await testid(page, 'from-field').pressSequentially('PR3 2NX')
    await testid(page, 'from-field').press('Enter')
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of PR3 2NX')
    await expect(testid(page, 'map-locate')).not.toHaveClass(/locate-following/)
    const offPr3 = async () => {
      const v = await view(page)
      return Math.max(Math.abs(v.lat - 53.9), Math.abs(v.lon - -2.7))
    }
    await expect.poll(offPr3, { timeout: 15_000 }).toBeLessThan(0.05)

    // The next fix moves the dot, not the map.
    const fixes = () => beaconsOf(page).filter((b) => b.name === 'fix').length
    const before = fixes()
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.001 })
    await expect.poll(fixes, { timeout: 15_000 }).toBeGreaterThan(before)
    await api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())
    expect(await offPr3()).toBeLessThan(0.05)
  })

  /** What the next start finds: a town searched for, and when the app was last in use (the page would note its own). */
  const saved = (page: Page, o: { town: string; ll: [number, number]; ago: number }) =>
    page.addInitScript(([town, ll, ago]) => {
      const key = 'CapacitorStorage.ir.filters.v1'
      const f = JSON.parse(localStorage.getItem(key) ?? '{}')
      localStorage.setItem(key, JSON.stringify({ ...f, v: 1, near: { mode: 'place', placeLabel: town, ll, stepIndex: 1 } }))
      localStorage.setItem('CapacitorStorage.ir.use.v1', JSON.stringify({ at: Date.now() - (ago as number) }))
    }, [o.town, o.ll, o.ago] as const)

  test('BE-FRESH-01 opened again after hours, the app has forgotten the town searched for and shows where the person is; after minutes it keeps the search and its place [REQ-04][REQ-06]', async ({ page, context }) => {
    const BATH: [number, number] = [51.381, -2.359]
    await startOnMap(page)
    await mapSettled(page)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    const near = () => page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.ir.filters.v1') ?? '{}').near?.mode)

    await saved(page, { town: 'Bath', ll: BATH, ago: 5 * 60_000 })
    await reloadApp(page)
    await expect(testid(page, 'from-field')).toHaveValue('Bath')
    await page.waitForTimeout(2500) // the position has come by now, and leaves the map where it was
    expect(await near()).toBe('place')
    expect((await view(page)).lat).not.toBeCloseTo(HERE.latitude, 2)

    await saved(page, { town: 'Bath', ll: BATH, ago: 3 * 3600_000 })
    await reloadApp(page)
    await expectCentredOnHere(page)
    await expect(testid(page, 'from-field')).toHaveValue('')
    await expect.poll(near).toBe('off')
  })

  test('BE-FRESH-02 brought back from the background after hours, with the list open on an old search, the app shows where the person is now [REQ-04][REQ-06]', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await startOnMap(page)
    await saved(page, { town: 'Bath', ll: [51.381, -2.359], ago: 5 * 60_000 })
    await reloadApp(page)
    await expect(testid(page, 'from-field')).toHaveValue('Bath')
    await testid(page, 'map-list').click()
    await expect(testid(page, 'layer-list')).toBeVisible()
    const show = (state: 'hidden' | 'visible') =>
      page.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { value: v, configurable: true })
        Object.defineProperty(document, 'hidden', { value: v === 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      }, state)
    // three hours ago by the app's clock, and somewhere else since
    await page.evaluate(() => {
      const w = window as unknown as { realNow: () => number }
      w.realNow = Date.now.bind(Date)
      Date.now = () => w.realNow() - 3 * 3600_000
    })
    await show('hidden')
    const NOW = { ...HERE, latitude: HERE.latitude + 0.05 }
    await context.setGeolocation(NOW)
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      Date.now = (window as unknown as { realNow: () => number }).realNow
    })
    await show('visible')
    await expect(testid(page, 'layer-list')).toBeHidden()
    await expect(testid(page, 'from-field')).toHaveValue('')
    await context.setGeolocation({ ...NOW, accuracy: 14 }) // the next position after the app is back
    await expect.poll(async () => Math.abs((await view(page)).lat - NOW.latitude), { timeout: 15_000 }).toBeLessThan(0.002)
    expect((await view(page)).zoom).toBe(14)
  })
})
