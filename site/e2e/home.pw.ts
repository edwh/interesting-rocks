import { type Browser, type Page, expect, test } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { LAYERS, PLACE_TOTAL, REPO, SITE, fmt, runScript, scriptCopy } from './helpers'

// The home page: its whole message is to get the app, and it says only what is true today (REQ-19).
test.describe('the home page', () => {
  test('has the calls to install: the Android beta by invitation, an email asking to join, and the iPhone app to follow', async ({ page }) => {
    await page.goto('/')
    const calls = page.getByTestId('install-calls').first()
    await expect(calls).toBeVisible()
    await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map, in beta testing on Android')
    const android = page.getByTestId('call-android').first()
    await expect(android).toHaveText(/Android beta\s*Ask to join by email/)
    await expect(android).toHaveJSProperty('tagName', 'A')
    const href = (await android.getAttribute('href')) as string
    expect(href).toMatch(/^mailto:hello@interesting-rocks\.org\?subject=/)
    const mail = new URL(href)
    expect(mail.searchParams.get('subject')).toBe('Please add me to the Interesting Rocks Android beta')
    expect(mail.searchParams.get('body')).toContain('Google account address')
    // beside it: what to send, what happens next, and that the address is used only for that
    const note = page.getByTestId('calls-note').first()
    await expect(note).toHaveText('To join the beta, email us the Google account address your Android phone uses. We will add you to the testers and send you a link to install the app. We use your address for nothing else.')
    await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
    // the closing section says the same, with the same call and note
    await expect(page.getByTestId('get-line')).toHaveText('The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow.')
    await expect(page.locator('#section-get').getByTestId('call-android')).toHaveAttribute('href', href)
    await expect(page.locator('#section-get').getByTestId('calls-note')).toBeVisible()
    // honest: no link to a store, no word of "download", "available" or "coming soon", and nothing of private testing
    expect(await page.locator('a[href*="play.google.com"], a[href*="apple.com"], a[href^="market:"]').count()).toBe(0)
    const text = (await page.locator('body').innerText()).toLowerCase()
    expect(text).not.toMatch(/available on google play|download on the app store|get it on google play|coming soon|private testing/)
  })

  test('says what the app does today, with numbers from the data', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('promise')).toContainText(fmt(PLACE_TOTAL))
    await expect(page.locator('h1')).toHaveText('Interesting Rocks')
    const body = await page.locator('main').innerText()
    expect(body).toContain(`${fmt(PLACE_TOTAL)} places in ${LAYERS.length} layers`)
    for (const h of ['What the app does', 'The whole map, on your phone', 'Layers and filters', 'A buzz when you walk near something', 'Visited places', 'A wishlist', 'Say what you found', 'Add a place the map is missing', 'Comment on a place', 'Where the places come from', 'What is coming', 'Get Interesting Rocks']) {
      await expect(page.getByRole('heading', { name: h })).toBeVisible()
    }
    // the layer counts are the data's
    const rows = page.getByTestId('layer-counts').locator('li')
    await expect(rows).toHaveCount(LAYERS.length)
    for (const l of LAYERS) await expect(rows.filter({ hasText: l.name }).first()).toContainText(fmt(l.count))
  })

  test('says an account is needed to keep track of places, and not to look around (decision I-25)', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('account-line')).toHaveText('You do not need an account to look around. You only need one to keep track of the places you visit, and it is free.')
    const body = await page.locator('main').innerText()
    expect(body).not.toMatch(/(do not|don't) need an account to[^.]*(keep|mark|list)/i)
  })

  test('LOG-01 says that logging a visit and reporting what you find are in the app, checked before they change the map, and is honest about the position a report carries; what is still coming is named as coming [REQ-08][REQ-19]', async ({ page }) => {
    await page.goto('/')
    // in the app today: under "Keep track", beside visited places and the wishlist
    const keep = page.locator('#section-keep')
    await expect(keep.getByRole('heading', { name: 'Say what you found' })).toBeVisible()
    const log = page.getByTestId('log-line')
    await expect(log).toContainText('Mark a place as visited, then add photos')
    await expect(log).toContainText("If you couldn't find it")
    await expect(log).toContainText('Nothing changes on the map for everyone until it has been checked')
    // a report says where the phone was unless the person unticks it: the page says so, and no longer says the position stays on the phone
    await expect(page.getByTestId('log-position-line')).toHaveText('A report includes where your phone was, which helps get the pin in the right place. You can untick this if you prefer.')
    expect(await page.locator('main').innerText()).not.toMatch(/position stays on your phone/i)
    await expect(keep.getByRole('heading', { name: 'Look around without an account' })).toBeVisible()
    // still to come, and said to be
    const coming = page.locator('#section-coming')
    await expect(coming).toContainText('These are not in the app yet')
    await expect(coming.locator('.tag')).toHaveText('Coming')
    await expect(coming).toContainText('Journeys: places worth a short detour on your way somewhere.')
    await expect(coming).not.toContainText(/Logging a visit|Reporting what you find/)
  })

  test('LOG-02 says that photos on a visit log and adding a place are in the app, each checked before anyone else sees it; neither is listed as coming any more [REQ-22][REQ-23][REQ-19]', async ({ page }) => {
    await page.goto('/')
    const keep = page.locator('#section-keep')
    await expect(page.getByTestId('log-photo-line')).toHaveText('Add your own photos to a visit log. Each one is checked before anyone else sees it, then shown on the place with your name.')
    await expect(keep.getByRole('heading', { name: 'Add a place the map is missing' })).toBeVisible()
    await expect(page.getByTestId('add-place-line')).toHaveText('Found something that isn\'t on the map? Add it, saying where it is, what it is and how to find it. It appears on your own map straight away, and on everyone\'s once it has been checked.')
    const coming = page.locator('#section-coming')
    await expect(coming).not.toContainText(/Suggesting a place|Photos/)
  })

  test('LOG-03 says that comments on a place are in the app, checked before anyone else sees them and shown with the name the writer chose; they are no longer listed as coming [REQ-22][REQ-19]', async ({ page }) => {
    await page.goto('/')
    const keep = page.locator('#section-keep')
    await expect(keep.getByRole('heading', { name: 'Comment on a place' })).toBeVisible()
    await expect(page.getByTestId('comment-line')).toHaveText('Say what a place is like now, how to find it or what to look out for. Each comment is checked before anyone else sees it, then shown on the place with the name you choose.')
    await expect(page.locator('#section-coming')).not.toContainText(/Comments/)
  })

  test('WHY-01 says who is building it and why, in his own voice and with his picture, and the header links to it [REQ-24]', async ({ page }) => {
    await page.goto('/')
    const why = page.locator('#section-why')
    await expect(why.getByRole('heading', { name: "Why I'm building this" })).toBeVisible()
    await expect(why).toContainText("I'm Edward.")
    // what he likes to find (his own list, with the words he chose), and how it began
    for (const thing of ['a milestone', 'a manicule', 'a faded advertisement']) await expect(why).toContainText(thing)
    await expect(why).toContainText("Andy Goldsworthy's works")
    // what the app is for, and where he would like it to go
    await expect(why).toContainText('stumble across')
    await expect(why).toContainText("get moved. Don't we all?")
    await expect(why).toContainText('geocaching')
    // his thanks to the people who did the mapping, and his invitation to people who hold a dataset to write to him
    await expect(why).toContainText('the patient and generous mapping that many people have done over the years')
    await expect(why.getByRole('link', { name: 'hello@interesting-rocks.org' })).toHaveAttribute('href', 'mailto:hello@interesting-rocks.org')
    // five paragraphs: the long one about where the lists come from was taken out at his word, the thanks kept
    await expect(why.locator('p')).toHaveCount(5)
    await expect(why).not.toContainText('Then I wondered')
    // his picture is drawn, and has a name for people who cannot see it
    const picture = why.locator('img')
    await expect(picture).toHaveAttribute('alt', 'Edward')
    await picture.scrollIntoViewIfNeeded()
    await expect.poll(() => picture.evaluate((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)).toBe(true)
    // his other project, in the words he uses for it himself
    await expect(why.getByRole('link', { name: 'Freegle' })).toHaveAttribute('href', 'https://www.ilovefreegle.org')
    // it comes after what the app does and before the closing call to install
    const order = await page.locator('main section[id]').evaluateAll((all) => all.map((s) => s.id))
    expect(order.indexOf('section-why')).toBeGreaterThan(order.indexOf('section-places'))
    expect(order.indexOf('section-why')).toBeLessThan(order.indexOf('section-get'))
    // the header's link goes to it, from another page too
    await expect(page.locator('.site-header').getByRole('link', { name: 'Why', exact: true })).toHaveAttribute('href', '/#section-why')
    await page.goto('/credits/')
    await page.locator('.site-header').getByRole('link', { name: 'Why', exact: true }).click()
    await expect(page).toHaveURL(/\/#section-why$/)
    await expect(page.locator('#section-why')).toBeInViewport()
  })

  test('is in plain words: no exclamation marks', async ({ page }) => {
    for (const p of ['/', '/credits/', '/support/', '/map/']) {
      await page.goto(p)
      expect(await page.locator('body').innerText(), p).not.toContain('!')
    }
  })

  test('sends a link of the form /#place-id, which the app shares, on to the map', async ({ page }) => {
    await page.goto('/#angel-of-the-north')
    await page.waitForURL('**/map/#angel-of-the-north')
    await expect(page.getByTestId('card-name')).toHaveText('Angel of the North')
    // a link to a part of the page stays on the page
    await page.goto('/#section-get')
    await expect(page).toHaveURL(/\/#section-get$/)
  })

  test('has the open graph and twitter tags that name the site and its picture', async ({ page }) => {
    await page.goto('/')
    const meta = async (n: string) => page.locator(`meta[property="${n}"], meta[name="${n}"]`).first().getAttribute('content')
    expect(await meta('og:title')).toContain('Interesting Rocks')
    expect(await meta('og:image')).toBe('https://interesting-rocks.org/images/og.jpg?v=3')
    expect(await meta('twitter:card')).toBe('summary_large_image')
    expect(await meta('description')).toContain(fmt(PLACE_TOTAL))
    expect(await page.locator('html').getAttribute('lang')).toBe('en-GB')
  })
})

// The other two states of the Android call, each chosen by a configuration value. Each builds another copy of the site.
const STORE_URL = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
const BETA_URL = 'https://play.google.com/apps/testing/io.github.edwh.interestingrocks'
/**
 * How many links on the page ask to join by email: a mail link inside a call to install, or one that carries a subject
 * (the by-invitation call's does). The owner's invitation to people who hold a dataset to write to him, in "Why I'm
 * building this", is a mail link too and is not one of these (WHY-01 checks it).
 */
const mailCalls = (page: Page) => page.locator('[data-testid="install-calls"] a[href^="mailto:"], a[href^="mailto:"][href*="subject="]').count()

async function withBuild(env: Record<string, string>, out: string, port: string, fn: (base: string) => Promise<void>) {
  execFileSync('npm', ['run', 'generate'], { cwd: SITE, env: { ...process.env, SITE_OUT_DIR: out, ...env }, stdio: 'pipe' })
  const server = spawn('node', ['e2e/serve.mjs'], { cwd: SITE, env: { ...process.env, PORT: port, SITE_ROOT: join(SITE, out, 'public') }, stdio: 'ignore' })
  try {
    await new Promise((r) => setTimeout(r, 1500))
    await fn(`http://127.0.0.1:${port}`)
  } finally {
    server.kill()
  }
}

test.describe('with a public join link for the beta set', () => {
  test.setTimeout(240_000)
  test('the Android call is "Join the Android beta" and links there, and the iPhone call still says to follow', async ({ browser }) => {
    await withBuild({ NUXT_PUBLIC_ANDROID_BETA_URL: BETA_URL }, '.output-beta', '7483', async (base) => {
      const page = await browser.newPage()
      await page.goto(`${base}/`)
      const android = page.getByTestId('call-android').first()
      await expect(android).toHaveText(/Join the Android beta/)
      await expect(android).toHaveAttribute('href', BETA_URL)
      await expect(android).toHaveJSProperty('tagName', 'A')
      await expect(page.getByTestId('calls-note').first()).toHaveText('Join the beta on Google Play, then install the app from there.')
      await expect(page.getByTestId('eyebrow')).toContainText('in beta testing on Android')
      await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
      expect(await mailCalls(page)).toBe(0)
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android')).toHaveText('Join the Android beta')
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', BETA_URL)
      await page.close()
    })
  })
})

test.describe('with the Google Play address set (and the beta link too: the store wins)', () => {
  test.setTimeout(240_000)
  test('the Android call is the store link, and the iPhone call still says to follow', async ({ browser }) => {
    await withBuild({ NUXT_PUBLIC_ANDROID_STORE_URL: STORE_URL, NUXT_PUBLIC_ANDROID_BETA_URL: BETA_URL }, '.output-store', '7481', async (base) => {
      const page = await browser.newPage()
      await page.goto(`${base}/`)
      const android = page.getByTestId('call-android').first()
      await expect(android).toHaveAttribute('href', STORE_URL)
      await expect(android).toHaveJSProperty('tagName', 'A')
      // Google's own badge, unchanged
      await expect(android.locator('img')).toHaveAttribute('alt', 'Get it on Google Play')
      await expect(android.locator('img')).toHaveAttribute('src', '/images/badge-google-play.png')
      await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
      await expect(page.getByTestId('calls-note')).toHaveCount(0)
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is on Google Play. The iPhone app will follow.')
      expect((await page.locator('body').innerText()).toLowerCase()).not.toMatch(/\bbeta\b/)
      expect(await mailCalls(page)).toBe(0)
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', STORE_URL)
      // nothing on any page, nor in a page's description, speaks of a beta or of testing
      await expectNoBetaWords(page, base)
      await page.close()
    })
  })
})

// The iPhone call with a TestFlight join link set, beside each Android state (the rules themselves: ios.pw.ts, TF-01).
const TF_URL = 'https://testflight.apple.com/join/E3jkHER4'
const IPHONE_NOTE = "To join the iPhone and iPad beta on TestFlight, install Apple's TestFlight app, then open the link on your iPhone or iPad."
const BUZZ_NOTE = 'On iPhone and iPad it buzzes only while the app is open.'

/** Builds a copy of the site and serves it, waiting until it answers. */
async function withServedBuild(env: Record<string, string>, out: string, port: string, fn: (base: string) => Promise<void>) {
  execFileSync('npm', ['run', 'generate'], { cwd: SITE, env: { ...process.env, SITE_OUT_DIR: out, ...env }, stdio: 'pipe' })
  const server = spawn('node', ['e2e/serve.mjs'], { cwd: SITE, env: { ...process.env, PORT: port, SITE_ROOT: join(SITE, out, 'public') }, stdio: 'ignore' })
  const base = `http://127.0.0.1:${port}`
  try {
    await expect.poll(async () => (await fetch(`${base}/`).catch(() => null))?.status ?? 0, { timeout: 15_000 }).toBe(200)
    await fn(base)
  } finally {
    server.kill()
  }
}

/** A phone-sized page that asks nothing of the internet: every host but the copy's own is refused. */
async function phonePage(browser: Browser, base: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 } })
  const host = new URL(base).host
  await context.route((url) => url.host !== host, (route) => route.abort('blockedbyclient'))
  return context.newPage()
}

