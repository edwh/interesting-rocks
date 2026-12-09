import { describe, expect, it } from 'vitest'
import { FakeClock } from '../ports/fakes'
import { ADS_FETCH_GAP_MS, AdsJob } from './adsJob'
import type { AdsJobTarget } from './adsJob'

const NOW = 1796731200000
const DAY = 24 * 3600 * 1000

function make(o: { last?: number | null; failRead?: boolean } = {}) {
  const clock = new FakeClock({ nowMs: NOW })
  const state = { last: o.last === undefined ? null : o.last, fetches: 0 }
  let release: (() => void) | null = null
  const hold = { on: false }
  const target: AdsJobTarget = {
    async refresh() {
      state.fetches++
      state.last = clock.now()
      if (hold.on) await new Promise<void>((r) => (release = r))
    },
    async lastFetchAt() {
      if (o.failRead) throw new Error('preferences unreadable')
      return state.last
    },
  }
  const job = new AdsJob({ target, clock })
  return { clock, state, job, hold, release: () => release?.() }
}

describe('the ads job', () => {
  it('CU-ADS-17 is named ads, needs the network, and needs neither a sign-in nor the account server [REQ-18]', () => {
    const { job } = make()
    expect(job.name).toBe('ads')
    expect(job.needsNetwork).toBe(true)
    expect(job.needsSignIn).toBe(false)
    expect(job.needsServer).toBe(false)
    expect(ADS_FETCH_GAP_MS).toBe(DAY)
  })

  it('CU-ADS-18 fetches on the first run after the app starts, even when the kept list is fresh [REQ-18]', async () => {
    const { job, state } = make({ last: NOW - 60_000 })
    expect(await job.hasWork()).toBe(true)
    expect(await job.run({ reason: 'start', online: true })).toEqual({})
    expect(state.fetches).toBe(1)
  })

  it('CU-ADS-19 after that, at most once a day [REQ-18]', async () => {
    const { job, state, clock } = make()
    await job.run({ reason: 'start', online: true })
    expect(await job.run({ reason: 'foreground', online: true })).toEqual({ skipped: 'not_due' })
    expect(await job.hasWork()).toBe(false)
    clock.advance(DAY - 1)
    expect(await job.run({ reason: 'tick', online: true })).toEqual({ skipped: 'not_due' })
    clock.advance(1)
    expect(await job.hasWork()).toBe(true)
    expect(await job.run({ reason: 'tick', online: true })).toEqual({})
    expect(state.fetches).toBe(2)
  })

  it('CU-ADS-20 a clock set back before the last fetch makes it due [REQ-18]', async () => {
    const { job, state } = make()
    await job.run({ reason: 'start', online: true })
    state.last = NOW + DAY
    expect(await job.hasWork()).toBe(true)
  })

  it('CU-ADS-21 two runs at once make one fetch [REQ-18]', async () => {
    const { job, state, hold, release } = make()
    hold.on = true
    const a = job.run({ reason: 'start', online: true })
    const b = job.run({ reason: 'start', online: true })
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(await job.hasWork()).toBe(false)
    release()
    expect(await a).toEqual({})
    expect(await b).toEqual({ skipped: 'busy' })
    expect(state.fetches).toBe(1)
  })

  it('CU-ADS-22 a failure to read the last fetch counts as nothing to do for the tick [REQ-18]', async () => {
    const { job } = make({ failRead: true })
    await job.run({ reason: 'start', online: true })
    expect(await job.hasWork()).toBe(false)
  })
})
