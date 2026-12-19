import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { SITE, SITE_HOST, tier1Places, waitForMap } from './helpers'

// Geograph photos on the Milestone Society's cards (app/lib/map/geograph.ts). Geograph's terms (their email of
// 19 December 2026): shown from their server at up to 640 px, the image linked to its photo page, credited with the
// contributor's name and the title as the API gives them, the image address used exactly as given, and looked up only as
// needed. With no key set, nothing is asked of Geograph and the card keeps its plain link.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const KEY = 'interesting-rocks.org'
const IMG = 'https://s0.geograph.org.uk/geophotos/05/57/25/5572557_0a1b2c3d.jpg'
const CORS = { 'access-control-allow-origin': '*' }

type Society = { id: string; name: string; url?: string; photos?: unknown[] }
const withPage = (tier1Places('milestones') as Society[]).filter((p) => p.id.startsWith('mss-') && /^https:\/\/www\.geograph\.org\.uk\/photo\/\d+$/.test(p.url ?? ''))
const bare = withPage.find((p) => !p.photos?.length) as Society
const photographed = withPage.find((p) => p.photos?.length) as Society

test.describe('the oEmbed answer', () => {
  test('GEO-01 is a photo only when it comes from Geograph with a contributor, and is used as given', async () => {
    const { fromOembed, oembedUrl } = await import('../app/lib/map/geograph')
    const page = 'https://www.geograph.org.uk/photo/5572557'
    const ok = { type: 'photo', url: IMG, width: 480, height: '640', title: 'Milestone on the A41', author_name: 'Milestone Society', description: 'Cast iron post.\r\n\r\n\r\nInscription reads:-\r\nCHESTER', license_url: 'http://creativecommons.org/licenses/by-sa/2.0/' }
    expect(fromOembed(page, ok)).toEqual({ src: IMG, page, title: 'Milestone on the A41', description: 'Cast iron post.\n\nInscription reads:-\nCHESTER', artist: 'Milestone Society', width: 480, height: 640 })
    expect(fromOembed(page, { ...ok, license_url: 'http://creativecommons.org/licenses/by-nc/2.0/' })).toBeNull()
    expect(fromOembed(page, { ...ok, url: 'https://example.com/a.jpg' })).toBeNull()
    expect(fromOembed(page, { ...ok, url: 'javascript:alert(1)' })).toBeNull()
    expect(fromOembed(page, { ...ok, url: 'https://evilgeograph.org.uk/a.jpg' })).toBeNull()
    expect(fromOembed(page, { ...ok, author_name: '' })).toBeNull()
    expect(fromOembed('https://example.com/photo/1', ok)).toBeNull()
    expect(fromOembed(page, null)).toBeNull()
    const u = new URL(oembedUrl(page, KEY))
    expect(u.origin + u.pathname).toBe('https://api.geograph.org.uk/api/oembed')
    expect(Object.fromEntries(u.searchParams)).toEqual({ url: page, format: 'json', maxwidth: '640', maxheight: '640', key: KEY })
  })
})

/** Answers Geograph's API and image server as the test says; refuses every other outside host. Returns the API calls. */
async function fakeGeograph(context: BrowserContext, api: 'answer' | 'fail'): Promise<string[]> {
  const calls: string[] = []
  await context.route(
    (url) => !url.host.startsWith('127.0.0.1:'),
    (route) => {
      const u = new URL(route.request().url())
      if (u.host === 'api.geograph.org.uk') {
        calls.push(u.href)
        if (api === 'fail') return route.fulfill({ status: 500, headers: CORS, body: '' })
        const body = { version: '1.0', type: 'photo', url: IMG, width: 480, height: 640, title: 'Milestone on the A41', author_name: 'Milestone Society', description: 'Inscription reads:-\r\nCHESTER / 3 MILES', license_url: 'http://creativecommons.org/licenses/by-sa/2.0/', provider_name: 'Geograph Britain and Ireland' }
        return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) })
      }
      if (u.host === 's0.geograph.org.uk' || u.host === 'tile.openstreetmap.org' || u.host.endsWith('wikimedia.org')) {
        return route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: PNG })
      }
      return route.abort('blockedbyclient')
    },
  )
  return calls
}

