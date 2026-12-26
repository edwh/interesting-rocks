import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { api, apiWith, control, hostRequests, nav, testid } from './support/harness'
import { reloadApp, startOnMap } from './support/map'
import { controlNetwork } from './support/net'
import { repoRoot } from './support/ports'

// Updating the places over the network (ux.md S-19, data.md 8 and 11, testing.md 4.3 BE-DATA): the app ships with
// fixture v1 and the harness's data address serves v1, v2 or one of the failure scenarios. A test marks places of v1
// through the debug link (as the emulator scripts do), turns the data address to a scenario, and works the data page
// as a person would. Every word checked is the catalogue's, read from core/text/en-GB.json.

const TEXT = JSON.parse(readFileSync(join(repoRoot(), 'core', 'text', 'en-GB.json'), 'utf8')) as Record<string, string>
const say = (key: string, vars: Record<string, string | number> = {}): string => {
  const s = TEXT[key]
  if (s === undefined) throw new Error(`no text ${key}`)
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]))
}

type Role = { id: string; name: string; layer: string }
const roles = (v: 'v1' | 'v2'): Record<string, Role> => JSON.parse(readFileSync(join(repoRoot(), 'core', 'fixtures', 'places', v, 'roles.json'), 'utf8'))
const manifest = (v: 'v1' | 'v2') => JSON.parse(readFileSync(join(repoRoot(), 'build', 'fixture-data', v, 'manifest.json'), 'utf8')) as { counts: { places: number }; dataVersion: string }
const R1 = roles('v1')
const R2 = roles('v2')
const COUNT1 = say('data.count', { n: manifest('v1').counts.places.toLocaleString('en-GB') })
const COUNT2 = say('data.count', { n: manifest('v2').counts.places.toLocaleString('en-GB') })
/** "Places updated: 269 places" (the date follows). */
const DONE2 = say('data.done', { n: manifest('v2').counts.places.toLocaleString('en-GB'), date: '@' }).split(', ')[0]!

async function scenario(page: Page, s: string): Promise<void> {
  await control(page, 'data', { scenario: s })
}

/** How many times the app has asked the data address for its manifest. */
async function manifestAsks(page: Page): Promise<number> {
  return (await hostRequests(page)).filter((r) => r.path === '/__data__/manifest.json').length
}

async function mark(page: Page, id: string): Promise<void> {
  await apiWith(page, (a, u) => (a as { openLink(u: string): Promise<void> }).openLink(u), `interestingrocks://debug/mark?id=${id}&as=visited`)
}

/** Starts on v1 with the data address serving v1, and waits for the start-up check (the sync engine's data-update job). */
async function startOnV1(page: Page, o: { keepDb?: boolean } = {}): Promise<void> {
  await scenario(page, 'v1')
  await page.request.delete('/__control__/requests')
  await startOnMap(page, { hooks: o.keepDb ? { keepDb: true } : {} })
  await expect.poll(() => manifestAsks(page), { message: 'the check for new places at start' }).toBeGreaterThan(0)
}

/** The data page, with "Ask me first" chosen so that a check offers and only Update now downloads. */
async function dataPageAskFirst(page: Page): Promise<void> {
  await nav(page, '/settings/data')
  await expect(testid(page, 'data-page')).toBeVisible()
  await testid(page, 'data-mode').getByLabel(say('data.mode_ask')).check()
}

async function checkAndOffer(page: Page): Promise<void> {
  await testid(page, 'data-check').click()
  await expect(testid(page, 'data-update')).toBeVisible()
}

const status = (page: Page) => testid(page, 'data-status')
const line = (page: Page) => testid(page, 'data-line')

