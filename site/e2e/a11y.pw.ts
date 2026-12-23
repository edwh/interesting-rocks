import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { SIZES, SOCIETY_BARE, addSocietyPlaces, answerOutside, waitForMap } from './helpers'

// Names for every control, text contrast, and no sideways scroll at 360 by 740 and at 1280 wide (REQ-19).
const PAGES: [string, string][] = [['home', '/'], ['credits', '/credits/'], ['support', '/support/'], ['map', '/map/'], ['not found', '/no-such-page/'], ['map with a place', '/map/#angel-of-the-north'], ['map with a Milestone Society place', `/map/#${SOCIETY_BARE.id}`]]

test.beforeEach(async ({ context }) => {
  await answerOutside(context)
  await addSocietyPlaces(context)
})

async function ready(page: Page, path: string) {
  await page.goto(path)
  if (path.startsWith('/map/')) await waitForMap(page)
  if (path.includes('#')) await expect(page.getByTestId('card')).toBeVisible()
  await page.waitForLoadState('networkidle')
  // lazy pictures, and the cluster markers drawn on the next frame
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)) } scrollTo(0, 0) })
}

for (const [size, vp] of Object.entries(SIZES)) {
  test.describe(`at ${vp.width} by ${vp.height}`, () => {
    test.use({ viewport: vp })

    for (const [name, path] of PAGES) {
      test(`${name}: no sideways scroll`, async ({ page }) => {
        await ready(page, path)
        const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, inner: innerWidth }))
        expect(w.doc, `${size} document width`).toBeLessThanOrEqual(w.inner)
        expect(w.body).toBeLessThanOrEqual(w.inner)
        if (path.includes('#')) {
          const d = await page.getByTestId('card').evaluate((e) => ({ s: e.scrollWidth, c: e.clientWidth }))
          expect(d.s).toBeLessThanOrEqual(d.c)
        }
      })

      test(`${name}: every control has a name, and the page has one h1 or a labelled card`, async ({ page }) => {
        await ready(page, path)
        const bad = await page.evaluate(() => {
          const visible = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' }
          const nameOf = (e: Element): string => {
            const h = e as HTMLElement
            const aria = h.getAttribute('aria-label'); if (aria?.trim()) return aria.trim()
            const by = h.getAttribute('aria-labelledby'); if (by) { const t = by.split(/\s+/).map((i) => document.getElementById(i)?.textContent || '').join(' ').trim(); if (t) return t }
            if (h.id) { const l = document.querySelector(`label[for="${h.id}"]`); if (l?.textContent?.trim()) return l.textContent.trim() }
            const wrap = h.closest('label'); if (wrap?.textContent?.trim()) return wrap.textContent.trim()
            const t = (h.innerText || h.textContent || '').trim(); if (t) return t
            const img = h.querySelector('img[alt]'); if (img && (img as HTMLImageElement).alt.trim()) return (img as HTMLImageElement).alt.trim()
            return h.getAttribute('title')?.trim() || ''
          }
          const out: string[] = []
          for (const e of document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [tabindex="0"]')) {
            if (!visible(e)) continue
            if (!nameOf(e)) out.push(e.outerHTML.slice(0, 120))
          }
          for (const i of document.querySelectorAll('img')) if (visible(i) && !i.hasAttribute('alt')) out.push('img without alt: ' + i.src)
          for (const d of document.querySelectorAll('dialog[open]')) if (!nameOf(d) && !d.getAttribute('aria-labelledby')) out.push('dialog without a name')
          return out
        })
        expect(bad).toEqual([])
        if (!path.includes('#')) expect(await page.locator('h1').count()).toBeGreaterThanOrEqual(1)
      })

      for (const scheme of ['light', 'dark'] as const) {
        test(`${name}: text contrast of at least 4.5 (3 for large text), ${scheme} colours`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: scheme })
          await ready(page, path)
          const fails = await page.evaluate(() => {
            const parse = (c: string): [number, number, number, number] => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 0]; const p = (m[1] as string).split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1] }
            const over = (f: number[], b: number[]) => [0, 1, 2].map((i) => (f[i] as number) * (f[3] as number) + (b[i] as number) * (1 - (f[3] as number))).concat([1])
            const lum = (c: number[]) => { const l = c.slice(0, 3).map((v) => { const s = (v as number) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * (l[0] as number) + 0.7152 * (l[1] as number) + 0.0722 * (l[2] as number) }
            const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
            const bgOf = (el: Element): number[] | null => {
              // the colour behind the text: the nearest opaque background, blended over what lies beneath; null when a picture is behind
              const stack: number[][] = []
              for (let e: Element | null = el; e; e = e.parentElement) {
                const s = getComputedStyle(e)
                if (s.backgroundImage !== 'none') return null
                const c = parse(s.backgroundColor)
                if (c[3] > 0) { stack.push(c); if (c[3] === 1) break }
              }
              let base: number[] = [255, 255, 255, 1]
              if (getComputedStyle(document.documentElement).colorScheme.includes('dark') || false) base = parse(getComputedStyle(document.body).backgroundColor)
              for (const c of stack.reverse()) base = over(c, base)
              return base
            }
            const out: string[] = []
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
            const seen = new Set<Element>()
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              if (!(n.textContent || '').trim()) continue
              const el = n.parentElement as Element
              if (seen.has(el)) continue
              seen.add(el)
              if (el.closest('#map, noscript, script, style, .leaflet-container')) continue
              const s = getComputedStyle(el)
              const r = el.getBoundingClientRect()
              if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.opacity === '0') continue
              // an element lying under an ancestor with opacity shows paler than its own colour
              let op = 1; for (let e: Element | null = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity)
              const bg = bgOf(el)
              if (!bg) continue
              const fg = parse(s.color)
              const fgOver = over([fg[0], fg[1], fg[2], fg[3] * op], bg)
              const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700
              const large = size >= 24 || (size >= 18.66 && bold)
              const need = large ? 3 : 4.5
              const got = ratio(fgOver, bg)
              if (got < need) out.push(`${(el as HTMLElement).tagName}.${(el as HTMLElement).className} "${(n.textContent || '').trim().slice(0, 30)}" ${got.toFixed(2)} < ${need}`)
            }
            return out
          })
          expect(fails).toEqual([])
        })
      }
    }
  })
}

