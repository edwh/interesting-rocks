import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { CDPSession, Page } from '@playwright/test'
import { apiWith, beaconsOf, skipUnless, startApp, testid, waitBeacon } from './support/harness'
import { mapSettled, placesIn, drawn } from './support/map'
import { controlNetwork } from './support/net'
import { isPerfRun } from './support/perfRun'
import { repoRoot } from './support/ports'

// Performance with the full data (testing.md section 8, architecture.md section 13): first start, the points load, a
// filter change, a pan and a zoom, the heap and the DOM, in Chromium at a 4x CPU throttle against the 119,573 places
// of build/app-data/data. Run on its own: `IR_PERF=1 npx playwright test --project=perf`. Each figure is recorded in
// test-results/perf/perf.json with its budget from scripts/app/budgets.json. A budget still marked "target" gives a
// WARN and counts as UNMEASURED, never as a pass; one marked "measured" fails the test when over its limit.

interface Budget {
  id: string
  what: string
  unit: string
  target: number
  limit: number | null
  status: 'target' | 'measured'
}
interface Figure {
  id: string
  what: string
  value: number
  unit: string
  budget: number | null
  limit: number | null
  status: 'ok' | 'WARN' | 'FAIL' | 'recorded'
  basis: 'target' | 'measured' | 'none'
  noisy: boolean
  note?: string
}

const root = repoRoot()
const budgets = (JSON.parse(readFileSync(join(root, 'scripts', 'app', 'budgets.json'), 'utf8')) as { budgets: Budget[] }).budgets
const manifest = JSON.parse(readFileSync(join(root, 'build', 'app-data', 'data', 'manifest.json'), 'utf8')) as { counts: { places: number } }

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] as number
}
const round = (n: number): number => Math.round(n * 10) / 10

/** The machine is too busy for a figure to be promoted from a target to a measured budget. */
const noisy = (): boolean => loadavg()[0] > 0.8 * cpus().length

const figures: Figure[] = []
function record(id: string, what: string, value: number, unit: string, note?: string): void {
  const b = budgets.find((x) => x.id === id)
  const over = b !== undefined && value > (b.status === 'measured' && b.limit !== null ? b.limit : b.target)
  const f: Figure = {
    id,
    what,
    value: round(value),
    unit,
    budget: b?.target ?? null,
    limit: b?.limit ?? null,
    status: b === undefined ? 'recorded' : b.status === 'measured' ? (over ? 'FAIL' : 'ok') : 'WARN',
    basis: b === undefined ? 'none' : b.status,
    noisy: noisy(),
  }
  if (note) f.note = note
  figures.push(f)
}

async function throttle(page: Page, rate: number): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  await cdp.send('Performance.enable')
  return cdp
}

async function heapMb(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.enable')
  await cdp.send('HeapProfiler.collectGarbage')
  const { metrics } = (await cdp.send('Performance.getMetrics')) as { metrics: Array<{ name: string; value: number }> }
  return (metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? NaN) / 1024 / 1024
}

const domInMapPane = (page: Page) => page.evaluate(() => document.querySelector('.leaflet-map-pane')?.querySelectorAll('*').length ?? 0)

/** Moves the map and waits for it to settle; the page's own clock times it. */
const timedMove = (page: Page, lat: number, lon: number, zoom: number) =>
  apiWith(
    page,
    async (a, v) => {
      const api = a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }
      const t0 = performance.now()
      await api.map.setView(v.lat, v.lon, v.zoom)
      return performance.now() - t0
    },
    { lat, lon, zoom },
  )

/** Flips a layer switch in the open Filters sheet and times it until the pins on the map have changed and the map is idle. */
const timedFilter = (page: Page, key: string) =>
  apiWith(
    page,
    async (a, k) => {
      const api = a as { map: { drawn(): { items: Array<{ kind: string; count?: number }> }; idle(): Promise<void> } }
      const total = () => api.map.drawn().items.reduce((s, i) => s + (i.kind === 'cluster' ? (i.count ?? 0) : 1), 0)
      const before = total()
      const t0 = performance.now()
      ;(document.querySelector(`[data-testid="layer-switch-${k}"]`) as HTMLElement).click()
      while (total() === before) {
        if (performance.now() - t0 > 30_000) throw new Error('the pins did not change after the filter')
        await new Promise((r) => requestAnimationFrame(() => r(undefined)))
      }
      const drawnAt = performance.now() - t0
      await api.map.idle()
      return { drawn: drawnAt, idle: performance.now() - t0 }
    },
    key,
  )

