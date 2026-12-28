import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { apiWith, startApp, testid, waitBeacon } from './support/harness'
import { controlNetwork } from './support/net'
import { reloadApp, startOnMap } from './support/map'
import { backToMap, fakeDo, fakeState, installAlertsPage, installFakePlugin, offerNotNow, openAlerts } from './alerts-kit'

// Nearby alerts on the phone's side of the line, with a stand-in for the plugin in the page: what start-up does with the
// plugin (the hand-over in the design's order, the notification outbox drained once into visited marks, the taps of
// notifications opened on a cold start and a warm one) and the set-up flow of exploring, every state of it [REQ-12][REQ-14][REQ-09].

interface Fake {
  calls: string[]
  /** The phone's questions, in order. */
  asked: string[]
  acked: { outbox: string[]; taps: string[] }
  settings: { nearness?: string; units?: string } | null
  disclosure: number
  canMark: boolean | null
  files: unknown
  marks: { visited: string[]; wanted: string[]; hidden: string[] }
  opened: unknown[]
  outbox: unknown[]
  perms: { notifications: string; location: string }
  status: { state: string }
}
const state = (page: Page) => fakeState<Fake>(page)

const ANGEL = 'angel-of-the-north'
const KELPIES = 'kelpies'
const tapOf = (tapId: string, placeIds: string[], over: Record<string, unknown> = {}) => ({ tapId, kind: 'place', placeIds, navigate: false, problem: null, ...over })
const rowOf = (n: number, placeId: string, atMs: number) => ({ id: `row-${n}`, seq: n, action: 'visited' as const, placeId, atMs, alertId: `alert-${n}`, snapshot: null })

test.describe('nearby alerts at start-up, with the plugin', () => {
  test('BE-ALERT-30 start-up hands over in the design order, never asks for a permission by itself, and shows the map first; the offer of alerts follows the Welcome sheet and asks nothing until tapped [REQ-12][REQ-05]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context)
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await expect(testid(page, 'layer-offer')).toBeVisible()
    await offerNotNow(page)
    const s = await state(page)
    const order = s.calls.filter((c) => ['configure', 'setDataFiles', 'drainOutbox', 'setMarks', 'takeTaps', 'getStatus'].includes(c))
    // (the status is read once before, as the map comes up, for its button to start or stop exploring)
    expect(order.slice(0, 7)).toEqual(['getStatus', 'configure', 'setDataFiles', 'drainOutbox', 'setMarks', 'takeTaps', 'getStatus'])
    expect(s.calls).not.toContain('requestPermissions')
    expect(s.calls).not.toContain('start')
    expect(s.settings).toMatchObject({ nearness: 'normal', units: 'mi' })
    expect(s.files).toMatchObject({ dataVersion: expect.any(String), contentHash: expect.any(String) })
    await expect(testid(page, 'page-map')).toBeVisible()
  })

  test('BE-ALERT-31 a tap on a notification that was waiting opens the place on a cold start, once, and is acknowledged [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context, { taps: [tapOf('cold-1', [ANGEL])] })
    // (not startOnMap: the tap opens the place over the Welcome sheet, which a sheet replaces, so there is no Welcome to close)
    await startApp(page)
    await expect(testid(page, `card-${ANGEL}`)).toBeVisible()
    await expect.poll(async () => (await state(page)).acked.taps).toEqual(['cold-1'])
    // Opened by a notification: no offer of alerts over the place (I-27).
    await waitBeacon(page, 'stage-b-done')
    await expect(testid(page, 'layer-offer')).toHaveCount(0)
    // A start from Recents does not replay it.
    await reloadApp(page)
    await waitBeacon(page, 'stage-b-done')
    await expect(testid(page, `card-${ANGEL}`)).toHaveCount(0)
    expect((await state(page)).acked.taps).toEqual(['cold-1'])
  })

  test('BE-ALERT-32 a tap that arrives while the app is open opens the place; the same tap again does nothing; several places open the chooser; a notice opens Nearby alerts [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context)
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)

    await fakeDo(page, (f, a) => (f as { addTap(t: unknown, alive: boolean): void }).addTap(a as unknown as object, true), tapOf('warm-1', [KELPIES]))
    await expect(testid(page, `card-${KELPIES}`)).toBeVisible()
    await page.getByTestId('sheet-close').click()
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    await fakeDo(page, (f, a) => (f as { emit(e: string, p: unknown): void }).emit('notificationTapped', a), tapOf('warm-1', [KELPIES]))
    await expect(testid(page, 'layer-card')).toHaveCount(0)

    await fakeDo(page, (f, a) => (f as { addTap(t: unknown, alive: boolean): void }).addTap(a as unknown as object, true), tapOf('warm-2', [KELPIES, ANGEL], { kind: 'places' }))
    await expect(testid(page, 'layer-chooser')).toBeVisible()
    await expect(page.locator('[data-testid^=chooser-row-]')).toHaveCount(2)

    await fakeDo(page, (f, a) => (f as { addTap(t: unknown, alive: boolean): void }).addTap(a as unknown as object, true), tapOf('warm-3', [], { kind: 'problem', problem: 'location_off' }))
    await expect(testid(page, 'page-alerts')).toBeVisible()
    expect((await state(page)).acked.taps).toEqual(['warm-1', 'warm-2', 'warm-3'])
  })

  // Signed in, the row becomes a visited mark once and is acknowledged: that browser test waits for the harness to sign in
  // through the real server (the rule is covered by AU-ALERT-91 and 91b and AU-ALERT-46d).
  test('BE-ALERT-33 signed out (I-25): the plugin is told marking is not allowed, and a Mark visited left by an older notification writes nothing, is not acknowledged and waits, also after a restart [REQ-12][REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context, { outbox: [rowOf(1, ANGEL, Date.UTC(2026, 11, 8, 15, 0, 0))] })
    await startOnMap(page, { hooks: { keepDb: true } })
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)
    let s = await state(page)
    expect(s.canMark).toBe(false)
    expect(s.acked.outbox).toEqual([])
    expect(s.outbox).toHaveLength(1)
    expect(s.marks.visited).toEqual([])

    await apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), `interestingrocks://place/${ANGEL}`)
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await expect(testid(page, 'card-visit-done')).toHaveCount(0)

    await reloadApp(page)
    await waitBeacon(page, 'stage-b-done')
    s = await state(page)
    expect(s.acked.outbox).toEqual([])
    expect(s.outbox).toHaveLength(1)
  })
})

