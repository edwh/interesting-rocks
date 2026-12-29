// People in the browser tests: a person signing in through the app's own screens with the server's mail, another person's
// phone, and the reviewer signed in on the server's review pages in a browser of their own. No test code lives here.
import { expect } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { nav, testid } from './harness'
import type { Hooks } from './harness'
import { linkStartingWith, mailTo } from './mail'
import { startOnMap } from './map'
import { controlNetwork } from './net'

export const MAIL_DIR = process.env.IR_MAIL_DIR ?? ''
export const STATE_DIR = process.env.IR_STATE_DIR ?? ''
export const REVIEWER = 'owner-e2e@example.test'
export const origin = (): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}`
export const PHONE = { viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/London' }

/**
 * Signs in through the real screens: the address typed, the server's mail read, its link opened in another browser (another
 * device, nothing in common) and its button pressed; the app's waiting screen completes by itself.
 */
export async function signInAs(page: Page, browser: Browser, email: string): Promise<void> {
  await nav(page, '/signin')
  await expect(testid(page, 'signin-form')).toBeVisible()
  const before = mailTo(MAIL_DIR, email).length
  await testid(page, 'signin-email').fill(email)
  await testid(page, 'signin-send').click()
  await expect(testid(page, 'signin-waiting-status')).toBeVisible()
  await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: 'a sign-in mail' }).toBe(before + 1)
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

/** A phone of someone else: a new install, online, started on the map. Close its context when done. */
export async function anotherPhone(browser: Browser, hooks: Hooks): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: origin(), ...PHONE })
  await controlNetwork(context)
  const page = await context.newPage()
  await startOnMap(page, { hooks })
  return { context, page }
}

/** The reviewer on the server's own pages, signed in by the review mail, in a browser of their own. */
export async function reviewerSignsIn(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: origin() })
  const page = await context.newPage()
  await page.goto('/review/signin')
  const before = mailTo(MAIL_DIR, REVIEWER).length
  await page.locator('input[name="email"]').fill(REVIEWER)
  await page.locator('form[action="/review/signin"] button[type="submit"]').click()
  await expect.poll(() => mailTo(MAIL_DIR, REVIEWER).length, { message: 'the review sign-in mail' }).toBe(before + 1)
  await page.goto(linkStartingWith(mailTo(MAIL_DIR, REVIEWER)[before]!, origin()))
  // the link signs in and goes on to the reviews by itself
  await page.waitForURL(/\/review(\?|$)/)
  return { context, page }
}
