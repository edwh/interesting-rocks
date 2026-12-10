// Photos from people, end to end in the browser against the real server with photos on (photos.md section 15, BE-PHOTO-01
// to 05; REQ-22). The person's side through the real screens: sign in by the server's own mail, agree, add a photo to a
// visit log with the browser's file chooser (the browser build's capture adapter is a file input), and see what became of
// it on the place card. The reviewer's side through the server's own review pages in a browser of their own (signed in by
// the review mail, Accept or Do not use on /review/photos). What anyone sees: the place's list (E33) as any registered
// phone asks for it, and the public files (E35) fetched signed out. The pictures are drawn at run time (support/photos.ts).
// Each test uses its own place, so one test's accepted photos never stand in another's list.
import { expect, test } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { clearHostRequests, control, hostRequests, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { codeIn, linkStartingWith, mailTo } from './support/mail'
import { closeSheet, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork, isLocal } from './support/net'
import type { TestImage, TestImages } from './support/photos'
import { jpegShape, makeTestImages, metadataMarkers, pixelAt, placePhotos, publicFile, publicUrl, registerDevice, words } from './support/photos'
import { serverRows } from './support/serverDb'

const MAIL_DIR = process.env.IR_MAIL_DIR ?? ''
const STATE_DIR = process.env.IR_STATE_DIR ?? ''
const REVIEWER = 'owner-e2e@example.test'
const origin = (): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}`
/** Engine retries shortened, so a photo whose answer was lost goes again within seconds (testing.md 4.5). */
const FAST = { keepDb: true, delays: { retryBaseMs: [500, 1000, 2000, 4000], syncEnqueueDebounceMs: 200 } }

let images: TestImages | null = null
async function pictures(browser: Browser): Promise<TestImages> {
  images ??= await makeTestImages(browser, fixturePlace('angel-of-the-north'))
  return images
}

// ---- the person ----

async function signInAs(page: Page, browser: Browser, email: string): Promise<void> {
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
    await p2.getByRole('button').click()
    await p2.waitForLoadState()
  } finally {
    await other.close()
  }
  await expect(testid(page, 'signin-done-title')).toBeVisible({ timeout: 20_000 })
  await testid(page, 'signin-done').click()
}

async function openCard(page: Page, search: string, id: string): Promise<void> {
  await nav(page, '/')
  if (await testid(page, 'layer-card').count()) await closeSheet(page)
  await expect(testid(page, 'layer-card')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
  await openCardFromList(page, { search, id })
}

/**
 * "Choose from phone" and the file chooser answered with the picture. The first time, the agreement comes first: the name
 * typed and "I agree" pressed, and only then does the chooser open.
 */
async function choosePhoto(page: Page, image: TestImage, agreeAs?: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await testid(page, 'log-photo-choose').click()
  if (agreeAs !== undefined) {
    await expect(testid(page, 'photo-agree')).toBeVisible()
    await testid(page, 'photo-agree-name').fill(agreeAs)
    await testid(page, 'photo-agree-yes').click()
  }
  await (await chooser).setFiles({ name: image.name, mimeType: image.mimeType, buffer: image.buffer })
}

/** Log a visit (found) at a place with these pictures chosen, then Save report. */
async function logVisitWithPhotos(page: Page, place: { search: string; id: string }, pics: TestImage[], agreeAs?: string): Promise<void> {
  await openCard(page, place.search, place.id)
  await testid(page, 'card-log').click()
  await expect(testid(page, 'log-form')).toBeVisible()
  await testid(page, 'log-outcome-found').check()
  await expect(testid(page, 'log-row-photos')).toBeVisible()
  for (const [i, pic] of pics.entries()) {
    await choosePhoto(page, pic, i === 0 ? agreeAs : undefined)
    await expect(testid(page, 'log-photo')).toHaveCount(i + 1, { timeout: 15_000 })
  }
  await testid(page, 'log-send').click()
  await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
}

/** The person's own photos on the card of a place: [state word, explanation] in the card's order. */
async function ownPhotosOnCard(page: Page): Promise<string[][]> {
  return page
    .locator('[data-testid="own-photos"] [data-testid^="own-photo-"][data-shown]')
    .evaluateAll((els) =>
      els.map((e) => [e.querySelector('[data-testid="own-photo-state"]')?.textContent?.trim() ?? '', e.querySelector('[data-testid="own-photo-explain"]')?.textContent?.trim() ?? '']),
    )
}

/** What the server holds of an account's photos, oldest first: key, state, reason, credit, licence, place. */
interface PhotoRow {
  key: string
  state: string
  reason: string
  credit: string
  licence: string
  place: string
}
function photosOf(email: string): PhotoRow[] {
  return serverRows(
    `SELECT p.key, p.state, COALESCE(p.reason, ''), p.credit, p.licence, p.place_id FROM photos p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}' ORDER BY p.seq`,
  ).map((line) => {
    const [key, state, reason, credit, licence, place] = line.split('|')
    return { key: key!, state: state!, reason: reason!, credit: credit!, licence: licence!, place: place! }
  })
}
const statesOf = (email: string): string[] => photosOf(email).map((p) => p.state)

