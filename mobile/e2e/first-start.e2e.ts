import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { startApp, testid, waitBeacon } from './support/harness'
import { controlNetwork } from './support/net'
import { closeSheet, openCardFromList, reloadApp } from './support/map'
import { fakeState, installAlertsPage, installFakePlugin } from './alerts-kit'

// The first start offers nearby alerts (decision I-27, ux.md S-01): after the Welcome sheet, one screen in the words of
// the explanation, "Turn it on" running the whole set-up (I-28) and "Not now" leaving one card for the first Locate. With
// the stand-in for the phone's plugin the other alerts tests use, so the app is the phone app here [REQ-12][REQ-14].

interface Fake {
  calls: string[]
  asked: string[]
  disclosure: number
  status: { state: string }
}
const state = (page: Page) => fakeState<Fake>(page)

/** The phone app with nothing allowed yet, and the browser's own position (for Locate) allowed and somewhere. */
async function phone(context: BrowserContext): Promise<void> {
  await controlNetwork(context)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 54.5, longitude: -3.0, accuracy: 10 })
  await installAlertsPage(context, { geo: 'granted' })
  await installFakePlugin(context)
}

const offer = (page: Page) => testid(page, 'layer-offer')

test.describe('the first start offers nearby alerts', () => {
  test('BE-OFFER-01 a first start shows the offer after the Welcome sheet; Turn it on asks for notifications, then location, with no other tap, and ends with exploring running [REQ-12][REQ-14]', async ({ page, context }) => {
    await phone(context)
    await startApp(page)
    await expect(testid(page, 'layer-welcome')).toBeVisible()
    await waitBeacon(page, 'stage-b-done')
    // Never over the Welcome sheet.
    await expect(offer(page)).toHaveCount(0)
    await testid(page, 'welcome-go').click()

    await expect(offer(page)).toBeVisible()
    await expect(offer(page)).toContainText('Buzz me when I am near something')
    await expect(offer(page)).toContainText('even when the app is closed or the screen is off')
    await expect(testid(page, 'offer-turn-on')).toHaveText('Turn it on')
    await expect(testid(page, 'offer-not-now')).toHaveText('Not now')
    // The offer itself asks nothing.
    expect((await state(page)).calls).not.toContain('requestPermissions')

    await testid(page, 'offer-turn-on').click()
    await expect(offer(page)).toHaveCount(0)
    await expect.poll(async () => (await state(page)).status.state).toBe('running')
    const s = await state(page)
    expect(s.asked).toEqual(['notifications', 'location'])
    expect(s.calls.filter((c) => c === 'requestPermissions' || c === 'start')).toEqual(['requestPermissions', 'requestPermissions', 'start'])
    expect(s.disclosure).toBe(1)
    await expect(testid(page, 'map-stop-exploring')).toBeVisible()

    // Never offered again.
    await reloadApp(page)
    await waitBeacon(page, 'stage-b-done')
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(offer(page)).toHaveCount(0)
  })

  test('BE-OFFER-02 Not now: no question; the card comes at the first Locate, once; the full offer never again, and the menu row stays [REQ-12]', async ({ page, context }) => {
    await phone(context)
    await startApp(page)
    await testid(page, 'welcome-go').click()
    await expect(offer(page)).toBeVisible()
    await testid(page, 'offer-not-now').click()
    await expect(offer(page)).toHaveCount(0)
    expect((await state(page)).calls).not.toContain('requestPermissions')
    await expect(testid(page, 'offer-card')).toHaveCount(0)

    await testid(page, 'map-locate').click()
    await expect(testid(page, 'offer-card')).toBeVisible()
    await expect(testid(page, 'offer-card')).toContainText("Interesting Rocks can buzz when you're near a place, even with the screen off.")
    await testid(page, 'offer-card-no').click()
    await expect(testid(page, 'offer-card')).toHaveCount(0)

    await testid(page, 'map-locate').click()
    await reloadApp(page)
    await waitBeacon(page, 'stage-b-done')
    await expect(offer(page)).toHaveCount(0)
    await testid(page, 'map-locate').click()
    await expect(testid(page, 'offer-card')).toHaveCount(0)
    expect((await state(page)).calls).not.toContain('requestPermissions')

    // The menu row is still the way in.
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'menu-alerts')).toBeVisible()
  })

  test('BE-OFFER-03 the card\'s Turn it on shows the explanation once more, and its Continue runs the whole set-up [REQ-12][REQ-14]', async ({ page, context }) => {
    await phone(context)
    await startApp(page)
    await testid(page, 'welcome-go').click()
    await testid(page, 'offer-not-now').click()
    await testid(page, 'map-locate').click()
    await testid(page, 'offer-card-on').click()
    await expect(offer(page)).toBeVisible()
    await expect(testid(page, 'offer-turn-on')).toHaveText('Continue')
    expect((await state(page)).calls).not.toContain('requestPermissions')
    await testid(page, 'offer-turn-on').click()
    await expect.poll(async () => (await state(page)).status.state).toBe('running')
    expect((await state(page)).asked).toEqual(['notifications', 'location'])
  })

  test('BE-OFFER-06 "Start exploring" is on the map after Not now: a tap gives the explanation, then the phone\'s questions, and exploring runs, and the same button in the same place says Stop exploring; it brings the first one back, and the next tap starts at once [REQ-12][REQ-14]', async ({ page, context }) => {
    await phone(context)
    await startApp(page)
    await testid(page, 'welcome-go').click()
    await expect(offer(page)).toBeVisible()
    await testid(page, 'offer-not-now').click()
    const start = testid(page, 'map-start-exploring')
    await expect(start).toHaveText('Start exploring')
    const where = (await start.boundingBox())!

    await start.click()
    await expect(offer(page)).toBeVisible()
    expect((await state(page)).calls).not.toContain('requestPermissions')
    await testid(page, 'offer-turn-on').click()
    await expect(testid(page, 'map-stop-exploring')).toBeVisible()
    await expect(start).toHaveCount(0)
    expect((await state(page)).asked).toEqual(['notifications', 'location'])
    const stop = testid(page, 'map-stop-exploring')
    await expect(stop).toHaveText('Stop exploring')
    const now = (await stop.boundingBox())!
    expect([Math.round(now.x), Math.round(now.y)]).toEqual([Math.round(where.x), Math.round(where.y)])
    expect(now.height).toBeGreaterThanOrEqual(48)

    // With a sheet open, a tap up there closes the sheet, so the button is not there to be mistaken for one that works
    // (Edward, 28 December 2026: "stop button on map didn't register click").
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(stop).toBeHidden()
    await closeSheet(page)
    await expect(stop).toBeVisible()

    await testid(page, 'map-stop-exploring').click()
    await expect(start).toBeVisible()
    await start.click()
    await expect(testid(page, 'map-stop-exploring')).toBeVisible()
    await expect(offer(page)).toHaveCount(0)
    expect((await state(page)).asked).toEqual(['notifications', 'location'])
  })

  test('BE-OFFER-04 opened by a link: the place, and no offer; the next ordinary start offers it after the Welcome sheet [REQ-12][REQ-03]', async ({ page, context }) => {
    await phone(context)
    await startApp(page, { path: 'angel-of-the-north' })
    await expect(testid(page, 'card-angel-of-the-north')).toBeVisible()
    await waitBeacon(page, 'stage-b-done')
    await expect(offer(page)).toHaveCount(0)

    // (the start put the address back to the map's, so a reload is an ordinary start)
    await reloadApp(page)
    await testid(page, 'welcome-go').click()
    await expect(offer(page)).toBeVisible()
  })

  test('BE-OFFER-05 someone who already has the app (the Welcome sheet seen, no record of the offer) meets it once after the update [REQ-12]', async ({ page, context }) => {
    await phone(context)
    await context.addInitScript(() => {
      if (localStorage.getItem('CapacitorStorage.ir.settings.v1') === null) localStorage.setItem('CapacitorStorage.ir.settings.v1', JSON.stringify({ v: 1, welcomeSeen: true }))
    })
    await startApp(page)
    await expect(testid(page, 'layer-welcome')).toHaveCount(0)
    await expect(offer(page)).toBeVisible()
    await testid(page, 'offer-not-now').click()
    await reloadApp(page)
    await waitBeacon(page, 'stage-b-done')
    await expect(offer(page)).toHaveCount(0)
  })
})
