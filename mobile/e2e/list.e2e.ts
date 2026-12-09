import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { api, apiWith, testid } from './support/harness'
import { fixtureLayers, fixturePlace, metresBetween } from './support/fixtures'
import { headingsOf, readList, rowsOf } from './support/list'
import { closeSheet, openCardFromList, settledCount, startOnMap } from './support/map'

// The list in each of its modes (ux.md S-07, WEB-050 to WEB-056): what is in view, what a search matches, what is near
// a start point, and the wishlist. Each is read by scrolling it to the end, so a place the list only shows after a
// scroll proves that it has no cap [REQ-03][REQ-04][REQ-06].

const view = (page: Page) => api(page, (a) => (a as { map: { view(): { lat: number; lon: number; zoom: number } } }).map.view())
const setView = (page: Page, lat: number, lon: number, zoom: number) =>
  apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, v.zoom), { lat, lon, zoom })
const mapIdle = (page: Page) => api(page, (a) => (a as { map: { idle(): Promise<void> } }).map.idle())

/** The layer names with the manifest order, so a heading "Antony Gormley · 7" can be placed. */
const layerOrder = (): string[] => fixtureLayers().map((l) => l.name)
const layerOfHeading = (text: string): string => text.replace(/\s·\s[\d,]+$/, '')
const countOfHeading = (text: string): number => Number(/·\s([\d,]+)$/.exec(text)?.[1]?.replace(/,/g, ''))

/** The number in a count line such as "182 in view" or "7 matches". */
async function countLine(page: Page): Promise<string> {
  return (await testid(page, 'list-count').first().innerText()).replace(/\s+/g, ' ').trim()
}

