// Which way?'s map in the lower half (ux.md S-10, decision I-75). BE-WAY-06: at 360 x 640 and 390 x 844, light and dark,
// with map pictures and without, everything fits with nothing to scroll and the map shows both the place and the person,
// with the credit. BE-WAY-07: the map asks for new pictures only when its zoom changes, stays where the person drags it,
// and with no connection the arrow, the distance and the map's plain background still work. BE-WAY-08: with large text
// the upper half scrolls and the map keeps its height. The screens are saved in build/way/ (not kept in git).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { closeSheet, openCardFromList, startOnMap } from './support/map'
import { controlNetwork, tilesOf, tileZooms } from './support/net'
import { repoRoot } from './support/ports'

const ANGEL = fixturePlace('angel-of-the-north')
/** A kilometre south of the Angel. */
const SOUTH = { latitude: ANGEL.lat - 0.009, longitude: ANGEL.lon, accuracy: 10 }

const shots = join(repoRoot(), 'build', 'way')
mkdirSync(shots, { recursive: true })

/** A 256 px map picture of pale land crossed by roads, so a screen with map pictures can be told from one without. */
function fakeTile(): Buffer {
  const size = 256
  const raw = Buffer.alloc((size * 3 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const road = x % 64 < 4 || y % 80 < 4
      const o = y * (size * 3 + 1) + 1 + x * 3
      raw[o] = road ? 255 : 232
      raw[o + 1] = road ? 255 : 226
      raw[o + 2] = road ? 255 : 212
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** The network as the other tests have it, with map pictures that show. Returns the addresses asked for. */
async function withTiles(context: BrowserContext) {
  const net = await controlNetwork(context)
  const tile = fakeTile()
  await context.route(/tile\.openstreetmap\.org/, (route) => {
    net.answered.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'image/png', body: tile })
  })
  return net
}

async function openWay(page: Page): Promise<void> {
  await openCardFromList(page, { search: 'angel', id: ANGEL.id })
  await testid(page, 'card-directions').click()
  await expect(testid(page, 'way-distance')).toBeVisible()
  await expect(testid(page, 'way-mapview').locator('.leaflet-container')).toBeVisible()
}

async function box(l: Locator) {
  const b = await l.boundingBox()
  if (b === null) throw new Error('not drawn')
  return b
}

/** Both the place's pin and the person's dot inside the map's box. */
async function bothInView(page: Page): Promise<void> {
  const map = await box(testid(page, 'way-mapview'))
  for (const sel of ['.ir-marker', '.ir-me']) {
    const b = await box(testid(page, 'way-mapview').locator(sel).first())
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    expect(cx, sel).toBeGreaterThan(map.x)
    expect(cx, sel).toBeLessThan(map.x + map.width)
    expect(cy, sel).toBeGreaterThan(map.y)
    expect(cy, sel).toBeLessThan(map.y + map.height)
  }
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)))
  await page.waitForTimeout(400)
}

