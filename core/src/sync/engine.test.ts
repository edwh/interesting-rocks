import { describe, expect, it } from 'vitest'
import { FakeClock } from '../ports/fakes'
import { ServerError, type ServerErrorInit } from '../server/error'
import { DEFAULT_SYNC_DELAYS, SyncEngine, type SyncDeps, type SyncReason } from './engine'
import { FakeJob, FakeLife, FakeNetwork, QuietLog } from './engine.testkit'

const srv = (init: Partial<ServerErrorInit> & { kind: ServerErrorInit['kind'] }): ServerError =>
  new ServerError({ action: 'backoff', retryable: true, detail: 'test', ...init })
const unreachable = (): ServerError => srv({ kind: 'unreachable' })

function harness(o: { jobs?: FakeJob[]; online?: boolean; configured?: boolean; signedIn?: boolean; onUnauthorised?: SyncDeps['onUnauthorised'] } = {}) {
  const clock = new FakeClock({ nowMs: 1796731200000 })
  const network = new FakeNetwork()
  if (o.online === false) network.set({ online: false, type: 'none' })
  const life = new FakeLife()
  const jobs = o.jobs ?? [new FakeJob('a'), new FakeJob('b')]
  const log = new QuietLog()
  const state = { configured: o.configured ?? true, signedIn: o.signedIn ?? true, foregroundHook: 0 }
  const engine = new SyncEngine({
    clock,
    network,
    appLife: life,
    jobs,
    log,
    rand: () => 0.5,
    delays: DEFAULT_SYNC_DELAYS,
    configured: () => state.configured,
    signedIn: () => state.signedIn,
    onForeground: () => {
      state.foregroundHook++
    },
    ...(o.onUnauthorised ? { onUnauthorised: o.onUnauthorised } : {}),
  })
  return { clock, network, life, jobs, log, state, engine }
}
const reasons = (j: FakeJob): SyncReason[] => j.calls.map((c) => c.reason)

describe('SyncEngine triggers', () => {
  it('CU-SYNC-01 start runs every job once, in order [REQ-05][REQ-08]', async () => {
    const order: string[] = []
    const a = new FakeJob('a')
    const b = new FakeJob('b')
    a.behaviour = () => void order.push('a')
    b.behaviour = () => void order.push('b')
    const h = harness({ jobs: [a, b] })
    h.engine.start()
    await h.engine.idle()
    expect(order).toEqual(['a', 'b'])
    expect(reasons(a)).toEqual(['start'])
  })

  it('CU-SYNC-02 foreground runs only after the minimum gap, and always re-reads sign-in state [REQ-05][REQ-07]', async () => {
    const h = harness()
    h.engine.start()
    await h.engine.idle()
    h.life.emitForeground()
    await h.engine.idle()
    expect(h.jobs[0]!.calls).toHaveLength(1)
    expect(h.state.foregroundHook).toBe(1)
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncForegroundMinGapMs)
    h.life.emitForeground()
    await h.engine.idle()
    expect(reasons(h.jobs[0]!)).toEqual(['start', 'foreground'])
    expect(h.state.foregroundHook).toBe(2)
  })

  it('CU-SYNC-03 going online runs now and resets the back-off [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = (_c, n) => {
      if (n <= 2) throw unreachable()
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    h.clock.advance(30000)
    await h.engine.idle()
    expect(a.calls).toHaveLength(2)
    expect(h.engine.status().jobs.a!.attempt).toBe(2)
    h.network.set({ online: false, type: 'none' })
    h.network.set({ online: true, type: 'wifi' })
    await h.engine.idle()
    expect(reasons(a)).toEqual(['start', 'retry', 'online'])
    expect(h.engine.status().jobs.a!.attempt).toBe(0)
    expect(h.engine.status().retryAt).toBeNull()
  })

  it('CU-SYNC-04 enqueue is debounced into one run and ignored while a retry is pending [REQ-05][REQ-08]', async () => {
    const a = new FakeJob('a')
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    h.engine.trigger('enqueue')
    h.clock.advance(1000)
    h.engine.trigger('enqueue')
    h.clock.advance(999)
    h.engine.trigger('enqueue')
    h.clock.advance(1999)
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    h.clock.advance(1)
    await h.engine.idle()
    expect(reasons(a)).toEqual(['start', 'enqueue'])

    a.behaviour = () => {
      throw unreachable()
    }
    h.engine.trigger('manual')
    await h.engine.idle()
    const before = a.calls.length
    h.engine.trigger('enqueue')
    h.clock.advance(2000)
    await h.engine.idle()
    expect(a.calls).toHaveLength(before)
  })

  it('CU-SYNC-05 tick runs only when a job has work [REQ-05]', async () => {
    const a = new FakeJob('a')
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncTickMs)
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    a.work = true
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncTickMs)
    await h.engine.idle()
    expect(reasons(a)).toEqual(['start', 'tick'])
  })

  it('CU-SYNC-06 the tick stops in the background and starts again in the foreground [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.work = true
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    h.life.emitBackground()
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncTickMs * 3)
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    h.life.emitForeground()
    h.clock.advance(DEFAULT_SYNC_DELAYS.syncTickMs)
    await h.engine.idle()
    expect(a.calls.length).toBeGreaterThan(1)
  })

  it('CU-SYNC-07 manual runs now, resets the back-off and clears a sign-in wait [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = (_c, n) => {
      if (n === 1) throw srv({ kind: 'forbidden', action: 'sign_in', retryable: false, status: 403, code: 'not_signed_in' })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().needsSignIn).toBe(true)
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(h.engine.status().needsSignIn).toBe(false)
    expect(reasons(a)).toEqual(['start', 'manual'])
  })
})

