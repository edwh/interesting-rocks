// Zoom to me (decision I-26, REQ-06): a position the person asked for ends with the map on them. The browser's own
// position is given by the test; nothing inside the app is faked.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, beaconsOf, testid } from './support/harness'
import { mapSettled, reloadApp, startOnMap } from './support/map'

const HERE = { latitude: 54.9051, longitude: -1.58952, accuracy: 15 }
const view = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())

async function expectCentredOnHere(page: Page): Promise<void> {
  await expect.poll(async () => (await view(page)).zoom, { timeout: 15_000 }).toBeGreaterThanOrEqual(15)
  await expect
    .poll(async () => {
      const v = await view(page)
      return Math.max(Math.abs(v.lat - HERE.latitude), Math.abs(v.lon - HERE.longitude))
    }, { timeout: 15_000 })
    .toBeLessThan(0.002)
}

test.describe('Locate: zoom to me', () => {
  test('BE-LOCATE-01 one tap on Locate and the permission: the map is centred on the position at zoom 15 or more and follows, with no second tap [REQ-06]', async ({ page, context }) => {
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

  test('BE-LOCATE-02 a start with location already allowed opens on the position at zoom 15, without following [REQ-06]', async ({ page, context }) => {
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
})
