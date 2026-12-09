import { expect, test } from '@playwright/test'
import { testid } from './support/harness'
import { closeSheet, expectPlacesDrawn, openCardFromList, reloadApp, settledCount, startOnMap, viewBritain } from './support/map'
import { controlNetwork } from './support/net'

// What Your places and the map do together (ux.md S-11, S-05, S-06): "Show on the map" turns on Want to visit only and
// that choice is not kept for the next start; coming back to the map from another screen does not lose what was set
// there [REQ-04][REQ-09].

test.describe('the map after another screen', () => {
  test('BE-MARKS-02 "Show on the map" in Your places turns on Want to visit only, so the map and its count show just the wishlist, and the choice is not kept after a restart [REQ-09][REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    for (const [search, id] of [['kelpies', 'kelpies'], ['angel', 'angel-of-the-north']] as const) {
      await openCardFromList(page, { search, id })
      await testid(page, 'card-want').click()
      await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'true')
      await closeSheet(page)
      await testid(page, 'map-search-chip-clear').click()
    }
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
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 miles of your location')
  })
})