describe('SyncEngine retry', () => {
  it('CU-SYNC-10 the back-off follows the table: 30 s, 2 min, 10 min, then hourly [REQ-05][REQ-08]', async () => {
    const a = new FakeJob('a')
    a.behaviour = () => {
      throw unreachable()
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    for (const wait of [30000, 120000, 600000, 3600000, 3600000]) {
      const n = a.calls.length
      h.clock.advance(wait - 1)
      await h.engine.idle()
      expect(a.calls.length, `before ${wait}`).toBe(n)
      h.clock.advance(1)
      await h.engine.idle()
      expect(a.calls.length, `at ${wait}`).toBe(n + 1)
    }
  })

  it('CU-SYNC-11 jitter stays inside 20 percent with the random source at its ends [REQ-05]', async () => {
    for (const [r, want] of [[0, 24000], [1, 36000]] as const) {
      const a = new FakeJob('a')
      a.behaviour = () => {
        throw unreachable()
      }
      const clock = new FakeClock({ nowMs: 0 })
      const engine = new SyncEngine({
        clock, network: new FakeNetwork(), appLife: new FakeLife(), jobs: [a], log: new QuietLog(), rand: () => r,
        delays: DEFAULT_SYNC_DELAYS, configured: () => true, signedIn: () => true,
      })
      engine.start()
      await engine.idle()
      expect(engine.status().retryAt).toBe(want)
    }
  })

  it('CU-SYNC-12 Retry-After is waited for [REQ-08]', async () => {
    const a = new FakeJob('a')
    a.behaviour = () => {
      throw srv({ kind: 'rate_limited', action: 'wait_retry_after', status: 429, retryAfterMs: 60000 })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().retryAt).toBe(h.clock.now() + 66000)
  })

  it('CU-SYNC-13 a success sends the attempt count back to zero [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = (_c, n) => {
      if (n === 1 || n === 3) throw unreachable()
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    h.clock.advance(30000)
    await h.engine.idle()
    expect(h.engine.status().jobs.a).toMatchObject({ state: 'ok', attempt: 0 })
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(h.engine.status().retryAt).toBe(h.clock.now() + 30000)
  })

  it('CU-SYNC-14 only the failed job is run again by the retry; the others are not [REQ-05]', async () => {
    const a = new FakeJob('a')
    const b = new FakeJob('b')
    b.behaviour = (_c, n) => {
      if (n === 1) throw unreachable()
    }
    const h = harness({ jobs: [a, b] })
    h.engine.start()
    await h.engine.idle()
    h.clock.advance(30000)
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    expect(reasons(b)).toEqual(['start', 'retry'])
  })

  it('CU-SYNC-15 a failure in one job never stops the next [REQ-05]', async () => {
    const a = new FakeJob('a')
    const b = new FakeJob('b')
    a.behaviour = () => {
      throw srv({ kind: 'server', status: 500 })
    }
    const h = harness({ jobs: [a, b] })
    h.engine.start()
    await h.engine.idle()
    expect(b.calls).toHaveLength(1)
    expect(h.engine.status().jobs.a!.state).toBe('waiting')
    expect(h.engine.status().jobs.b!.state).toBe('ok')
  })

  it('CU-SYNC-16 a permanent error schedules no retry [REQ-08]', async () => {
    const a = new FakeJob('a')
    a.behaviour = () => {
      throw srv({ kind: 'invalid', action: 'permanent', retryable: false, status: 422, code: 'invalid' })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().retryAt).toBeNull()
    expect(h.clock.pending()).toBe(1) // only the tick timer
    h.clock.advance(3600000)
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
  })

  it('CU-SYNC-17 a local error is logged and does not start the network timer [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = (_c, n) => {
      if (n === 1) throw new Error('disk full')
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().retryAt).toBeNull()
    expect(h.log.lines.some((l) => l.startsWith('warn') && l.includes('disk full'))).toBe(true)
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(a.calls).toHaveLength(2)
  })

  it('CU-SYNC-18 noteReachable after an unreachable failure runs now and resets the back-off [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = (_c, n) => {
      if (n === 1) throw unreachable()
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().retryAt).not.toBeNull()
    h.engine.noteReachable()
    await h.engine.idle()
    expect(reasons(a)).toEqual(['start', 'online'])
  })
})