async function noSidewaysScroll(page: Page) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, inner: innerWidth }))
  expect(w.doc).toBeLessThanOrEqual(w.inner)
}

/** What every page says with the TestFlight link set, whatever the Android call's state. Ends on the home page. */
async function expectIphoneBeta(page: Page, base: string) {
  await page.goto(`${base}/`)
  await noSidewaysScroll(page)
  const calls = page.getByTestId('call-iphone')
  await expect(calls).toHaveCount(2)
  for (const c of await calls.all()) {
    await expect(c).toHaveText(/iPhone and iPad beta\s*Join the iPhone and iPad beta/)
    await expect(c).toHaveJSProperty('tagName', 'A')
    await expect(c).toHaveAttribute('href', TF_URL)
    await expect(c).toHaveAttribute('rel', 'noopener')
  }
  const notes = page.getByTestId('calls-note-iphone')
  await expect(notes).toHaveCount(2)
  for (const n of await notes.all()) await expect(n).toHaveText(IPHONE_NOTE)
  // said once, where the site lists what the app does
  await expect(page.getByTestId('buzz-iphone')).toHaveCount(1)
  await expect(page.locator('#section-what').getByTestId('buzz-iphone')).toHaveText(BUZZ_NOTE)
  // it is no longer coming, and nothing says it is to follow
  await expect(page.locator('#section-coming')).not.toContainText('iPhone')
  const text = await page.locator('body').innerText()
  expect(text).not.toMatch(/to follow|will follow|until it is ready/i)
  expect(text).not.toMatch(/!|coming soon|download on the app store/i)
  await page.goto(`${base}/map/`)
  await expect(page.getByTestId('bar-iphone')).toHaveText('Join the iPhone and iPad beta')
  await expect(page.getByTestId('bar-iphone')).toHaveAttribute('href', TF_URL)
  await expect(page.getByTestId('bar-iphone')).toBeInViewport({ ratio: 1 })
  await noSidewaysScroll(page)
  await page.goto(`${base}/map/#angel-of-the-north`)
  const card = page.getByTestId('card-app')
  await expect(card.getByTestId('call-iphone')).toHaveAttribute('href', TF_URL)
  await expect(card.getByTestId('call-iphone')).toContainText('Join the iPhone and iPad beta')
  const d = await page.getByTestId('card').evaluate((e) => ({ s: e.scrollWidth, c: e.clientWidth }))
  expect(d.s).toBeLessThanOrEqual(d.c)
  await page.goto(`${base}/`)
}