test.describe('performance with the full data', () => {
  test('BE-PERF-02 the first start, the points load, a filter change, a pan and a zoom, the heap and the DOM, with the full data at a 4x CPU throttle [REQ-03][REQ-04][REQ-05]', async ({ page, context }) => {
    test.setTimeout(420_000)
    // The site of any other run bundles the small fixture data; this test is for the one that bundles the full data.
    skipUnless(isPerfRun(), 'BE-PERF-02 runs only as the perf project (npx playwright test --project=perf)')
    await controlNetwork(context)
    const cdp = await throttle(page, 4)

    // First start: the bundled full snapshot is unpacked and opened.
    const wall0 = Date.now()
    await startApp(page, { hooks: { keepDb: true } })
    const ready = await waitBeacon(page, 'app-ready', 240_000)
    const pins = await waitBeacon(page, 'pins-ready', 240_000)
    const firstStartMs = Date.now() - wall0
    expect(pins.n, 'every place of the full data is in the points file').toBe(manifest.counts.places)
    record('PERF-05', 'points load plus index build (pins-ready), full data, 4x', pins.ms as number, 'ms')
    record('PERF-B01', 'first start: navigation to pins drawn, wall clock, 4x (browser, snapshot unpacked from the bundle)', firstStartMs, 'ms')
    record('PERF-B02', 'app-ready beacon of the first start, 4x', ready.t, 'ms')
    await testid(page, 'welcome-go').click()
    await mapSettled(page)
    const first = await drawn(page)
    // Highlights only is on at the start: the first tier of the full data, about 33 thousand places in Britain.
    expect(placesIn(first), 'the first tier of the whole country is drawn as clusters and pins').toBeGreaterThan(30_000)

    // Pan and zoom.
    const dom: number[] = [await domInMapPane(page)]
    await timedMove(page, 53.5, -2.2, 9)
    const moves: number[] = []
    const views: Array<[number, number, number]> = [
      [51.5, -0.1, 9],
      [53.5, -2.2, 9],
      [51.5, -0.1, 10],
      [51.5, -0.1, 11],
      [51.5, -0.1, 12],
      [52.5, -1.9, 12],
      [51.5, -0.1, 13],
      [51.5, -0.1, 14],
      [51.5, -0.12, 14],
    ]
    for (const [la, lo, z] of views) {
      moves.push(await timedMove(page, la, lo, z))
      await mapSettled(page)
      dom.push(await domInMapPane(page))
    }
    record('PERF-03', 'pan or zoom to pins drawn, median of nine moves, full data, 4x (includes the 60 ms move debounce)', median(moves), 'ms', `moves: ${moves.map(round).join(', ')} ms`)
    record('PERF-03-max', 'the slowest of those nine moves', Math.max(...moves), 'ms')
    record('PERF-08', 'DOM nodes inside the map pane, most seen over the views', Math.max(...dom), 'nodes', `seen: ${dom.join(', ')}`)

    // A filter change over the whole country.
    await timedMove(page, 54.5, -2.5, 6)
    await mapSettled(page)
    await testid(page, 'map-filters').click()
    await expect(testid(page, 'layer-filters')).toBeVisible()
    // A layer with many places: the one whose switch carries the biggest count.
    const key = 'listed'
    await expect(testid(page, `layer-switch-${key}`)).toBeVisible()
    await timedFilter(page, key) // one to warm the path
    await timedFilter(page, key)
    const drawnMs: number[] = []
    const idleMs: number[] = []
    for (let i = 0; i < 5; i++) {
      const r = (await timedFilter(page, key)) as { drawn: number; idle: number }
      drawnMs.push(r.drawn)
      idleMs.push(r.idle)
    }
    record('PERF-02', 'filter change to new pins drawn, median of five, full data, 4x', median(drawnMs), 'ms', `runs: ${drawnMs.map(round).join(', ')} ms`)
    record('PERF-02-idle', 'filter change to the map idle, median of five', median(idleMs), 'ms')
    await testid(page, 'sheet-close').click()

    // The heap, with the full data loaded and used.
    record('PERF-07', 'JS heap of the main thread after use, full data (the worker is not included)', await heapMb(cdp), 'MB', 'the cluster worker reports no figure here, so this is the main thread only')

    // A search over the whole database, typed to the count line (the 300 ms typing pause is in the figure).
    const open0 = Date.now()
    await testid(page, 'map-list').click()
    await expect(testid(page, 'list-count').first()).toContainText('in view', { timeout: 120_000 })
    record('PERF-B05', 'opening the list over the whole country to its count line, wall clock, 4x', Date.now() - open0, 'ms')
    const t0 = Date.now()
    await testid(page, 'list-search').fill('stone')
    await expect(testid(page, 'list-count').first()).toContainText('matches', { timeout: 120_000 })
    record('PERF-B03', 'typing "stone" to the count of matches, wall clock, 4x (includes the typing pause)', Date.now() - t0, 'ms')
    await testid(page, 'sheet-close').click()

    // A restart: the unpacked data is already on the phone.
    const before = beaconsOf(page).filter((b) => b.name === 'app-ready').length
    const wall1 = Date.now()
    await page.reload()
    await expect.poll(() => beaconsOf(page).filter((b) => b.name === 'app-ready').length, { timeout: 120_000 }).toBe(before + 1)
    await waitBeacon(page, 'stage-b-done', 120_000)
    record('PERF-B04', 'a later start: reload to app-ready, wall clock, 4x', Date.now() - wall1, 'ms')

    // Write what was measured.
    const dir = join(root, 'test-results', 'perf')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'perf.json'), JSON.stringify({ at: new Date().toISOString(), throttle: 4, places: manifest.counts.places, figures }, null, 2) + '\n')
    for (const f of figures) console.log(`PERF ${f.status.padEnd(8)} ${f.id.padEnd(12)} ${String(f.value).padStart(9)} ${f.unit}${f.budget === null ? '' : `  (budget ${f.budget}, ${f.basis})`}${f.noisy ? '  NOISY' : ''}`)
    const failed = figures.filter((f) => f.status === 'FAIL')
    expect(failed.map((f) => `${f.id} ${f.value} ${f.unit} over ${f.limit ?? f.budget}`)).toEqual([])
    expect(figures.length).toBeGreaterThanOrEqual(8)
  })
})
