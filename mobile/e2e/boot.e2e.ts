import { expect, test } from '@playwright/test'
import { controlNetwork } from './support/net'
import { api, beaconsOf, startApp, testid, waitBeacon } from './support/harness'
import { closeSheet, mapSettled, markAsBefore, openCardFromList, reloadApp, startOnMap } from './support/map'

// The start-up failures architecture.md 6.2 lists: a bundled snapshot that cannot be read gives the plain screen with
// its words and two ways on, and a user database that cannot be opened gives the banner while the app runs
// [REQ-03][REQ-05][REQ-09].

test.describe('start-up failures', () => {
  test('BE-BOOT-06 a damaged bundled snapshot shows the screen that says so, with nothing lost, and "Restore the places" puts it right once the files are good [REQ-05]', async ({ page, context }) => {
    const net = await controlNetwork(context)
    // Every compressed database file arrives with one byte changed: the length is right and the hash is not.
    let damaged = true
    await page.route('**/data/snapshot/*.db.gz', async (route) => {
      const res = await route.fetch()
      const body = await res.body()
      if (!damaged) return route.fulfill({ response: res, body })
      const bad = Buffer.from(body)
      bad[Math.floor(bad.length / 2)] ^= 0xff
      return route.fulfill({ response: res, body: bad })
    })

    await startApp(page, { waitReady: false })
    const screen = testid(page, 'start-screen')
    await expect(screen).toBeVisible()
    await expect(screen.getByRole('heading', { name: "The places couldn't be loaded" })).toBeVisible()
    await expect(screen).toContainText('Nothing has been lost. Your visits, your list and your reports are stored separately from the places.')
    await expect(screen).toContainText('If this keeps happening, close the app and open it again.')
    await expect(testid(page, 'start-retry')).toHaveText('Try again')
    await expect(testid(page, 'start-reinstall')).toHaveText('Restore the places')
    // Not a blank page, and not the map: the screen is an alert, and the technical words are behind a button.
    await expect(screen.getByRole('alert')).toBeVisible()
    await expect(testid(page, 'page-map')).toHaveCount(0)
    await expect(testid(page, 'start-details')).toHaveCount(0)
    await testid(page, 'start-details-toggle').click()
    await expect(testid(page, 'start-details')).toContainText(/open_failed|bundle/)

    // Trying again with the same damaged files fails the same way and says so again.
    await testid(page, 'start-retry').click()
    await expect(screen.getByRole('heading', { name: "The places couldn't be loaded" })).toBeVisible()
    await expect(testid(page, 'page-map')).toHaveCount(0)

    // The files are good again: "Restore the places" puts the bundled snapshot back and the map opens.
    damaged = false
    const stageBBefore = beaconsOf(page).filter((b) => b.name === 'stage-b-done').length
    await testid(page, 'start-reinstall').click()
    await waitBeacon(page, 'app-ready')
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(screen).toHaveCount(0)
    // The start went on as a first start does: the Welcome sheet is said, and the second stage (position permission,
    // connectivity) runs, so the Offline note follows the connection.
    await expect(testid(page, 'layer-welcome')).toBeVisible()
    await expect.poll(() => beaconsOf(page).filter((b) => b.name === 'stage-b-done').length).toBe(stageBBefore + 1)
    await testid(page, 'welcome-go').click()
    await mapSettled(page)
    await net.off(page)
    await expect(testid(page, 'map-offline')).toBeVisible()
  })

  test('BE-BOOT-07 a user database that cannot be opened gives the banner, the app still works, and the stored file is left exactly as it was [REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    // A mark on the phone (from before I-25: signed out the app itself marks nothing).
    await markAsBefore(page, 'angel-of-the-north')
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await closeSheet(page)
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())

    // The stored copy is damaged (it is not a database any more).
    const garbage = await page.evaluate(
      () =>
        new Promise<number[]>((resolve, reject) => {
          const bytes = new Uint8Array(300).map((_, i) => (i * 7 + 3) % 251)
          const open = indexedDB.open('ir-data', 1)
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const tx = open.result.transaction('files', 'readwrite')
            tx.objectStore('files').put(bytes, 'me-db')
            tx.oncomplete = () => resolve(Array.from(bytes))
            tx.onerror = () => reject(tx.error)
          }
        }),
    )
    const stored = () =>
      page.evaluate(
        () =>
          new Promise<number[]>((resolve, reject) => {
            const open = indexedDB.open('ir-data', 1)
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const r = open.result.transaction('files', 'readonly').objectStore('files').get('me-db')
              r.onsuccess = () => resolve(Array.from(new Uint8Array(r.result as ArrayBuffer | Uint8Array)))
              r.onerror = () => reject(r.error)
            }
          }),
      )

    await reloadApp(page)
    await expect(testid(page, 'page-map')).toBeVisible()
    await expect(testid(page, 'start-screen')).toHaveCount(0)
    const banner = testid(page, 'banner-userdb')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText('cannot be saved right now')
    await expect(banner).toContainText('Nothing already saved has been touched.')

    // The note covers no control and not the credit: Filters, List, Locate, the zoom buttons and the attribution stay reachable.
    await mapSettled(page)
    const box = (await banner.boundingBox()) as { x: number; y: number; width: number; height: number }
    for (const id of ['map-filters', 'map-list', 'map-locate', 'map-zoom-in', 'map-zoom-out', 'map-attribution', 'map-menu']) {
      const other = (await testid(page, id).boundingBox()) as { x: number; y: number; width: number; height: number }
      const apart = other.x + other.width <= box.x || box.x + box.width <= other.x || other.y + other.height <= box.y || box.y + box.height <= other.y
      expect(apart, `${id} is not covered by the banner`).toBe(true)
    }

    // The map and the card still work; a mark put on the phone now lives only for this session.
    await markAsBefore(page, 'kelpies', 'wishlist')
    await openCardFromList(page, { search: 'kelpies', id: 'kelpies' })
    await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'true')
    await closeSheet(page)
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())

    // The damaged file is not written over, so a later start can still try it.
    expect(await stored()).toEqual(garbage)
  })

  test('BE-BOOT-08 with a good user database there is no banner, and what was marked is still marked after a restart [REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnMap(page, { hooks: { keepDb: true } })
    await expect(testid(page, 'banner-userdb')).toHaveCount(0)
    // A mark on the phone (from before I-25: signed out the app itself marks nothing; signed in, waits for the harness).
    await markAsBefore(page, 'angel-of-the-north')
    await openCardFromList(page, { search: 'angel', id: 'angel-of-the-north' })
    await expect(testid(page, 'card-visit-done')).toBeVisible()
    await closeSheet(page)
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())
    await reloadApp(page)
    await expect(testid(page, 'banner-userdb')).toHaveCount(0)
    await testid(page, 'map-menu').click()
    await expect(testid(page, 'menu-places')).toContainText('1 visited, 0 on your list')
  })
})
