// A narrow phone at the "Larger" text size (360 CSS px wide, the narrowest common Android width): the faults the release
// check of 0.7.2 found on the emulator, measured in the browser. BE-NARROW-01: a long email address in the Settings row,
// the Menu and on Account (it ran off the row and pushed the chevron off; it broke mid-word, "…invali / d"). BE-NARROW-02:
// Log a visit's corrected position (a lone "be" on the last line, the buttons with no space under the words) and its pick
// bar. BE-NARROW-03: Add a place's pick bar ("Use this / position") and "Already on the map nearby" ("10 / yd away").
// Each mended screen is saved, light and dark, in build/layout-fixes/ (not kept in git) for a person to look at.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { apiWith, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { closeSheet, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { MAIL_DIR, STATE_DIR, signInAs } from './support/people'
import { repoRoot } from './support/ports'

const NARROW = { width: 360, height: 780 }
const WOOKEY = fixturePlace('wd-q4274972') // Wookey Hole Caves

const shots = join(repoRoot(), 'build', 'layout-fixes')
mkdirSync(shots, { recursive: true })

/** A picture of the page in light and in dark ("Match my phone" follows the browser), once nothing is sliding in. */
async function shootBoth(page: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)))
    await page.screenshot({ path: join(shots, `${name}-${scheme}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

async function largerText(page: Page): Promise<void> {
  await nav(page, '/settings')
  await testid(page, 'settings-text-size').getByLabel('Larger', { exact: true }).check()
  await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBeCloseTo(16 * 1.15, 1)
}

async function toMap(page: Page): Promise<void> {
  await nav(page, '/')
  for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
}

interface Lines {
  /** Each word of the text, with the top of every line box it is drawn on (more than one: split over lines). */
  words: Array<{ word: string; tops: number[] }>
}
/** Where each word of an element's text is drawn. */
function lines(l: Locator): Promise<Lines> {
  return l.evaluate((el) => {
    const words: Array<{ word: string; tops: number[] }> = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      const text = n.textContent ?? ''
      // words are cut at ordinary spaces only: a no-break space holds its two sides together, as the line breaker does
      for (const m of text.matchAll(/[^ \t\n\r]+/g)) {
        const r = document.createRange()
        r.setStart(n, m.index ?? 0)
        r.setEnd(n, (m.index ?? 0) + m[0].length)
        const tops = [...new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)))]
        words.push({ word: m[0], tops })
      }
    }
    return { words }
  })
}
const lineCount = (l: Lines): number => new Set(l.words.flatMap((w) => w.tops)).size

/** Every button's words on one line, and every word whole. */
async function oneLineEach(buttons: Locator[]): Promise<void> {
  for (const b of buttons) {
    const name = (await b.textContent()) ?? ''
    const l = await lines(b)
    expect([name, lineCount(l)], `"${name}" is on one line`).toEqual([name, 1])
    expect(await b.evaluate((el) => el.scrollWidth - el.clientWidth), `"${name}" is not cut`).toBeLessThanOrEqual(0)
  }
}

/** The pick bar's three buttons, one line each, from 360 px to the emulator's 412 px (where "Use this / position" was seen). */
async function pickBarAtEveryWidth(page: Page): Promise<void> {
  for (const { width, scale } of SIZES) {
    await sizeTo(page, width, scale)
    await oneLineEach([testid(page, 'pick-cancel'), testid(page, 'pick-mine'), testid(page, 'pick-use')])
    const right = await testid(page, 'pick-use').evaluate((el) => el.getBoundingClientRect().right)
    expect(right).toBeLessThanOrEqual(width)
  }
  await sizeTo(page, NARROW.width, LARGER)
}

/**
 * The widths from 360 px to the emulator's 412 px, each at the Normal and the Larger text size (the release check was at
 * Normal on 412 px; the owner's bar is 360 px at Larger).
 */
const LARGER = 1.15
const SIZES = [360, 372, 384, 396, 412].flatMap((width) => [1, LARGER].map((scale) => ({ width, scale })))
/** The window's width, and the text size as the Settings control sets it (the root's --text-scale). */
async function sizeTo(page: Page, width: number, scale: number): Promise<void> {
  await page.setViewportSize({ width, height: NARROW.height })
  await page.evaluate((s) => document.documentElement.style.setProperty('--text-scale', String(s)), scale)
}

/** The element stays inside the window and inside its own box. */
async function fits(l: Locator): Promise<void> {
  const box = await l.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right, page: document.documentElement.clientWidth }))
  expect(box.over, 'runs past its own box').toBeLessThanOrEqual(0)
  expect(box.right, 'runs past the right edge').toBeLessThanOrEqual(box.page)
}

/** An address on one line, shortened in the middle: the name before the @ cut with an ellipsis, the @ and domain whole. */
async function shortInTheMiddle(row: Locator, email: string): Promise<void> {
  const short = row.locator('.email-short')
  await expect(short.locator('.sr-only')).toHaveText(email)
  const local = await short.locator('.email-local').evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, w: el.clientWidth }))
  expect(local.cut, 'the name before the @ is shortened').toBe(true)
  expect(local.w, 'and keeps its first letters').toBeGreaterThan(10)
  // to the fraction of a pixel: a box narrower than its words by less than one pixel still draws an ellipsis
  const domain = await short.locator('.email-domain').evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    return r.getBoundingClientRect().width - el.getBoundingClientRect().width
  })
  expect(domain, 'the @ and domain are whole').toBeLessThanOrEqual(0.01)
  expect(lineCount(await lines(short.locator('.email-local')))).toBe(1)
  expect(lineCount(await lines(short.locator('.email-domain')))).toBe(1)
  // the chevron is drawn whole inside the window and the row
  const chevron = await row.locator('[data-icon="chevron-right"]').evaluate((el) => {
    const c = el.getBoundingClientRect()
    const r = el.closest('button')!.getBoundingClientRect()
    return { right: c.right, width: c.width, row: r.right, page: document.documentElement.clientWidth }
  })
  expect(chevron.width).toBeGreaterThan(0)
  expect(chevron.right).toBeLessThanOrEqual(chevron.row + 0.5)
  expect(chevron.right).toBeLessThanOrEqual(chevron.page)
}

test.describe('a narrow phone at the Larger text size', () => {
  test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')

  test('BE-NARROW-01 release check of 0.7.2: a long address shortens in the middle on the Settings row and the Menu, chevron in place, and breaks only after the @ or before a dot on Account; screen readers have it whole [REQ-07]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const email = `interesting.rocks.release.check.${Date.now()}@example.test`
    await controlNetwork(context)
    await page.setViewportSize(NARROW)
    await startOnMap(page)
    await signInAs(page, browser, email)
    await largerText(page)

    // Settings: the Account row
    const row = testid(page, 'settings-row-account')
    await row.scrollIntoViewIfNeeded()
    await shortInTheMiddle(row, email)
    await fits(row)
    await expect(page.getByRole('button', { name: new RegExp(email.replace(/\./g, '\\.')) })).toBeVisible()
    await shootBoth(page, '1-settings-account-row')

    // the Menu's account row
    await toMap(page)
    await testid(page, 'map-menu').click()
    const menuRow = testid(page, 'menu-account')
    await shortInTheMiddle(menuRow, email)
    await fits(menuRow)
    await expect(page.getByRole('button', { name: new RegExp(email.replace(/\./g, '\\.')) })).toBeVisible()
    await shootBoth(page, '2-menu-account')
    await closeSheet(page)

    // Account: whole, broken only between its pieces
    await nav(page, '/account')
    const said = testid(page, 'account-email')
    await expect(said).toHaveText(`Signed in as ${email}`)
    await fits(said)
    const pieces = said.locator('.email-piece')
    expect(await pieces.count()).toBeGreaterThan(3)
    for (const p of await pieces.all()) {
      const l = await lines(p)
      expect([await p.textContent(), lineCount(l)]).toEqual([await p.textContent(), 1])
    }
    expect(lineCount(await lines(said)), 'the address does go over two lines at this width').toBeGreaterThan(1)
    await shootBoth(page, '3-account')
  })

  test('BE-NARROW-02 release check of 0.7.2: Log a visit\'s "The pin is wrong and I can show where it should be" leaves no word alone on its last line and its buttons stand clear below it; the pick bar\'s buttons are one line each and say nothing of a distance on the pin itself [REQ-08][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: WOOKEY.lat - 15 / 111_195, longitude: WOOKEY.lon, accuracy: 5 })
    await page.setViewportSize(NARROW)
    await startOnMap(page)
    await signInAs(page, browser, `narrowlog${Date.now()}@example.test`)
    await largerText(page)
    await toMap(page)
    await testid(page, 'map-locate').click()
    await openCardFromList(page, { search: 'wookey', id: WOOKEY.id })
    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-outcome-found').check()
    await testid(page, 'log-position-fixed').check()
    await expect(testid(page, 'log-position-mine')).toHaveText(/±5/)

    const label = page.locator('label', { has: testid(page, 'log-position-fixed') })
    // at 360 px and up to the emulator's 412 px, where the release check saw "be" alone
    const lone: string[] = []
    const tight: string[] = []
    for (const { width, scale } of SIZES) {
      await sizeTo(page, width, scale)
      const words = (await lines(label)).words
      const last = Math.max(...words.flatMap((w) => w.tops))
      const onLast = words.filter((w) => w.tops.includes(last)).map((w) => w.word)
      if (onLast.length < 2 && words.length > 1) lone.push(`${width} px ×${scale}: "${onLast.join(' ')}" alone`)
      const gap = await page.evaluate(() => {
        const radio = document.querySelector('[data-testid="log-position-fixed"]')!.closest('label')!.getBoundingClientRect()
        const btn = document.querySelector('[data-testid="log-position-mine"]')!.getBoundingClientRect()
        return btn.top - radio.bottom
      })
      if (gap < 6) tight.push(`${width} px ×${scale}: ${gap} px`)
      await oneLineEach([testid(page, 'log-position-mine'), testid(page, 'log-position-pick')])
    }
    expect(lone, 'a word alone on the last line').toEqual([])
    expect(tight, 'less than 6 px between the words and the buttons').toEqual([])
    await sizeTo(page, NARROW.width, LARGER)
    await testid(page, 'log-position-fixed').scrollIntoViewIfNeeded()
    await shootBoth(page, '4-log-position')

    await testid(page, 'log-position-pick').click()
    await expect(testid(page, 'layer-pick')).toBeVisible()
    await expect(testid(page, 'pick-warning')).toBeVisible()
    await expect(testid(page, 'pick-moved'), 'on the pin itself no distance is shown').toHaveCount(0)
    await pickBarAtEveryWidth(page)
    await shootBoth(page, '5-log-pick')
  })

  test('BE-NARROW-03 release check of 0.7.2: Add a place\'s pick bar keeps each button on one line, and "Already on the map nearby" keeps a distance\'s number and unit together [REQ-23][REQ-06]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: WOOKEY.lat + 0.0003, longitude: WOOKEY.lon, accuracy: 5 })
    await page.setViewportSize(NARROW)
    await startOnMap(page)
    await signInAs(page, browser, `narrowadd${Date.now()}@example.test`)
    await largerText(page)
    await toMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-add_place').click()
    await testid(page, 'place-agree-yes').click()
    await expect(testid(page, 'layer-pick')).toHaveAttribute('data-mode', 'new')
    await expect(testid(page, 'pick-mine')).toBeEnabled({ timeout: 15_000 })
    await expect(testid(page, 'pick-mine')).toHaveText(/±5/)
    await apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, 17), { lat: WOOKEY.lat + 0.0003, lon: WOOKEY.lon })
    await pickBarAtEveryWidth(page)
    await shootBoth(page, '6-add-pick')

    await testid(page, 'pick-use').click()
    await expect(testid(page, 'layer-propose')).toBeVisible()
    const near = testid(page, `propose-near-${WOOKEY.id}`)
    await expect(near).toContainText(WOOKEY.name)
    const text = (await near.locator('.near-text').textContent()) ?? ''
    expect(text).toMatch(/\d (yd|m)\b/)
    // the number and its unit are one word to the line breaker, drawn on one line
    const distance = (await lines(near.locator('.near-text'))).words.find((w) => /\d (yd|m)/.test(w.word))
    expect(distance?.tops.length).toBe(1)
    await near.scrollIntoViewIfNeeded()
    await shootBoth(page, '7-add-nearby')
  })
})
