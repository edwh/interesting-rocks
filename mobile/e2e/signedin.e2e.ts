// The main signed-in path against the real server, nothing faked inside the app (testing.md 4.3, decision I-25): sign in
// by the emailed link opened on another device, mark places, log visits, sign out and in again. The mail is the file
// the server's own mailer wrote (support/mail.ts); what the server holds is read from its database file.
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { apiWith, beaconsOf, nav, testid } from './support/harness'
import { linkStartingWith, mailTo } from './support/mail'
import { closeSheet, openCardFromList, reloadApp, startOnMap, markVisited } from './support/map'
import { controlNetwork } from './support/net'
import { registerDevice } from './support/photos'
import { serverRows } from './support/serverDb'

const MAIL_DIR = process.env.IR_MAIL_DIR ?? ''
const STATE_DIR = process.env.IR_STATE_DIR ?? ''
const origin = (): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}`

/**
 * Signs in through the real screens: the address typed, the server's mail read, its link opened in a second browser (another
 * device, nothing in common), the code this phone shows typed there and its button pressed; the app's waiting screen completes by itself.
 */
async function signInAs(page: Page, browser: Browser, email: string): Promise<void> {
  await nav(page, '/signin')
  await expect(testid(page, 'signin-form')).toBeVisible()
  const before = mailTo(MAIL_DIR, email).length
  await testid(page, 'signin-email').fill(email)
  await testid(page, 'signin-send').click()
  await expect(testid(page, 'signin-waiting-status')).toBeVisible()
  await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: `a sign-in mail to ${email}` }).toBe(before + 1)
  const mail = mailTo(MAIL_DIR, email)[before]
  const link = linkStartingWith(mail!, origin())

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
  await expect(testid(page, 'signin-done-body')).toContainText(email)
  await expectFits(page, 'signin-done-body')
  await testid(page, 'signin-done').click()
}

/**
 * The element is inside the screen: nothing in it runs past its own box or the right edge of the page, however long
 * the address it shows (BE-SIGNEDIN-02).
 */
async function expectFits(page: Page, id: string): Promise<void> {
  const box = await testid(page, id).first().evaluate((el) => ({
    over: el.scrollWidth - el.clientWidth,
    right: el.getBoundingClientRect().right,
    page: document.documentElement.clientWidth,
  }))
  expect(box.over, `${id} runs past its own box`).toBeLessThanOrEqual(0)
  expect(box.right, `${id} runs past the right edge`).toBeLessThanOrEqual(box.page)
}

/** Back to the map with nothing on top: the card closed and the last toast gone (it sits over the List button). */
async function backToMap(page: Page): Promise<void> {
  await nav(page, '/')
  if (await testid(page, 'layer-card').count()) await closeSheet(page)
  await expect(testid(page, 'layer-card')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
}

async function openCard(page: Page, search: string, id: string): Promise<void> {
  await backToMap(page)
  await openCardFromList(page, { search, id })
}

async function expectMarked(page: Page, visited: number, wanted: number): Promise<void> {
  await nav(page, '/places')
  await expect(testid(page, 'page-places')).toBeVisible()
  await expect(testid(page, 'places-tab-visited')).toHaveText(`Visited (${visited})`)
  await expect(testid(page, 'places-tab-wanted')).toHaveText(`Want to visit (${wanted})`)
}

async function logVisit(page: Page, search: string, id: string, outcome: 'found' | 'not_found'): Promise<void> {
  await openCard(page, search, id)
  await testid(page, 'card-log').click()
  await expect(testid(page, 'log-form')).toBeVisible()
  await testid(page, `log-outcome-${outcome}`).check()
  await testid(page, 'log-send').click()
  await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
}

test.describe('signed in through the real server', () => {
  test('BE-SIGNEDIN-01 sign in by the emailed link, mark places, log two visits, sign out to read only, sign in again and the marks come back from the server [REQ-07][REQ-08][REQ-09]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    test.setTimeout(180_000)
    // A long address with no hyphen or dot to break at before the @ (BE-SIGNEDIN-02 checks it always fits the screen).
    const email = `walkerwithaverylongaddressthatcannotfitonone${Date.now()}@alongdomainnamefortestingwrapping.example.test`
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })

    // Sign in.
    await signInAs(page, browser, email)
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)
    // BE-SIGNEDIN-02 the address fits the sign-in confirmation (above), the Account page and the Menu's Account line [REQ-07]
    await expectFits(page, 'account-email')
    await nav(page, '/')
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'menu-account')).toContainText(email)
    await expectFits(page, 'menu-account')
    await closeSheet(page)

    // Mark one place visited and another wanted; a reload keeps both.
    await openCard(page, 'angel', 'angel-of-the-north')
    await expect(testid(page, 'card-signin-note')).toHaveCount(0)
    // Mark as visited opens the visit flow; skipped, it still sends a found report (decision I-70).
    await markVisited(page)
    await openCard(page, 'kelpies', 'kelpies')
    await testid(page, 'card-want').click()
    await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'true')
    await reloadApp(page)
    await expectMarked(page, 1, 1)

    // The server has them.
    await expect
      .poll(() => serverRows(`SELECT s.kind || ':' || s.place_id FROM sync_items s JOIN users u ON u.id = s.user_id WHERE u.email = '${email}' AND s.present = 1 ORDER BY 1`), {
        message: 'the marks on the server',
        timeout: 20_000,
      })
      .toEqual(['visited:angel-of-the-north', 'wishlist:kelpies'])

    // Two reports: the found one the mark sent, and one could not find; My reports lists both and the server holds both.
    await logVisit(page, 'kelpies', 'kelpies', 'not_found')
    await nav(page, '/reports')
    await expect(testid(page, 'page-reports')).toBeVisible()
    await expect(page.locator('[data-testid^="report-"][data-status]')).toHaveCount(2, { timeout: 20_000 })
    await expect
      .poll(() => serverRows(`SELECT r.place_id || ':' || r.outcome FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}' ORDER BY 1`), {
        message: 'the reports on the server',
        timeout: 20_000,
      })
      .toEqual(['angel-of-the-north:found', 'kelpies:not_found'])
    // BE-SIGNEDIN-03 the Menu's My reports line counts the two sent reports, not "None yet" [REQ-08]
    await nav(page, '/')
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'menu-reports')).toContainText('2 sent')
    await closeSheet(page)

    // Sign out: the card is read only again.
    await nav(page, '/account')
    await testid(page, 'account-signout').click()
    await testid(page, 'dialog-confirm').click()
    await expect(testid(page, 'account-out-title')).toBeVisible()
    await openCard(page, 'angel', 'angel-of-the-north')
    await expect(testid(page, 'card-signin-note')).toBeVisible()

    // Sign in again as the same address: the marks are there.
    await signInAs(page, browser, email)
    await expectMarked(page, 1, 1)

    // A new install (nothing on the phone) signed in to the same address gets them from the server.
    const fresh = await browser.newContext({ baseURL: origin(), viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/London' })
    try {
      const page2 = await fresh.newPage()
      await controlNetwork(fresh)
      await startOnMap(page2)
      await signInAs(page2, browser, email)
      await expectMarked(page2, 1, 1)
    } finally {
      await fresh.close()
    }
  })

  test('BE-SIGNEDIN-07 the emailed link opened in the app itself, as the phone does once the app has claimed the link, signs this phone in at once with no web page and no button; handed over again it is passed over in silence [REQ-07]', async ({ page, context }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    const email = `tapsthelink${Date.now()}@example.test`
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await nav(page, '/signin')
    await expect(testid(page, 'signin-form')).toBeVisible()
    const before = mailTo(MAIL_DIR, email).length
    await testid(page, 'signin-email').fill(email)
    await testid(page, 'signin-send').click()
    await expect(testid(page, 'signin-waiting-status')).toBeVisible()
    // the waiting screen says what a tap on the link does now (decision I-39)
    await expect(testid(page, 'signin-waiting-body')).toContainText("Open it on this phone and you're signed in.")
    await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: `a sign-in mail to ${email}` }).toBe(before + 1)
    const link = linkStartingWith(mailTo(MAIL_DIR, email)[before]!, origin())

    // The person left for the mail app and tapped the link there: the system hands it to the app, wherever the app was.
    await nav(page, '/')
    const open = (u: string) => apiWith(page, (a, v) => (a as { openLink(v: string): Promise<void> }).openLink(v), u)
    await open(link)
    await expect(testid(page, 'signin-done-title')).toBeVisible({ timeout: 20_000 })
    await expect(testid(page, 'signin-done-body')).toContainText(email)
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)

    // The system may hand the same link over again (the link opener says when). It has had its answer: nothing is
    // shown, nothing is asked of the server, and the person stays where they are, signed in.
    await nav(page, '/')
    await open(link)
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'signin')).toHaveCount(0)
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)
  })

  test("BE-SIGNEDIN-09 a stranger asks for a link to somebody's address: the owner opens it in the app and in a browser, the stranger is let in by neither, and the owner stays signed in [REQ-07]", async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    const email = `strangerasks${Date.now()}@example.test`
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await signInAs(page, browser, email)

    const api = `http://127.0.0.1:${process.env.IR_PORT_SERVER}`
    const headers = { authorization: `Bearer ${await registerDevice()}`, 'content-type': 'application/json' }
    const before = mailTo(MAIL_DIR, email).length
    const asked = (await (await fetch(`${api}/v1/auth/start`, { method: 'POST', headers, body: JSON.stringify({ email }) })).json()) as { code: string }
    await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: 'the mail the stranger caused' }).toBe(before + 1)
    const link = linkStartingWith(mailTo(MAIL_DIR, email)[before]!, origin())
    const strangerIsIn = async (): Promise<boolean> => ((await (await fetch(`${api}/v1/me`, { headers })).json()) as { signedIn: boolean }).signedIn

    // In the app: it says that the link is another phone's, and the owner is still signed in.
    await nav(page, '/')
    await apiWith(page, (a, v) => (a as { openLink(v: string): Promise<void> }).openLink(v), link)
    await expect(testid(page, 'signin-error')).toContainText('asked for on another phone or tablet')
    await expect(testid(page, 'signin-done-body')).toContainText(email)
    expect(await strangerIsIn()).toBe(false)
    await testid(page, 'signin-done').click()
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)

    // In a browser: the page asks for a code the owner has never seen, and a guess lets nobody in.
    const other = await browser.newContext()
    try {
      const p2 = await other.newPage()
      await p2.goto(link)
      await expect(p2.getByText("Didn't ask to sign in? Close this page.")).toBeVisible()
      await p2.getByRole('textbox').fill(asked.code === '0000' ? '1111' : '0000')
      await p2.getByRole('button').click()
      await expect(p2.getByRole('alert')).toContainText("That code isn't right")
    } finally {
      await other.close()
    }
    expect(await strangerIsIn()).toBe(false)
  })

  test('BE-SIGNEDIN-08 the app closed by the phone while the person was in their mail, and started again by the tap on the emailed link: it starts all the way and is signed in [REQ-07]', async ({ page, context }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    const email = `startedbythelink${Date.now()}@example.test`
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await nav(page, '/signin')
    await expect(testid(page, 'signin-form')).toBeVisible()
    const before = mailTo(MAIL_DIR, email).length
    await testid(page, 'signin-email').fill(email)
    await testid(page, 'signin-send').click()
    await expect(testid(page, 'signin-waiting-status')).toBeVisible()
    await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: `a sign-in mail to ${email}` }).toBe(before + 1)
    const link = linkStartingWith(mailTo(MAIL_DIR, email)[before]!, origin())

    // The app is gone; the tap on the link starts it, and the link is what it is started with. The first build that
    // claimed the link never finished such a start: it waited on "Signing you in…" for a part of itself that only
    // starts once the start is over (found on the emulator, 10 December 2026).
    const stageB = beaconsOf(page).filter((b) => b.name === 'stage-b-done').length
    await page.addInitScript((u) => {
      ;(window as unknown as { __IR_TEST__: { launchUrl?: string } }).__IR_TEST__.launchUrl = u
    }, link)
    await reloadApp(page) // waits for the start to finish
    await expect(testid(page, 'signin-done-title')).toBeVisible({ timeout: 20_000 })
    await expect(testid(page, 'signin-done-body')).toContainText(email)
    // and the second stage of the start ran too (connectivity, alerts, the account's own sync)
    await expect.poll(() => beaconsOf(page).filter((b) => b.name === 'stage-b-done').length, { timeout: 20_000 }).toBe(stageB + 1)
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)

    // Later the phone reclaims the app's memory and the person opens it again: Android starts it with the same link
    // once more (seen on the emulator: the app came up on "Sign in" with "That sign-in link has expired"). The link has
    // had its answer, so the app comes up on the map, as on any other start, and the person is still signed in.
    await nav(page, '/') // a phone's start begins at the map; the browser build would reload the page it is on
    await reloadApp(page)
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'signin')).toHaveCount(0)
    await nav(page, '/account')
    await expect(testid(page, 'account-email')).toContainText(email)
  })
})
