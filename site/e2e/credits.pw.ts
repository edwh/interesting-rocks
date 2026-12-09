import { expect, test } from '@playwright/test'
import { LAYERS, fmt } from './helpers'

// The credits and licences page names every layer with its source, licence and attribution (REQ-19).
test.describe('the credits page', () => {
  test('names every layer with its source, licence and credit', async ({ page }) => {
    await page.goto('/credits/')
    const items = page.getByTestId('credit-layers').locator('> li')
    await expect(items).toHaveCount(LAYERS.length)
    for (const l of LAYERS) {
      const item = page.locator(`[data-layer="${l.key}"]`)
      await expect(item.getByRole('heading', { name: l.name })).toBeVisible()
      await expect(item).toContainText(l.source)
      await expect(item).toContainText(l.licence)
      if (l.attribution) await expect(item).toContainText(l.attribution)
      await expect(item).toContainText(fmt(l.count))
    }
  })

  test('credits the map tiles, the photos, the fonts and the code, and says where the source is', async ({ page }) => {
    await page.goto('/credits/')
    const text = await page.locator('main').innerText()
    expect(text).toContain('OpenStreetMap contributors')
    await expect(page.getByRole('link', { name: 'Open Database Licence' })).toBeVisible()
    for (const f of ['Newsreader', 'IBM Plex Sans', 'IBM Plex Mono']) expect(text).toContain(f)
    expect(text).toContain('SIL Open Font Licence')
    expect(text).toContain('GNU Affero General Public License, version 3')
    await expect(page.locator('#code + p').getByRole('link', { name: 'hello@interesting-rocks.org' })).toHaveAttribute('href', 'mailto:hello@interesting-rocks.org')
    await expect(page.locator('#not-used ~ p', { hasText: 'glad to hear from you' })).toBeVisible()
    expect(text).toMatch(/Wikimedia Commons/)
    expect(text).toMatch(/Geograph/)
    // each licence text of the fonts is on the site
    for (const href of ['/fonts/LICENSES/Newsreader-OFL.txt', '/fonts/LICENSES/IBM-Plex-Sans-OFL.txt', '/fonts/LICENSES/IBM-Plex-Mono-OFL.txt']) {
      expect((await page.request.get(href)).status(), href).toBe(200)
    }
  })

  test('does not name a source that the usage rules say is not allowed as one that is used', async ({ page }) => {
    await page.goto('/credits/')
    const layers = await page.getByTestId('credit-layers').innerText()
    for (const no of ['Atlas Obscura', 'Woodland Trust', 'Megalithic Portal', 'Milestone Society']) expect(layers).not.toContain(no)
  })

  test('links to the privacy notice and to deleting an account', async ({ page }) => {
    await page.goto('/credits/')
    await expect(page.getByRole('link', { name: '/privacy' })).toHaveAttribute('href', '/privacy')
    await expect(page.getByRole('link', { name: '/account/delete' })).toHaveAttribute('href', '/account/delete')
  })
})
