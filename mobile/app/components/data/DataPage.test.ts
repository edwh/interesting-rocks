import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { fmtDate, fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { ROUTE } from '~/lib/routes'
import { fx1, fx2, roles, until, updateApp } from '~/lib/data/updateApp.testkit'
import type { Remote } from '~/lib/data/updateApp.testkit'
import { useDataStore } from '~/stores/data'
import { useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import DataPage from './DataPage.vue'
import { fmtMegabytes } from './updateWords'

const R1 = roles('v1')
const R2 = roles('v2')
const wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
})

/** The page over a real data store whose places are fixture v1, with "Ask me first" so nothing downloads by itself. */
async function page(o: { remote?: Remote; marked?: string[] } = {}) {
  const app = updateApp({ remote: o.remote })
  useSettingsStore(app.pinia).values.dataMode = 'ask'
  const data = useDataStore(app.pinia)
  await Promise.all([data.bootOpen(() => undefined), data.openUser()])
  for (const id of o.marked ?? []) {
    const row = (await data.places!.byIds([id]))[0]!
    const layer = data.layers.find((l) => l.idx === row.layer)!.key
    await data.user!.setVisited({ placeId: id, name: row.name, layer, lat5: row.lat5, lon5: row.lon5 }, '2026-11-02', 'local', 1)
  }
  await useMarksStore(app.pinia).attach(data.user as never)
  // the store's own start-up check (no account side here) offers the update
  await until(() => data.update.kind === 'Available' || data.lastResult?.kind === 'Failed')
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push(ROUTE.SETTINGS_DATA)
  const w = mount(DataPage, { global: { plugins: [app.pinia, router], provide: { [SERVICES_KEY as symbol]: app.services } } })
  wrappers.push(w)
  await flushPromises()
  return { w, data, router, ...app }
}

const line = (w: VueWrapper) => w.get('[data-testid=data-line]').text()

