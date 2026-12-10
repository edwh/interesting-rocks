import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { LAYERS, OUT, REPO, tier1Files } from './helpers'

// The site generates, and the output holds everything the web server needs (REQ-19).
test.describe('the generated site', () => {
  test('has its pages, pictures, fonts, robots.txt and sitemap', () => {
    for (const f of ['index.html', 'map/index.html', 'credits/index.html', 'support/index.html', '404.html', 'robots.txt', 'sitemap.xml', 'favicon.svg', 'favicon-32.png', 'favicon-192.png', 'apple-touch-icon.png', 'images/og.jpg', 'fonts/fonts.css', 'fonts/LICENSES/Newsreader-OFL.txt']) {
      expect(existsSync(join(OUT, f)), f).toBe(true)
    }
    expect(readFileSync(join(OUT, 'robots.txt'), 'utf8')).toContain('Sitemap: https://interesting-rocks.org/sitemap.xml')
    const sitemap = readFileSync(join(OUT, 'sitemap.xml'), 'utf8')
    for (const p of ['/', '/map/', '/credits/', '/support/']) expect(sitemap).toContain(`<loc>https://interesting-rocks.org${p}</loc>`)
  })

  test('has the pages written out as HTML, not left to the browser', () => {
    const home = readFileSync(join(OUT, 'index.html'), 'utf8')
    expect(home).toContain('Ask to join by email')
    expect(home).toContain('in beta testing on Android')
    expect(home).toContain('iPhone app to follow')
    expect(home).toContain('<title>')
    expect(readFileSync(join(OUT, 'credits/index.html'), 'utf8')).toContain('Credits and licences')
    expect(readFileSync(join(OUT, '404.html'), 'utf8')).toContain('Page not found')
  })

  test('copies the data from the repository: layers.json (with the glyph the app draws for each layer), every tier 1 file and the photos, and nothing of tier 2', () => {
    const data = join(OUT, 'map', 'data')
    // the layer list is the repository's, but for the layers the app draws with another glyph than their data names
    const drawn = JSON.parse(readFileSync(join(REPO, 'core/src/icons/layer-glyphs.json'), 'utf8')) as Record<string, string>
    const listed = JSON.parse(readFileSync(join(REPO, 'data/layers.json'), 'utf8')) as { key: string; icon: string }[]
    expect(JSON.parse(readFileSync(join(data, 'layers.json'), 'utf8'))).toEqual(listed.map((l) => (Object.hasOwn(drawn, l.key) ? { ...l, icon: drawn[l.key] } : l)))
    for (const l of LAYERS) for (const f of tier1Files(l)) {
      const copy = join(OUT, 'map', f.file)
      expect(existsSync(copy), f.file).toBe(true)
      expect(statSync(copy).size, f.file).toBe(statSync(join(REPO, f.file)).size)
    }
    const files = readdirSync(join(data, 'layers'))
    expect(files.length).toBe(LAYERS.length)
    expect(files.every((f) => f.endsWith('-1.json'))).toBe(true)
    expect(readdirSync(join(data, 'photos', 'geograph')).length).toBe(readdirSync(join(REPO, 'data/photos/geograph')).length)
  })

  test('draws Listed buildings as two old houses and Museums and galleries as the classical front, as the app does (the owner, 10 December 2026: the listed building pin "looks too much like a museum")', () => {
    const shown = JSON.parse(readFileSync(join(OUT, 'map', 'data', 'layers.json'), 'utf8')) as { key: string; icon: string }[]
    const icon = (key: string) => shown.find((l) => l.key === key)!.icon
    expect(icon('listed')).toBe('houses')
    expect(icon('museums')).toBe('columns')
    expect(icon('plaques')).toBe('plaque')
    expect(new Set(shown.map((l) => l.icon)).size).toBe(shown.length)
    // the home page's band of pins is written out with the drawings themselves: the two houses are there, the picture frame is gone
    const home = readFileSync(join(OUT, 'index.html'), 'utf8')
    expect(home).toContain('M1.2 10.8V6.3L3.6 3.9 5.6 5.9V4.4L8.2 1.8l2.6 2.6v6.4z')
    expect(home).toContain('M1.2 4.2 6 1.4l4.8 2.8z')
    expect(home).not.toContain('M3 8.6l2.2-2.8 1.6 1.7 1.2-1.1L9 8.6z')
  })

  test('holds no address of a font service, a script host or an analytics service', () => {
    const bad = /googleapis|gstatic|unpkg|cdn\.|googletagmanager|google-analytics|plausible|fonts\.bunny|jsdelivr|cloudflareinsights/i
    const scan = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name)
      if (e.isDirectory()) return e.name === 'data' ? [] : scan(p)
      return /\.(html|js|css|json|txt|xml)$/.test(e.name) && bad.test(readFileSync(p, 'utf8')) ? [p] : []
    })
    expect(scan(OUT)).toEqual([])
  })

  test('the Android call has three states, chosen by two configuration values that count only as Google Play addresses', async () => {
    const { androidCall, BETA_MAILTO } = await import('../app/lib/store')
    const invite = { state: 'invite', href: BETA_MAILTO }
    expect(BETA_MAILTO).toMatch(/^mailto:hello@interesting-rocks\.org\?subject=[^&]+&body=/)
    // by invitation: neither value, or values that are not Google Play addresses
    expect(androidCall('')).toEqual(invite)
    expect(androidCall('', '')).toEqual(invite)
    expect(androidCall('https://example.com/store')).toEqual(invite)
    expect(androidCall('http://play.google.com/store/apps/details?id=a.b')).toEqual(invite)
    expect(androidCall('', 'https://example.com/play.google.com/apps/testing/a.b')).toEqual(invite)
    expect(androidCall('', 'http://play.google.com/apps/testing/a.b')).toEqual(invite)
    expect(androidCall('', 'https://play.google.com/')).toEqual(invite)
    // a public join link for the beta
    const beta = 'https://play.google.com/apps/testing/io.github.edwh.interestingrocks'
    expect(androidCall('', beta)).toEqual({ state: 'beta', href: beta })
    expect(androidCall('https://example.com/store', ` ${beta} `)).toEqual({ state: 'beta', href: beta })
    // the store listing, which wins over the beta link
    const url = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'
    expect(androidCall(url)).toEqual({ state: 'link', href: url })
    expect(androidCall(url, beta)).toEqual({ state: 'link', href: url })
  })
})
