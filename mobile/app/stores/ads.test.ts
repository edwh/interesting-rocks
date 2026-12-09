import { beforeEach, describe, expect, it } from 'vitest'
import { ROTATE_MS } from '@rocks/core/ads'
import type { Ad } from '@rocks/core/ads'
import type { SyncJob } from '@rocks/core/sync'
import { testConfig } from '~/lib/adapters/fakes'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useAdHoldsStore, useAdsStore } from './ads'

const DATA = 'https://data.example.org/data/'
const NOON = Date.UTC(2026, 11, 9, 12)
const DAY = 24 * 3600 * 1000
const ad = (id: string, over: Partial<Ad> = {}): Ad => ({ id, advertiser: `Adv ${id}`, title: `Title ${id}`, url: `https://${id}.example.org/`, ...over })

let t: TestApp
function app(o: { dataUrl?: string } = {}): TestApp {
  t = makeTestApp({ config: testConfig({ dataUrl: o.dataUrl ?? DATA }) })
  t.fakes.clock.advance(NOON)
  return t
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const shown = (s: ReturnType<typeof useAdsStore>): string => (s.fill.kind === 'ad' ? s.fill.ad.id : 'placeholder')

beforeEach(() => {
  app()
})

describe('the ads store', () => {
  it('AU-ADS-10 before anything is fetched, and with no list at the address, the slot shows the placeholder [REQ-18]', async () => {
    const s = useAdsStore()
    expect(s.fill).toEqual({ kind: 'placeholder' })
    await s.start(null)
    expect(t.fakes.ads.fetches).toBe(1)
    expect(s.fill).toEqual({ kind: 'placeholder' })
  })

  it('AU-ADS-11 a published list fetched at start fills the slot, and the turns rotate with the clock [REQ-18]', async () => {
    t.fakes.ads.publish([ad('a'), ad('b')])
    const s = useAdsStore()
    await s.start(null)
    const first = shown(s)
    expect(['a', 'b']).toContain(first)
    t.fakes.clock.advance(ROTATE_MS)
    expect(shown(s)).not.toBe(first)
    t.fakes.clock.advance(ROTATE_MS)
    expect(shown(s)).toBe(first)
    expect(t.fakes.beacon.events.some((e) => e.name === 'ads-list' && e.data?.outcome === 'updated' && e.data?.n === 2)).toBe(true)
  })

  it('AU-ADS-12 the kept list shows at once; a failed fetch keeps it; a list taken away goes [REQ-18]', async () => {
    t.fakes.ads.keep({ ads: [ad('kept')], fetchedAt: NOON - DAY }).failNext()
    const s = useAdsStore()
    await s.start(null)
    expect(shown(s)).toBe('kept')
    t.fakes.ads.unpublish()
    await s.refresh()
    expect(shown(s)).toBe('placeholder')
  })

  it('AU-ADS-13 offline the slot shows the placeholder and the list is not fetched; back online it is fetched and shown [REQ-18]', async () => {
    t.fakes.ads.keep({ ads: [ad('kept')], fetchedAt: NOON - 1000 }).publish([ad('new')])
    t.fakes.network.set({ online: false, type: 'none' })
    const s = useAdsStore()
    await s.start(null)
    expect(t.fakes.ads.fetches).toBe(0)
    expect(shown(s)).toBe('placeholder')
    t.fakes.network.set({ online: true, type: 'wifi' })
    await flush()
    expect(t.fakes.ads.fetches).toBe(1)
    expect(shown(s)).toBe('new')
    t.fakes.network.set({ online: false, type: 'none' })
    expect(shown(s)).toBe('placeholder')
  })

  it('AU-ADS-14 with no data address the slot shows the placeholder whatever is kept [REQ-18]', async () => {
    app({ dataUrl: '' })
    t.fakes.ads.keep({ ads: [ad('kept')], fetchedAt: NOON }).setConfigured(false)
    const s = useAdsStore()
    await s.start(null)
    expect(shown(s)).toBe('placeholder')
    expect(s.imageUrl(ad('p', { image: 'ads/p.png' }))).toBeNull()
  })

  it('AU-ADS-15 after the fetch at start, a return to the front fetches again only once a day [REQ-18]', async () => {
    t.fakes.ads.publish([ad('a')])
    const s = useAdsStore()
    await s.start(null)
    t.fakes.appLife.emitForeground()
    await flush()
    expect(t.fakes.ads.fetches).toBe(1)
    t.fakes.clock.advance(DAY)
    t.fakes.appLife.emitForeground()
    await flush()
    expect(t.fakes.ads.fetches).toBe(2)
  })

  it('AU-ADS-16 with the account side the job is registered on the sync engine, and start still makes its one fetch [REQ-18]', async () => {
    const jobs: SyncJob[] = []
    const s = useAdsStore()
    await s.start({ registerJob: (j) => (jobs.push(j), () => void jobs.splice(jobs.indexOf(j), 1)) })
    expect(jobs.map((j) => j.name)).toEqual(['ads'])
    expect(t.fakes.ads.fetches).toBe(1)
    // the engine's own start pass after that is not a second fetch
    expect(await jobs[0]?.run({ reason: 'start', online: true })).toEqual({ skipped: 'not_due' })
    // starting again does nothing
    await s.start({ registerJob: (j) => (jobs.push(j), () => undefined) })
    expect(jobs).toHaveLength(1)
    s.stop()
    expect(jobs).toHaveLength(0)
  })

  it('AU-ADS-17 an advertisement whose days are over leaves at the turn of the day [REQ-18]', async () => {
    t.fakes.ads.publish([ad('today', { until: '2026-12-09' })])
    const s = useAdsStore()
    await s.start(null)
    expect(shown(s)).toBe('today')
    t.fakes.clock.advance(12 * 3600 * 1000)
    expect(shown(s)).toBe('placeholder')
  })

  it('AU-ADS-18 a hold keeps the slot away until every hold is released; a release twice counts once [REQ-18]', () => {
    const s = useAdHoldsStore()
    const a = s.hold()
    const b = s.hold()
    expect(s.held).toBe(true)
    a()
    a()
    expect(s.held).toBe(true)
    b()
    expect(s.held).toBe(false)
  })

  it('AU-ADS-19 the picture is asked of the data address only [REQ-18]', () => {
    const s = useAdsStore()
    expect(s.imageUrl(ad('p', { image: 'ads/p.png' }))).toBe(`${DATA}ads/p.png`)
    expect(s.imageUrl(ad('p'))).toBeNull()
  })
})