test.describe('with a TestFlight join link and the Android beta link set', () => {
  test.setTimeout(240_000)
  test('TF-03 both calls join a beta, each with its sentence, and the lines name both [REQ-19][REQ-20]', async ({ browser }) => {
    await withServedBuild({ NUXT_PUBLIC_IOS_BETA_URL: TF_URL, NUXT_PUBLIC_ANDROID_BETA_URL: BETA_URL }, '.output-ios-beta', '7484', async (base) => {
      const page = await phonePage(browser, base)
      await expectIphoneBeta(page, base)
      await expect(page.getByTestId('call-android').first()).toHaveAttribute('href', BETA_URL)
      await expect(page.getByTestId('calls-note').first()).toHaveText('Join the beta on Google Play, then install the app from there.')
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map, in beta testing on Android, iPhone and iPad')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is in beta testing on Google Play, and the iPhone and iPad app on TestFlight. You can help test them.')
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', BETA_URL)
      await page.context().close()
    })
  })
})

test.describe('with a TestFlight join link and the Google Play address set', () => {
  test.setTimeout(240_000)
  test('TF-04 the Android call is the store link with no sentence, and the iPhone call joins the beta with its sentence [REQ-19][REQ-20]', async ({ browser }) => {
    await withServedBuild({ NUXT_PUBLIC_IOS_BETA_URL: TF_URL, NUXT_PUBLIC_ANDROID_STORE_URL: STORE_URL }, '.output-ios-store', '7485', async (base) => {
      const page = await phonePage(browser, base)
      await expectIphoneBeta(page, base)
      await expect(page.getByTestId('call-android').first()).toHaveAttribute('href', STORE_URL)
      await expect(page.getByTestId('calls-note')).toHaveCount(0)
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map, in beta testing on iPhone and iPad')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is on Google Play. The iPhone and iPad app is in beta testing on TestFlight, and you can help test it.')
      expect(await mailCalls(page)).toBe(0)
      await page.context().close()
    })
  })
})

