import { expect, test } from '@playwright/test'
import { testid, waitBeacon } from './support/harness'
import { closeSheet, expectPlacesDrawn, goOffline, listCount, mapSettled, markAsBefore, openCardFromList, placesIn, startOnMap, viewBritain } from './support/map'

test.describe('the map with the fixture places', () => {
  test('BE-MAP-01 a first start with the network off shows every place as pins and clusters over the overview map, and asks nobody [REQ-03][REQ-05]', async ({ page, context }) => {
    const tried = await goOffline(context)
    await startOnMap(page)
    const ready = await waitBeacon(page, 'pins-ready')
    expect(ready.n).toBe(267)

    const d = await mapSettled(page)
    expect(d.items.length).toBeGreaterThan(5)
    // The List button counts the places in view that the filters allow; the drawn pins and clusters add up to it.
    await expectPlacesDrawn(page, await listCount(page))
    expect(placesIn(d)).toBeGreaterThan(100)
    await expect(testid(page, 'map-offline')).toBeVisible()
    await expect(testid(page, 'map-overview-off')).toHaveCount(0)
    // The overview map was drawn from the app's own file.
    expect(await page.locator('.leaflet-tile').count()).toBeGreaterThan(0)
    expect(tried).toEqual([])
  })

  test('BE-MAP-02 a layer switched off and on, highlights only, hide visited and access each change what is drawn and counted [REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await mapSettled(page)
    const all = await listCount(page)
    await expectPlacesDrawn(page, all)

    // The pins, the List button and the filter sheet say the same number at every step.
    const agree = async (n: number): Promise<void> => {
      await expect.poll(() => listCount(page)).toBe(n)
      await expectPlacesDrawn(page, n)
    }

    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await closeSheet(page)
    await expect.poll(() => listCount(page)).toBeLessThan(all)
    const withoutGormley = await listCount(page)
    await agree(withoutGormley)
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await closeSheet(page)
    await agree(all)

    // Highlights only is on at the start (the Filters button says 1): switching it off shows the other places too.
    await expect(testid(page, 'map-filters')).toHaveAttribute('aria-label', /1 on/)
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-highlights').click()
    await closeSheet(page)
    await expect.poll(() => listCount(page)).toBeGreaterThan(all)
    await agree(await listCount(page))
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-highlights').click()
    await closeSheet(page)
    await agree(all)

    // Access: a tick means shown. Unticking "Access not recorded" removes those places.
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-access-unknown-box').uncheck()
    await closeSheet(page)
    await expect.poll(() => listCount(page)).toBeLessThan(all)
    await agree(await listCount(page))
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-access-unknown-box').check()
    await closeSheet(page)
    await agree(all)

    // Hide visited: one place marked visited leaves the map and the count (a mark on the phone from before I-25: signed
    // out the app itself marks nothing).
    await markAsBefore(page, 'angel-of-the-north')
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await closeSheet(page)
    // The typed words stay on the map as a chip until they are cleared.
    await expect(testid(page, 'map-search-chip')).toContainText('angel')
    await testid(page, 'map-search-chip-clear').click()
    // Opening a place from the list took the map to it; Britain is put back in view.
    await viewBritain(page)
    await agree(all)
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-hide-visited').click()
    await closeSheet(page)
    await agree(all - 1)
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-hide-visited').click()
    await closeSheet(page)
    await agree(all)
  })
})