test.describe('the map on a phone', () => {
  test.use({ viewport: SIZES.phone })
  test('the layers panel opens over the map, has its names, fits the width, and closes', async ({ page }) => {
    await page.goto('/map/')
    await waitForMap(page)
    await expect(page.locator('#mapside')).toBeHidden()
    await page.getByRole('button', { name: 'Layers and search' }).click()
    await expect(page.locator('#mapside')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    await page.locator('[data-layer="wells"]').scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Close the layers' }).click()
    await expect(page.locator('#mapside')).toBeHidden()
  })
})

test.describe('keyboard', () => {
  test('the first stop is the skip link, and the card can be closed with the keyboard', async ({ page }) => {
    await page.goto('/')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused()
    await page.goto('/map/#angel-of-the-north')
    await expect(page.getByTestId('card')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('card')).not.toBeVisible()
  })

  for (const [name, id] of [['a place with photos', 'angel-of-the-north'], ['a Milestone Society place', SOCIETY_BARE.id]]) {
    test(`in the card of ${name}, the Tab key stays in the card and every stop shows the focus ring`, async ({ page }) => {
      await page.goto(`/map/#${id}`)
      const card = page.getByTestId('card')
      await expect(card).toBeVisible()
      const stops = await card.locator('a[href], button').evaluateAll((es) => es.filter((e) => (e as HTMLElement).offsetParent !== null).length)
      expect(stops).toBeGreaterThan(2)
      for (let i = 0; i < stops; i++) {
        await page.keyboard.press('Tab')
        const f = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement
          const s = getComputedStyle(e)
          return { inCard: !!e.closest('dialog'), ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, what: e.outerHTML.slice(0, 90) }
        })
        expect(f.inCard, f.what).toBe(true)
        expect(f.ring, f.what).toBe(true)
      }
    })
  }
})
