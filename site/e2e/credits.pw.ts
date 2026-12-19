import { expect, test } from '@playwright/test'
import { LAYERS, MAP_HOSTS, fmt, tier1Places } from './helpers'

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
    await expect(page.locator('#code + p').getByRole('link', { name: 'github.com/edwh/interesting-rocks' })).toHaveAttribute('href', 'https://github.com/edwh/interesting-rocks')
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
    for (const no of ['Atlas Obscura', 'Woodland Trust', 'Megalithic Portal']) expect(layers).not.toContain(no)
  })

  test("thanks the Milestone Society, with its logo, its web address and the data's revision date", async ({ page }) => {
    // The Society's permission of 18 Dec 2026: credit its copyright, link to its website, show the revision date.
    await page.goto('/credits/')
    const box = page.getByTestId('society-credit')
    await expect(box).toContainText('© The Milestone Society')
    await expect(box).toContainText(/revised .*20\d\d/)
    await expect(box.locator('a[href="https://www.milestonesociety.co.uk/"]').first()).toBeVisible()
    await expect(box.locator('img[alt="The Milestone Society"]')).toBeVisible()
    await expect(page.locator('#not-used')).not.toContainText('Milestone Society')
  })

  test('PC-3 what the page says of photos with no named author is true of the photos the map publishes [REQ-19]', async ({ page }) => {
    const nameless = LAYERS.flatMap((l) => tier1Places(l.key))
      .flatMap((p) => p.photos ?? [])
      .filter((ph) => /^(unknown|anonymous)$/i.test(ph.artist.trim()))
    // the build drops a CC photo with no named author (load.mjs F-07, build-layers.mjs), as the page says
    expect(nameless.filter((ph) => /^CC BY/i.test(ph.license))).toEqual([])
    await page.goto('/credits/')
    const text = await page.locator('#photos + p').innerText()
    if (nameless.length) expect(text, `${nameless.length} published photos have no named author`).not.toMatch(/(^|\. )Photos with no named author[^.]*are left out/)
    expect(text).toMatch(/CC BY and CC BY-SA photos with no named author/)
    if (nameless.length) expect(text).toMatch(/public-domain photo may have an unknown author/i)
  })

  test('WS-06 the page names every outside host the map page loads from, and does not say that nothing else comes from another address [REQ-19][REQ-14]', async ({ page }) => {
    await page.goto('/credits/')
    const text = await page.locator('main').innerText()
    expect(text).not.toMatch(/nowhere else on this site loads anything from another address/)
    const privacy = await page.locator('#privacy ~ p').allInnerTexts()
    for (const h of MAP_HOSTS) expect(privacy.join('\n'), h).toContain(h)
  })

  test('links to the privacy notice and to deleting an account', async ({ page }) => {
    await page.goto('/credits/')
    await expect(page.getByRole('link', { name: '/privacy' })).toHaveAttribute('href', '/privacy')
    await expect(page.getByRole('link', { name: '/account/delete' })).toHaveAttribute('href', '/account/delete')
  })
})
