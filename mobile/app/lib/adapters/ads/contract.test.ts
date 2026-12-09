import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AdsPort } from '@rocks/core/ports'
import type { Ad } from '@rocks/core/ads'
import { FakeClock } from '../clock/fake'
import { FakeHttp } from '../http/fake'
import { FakeLog } from '../log/fake'
import { FakePrefs } from '../prefs/fake'
import { FakeAds } from './fake'
import { ADS_KEPT_KEY, ADS_TRIED_KEY, createListAds } from './list'

const valid: unknown = JSON.parse(readFileSync(path.resolve(process.cwd(), '../core/fixtures/ads/valid.json'), 'utf8'))
const DATA = 'https://data.example.org/data/'
const LIST_URL = `${DATA}ads.json`
const NOW = Date.UTC(2026, 11, 9, 12)
const ad = (id: string): Ad => ({ id, advertiser: 'A', title: `T ${id}`, url: `https://${id}.example.org/` })

function real(o: { dataUrl?: string } = {}) {
  const clock = new FakeClock({ nowMs: NOW })
  const http = new FakeHttp(clock)
  const prefs = new FakePrefs()
  const log = new FakeLog()
  const port = createListAds({ http, prefs, clock, log, dataUrl: () => o.dataUrl ?? DATA })
  return { clock, http, prefs, log, port }
}

/** The same steps against the real adapter (over a fake HTTP port) and the fake: publish, take away, fail. */
interface Driver {
  port: AdsPort
  publish(ads: Ad[]): void
  unpublish(): void
  fail(): void
}
function realDriver(): Driver {
  const r = real()
  return {
    port: r.port,
    publish: (ads) => void r.http.on('GET', LIST_URL, { status: 200, text: JSON.stringify({ v: 1, ads }) }),
    unpublish: () => void r.http.on('GET', LIST_URL, { status: 404, text: 'not found' }),
    fail: () => r.http.failNext('unreachable'),
  }
}
function fakeDriver(): Driver {
  const f = new FakeAds(() => NOW)
  return { port: f, publish: (ads) => void f.publish(ads), unpublish: () => void f.unpublish(), fail: () => void f.failNext() }
}

describe.each([
  ['real', realDriver],
  ['fake', fakeDriver],
])('the ads port (%s)', (_name, make) => {
  it('AU-ADS-01 a good list is kept; a failed fetch keeps it; a list taken away (404) removes it [REQ-18]', async () => {
    const d = make()
    expect(await d.port.kept()).toBeNull()
    expect(await d.port.lastFetchAt()).toBeNull()
    d.publish([ad('a'), ad('b')])
    const r = await d.port.refresh()
    expect(r.kind).toBe('updated')
    expect((await d.port.kept())?.ads.map((a) => a.id)).toEqual(['a', 'b'])
    expect(await d.port.lastFetchAt()).toBe(NOW)
    d.fail()
    expect((await d.port.refresh()).kind).toBe('failed')
    expect((await d.port.kept())?.ads.map((a) => a.id)).toEqual(['a', 'b'])
    d.unpublish()
    expect(await d.port.refresh()).toEqual({ kind: 'none' })
    expect(await d.port.kept()).toBeNull()
  })
})

describe('the real ads adapter', () => {
  it('AU-ADS-02 asks for ads.json at the data address with a plain GET and nothing of the person [REQ-18]', async () => {
    const r = real()
    r.http.on('GET', LIST_URL, { status: 200, text: JSON.stringify(valid) })
    const out = await r.port.refresh()
    expect(out).toMatchObject({ kind: 'updated', dropped: 0 })
    expect(r.http.requests).toHaveLength(1)
    expect(r.http.requests[0]).toEqual({ method: 'GET', url: LIST_URL, timeoutMs: 15_000 })
    expect((await r.port.kept())?.ads.map((a) => a.id)).toEqual(['stone-walks', 'tea-room', 'winter-talks'])
    expect((await r.port.kept())?.fetchedAt).toBe(NOW)
  })

  it('AU-ADS-03 with no data address nothing is asked and the answer is not_configured [REQ-18]', async () => {
    const r = real({ dataUrl: '' })
    expect(await r.port.refresh()).toEqual({ kind: 'not_configured' })
    expect(r.http.requests).toHaveLength(0)
    expect(await r.port.lastFetchAt()).toBeNull()
  })

  it('AU-ADS-04 a server error, a timeout and an unreadable list each fail and keep the last good list [REQ-18]', async () => {
    const r = real()
    r.http.on('GET', LIST_URL, { status: 200, text: JSON.stringify({ v: 1, ads: [ad('kept')] }) })
    await r.port.refresh()
    for (const reply of [{ status: 500, text: '' }, { status: 200, text: '<html>' }, { status: 200, text: JSON.stringify({ v: 9, ads: [] }) }]) {
      r.http.on('GET', LIST_URL, reply)
      expect((await r.port.refresh()).kind).toBe('failed')
      expect((await r.port.kept())?.ads.map((a) => a.id)).toEqual(['kept'])
    }
    r.http.failNext('timeout')
    expect(await r.port.refresh()).toEqual({ kind: 'failed', reason: 'timeout' })
    expect((await r.port.kept())?.ads.map((a) => a.id)).toEqual(['kept'])
  })

  it('AU-ADS-05 a list with bad entries keeps the good ones and says in the log how many were left out [REQ-18]', async () => {
    const r = real()
    r.http.on('GET', LIST_URL, { status: 200, text: JSON.stringify({ v: 1, ads: [ad('good'), { id: 'bad', title: 'x' }] }) })
    expect(await r.port.refresh()).toMatchObject({ kind: 'updated', dropped: 1 })
    expect((await r.port.kept())?.ads.map((a) => a.id)).toEqual(['good'])
    expect(r.log.entries().some((e) => e.tag === 'ads' && /left out/.test(e.msg))).toBe(true)
  })

  it('AU-ADS-06 what preferences hold is checked again: a damaged kept list is none, a damaged entry is left out [REQ-18]', async () => {
    const r = real()
    await r.prefs.set(ADS_KEPT_KEY, 'nonsense')
    expect(await r.port.kept()).toBeNull()
    await r.prefs.set(ADS_KEPT_KEY, { ads: [ad('fine'), { id: 'x', url: 'javascript:1' }], fetchedAt: 5 })
    expect(await r.port.kept()).toEqual({ ads: [ad('fine')], fetchedAt: 5 })
    await r.prefs.set(ADS_TRIED_KEY, 'later')
    expect(await r.port.lastFetchAt()).toBeNull()
  })

  it('AU-ADS-07 every fetch tried is remembered, whatever came of it, so a failing address is not asked again at once [REQ-18]', async () => {
    const r = real()
    r.http.failNext('unreachable')
    await r.port.refresh()
    expect(await r.port.lastFetchAt()).toBe(NOW)
  })
})