test.describe('exploring, with the plugin', () => {
  async function chooseExploring(page: Page): Promise<void> {
    await openAlerts(page)
    await expect(testid(page, 'alerts-mode-exploring')).toBeEnabled()
    await testid(page, 'alerts-mode-exploring').check()
  }

  test('BE-ALERT-40 choosing exploring is the only tap (I-28): the disclosure, and after its Continue the notification question, the location question and the start follow by themselves; Exploring, then Stop [REQ-12][REQ-14]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context)
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)
    await chooseExploring(page)

    await expect(testid(page, 'alerts-disclosure')).toBeVisible()
    await expect(testid(page, 'alerts-disclosure')).toContainText('even when the app is closed or the screen is off')
    await expect(testid(page, 'alerts-disclosure')).toContainText('A notice stays on screen the whole time')
    expect((await state(page)).calls).not.toContain('requestPermissions')
    await testid(page, 'alerts-disclosure-continue').click()

    // No other tap: each question follows the one before it, then exploring starts.
    await expect(testid(page, 'alerts-running')).toHaveText('Exploring')
    const s = await state(page)
    expect(s.disclosure).toBe(1)
    expect(s.asked).toEqual(['notifications', 'location'])
    expect(s.calls.filter((c) => c === 'requestPermissions' || c === 'start')).toEqual(['requestPermissions', 'requestPermissions', 'start'])
    await expect(testid(page, 'alerts-mode-exploring')).toBeChecked()
    await expect(testid(page, 'alerts-watching')).toHaveText('Watching 12 places within 1 mile.')
    await expect(testid(page, 'alerts-since')).toHaveText('Since 12:00')
    await expect(testid(page, 'alerts-warnings')).toContainText('Battery Saver is limiting location while the screen is off.')
    expect((await state(page)).status.state).toBe('running')

    await testid(page, 'alerts-primary').click()
    await expect(testid(page, 'alerts-line')).toHaveText('Exploring is ready to start.')
    expect((await state(page)).status.state).toBe('off')
  })

  test('BE-ALERT-41 a refusal for good keeps exploring chosen and shows the settings route only; coming back from the settings with notifications allowed carries on by itself to Exploring [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context, { perms: { notifications: 'denied', location: 'precise', locationServices: true }, status: {} })
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)
    await openAlerts(page)
    await testid(page, 'alerts-mode-exploring').check()
    await testid(page, 'alerts-disclosure-continue').click()
    await expect(testid(page, 'alerts-line')).toHaveText("Notifications are off for this app. Allow them in your phone's settings, then try again.")
    await expect(testid(page, 'alerts-mode-exploring')).toBeChecked()
    await expect(testid(page, 'alerts-primary')).toHaveText('Open settings')
    await testid(page, 'alerts-primary').click()
    await expect.poll(async () => (await state(page)).opened).toEqual([{ target: 'notifications' }])
    expect((await state(page)).calls).not.toContain('requestPermissions')

    // The person allows notifications in the phone's settings and comes back to the app.
    await page.evaluate(() => (window as unknown as { __alertsFake: { setPerms(p: unknown): void } }).__alertsFake.setPerms({ notifications: 'granted' }))
    // The browser's visibility is what the app-life port follows: a page that goes hidden and visible again is the return.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(testid(page, 'alerts-running')).toHaveText('Exploring', { timeout: 15_000 })
    expect((await state(page)).calls).not.toContain('requestPermissions')
  })

  test('BE-ALERT-42 with everything allowed, Continue starts exploring at once; a paused plugin shows its line and Carry on exploring, which starts it again; a kill offers the help link [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context, { perms: { notifications: 'granted', location: 'precise', locationServices: true } })
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)
    await openAlerts(page)
    await testid(page, 'alerts-mode-exploring').check()
    await testid(page, 'alerts-disclosure-continue').click()
    await expect(testid(page, 'alerts-running')).toBeVisible()
    expect((await state(page)).calls).not.toContain('requestPermissions')

    await fakeDo(page, (f, a) => (f as { setStatus(p: unknown): void }).setStatus(a), { state: 'paused', pausedReason: 'killed', warnings: [] })
    await expect(testid(page, 'alerts-line')).toHaveText('Your phone stopped exploring.')
    await expect(testid(page, 'alerts-primary')).toHaveText('Carry on exploring')
    await expect(testid(page, 'alerts-help-link')).toBeVisible()
    await testid(page, 'alerts-help-link').click()
    await expect(testid(page, 'alerts-help')).toBeVisible()
    await testid(page, 'route-back').click()

    await testid(page, 'alerts-primary').click()
    await expect(testid(page, 'alerts-running')).toHaveText('Exploring')
    await fakeDo(page, (f, a) => (f as { setStatus(p: unknown): void }).setStatus(a), { state: 'paused', pausedReason: 'restarted' })
    await expect(testid(page, 'alerts-line')).toHaveText('Exploring paused after the phone restarted.')
    await expect(testid(page, 'alerts-help-link')).toHaveCount(0)
  })

  test('BE-ALERT-43 an alert shown by exploring while the app is on screen is the card in the app, not a notification; Not now and settings go to the plugin at once [REQ-12]', async ({ page, context }) => {
    await controlNetwork(context)
    await installAlertsPage(context)
    await installFakePlugin(context, { perms: { notifications: 'granted', location: 'precise', locationServices: true } })
    await startOnMap(page)
    await waitBeacon(page, 'stage-b-done')
    await offerNotNow(page)
    const model = {
      kind: 'single',
      places: [{ placeId: ANGEL, name: 'Angel of the North', layerKey: 'artwork', layerName: 'Public art', kind: null, distanceM: 90, bearingDeg: 0, lat5: 5493, lon5: 0, wanted: false, approx: false }],
      total: 1, title: 'Angel of the North', text: 'Public art, about 100 yards north', bigText: null, lines: [], more: null, photo: null, credit: null,
    }
    await fakeDo(page, (f, a) => (f as { emit(e: string, p: unknown): void }).emit('alertShown', a), { alertId: 'a1', model })
    await expect(testid(page, 'nearby-title')).toHaveText('Angel of the North')
    await expect(page.getByTestId('nearby-card')).toHaveCount(1)
    await testid(page, 'nearby-dismiss').click()
    await expect(page.getByTestId('nearby-card')).toHaveCount(0)

    await openAlerts(page)
    await testid(page, 'alerts-nearness').getByLabel('Close').check()
    await expect.poll(async () => (await state(page)).settings?.nearness).toBe('close')
    await backToMap(page)
  })
})
