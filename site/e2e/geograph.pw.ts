import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { SITE, SITE_HOST, SOCIETY_BARE, SOCIETY_PHOTOGRAPHED, addSocietyPlaces, waitForMap } from './helpers'

// Geograph photos on the Milestone Society's cards (app/lib/map/geograph.ts). Geograph's terms (their email of
// 19 December 2026): shown from their server at up to 640 px, the image linked to its photo page, credited with the
// credit in the API's realname field and the title, the image address used exactly as given, and looked up only as
// needed. With no key set, nothing is asked of Geograph and the card keeps its plain link.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const KEY = 'interesting-rocks.org'
const IMG = 'https://s0.geograph.org.uk/geophotos/05/57/25/5572557_0a1b2c3d.jpg'
const CORS = { 'access-control-allow-origin': '*' }
const COMMENT = 'Cast iron post.\r\n\r\n\r\nInscription reads:-\r\nCHESTER\r\n\r\nMilestone Society National ID: CH_CHWA03.'
// the photo API's answer, as Geograph gives it (the credit, realname, is deliberately not the uploader's account name)
const ANSWER = { title: 'Milestone on the A41', grid_reference: 'SJ4469', profile_link: '/profile/124913', realname: 'A. Surveyor', imgserver: 'https://s0.geograph.org.uk', image: '/geophotos/05/57/25/5572557_0a1b2c3d.jpg', sizeinfo: ['480', '640', '0', '0'], comment: COMMENT }

// made-up Society records (helpers.ts), since the Society's own data is not in the repository
const bare = SOCIETY_BARE
const photographed = SOCIETY_PHOTOGRAPHED

test.describe('the photo API\'s answer', () => {
  test('GEO-01 is a photo only when it comes from Geograph with a credit; the credit is realname and the image is used as given', async () => {
    const { fromPhotoApi, photoApiUrl } = await import('../app/lib/map/geograph')
    const page = 'https://www.geograph.org.uk/photo/5572557'
    expect(fromPhotoApi(page, ANSWER)).toEqual({ src: IMG, page, title: 'Milestone on the A41', description: 'Cast iron post.\n\nInscription reads:-\nCHESTER', artist: 'A. Surveyor', width: 480, height: 640 })
    expect(fromPhotoApi(page, { ...ANSWER, imgserver: 'https://example.com' })).toBeNull()
    expect(fromPhotoApi(page, { ...ANSWER, imgserver: 'https://evilgeograph.org.uk' })).toBeNull()
    expect(fromPhotoApi(page, { ...ANSWER, imgserver: 'http://s0.geograph.org.uk' })).toBeNull()
    expect(fromPhotoApi(page, { ...ANSWER, image: '//example.com/a.jpg' })).toBeNull()
    expect(fromPhotoApi(page, { ...ANSWER, image: '/geophotos/../x.jpg' })).toBeNull()
    expect(fromPhotoApi(page, { ...ANSWER, realname: '' })).toBeNull()
    expect(fromPhotoApi('https://example.com/photo/1', ANSWER)).toBeNull()
    expect(fromPhotoApi(page, null)).toBeNull()
    expect(photoApiUrl(page, KEY)).toBe('https://api.geograph.org.uk/api/photo/5572557/interesting-rocks.org?format=json')
    expect(photoApiUrl('https://example.com/photo/1', KEY)).toBe('')
  })
})

/** Answers Geograph's API and image server as the test says; refuses every other outside host. Returns the API calls. */
async function fakeGeograph(context: BrowserContext, api: 'answer' | 'fail'): Promise<string[]> {
  const calls: string[] = []
  await addSocietyPlaces(context)
  await context.route(
    (url) => !url.host.startsWith('127.0.0.1:'),
    (route) => {
      const u = new URL(route.request().url())
      if (u.host === 'api.geograph.org.uk') {
        calls.push(u.href)
        if (api === 'fail') return route.fulfill({ status: 500, headers: CORS, body: '' })
        return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(ANSWER) })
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
      await expect(img).toHaveAttribute('alt', `${bare.name}: photo by A. Surveyor`)
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
      const link = page.getByTestId('card-geograph-photo')
      await expect(link).toHaveAttribute('href', bare.url as string)
      await expect(link).toHaveAttribute('target', '_blank')
      const credit = page.getByTestId('card-credit')
      await expect(credit).toHaveText('Photo: Milestone on the A41 by A. Surveyor, CC BY-SA 2.0, via Geograph')
      await expect(credit.getByRole('link', { name: 'Milestone on the A41' })).toHaveAttribute('href', bare.url as string)
      await expect(credit.getByRole('link', { name: 'CC BY-SA 2.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/2.0/')
      // the description in its own box, without the Society's id line, which the Society's box already gives
      const box = page.getByTestId('card-geograph-text')
      await expect(box.getByRole('heading')).toHaveText("From the photo's description on Geograph")
      await expect(box.locator('p')).toHaveText('Cast iron post.\n\nInscription reads:-\nCHESTER')
      await expect(page.getByTestId('card-geograph-more')).toHaveCount(0)
      // the box stands out from the card, so what came from Geograph reads as one piece
      const grounds = await box.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e.closest('dialog') as Element).backgroundColor])
      expect(grounds[0]).not.toBe(grounds[1])
      // nothing said twice: the Society's position note gives way to the fuller description, the record number is
      // only in the Society's box, and the type is not repeated after a name that starts with it
      await expect(page.locator('.m-about')).toHaveCount(0)
      await expect(page.getByTestId('card')).not.toContainText(/Milestone Society record/)
      await expect(page.getByTestId('card').getByText('CH_CHWA03')).toHaveCount(0)
      const type = await page.locator('dl.meta dt').allInnerTexts()
      expect(type).not.toContain('Type')
      // the photo takes the plain link's place
      await expect(page.getByTestId('card-geograph')).toHaveCount(0)
      // one lookup, of this photo, with the site's domain as the key
      expect(calls).toEqual([`https://api.geograph.org.uk/api/photo/${/\d+$/.exec(bare.url as string)?.[0]}/${KEY}?format=json`])
      // closed and opened again: not looked up again
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('card')).toBeHidden()
      await page.evaluate((id) => { location.hash = '' ; location.hash = id }, bare.id)
      await expect(page.getByTestId('card-photo')).toHaveAttribute('src', IMG)
      expect(calls).toHaveLength(1)
      // a Society place with photos of its own keeps them and asks nothing of Geograph
      await openCard(page, base, photographed.id)
      await expect(page.getByTestId('card-photo')).toHaveAttribute('src', photographed.photos[0]?.src as string)
      expect(calls).toHaveLength(1)
      await context.close()

      // a long description is cut to 10 lines, and Show all shows the rest
      context = await browser.newContext()
      await addSocietyPlaces(context)
      await context.route((url) => !url.host.startsWith('127.0.0.1:'), (route) => {
        const u = new URL(route.request().url())
        if (u.host === 'api.geograph.org.uk') {
          const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\r\n')
          return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ ...ANSWER, comment: long }) })
        }
        if (u.host === 's0.geograph.org.uk' || u.host === 'tile.openstreetmap.org') return route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: PNG })
        return route.abort('blockedbyclient')
      })
      page = await context.newPage()
      await openCard(page, base, bare.id)
      const text = page.getByTestId('card-geograph-text').locator('p')
      await expect(text).toContainText('Line 30')
      const lines = () => text.evaluate((e) => Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)))
      expect(await lines()).toBe(10)
      await page.getByTestId('card-geograph-more').click()
      expect(await lines()).toBe(30)
      await expect(page.getByTestId('card-geograph-more')).toHaveCount(0)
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
