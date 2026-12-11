import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { POLICY } from '../../core/src/alerts/policy'
import { apiWith, skipUnless, testid } from './support/harness'
import type { FixturePlace } from './support/fixtures'
import { controlNetwork } from './support/net'
import { reloadApp, startOnMap } from './support/map'
import { advanceTime, aloneWell, backToMap, buzzes, decidedFixes, installAlertsPage, northOf, openAlerts, reasons, step } from './alerts-kit'

// The while-the-app-is-open mode (alerts.md section 9, ux.md S-17): positions are injected into the browser, the page's
// clock is moved by the test (a minute per step), and the engine of core/src/alerts decides, as it does in the app.
// Walking south past a lone fixture holy well: the card appears once, the phone buzzes once, Not now and Mark visited do
// what the design says, and a second pass inside the silence period shows nothing [REQ-12][REQ-14].

const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)
const FAR = 900
const lone = (photo?: 'with' | 'without', layer?: 'wells' | 'any'): FixturePlace | null => {
  try {
    return aloneWell({ photo, layer })
  } catch {
    return null
  }
}

/** Starts the app with the position allowed, the while-open mode on, and the first fix (far away) decided. */
async function begin(page: Page, context: BrowserContext, well: FixturePlace, o: { style?: 'quiet'; startMs?: number } = {}): Promise<void> {
  await context.grantPermissions(['geolocation'])
  const far = northOf(well, FAR)
  await context.setGeolocation({ latitude: far.lat, longitude: far.lon, accuracy: 10 })
  await installAlertsPage(context, { geo: 'granted', startMs: o.startMs ?? NOON })
  await startOnMap(page)
  await openAlerts(page)
  if (o.style === 'quiet') await testid(page, 'alerts-style-quiet').check()
  await testid(page, 'alerts-mode-whileOpen').check()
  await testid(page, 'alerts-disclosure-continue').click()
  await expect(testid(page, 'alerts-line')).toHaveText('Buzzes while the app is open.')
  await backToMap(page)
  // The first fix, where the position already is, is decided as soon as the mode is on.
  await expect.poll(() => decidedFixes(page), { message: 'the first fix being decided' }).toBeGreaterThanOrEqual(1)
  await advanceTime(page, 60_000)
}

/** The walk south: 700 m, 450 m, 200 m, then 60 m from the well, a minute apart (about 4 m/s). */
async function walkIn(page: Page, context: BrowserContext, well: FixturePlace): Promise<void> {
  for (const m of [700, 450, 200, 60]) await step(page, context, northOf(well, m))
}

const cards = (page: Page) => page.getByTestId('nearby-card')
const told = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('ir.alerts.state.v1') ?? '{"fired":[]}') as { fired: { placeId: string; firedMs: number; rearmMs: number; left: boolean }[] }).fired)

