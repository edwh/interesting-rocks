import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { api, apiWith, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { closeSheet, drawn, markAsBefore, openCardFromList, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { MAIL_DIR, STATE_DIR, signInAs } from './support/people'
import { serverRows } from './support/serverDb'

// The place card's actions, the photo viewer and Which way? (ux.md S-08, S-09, S-10): what each button hands to the
// phone through the links port, what the viewer shows, and what Which way? says for an injected position and compass
// heading, with a poor fix and with none [REQ-03][REQ-06][REQ-13].

const ANGEL = fixturePlace('angel-of-the-north')

type Opened = [string, string | undefined, string | undefined]

/** The browser's links adapter calls window.open; a test records the calls and lets none through. */
async function spyOnLinks(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __opened: unknown[][]; open: (...a: unknown[]) => null }
    w.__opened = []
    w.open = (...a: unknown[]) => (w.__opened.push(a), null)
  })
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: Opened[] }).__opened)

async function openAngel(page: Page): Promise<void> {
  await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
}

const mapView = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())

test.describe('the place card actions', () => {
  test('BE-CARD-03 Directions and More info go to the phone through the links port; offline, More info says it needs a connection and opens nothing [REQ-03][REQ-05]', async ({ page, context }) => {
    await spyOnLinks(context)
    const net = await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)

    // One Directions button (ux.md S-08): it asks Which way? or the maps app.
    await testid(page, 'card-directions').click()
    await expect(testid(page, 'dialog')).toContainText('Your maps app plans a route there.')
    await testid(page, 'dialog-confirm').click()
    await expect.poll(() => opened(page)).toHaveLength(1)
    // In a browser the maps app is OpenStreetMap at the place; on the phone it is a geo: link (the phone adapter).
    expect((await opened(page))[0]).toEqual([
      `https://www.openstreetmap.org/?mlat=${ANGEL.lat}&mlon=${ANGEL.lon}#map=17/${ANGEL.lat}/${ANGEL.lon}`,
      '_blank',
      'noopener',
    ])

    await testid(page, 'card-more').click()
    await expect.poll(() => opened(page)).toHaveLength(2)
    expect((await opened(page))[1]).toEqual(['https://en.wikipedia.org/wiki/Angel_of_the_North', '_blank', 'noopener'])

    await net.off(page)
    await testid(page, 'card-more').click()
    await expect(testid(page, 'snackbar')).toContainText("You're offline. This link needs a connection.")
    expect(await opened(page)).toHaveLength(2)
    // Directions hands the place to the maps app, which has its own cache; it works offline.
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-confirm').click()
    await expect.poll(() => opened(page)).toHaveLength(3)
  })

  test('BE-CARD-07 a record of the Milestone Society, opened by its link: its credit with a link to the Society\'s website, the photo\'s page on Geograph, and a visit logged there reaches the server under the Society\'s number; Credits thanks the Society [REQ-13][REQ-08]', async ({ page, context, browser }) => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
    test.setTimeout(120_000)
    await spyOnLinks(context)
    await controlNetwork(context)
    await startOnMap(page)
    await signInAs(page, browser, `walker-society-${Date.now()}@example.test`)
    await nav(page, '/')
    const stone = 'mss-zz_test01'
    await apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), `https://interesting-rocks.org/map/#${stone}`)
    const card = testid(page, `card-${stone}`)
    await expect(card).toBeVisible()
    await expect(testid(page, 'card-about')).toHaveText('By the gate of the test field.')
    const credit = testid(page, 'society-credit')
    await expect(credit).toContainText('From the records of The Milestone Society')
    await expect(credit).toContainText('Record ZZ_TEST01')
    await expect(credit).toContainText('Data © The Milestone Society, revised 22 September 2026. Used with permission.')
    await expect(testid(page, 'card-data')).toHaveCount(0)
    // the name says what it is, and the note says when it was last recorded: neither is said twice
    await expect(card.locator('[data-fact=type], [data-fact=seen]')).toHaveCount(0)
    await credit.getByRole('link').click()
    await expect(testid(page, 'card-more')).toHaveText('Photo on Geograph')
    await testid(page, 'card-more').click()
    expect((await opened(page)).map((o) => o[0])).toEqual(['https://www.milestonesociety.co.uk/', 'https://www.geograph.org.uk/photo/1'])

    await testid(page, 'card-log').click()
    await testid(page, 'log-outcome-found').check()
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => serverRows(`SELECT place_id FROM reports WHERE place_id = '${stone}'`).length, { message: 'the visit on the server' }).toBe(1)

    await nav(page, '/settings/credits')
    const thanks = testid(page, 'credits-society')
    await expect(thanks.getByRole('heading')).toHaveText('With thanks to The Milestone Society')
    await expect(thanks).toContainText('Registered charity 1105688.')
  })

  test('BE-CARD-04 the coordinates are copied; the card has no Show on map, and Which way?\'s own closes the card and centres the map on the place at zoom 15 [REQ-03]', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)

    await testid(page, 'card-copy').click()
    await expect(testid(page, 'snackbar')).toContainText('Coordinates copied.')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('54.91412, -1.58952')

    await expect(testid(page, 'card-zoom')).toHaveCount(0)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await testid(page, 'way-map').click()
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    await expect.poll(async () => (await mapView(page)).zoom).toBe(15)
    const v = await mapView(page)
    expect(v.lat).toBeCloseTo(ANGEL.lat, 3)
    expect(v.lon).toBeCloseTo(ANGEL.lon, 3)
    // The place's own pin stands at the middle of the map.
    await expect
      .poll(async () => (await drawn(page)).items.some((i) => i.kind === 'place' && Math.abs(i.lat - ANGEL.lat) < 1e-3 && Math.abs(i.lon - ANGEL.lon) < 1e-3))
      .toBe(true)
  })

  test('BE-CARD-04b Hide switches the place\'s layer off and closes the card; Undo puts the layer back [REQ-04]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)
    const angelDrawn = async () => (await drawn(page)).items.some((i) => Math.abs(i.lat - ANGEL.lat) < 1e-3 && Math.abs(i.lon - ANGEL.lon) < 1e-3)

    await expect(testid(page, 'card-hide')).toHaveText('Hide Antony Gormley')
    await testid(page, 'card-hide').click()
    await expect(testid(page, 'layer-card')).toHaveCount(0)
    await expect(testid(page, 'snackbar')).toContainText('Antony Gormley turned off.')
    await expect.poll(angelDrawn).toBe(false)
    await testid(page, 'snackbar-action').click()
    await expect.poll(angelDrawn).toBe(true)
  })

  test('BE-CARD-05 the photos of a place go round with the arrows, each with its own credit, and are only asked for while online [REQ-13]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)
    await expect(testid(page, 'card-photo-count')).toHaveText('1 / 3')
    await expect(testid(page, 'card-credit')).toContainText('David Wilson Clarke')
    await expect(testid(page, 'card-credit')).toContainText('CC BY 2.5')

    await testid(page, 'card-photo-next').click()
    await expect(testid(page, 'card-photo-count')).toHaveText('2 / 3')
    await expect(testid(page, 'card-credit')).toContainText('Mike Peel')
    await expect(testid(page, 'card-credit')).toContainText('CC BY-SA 4.0')
    await testid(page, 'card-photo-next').click()
    await testid(page, 'card-photo-next').click()
    await expect(testid(page, 'card-photo-count')).toHaveText('1 / 3')
    await testid(page, 'card-photo-prev').click()
    await expect(testid(page, 'card-photo-count')).toHaveText('3 / 3')

    // Only photographs that were looked at were asked for, and only from the public picture host.
    const photos = net.answered.filter((u) => u.includes('wikimedia.org'))
    expect(photos.length).toBeGreaterThanOrEqual(3)
    expect(new Set(photos).size).toBe(photos.length)
    for (const u of photos) expect(new URL(u).hostname, u).toBe('thumb.wikimedia.org')
  })
})