async function openCard(page: Page, base: string, id: string) {
  await page.goto(`${base}/map/#${id}`)
  await waitForMap(page)
  await expect(page.getByTestId('card')).toBeVisible()
}

test.describe('with no Geograph key (the tests\' own build)', () => {
  test('GEO-02 a Society card links to its Geograph page and asks nothing of Geograph', async ({ page, context }) => {
    const calls = await fakeGeograph(context, 'answer')
    await openCard(page, `http://${SITE_HOST}`, bare.id)
    await expect(page.getByTestId('card-geograph').locator('a')).toHaveAttribute('href', bare.url as string)
    await expect(page.getByTestId('card-photo')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(calls).toEqual([])
  })
})

test.describe('with a Geograph key set', () => {
  test.setTimeout(240_000)
  test('GEO-03 a Society card shows the photo from Geograph, linked and credited as Geograph asks, looked up once [REQ-19]', async ({ browser }) => {
    const out = '.output-geograph'
    execFileSync('npm', ['run', 'generate'], { cwd: SITE, env: { ...process.env, SITE_OUT_DIR: out, NUXT_PUBLIC_GEOGRAPH_KEY: KEY }, stdio: 'pipe' })
    const port = '7487'
    const server = spawn('node', ['e2e/serve.mjs'], { cwd: SITE, env: { ...process.env, PORT: port, SITE_ROOT: join(SITE, out, 'public') }, stdio: 'ignore' })
    const base = `http://127.0.0.1:${port}`
    try {
      await expect.poll(async () => (await fetch(`${base}/`).catch(() => null))?.status ?? 0, { timeout: 15_000 }).toBe(200)

      // the photo, from Geograph's server at the address the API gave, linked to its photo page
      let context = await browser.newContext()
      let calls = await fakeGeograph(context, 'answer')
      let page = await context.newPage()
      await openCard(page, base, bare.id)
      const img = page.getByTestId('card-photo')
      await expect(img).toHaveAttribute('src', IMG)
      await expect(img).toHaveAttribute('alt', `${bare.name}: photo by Milestone Society`)
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
      const link = page.getByTestId('card-geograph-photo')
      await expect(link).toHaveAttribute('href', bare.url as string)
      await expect(link).toHaveAttribute('target', '_blank')
      const credit = page.getByTestId('card-credit')
      await expect(credit).toHaveText('Photo: Milestone on the A41 by Milestone Society, CC BY-SA 2.0, via Geograph')
      await expect(credit.getByRole('link', { name: 'Milestone on the A41' })).toHaveAttribute('href', bare.url as string)
      await expect(credit.getByRole('link', { name: 'CC BY-SA 2.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/2.0/')
      await expect(page.getByTestId('card-geograph-text')).toHaveText("From the photo's description on Geograph: Inscription reads:-\nCHESTER / 3 MILES")
      // the photo takes the plain link's place
      await expect(page.getByTestId('card-geograph')).toHaveCount(0)
      // one lookup, with the site's domain as the key and 640 px at most
      expect(calls).toHaveLength(1)
      const q = new URL(calls[0] as string).searchParams
      expect([q.get('url'), q.get('key'), q.get('maxwidth'), q.get('maxheight')]).toEqual([bare.url, KEY, '640', '640'])
      // closed and opened again: not looked up again
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('card')).toBeHidden()
      await page.evaluate((id) => { location.hash = '' ; location.hash = id }, bare.id)
      await expect(page.getByTestId('card-photo')).toHaveAttribute('src', IMG)
      expect(calls).toHaveLength(1)
      // a Society place with photos of its own keeps them and asks nothing of Geograph
      if (photographed) {
        await openCard(page, base, photographed.id)
        await expect(page.getByTestId('card-photo')).not.toHaveAttribute('src', IMG)
        expect(calls).toHaveLength(1)
      }
      await context.close()

      // the lookup fails: the card keeps its plain link, and shows no photo
      context = await browser.newContext()
      calls = await fakeGeograph(context, 'fail')
      page = await context.newPage()
      await openCard(page, base, bare.id)
      await expect(page.getByTestId('card-geograph').locator('a')).toHaveAttribute('href', bare.url as string)
      await page.waitForLoadState('networkidle')
      expect(calls).toHaveLength(1)
      await expect(page.getByTestId('card-photo')).toHaveCount(0)
      await context.close()
    } finally {
      server.kill()
    }
  })
})