// The iPhone call with the App Store address set (the rules themselves: ios.pw.ts, AS-01). The Google Play store address
// with the TestFlight link is TF-04 above.
const AS_URL = 'https://apps.apple.com/gb/app/interesting-rocks/id6740000001'

/** Nothing on any page, in the place card, or in a page's title and description speaks of a beta, of testing or of TestFlight. */
async function expectNoBetaWords(page: Page, base: string) {
  const words = /\bbeta\b|\btest(ing|ers?)?\b|testflight/i
  const host = new URL(base).host
  await page.route((url) => url.host !== host, (route) => route.abort('blockedbyclient'))
  for (const p of ['/', '/map/', '/map/#angel-of-the-north', '/credits/', '/support/', '/no-such-page/']) {
    await page.goto(`${base}${p}`)
    if (p.includes('#')) await expect(page.getByTestId('card-app')).toBeVisible()
    expect(await page.locator('body').innerText(), p).not.toMatch(words)
    expect(await page.title(), p).not.toMatch(words)
    const meta = await page.locator('meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]').evaluateAll((els) => els.map((e) => e.getAttribute('content') ?? ''))
    for (const m of meta) expect(m, p).not.toMatch(words)
  }
}

/** The two stores' badges in each row of them keep at least a quarter of their height clear between them, as Apple asks. */
async function expectBadgeRoom(page: Page, where: string) {
  const rows = await page.locator('.calls:has(.badge), .appbar:has(.badge)').evaluateAll((rs) => rs.map((r) => {
    const b = [...r.querySelectorAll('.badge')].map((e) => e.getBoundingClientRect())
    if (b.length < 2) return null
    const [x, y] = b as [DOMRect, DOMRect]
    // beside each other, or the second under the first
    const gap = y.top >= x.bottom - 1 ? y.top - x.bottom : y.left - x.right
    return { gap, need: Math.max(x.height, y.height) / 4 }
  }).filter(Boolean))
  expect(rows.length, where).toBeGreaterThan(0)
  for (const r of rows) expect(r!.gap, where).toBeGreaterThanOrEqual(r!.need - 0.5)
}