// ---- the reviewer, on the server's own pages in a browser of their own ----

async function reviewerSignsIn(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: origin() })
  const page = await context.newPage()
  await page.goto('/review/signin')
  const before = mailTo(MAIL_DIR, REVIEWER).length
  await page.locator('input[name="email"]').fill(REVIEWER)
  await page.locator('form[action="/review/signin"] button[type="submit"]').click()
  await expect.poll(() => mailTo(MAIL_DIR, REVIEWER).length, { message: 'the review sign-in mail' }).toBe(before + 1)
  await page.goto(linkStartingWith(mailTo(MAIL_DIR, REVIEWER)[before]!, origin()))
  await page.locator('form[action="/review/session"] button[type="submit"]').click()
  await page.waitForURL(/\/review(\?|$)/)
  return { context, page }
}

/** On /review/photos the reviewer finds the photo by its key (the form's hidden field) and decides; a reason first for Do not use. */
async function reviewPhoto(page: Page, key: string, decision: 'accept' | { reject: string }): Promise<void> {
  await page.goto('/review/photos')
  const form = page.locator(`form[action="/review/photos/decide"]:has(input[name="key"][value="${key}"])`).first()
  await expect(form, 'the photo is in the review queue').toBeVisible()
  if (decision === 'accept') {
    await form.locator('button[name="decision"][value="accept"]').click()
  } else {
    await form.locator('select[name="reason"]').selectOption(decision.reject)
    await form.locator('button[name="decision"][value="reject"]').click()
  }
  await page.waitForLoadState()
}

// ---- checks of what anyone can get ----

/** E33's items hold only what a stranger may know: no id, no position, no address. */
const PUBLIC_FIELDS = ['key', 'url', 'thumbUrl', 'w', 'h', 'credit', 'licence', 'takenDay', 'author']

async function expectCleanPublicCopy(url: string, size: { w: number; h: number }): Promise<Buffer> {
  const f = await publicFile(url)
  expect(f.status, `${url} is served`).toBe(200)
  expect(f.type).toBe('image/jpeg')
  const shape = jpegShape(f.body)
  expect(metadataMarkers(shape), 'no EXIF, XMP, IPTC or comment segment in the public copy').toEqual([])
  expect([shape.width, shape.height]).toEqual([size.w, size.h])
  expect(f.body.includes(Buffer.from('Exif')), 'no EXIF header anywhere in the file').toBe(false)
  expect(f.body.includes(Buffer.from('e2e comment')), 'the comment of the original is not in the file').toBe(false)
  return f.body
}