test.describe('the list', () => {
  test('BE-LIST-01 in view: every place in view is in the list, under the layer headings in manifest order, the nearest to the centre of the map first in each layer [REQ-03][REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await setView(page, 53.6, -2.2, 6)
    await mapIdle(page)
    const centre = await view(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText(' in view')
    const inView = Number(/^([\d,]+) in view/.exec(await countLine(page))?.[1]?.replace(/,/g, ''))
    expect(inView).toBeGreaterThan(30)
    // The List button and the list say the same number once the map has settled.
    await closeSheet(page)
    await expect.poll(() => settledCount(page)).toBe(inView)
    await testid(page, 'map-list').click()
    const entries = await readList(page)
    const rows = rowsOf(entries)
    // No cap: every place that is in view can be reached by scrolling, and no place twice.
    expect(rows.length).toBe(inView)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)

    // The headings come in the manifest's order and each says how many rows follow it.
    const order = layerOrder()
    const heads = headingsOf(entries)
    const positions = heads.map((h) => order.indexOf(layerOfHeading(h)))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    let at = -1
    let promised = 0
    let seen = 0
    for (const e of entries) {
      if (e.kind === 'heading') {
        expect(seen, 'rows under the heading before').toBe(promised)
        promised = countOfHeading(e.text)
        seen = 0
        at++
      } else {
        seen++
        expect(fixturePlace(e.id).layer, e.id).toBe(fixtureLayers()[order.indexOf(layerOfHeading(heads[at] as string))]?.key)
      }
    }
    expect(seen).toBe(promised)

    // Inside a layer the nearest to the centre of the map comes first.
    const bySection = new Map<string, number[]>()
    let layer = ''
    for (const e of entries) {
      if (e.kind === 'heading') layer = e.text
      else {
        const p = fixturePlace(e.id)
        bySection.set(layer, [...(bySection.get(layer) ?? []), metresBetween(centre, p)])
      }
    }
    expect(bySection.size).toBeGreaterThan(3)
    for (const [heading, metres] of bySection) expect(metres, heading).toEqual([...metres].sort((a, b) => a - b))
  })

  test('BE-LIST-02 search: every typed word must match in any order, the rows are alphabetical inside each layer, and the layers keep the manifest order [REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('north angel')
    await expect(testid(page, 'list-count').first()).toContainText('1 match')
    expect(rowsOf(await readList(page)).map((r) => r.id)).toEqual(['angel-of-the-north'])

    // A word that many places have: alphabetical in each layer, with the matches counted in the line.
    await testid(page, 'list-search').fill('stone')
    await expect(testid(page, 'list-count').first()).not.toHaveText('1 match')
    const line = await countLine(page)
    const n = Number(/^([\d,]+) matches/.exec(line)?.[1]?.replace(/,/g, ''))
    expect(n, line).toBeGreaterThan(3)
    const entries = await readList(page)
    expect(rowsOf(entries)).toHaveLength(n)
    const collator = new Intl.Collator('en-GB')
    let names: string[] = []
    const flush = (): void => {
      expect(names).toEqual([...names].sort(collator.compare))
      names = []
    }
    for (const e of entries) {
      if (e.kind === 'heading') flush()
      else names.push(fixturePlace(e.id).name)
    }
    flush()
    const order = layerOrder()
    const positions = headingsOf(entries).map((h) => order.indexOf(layerOfHeading(h)))
    expect(positions).toEqual([...positions].sort((a, b) => a - b))

    // Clearing the words goes back to what is in view.
    await testid(page, 'list-search').fill('')
    await expect(testid(page, 'list-count').first()).toContainText('in view')
  })

  test('BE-LIST-03 what the filters hide is told, and "Search everything" shows it; the scope goes back to what is shown when the words are cleared [REQ-04]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-gormley').click()
    await closeSheet(page)
    await testid(page, 'map-list').click()
    await testid(page, 'list-search').fill('gormley')

    await expect(testid(page, 'list-count').first()).toContainText('0 matches')
    await expect(testid(page, 'list-hidden-more')).toContainText('7 more places match but are hidden by your filters.')
    await expect(testid(page, 'empty-state')).toContainText('No places match')
    await expect(testid(page, 'list-scope-shown')).toBeChecked()

    await testid(page, 'list-hidden-show').click()
    await expect(testid(page, 'list-scope-all')).toBeChecked()
    await expect(testid(page, 'list-count').first()).toContainText('7 matches')
    await expect(testid(page, 'list-hidden-more')).toHaveCount(0)
    expect(rowsOf(await readList(page))).toHaveLength(7)

    await testid(page, 'list-search').fill('')
    await testid(page, 'list-search').fill('gormley')
    await expect(testid(page, 'list-scope-shown')).toBeChecked()
    await expect(testid(page, 'list-hidden-more')).toBeVisible()
  })

  test('BE-LIST-04 want to visit only: the list holds just the places on the list, without layer switches, and says so when it is empty [REQ-04][REQ-09]', async ({ page }) => {
    await startOnMap(page)
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-wanted').click()
    await closeSheet(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'empty-state')).toContainText('Your list is empty. Open a place and tap "Want to visit" to add it.')
    await closeSheet(page)

    await testid(page, 'map-filters').click()
    await testid(page, 'filters-wanted').click()
    await closeSheet(page)
    for (const [search, id] of [['kelpies', 'kelpies'], ['angel', 'angel-of-the-north']] as const) {
      await openCardFromList(page, { search, id })
      await testid(page, 'card-want').click()
      await expect(testid(page, 'card-want')).toHaveAttribute('aria-pressed', 'true')
      await closeSheet(page)
      await testid(page, 'map-search-chip-clear').click()
    }
    await testid(page, 'map-filters').click()
    await testid(page, 'filters-wanted').click()
    await closeSheet(page)

    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('2 on your list')
    const entries = await readList(page)
    expect(rowsOf(entries).map((r) => r.id).sort()).toEqual(['angel-of-the-north', 'kelpies'])
    for (const r of rowsOf(entries)) expect(r.text, r.id).toContain('On your list')
    await expect(testid(page, 'list-content').locator('[role=switch]')).toHaveCount(0)
    await expect(testid(page, 'list-progress')).toContainText('0 of 2 places shown visited')
  })

  test('BE-LIST-06 places near my position: one section "Nearest first", every row inside the distance and nearest first, and a nearer step shortens it [REQ-04][REQ-06]', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    const here = { latitude: 51.5074, longitude: -0.1278 }
    await context.setGeolocation({ ...here, accuracy: 20 })
    await startOnMap(page)
    await testid(page, 'map-locate').click()
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await expect(testid(page, 'near-label')).toHaveText('Within 10 miles of your location')

    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 10 miles of your location')
    const wide = await readList(page)
    expect(headingsOf(wide)).toEqual([expect.stringMatching(/^Nearest first/)])
    const wideRows = rowsOf(wide)
    expect(wideRows.length).toBeGreaterThan(3)
    const metres = wideRows.map((r) => metresBetween({ lat: here.latitude, lon: here.longitude }, fixturePlace(r.id)))
    expect(metres).toEqual([...metres].sort((a, b) => a - b))
    expect(Math.max(...metres)).toBeLessThan(10 * 1609.344)
    // The strip of layer chips with counts replaces the headings' switches in this mode.
    await expect(testid(page, 'near-chips')).toBeVisible()
    await closeSheet(page)

    // Nearer twice: 7 miles, then 5 miles. The list follows, and its rows stay inside the new distance.
    await testid(page, 'near-nearer').click()
    await testid(page, 'near-nearer').click()
    await expect(testid(page, 'near-label')).toHaveText('Within 5 miles of your location')
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('within 5 miles of your location')
    const narrow = rowsOf(await readList(page))
    expect(narrow.length).toBeGreaterThan(0)
    expect(narrow.length).toBeLessThanOrEqual(wideRows.length)
    const within = narrow.map((r) => metresBetween({ lat: here.latitude, lon: here.longitude }, fixturePlace(r.id)))
    expect(Math.max(...within)).toBeLessThan(5 * 1609.344)
    expect(narrow.map((r) => r.id)).toEqual(wideRows.slice(0, narrow.length).map((r) => r.id))
  })

  test('BE-LIST-07 nothing within the distance says what to do [REQ-04][REQ-06]', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    // In the Atlantic, a long way from every place.
    await context.setGeolocation({ latitude: 45, longitude: -30, accuracy: 20 })
    await startOnMap(page)
    await testid(page, 'map-locate').click()
    await testid(page, 'from-field').click()
    await testid(page, 'from-option-mine').click()
    await testid(page, 'map-list').click()
    await expect(testid(page, 'empty-state')).toContainText('Nothing within this distance. Move the slider further, or turn on more layers.')
  })

  test('BE-LIST-05 the other empty lists say what to do: nothing in view, no match [REQ-03]', async ({ page }) => {
    await startOnMap(page)
    // Open sea, well away from Britain.
    await setView(page, 45, -30, 8)
    await mapIdle(page)
    await testid(page, 'map-list').click()
    await expect(testid(page, 'empty-state')).toContainText('No places in view. Zoom out, move the map or turn on more layers.')
    await testid(page, 'list-search').fill('zzqqxx')
    await expect(testid(page, 'empty-state')).toContainText('No places match. Try another word, or turn on more layers.')
    await expect(testid(page, 'list-count').first()).toContainText('0 matches')
  })
})
