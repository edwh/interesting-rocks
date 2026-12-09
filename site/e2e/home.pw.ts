import { expect, test } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { LAYERS, PLACE_TOTAL, SITE, fmt } from './helpers'

// The home page: its whole message is to get the app, and it says only what is true today (REQ-19).
test.describe('the home page', () => {
  test('has the calls to install: Android coming soon, not a link, and the iPhone app to follow', async ({ page }) => {
    await page.goto('/')
    const calls = page.getByTestId('install-calls').first()
    await expect(calls).toBeVisible()
    const android = page.getByTestId('call-android').first()
    await expect(android).toContainText(/coming soon to Google Play/i)
    await expect(android).toHaveJSProperty('tagName', 'DIV')
    await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
    // honest: no link to a store, and no word of "download" or "available"
    expect(await page.locator('a[href*="play.google.com"], a[href*="apple.com"], a[href^="market:"]').count()).toBe(0)
    const text = (await page.locator('body').innerText()).toLowerCase()
    expect(text).not.toMatch(/available on google play|download on the app store|get it on google play/)
    await expect(page.getByTestId('calls-note').first()).toContainText('private testing')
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
    for (const p of ['/', '/credits/', '/map/']) {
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

// With the one configuration value set, the Android call becomes the store link. This builds a second copy of the site.
test.describe('with the Google Play address set', () => {
  test.setTimeout(240_000)
  test('the Android call is the store link, and the iPhone call still says to follow', async ({ browser }) => {
    const url = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
    execFileSync('npm', ['run', 'generate'], { cwd: SITE, env: { ...process.env, SITE_OUT_DIR: '.output-store', NUXT_PUBLIC_ANDROID_STORE_URL: url }, stdio: 'pipe' })
    const server = spawn('node', ['e2e/serve.mjs'], { cwd: SITE, env: { ...process.env, PORT: '7481', SITE_ROOT: join(SITE, '.output-store', 'public') }, stdio: 'ignore' })
    try {
      await new Promise((r) => setTimeout(r, 1500))
      const page = await browser.newPage()
      await page.goto('http://127.0.0.1:7481/')
      const android = page.getByTestId('call-android').first()
      await expect(android).toHaveAttribute('href', url)
      await expect(android).toHaveJSProperty('tagName', 'A')
      await expect(page.getByTestId('call-iphone').first()).toContainText('iPhone app to follow')
      await expect(page.getByTestId('calls-note')).toHaveCount(0)
      await page.goto('http://127.0.0.1:7481/map/')
      await expect(page.getByTestId('bar-android')).toHaveAttribute('href', url)
      await page.close()
    } finally {
      server.kill()
    }
  })
})