/** What every page says with the App Store address set, whatever the Android call's state. Ends on the home page. */
async function expectIphoneStore(page: Page, base: string) {
  await page.goto(`${base}/`)
  await noSidewaysScroll(page)
  const calls = page.getByTestId('call-iphone')
  await expect(calls).toHaveCount(2)
  for (const c of await calls.all()) {
    // Apple's own badge, unchanged, and first in the row, as Apple asks
    await expect(c.locator('img')).toHaveAttribute('alt', 'Download on the App Store')
    await expect(c.locator('img')).toHaveAttribute('src', '/images/badge-app-store.svg')
    expect(await c.evaluate((e) => e.parentElement!.firstElementChild === e)).toBe(true)
    await expect(c).toHaveJSProperty('tagName', 'A')
    await expect(c).toHaveAttribute('href', AS_URL)
    await expect(c).toHaveAttribute('rel', 'noopener')
  }
  // no sentence beside it, as beside the Google Play link
  await expect(page.getByTestId('calls-note-iphone')).toHaveCount(0)
  // said once, where the site lists what the app does: it stays true after release
  await expect(page.getByTestId('buzz-iphone')).toHaveCount(1)
  await expect(page.locator('#section-what').getByTestId('buzz-iphone')).toHaveText(BUZZ_NOTE)
  // it is no longer coming, nothing says it is to follow, and nothing speaks of TestFlight
  await expect(page.locator('#section-coming')).not.toContainText('iPhone')
  const text = await page.locator('body').innerText()
  expect(text).not.toMatch(/to follow|will follow|until it is ready|testflight/i)
  expect(text).not.toMatch(/!|coming soon|download on the app store/i)
  expect(await page.locator('a[href*="testflight"]').count()).toBe(0)
  await page.goto(`${base}/map/`)
  await expect(page.getByTestId('bar-iphone').locator('img')).toHaveAttribute('alt', 'Download on the App Store')
  await expect(page.getByTestId('bar-iphone')).toHaveAttribute('href', AS_URL)
  await expect(page.getByTestId('bar-iphone')).toBeInViewport({ ratio: 1 })
  await noSidewaysScroll(page)
  await page.goto(`${base}/map/#angel-of-the-north`)
  const card = page.getByTestId('card-app')
  await expect(card.getByTestId('call-iphone')).toHaveAttribute('href', AS_URL)
  await expect(card.getByTestId('call-iphone').locator('img')).toHaveAttribute('alt', 'Download on the App Store')
  const d = await page.getByTestId('card').evaluate((e) => ({ s: e.scrollWidth, c: e.clientWidth }))
  expect(d.s).toBeLessThanOrEqual(d.c)
  await page.goto(`${base}/`)
}

