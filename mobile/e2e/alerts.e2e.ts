import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { testid } from './support/harness'
import { controlNetwork } from './support/net'
import { closeReturnedMenu, reloadApp, startOnMap } from './support/map'
import { collectControls, collectText, contrastViolations, controlViolations, horizontalOverflow } from './support/a11y'
import { backToMap, geoAsked, geoState, geoWillRefuse, installAlertsPage, openAlerts } from './alerts-kit'

// Nearby alerts, the screens (ux.md S-16): the explanation that comes before any permission is asked, the settings, the
// layers that buzz, the help page. The while-open mode with positions is alerts-whileopen.e2e.ts [REQ-12][REQ-14].

const check = (page: Page, id: string) => testid(page, id).check()

test.describe('nearby alerts screens', () => {
  test('BE-ALERT-01 the explanation comes first: the browser is asked nothing until the disclosure\'s Continue, then at once with no other tap; a refusal keeps the mode and shows the settings route only [REQ-12][REQ-14]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context, { geo: 'prompt' })
    await startOnMap(page)
    await openAlerts(page)
    await expect(testid(page, 'alerts-line')).toHaveText('Nearby alerts are off.')
    expect(await geoAsked(page)).toEqual([])

    // Choosing the mode shows the disclosure, in the shorter while-open form; nothing is asked.
    await check(page, 'alerts-mode-whileOpen')
    await expect(testid(page, 'alerts-disclosure')).toBeVisible()
    await expect(testid(page, 'alerts-disclosure')).toContainText('Buzz me when I am near something')
    await expect(testid(page, 'alerts-disclosure')).toContainText('While Interesting Rocks is open')
    await expect(testid(page, 'alerts-disclosure')).not.toContainText('closed or the screen is off')
    expect(await geoState(page)).toBe('prompt')
    expect(await geoAsked(page)).toEqual([])

    // Not now goes back to off, still asking nothing.
    await testid(page, 'alerts-disclosure-cancel').click()
    await expect(testid(page, 'alerts-disclosure')).toHaveCount(0)
    await expect(testid(page, 'alerts-mode-off')).toBeChecked()
    expect(await geoAsked(page)).toEqual([])

    // Again, and Continue: the browser's own question follows by itself (decision I-28), and the person refuses it:
    // refused for good, the mode stays chosen, and the only route is the phone's settings.
    await check(page, 'alerts-mode-whileOpen')
    expect(await geoAsked(page)).toEqual([])
    await geoWillRefuse(page)
    await testid(page, 'alerts-disclosure-continue').click()
    await expect(testid(page, 'alerts-line')).toHaveText("Location is off for this app. Allow it in your phone's settings, then try again.")
    await expect(testid(page, 'alerts-mode-whileOpen')).toBeChecked()
    await expect(testid(page, 'alerts-primary')).toHaveText('Open settings')
    expect(await geoAsked(page)).toEqual(['getCurrentPosition'])
    // It is not asked again.
    await testid(page, 'alerts-primary').click()
    expect(await geoAsked(page)).toEqual(['getCurrentPosition'])
  })

  test('BE-ALERT-02 exploring needs an Android phone: its radio is off and says so, and the while-open radio is there [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAlerts(page)
    await expect(testid(page, 'alerts-mode-exploring')).toBeDisabled()
    await expect(testid(page, 'alerts-mode')).toContainText('Exploring needs an Android phone. "While the app is open" works here.')
    await expect(testid(page, 'alerts-mode-whileOpen')).toBeEnabled()
    // No route to the phone's notification settings in a browser.
    await expect(testid(page, 'alerts-system-row')).toHaveCount(0)
  })

  test('BE-ALERT-03 the settings show the defaults, each change is kept, and a restart still shows them [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAlerts(page)

    // The defaults.
    await expect(testid(page, 'alerts-layers-row')).toContainText('13 of 18 layers')
    for (const id of ['alerts-highlights', 'alerts-unvisited', 'alerts-quiet', 'alerts-lock-names', 'alerts-pictures']) await expect(testid(page, id)).toHaveAttribute('aria-checked', 'true')
    // "Quiet when I am driving" is on by default: the stored includeVehicles false, shown inverted (trips.md 6.1).
    await expect(testid(page, 'alerts-vehicle')).toHaveAttribute('aria-checked', 'true')
    await expect(testid(page, 'alerts-nearness').getByLabel('Normal')).toBeChecked()
    await expect(testid(page, 'alerts-near-hint')).toHaveText('About 110 yards')
    await expect(testid(page, 'alerts-style-vibrate')).toBeChecked()
    await expect(testid(page, 'alerts-quiet-from')).toHaveValue('22:00')
    await expect(testid(page, 'alerts-quiet-to')).toHaveValue('07:00')
    await expect(testid(page, 'alerts-auto-stop')).toHaveValue('0')
    await expect(page.getByText("Places on your list always buzz, unless you've visited them.")).toBeVisible()

    // Changes.
    await testid(page, 'alerts-nearness').getByLabel('Wide').check()
    await expect(testid(page, 'alerts-near-hint')).toHaveText('About 160 yards')
    await check(page, 'alerts-style-quiet')
    await testid(page, 'alerts-highlights').click()
    await testid(page, 'alerts-vehicle').click()
    await testid(page, 'alerts-quiet-from').fill('23:30')
    await testid(page, 'alerts-quiet-to').fill('06:15')
    await testid(page, 'alerts-auto-stop').selectOption('8')

    // Kept across a restart.
    await reloadApp(page)
    await expect(testid(page, 'alerts')).toBeVisible()
    await expect(testid(page, 'alerts-nearness').getByLabel('Wide')).toBeChecked()
    await expect(testid(page, 'alerts-style-quiet')).toBeChecked()
    await expect(testid(page, 'alerts-highlights')).toHaveAttribute('aria-checked', 'false')
    await expect(testid(page, 'alerts-vehicle')).toHaveAttribute('aria-checked', 'false')
    await expect(testid(page, 'alerts-quiet-from')).toHaveValue('23:30')
    await expect(testid(page, 'alerts-quiet-to')).toHaveValue('06:15')
    await expect(testid(page, 'alerts-auto-stop')).toHaveValue('8')

    // Quiet hours off hides the times.
    await testid(page, 'alerts-quiet').click()
    await expect(testid(page, 'alerts-quiet-times')).toHaveCount(0)
  })

  test('BE-ALERT-04 distances in the hints follow the Units setting: yards and mph, then metres and km/h [REQ-12][REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAlerts(page)
    await expect(testid(page, 'alerts-near-hint')).toHaveText('About 110 yards')
    await expect(page.getByText("No alerts while you're going faster than about 13 mph.", { exact: false })).toBeVisible()
    await backToMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-settings').click()
    await testid(page, 'settings-units').getByLabel('Kilometres').check()
    await testid(page, 'route-back').click()
    await closeReturnedMenu(page)
    await openAlerts(page)
    await expect(testid(page, 'alerts-near-hint')).toHaveText('About 100 metres')
    await expect(page.getByText("No alerts while you're going faster than about 22 km/h.", { exact: false })).toBeVisible()
    await testid(page, 'alerts-nearness').getByLabel('Close').check()
    await expect(testid(page, 'alerts-near-hint')).toHaveText('About 75 metres')
  })

  test('BE-ALERT-05 Places that buzz: the 13 defaults are on and the crowded layers off, a change is kept, and the map layers are not touched [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAlerts(page)
    await testid(page, 'alerts-layers-row').click()
    await expect(testid(page, 'alerts-layer-picker')).toBeVisible()
    await expect(page.getByText('These are separate from the layers you see on the map.')).toBeVisible()
    for (const key of ['goldsworthy', 'gormley', 'landart', 'artwork', 'prehistoric', 'wells', 'greenman', 'follies', 'trees', 'caves', 'rocks', 'writers', 'ghostsigns']) {
      await expect(testid(page, `layer-switch-${key}`)).toHaveAttribute('aria-checked', 'true')
    }
    for (const key of ['listed', 'plaques', 'warmemorials', 'milestones', 'museums']) {
      await expect(testid(page, `layer-switch-${key}`)).toHaveAttribute('aria-checked', 'false')
    }
    await testid(page, 'layer-switch-museums').click()
    await testid(page, 'layer-switch-wells').click()
    await expect(testid(page, 'layer-switch-museums')).toHaveAttribute('aria-checked', 'true')
    await expect(testid(page, 'layer-switch-wells')).toHaveAttribute('aria-checked', 'false')

    await testid(page, 'route-back').click()
    await expect(testid(page, 'alerts-layers-row')).toContainText('13 of 18 layers')
    await reloadApp(page)
    await testid(page, 'alerts-layers-row').click()
    await expect(testid(page, 'layer-switch-museums')).toHaveAttribute('aria-checked', 'true')
    await expect(testid(page, 'layer-switch-wells')).toHaveAttribute('aria-checked', 'false')

    // All off and All on.
    await testid(page, 'filters-all-off').click()
    await expect(testid(page, 'layer-switch-museums')).toHaveAttribute('aria-checked', 'false')
    await testid(page, 'filters-all-on').click()
    await expect(testid(page, 'layer-switch-listed')).toHaveAttribute('aria-checked', 'true')
    await testid(page, 'route-back').click()
    await expect(testid(page, 'alerts-layers-row')).toContainText('18 of 18 layers')

    // The map's own layers were never touched: the Filters sheet still has them as the manifest says.
    await backToMap(page)
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'layer-switch-listed')).toHaveAttribute('aria-checked', 'true')
    await expect(testid(page, 'layer-switch-milestones')).toHaveAttribute('aria-checked', 'false')
  })

  test('BE-ALERT-06 Forget which places I have been told about says done; the help page says why exploring stops and what happened lately, with no positions [REQ-12][REQ-14]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAlerts(page)
    await testid(page, 'alerts-forget').click()
    await expect(testid(page, 'alerts-forgot')).toHaveText('Done. Every place can buzz again.')
    await testid(page, 'alerts-help-row').click()
    await expect(testid(page, 'alerts-help')).toContainText('Some phones stop apps that run in the background to save power.')
    await expect(testid(page, 'alerts-help')).toContainText("never asks your phone to lift its battery limits: that's up to you")
    await expect(testid(page, 'alerts-diag-empty')).toHaveText('Nothing to show.')
    await expect(testid(page, 'alerts-help')).toContainText("This list doesn't include any positions.")
    // No route to the battery settings in a browser.
    await expect(testid(page, 'alerts-help-battery')).toHaveCount(0)
    await testid(page, 'route-back').click()
    await expect(testid(page, 'alerts')).toBeVisible()
  })

  test('BE-ALERT-07 the Settings row leads to the real Nearby alerts screen, not the stand-in [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-settings').click()
    await testid(page, 'settings-row-alerts').click()
    await expect(testid(page, 'page-alerts')).toBeVisible()
    await expect(page.getByTestId('page-settings-later-alerts')).toHaveCount(0)
  })

  test('BE-ALERT-08 the Nearby alerts screen, the disclosure and the layer picker: every control has a name and a 48 px target, no text is too faint, nothing scrolls sideways [REQ-12][REQ-03]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context, { geo: 'prompt' })
    await startOnMap(page)
    await openAlerts(page)
    const audit = async (label: string): Promise<void> => {
      const bad = controlViolations(await collectControls(page))
      expect(bad.map((v) => `${v.where}: ${v.detail}`), `${label}: controls without a name or under 48 px`).toEqual([])
      const faint = contrastViolations(await collectText(page), [])
      expect(faint.map((f) => `${f.where} "${f.text}" ${f.ratio} < ${f.needs}`), `${label}: faint text`).toEqual([])
      const { scrollWidth, innerWidth } = await horizontalOverflow(page)
      expect(scrollWidth, `${label} scrolls sideways`).toBeLessThanOrEqual(innerWidth)
    }
    await audit('Nearby alerts')
    await check(page, 'alerts-mode-whileOpen')
    await expect(testid(page, 'alerts-disclosure')).toBeVisible()
    await audit('the disclosure')
    // Continue asks the browser at once (I-28); the person refuses, and the card says so with its one button.
    await geoWillRefuse(page)
    await testid(page, 'alerts-disclosure-continue').click()
    await expect(testid(page, 'alerts-primary')).toHaveText('Open settings')
    await audit('the refusal')
    // After a restart with the location question unanswered (this browser's stand-in starts at "prompt" again), the card
    // has the location explainer and its button.
    await reloadApp(page)
    await expect(testid(page, 'alerts-explainer-title')).toBeVisible()
    await audit('the location explainer')
    await testid(page, 'alerts-layers-row').click()
    await expect(testid(page, 'alerts-layer-picker')).toBeVisible()
    await audit('Places that buzz')
  })
})
