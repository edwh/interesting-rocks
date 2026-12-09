import { expect, test } from '@playwright/test'
import { api, testid } from './support/harness'
import { closeSheet, expectPlacesDrawn, markAsBefore, reloadApp, settledCount, startOnMap, viewBritain } from './support/map'
import { controlNetwork } from './support/net'

// What Your places and the map do together (ux.md S-11, S-05, S-06): "Show on the map" turns on Want to visit only and
// that choice is not kept for the next start; coming back to the map from another screen does not lose what was set
// there [REQ-04][REQ-09].

test.describe('the map after another screen', () => {
  test('BE-MARKS-02 "Show on the map" in Your places turns on Want to visit only, so the map and its count show just the wishlist, and the choice is not kept after a restart [REQ-09][REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    // Two places on the list, on the phone from before I-25 (signed out the app itself adds none; signed in, the same
    // through the card waits for the browser sign-in harness).
    for (const id of ['kelpies', 'angel-of-the-north']) await markAsBefore(page, id, 'wishlist')
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-places').click()
    await testid(page, 'places-tab-wanted').click()
    await testid(page, 'places-show-map').click()
    await expect(testid(page, 'page-map')).toBeVisible()

    await testid(page, 'map-filters').click()
    await expect(testid(page, 'filters-wanted')).toHaveAttribute('aria-checked', 'true')
    await closeSheet(page)
    await viewBritain(page)
    await expect.poll(() => settledCount(page)).toBe(2)
    await expectPlacesDrawn(page, 2)

    // Not a setting: the next start shows everything again.
    await reloadApp(page)
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'filters-wanted')).toHaveAttribute('aria-checked', 'false')
  })

  test('BE-NEAR-02 a start point chosen on the map is still there after a visit to Settings [REQ-04][REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278, accuracy: 20 })
    await startOnMap(page)
    await testid(page, 'map-locate').click()
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')

    await testid(page, 'map-menu').click()
    await testid(page, 'menu-settings').click()
    await expect(testid(page, 'settings')).toBeVisible()
    await testid(page, 'route-back').click()
    await expect(testid(page, 'page-map')).toBeVisible()
    // Back from a screen opened by the Menu brings the Menu back over the map (BE-BACK-04); Back again closes it.
    await expect(testid(page, 'layer-menu')).toBeVisible()
    expect(await api(page, (a) => (a as { pressBack(): Promise<unknown> }).pressBack())).toEqual({ action: 'close-layer', layer: 'menu' })
    await expect(testid(page, 'layer-menu')).toBeHidden()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 miles of your location')
  })
})