test.describe('with both store addresses set (and both beta links too: the stores win)', () => {
  test.setTimeout(240_000)
  test('AS-02 both calls link to the stores, the lines name both stores, and nothing speaks of a beta or of testing [REQ-19][REQ-20]', async ({ browser }) => {
    const env = { NUXT_PUBLIC_ANDROID_STORE_URL: STORE_URL, NUXT_PUBLIC_ANDROID_BETA_URL: BETA_URL, NUXT_PUBLIC_IOS_STORE_URL: AS_URL, NUXT_PUBLIC_IOS_BETA_URL: TF_URL }
    await withServedBuild(env, '.output-both-stores', '7486', async (base) => {
      const page = await phonePage(browser, base)
      await expectIphoneStore(page, base)
      const android = page.getByTestId('call-android')
      await expect(android).toHaveCount(2)
      for (const c of await android.all()) {
        await expect(c.locator('img')).toHaveAttribute('alt', 'Get it on Google Play')
        // the same height as the App Store badge beside it, as Google asks
        const h = await c.evaluate((e) => [e.getBoundingClientRect().height, e.parentElement!.querySelector('[data-testid="call-iphone"]')!.getBoundingClientRect().height])
        expect(h[0]).toBe(h[1])
        await expect(c).toHaveAttribute('href', STORE_URL)
      }
      await expect(page.getByTestId('calls-note')).toHaveCount(0)
      await expectBadgeRoom(page, 'home')
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is on Google Play, and the iPhone and iPad app on the App Store.')
      expect(await mailCalls(page)).toBe(0)
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android').locator('img')).toHaveAttribute('alt', 'Get it on Google Play')
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', STORE_URL)
      await expectBadgeRoom(page, 'the bar')
      await page.goto(`${base}/map/#angel-of-the-north`)
      await expect(page.getByTestId('card-app').getByTestId('call-android')).toHaveAttribute('href', STORE_URL)
      await expectBadgeRoom(page, 'the card')
      // side by side in the card on a phone 390 wide (most phones); on a narrower one, the second goes under the first
      await page.setViewportSize({ width: 390, height: 844 })
      const tops = await page.getByTestId('card-app').locator('.badge').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)))
      expect(tops).toHaveLength(2)
      expect(tops[0]).toBe(tops[1])
      await expectBadgeRoom(page, 'the card, 390 wide')
      await page.setViewportSize({ width: 360, height: 740 })
      await expectNoBetaWords(page, base)
      await page.context().close()
    })
  })
})

