import { expect, test } from '@playwright/test'
import { PAGES, answerOutside } from './helpers'

// Every internal link resolves (REQ-19). The paths the web server hands to the app's own server are not this site's:
// the site only links to the privacy notice and to deleting an account there.
const APP_SERVER = ['/privacy', '/account/delete']

test.describe('links', () => {
  test('every internal link and every file a page uses resolves', async ({ page, context, request }) => {
    await answerOutside(context)
    const seen = new Set<string>()
    const queue = ['/', '/map/', '/credits/']
    const appLinks = new Set<string>()
    const anchors: [string, string, string][] = []
    while (queue.length) {
      const path = queue.shift() as string
      if (seen.has(path)) continue
      seen.add(path)
      const res = await page.goto(path)
      expect(res?.status(), path).toBe(200)
      await page.waitForLoadState('networkidle')
      const found = await page.evaluate(() => {
        const out = { links: [] as string[], files: [] as string[], ids: [] as string[] }
        for (const a of document.querySelectorAll('a[href]')) out.links.push((a as HTMLAnchorElement).href)
        for (const e of document.querySelectorAll('img[src], script[src], link[href]')) out.files.push((e as HTMLImageElement).src || (e as HTMLLinkElement).href)
        for (const e of document.querySelectorAll('[id]')) out.ids.push(e.id)
        return out
      })
      for (const f of found.files) {
        const u = new URL(f)
        if (u.host !== '127.0.0.1:7480') continue
        expect((await request.get(u.pathname + u.search)).status(), `${path} uses ${f}`).toBe(200)
      }
      for (const l of found.links) {
        const u = new URL(l)
        if (u.protocol === 'mailto:') { expect(u.pathname, l).toBe('hello@interesting-rocks.org'); continue } // asking to join the Android beta
        if (u.host !== '127.0.0.1:7480') { expect(u.protocol, l).toBe('https:'); continue }
        if (APP_SERVER.includes(u.pathname)) { appLinks.add(u.pathname); continue }
        if (/\.[a-z0-9]+$/.test(u.pathname)) { expect((await request.get(u.pathname)).status(), `${path} links to ${l}`).toBe(200); continue } // a file, not a page
        if (u.hash && u.pathname === '/map/') continue // a place link: the map opens it (tested with the map)
        if (u.hash) anchors.push([path, u.pathname, u.hash.slice(1)])
        if (!seen.has(u.pathname)) queue.push(u.pathname)
      }
    }
    expect([...seen].sort()).toEqual(['/', '/credits/', '/map/', '/support/'].sort())
    expect([...appLinks].sort()).toEqual([...APP_SERVER].sort())
    for (const [from, to, id] of anchors) {
      await page.goto(to)
      expect(await page.locator(`[id="${id}"]`).count(), `${from} links to ${to}#${id}`).toBe(1)
    }
  })

  test('the page not found is served with a 404 status and links home', async ({ page, request }) => {
    expect((await request.get('/no-such-page/')).status()).toBe(404)
    expect((await request.get('/also/not/here.html')).status()).toBe(404)
    await page.goto('/no-such-page/')
    await expect(page.getByTestId('not-found')).toContainText('Page not found')
    await expect(page.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
    await expect(page.getByRole('link', { name: 'open the map' })).toHaveAttribute('href', '/map/')
  })

  test('a directory without its slash goes to the slash, and robots.txt and the sitemap are plain text and XML', async ({ request }) => {
    const r = await request.get('/map', { maxRedirects: 0 })
    expect([301, 308]).toContain(r.status())
    expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:')
    expect(await (await request.get('/sitemap.xml')).text()).toContain('<urlset')
    expect(PAGES.length).toBe(5)
  })
})
