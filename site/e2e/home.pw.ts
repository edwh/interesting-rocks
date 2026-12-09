import { type Browser, type Page, expect, test } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { LAYERS, PLACE_TOTAL, SITE, fmt } from './helpers'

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
    await expect(note).toHaveText('To join the beta, email us the Google account address your Android phone uses. We add it to the testers and send you the link to install the app. We use the address only for that.')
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
    for (const h of ['What the app does', 'The whole map, on your phone', 'Layers and filters', 'A buzz when you walk near something', 'Visited places', 'A wishlist', 'Where the places come from', 'What is coming', 'Get Interesting Rocks']) {
      await expect(page.getByRole('heading', { name: h })).toBeVisible()
    }
    // the layer counts are the data's
    const rows = page.getByTestId('layer-counts').locator('li')
    await expect(rows).toHaveCount(LAYERS.length)
    for (const l of LAYERS) await expect(rows.filter({ hasText: l.name }).first()).toContainText(fmt(l.count))
  })

  test('says an account is needed to keep track of places, and not to look around (decision I-25)', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('account-line')).toHaveText('You do not need an account to look around. A free account is needed to keep track of the places you visit.')
    const body = await page.locator('main').innerText()
    expect(body).not.toMatch(/(do not|don't) need an account to[^.]*(keep|mark|list)/i)
  })

  test('says that logging visits and reporting are coming, not here', async ({ page }) => {
    await page.goto('/')
    const coming = page.locator('#section-coming')
    await expect(coming).toContainText('These are not in the app yet')
    await expect(coming).toContainText(/Logging a visit/)
    await expect(coming).toContainText(/Reporting what you find/)
    await expect(coming.locator('.tag')).toHaveText('Coming')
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
    expect(await meta('og:image')).toBe('https://interesting-rocks.org/images/og.jpg')
    expect(await meta('twitter:card')).toBe('summary_large_image')
    expect(await meta('description')).toContain(fmt(PLACE_TOTAL))
    expect(await page.locator('html').getAttribute('lang')).toBe('en-GB')
  })
})

// The other two states of the Android call, each chosen by a configuration value. Each builds another copy of the site.
const STORE_URL = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
const BETA_URL = 'https://play.google.com/apps/testing/io.github.edwh.interestingrocks'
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
      expect(await page.locator('a[href^="mailto:"]').count()).toBe(0)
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
      await expect(android).toContainText('Get the app on Google Play')
      await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
      await expect(page.getByTestId('calls-note')).toHaveCount(0)
      await expect(page.getByTestId('eyebrow')).toHaveText('A phone app and a map')
      await expect(page.getByTestId('get-line')).toHaveText('The Android app is on Google Play. The iPhone app will follow.')
      expect((await page.locator('body').innerText()).toLowerCase()).not.toMatch(/\bbeta\b/)
      expect(await page.locator('a[href^="mailto:"]').count()).toBe(0)
      await page.goto(`${base}/map/`)
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', STORE_URL)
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
  expect(text).not.toMatch(/to follow|will follow|until it is made/i)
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
      expect(await page.locator('a[href^="mailto:"]').count()).toBe(0)
      await page.context().close()
    })
  })
})