test.describe('with the App Store address and the Android beta link set', () => {
  test.setTimeout(240_000)
  test('AS-03 the iPhone call is the store link with no sentence, and the Android call joins the beta with its sentence [REQ-19][REQ-20]', async ({ browser }) => {
    await withServedBuild({ NUXT_PUBLIC_IOS_STORE_URL: AS_URL, NUXT_PUBLIC_ANDROID_BETA_URL: BETA_URL }, '.output-as-beta', '7488', async (base) => {
      const page = await phonePage(browser, base)
      await expectIphoneStore(page, base)
      await expect(page.getByTestId('call-android').first()).toHaveAttribute('href', BETA_URL)
      await expect(page.getByTestId('calls-note').first()).toHaveText('Join the beta on Google Play, then install the app from there.')
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map, in beta testing on Android')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is in beta testing on Google Play, and you can help test it. The iPhone and iPad app is on the App Store.')
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', BETA_URL)
      await page.context().close()
    })
  })
})

// AS-05: a build made to be published, by scripts/site/build-site.sh in a scratch copy holding both store address files
// (and the TestFlight file, which the App Store address beats), into SITE_OUT_DIR: it links both calls to the stores and
// says so, and leaves build/site/ and the tests' own generated files as they were. The other cases are AS-04
// (build-script.pw.ts), which builds nothing.
test.describe('a build made to be published, with both store address files committed', () => {
  test.setTimeout(240_000)
  test('AS-05 the build script takes both store addresses from the files, and its closing lines say both calls link to the stores [REQ-19]', () => {
    const dir = scriptCopy({ 'android-store-url.txt': `${STORE_URL}\n`, 'ios-store-url.txt': `${AS_URL}\n`, 'ios-beta-url.txt': `${TF_URL}\n` })
    const out = '.output-script'
    const published = join(REPO, 'build', 'site', 'index.html')
    const before = existsSync(published) ? statSync(published).mtimeMs : 0
    try {
      const r = runScript(dir, [], { SITE_OUT_DIR: out })
      expect(r.status, `${r.out}\n${r.err}`).toBe(0)
      expect(r.err).not.toContain('not used')
      expect(r.out).toContain(`build-site.sh: the Android call links to the Google Play store listing (${STORE_URL})`)
      expect(r.out).toContain(`build-site.sh: the iPhone call links to the App Store listing (${AS_URL})`)
      const home = readFileSync(join(SITE, out, 'public', 'index.html'), 'utf8')
      expect(home).toContain(`href="${STORE_URL}"`)
      expect(home).toContain(`href="${AS_URL}"`)
      expect(home).toContain('alt="Download on the App Store"')
      expect(home).not.toContain('Join the iPhone and iPad beta')
      // the copy for the web server and the tests' own files are left alone
      expect(existsSync(published) ? statSync(published).mtimeMs : 0).toBe(before)
      expect(existsSync(join(dir, 'build'))).toBe(false)
      expect(existsSync(join(SITE, '.output', 'public', 'index.html'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