describe('DataPage (Places on this phone, over the data store)', () => {
  it('CT-DUP-30 what is on the phone, the offer with its download size, Update now with its progress, and the new count after the switch [REQ-05]', async () => {
    const { w, data } = await page()
    const status = () => w.get('[data-testid=data-status]').text()
    expect(status()).toContain(t('data.count', { n: fmtNumber(fx1.manifest.counts.places) }))
    expect(status()).toContain(t('data.version', { date: fmtDate(fx1.manifest.dataDate, 'long') }))
    expect(status()).toContain(t('data.size', { size: fmtMegabytes(fx1.manifest.db.bytes + fx1.manifest.points.bytes) }))
    expect(line(w)).toBe(t('data.available', { size: fmtMegabytes(fx2.manifest.db.gzipBytes + fx2.manifest.points.gzipBytes) }))
    const seen = new Set<string>()
    const stop = data.$subscribe(() => seen.add(data.update.kind))
    await w.get('[data-testid=data-update]').trigger('click')
    const done = t('data.done', { n: fmtNumber(fx2.manifest.counts.places), date: fmtDate(fx2.manifest.dataDate, 'long') })
    await until(() => line(w) === done)
    stop()
    expect([...seen]).toEqual(expect.arrayContaining(['Staging', 'Reconciling', 'Switching']))
    expect(data.dataVersion).toBe(fx2.manifest.dataVersion)
    expect(status()).toContain(t('data.count', { n: fmtNumber(fx2.manifest.counts.places) }))
    expect(w.find('[data-testid=data-update]').exists()).toBe(false)
  })

  it('CT-DUP-31 Not now puts the offer away until the next check, which shows it again [REQ-05]', async () => {
    const { w } = await page()
    await w.get('[data-testid=data-later]').trigger('click')
    expect(line(w)).toBe('')
    expect(w.find('[data-testid=data-update]').exists()).toBe(false)
    await w.get('[data-testid=data-check]').trigger('click')
    await until(() => w.find('[data-testid=data-update]').exists())
  })

  it('CT-DUP-32 a damaged download says so with Try again, and the places on the phone stay as they were [REQ-05]', async () => {
    const { w, data } = await page({ remote: 'damaged' })
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.lastResult?.kind === 'Failed')
    await flushPromises()
    expect(line(w)).toBe(t('data.failed_hash'))
    expect(w.find('[data-testid=data-retry]').exists()).toBe(true)
    expect(data.dataVersion).toBe(fx1.manifest.dataVersion)
  })

  it('CT-DUP-33 with nothing at the data address, Check for updates says it could not check [REQ-05]', async () => {
    const { w } = await page({ remote: 'none' })
    await w.get('[data-testid=data-check]').trigger('click')
    await flushPromises()
    await until(() => line(w) === t('data.failed_check'))
  })

  it('CT-DUP-34 after an update, a saved place that left the map is listed; Keep takes it off the page and leaves it on the lists [REQ-05][REQ-09]', async () => {
    const { w, data, pinia } = await page({ marked: [R1.removedAlone!.id] })
    expect(w.find('[data-testid=data-gone]').exists()).toBe(false)
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => w.find(`[data-testid=gone-row-${R1.removedAlone!.id}]`).exists())
    const row = w.get(`[data-testid=gone-row-${R1.removedAlone!.id}]`)
    expect(row.text()).toContain(R1.removedAlone!.name)
    await row.get('[data-testid=gone-keep]').trigger('click')
    await until(() => !w.find('[data-testid=data-gone]').exists())
    expect(useMarksStore(pinia).visitedIds.has(R1.removedAlone!.id)).toBe(true)
  })

  it('CT-DUP-35 Relink round a place with no other place within 2 km says so; Cancel closes it and changes nothing [REQ-05][REQ-09]', async () => {
    const { w, data, pinia } = await page({ marked: [R1.removedAlone!.id] })
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => w.find('[data-testid=gone-relink]').exists())
    await w.get('[data-testid=gone-relink]').trigger('click')
    await until(() => w.find('[data-testid=relink-picker]').exists())
    expect(w.get('[data-testid=relink-picker]').text()).toContain(t('data.gone.relink_pick'))
    expect(w.get('[data-testid=relink-none]').text()).toBe(t('data.gone.relink_none'))
    await w.get('[data-testid=relink-cancel]').trigger('click')
    expect(w.find('[data-testid=relink-picker]').exists()).toBe(false)
    expect(w.find(`[data-testid=gone-row-${R1.removedAlone!.id}]`).exists()).toBe(true)
    expect(useMarksStore(pinia).visitedIds.has(R1.removedAlone!.id)).toBe(true)
  })

  it('CT-DUP-36 an uncertain guess: No, choose another offers the places round it but the guess, nearest first with their distance; the pick replaces the guess [REQ-05][REQ-09]', async () => {
    const { w, data, pinia } = await page({ marked: [R1.removedTwoCandidates!.id] })
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => w.find('[data-testid=gone-confirm-no]').exists())
    const guess = data.gone[0]!
    await w.get('[data-testid=gone-confirm-no]').trigger('click')
    await until(() => w.find(`[data-testid=relink-pick-${R2.candidateFar!.id}]`).exists())
    const offered = w.findAll('[data-testid^=relink-pick-]').map((b) => b.attributes('data-testid')!.slice('relink-pick-'.length))
    const near = (await data.nearby({ lat5: guess.lat5, lon5: guess.lon5 })).map((r) => r.id).filter((id) => id !== R2.candidateNear!.id)
    expect(offered).toEqual(near)
    expect(offered).not.toContain(R2.candidateNear!.id)
    expect(w.get(`[data-testid=relink-pick-${R2.candidateFar!.id}]`).text()).toMatch(/\d+ (yd|mi|m|km)/)
    await w.get(`[data-testid=relink-pick-${R2.candidateFar!.id}]`).trigger('click')
    await until(() => useMarksStore(pinia).visitedIds.has(R2.candidateFar!.id))
    await until(() => !w.find('[data-testid=data-gone]').exists())
    expect(useMarksStore(pinia).visitedIds.has(R2.candidateNear!.id)).toBe(false)
  })

  it('CT-DUP-37 Yes, it is: the guess stands and the question goes [REQ-05][REQ-09]', async () => {
    const { w, data, pinia } = await page({ marked: [R1.removedTwoCandidates!.id] })
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => w.find('[data-testid=gone-confirm-yes]').exists())
    const guessed = data.gone[0]!
    expect(guessed.kind).toBe('unsure')
    await w.get('[data-testid=gone-confirm-yes]').trigger('click')
    await until(() => !w.find('[data-testid=data-gone]').exists())
    expect(useMarksStore(pinia).visitedIds.has(guessed.kind === 'unsure' ? guessed.newId : '')).toBe(true)
  })

  it('CT-DUP-38 Find it opens the map at the saved position [REQ-05][REQ-09]', async () => {
    const { w, data, router, pinia } = await page({ marked: [R1.removedAlone!.id] })
    const fly = vi.spyOn(useMapStore(pinia), 'flyToPlace')
    await w.get('[data-testid=data-update]').trigger('click')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => w.find('[data-testid=gone-find]').exists())
    const g = data.gone[0]!
    await w.get('[data-testid=gone-find]').trigger('click')
    await until(() => router.currentRoute.value.path === ROUTE.MAP)
    await flushPromises()
    expect(fly).toHaveBeenCalledWith(g.id, { lat: g.lat5 / 1e5, lon: g.lon5 / 1e5 }, expect.any(Number), expect.any(Boolean))
  })
})
