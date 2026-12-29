// Two accounts on one phone, against the real server (decision I-36; review 3 AR-01 and AR-02): what one person wrote on the
// phone (a report with its position, a mark, a removal, a withdrawal) is sent only under that person's account, waits while
// someone else is signed in, and goes when its author signs in again. Sign-in is through the real screens and the server's
// own mail (as signedin.e2e.ts); what the server holds is read from its database file.
import { expect, test } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { nav, testid } from './support/harness'
import { linkStartingWith, mailTo } from './support/mail'
import { closeSheet, openCardFromList, startOnMap, markVisited } from './support/map'
import { controlNetwork, isLocal } from './support/net'
import { serverRows } from './support/serverDb'

const MAIL_DIR = process.env.IR_MAIL_DIR ?? ''
const STATE_DIR = process.env.IR_STATE_DIR ?? ''
const origin = (): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}`
const PHONE = { viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/London' }
/** Where the phone is: about 60 m from the Angel of the North, a GPS fix of ±8 m. */
const HERE = { latitude: 54.9141, longitude: -1.5895, accuracy: 8 }

const marksOf = (email: string): string[] =>
  serverRows(`SELECT s.kind || ':' || s.place_id || ':' || s.present FROM sync_items s JOIN users u ON u.id = s.user_id WHERE u.email = '${email}' ORDER BY 1`)
const reportsOf = (email: string): string[] =>
  serverRows(
    `SELECT r.place_id || ':' || r.outcome || ':' || r.status || ':' || (CASE WHEN r.body LIKE '%"fix":%' THEN 'fix' ELSE 'nofix' END) FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}' ORDER BY 1`,
  )

async function signInAs(page: Page, browser: Browser, email: string): Promise<void> {
  await nav(page, '/signin')
  await expect(testid(page, 'signin-form')).toBeVisible()
  const before = mailTo(MAIL_DIR, email).length
  await testid(page, 'signin-email').fill(email)
  await testid(page, 'signin-send').click()
  await expect(testid(page, 'signin-waiting-status')).toBeVisible()
  await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: `a sign-in mail to ${email}` }).toBe(before + 1)
  const link = linkStartingWith(mailTo(MAIL_DIR, email)[before]!, origin())
  const other = await browser.newContext()
  try {
    const p2 = await other.newPage()
    await p2.goto(link)
    await p2.getByRole('textbox').fill(await testid(page, 'signin-code').innerText())
    await p2.getByRole('button').click()
    await p2.waitForLoadState()
  } finally {
    await other.close()
  }
  await expect(testid(page, 'signin-done-title')).toBeVisible({ timeout: 20_000 })
  await testid(page, 'signin-done').click()
}

async function signOut(page: Page): Promise<void> {
  await nav(page, '/account')
  await testid(page, 'account-signout').click()
  await testid(page, 'dialog-confirm').click()
  await expect(testid(page, 'account-out-title')).toBeVisible()
}