test.describe('updating the places', () => {
  // The data address is the host's, shared by every test file: the others expect the snapshot the app shipped with.
  test.afterEach(async ({ page }) => {
    await scenario(page, 'v1')
  })

  test('BE-DATA-01 an update from v1 to v2 keeps every mark: the moved and renamed places stay, the aliased one follows its new id, the removed one is kept by its snapshot and listed with its choices, the uncertain guess asks [REQ-05][REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnV1(page)
    const marked = [R1.moved20!, R1.moved200!, R1.renamed!, R1.layerMoved!, R1.removedAlone!, R1.removedTwoCandidates!]
    for (const r of marked) await mark(page, r.id)

    await dataPageAskFirst(page)
    await expect(status(page)).toContainText(COUNT1)
    await scenario(page, 'v2')
    await checkAndOffer(page)
    await expect(line(page)).toContainText(say('data.available', { size: '@' }).split('@')[0]!)
    await testid(page, 'data-update').click()
    await expect(line(page)).toContainText(DONE2, { timeout: 30_000 })
    await expect(status(page)).toContainText(COUNT2)
    await expect(testid(page, 'snackbar').first()).toBeVisible()

    // The data page: the removed place with Keep, Find it and Relink; the uncertain guess with its question.
    await expect(testid(page, 'data-gone')).toContainText(say('data.gone.head'))
    const removed = testid(page, `gone-row-${R1.removedAlone!.id}`)
    await expect(removed).toContainText(R1.removedAlone!.name)
    await expect(removed.getByTestId('gone-keep')).toBeVisible()
    await expect(removed.getByTestId('gone-find')).toBeVisible()
    await expect(removed.getByTestId('gone-relink')).toBeVisible()
    const unsure = testid(page, `gone-row-${R1.removedTwoCandidates!.id}`)
    await expect(unsure).toContainText(say('data.gone.confirm_head'))

    // Your places: every mark is there, under the id it has now.
    await nav(page, '/places')
    await expect(testid(page, 'page-places')).toBeVisible()
    const rows = testid(page, 'places-rows')
    for (const id of [R2.moved20!.id, R2.moved200!.id, R2.renamed!.id, R2.layerMovedTo!.id, R1.removedAlone!.id, R2.candidateNear!.id]) {
      await expect(rows.getByTestId(`places-row-${id}`), id).toBeVisible()
    }
    await expect(rows.getByTestId(`places-row-${R1.layerMoved!.id}`)).toHaveCount(0)
    await expect(rows.getByTestId(`places-row-${R2.renamed!.id}`)).toContainText(R2.renamed!.name)
    await expect(rows.getByTestId(`places-row-${R1.removedAlone!.id}`)).toHaveAttribute('data-removed', 'true')
    await expect(rows.locator('[data-testid^=places-row-]')).toHaveCount(marked.length)
  })

  for (const [name, s, words] of [
    // data.md 11 (the plugin notes): a body cut short before its Content-Length is `io`; a clean end at the wrong length is `size`
    ['a truncated download', 'truncated', 'data.failed_io'],
    ['a download whose hash does not match', 'corrupt-sha', 'data.failed_hash'],
    ['a damaged compressed file', 'corrupt-gz', 'data.failed_hash'],
  ] as const) {
    test(`BE-DATA-0${s === 'truncated' ? 2 : s === 'corrupt-sha' ? 3 : 4} ${name} leaves the old places in use and says so with Try again [REQ-05]`, async ({ page, context }) => {
      await controlNetwork(context)
      await startOnV1(page)
      await mark(page, R1.removedAlone!.id)
      await dataPageAskFirst(page)
      await scenario(page, s)
      await checkAndOffer(page)
      await testid(page, 'data-update').click()
      await expect(testid(page, 'data-retry')).toBeVisible({ timeout: 30_000 })
      await expect(line(page)).toHaveText(say(words))
      await expect(status(page)).toContainText(COUNT1)
      // the old places still work: the saved place is still a place on the map, not one that left it
      await expect(testid(page, 'data-gone')).toHaveCount(0)
      expect(await api(page, (a) => (a as { stage(): string }).stage())).not.toBe('fatal')
    })
  }

  test('BE-DATA-05 a manifest that needs a newer app leaves the places as they are and says to update the app [REQ-05]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnV1(page)
    await dataPageAskFirst(page)
    await scenario(page, 'old-schema')
    await testid(page, 'data-check').click()
    await expect(line(page)).toHaveText(say('data.incompatible'))
    await expect(testid(page, 'data-update')).toHaveCount(0)
    await expect(status(page)).toContainText(COUNT1)
  })

  test('BE-DATA-06 nothing at the data address: the check says it could not check, and the places stay [REQ-05]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnV1(page)
    await dataPageAskFirst(page)
    await scenario(page, 'missing')
    await testid(page, 'data-check').click()
    await expect(line(page)).toHaveText(say('data.failed_check'))
    await expect(status(page)).toContainText(COUNT1)
  })

  test('BE-DATA-07 a reload in the middle of an install starts cleanly on the old places, and the update then goes through [REQ-05][REQ-09]', async ({ page, context }) => {
    await controlNetwork(context)
    await startOnV1(page, { keepDb: true })
    await mark(page, R1.layerMoved!.id)
    await dataPageAskFirst(page)
    await scenario(page, 'slow')
    await checkAndOffer(page)
    await testid(page, 'data-update').click()
    await expect(testid(page, 'data-progress')).toBeVisible()
    await reloadApp(page)
    await nav(page, '/settings/data')
    await expect(status(page)).toContainText(COUNT1)
    expect(await api(page, (a) => (a as { stage(): string }).stage())).not.toBe('fatal')
    await expect(testid(page, 'data-retry')).toHaveCount(0)

    await scenario(page, 'v2')
    await testid(page, 'data-check').click()
    // "Ask me first" was kept across the reload: the check offers
    await expect(testid(page, 'data-update')).toBeVisible()
    await testid(page, 'data-update').click()
    await expect(status(page)).toContainText(COUNT2, { timeout: 30_000 })
    await nav(page, '/places')
    await expect(testid(page, 'places-rows').getByTestId(`places-row-${R2.layerMovedTo!.id}`)).toBeVisible()
  })

  test('BE-DATA-09 "New on the map" stays until it is closed: past the time of any snackbar and over a restart; it says how to turn a layer on until all are on; Close puts it away for good [REQ-05]', async ({ page, context }) => {
    await controlNetwork(context)
    await scenario(page, 'v1')
    // what an update that added two layers leaves on the phone (once: the app's own writes must win after that)
    await page.addInitScript(() => {
      if (localStorage.getItem('e2e.seeded') !== null) return
      localStorage.setItem('e2e.seeded', 'yes')
      localStorage.setItem('CapacitorStorage.ir.layers.new', JSON.stringify(['milestones', 'caves']))
    })
    await startOnMap(page, { hooks: { keepDb: true, delays: { toastMs: 100, toastActionMs: 100 } } })
    const note = testid(page, 'banner-new-layers')
    await expect(note).toBeVisible()
    await expect(note.locator('li')).toHaveText(['Milestones and guide posts', 'Caves and show mines'])
    await expect(note).toContainText(say('data.new_layers_on_other'))
    await page.waitForTimeout(1500)
    await expect(note).toBeVisible()

    await reloadApp(page)
    await expect(note).toBeVisible()
    await testid(page, 'map-filters').click()
    await testid(page, 'layer-switch-milestones').click()
    await testid(page, 'filters-done').click()
    await expect(testid(page, 'banner-new-layers-off')).toHaveCount(0)
    await expect(note).toBeVisible()

    await note.getByRole('button', { name: say('common.close') }).click()
    await expect(note).toHaveCount(0)
    await reloadApp(page)
    await expect(testid(page, 'map')).toBeVisible()
    await expect(note).toHaveCount(0)
  })

  test('BE-DATA-08 on an unmetered connection with "Automatically on Wi-Fi", the check at start downloads and switches by itself and says so once [REQ-05]', async ({ page, context }) => {
    await controlNetwork(context)
    await scenario(page, 'v2')
    await startOnMap(page)
    await expect(testid(page, 'snackbar').first()).toContainText(DONE2, { timeout: 30_000 })
    await nav(page, '/settings/data')
    await expect(status(page)).toContainText(COUNT2)
    expect((await hostRequests(page)).filter((r) => r.path.startsWith('/__data__/') && r.path.endsWith('.gz')).length).toBeGreaterThan(0)
  })
})