test.describe('photos from people, through the real server', () => {
  test.beforeEach(() => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
  })

  test('BE-PHOTO-01 sign in, agree, log a visit with two chosen photos, the reviewer accepts them on the review page; the author sees them shown and credited, the public copies are clean JPEGs, upright, and the place\'s list holds them with the credit and no position or id [REQ-22][REQ-13][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const pics = await pictures(browser)
    const email = `photographer${Date.now()}@example.test`
    const credit = 'Ada Rockwell'
    const place = { search: 'angel', id: 'angel-of-the-north' }
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    // The agreement before the first photo; a chosen photo whose file holds a position says it is sent with it.
    await logVisitWithPhotos(page, place, [pics.gps, pics.turned], credit)
    await expect.poll(() => statesOf(email), { message: 'both photos on the server, waiting to be checked', timeout: 30_000 }).toEqual(['pending', 'pending'])
    const rows = photosOf(email)
    expect(rows.map((r) => [r.credit, r.licence, r.place])).toEqual([
      [credit, 'CC-BY-SA-4.0', place.id],
      [credit, 'CC-BY-SA-4.0', place.id],
    ])
    // the GPS one carried its file's position to the server (the reviewer's; never public), the turned one none
    expect(serverRows(`SELECT COALESCE(pos_from, '-') FROM photos WHERE key IN ('${rows[0]!.key}', '${rows[1]!.key}') ORDER BY seq`)).toEqual(['file', '-'])

    // The author's card: both waiting to be checked.
    await openCard(page, place.search, place.id)
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 20_000 }).toEqual([
      [words('photo.state.pending'), words('photo.explain.pending')],
      [words('photo.state.pending'), words('photo.explain.pending')],
    ])
    // Nothing is public yet.
    const device = await registerDevice()
    expect(await placePhotos(device, place.id)).toEqual([])
    expect((await publicFile(publicUrl(rows[0]!.key, 'd'))).status).toBe(404)

    // The reviewer accepts both on the review page.
    const reviewer = await reviewerSignsIn(browser)
    try {
      for (const r of rows) await reviewPhoto(reviewer.page, r.key, 'accept')
    } finally {
      await reviewer.context.close()
    }
    expect(statesOf(email)).toEqual(['accepted', 'accepted'])

    // The author opens the app again later: shown on the place, credited.
    await reloadApp(page)
    await openCard(page, place.search, place.id)
    await expect
      .poll(() => ownPhotosOnCard(page), { timeout: 30_000 })
      .toEqual([
        [words('photo.state.accepted'), words('photo.explain.accepted', { name: credit })],
        [words('photo.state.accepted'), words('photo.explain.accepted', { name: credit })],
      ])

    // The place's list as any phone gets it: both, credited, licensed, and nothing else about the author.
    const listed = await placePhotos(device, place.id)
    expect(listed.map((p) => p.key).sort()).toEqual(rows.map((r) => r.key).sort())
    for (const p of listed) {
      expect(Object.keys(p).sort()).toEqual([...PUBLIC_FIELDS].sort())
      expect([p.credit, p.licence]).toEqual([credit, 'CC-BY-SA-4.0'])
      expect(p.url).toBe(publicUrl(p.key, 'd'))
      expect(p.thumbUrl).toBe(publicUrl(p.key, 't'))
    }
    const text = JSON.stringify(listed)
    expect(text).not.toContain(email)
    expect(text).not.toMatch(/"(lat|lon|pos|id|accuracyM)"/)

    // The public copies: JPEGs with no metadata at all, display and thumb at their sizes. The turned one is upright, with
    // the red square of the original's top-left corner now at the top-right.
    const gps = listed.find((p) => p.key === rows[0]!.key)!
    const turned = listed.find((p) => p.key === rows[1]!.key)!
    expect([gps.w, gps.h, turned.w, turned.h]).toEqual([1200, 900, 900, 1200])
    await expectCleanPublicCopy(gps.url, { w: 1200, h: 900 })
    await expectCleanPublicCopy(gps.thumbUrl, { w: 480, h: 360 })
    const upright = await expectCleanPublicCopy(turned.url, { w: 900, h: 1200 })
    await expectCleanPublicCopy(turned.thumbUrl, { w: 360, h: 480 })
    const [r1, g1, b1] = await pixelAt(page, upright, 900 - 40, 40)
    expect(r1 > 200 && g1 < 70 && b1 < 70, `the top-right corner is red (${r1}, ${g1}, ${b1})`).toBe(true)
    const [r2, g2, b2] = await pixelAt(page, upright, 40, 40)
    expect(r2 > 200 && g2 < 70 && b2 < 70, `the top-left corner is not red (${r2}, ${g2}, ${b2})`).toBe(false)
    // PHASE 2: a second browser context, another person, sees both on the card, credited "Photo: Ada Rockwell, CC BY-SA 4.0,
    // via Interesting Rocks".
  })

  test('BE-PHOTO-02 offline, a visit log with a photo is queued on the phone; back online the report and then the photo are sent, and an answer lost after the server stored the photo leaves one photo on the server, not two [REQ-22][REQ-05][REQ-08]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const pics = await pictures(browser)
    const email = `offlinephotos${Date.now()}@example.test`
    const place = { search: 'otter hole', id: 'wd-q7109388' }
    const net = await controlNetwork(context)
    // No signal for the server's sending paths (sign-in still works before it): the browser says offline as well.
    const block = { on: false }
    await context.route(
      (url) => isLocal(url) && /^\/v1\/(reports|photos|sync)/.test(url.pathname),
      (route) => (block.on ? route.abort('internetdisconnected') : route.continue()),
    )
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    block.on = true
    await net.off(page)
    await clearHostRequests(page)
    await logVisitWithPhotos(page, place, [pics.gps], 'Otter Watcher')
    await openCard(page, place.search, place.id)
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 15_000 }).toEqual([[words('photo.state.waiting'), words('photo.explain.waiting')]])
    await nav(page, '/reports')
    await expect(page.locator('[data-testid^="report-"][data-status]')).toHaveCount(1)
    await expect(page.locator('[data-testid^="report-"][data-status] [data-testid="own-photo-state"]')).toHaveText(words('photo.state.waiting'))
    expect(statesOf(email)).toEqual([])
    expect((await hostRequests(page)).filter((r) => r.path.startsWith('/v1/photos') || r.path.startsWith('/v1/reports'))).toEqual([])

    // Back online, with the first answer to the upload lost after the server has stored the photo.
    await control(page, 'proxy', { mode: 'drop-once', path: '/v1/photos' })
    block.on = false
    await net.on(page)
    const uploads = async (): Promise<number> => (await hostRequests(page)).filter((r) => r.method === 'POST' && r.path === '/v1/photos').length
    await expect.poll(uploads, { message: 'the upload sent again after its lost answer', timeout: 30_000 }).toBe(2)
    await expect
      .poll(() => serverRows(`SELECT r.outcome FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}'`), { timeout: 20_000 })
      .toEqual(['found'])
    expect(statesOf(email)).toEqual(['pending'])
    // the report went before its photo
    const order = (await hostRequests(page)).filter((r) => r.method === 'POST' && /^\/v1\/(reports|photos)$/.test(r.path)).map((r) => r.path)
    expect(order[0]).toBe('/v1/reports')
    await openCard(page, place.search, place.id)
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 20_000 }).toEqual([[words('photo.state.pending'), words('photo.explain.pending')]])

    // Sent once: another run of the engine sends nothing more.
    await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { sync?: { trigger(r: string): Promise<void> } } } }).__IR_TEST__.api.sync?.trigger('test'))
    await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { idle(): Promise<void> } } }).__IR_TEST__.api.idle())
    expect(await uploads()).toBe(2)
    expect(statesOf(email)).toEqual(['pending'])
  })

  test('BE-PHOTO-03 a picture too small is refused on the phone; a PNG is made a JPEG and sent; the reviewer does not use it: the author sees the reason and that only they can see it, its public address answers 404 and the place\'s list does not hold it [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const pics = await pictures(browser)
    const email = `notused${Date.now()}@example.test`
    const place = { search: 'stump cross', id: 'wd-q7628655' }
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    await openCard(page, place.search, place.id)
    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-outcome-found').check()
    // Under 400 px: said, and nothing added.
    await choosePhoto(page, pics.small, 'Cave Person')
    await expect(page.locator('.toast-text')).toHaveText(words('photo.too_small'))
    await expect(testid(page, 'log-photo')).toHaveCount(0)
    // A PNG: drawn through the canvas into a JPEG, with no position to send.
    await choosePhoto(page, pics.png)
    await expect(testid(page, 'log-photo')).toHaveCount(1, { timeout: 15_000 })
    await expect(testid(page, 'log-photo-pos')).toHaveText(words('photo.pos.none'))
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => statesOf(email), { timeout: 30_000 }).toEqual(['pending'])
    const key = photosOf(email)[0]!.key

    const reviewer = await reviewerSignsIn(browser)
    try {
      await reviewPhoto(reviewer.page, key, { reject: 'other_place' })
    } finally {
      await reviewer.context.close()
    }
    expect(photosOf(email).map((r) => [r.state, r.reason])).toEqual([['rejected', 'other_place']])

    await reloadApp(page)
    await openCard(page, place.search, place.id)
    await expect
      .poll(() => ownPhotosOnCard(page), { timeout: 30_000 })
      .toEqual([[words('photo.state.rejected'), words('photo.explain.rejected', { reason: words('photo.reason.other_place') })]])

    // Nobody else can get it.
    expect((await publicFile(publicUrl(key, 'd'))).status).toBe(404)
    expect((await publicFile(publicUrl(key, 't'))).status).toBe(404)
    expect(await placePhotos(await registerDevice(), place.id)).toEqual([])
    // PHASE 2: another browser context opens the place's card and never sees it.
  })

  test('BE-PHOTO-05 the account deleted in the app: its accepted photo\'s public address answers 404, the place\'s list is empty and the server holds no photo of it [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const pics = await pictures(browser)
    const email = `leaving${Date.now()}@example.test`
    const place = { search: 'cerne', id: 'wd-q1055469' }
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await logVisitWithPhotos(page, place, [pics.gps], 'Giant Fan')
    await expect.poll(() => statesOf(email), { timeout: 30_000 }).toEqual(['pending'])
    const key = photosOf(email)[0]!.key
    const reviewer = await reviewerSignsIn(browser)
    try {
      await reviewPhoto(reviewer.page, key, 'accept')
    } finally {
      await reviewer.context.close()
    }
    const device = await registerDevice()
    expect((await placePhotos(device, place.id)).map((p) => p.key)).toEqual([key])
    expect((await publicFile(publicUrl(key, 'd'))).status).toBe(200)

    // Delete my account, with the code the server mails.
    await nav(page, '/account')
    await testid(page, 'account-delete').click()
    await expect(testid(page, 'delete')).toBeVisible()
    const before = mailTo(MAIL_DIR, email).length
    await testid(page, 'delete-send').click()
    await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: 'the deletion code mail' }).toBe(before + 1)
    await testid(page, 'delete-code').fill(codeIn(mailTo(MAIL_DIR, email)[before]!))
    await testid(page, 'delete-confirm').click()
    await testid(page, 'dialog-confirm').click()
    await expect(page.locator('.toast-text')).toHaveText(words('delete.done'), { timeout: 20_000 })

    expect(serverRows(`SELECT COUNT(*) FROM photos WHERE key = '${key}'`)).toEqual(['0'])
    expect((await publicFile(publicUrl(key, 'd'))).status).toBe(404)
    expect((await publicFile(publicUrl(key, 't'))).status).toBe(404)
    expect(await placePhotos(device, place.id)).toEqual([])
    // PHASE 2: another browser context that saw the photo on the card no longer sees it.
  })
})
