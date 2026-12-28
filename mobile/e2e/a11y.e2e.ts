import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { TokenFile } from '../../core/src/a11y'
import { collectControls, collectText, contrastViolations, controlViolations, horizontalOverflow, pageTokenRatios, setLook, textAt200 } from './support/a11y'
import type { Look } from './support/a11y'
import { apiWith, nav, startApp, testid } from './support/harness'
import { closeSheet, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'

// Accessibility checks of our own (testing.md section 7, ux.md section B): on the map, the Filters sheet, the place
// card and Settings, at 360 by 740 and again at 200 per cent text, every control has a name and a target of at least
// 48 px, the text has the contrast the tokens promise, and nothing scrolls sideways [REQ-03].

const tokens = JSON.parse(readFileSync(join(__dirname, '..', 'app', 'assets', 'tokens.json'), 'utf8')) as TokenFile & { overImages: Array<{ element: string; reason: string }> }
const reviewed = tokens.overImages.map((o) => o.element)

test.use({ viewport: { width: 360, height: 740 } })

/** Names, targets and contrast of what is on screen now. */
async function audit(page: Page, label: string): Promise<void> {
  const controls = await collectControls(page)
  expect(controls.length, `${label}: controls found`).toBeGreaterThan(2)
  const bad = controlViolations(controls)
  expect(bad.map((v) => `${v.where}: ${v.detail}`), `${label}: controls without a name or under 48 px`).toEqual([])
  const faint = contrastViolations(await collectText(page), reviewed)
  expect(faint.map((f) => `${f.where} "${f.text}" ${f.ratio} < ${f.needs}`), `${label}: faint text`).toEqual([])
}

/** The button a person needs on this screen can be scrolled into the window. */
async function reachable(page: Page, id: string): Promise<void> {
  const el = testid(page, id)
  await el.scrollIntoViewIfNeeded()
  const box = (await el.boundingBox()) as { x: number; y: number; width: number; height: number }
  const view = page.viewportSize() as { width: number; height: number }
  expect(box.x, `${id} left`).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, `${id} right`).toBeLessThanOrEqual(view.width + 0.5)
  expect(box.y, `${id} top`).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, `${id} bottom`).toBeLessThanOrEqual(view.height + 0.5)
}

async function noSideways(page: Page, label: string): Promise<void> {
  const { scrollWidth, innerWidth } = await horizontalOverflow(page)
  expect(scrollWidth, `${label} scrolls sideways`).toBeLessThanOrEqual(innerWidth)
}

for (const big of [false, true]) {
  const size = big ? 'at 200 per cent text' : 'at the normal text size'
  test.describe(`accessibility ${size}`, () => {
    test(`BE-A11Y-01 the map, the Filters sheet, the place card and Settings: every control has a name and a 48 px target, no text is too faint, nothing scrolls sideways, ${size} [REQ-03]`, async ({ page, context }) => {
      await controlNetwork(context)
      await startOnMap(page)
      if (big) await textAt200(page)

      await audit(page, 'the map')
      await noSideways(page, 'the map')
      await reachable(page, 'map-list')
      await reachable(page, 'map-filters')

      await testid(page, 'map-filters').click()
      await expect(testid(page, 'layer-filters')).toBeVisible()
      await audit(page, 'the Filters sheet')
      await noSideways(page, 'the Filters sheet')
      await reachable(page, 'filters-done')
      await closeSheet(page)

      await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
      await audit(page, 'the place card')
      await noSideways(page, 'the place card')
      await reachable(page, 'card-visit-mark')
      await closeSheet(page)

      await testid(page, 'map-menu').click()
      await testid(page, 'menu-settings').click()
      await expect(testid(page, 'settings')).toBeVisible()
      await audit(page, 'Settings')
      await noSideways(page, 'Settings')
      await reachable(page, 'settings-row-about')
    })

    test(`BE-A11Y-02 the list, Which way?, the photo viewer, Your places and the credits pass the same checks, ${size} [REQ-03][REQ-06]`, async ({ page, context }) => {
      await controlNetwork(context)
      await context.grantPermissions(['geolocation'])
      await context.setGeolocation({ latitude: 54.9051, longitude: -1.58952, accuracy: 15 })
      await startOnMap(page)
      if (big) await textAt200(page)

      await testid(page, 'map-list').click()
      await expect(testid(page, 'list-content')).toBeVisible()
      await audit(page, 'the list')
      await noSideways(page, 'the list')
      await closeSheet(page)

      await testid(page, 'map-locate').click()
      await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
      await testid(page, 'card-directions').click()
      await testid(page, 'dialog-third').click()
      await expect(testid(page, 'way-distance')).toBeVisible()
      await audit(page, 'Which way?')
      await noSideways(page, 'Which way?')
      await reachable(page, 'way-directions')
      await testid(page, 'layer-back').click()

      await testid(page, 'card-photo').click()
      await expect(testid(page, 'viewer-photo')).toBeVisible()
      await audit(page, 'the photo viewer')
      await noSideways(page, 'the photo viewer')
      await testid(page, 'viewer-close').click()
      await closeSheet(page)

      for (const [path, id] of [['/places', 'page-places'], ['/settings/credits', 'credits'], ['/settings/about', 'about'], ['/settings/data', 'data-page']] as const) {
        await nav(page, path)
        await expect(testid(page, id)).toBeVisible()
        await audit(page, path)
        await noSideways(page, path)
      }
    })
  })
}