describe('SyncEngine single flight and skipping', () => {
  it('CU-SYNC-20 a trigger during a run does not start a second run at once; one more run follows [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.hold()
    const h = harness({ jobs: [a] })
    h.engine.start()
    await Promise.resolve()
    await Promise.resolve()
    h.engine.trigger('manual')
    h.engine.trigger('manual')
    h.engine.trigger('manual')
    await Promise.resolve()
    expect(a.calls).toHaveLength(1)
    a.release()
    await h.engine.idle()
    expect(reasons(a)).toEqual(['start', 'manual'])
  })

  it('CU-SYNC-21 offline: network jobs are skipped without counting an attempt; local jobs still run [REQ-05]', async () => {
    const local = new FakeJob('native-outbox', { needsNetwork: false })
    const net = new FakeJob('outbox', { needsSignIn: true })
    const h = harness({ jobs: [local, net], online: false })
    h.engine.start()
    await h.engine.idle()
    expect(local.calls).toHaveLength(1)
    expect(net.calls).toHaveLength(0)
    expect(h.engine.status().jobs.outbox).toMatchObject({ state: 'skipped', skipped: 'offline', attempt: 0 })
    expect(h.engine.status().retryAt).toBeNull()
  })

  it('CU-SYNC-22 no server address: the server jobs are skipped as not_configured [REQ-08]', async () => {
    const net = new FakeJob('outbox')
    const h = harness({ jobs: [net], configured: false })
    h.engine.start()
    await h.engine.idle()
    expect(net.calls).toHaveLength(0)
    expect(h.engine.status().jobs.outbox).toMatchObject({ state: 'skipped', skipped: 'not_configured' })
  })

  it('CU-SYNC-23 a job that needs sign-in is skipped while signed out [REQ-07][REQ-09]', async () => {
    const net = new FakeJob('marks', { needsSignIn: true })
    const h = harness({ jobs: [net], signedIn: false })
    h.engine.start()
    await h.engine.idle()
    expect(net.calls).toHaveLength(0)
    expect(h.engine.status().jobs.marks).toMatchObject({ state: 'skipped', skipped: 'not_signed_in' })
    h.state.signedIn = true
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(net.calls).toHaveLength(1)
  })

  it('CU-SYNC-24 a job may say it skipped itself and that is shown, not counted as a failure [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = () => ({ skipped: 'wifi_only' })
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().jobs.a).toMatchObject({ state: 'skipped', skipped: 'wifi_only', attempt: 0 })
  })
})

