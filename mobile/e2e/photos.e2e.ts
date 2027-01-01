// Photos from people, end to end in the browser against the real server with photos on (photos.md section 15, BE-PHOTO-01
// to 05; REQ-22). The person's side through the real screens: sign in by the server's own mail, agree, add a photo to a
// visit log with the browser's file chooser (the browser build's capture adapter is a file input), and see what became of
// it on the place card. The reviewer's side through the server's own review pages in a browser of their own (signed in by
// the review mail, Accept or Do not use on /review/photos). What anyone sees: the place's list (E33) as any registered
// phone asks for it, and the public files (E35) fetched signed out. The pictures are drawn at run time (support/photos.ts).
// Each test uses its own place, one no other browser test uses, so accepted photos (which stay for the rest of the run)
// never stand in another test's list or count.
import { expect, test } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { clearHostRequests, control, hostRequests, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { codeIn, linkStartingWith, mailTo } from './support/mail'
import { closeSheet, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork, isLocal } from './support/net'
import type { TestImage, TestImages } from './support/photos'
import { flagPhoto, jpegShape, makeTestImages, metadataMarkers, pixelAt, placePhotos, publicFile, publicUrl, registerDevice, signedInDevice, words } from './support/photos'
import { serverRows } from './support/serverDb'

const MAIL_DIR = process.env.IR_MAIL_DIR ?? ''
const STATE_DIR = process.env.IR_STATE_DIR ?? ''
const REVIEWER = 'owner-e2e@example.test'
const origin = (): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}`
/** Engine retries shortened, so a photo whose answer was lost goes again within seconds (testing.md 4.5). */
const FAST = { keepDb: true, delays: { retryBaseMs: [500, 1000, 2000, 4000], syncEnqueueDebounceMs: 200 } }

let images: TestImages | null = null
async function pictures(browser: Browser): Promise<TestImages> {
  images ??= await makeTestImages(browser, fixturePlace('wd-q1056493'))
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
    await p2.getByRole('textbox').fill(await testid(page, 'signin-code').innerText())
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
    await expectNoPlaceholder(page, 'the agreement')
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
  // the link signs in and goes on to the reviews by itself
  await page.waitForURL(/\/review(\?|$)/)
  return { context, page }
}

/**
 * On /review/photos (or /review/flags for Take it down) the reviewer finds the photo by its key (the form's hidden field)
 * and decides; a reason first for Do not use.
 */
async function reviewPhoto(page: Page, key: string, decision: 'accept' | 'take_down' | { reject: string }): Promise<void> {
  await page.goto(decision === 'take_down' ? '/review/flags' : '/review/photos')
  const form = page.locator(`form[action="/review/photos/decide"]:has(input[name="key"][value="${key}"])`).first()
  await expect(form, 'the photo is on the review page').toBeVisible()
  if (decision === 'accept' || decision === 'take_down') {
    await form.locator(`button[name="decision"][value="${decision}"]`).click()
  } else {
    await form.locator('select[name="reason"]').selectOption(decision.reject)
    await form.locator('button[name="decision"][value="reject"]').click()
  }
  await page.waitForLoadState()
}

// ---- another person's phone, signed out ----

const PHONE = { viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/London' }

/** A phone of someone else: a new install, never signed in, online. Close its context when done. */
async function anotherPhone(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: origin(), ...PHONE })
  await controlNetwork(ctx)
  const p = await ctx.newPage()
  await startOnMap(p, { hooks: FAST })
  return { context: ctx, page: p }
}

/** The number of slides in the card's carousel (0 with no photo block). */
async function slides(page: Page): Promise<number> {
  if ((await testid(page, 'card-photo-block').count()) === 0) return 0
  if ((await testid(page, 'card-photo-count').count()) === 0) return 1
  const m = /\/\s*(\d+)/.exec((await testid(page, 'card-photo-count').textContent()) ?? '')
  return m ? Number(m[1]) : 1
}

/** The keys of people's photos in the card's carousel, in its order (the data's own photos carry none); the carousel is walked once round. */
async function peopleKeysOnCard(page: Page): Promise<string[]> {
  const n = await slides(page)
  const keys: string[] = []
  for (let i = 0; i < n; i++) {
    const k = await testid(page, 'card-photo').getAttribute('data-photo-key')
    if (k) keys.push(k)
    if (n > 1) await testid(page, 'card-photo-next').click()
  }
  return keys
}

/** Moves the carousel to the person's photo with this key. */
async function goToKey(page: Page, key: string): Promise<void> {
  const n = await slides(page)
  for (let i = 0; i < n; i++) {
    if ((await testid(page, 'card-photo').getAttribute('data-photo-key')) === key) return
    await testid(page, 'card-photo-next').click()
  }
  throw new Error(`no slide holds the photo ${key}`)
}

/** The card has asked the server for the place's people's photos and had the answer (E33 through the host). */
async function placeAsked(page: Page, placeId: string, since: number): Promise<void> {
  await expect
    .poll(async () => (await hostRequests(page)).filter((r) => r.path === `/v1/places/${placeId}/photos` && r.status === 200).length, {
      message: `the card asked for the people's photos of ${placeId}`,
      timeout: 20_000,
    })
    .toBeGreaterThan(since)
}
const placeAskedCount = async (page: Page, placeId: string): Promise<number> =>
  (await hostRequests(page)).filter((r) => r.path === `/v1/places/${placeId}/photos` && r.status === 200).length

