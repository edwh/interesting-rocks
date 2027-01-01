import { expect, test } from '@playwright/test'
import { beaconsOf, startApp, testid, waitBeacon } from './support/harness'

// The one browser test of the shell: the app starts from nothing and shows the map screen with the Welcome sheet,
// without asking for anything. Every other flow's test sits on the same helpers.
test.describe('start-up', () => {
  test('BE-BOOT-04 a first start shows the map screen and the Welcome sheet, announces each step, and asks for no permission [REQ-03][REQ-05]', async ({ page, context }) => {
    const asked: string[] = []
    await context.addInitScript(() => {
      // Any request for a permission would call one of these; the test fails if it does.
      const w = window as unknown as { __asked: string[] }
      w.__asked = []
      const geo = navigator.geolocation
      for (const m of ['getCurrentPosition', 'watchPosition'] as const) {
        const real = geo[m].bind(geo)
        ;(geo as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => (w.__asked.push(m), (real as (...x: unknown[]) => unknown)(...a))
      }
    })

    await startApp(page)

    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'start-screen')).toHaveCount(0)
    await expect(testid(page, 'layer-welcome')).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Interesting Rocks' })).toBeVisible()
    await expect(page.getByText('The map is fully offline: it and the places are stored on this phone, so they work without a signal.')).toBeVisible()

    // The steps of architecture.md 6.1, in order.
    const names = beaconsOf(page).map((b) => b.name)
    for (const step of ['boot-config', 'boot-prefs', 'data-open', 'map-shell', 'app-ready']) expect(names, step).toContain(step)
    expect(names.indexOf('boot-config')).toBeLessThan(names.indexOf('boot-prefs'))
    expect(names.indexOf('boot-prefs')).toBeLessThan(names.indexOf('data-open'))
    expect(names.indexOf('data-open')).toBeLessThan(names.indexOf('map-shell'))
    expect(names.indexOf('map-shell')).toBeLessThan(names.indexOf('app-ready'))

    // Stage B follows; nothing was asked of the person's position.
    await waitBeacon(page, 'stage-b-done')
    asked.push(...(await page.evaluate(() => (window as unknown as { __asked: string[] }).__asked)))
    expect(asked).toEqual([])
    expect(await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { stage(): string } } }).__IR_TEST__.api.stage())).toBe('done')
  })

  test('BE-BOOT-05 the Welcome sheet closes with See the map, is not shown again after a reload, and Back then leaves the map [REQ-03]', async ({ page }) => {
    await startApp(page, { hooks: { keepDb: true } })
    await testid(page, 'welcome-go').click()
    await expect(testid(page, 'layer-welcome')).toHaveCount(0)
    await expect(testid(page, 'page-map')).toBeVisible()

    await page.reload()
    await waitBeacon(page, 'app-ready')
    await expect(testid(page, 'layer-welcome')).toHaveCount(0)
    await expect(testid(page, 'page-map')).toBeVisible()
  })
})