test.describe('the Milestone Society\'s credit', () => {
  test('BE-A11Y-10 on the card of its record and in Credits it passes the same checks in every look and at 200 per cent text, its logo on white throughout [REQ-13][REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    const check = async (label: string, over: () => Promise<void>) => {
      for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
        await setLook(page, look)
        await over()
        await audit(page, `${label}, ${look}`)
        const ground = await testid(page, 'society-credit').locator('.logo').evaluate((el) => getComputedStyle(el).backgroundColor)
        expect(ground, `the logo's ground, ${look}`).toBe('rgb(255, 255, 255)')
        const wide = await testid(page, 'society-credit').locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth)
        expect(wide, 'the logo is drawn').toBeGreaterThan(0)
      }
      await noSideways(page, label)
    }
    await apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), 'interestingrocks://place/mss-zz_test01')
    const credit = () => testid(page, 'society-credit').scrollIntoViewIfNeeded()
    await expect(testid(page, 'society-credit')).toBeVisible()
    await check('the card', credit)
    await textAt200(page)
    await check('the card at 200 per cent text', credit)
    await reachable(page, 'card-more')
    await closeSheet(page)
    await nav(page, '/settings/credits')
    await expect(testid(page, 'credits-society')).toBeVisible()
    await check('Credits at 200 per cent text', credit)
  })
})

test.describe('the colours of the page', () => {
  for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
    test(`BE-A11Y-03 in the ${look} look the colours the page itself carries meet every pair of tokens.json [REQ-03]`, async ({ page }) => {
      await startOnMap(page)
      await setLook(page, look)
      const ratios = await pageTokenRatios(page, tokens.pairs)
      expect(ratios.length).toBe(tokens.pairs.length)
      const bad = ratios.filter((r) => r.ratio < r.min).map((r) => `${r.fg} on ${r.bg} (${r.use}) is ${r.ratio.toFixed(2)}, needs ${r.min}`)
      expect(bad).toEqual([])
    })
  }
})

test.describe('the list at large text', () => {
  test('BE-A11Y-04 at 200 per cent text the rows of the list can still be reached and opened on a small screen [REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await textAt200(page)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('angel')
    const row = testid(page, 'place-row-angel-of-the-north')
    await expect(row).toBeAttached()
    // Some of the sheet's own height is left for the rows, whatever the text size.
    const scroller = testid(page, 'list-scroller')
    await scroller.scrollIntoViewIfNeeded()
    const box = (await scroller.boundingBox()) as { height: number }
    expect(box.height, 'the height left for the rows').toBeGreaterThanOrEqual(150)
    await row.click()
    await expect(testid(page, 'layer-card')).toBeVisible()
  })

  test('BE-A11Y-05 the search box has one clear button, ours: the browser\'s own is not drawn as well [REQ-03]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('angel')
    await expect(testid(page, 'search-clear')).toBeVisible()
    // getComputedStyle does not report the browser's own inner parts, so the page's style rules are read instead.
    const hidden = await page.evaluate(() =>
      Array.from(document.styleSheets).some((sheet) =>
        Array.from(sheet.cssRules).some((rule) => rule instanceof CSSStyleRule && rule.selectorText.includes('::-webkit-search-cancel-button') && rule.style.display === 'none'),
      ),
    )
    expect(hidden).toBe(true)
  })
})