describe('SyncEngine server answers that need a person or a new device', () => {
  it('CU-SYNC-30 403 not_signed_in waits for sign-in: no timer, the flag is set [REQ-07][REQ-08]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'forbidden', action: 'sign_in', retryable: false, status: 403, code: 'not_signed_in' })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status()).toMatchObject({ needsSignIn: true, retryAt: null })
  })

  it('CU-SYNC-31 426 stops sending until the app is updated: no timer, the flag is set, later runs skip the job [REQ-08]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'upgrade_required', action: 'upgrade', retryable: false, status: 426, code: 'upgrade_required' })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status()).toMatchObject({ needsUpgrade: true, retryAt: null })
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    expect(h.engine.status().jobs.outbox).toMatchObject({ state: 'skipped', skipped: 'upgrade_required' })
  })

  it('CU-SYNC-32 401 registers a new device once, then runs the job again at once [REQ-07]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = (_c, n) => {
      if (n === 1) throw srv({ kind: 'unauthorised', action: 're_register', retryable: false, status: 401, code: 'invalid_token' })
    }
    let registered = 0
    const h = harness({ jobs: [a], onUnauthorised: async () => (++registered, 'registered') })
    h.engine.start()
    await h.engine.idle()
    expect(registered).toBe(1)
    expect(a.calls).toHaveLength(2)
    expect(h.engine.status().jobs.outbox).toMatchObject({ state: 'ok', attempt: 0 })
  })

  it('CU-SYNC-33 401 inside the ten-minute guard waits by the back-off table [REQ-07]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'unauthorised', action: 're_register', retryable: false, status: 401, code: 'invalid_token' })
    }
    const h = harness({ jobs: [a], onUnauthorised: async () => 'wait' })
    h.engine.start()
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    expect(h.engine.status().retryAt).toBe(h.clock.now() + 30000)
  })

  it('CU-SYNC-34 a second 401 straight after registering does not loop [REQ-07]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'unauthorised', action: 're_register', retryable: false, status: 401, code: 'invalid_token' })
    }
    let registered = 0
    const h = harness({ jobs: [a], onUnauthorised: async () => (++registered, 'registered') })
    h.engine.start()
    await h.engine.idle()
    expect(registered).toBe(1)
    expect(a.calls).toHaveLength(2)
    expect(h.engine.status().retryAt).not.toBeNull()
  })

  it('CU-SYNC-36 a registration that itself fails after a 401 is logged and waits by the back-off table [REQ-07]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'unauthorised', action: 're_register', retryable: false, status: 401, code: 'invalid_token' })
    }
    const h = harness({ jobs: [a], onUnauthorised: async () => { throw srv({ kind: 'unreachable' }) } })
    h.engine.start()
    await h.engine.idle()
    expect(a.calls).toHaveLength(1)
    expect(h.engine.status().retryAt).toBe(h.clock.now() + 30000)
    expect(h.log.lines.some((l) => l.includes('registering a new device failed'))).toBe(true)
  })

  it('CU-SYNC-35 not_configured thrown by a job is a skip, not a failure [REQ-08]', async () => {
    const a = new FakeJob('outbox')
    a.behaviour = () => {
      throw srv({ kind: 'not_configured', action: 'skip', retryable: false })
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.engine.status().jobs.outbox).toMatchObject({ state: 'skipped', skipped: 'not_configured' })
    expect(h.engine.status().retryAt).toBeNull()
  })
})

describe('SyncEngine life', () => {
  it('CU-SYNC-40 stop cancels the timers and the subscriptions [REQ-05]', async () => {
    const a = new FakeJob('a')
    a.behaviour = () => {
      throw unreachable()
    }
    const h = harness({ jobs: [a] })
    h.engine.start()
    await h.engine.idle()
    expect(h.clock.pending()).toBeGreaterThan(0)
    h.engine.stop()
    expect(h.clock.pending()).toBe(0)
    expect(h.network.listeners()).toBe(0)
    expect(h.life.listeners()).toBe(0)
  })

  it('CU-SYNC-41 status listeners hear each change and can stop listening [REQ-05]', async () => {
    const h = harness()
    const seen: boolean[] = []
    const stop = h.engine.onStatus((s) => seen.push(s.running))
    h.engine.start()
    await h.engine.idle()
    expect(seen).toContain(true)
    expect(seen[seen.length - 1]).toBe(false)
    stop()
    const n = seen.length
    h.engine.trigger('manual')
    await h.engine.idle()
    expect(seen).toHaveLength(n)
  })

  it('CU-SYNC-42 start twice does not subscribe twice [REQ-05]', async () => {
    const h = harness()
    h.engine.start()
    h.engine.start()
    await h.engine.idle()
    expect(h.network.listeners()).toBe(1)
    expect(h.jobs[0]!.calls).toHaveLength(1)
  })
})
