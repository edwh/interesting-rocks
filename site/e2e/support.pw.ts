import { expect, test } from '@playwright/test'

// The support page (REQ-19): the address Apple's App Store listing gives as the app's support address. It says how to
// get help, how to delete an account, where the privacy notice is and where the places come from, and the footer of
// every page links to it.
test.describe('the support page', () => {
  test('SUP-01 says how to get help: the contact address, as a mail link', async ({ page }) => {
    const res = await page.goto('/support/')
    expect(res?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Help and support')
    const mail = page.locator('#help').locator('..').getByRole('link', { name: 'hello@interesting-rocks.org' })
    await expect(mail.first()).toHaveAttribute('href', 'mailto:hello@interesting-rocks.org')
  })

  test('SUP-02 says how to delete an account, in the app and without it, linking the deletion page', async ({ page }) => {
    await page.goto('/support/')
    const section = page.locator('section', { has: page.locator('#delete') })
    await expect(section).toContainText('open Menu, then Account')
    await expect(section.getByRole('link', { name: /interesting-rocks\.org\/account\/delete/ })).toHaveAttribute('href', '/account/delete')
  })

  test('SUP-03 links to the privacy notice and to the credits page for where the data comes from', async ({ page }) => {
    await page.goto('/support/')
    await expect(page.locator('section', { has: page.locator('#privacy') }).getByRole('link', { name: 'privacy notice' })).toHaveAttribute('href', '/privacy')
    await expect(page.locator('section', { has: page.locator('#data') }).getByRole('link', { name: 'credits and licences page' })).toHaveAttribute('href', '/credits/')
  })

  test('SUP-04 is true of the app: no account is needed to look around, and nearby alerts on iPhone and iPad work only while the app is open', async ({ page }) => {
    await page.goto('/support/')
    const text = await page.locator('main').innerText()
    expect(text).toContain('You do not need an account to look around')
    expect(text).toContain('On iPhone and iPad, nearby alerts work only while the app is open')
    expect(text).not.toContain('!')
    // it promises no reply time and names no other project
    expect(text).not.toMatch(/within \d+ (hours|days)/)
  })

  test('SUP-05 every page with the footer links to it there (the map page has the app bar in its place)', async ({ page }) => {
    for (const p of ['/', '/credits/', '/support/', '/no-such-page/']) {
      await page.goto(p)
      await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Help and support' }), p).toHaveAttribute('href', '/support/')
    }
  })
})
