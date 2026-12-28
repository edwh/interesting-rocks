// What the owner asked for while out with the app, 28 December 2026 (decision I-71): a place's card opens by itself on reaching
// it, its buttons are in sight without scrolling, and a visit is shared with its words and the page of the visit, which leads
// with its photo, straight after the visit or later, and edited, with that page following.
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { aloneWell, installAlertsPage, installFakePlugin, northOf, offerNotNow } from './alerts-kit'
import { collectControls, collectText, contrastViolations, controlViolations, horizontalOverflow, setLook, textAt200 } from './support/a11y'
import type { Look } from './support/a11y'
import { fixturePlace } from './support/fixtures'
import { api, nav, startApp, testid, waitBeacon } from './support/harness'
import { closeSheet, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { MAIL_DIR, signInAs } from './support/people'
import { serverRows } from './support/serverDb'
import { makeTestImages, words } from './support/photos'

const setView = (page: Page, p: { lat: number; lon: number }, zoom: number) =>
  api(page, new Function('a', `return a.map.setView(${p.lat}, ${p.lon}, ${zoom})`) as (a: unknown) => Promise<void>)

/** The phone app, allowed everything, exploring with the map open. */
async function exploring(page: Page, context: BrowserContext, from: { lat: number; lon: number }): Promise<void> {
  await controlNetwork(context)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: from.lat, longitude: from.lon, accuracy: 8 })
  await installAlertsPage(context, { geo: 'granted' })
  await installFakePlugin(context, { perms: { notifications: 'granted', location: 'precise', locationServices: true } })
  await startApp(page)
  await testid(page, 'welcome-go').click()
  await waitBeacon(page, 'stage-b-done')
  await offerNotNow(page)
  await testid(page, 'map-start-exploring').click()
  await testid(page, 'offer-turn-on').click()
  await expect(testid(page, 'map-stop-exploring')).toBeVisible()
}

/** What the page gave the phone's share sheet, as the browser's own `navigator.share` got it. */
interface Shared {
  title?: string
  text?: string
  url?: string
  files?: { name: string; type: string; size: number }[]
}
async function catchShares(context: BrowserContext): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await context.addInitScript(() => {
    const list: unknown[] = []
    Object.defineProperty(window, '__shared', { value: list })
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (o: { files?: File[] }) => void list.push({ ...o, ...(o.files ? { files: o.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) } : {}) }),
    })
  })
}
const shared = (page: Page): Promise<Shared[]> => page.evaluate(() => (window as unknown as { __shared: Shared[] }).__shared)

/** The control is wholly inside the part of the card that shows, with the card as it opened. */
async function inSight(page: Page, id: string, label: string): Promise<void> {
  const body = (await page.locator('[data-testid=layer-card] .sheet-body').boundingBox())!
  const b = (await testid(page, id).boundingBox())!
  expect(await page.locator('[data-testid=layer-card] .sheet-body').evaluate((e) => e.scrollTop), `${label}: not scrolled`).toBe(0)
  expect(b.y, `${label}: ${id} top`).toBeGreaterThanOrEqual(body.y)
  expect(b.y + b.height, `${label}: ${id} bottom`).toBeLessThanOrEqual(body.y + body.height + 0.5)
}

test.describe('at a place', () => {
  test('BE-ARRIVE-01 walking up to a place while exploring opens its card with Mark as visited in sight; closed, it stays closed while the person is there; from 200 m away and back it opens again; with exploring stopped it does not [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await exploring(page, context, northOf(well, 400))
    await setView(page, well, 16)
    const card = testid(page, 'layer-card')
    const walk = async (north: number): Promise<void> => {
      const p = northOf(well, north)
      await context.setGeolocation({ latitude: p.lat, longitude: p.lon, accuracy: 8 })
      await page.waitForTimeout(350)
    }
    for (const north of [200, 100, 50]) await walk(north)
    await expect(card).toHaveCount(0)
    await walk(12)
    await expect(testid(page, `card-${well.id}`)).toBeVisible()
    await inSight(page, 'card-visit-mark', 'on arrival')
    // The pill leaves the strip of map above the card to the place's pin.
    await expect(testid(page, 'map-stop-exploring')).toBeHidden()

    await closeSheet(page)
    await expect(testid(page, 'map-stop-exploring')).toBeVisible()
    for (const north of [5, 15, 3]) await walk(north)
    await expect(card).toHaveCount(0)

    await walk(260)
    await setView(page, well, 16)
    await walk(8)
    await expect(testid(page, `card-${well.id}`)).toBeVisible()
    await closeSheet(page)

    await testid(page, 'map-stop-exploring').click()
    await expect(testid(page, 'map-start-exploring')).toBeVisible()
    await walk(260)
    await setView(page, well, 16)
    await walk(8)
    await expect(card).toHaveCount(0)
  })
})