test.describe('the photo viewer', () => {
  test('BE-VIEW-01 the viewer opens at the photo that was showing, zooms between one and four times with its buttons, goes round and keeps the credit [REQ-03][REQ-13]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)
    await testid(page, 'card-photo-next').click()
    await testid(page, 'card-photo').click()
    await expect(testid(page, 'layer-viewer')).toBeVisible()
    await expect(testid(page, 'layer-viewer')).toContainText('Photo 2 of 3')
    await expect(testid(page, 'viewer-photo')).toBeVisible()
    const credit = testid(page, 'layer-viewer').locator('.credit')
    await expect(credit).toContainText('Mike Peel')
    await expect(credit.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', /creativecommons\.org/)

    const scale = () =>
      testid(page, 'viewer-photo').evaluate((el) => {
        const m = /matrix\(([^,]+),/.exec(getComputedStyle(el).transform)
        return m ? Number(m[1]) : 1
      })
    expect(await scale()).toBeCloseTo(1, 2)
    await expect(testid(page, 'viewer-zoom-out')).toBeDisabled()
    for (let i = 0; i < 12; i++) {
      if (await testid(page, 'viewer-zoom-in').isDisabled()) break
      await testid(page, 'viewer-zoom-in').click()
    }
    await expect(testid(page, 'viewer-zoom-in')).toBeDisabled()
    expect(await scale()).toBeCloseTo(4, 2)
    await testid(page, 'viewer-zoom-out').click()
    expect(await scale()).toBeLessThan(4)

    // Next goes on and wraps; a new photo starts at one times.
    await testid(page, 'viewer-next').click()
    await expect(testid(page, 'layer-viewer')).toContainText('Photo 3 of 3')
    expect(await scale()).toBeCloseTo(1, 2)
    await testid(page, 'viewer-next').click()
    await expect(testid(page, 'layer-viewer')).toContainText('Photo 1 of 3')
    await expect(credit).toContainText('David Wilson Clarke')
    await testid(page, 'viewer-prev').click()
    await expect(testid(page, 'layer-viewer')).toContainText('Photo 3 of 3')

    await testid(page, 'viewer-close').click()
    await expect(testid(page, 'layer-viewer')).toHaveCount(0)
    await expect(testid(page, 'layer-card')).toBeVisible()
  })
})

/** The compass the way the Android WebView reports it: alpha counts the other way round (heading = 360 - alpha). */
const heading = (page: Page, deg: number) =>
  page.evaluate((d) => {
    const e = new Event('deviceorientationabsolute') as Event & { alpha: number; absolute: boolean }
    e.alpha = (360 - d) % 360
    e.absolute = true
    window.dispatchEvent(e)
  }, deg)

const arrow = (page: Page) => testid(page, 'bearing-arrow')

/** How far the arrow is turned now, in degrees. */
const rotationOf = async (page: Page): Promise<number> => Number(await arrow(page).getAttribute('data-rotation'))
/** Smallest angle between two compass readings. */
const apart = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180)