test.describe('the text in every look', () => {
  for (const look of ['dark', 'light-strong', 'dark-strong'] as Look[]) {
    test(`BE-A11Y-06 in the ${look} look the text on the map, the Filters sheet, the place card and Settings is not too faint [REQ-03]`, async ({ page, context }) => {
      await controlNetwork(context)
      await startOnMap(page)
      await setLook(page, look)
      const faint = async (label: string): Promise<void> => {
        const bad = contrastViolations(await collectText(page), reviewed)
        expect(bad.map((f) => `${f.where} "${f.text}" ${f.ratio} < ${f.needs}`), `${label} in the ${look} look`).toEqual([])
      }
      await faint('the map')
      await testid(page, 'map-filters').click()
      await expect(testid(page, 'layer-filters')).toBeVisible()
      await faint('the Filters sheet')
      await closeSheet(page)
      await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
      await faint('the place card')
      await closeSheet(page)
      await nav(page, '/settings')
      await expect(testid(page, 'settings')).toBeVisible()
      await faint('Settings')
    })
  }
})

test.describe('the Update screen and the newer-version line', () => {
  const answer = (o: { upgrade: boolean; recommend: boolean }) => ({ ...o, min: o.upgrade ? '99.0.0' : null, recommended: '99.0.0' })

  test('BE-A11Y-07 the Update screen offers one control, Update, named and 48 px, and its words are clear in every look and at 200 per cent text [REQ-26][REQ-03]', async ({ page }) => {
    await page.route('**/v1/app-version', (r) => r.fulfill({ json: answer({ upgrade: true, recommend: false }) }))
    await startApp(page)
    await expect(testid(page, 'update-screen')).toBeVisible()
    for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
      await setLook(page, look)
      const controls = await collectControls(page)
      // the app under the screen is inert: Update is the only thing a person can reach
      expect(controls.map((c) => c.where), `the controls in the ${look} look`).toEqual(['update-button'])
      expect(controlViolations(controls).map((v) => `${v.where}: ${v.detail}`), `the ${look} look`).toEqual([])
      const faint = contrastViolations(await collectText(page), reviewed)
      expect(faint.map((f) => `${f.where} "${f.text}" ${f.ratio} < ${f.needs}`), `faint text in the ${look} look`).toEqual([])
    }
    await textAt200(page)
    await noSideways(page, 'the Update screen')
    await reachable(page, 'update-button')
  })

  test('BE-A11Y-08 the line saying a newer version is available, with Update and Close, passes the same checks in every look [REQ-26][REQ-03]', async ({ page }) => {
    await page.route('**/v1/app-version', (r) => r.fulfill({ json: answer({ upgrade: false, recommend: true }) }))
    await startOnMap(page)
    await expect(testid(page, 'banner-update')).toBeVisible()
    for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
      await setLook(page, look)
      await audit(page, `the map with the line, ${look}`)
    }
    await reachable(page, 'banner-update-open')
    await reachable(page, 'banner-update-close')
  })

  test('BE-A11Y-09 "New on the map" with a long list passes the same checks in every look, covers no control, and at 200 per cent text scrolls with Close still in reach [REQ-05][REQ-03]', async ({ page }) => {
    const LONG = ['landart', 'prehistoric', 'follies', 'milestones', 'caves', 'warmemorials', 'museums']
    await page.addInitScript((keys) => localStorage.setItem('CapacitorStorage.ir.layers.new', JSON.stringify(keys)), LONG)
    await startOnMap(page)
    const note = testid(page, 'banner-new-layers')
    await expect(note.locator('li')).toHaveCount(LONG.length)
    const clear = async (when: string) => {
      const a = (await note.boundingBox())!
      for (const id of ['map-menu', 'map-zoom-in', 'map-zoom-out', 'map-attribution', 'map-locate', 'map-filters', 'map-list']) {
        const b = (await testid(page, id).boundingBox())!
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
        expect(apart, `the note is clear of ${id} ${when}`).toBe(true)
      }
    }
    for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
      await setLook(page, look)
      await audit(page, `the map with the new layers, ${look}`)
    }
    await clear('at the normal text size')
    await reachable(page, 'banner-new-layers-close')
    await textAt200(page)
    await clear('at 200 per cent text')
    await reachable(page, 'banner-new-layers-close')
    await noSideways(page, 'the map with the new layers')
    // the end of the list can be reached, and Close stays in view when it is
    await note.locator('li').last().scrollIntoViewIfNeeded()
    await expect(note.locator('li').last()).toBeInViewport()
    await expect(testid(page, 'banner-new-layers-close')).toBeInViewport()
  })
})
