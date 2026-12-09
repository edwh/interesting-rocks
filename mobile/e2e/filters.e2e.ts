import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { BrowserContext } from '@playwright/test'
import { testid } from './support/harness'
import { closeSheet, reloadApp, settledCount, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { headingsOf, readList, rowsOf } from './support/list'

// Places near a town or postcode (the one third party the app asks, only on Enter), a layer turned off from the list
// with its Undo, and the GPX file of the list (ux.md S-05, S-06, S-07) [REQ-04][REQ-05].

/** postcodes.io, answered from here: the test is not about their service (testing.md 2.3). */
async function answerPostcodes(context: BrowserContext): Promise<string[]> {
  const asked: string[] = []
  await context.route('https://api.postcodes.io/**', (route) => {
    const url = route.request().url()
    asked.push(url)
    if (url.includes('/places?q=York')) {
      const town = (name: string, local: string, lat: number) => ({ name_1: name, local_type: local, county_unitary: 'York', region: 'Yorkshire and the Humber', latitude: lat, longitude: -1.08 })
      const body = [town('York', 'City', 53.96), town('New York', 'Suburban Area', 53.4), town('York Town', 'Suburban Area', 51.33), town('New York', 'Village', 53.08), town('Yorkley', 'Village', 51.75), town('Yorton', 'Hamlet', 52.8)]
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 200, result: body }) })
    }
    if (url.includes('/postcodes/PR3%202NX')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 200, result: { postcode: 'PR3 2NX', latitude: 53.9, longitude: -2.7, admin_district: 'Wyre' } }) })
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ status: 404, error: 'Not found' }) })
  })
  return asked
}

test.describe('filters and the list', () => {
  test('BE-FILT-01 Places near a postcode asks postcodes.io once, on Enter and not while typing, and the start point is kept after a restart [REQ-04][REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    const asked = await answerPostcodes(context)
    await startOnMap(page, { hooks: { keepDb: true } })

    await testid(page, 'from-field').click()
    await testid(page, 'from-field').pressSequentially('PR3 2NX')
    await expect(testid(page, 'from-option-lookup')).toBeVisible()
    expect(asked, 'nothing is sent while typing').toEqual([])
    await testid(page, 'from-field').press('Enter')
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of PR3 2NX')
    expect(asked.filter((u) => u.includes('/postcodes/PR3%202NX'))).toHaveLength(1)

    // The list and the map both follow the circle; nothing within 10 miles of Preston in the fixture data is far away.
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 miles of PR3 2NX')
    await closeSheet(page)

    // Kept across a restart (a place or a postcode, not My location).
    await reloadApp(page)
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of PR3 2NX')
    await expect(testid(page, 'from-field')).toHaveValue('PR3 2NX')
  })

  test('BE-FILT-02 the lookup of a place that is not found says so, offline it is switched off with its reason, and neither breaks the field [REQ-04][REQ-05]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await answerPostcodes(context)
    await startOnMap(page)
    await testid(page, 'from-field').click()
    await testid(page, 'from-field').fill('ZZ9 9ZZ')
    await testid(page, 'from-field').press('Enter')
    await expect(testid(page, 'from-status')).toContainText('Nothing found. Try a postcode or the name of a town.')

    await net.off(page)
    await testid(page, 'from-field').fill('PR3 2NX')
    await expect(testid(page, 'from-option-lookup')).toContainText('Needs a connection')
    await expect(testid(page, 'near-label')).toHaveCount(0)
  })

  test('BE-FILT-04 with the suggestions open the map controls are hidden, so no row is covered even with the keyboard up, and choosing a town puts the keyboard away [REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await answerPostcodes(context)
    await startOnMap(page)
    const controls = testid(page, 'map-controls')
    await expect(controls).toBeVisible()
    /** The row is what a tap at its centre reaches: nothing is drawn over it. */
    const reachable = (id: string) =>
      testid(page, id).first().evaluate((el) => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return hit !== null && el.contains(hit) && r.bottom <= window.innerHeight
      })

    // The keyboard up: a phone of 412 by 860 has about 480 px left above it.
    await page.setViewportSize({ width: 412, height: 480 })
    await testid(page, 'from-field').click()
    await testid(page, 'from-field').pressSequentially('York')
    await expect(testid(page, 'from-option-lookup')).toBeVisible()
    await expect(controls).toBeHidden()
    expect(await reachable('from-option-lookup'), 'the lookup row is not covered').toBe(true)

    // The keyboard down, the results shown: every row can be reached, the last by scrolling the panel.
    await page.setViewportSize({ width: 412, height: 860 })
    await testid(page, 'from-option-lookup').click()
    await expect(testid(page, 'from-option-hit')).toHaveCount(6)
    await expect(controls).toBeHidden()
    const last = testid(page, 'from-option-hit').last()
    await last.scrollIntoViewIfNeeded()
    expect(await last.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit !== null && el.contains(hit)
    }), 'the last result is not covered').toBe(true)

    // A town chosen: the card shows, the controls come back and the field lets go of the focus (the keyboard stays down).
    await testid(page, 'from-option-hit').first().click()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of York')
    await expect(controls).toBeVisible()
    expect(await testid(page, 'from-field').evaluate((el) => document.activeElement === el)).toBe(false)
  })

  test('BE-FILT-03 a layer turned off from the list heading says so with Undo, and Undo brings it and its places back [REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    const all = await settledCount(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('in view')
    const heading = testid(page, 'layer-heading').first()
    await expect(heading).toBeVisible()
    const name = (await heading.getAttribute('aria-label'))?.replace(/\s·\s[\d,]+$/, '') as string
    await heading.getByRole('switch').click()
    await expect(testid(page, 'snackbar')).toContainText(`${name} turned off.`)
    await expect.poll(async () => (await headingsOf(await readList(page))).some((h) => h.startsWith(name))).toBe(false)
    await closeSheet(page)
    await expect.poll(() => settledCount(page)).toBeLessThan(all)

    // The snackbar waits twelve seconds for Undo; the test does not wait for it to end.
    await testid(page, 'snackbar-action').click()
    await expect.poll(() => settledCount(page)).toBe(all)
  })

  test('BE-LIST-08 Share GPX file with the network off makes interesting-rocks.gpx with one waypoint for each row of the list [REQ-04][REQ-05]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await startOnMap(page)
    await net.off(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('in view')
    const rows = rowsOf(await readList(page))
    expect(rows.length).toBeGreaterThan(30)

    const [download] = await Promise.all([page.waitForEvent('download'), testid(page, 'list-gpx').click()])
    expect(download.suggestedFilename()).toBe('interesting-rocks.gpx')
    const path = await download.path()
    const text = readFileSync(path, 'utf8')
    expect(text.startsWith('<?xml')).toBe(true)
    expect(text).toContain('<gpx')
    expect((text.match(/<wpt /g) ?? []).length).toBe(rows.length)
    // No control characters, and the names are escaped.
    expect(text).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/)
    expect(text).toContain('Angel of the North')
    expect(net.refused).toEqual([])
  })
})