test.describe('nearby alerts while the app is open', () => {
  test('BE-ALERT-10 walking past a place shows the card once and buzzes once; nothing more on the way out; a second pass inside the silence shows nothing [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await walkIn(page, context, well)

    await expect(cards(page)).toHaveCount(1)
    await expect(testid(page, 'nearby-title')).toHaveText(well.name.length > 60 ? `${well.name.slice(0, 59)}…` : well.name)
    await expect(testid(page, 'nearby-text')).toContainText('south')
    await expect(testid(page, 'nearby-text')).toContainText(/about \d+ yards/)
    expect(await buzzes(page)).toEqual([[...POLICY.buzzPattern]])
    expect(reasons(page).filter((r) => r === 'alert')).toHaveLength(1)

    // On the way out, and away: still one card, still one buzz.
    for (const m of [30, 120, 400, 900]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(1)
    expect(await buzzes(page)).toHaveLength(1)
    expect((await told(page)).map((f) => f.placeId)).toEqual([well.id])

    // Swiped away, and a second pass inside the 14 days: nothing.
    await testid(page, 'nearby-dismiss').click()
    await expect(cards(page)).toHaveCount(0)
    for (const m of [700, 450, 200, 60, 30]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(0)
    expect(await buzzes(page)).toHaveLength(1)
    expect(reasons(page).filter((r) => r === 'alert')).toHaveLength(1)
  })

  test('BE-ALERT-11 Not now closes the card and keeps the place silent for 24 hours, not longer [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await walkIn(page, context, well)
    await expect(cards(page)).toHaveCount(1)

    const before = await page.evaluate(() => (window as unknown as { __alertsTime: { now(): number } }).__alertsTime.now())
    await testid(page, 'nearby-not-now').click()
    await expect(cards(page)).toHaveCount(0)
    const [entry] = await told(page)
    expect(entry?.placeId).toBe(well.id)
    expect(Math.abs((entry as { rearmMs: number }).rearmMs - (before + 24 * 3600 * 1000))).toBeLessThan(5 * 60 * 1000)

    // Away and back within the day: silent.
    for (const m of [600, 900, 450, 200, 60]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(0)

    // A day later: it speaks again.
    await advanceTime(page, 25 * 3600 * 1000)
    for (const m of [900, 450, 200, 60]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(1)
    expect(await buzzes(page)).toHaveLength(2)
  })

  // Signed in, Mark visited writes the visit, says so and closes the card: that browser test waits for the harness to sign in
  // through the real server (the rule is covered by CT-ALERT-51 and 51b).
  test('BE-ALERT-12 signed out (I-25) the card has no Mark visited, keeps Directions and Not now, and the place stays unvisited [REQ-12][REQ-09]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await walkIn(page, context, well)
    await expect(cards(page)).toHaveCount(1)
    await expect(testid(page, 'nearby-visited')).toHaveCount(0)
    await expect(testid(page, 'nearby-directions')).toBeVisible()
    await expect(testid(page, 'nearby-not-now')).toBeVisible()
    await apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), `interestingrocks://place/${well.id}`)
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await expect(testid(page, 'card-visit-done')).toHaveCount(0)
  })

  test('BE-ALERT-13 Directions opens Which way? for that place and the card goes; tapping the card opens the place [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await walkIn(page, context, well)
    await testid(page, 'nearby-directions').click()
    await expect(cards(page)).toHaveCount(0)
    await expect(testid(page, 'layer-way')).toBeVisible()
    await testid(page, 'layer-back').click()

    // The place is told already; start a second walk on another day to get a second card, and tap it.
    await advanceTime(page, 15 * 24 * 3600 * 1000)
    for (const m of [900, 450, 200, 60]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(1)
    await testid(page, 'nearby-open').click()
    await expect(cards(page)).toHaveCount(0)
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(testid(page, `card-${well.id}`)).toBeVisible()
  })

  test('BE-ALERT-14 in quiet hours there is no card and no buzz; with the Quiet style there is a card and no buzz [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well, { startMs: Date.UTC(2026, 11, 9, 23, 0, 0) })
    await walkIn(page, context, well)
    await expect(cards(page)).toHaveCount(0)
    expect(await buzzes(page)).toEqual([])
    expect(reasons(page)).toContain('quiet')
  })

  test('BE-ALERT-15 the Quiet style gives the card with no buzz [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well, { style: 'quiet' })
    await walkIn(page, context, well)
    await expect(cards(page)).toHaveCount(1)
    expect(await buzzes(page)).toEqual([])
  })

  test('BE-ALERT-16 travelling fast gives nothing: a car passing a place does not buzz [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    for (const m of [1800, 1200, 600, 60]) await step(page, context, northOf(well, m), { accuracy: 8 })
    await expect(cards(page)).toHaveCount(0)
    // (the browser may deliver a position twice; the repeat is "stale", so the reason is looked for, not the last line)
    expect(reasons(page)).toContain('speed')
    expect(reasons(page)).not.toContain('alert')
    expect(await buzzes(page)).toEqual([])
  })

  // Slice 1 of trips.md (6.2, 6.4, section 9) as corrected after review 5: after a drive, traffic lights stay quiet and the
  // card of Nearby alerts says why; turning the switch off takes the line away at once (L5); on foot, the place is told
  // once 80 m are walked. The browser gives no speed, so the engine works it out from the positions and the page's
  // clock: ten seconds a step, 15 m/s on the road (seen at 20 s, confirmed 20 s later: driving), still, then 1 m/s.
  test('BE-ALERT-44 quiet at the lights after a drive, with the driving line on the card; the line goes when the switch is turned off; an alert once 80 m are walked, and the line gone [REQ-12] [REQ-21]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await openAlerts(page)
    await expect(testid(page, 'alerts-driving')).toHaveCount(0)
    const go = (north: number) => step(page, context, northOf(well, north), { ms: 10_000 })
    // the drive: 15 m/s, 150 m a step, to the lights 40 m from the well
    for (const m of [1200, 1050, 900, 750, 600, 450, 300, 150, 40]) await go(m)
    // stopped at the lights for a minute (half a metre to and fro, so the browser reports each one)
    for (const m of [40.5, 40, 40.5, 40, 40.5, 40]) await go(m)
    await expect(testid(page, 'alerts-line')).toHaveText('Buzzes while the app is open.')
    const line = 'Quiet while you seem to be driving. Alerts start again once you have walked a little way.'
    await expect(testid(page, 'alerts-driving')).toHaveText(line)
    expect(reasons(page).slice(-6).every((r) => r === 'speed' || r === 'stale')).toBe(true)
    // "Quiet when I am driving" off: the line goes at once, with no new position; on again, it comes back
    await testid(page, 'alerts-vehicle').click()
    await expect(testid(page, 'alerts-vehicle')).toHaveAttribute('aria-checked', 'false')
    await expect(testid(page, 'alerts-driving')).toHaveCount(0)
    await testid(page, 'alerts-vehicle').click()
    await expect(testid(page, 'alerts-vehicle')).toHaveAttribute('aria-checked', 'true')
    await expect(testid(page, 'alerts-driving')).toHaveText(line)
    await backToMap(page)
    await expect(cards(page)).toHaveCount(0)
    // on foot at 1 m/s past the well: the walk can begin at the stop, about 40 m north of the well (the first fix there,
    // whose smoothed speed is still over the gate), and only its two ends are measured (trips.md 6.2)
    const walk = [32, 22, 12, 2, -8, -18, -28, -38, -48]
    for (const m of walk.slice(0, 8)) await go(m)
    await expect(cards(page), 'still quiet 78 m into the walk').toHaveCount(0)
    for (const m of walk.slice(8)) await go(m)
    await expect(cards(page), 'told once 80 m are walked (88 m)').toHaveCount(1)
    expect(await buzzes(page)).toEqual([[...POLICY.buzzPattern]])
    expect(reasons(page).filter((r) => r === 'alert')).toHaveLength(1)
    await openAlerts(page)
    await expect(testid(page, 'alerts-line')).toHaveText('Buzzes while the app is open.')
    await expect(testid(page, 'alerts-driving')).toHaveCount(0)
  })

  test('BE-ALERT-17 a vague position (a 90 metre circle) gives nothing [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    for (const m of [700, 450, 200, 60]) await step(page, context, northOf(well, m), { accuracy: 90 })
    await expect(cards(page)).toHaveCount(0)
    expect(reasons(page)).toContain('accuracy')
    expect(reasons(page)).not.toContain('alert')
  })

  test('BE-ALERT-18 a layer that is not chosen does not buzz; choosing it does [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    await openAlerts(page)
    await testid(page, 'alerts-layers-row').click()
    await testid(page, 'layer-switch-wells').click()
    await testid(page, 'route-back').click()
    await backToMap(page)
    for (const m of [700, 450, 200, 60]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(0)
    await openAlerts(page)
    await testid(page, 'alerts-layers-row').click()
    await testid(page, 'layer-switch-wells').click()
    await testid(page, 'route-back').click()
    await backToMap(page)
    for (const m of [900, 450, 200, 60]) await step(page, context, northOf(well, m))
    await expect(cards(page)).toHaveCount(1)
  })

  test('BE-ALERT-19 online the card shows the first photo with its credit; offline it shows the words only [REQ-12][REQ-13]', async ({ page, context }) => {
    const well = lone('with')
    skipUnless(well !== null, 'the fixture has no lone holy well with a photo')
    const w = well as FixturePlace
    const net = await controlNetwork(context)
    await begin(page, context, w)
    await walkIn(page, context, w)
    await expect(testid(page, 'nearby-photo')).toBeVisible()
    await expect(testid(page, 'nearby-credit')).toContainText(/^Photo: .+, .+, via (Wikimedia Commons|Geograph)$/)
    expect(net.answered.length).toBeGreaterThan(0)

    // Offline, a day on: the same place, words only.
    await testid(page, 'nearby-dismiss').click()
    await net.off(page)
    await advanceTime(page, 15 * 24 * 3600 * 1000)
    for (const m of [900, 450, 200, 60]) await step(page, context, northOf(w, m))
    await expect(cards(page)).toHaveCount(1)
    await expect(testid(page, 'nearby-photo')).toHaveCount(0)
    await expect(testid(page, 'nearby-credit')).toHaveCount(0)
    await expect(testid(page, 'nearby-text')).toBeVisible()
  })

  test('BE-ALERT-21 the mode is kept: after a restart it is on again with no tap, and a walk past a place still shows the card [REQ-12]', async ({ page, context }) => {
    const well = aloneWell()
    await controlNetwork(context)
    await begin(page, context, well)
    const before = decidedFixes(page)
    await reloadApp(page)
    // The first position is decided as soon as the page is up, with no tap on anything.
    await expect.poll(() => decidedFixes(page), { message: 'the first fix after the restart' }).toBeGreaterThan(before)
    await advanceTime(page, 60_000)
    await walkIn(page, context, well)
    await expect(cards(page)).toHaveCount(1)
    expect(await buzzes(page)).toHaveLength(1)
  })

  test('BE-ALERT-20 a place with no photo shows no picture and no credit [REQ-12][REQ-13]', async ({ page, context }) => {
    const well = lone('without', 'any')
    skipUnless(well !== null, 'the fixture has no lone alert place without a photo')
    const w = well as FixturePlace
    await controlNetwork(context)
    await begin(page, context, w)
    await walkIn(page, context, w)
    await expect(cards(page)).toHaveCount(1)
    await expect(testid(page, 'nearby-photo')).toHaveCount(0)
    await expect(testid(page, 'nearby-credit')).toHaveCount(0)
  })
})