/** The credit line of a person's photo, as the card and the viewer write it. */
const creditOf = (name: string): string => words('card.credit', { artist: name, licence: 'CC BY-SA 4.0', host: words('card.host.app') })

/** No screen shows the owner's contact as a placeholder: the build was given it, as the release build is. */
async function expectNoPlaceholder(page: Page, where: string): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText)
  expect(text, `${where} shows the {contact} placeholder`).not.toContain('{contact}')
  expect(text, `${where} shows an owner placeholder`).not.toMatch(/\[OWNER_[A-Z_]+\]/)
}

// ---- checks of what anyone can get ----

/** E33's items hold only what a stranger may know: no id, no position, no address. */
// Not the day of the visit: the list gave it until review 4 (finding P3), though no app shows it and no sentence told people.
const PUBLIC_FIELDS = ['key', 'url', 'thumbUrl', 'w', 'h', 'credit', 'licence', 'author']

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
    // A place no other browser test counts the photos of: the server's database lasts the whole run, and accepted photos
    // stay on their place for every later test (the Angel's count in place.e2e.ts went from 3 to 5).
    const place = { search: 'uffington', id: 'wd-q1056493' }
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

    // The author's card: both shown on the place already, and not yet checked (decision I-92).
    await openCard(page, place.search, place.id)
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 20_000 }).toEqual([
      [words('photo.state.shown'), words('photo.explain.shown', { name: credit })],
      [words('photo.state.shown'), words('photo.explain.shown', { name: credit })],
    ])
    // Anyone can see them, before the reviewer has looked.
    const device = await registerDevice()
    expect((await placePhotos(device, place.id)).map((x) => x.credit)).toEqual([credit, credit])
    expect((await publicFile(publicUrl(rows[0]!.key, 'd'))).status).toBe(200)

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

    // Another person, on a phone of their own and never signed in, sees both on the card after the data's own, credited;
    // the viewer shows the credit and "Report this photo", which the data's own photos do not have.
    const other = await anotherPhone(browser)
    try {
      await openCard(other.page, place.search, place.id)
      await expect
        .poll(async () => (await peopleKeysOnCard(other.page)).sort(), { message: 'people\'s photos on another phone\'s card', timeout: 20_000 })
        .toEqual(rows.map((r) => r.key).sort())
      // after the place's own photos, in the one carousel with one counter
      expect(await slides(other.page)).toBe(fixturePlace(place.id).photos + rows.length)
      await goToKey(other.page, rows[0]!.key)
      await expect(testid(other.page, 'card-credit')).toHaveText(creditOf(credit))
      await testid(other.page, 'card-photo').click()
      await expect(testid(other.page, 'layer-viewer')).toBeVisible()
      await expect(testid(other.page, 'layer-viewer').getByTestId('card-credit')).toHaveText(creditOf(credit))
      await expect(testid(other.page, 'viewer-report')).toBeVisible()
      await expect(testid(other.page, 'viewer-photo')).toHaveAttribute('src', gps.url)
      await expectNoPlaceholder(other.page, 'the viewer')
      // the place's own photo (the first slide) has no report button
      await testid(other.page, 'viewer-close').click()
      await expect(testid(other.page, 'layer-viewer')).toHaveCount(0)
      while ((await testid(other.page, 'card-photo').getAttribute('data-photo-key')) !== null) await testid(other.page, 'card-photo-next').click()
      await testid(other.page, 'card-photo').click()
      await expect(testid(other.page, 'layer-viewer')).toBeVisible()
      await expect(testid(other.page, 'viewer-photo')).toBeVisible()
      await expect(testid(other.page, 'viewer-report')).toHaveCount(0)
    } finally {
      await other.context.close()
    }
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
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 20_000 }).toEqual([[words('photo.state.shown'), words('photo.explain.shown', { name: 'Otter Watcher' })]])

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

    // Another person's phone, before anyone has checked the photo: it is on the card (decision I-92); refused, it goes.
    const other = await anotherPhone(browser)
    try {
      let asked = await placeAskedCount(other.page, place.id)
      await openCard(other.page, place.search, place.id)
      await placeAsked(other.page, place.id, asked)
      await expect.poll(() => peopleKeysOnCard(other.page), { timeout: 20_000 }).toEqual([key])

      const reviewer = await reviewerSignsIn(browser)
      try {
        await reviewPhoto(reviewer.page, key, { reject: 'other_place' })
      } finally {
        await reviewer.context.close()
      }
      expect(photosOf(email).map((r) => [r.state, r.reason])).toEqual([['rejected', 'other_place']])

      // and once it is not used, opened again on a fresh start: still none
      await reloadApp(other.page)
      asked = await placeAskedCount(other.page, place.id)
      await openCard(other.page, place.search, place.id)
      await placeAsked(other.page, place.id, asked)
      expect(await peopleKeysOnCard(other.page)).toEqual([])
    } finally {
      await other.context.close()
    }

    await reloadApp(page)
    await openCard(page, place.search, place.id)
    await expect
      .poll(() => ownPhotosOnCard(page), { timeout: 30_000 })
      .toEqual([[words('photo.state.rejected'), words('photo.explain.rejected', { reason: words('photo.reason.other_place') })]])

    // Nobody else can get it.
    expect((await publicFile(publicUrl(key, 'd'))).status).toBe(404)
    expect((await publicFile(publicUrl(key, 't'))).status).toBe(404)
    expect(await placePhotos(await registerDevice(), place.id)).toEqual([])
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
    // Another person sees it on the card.
    const other = await anotherPhone(browser)
    await openCard(other.page, place.search, place.id)
    await expect.poll(() => peopleKeysOnCard(other.page), { timeout: 20_000 }).toEqual([key])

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

    // The other person opens the app again (a card keeps the list it was given for 10 minutes, photos.md 6.7): it is gone.
    try {
      await reloadApp(other.page)
      const asked = await placeAskedCount(other.page, place.id)
      await openCard(other.page, place.search, place.id)
      await placeAsked(other.page, place.id, asked)
      expect(await peopleKeysOnCard(other.page)).toEqual([])
    } finally {
      await other.context.close()
    }
  })

  test('BE-PHOTO-04 a signed-out phone reports a person\'s photo through "Report this photo" with the tick: both of that person\'s photos leave its card at once and after a restart, Settings says one person is hidden, "Show them again" brings back the other and not the reported one; reports from phones that are not signed in hide nothing, those of three accounts hide it from everybody; the reviewer takes it down from the reported photos; its files answer 404 and the author sees "Taken down after a report" [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(300_000)
    const pics = await pictures(browser)
    const email = `reported${Date.now()}@example.test`
    const place = { search: 'wookey', id: 'wd-q4274972' }
    const contact = process.env.IR_OWNER_CONTACT ?? ''
    expect(contact, 'the harness gave the build and the server a contact').toContain('@')
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await logVisitWithPhotos(page, place, [pics.gps, pics.turned], 'Pot Holer')
    await expect.poll(() => statesOf(email), { timeout: 30_000 }).toEqual(['pending', 'pending'])
    const [k1, k2] = photosOf(email).map((r) => r.key) as [string, string]
    const reviewer = await reviewerSignsIn(browser)
    try {
      await reviewPhoto(reviewer.page, k1, 'accept')
      await reviewPhoto(reviewer.page, k2, 'accept')

      // Someone else's phone, never signed in, reports the first with "Also hide photos by this person on this phone".
      const d1 = await anotherPhone(browser)
      try {
        const p = d1.page
        await openCard(p, place.search, place.id)
        await expect.poll(async () => (await peopleKeysOnCard(p)).sort(), { timeout: 20_000 }).toEqual([k1, k2].sort())
        await goToKey(p, k1)
        await testid(p, 'card-photo').click()
        await expect(testid(p, 'layer-viewer')).toBeVisible()
        await testid(p, 'viewer-report').click()
        await expect(testid(p, 'layer-flag')).toBeVisible()
        await expect(testid(p, 'flag-contact')).toHaveText(words('photo_flag.contact', { contact }))
        await expect(testid(p, 'flag-rules')).toHaveAttribute('href', `${origin()}/rules`)
        await expectNoPlaceholder(p, 'the report of a photo')
        await expect(testid(p, 'flag-send')).toBeDisabled()
        await testid(p, 'layer-flag').locator('input[type="radio"][value="offensive"]').check()
        await testid(p, 'flag-note').fill('Rude words painted on the rock.')
        await testid(p, 'flag-hide').locator('input[type="checkbox"]').check()
        await testid(p, 'flag-send').click()
        await expect(testid(p, 'layer-flag')).toHaveCount(0)
        await expect(p.locator('.toast-text')).toHaveText(words('photo_flag.sent'))
        await expect
          .poll(() => serverRows(`SELECT f.reason || ':' || f.state FROM photo_flags f JOIN photos ph ON ph.seq = f.photo_seq WHERE ph.key = '${k1}'`), { timeout: 15_000 })
          .toEqual(['offensive:open'])
        if (await testid(p, 'layer-viewer').count()) await testid(p, 'viewer-close').click()
        await expect(testid(p, 'layer-viewer')).toHaveCount(0)
        // gone from this phone's card at once, both of them (the place's own photo stays)
        await expect.poll(() => peopleKeysOnCard(p), { timeout: 10_000 }).toEqual([])
        expect(await slides(p)).toBe(fixturePlace(place.id).photos)
        // one report hides nothing for anybody else
        expect((await placePhotos(await registerDevice(), place.id)).map((x) => x.key).sort()).toEqual([k1, k2].sort())

        // Settings says so; and after a restart they are still gone.
        await nav(p, '/settings')
        await expect(testid(p, 'settings-row-hidden')).toContainText(words('settings.hidden_people_one'))
        await expectNoPlaceholder(p, 'Settings')
        await reloadApp(p)
        let asked = await placeAskedCount(p, place.id)
        await openCard(p, place.search, place.id)
        await placeAsked(p, place.id, asked)
        expect(await peopleKeysOnCard(p)).toEqual([])

        // "Show them again": the person's other photo comes back, the reported one does not.
        await nav(p, '/settings')
        await testid(p, 'settings-unhide').click()
        await expect(testid(p, 'settings-row-hidden')).toHaveCount(0)
        asked = await placeAskedCount(p, place.id)
        await openCard(p, place.search, place.id)
        await expect.poll(() => peopleKeysOnCard(p), { timeout: 20_000 }).toEqual([k2])

        // The rules, from About, name the contact.
        await nav(p, '/settings/about')
        await testid(p, 'about-rules').click()
        await expect(testid(p, 'rules')).toBeVisible()
        await expect(testid(p, 'rules')).toContainText(contact)
        await expectNoPlaceholder(p, 'the rules')
      } finally {
        await d1.context.close()
      }

      // Two more phones that are not signed in report it. Such reports reach the reviewer and hide nothing, however many
      // (decision I-58; review 4, S4: a phone that is not signed in is one request by anybody): it is still shown.
      for (const reason of ['offensive', 'private']) expect(await flagPhoto(await registerDevice(), k1, reason)).toBe(200)
      expect((await placePhotos(await registerDevice(), place.id)).map((x) => x.key).sort()).toEqual([k1, k2].sort())
      expect((await publicFile(publicUrl(k1, 'd'))).status).toBe(200)
      // Phones signed in to three different accounts report it: that hides it from everybody.
      const stamp = Date.now()
      for (const n of [1, 2, 3]) expect(await flagPhoto(await signedInDevice(`photoflag${n}-${stamp}@example.test`), k1, 'offensive')).toBe(200)
      expect((await placePhotos(await registerDevice(), place.id)).map((x) => x.key)).toEqual([k2])
      expect((await publicFile(publicUrl(k1, 'd'))).status).toBe(404)
      expect((await publicFile(publicUrl(k2, 'd'))).status).toBe(200)

      // The reviewer finds it under the reported photos and takes it down.
      await reviewPhoto(reviewer.page, k1, 'take_down')
    } finally {
      await reviewer.context.close()
    }
    expect(photosOf(email).map((r) => r.state)).toEqual(['taken_down', 'accepted'])
    expect(serverRows(`SELECT f.state FROM photo_flags f JOIN photos ph ON ph.seq = f.photo_seq WHERE ph.key = '${k1}' ORDER BY f.seq`)).toEqual(Array(6).fill('taken_down'))
    expect((await publicFile(publicUrl(k1, 'd'))).status).toBe(404)
    expect((await publicFile(publicUrl(k1, 't'))).status).toBe(404)
    expect((await placePhotos(await registerDevice(), place.id)).map((x) => x.key)).toEqual([k2])

    // The author, opening the app again, sees what became of it.
    await reloadApp(page)
    await openCard(page, place.search, place.id)
    await expect
      .poll(async () => (await ownPhotosOnCard(page)).map(([word]) => word).sort(), { timeout: 30_000 })
      .toEqual([words('photo.state.accepted'), words('photo.state.taken_down')].sort())
  })

  test('BE-PHOTO-06 a visit log with a photo kept for later ("Keep draft") and opened again after the app is restarted still has its photo, and sending it then works [REQ-22][REQ-08]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const pics = await pictures(browser)
    const email = `later${Date.now()}@example.test`
    const place = { search: 'jenny', id: 'wd-q26293905' }
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    await openCard(page, place.search, place.id)
    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-outcome-found').check()
    await choosePhoto(page, pics.gps, 'Lantern Lover')
    await expect(testid(page, 'log-photo')).toHaveCount(1, { timeout: 15_000 })
    // Back: "Keep this report for later?", Keep draft.
    await testid(page, 'layer-back').click()
    await expect(testid(page, 'dialog-confirm')).toHaveText(words('log.discard_keep'))
    await testid(page, 'dialog-confirm').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0)
    await expect(page.locator('.toast-text')).toHaveText(words('log.draft_kept'))
    expect(statesOf(email)).toEqual([])

    // The app is closed and started again; the visit log opens with its photo.
    await reloadApp(page)
    await openCard(page, place.search, place.id)
    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await expect(testid(page, 'log-outcome-found')).toBeChecked()
    await expect(testid(page, 'log-photo')).toHaveCount(1, { timeout: 15_000 })
    await expect(testid(page, 'log-photo-pos')).toHaveText(words('photo.pos.file'))
    await expect(testid(page, 'log-photo').locator('img')).toHaveJSProperty('complete', true)
    expect(await testid(page, 'log-photo').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)

    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => statesOf(email), { message: 'the kept photo on the server', timeout: 30_000 }).toEqual(['pending'])
    expect(serverRows(`SELECT r.outcome FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}'`)).toEqual(['found'])
    expect(serverRows(`SELECT COALESCE(p.pos_from, '-') FROM photos p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}'`)).toEqual(['file'])
    await openCard(page, place.search, place.id)
    await expect.poll(() => ownPhotosOnCard(page), { timeout: 20_000 }).toEqual([[words('photo.state.shown'), words('photo.explain.shown', { name: 'Lantern Lover' })]])
  })
})
