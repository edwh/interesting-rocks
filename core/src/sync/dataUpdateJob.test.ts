import { describe, expect, it } from 'vitest'
import { FakeClock } from '../ports/fakes'
import { DATA_CHECK_GAP_MS, DataUpdateJob } from './dataUpdateJob'
import type { DataUpdateTarget } from './dataUpdateJob'

const NOW = 1796731200000
const DAY = 24 * 3600 * 1000

function make(o: { lastCheckAt?: number | null; failRead?: boolean; gapMs?: number } = {}) {
  const clock = new FakeClock({ nowMs: NOW })
  const calls: Array<{ manual?: boolean } | undefined> = []
  const state = { last: o.lastCheckAt === undefined ? null : o.lastCheckAt }
  const target: DataUpdateTarget = {
    async check(opts) {
      calls.push(opts)
      state.last = clock.now()
    },
    async lastCheckAt() {
      if (o.failRead) throw new Error('the user database is closed')
      return state.last
    },
  }
  const job = new DataUpdateJob({ target, clock, ...(o.gapMs !== undefined ? { gapMs: o.gapMs } : {}) })
  return { clock, calls, job, state }
}

describe('the data-update job', () => {
  it('CU-DUJ-01 is named data-update, needs the network, and needs neither a sign-in nor the account server [REQ-05]', () => {
    const { job } = make()
    expect(job.name).toBe('data-update')
    expect(job.needsNetwork).toBe(true)
    expect(job.needsSignIn).toBe(false)
    expect(job.needsServer).toBe(false)
    expect(DATA_CHECK_GAP_MS).toBe(DAY)
  })

  it('CU-DUJ-02 never checked: due, and a run asks the data side for an automatic check [REQ-05]', async () => {
    const { job, calls } = make({ lastCheckAt: null })
    expect(await job.hasWork()).toBe(true)
    expect(await job.run({ reason: 'start', online: true })).toEqual({})
    expect(calls).toEqual([{ manual: false }])
  })

  it('CU-DUJ-03 checked less than a day ago: not due, the run is skipped without a check [REQ-05]', async () => {
    const { job, calls } = make({ lastCheckAt: NOW - DAY + 1 })
    expect(await job.hasWork()).toBe(false)
    expect(await job.run({ reason: 'foreground', online: true })).toEqual({ skipped: 'not_due' })
    expect(calls).toEqual([])
  })

  it('CU-DUJ-04 once a day: due again exactly a day after the last check, then not until the next day [REQ-05]', async () => {
    const { job, calls, clock } = make({ lastCheckAt: NOW - DAY })
    expect(await job.hasWork()).toBe(true)
    await job.run({ reason: 'tick', online: true })
    expect(calls).toHaveLength(1)
    clock.advance(DAY - 1)
    expect(await job.hasWork()).toBe(false)
    expect(await job.run({ reason: 'tick', online: true })).toEqual({ skipped: 'not_due' })
    clock.advance(1)
    expect(await job.hasWork()).toBe(true)
    await job.run({ reason: 'tick', online: true })
    expect(calls).toHaveLength(2)
  })

  it('CU-DUJ-05 a manual sync does not force a data check: the person checks from the data page, so "Send now" never starts a download [REQ-05]', async () => {
    const { job, calls } = make({ lastCheckAt: NOW - 60_000 })
    expect(await job.run({ reason: 'manual', online: true })).toEqual({ skipped: 'not_due' })
    expect(calls).toEqual([])
  })

  it('CU-DUJ-06 a clock set back before the last check counts as due, so a wrong date cannot stop checks for ever [REQ-05]', async () => {
    const { job } = make({ lastCheckAt: NOW + 30 * DAY })
    expect(await job.hasWork()).toBe(true)
  })

  it('CU-DUJ-07 the last check cannot be read: a local error the engine logs, and no check is made [REQ-05]', async () => {
    const { job, calls } = make({ failRead: true })
    await expect(job.run({ reason: 'start', online: true })).rejects.toThrow('the user database is closed')
    expect(await job.hasWork()).toBe(false)
    expect(calls).toEqual([])
  })

  it('CU-DUJ-08 the gap can be shortened for the browser tests [REQ-05]', async () => {
    const { job, clock } = make({ lastCheckAt: NOW, gapMs: 1000 })
    expect(await job.hasWork()).toBe(false)
    clock.advance(1000)
    expect(await job.hasWork()).toBe(true)
  })
})