test.describe('Which way? with its map', () => {
  for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }]) {
    test(`BE-WAY-06 at ${size.width} x ${size.height} the arrow, the distance and the map fit with nothing to scroll; the map shows the place, the person and the credit, light and dark, with and without map pictures [REQ-06][REQ-13]`, async ({ page, context }) => {
      await page.setViewportSize(size)
      const net = await withTiles(context)
      await context.grantPermissions(['geolocation'])
      await context.setGeolocation(SOUTH)
      await startOnMap(page)
      await openWay(page)

      // The browser has no compass: once it has had its two seconds the note says so, and still nothing scrolls.
      await expect(testid(page, 'way-note-northup')).toBeVisible()
      // The upper half does not scroll, and the button is on the screen.
      const top = testid(page, 'way-top')
      await expect.poll(() => top.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
      const button = await box(testid(page, 'way-directions'))
      expect(button.y + button.height).toBeLessThanOrEqual(size.height)
      // The lower half is the map.
      const map = await box(testid(page, 'way-mapview'))
      expect(map.height).toBeGreaterThanOrEqual(size.height * 0.38)
      expect(map.width).toBeCloseTo(size.width, 0)
      await expect(testid(page, 'way-map-credit')).toHaveText('© OpenStreetMap contributors')
      await bothInView(page)
      await expect.poll(() => tilesOf(net.answered).length, { message: 'map pictures asked for' }).toBeGreaterThan(0)
      await expect(testid(page, 'way-map')).toHaveCount(0)

      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await settle(page)
        await page.screenshot({ path: join(shots, `way-${size.width}x${size.height}-${scheme}-tiles.png`) })
      }

      // Online map detail off: the overview map alone, and still the credit.
      await page.emulateMedia({ colorScheme: 'light' })
      await testid(page, 'layer-back').click()
      await closeSheet(page)
      await nav(page, '/settings')
      await testid(page, 'settings-online').click()
      await expect(testid(page, 'settings-online')).toHaveAttribute('aria-checked', 'false')
      await nav(page, '/')
      await openWay(page)
      const asked = tilesOf(net.answered).length
      await bothInView(page)
      await expect(testid(page, 'way-map-credit')).toHaveText('© OpenStreetMap contributors')
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await settle(page)
        await page.screenshot({ path: join(shots, `way-${size.width}x${size.height}-${scheme}-no-tiles.png`) })
      }
      expect(tilesOf(net.answered).length).toBe(asked)
    })
  }

  test('BE-WAY-07 new map pictures only when the zoom changes, in whole steps; a drag holds the map; with no connection the screen still works [REQ-06][REQ-14][REQ-05]', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const net = await withTiles(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(SOUTH)
    await startOnMap(page)
    await openWay(page)
    await expect.poll(() => tilesOf(net.answered).length).toBeGreaterThan(0)
    await settle(page)
    const zooms = new Set(tileZooms(net.answered.slice(-4)))
    expect(zooms.size).toBe(1)
    const z = [...zooms][0] as number
    expect(Number.isInteger(z)).toBe(true)
    // The place in the middle of the map, and the person in view: not centred on them.
    const map = await box(testid(page, 'way-mapview'))
    const pin = await box(testid(page, 'way-mapview').locator('.ir-marker'))
    expect(Math.abs(pin.x + pin.width / 2 - (map.x + map.width / 2))).toBeLessThan(2)
    expect(Math.abs(pin.y + pin.height / 2 - (map.y + map.height / 2))).toBeLessThan(2)

    // A few steps nearer within the same zoom: no new pictures.
    const before = tilesOf(net.answered).length
    for (const d of [0.0089, 0.0088, 0.0087]) {
      await context.setGeolocation({ ...SOUTH, latitude: ANGEL.lat - d })
      await page.waitForTimeout(700)
    }
    expect(tilesOf(net.answered).length).toBe(before)

    // A drag by hand: the map stays where it was put when the next position comes.
    await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
    await page.mouse.down()
    await page.mouse.move(map.x + map.width / 2 + 80, map.y + map.height / 2 + 40, { steps: 5 })
    await page.mouse.up()
    await expect(testid(page, 'way-mapview')).toHaveAttribute('data-by-hand', 'true')
    // Leaflet lets a drag glide on for a moment.
    await page.waitForTimeout(1500)
    const moved = await box(testid(page, 'way-mapview').locator('.ir-marker'))
    await context.setGeolocation({ ...SOUTH, latitude: ANGEL.lat - 0.002 })
    await page.waitForTimeout(1500)
    const after = await box(testid(page, 'way-mapview').locator('.ir-marker'))
    expect(Math.abs(after.x - moved.x)).toBeLessThan(1)
    expect(Math.abs(after.y - moved.y)).toBeLessThan(1)

    // No connection: open again; the arrow, the distance and the map's background are there, and nothing is fetched.
    await testid(page, 'layer-back').click()
    await net.off(page)
    await testid(page, 'card-directions').click()
    await expect(testid(page, 'way-distance')).toBeVisible()
    await expect(testid(page, 'bearing-arrow')).toBeVisible()
    await expect(testid(page, 'way-mapview').locator('.leaflet-container')).toBeVisible()
    await expect(testid(page, 'way-mapview')).toHaveAttribute('data-by-hand', 'false')
    expect(tilesOf(net.refused)).toEqual([])
  })

  test('BE-WAY-08 with larger text the upper half scrolls on its own and the map keeps its height [REQ-06]', async ({ page, context }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await withTiles(context)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ ...SOUTH, accuracy: 120 })
    await startOnMap(page)
    await nav(page, '/settings')
    await testid(page, 'settings-text-size').getByLabel('Largest', { exact: true }).check()
    await nav(page, '/')
    await openWay(page)
    // Two notes: the rough fix, and no compass once it has had its two seconds.
    await expect(testid(page, 'way-note-rough')).toBeVisible()
    await expect(testid(page, 'way-note-northup')).toBeAttached()
    const map = await box(testid(page, 'way-mapview'))
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
    expect(map.height).toBeGreaterThanOrEqual(Math.min(11 * rem, 640 * 0.4) - 1)
    const top = testid(page, 'way-top')
    expect(await top.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
    const button = await box(testid(page, 'way-directions'))
    expect(button.y + button.height).toBeLessThanOrEqual(640)
    await settle(page)
    await page.screenshot({ path: join(shots, 'way-360x640-largest-text.png') })
  })
})
