// The thank you for a correction (decision I-97; ux.md S-13), from end to end against the real server: a person says who can
// visit a place, the owner accepts it on the review page, the daily update puts it on the map and tells the server so with the
// server's own command, and the next time the person opens the app it thanks them, once.
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { collectControls, collectText, contrastViolations, controlViolations, horizontalOverflow, setLook } from './support/a11y'
import { fixturePlace } from './support/fixtures'
import { nav, testid } from './support/harness'
import { closeSheet, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { MAIL_DIR, reviewerSignsIn, signInAs } from './support/people'
import { correctionsAreLive } from './support/placesData'
import { serverRows } from './support/serverDb'

/** Logs a find that says the place is open with conditions, and gives the report's id once the server has it. */
async function sayLimited(page: Page, search: string, id: string, email: string): Promise<string> {
  await nav(page, '/')
  if (await testid(page, 'layer-card').count()) await closeSheet(page)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
  await openCardFromList(page, { search, id })
  await testid(page, 'card-log').click()
  await testid(page, 'log-outcome-found').check()
  await testid(page, 'log-access-limited').check()
  await testid(page, 'log-send').click()
  await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
  const of = (): string[] => serverRows(`SELECT r.id FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}' AND r.place_id = '${id}'`)
  await expect.poll(() => of().length, { message: 'the report on the server', timeout: 20_000 }).toBe(1)
  return of()[0]!
}

async function ownerAccepts(browser: Browser, reports: string[]): Promise<void> {
  const reviewer = await reviewerSignsIn(browser)
  try {
    for (const r of reports) {
      await reviewer.page.goto('/review')
      await reviewer.page.locator(`form:has(input[name="reportId"][value="${r}"]) button[value="accept"]`).first().click()
      await expect.poll(() => serverRows(`SELECT p.review FROM report_parts p JOIN reports r ON r.seq = p.report_seq WHERE r.id = '${r}'`)).toEqual(['accepted'])
    }
  } finally {
    await reviewer.context.close()
  }
}

test('BE-THANKS-01 an accepted correction says nothing until it is on the map; then the next opening of the app says thank you, "See it" opens the place, and it is not said again; one this phone has not got yet says so, with only Close [REQ-08][REQ-10]', async ({ page, context, browser }, info) => {
  test.skip(MAIL_DIR === '', 'the harness did not start the server')
  test.setTimeout(180_000)
  const email = `corrector${Date.now()}@example.test`
  const here = fixturePlace('cells-of-life-jupiter-artland') // open with conditions in this phone's places already
  const notYet = fixturePlace('kelpies') // open to all in them: the correction is only on the website
  expect([here.access, notYet.access]).toEqual(['limited', 'open'])
  await controlNetwork(context)
  await startOnMap(page, { hooks: { keepDb: true } })
  await signInAs(page, browser, email)
  const note = testid(page, 'banner-thanks')

  const first = await sayLimited(page, 'cells of life', here.id, email)
  await ownerAccepts(browser, [first])
  await reloadApp(page)
  await nav(page, '/reports')
  await expect(testid(page, 'report-explain').first()).toHaveText('Accepted. It goes on the map with the next daily update.', { timeout: 20_000 })
  await nav(page, '/')
  await expect(note).toHaveCount(0)

  correctionsAreLive()
  await reloadApp(page)
  await expect(note).toBeVisible({ timeout: 20_000 })
  await expect(note).toContainText('Thank you')
  await expect(note).toContainText(`What you told us about ${here.name} is on the map now.`)
  for (const look of ['light', 'dark'] as const) {
    await setLook(page, look)
    expect(contrastViolations(await collectText(page), []), `contrast, ${look}`).toEqual([])
    expect(controlViolations(await collectControls(page)), `controls, ${look}`).toEqual([])
    const w = await horizontalOverflow(page)
    expect(w.scrollWidth, `width, ${look}`).toBeLessThanOrEqual(w.innerWidth)
    await page.screenshot({ path: info.outputPath(`thanks-${look}.png`) })
  }
  await setLook(page, 'light')
  await testid(page, 'banner-thanks-see').click()
  await expect(testid(page, `card-${here.id}`)).toBeVisible()
  await expect(note).toHaveCount(0)
  await reloadApp(page)
  await nav(page, '/reports')
  await expect(testid(page, 'report-explain').first()).toHaveText('What you told us is on the map. Thank you.')
  await nav(page, '/')
  await expect(note).toHaveCount(0)

  const second = await sayLimited(page, 'kelpies', notYet.id, email)
  await ownerAccepts(browser, [second])
  correctionsAreLive()
  await reloadApp(page)
  await expect(note).toContainText(`What you told us about ${notYet.name} is on the map on our website. This app will have it after its next update.`, { timeout: 20_000 })
  await expect(testid(page, 'banner-thanks-see')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('thanks-website.png') })
  await testid(page, 'banner-thanks-close').click()
  await expect(note).toHaveCount(0)
  await reloadApp(page)
  await nav(page, '/reports')
  await expect(testid(page, 'report-explain').first()).toHaveText('What you told us is on the map. Thank you.')
  await nav(page, '/')
  await expect(note).toHaveCount(0)
})
