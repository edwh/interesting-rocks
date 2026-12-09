import { expect, test } from '@playwright/test'
import { MAP_HOSTS, SITE_HOST, answerOutside, tier1Places, waitForMap, watchHosts } from './helpers'

// What leaves the browser (REQ-19): the home, credits and not-found pages ask only the site itself; the map page adds the
// tile server and the photo hosts and nothing else. No cookies, no storage, no third-party fonts or scripts.
test.describe('what the pages ask for', () => {
  for (const path of ['/', '/credits/', '/support/', '/no-such-page/']) {
    test(`${path} asks no host but the site itself`, async ({ page, context }) => {
      const outside = await answerOutside(context)
      const hosts = watchHosts(page)
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)) } })
      await page.waitForLoadState('networkidle')
      expect([...hosts]).toEqual([SITE_HOST])
      expect(outside).toEqual([])
    })
  }

  test('the map page adds only the tile server and the photo hosts', async ({ page, context }) => {
    const outside = await answerOutside(context)
    const hosts = watchHosts(page)
    await page.goto('/map/#angel-of-the-north')
    await waitForMap(page)
    await expect(page.getByTestId('card-photo')).toBeVisible()
    await page.waitForLoadState('networkidle')
    const extra = [...hosts].filter((h) => h !== SITE_HOST)
    expect(extra.length).toBeGreaterThan(0)
    for (const h of extra) expect(MAP_HOSTS, h).toContain(h)
    expect(extra).toContain('tile.openstreetmap.org')
    expect(extra.some((h) => h.endsWith('wikimedia.org'))).toBe(true)
    expect(new Set(outside).size).toBe(extra.length)
  })

  test('a Geograph photo comes from the site itself, as Geograph asks', async ({ page, context }) => {
    await answerOutside(context)
    const local = tier1Places('ghostsigns').find((p) => p.photos?.some((x) => !x.src.startsWith('http'))) as NonNullable<ReturnType<typeof tier1Places>[number]>
    const at = (local.photos ?? []).findIndex((x) => !x.src.startsWith('http'))
    await page.goto(`/map/#${local.id}`)
    const img = page.getByTestId('card-photo')
    await expect(img).toBeVisible()
    for (let i = 0; i < at; i++) await page.getByRole('button', { name: 'Next photo' }).click()
    await expect(img).toHaveAttribute('src', /^\/map\/data\/photos\/geograph\/\d+\.jpg$/)
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(10)
  })

  test('sets no cookie and keeps nothing in the browser', async ({ page, context }) => {
    await answerOutside(context)
    for (const p of ['/', '/map/#angel-of-the-north', '/credits/', '/support/']) {
      await page.goto(p)
      await page.waitForLoadState('networkidle')
    }
    expect(await context.cookies()).toEqual([])
    expect(await page.evaluate(() => localStorage.length)).toBe(0)
    // the router keeps where a page was scrolled to, in the tab only, and nothing else
    expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual(['vue-router:scroll'])
  })
})