/**
 * Faces a direction: the phone's compass sends readings all the time and the app smooths them, so the test does the
 * same, one reading per poll, until the arrow has settled on the turn it expects.
 */
async function faceUntilArrowTurns(page: Page, deg: number, expected: number): Promise<void> {
  await expect
    .poll(async () => {
      await heading(page, deg)
      return apart(await rotationOf(page), expected)
    }, { message: `the arrow turning to ${expected} degrees when facing ${deg}`, timeout: 15_000, intervals: [120] })
    .toBeLessThan(2)
}

test.describe('Which way?', () => {
  test('BE-WAY-02 the arrow points the way from a position and a compass heading; with no compass it is drawn north-up and says so [REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    // A little south of the Angel: it lies due north.
    await context.setGeolocation({ latitude: ANGEL.lat - 0.009, longitude: ANGEL.lon, accuracy: 12 })
    await startOnMap(page)
    await openAngel(page)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'way-distance')).toHaveText(/^0\.[56] mi$/)
    await expect(testid(page, 'way-direction')).toHaveText('north')
    await expect(testid(page, 'way-gps')).toContainText('12')

    // No compass yet: north is at the top and the arrow is at the true bearing.
    await expect(testid(page, 'way-note-northup')).toContainText('No compass found, so north is at the top.')
    await expect(page.locator('svg.rose')).toHaveAttribute('data-north-up', 'true')
    await expect(arrow(page)).toHaveAttribute('data-rotation', '0')

    // Facing east: the place is to the left, so the arrow turns to 270 degrees.
    await faceUntilArrowTurns(page, 90, 270)
    await expect(page.locator('svg.rose')).toHaveAttribute('data-north-up', 'false')
    await expect(testid(page, 'way-note-northup')).toHaveCount(0)
    // Facing north: straight ahead. Facing south: behind. The N of the rose stays on north the whole time.
    await faceUntilArrowTurns(page, 0, 0)
    await faceUntilArrowTurns(page, 180, 180)
    const roseTurn = await testid(page, 'bearing-north').evaluate((el) => (el as unknown as SVGElement).style.transform)
    expect(roseTurn).toMatch(/rotate\((-?1[78]\d|18\d)/)
  })

  test('BE-WAY-03 a poor fix says the distance may be out, and a fix that moves onto the place says "You are here" and offers Mark as visited [REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: ANGEL.lat - 0.02, longitude: ANGEL.lon, accuracy: 120 })
    await startOnMap(page)
    await openAngel(page)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'way-distance')).toHaveText(/^1\.[34] mi$/)
    await expect(testid(page, 'way-note-rough')).toContainText('GPS is rough here (±120 m), so the distance may be out.')
    await expect(testid(page, 'way-status')).toHaveCount(0)

    // A good fix on the place itself.
    await context.setGeolocation({ latitude: ANGEL.lat, longitude: ANGEL.lon, accuracy: 8 })
    await expect(testid(page, 'way-status')).toHaveText('You are here.')
    await expect(testid(page, 'way-hint')).toContainText('Look around.')
    await expect(testid(page, 'way-note-rough')).toHaveCount(0)
    // Signed out (I-25) it goes to the sign-in screen and marks nothing; signed in, the mark is made here (waits for the
    // browser sign-in harness; CT-WAYLAYER-07 and 07b hold both).
    await testid(page, 'way-visit').click()
    await expect(testid(page, 'signin')).toBeVisible()
    await testid(page, 'route-back').click()
    await expect(testid(page, 'page-map')).toBeVisible()
    await openAngel(page)
    await expect(testid(page, 'card-visit-mark')).toBeVisible()
    await expect(testid(page, 'card-visit-done')).toHaveCount(0)
  })

  test('BE-WAY-04 a place whose position is only approximate is reached from further off, and the hint says to look further around [REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await context.grantPermissions(['geolocation'])
    const other = fixturePlace('another-place')
    // 60 m from an approximate place: too far for an exact one (25 m), near enough for this one (100 m).
    await context.setGeolocation({ latitude: other.lat + 0.00054, longitude: other.lon, accuracy: 10 })
    await startOnMap(page)
    await openCardFromList(page, { search: 'another place', id: 'another-place' })
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    await expect(testid(page, 'way-status')).toHaveText('You are here.')
    await expect(testid(page, 'way-hint')).toContainText("only know roughly where this place is")
  })

  test('BE-WAY-05 with no permission the screen says location is off for this app; "Not now" leaves it off and no distance is made up [REQ-06]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await openAngel(page)
    await testid(page, 'card-directions').click()
    await testid(page, 'dialog-third').click()
    // The explanation first; "Not now" leaves location off.
    await expect(testid(page, 'dialog')).toContainText('Show where you are')
    await testid(page, 'dialog-cancel').click()
    await expect(testid(page, 'way-status')).toContainText('Location is off for this app.')
    await expect(testid(page, 'way-distance')).toHaveCount(0)
    await expect(testid(page, 'way-reading')).toHaveCount(0)
    await expect(testid(page, 'bearing-arrow')).toHaveCount(0)
    // Directions and Show on map still work without a position.
    await expect(testid(page, 'way-directions')).toBeVisible()
    await testid(page, 'way-map').click()
    await expect(testid(page, 'layer-way')).toHaveCount(0)
    await expect.poll(async () => (await mapView(page)).zoom).toBe(15)
  })
})

test.describe('the marks on the card', () => {
  // Signed in, a visit marked from the card is announced, can be removed and put back with Undo on the same day: that
  // browser test waits for the harness to sign in through the real server (CT-CARDSHEET-02 and 03 hold it).
  test('BE-CARD-06 signed out (I-25), a visit already on the phone shows its day, and removing it goes to the sign-in screen and keeps it [REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page)
    await markAsBefore(page, ANGEL.id)
    await openAngel(page)
    await expect(testid(page, 'card-signin-note')).toBeVisible()
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    const day = await testid(page, 'card-visit-date').inputValue()
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    await testid(page, 'card-visit-done').click()
    await expect(testid(page, 'signin')).toBeVisible()
    await testid(page, 'route-back').click()
    await expect(testid(page, 'page-map')).toBeVisible()
    await openAngel(page)
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await expect(testid(page, 'card-visit-date')).toHaveValue(day)
    await closeSheet(page)
  })
})