async function openCard(page: Page, search: string, id: string): Promise<void> {
  await nav(page, '/')
  if (await testid(page, 'layer-card').count()) await closeSheet(page)
  await expect(testid(page, 'layer-card')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
  await openCardFromList(page, { search, id })
}

/** The server can no longer be reached for reports and marks (sign-in still works): "no signal" for the outbox and the sync. */
async function blockSending(context: BrowserContext): Promise<{ on: boolean }> {
  const block = { on: false }
  await context.route(
    (url) => isLocal(url) && (url.pathname.startsWith('/v1/reports') || url.pathname.startsWith('/v1/sync')),
    (route) => (block.on ? route.abort('internetdisconnected') : route.continue()),
  )
  return block
}

/** The rows My reports shows: [id, status]. */
async function myReports(page: Page): Promise<string[]> {
  await nav(page, '/reports')
  await expect(testid(page, 'page-reports')).toBeVisible()
  return page.locator('[data-testid^="report-"][data-status]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-status')}`))
}

test.describe('two accounts on one phone, through the real server', () => {
  test('BE-SIGNEDIN-04 A\'s queued report with its position, unsent mark and removal never reach B, and reach A when A signs in again [REQ-14][REQ-09][REQ-07]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    test.setTimeout(300_000)
    const stamp = Date.now()
    const a = `ada${stamp}@example.test`
    const b = `bea${stamp}@example.test`

    // B marks the Angel on B's own phone.
    const bPhone = await browser.newContext({ baseURL: origin(), ...PHONE })
    try {
      const p = await bPhone.newPage()
      await controlNetwork(bPhone)
      await startOnMap(p)
      await signInAs(p, browser, b)
      await openCard(p, 'angel', 'angel-of-the-north')
      // the mark sends B's found report too (decision I-70); B's phone has no position, so it carries none
      await markVisited(p)
      await expect.poll(() => marksOf(b), { timeout: 20_000 }).toEqual(['visited:angel-of-the-north:1'])
      await expect.poll(() => reportsOf(b), { timeout: 20_000 }).toEqual(['angel-of-the-north:found:active:nofix'])
    } finally {
      await bPhone.close()
    }

    // The shared phone: A signs in and marks the Angel, which reaches A's account.
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await controlNetwork(context)
    const block = await blockSending(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await signInAs(page, browser, a)
    await openCard(page, 'angel', 'angel-of-the-north')
    await markVisited(page)
    await expect.poll(() => marksOf(a), { timeout: 20_000 }).toEqual(['visited:angel-of-the-north:1'])
    await expect.poll(() => reportsOf(a), { timeout: 20_000 }).toEqual(['angel-of-the-north:found:active:fix'])

    // No signal: A logs a found visit (with the phone's position), marks the Kelpies, removes the Angel, and signs out.
    // (location is allowed, so the app has the phone's position from the start: decision I-26)
    block.on = true
    await openCard(page, 'angel', 'angel-of-the-north')
    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-outcome-found').check()
    await expect(testid(page, 'log-fix-line')).toContainText('±8 m')
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await openCard(page, 'angel', 'angel-of-the-north')
    await testid(page, 'card-visit-edit').click()
    await testid(page, 'card-visit-remove').click()
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await openCard(page, 'kelpies', 'kelpies')
    await markVisited(page)
    // the Angel's mark went while there was signal; the visit log and the Kelpies' mark wait
    expect((await myReports(page)).sort()).toEqual([expect.stringMatching(/^(sent|checking)$/), 'waiting', 'waiting'])
    await signOut(page)

    // The signal is back and B signs in on the same phone: B's own Angel comes down, and nothing of A's goes up.
    block.on = false
    await signInAs(page, browser, b)
    // B's own Angel has come down (the engine has run under B: the outbox and the marks job, in that order), and A's Kelpies are not here
    await nav(page, '/places')
    await expect(testid(page, 'places-tab-visited')).toHaveText('Visited (1)', { timeout: 20_000 })
    expect(await myReports(page)).toEqual([])
    expect(reportsOf(b)).toEqual(['angel-of-the-north:found:active:nofix'])
    expect(marksOf(b)).toEqual(['visited:angel-of-the-north:1'])
    expect(reportsOf(a)).toEqual(['angel-of-the-north:found:active:fix'])
    expect(marksOf(a)).toEqual(['visited:angel-of-the-north:1'])

    // A signs in again: the report, the Kelpies and the removal of A's Angel go to A; B's account is as it was.
    await signOut(page)
    await signInAs(page, browser, a)
    await expect
      .poll(() => reportsOf(a), { message: 'A\'s reports on the server', timeout: 30_000 })
      .toEqual(['angel-of-the-north:found:active:fix', 'angel-of-the-north:found:active:fix', 'kelpies:found:active:fix'])
    await expect.poll(() => marksOf(a), { message: 'A\'s marks on the server', timeout: 30_000 }).toEqual(['visited:angel-of-the-north:0', 'visited:kelpies:1'])
    expect(marksOf(b)).toEqual(['visited:angel-of-the-north:1'])
    expect(reportsOf(b)).toEqual(['angel-of-the-north:found:active:nofix'])
    expect(await myReports(page)).toEqual([0, 1, 2].map(() => expect.stringMatching(/^(sent|checking)$/)))
  })

  test('BE-SIGNEDIN-05 a withdrawal made with no signal survives sign-out and another account, and reaches the server when its author signs in again [REQ-14][REQ-08]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    test.setTimeout(240_000)
    const stamp = Date.now()
    const a = `ama${stamp}@example.test`
    const b = `bob${stamp}@example.test`
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
    await controlNetwork(context)
    const block = await blockSending(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await signInAs(page, browser, a)

    // A logs a found visit with a signal: the server holds it with the position.
    await openCard(page, 'angel', 'angel-of-the-north')
    await testid(page, 'card-log').click()
    await testid(page, 'log-outcome-found').check()
    await expect(testid(page, 'log-fix-line')).toContainText('±8 m')
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => reportsOf(a), { timeout: 20_000 }).toEqual(['angel-of-the-north:found:active:fix'])

    // No signal: A withdraws it in My reports and signs out.
    block.on = true
    await nav(page, '/reports')
    const row = page.locator('[data-testid^="report-"][data-status]').first()
    await row.getByTestId('report-withdraw').click()
    await testid(page, 'dialog-confirm').click()
    await signOut(page)

    // B signs in on the same phone with the signal back: A's withdrawal is not sent under B, and B sees no report.
    block.on = false
    await signInAs(page, browser, b)
    expect(await myReports(page)).toEqual([])
    // B marks the Kelpies and it reaches B's account: the engine has run under B since B signed in (the outbox first)
    await openCard(page, 'kelpies', 'kelpies')
    await testid(page, 'card-visit-mark').click()
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await expect.poll(() => marksOf(b), { timeout: 20_000 }).toEqual(['visited:kelpies:1'])
    expect(reportsOf(a)).toEqual(['angel-of-the-north:found:active:fix'])

    // A again: the withdrawal goes, and the position leaves the server with it.
    await signOut(page)
    await signInAs(page, browser, a)
    await expect.poll(() => reportsOf(a), { message: 'A\'s report withdrawn on the server', timeout: 30_000 }).toEqual(['angel-of-the-north:found:withdrawn:nofix'])
    expect(await myReports(page)).toEqual(['withdrawn'])
  })

  test('BE-SIGNEDIN-06 after a sign-out the server did not hear, the next sign-in link still works when the person comes back to the app from their mail [REQ-07]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    test.setTimeout(180_000)
    const stamp = Date.now()
    const a = `ann${stamp}@example.test`
    const b = `ben${stamp}@example.test`
    await controlNetwork(context)
    const quiet = { on: false }
    await context.route(
      (url) => isLocal(url) && url.pathname === '/v1/auth/signout',
      (route) => (quiet.on ? route.abort('internetdisconnected') : route.continue()),
    )
    await startOnMap(page, { hooks: { keepDb: true } })
    await signInAs(page, browser, a)
    // A signs out with no signal: the server still has this phone signed in to A.
    quiet.on = true
    await signOut(page)
    quiet.on = false

    // B asks for a link, reads the mail in the mail app, and comes back to the app.
    await nav(page, '/signin')
    const before = mailTo(MAIL_DIR, b).length
    await testid(page, 'signin-email').fill(b)
    await testid(page, 'signin-send').click()
    await expect(testid(page, 'signin-waiting-status')).toBeVisible()
    await expect.poll(() => mailTo(MAIL_DIR, b).length, { message: `a sign-in mail to ${b}` }).toBe(before + 1)
    const nextPoll = page.waitForRequest((r) => r.url().includes('/v1/auth/poll/'))
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    // the wait's next poll: whatever the return to the front sends has gone by then
    await nextPoll

    const other = await browser.newContext()
    try {
      const p2 = await other.newPage()
      await p2.goto(linkStartingWith(mailTo(MAIL_DIR, b)[before]!, origin()))
      await expect(p2.locator('body')).not.toContainText('expired')
      await p2.getByRole('textbox').fill(await testid(page, 'signin-code').innerText())
      await p2.getByRole('button').click()
      await p2.waitForLoadState()
    } finally {
      await other.close()
    }
    await expect(testid(page, 'signin-done-title')).toBeVisible({ timeout: 20_000 })
    await expect(testid(page, 'signin-done-body')).toContainText(b)
  })
})
