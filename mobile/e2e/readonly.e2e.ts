// Read only unless signed in (decision I-25, REQ-09 as changed on 9 December 2026): signed out, the app is for looking.
// These tests are the signed-out behaviour only. The signed-in ones (a mark is made, survives a reload, reaches the
// account) wait for the browser harness to sign in through the real server with captured mail.
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav, testid } from './support/harness'
import { closeSheet, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork } from './support/net'

/** Back from the sign-in screen without signing in. */
async function backFromSignIn(page: Page): Promise<void> {
  await expect(testid(page, 'signin')).toBeVisible()
  await testid(page, 'route-back').click()
  await expect(testid(page, 'page-map')).toBeVisible()
}

async function expectNothingMarked(page: Page): Promise<void> {
  await nav(page, '/places')
  await expect(testid(page, 'page-places')).toBeVisible()
  await expect(testid(page, 'places-tab-visited')).toHaveText('Visited (0)')
  await expect(testid(page, 'places-tab-wanted')).toHaveText('Want to visit (0)')
}

test.describe('signed out, the app is for looking', () => {
  test('BE-READONLY-01 signed out, Mark as visited and Want to visit stay on the card with a note, lead to the sign-in screen, and write nothing, even after a reload [REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-signin-note')).toHaveText('You need a free account to mark places. These buttons take you to sign in first.')
    await testid(page, 'card-visit-mark').click()
    await backFromSignIn(page)

    await openCardFromList(page, { search: 'kelpies', id: 'kelpies' })
    await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'false')
    await testid(page, 'card-want').click()
    await backFromSignIn(page)
    await expect(page.locator('.leaflet-marker-icon .pin.wanted')).toHaveCount(0)
    await expect(page.locator('.leaflet-marker-icon .pin.visited')).toHaveCount(0)

    await reloadApp(page)
    await expectNothingMarked(page)
  })

  test('BE-READONLY-02 signed out, Log a visit goes to the sign-in screen before its sheet opens, and keeps no draft [REQ-08][REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await testid(page, 'card-log').click()
    await expect(testid(page, 'signin')).toBeVisible()
    await expect(testid(page, 'layer-log')).toHaveCount(0)
    await testid(page, 'route-back').click()
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'layer-log')).toHaveCount(0)
    await nav(page, '/reports')
    await expect(testid(page, 'page-reports')).toBeVisible()
    await expect(page.locator('[data-testid^="report-"][data-status]')).toHaveCount(0)
  })

  test('BE-READONLY-03 signed out, Your places says what an account gives with Sign in, and the filters say there is nothing yet [REQ-09][REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'filters-hide-visited')).toBeVisible()
    await expect(testid(page, 'filters-hide-visited-hint')).toHaveText('Nothing is marked as visited yet.')
    await expect(testid(page, 'filters-wanted-hint')).toHaveText('Nothing is on your list yet.')
    await closeSheet(page)

    await nav(page, '/places')
    await expect(testid(page, 'places-account')).toContainText('With a free account you can mark the places you have visited')
    await testid(page, 'places-account-signin').click()
    await expect(testid(page, 'signin')).toBeVisible()
  })
})