test.describe('the card\'s buttons', () => {
  test('BE-CARD-08 on the smallest phone, with a photo, and again at 200 per cent text, Mark as visited is in sight when the card opens [REQ-09]', async ({ page, context }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await controlNetwork(context)
    await startOnMap(page)
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-photo')).toBeAttached()
    await inSight(page, 'card-visit-mark', 'normal text')
    await inSight(page, 'card-directions', 'normal text')
    await closeSheet(page)
    await textAt200(page)
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await inSight(page, 'card-visit-mark', '200 per cent text')
  })
})

test.describe('a visit and sharing it', () => {
  test('BE-SHARE-01 Mark as visited, a photo and a comment, then Share: the words and the address of the visit\'s own page, which anyone can open and which leads with the photo; edited later the page says what the visit says now; the photo left out, and the visit removed, the page follows [REQ-09][REQ-22]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '', 'the harness did not start the server')
    test.setTimeout(120_000)
    await catchShares(context)
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    const email = `sharer${Date.now()}@example.test`
    await signInAs(page, browser, email)
    await nav(page, '/')
    const place = { search: 'kelpies', id: 'kelpies' }
    await openCardFromList(page, place)
    await testid(page, 'card-visit-mark').click()
    await expect(testid(page, 'visit-first')).toBeVisible()

    const pics = await makeTestImages(browser, fixturePlace(place.id))
    const chooser = page.waitForEvent('filechooser')
    await testid(page, 'log-photo-choose').click()
    await testid(page, 'photo-agree-name').fill('Rock Walker')
    await testid(page, 'photo-agree-yes').click()
    await (await chooser).setFiles({ name: pics.gps.name, mimeType: pics.gps.mimeType, buffer: pics.gps.buffer })
    await expect(testid(page, 'log-photo')).toHaveCount(1, { timeout: 15_000 })
    const comment = 'Best at dusk, when they are lit.'
    await testid(page, 'comment-add-text').fill(comment)
    await testid(page, 'visit-next').click()
    await testid(page, 'comment-agree-yes').click()
    // The second step starts at its top and says what became of the first.
    await expect(testid(page, 'visit-comment-saved')).toBeInViewport()
    await testid(page, 'log-skip').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })

    // The note that the visit is saved has Share.
    await testid(page, 'snackbar-action').click()
    const box = testid(page, 'share-text')
    await expect(box).toHaveValue(/^Visited today: The Kelpies|^Visited today: Kelpies/)
    const all = await box.inputValue()
    expect(all).toContain(`\n\n${comment}\n\n`)
    expect(all).toContain('Grid reference NS ')
    expect(all).not.toContain('https://')
    await expect(testid(page, 'share-link')).toHaveText(words('share.link_both'))
    await expect(testid(page, 'share-photo')).toHaveAttribute('aria-pressed', 'true')
    // The whole text shows: the box does not scroll inside itself, and nothing lies over Share.
    expect(await box.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(2)
    await expect(testid(page, 'snackbar')).toHaveCount(0)
    // The photo is sent first if it has not gone yet, then the page is made: its address goes, and no picture.
    await testid(page, 'share-go').click()
    await expect(testid(page, 'layer-share')).toHaveCount(0, { timeout: 60_000 })
    const [first] = await shared(page)
    expect(first).toMatchObject({ text: all })
    expect(first!.files).toBeUndefined()
    const url = first!.url!
    expect(url).toMatch(/\/visit\/[A-Za-z0-9_-]{22}$/)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${all} ${url}`)

    // Anyone with the address sees the visit, before anything on it has been checked: the photo, the name, the comment.
    const guest = await (await browser.newContext()).newPage()
    await guest.goto(url)
    await expect(guest.locator('.lead')).toHaveText('Rock Walker visited')
    await expect(guest.locator('h1')).toHaveText(/Kelpies/)
    await expect(guest.locator('blockquote')).toHaveText(comment)
    await expect(guest.locator('.visit figure img')).toHaveJSProperty('complete', true)
    expect(await guest.locator('.visit figure img').evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(300)
    const preview = await guest.request.get((await guest.locator('meta[property="og:image"]').getAttribute('content'))!)
    expect([preview.status(), preview.headers()['content-type']]).toEqual([200, 'image/jpeg'])

    // Later, from the card: the visit edited, then shared again at the same address, which shows what it says now.
    await closeSheet(page)
    await openCardFromList(page, place)
    await testid(page, 'card-visit-edit').click()
    await expect(testid(page, 'comment-add-text')).toHaveValue(comment)
    await expect(testid(page, 'log-photo')).toHaveCount(1)
    await testid(page, 'comment-add-text').fill('Best at dusk, from the west side.')
    await testid(page, 'log-cond-fair').check()
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 30_000 })
    const mine = `(SELECT id FROM users WHERE email = '${email}')`
    await expect
      .poll(() => serverRows(`SELECT status, coalesce(condition, '') FROM reports WHERE user_id = ${mine} ORDER BY seq`), { timeout: 30_000 })
      .toEqual(['withdrawn|', 'active|fair'])
    await expect.poll(() => serverRows(`SELECT state, body FROM comments WHERE user_id = ${mine} ORDER BY seq`), { timeout: 30_000 }).toEqual(['removed|', 'pending|Best at dusk, from the west side.'])
    await guest.reload()
    await expect(guest.locator('blockquote')).toHaveText('Best at dusk, from the west side.')
    await expect(guest.locator('.state')).toHaveText('Condition: fair')

    // The photo left out: the same address, and the page without it.
    await closeSheet(page)
    await openCardFromList(page, place)
    await testid(page, 'card-visit-share').click()
    await testid(page, 'share-photo').click()
    await expect(testid(page, 'share-link')).toHaveText(words('share.link_comment'))
    await testid(page, 'share-go').click()
    await expect.poll(async () => (await shared(page)).length, { timeout: 30_000 }).toBe(2)
    expect((await shared(page))[1]!.url).toBe(url)
    await guest.reload()
    await expect(guest.locator('.visit figure')).toHaveCount(0)

    // The visit removed: its page goes with it.
    await closeSheet(page)
    await openCardFromList(page, place)
    await testid(page, 'card-visit-edit').click()
    await testid(page, 'card-visit-remove').click()
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await expect.poll(async () => (await guest.request.get(url)).status(), { message: 'the page of a visit that was removed', timeout: 30_000 }).toBe(404)
    await guest.context().close()
  })
})

test.describe('the new screens for everyone', () => {
  test.use({ viewport: { width: 360, height: 740 } })
  for (const big of [false, true]) {
    test(`BE-A11Y-11 the map with Start exploring, the visit's first step, the visited card, Edit my visit and Share your visit: every control has a name and a 48 px target, no text is too faint in any look, nothing scrolls sideways, ${big ? 'at 200 per cent text' : 'at the normal text size'} [REQ-03]`, async ({ page, context, browser }) => {
      test.skip(MAIL_DIR === '', 'the harness did not start the server')
      test.setTimeout(120_000)
      await controlNetwork(context)
      await installAlertsPage(context, { geo: 'granted' })
      await installFakePlugin(context)
      await startApp(page, { hooks: { keepDb: true } })
      await testid(page, 'welcome-go').click()
      await offerNotNow(page)
      if (big) await textAt200(page)
      const audit = async (label: string): Promise<void> => {
        for (const look of ['light', 'dark', 'light-strong', 'dark-strong'] as Look[]) {
          await setLook(page, look)
          expect(controlViolations(await collectControls(page)).map((v) => `${v.where}: ${v.detail}`), `${label}, ${look}`).toEqual([])
          expect(contrastViolations(await collectText(page), []).map((f) => `${f.where} "${f.text}" ${f.ratio} < ${f.needs}`), `${label}, ${look}`).toEqual([])
        }
        const { scrollWidth, innerWidth } = await horizontalOverflow(page)
        expect(scrollWidth, `${label} scrolls sideways`).toBeLessThanOrEqual(innerWidth)
        await setLook(page, 'light')
      }
      await expect(testid(page, 'map-start-exploring')).toBeVisible()
      await audit('the map')
      await signInAs(page, browser, `looker${big ? 'b' : 'a'}${Date.now()}@example.test`)
      await nav(page, '/')
      await openCardFromList(page, { search: 'teffont', id: 'wd-q26604807' })
      await testid(page, 'card-visit-mark').click()
      await expect(testid(page, 'comment-add-text')).toBeVisible()
      await audit('the visit\'s first step')
      await testid(page, 'visit-skip').click()
      await testid(page, 'log-skip').click()
      await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
      await expect(page.locator('.toast')).toHaveCount(0, { timeout: 20_000 })
      await expect(testid(page, 'card-visit-edit')).toBeVisible()
      await audit('the visited card')
      await testid(page, 'card-visit-edit').click()
      await expect(testid(page, 'visit-edit')).toBeVisible()
      await audit('Edit my visit')
      await testid(page, 'layer-back').click()
      await expect(testid(page, 'layer-log')).toHaveCount(0)
      await testid(page, 'card-visit-share').click()
      await expect(testid(page, 'share-text')).toBeVisible()
      await audit('Share your visit')
    })
  }
})
