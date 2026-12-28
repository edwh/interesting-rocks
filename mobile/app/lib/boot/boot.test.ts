import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBeacon } from '../adapters/beacon/fake'
import { FakeClock } from '../adapters/clock/fake'
import { FakeLog } from '../adapters/log/fake'
import { DEFAULT_DELAYS } from '../testhooks'
import { Boot, BootFailure } from './boot'
import type { Banner, BootDeps, BootSink, DataOpened, Fatal } from './boot'
import type { BootStage } from '../testhooks'

const opened = (o: Partial<DataOpened> = {}): DataOpened => ({ count: 119573, version: '2026-11-30.0.286e0343', needsNewerApp: false, ...o })

/** A promise a test can settle when it wants. */
function gate<T = void>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

class Sink implements BootSink {
  stages: BootStage[] = []
  fatalNow: Fatal | null = null
  progress: (number | null)[] = []
  banners = new Set<Banner>()
  notices = new Set<string>()
  setStage(s: BootStage) {
    this.stages.push(s)
  }
  setProgress(p: number | null) {
    this.progress.push(p)
  }
  setFatal(f: Fatal | null) {
    this.fatalNow = f
  }
  setBanner(b: Banner, on: boolean) {
    if (on) this.banners.add(b)
    else this.banners.delete(b)
  }
  setNotice(n: string, on: boolean) {
    if (on) this.notices.add(n)
    else this.notices.delete(n)
  }
}

interface Rig {
  clock: FakeClock
  log: FakeLog
  beacon: FakeBeacon
  sink: Sink
  calls: string[]
  deps: BootDeps
  boot: Boot
}

function rig(over: Partial<BootDeps> = {}): Rig {
  const clock = new FakeClock({ monotonicMs: 100 })
  const log = new FakeLog()
  const beacon = new FakeBeacon()
  const sink = new Sink()
  const calls: string[] = []
  const deps: BootDeps = {
    clock,
    log,
    beacon,
    sink,
    delays: { ...DEFAULT_DELAYS },
    launchUrl: async () => null,
    settings: { load: async () => void calls.push('settings') },
    filters: { load: async () => void calls.push('filters') },
    data: { openActive: async () => (calls.push('data'), opened()) },
    user: { open: async () => void calls.push('user'), openInMemory: async () => void calls.push('user-memory') },
    map: {
      mountShell: async () => void calls.push('shell'),
      startOverview: async () => void calls.push('overview'),
      loadPins: async () => (calls.push('pins'), { n: 119573 }),
    },
    marks: { load: async () => void calls.push('marks') },
    openLink: async (u) => void calls.push(`link ${u}`),
    stageB: [],
    ...over,
  }
  return { clock, log, beacon, sink, calls, deps, boot: new Boot(deps) }
}

let r: Rig
beforeEach(() => {
  r = rig()
})

describe('Boot stage A', () => {
  it('AU-BOOT-20 the steps run in the order of the design and announce themselves with beacons [REQ-03][REQ-05]', async () => {
    await r.boot.runStageA()
    expect(r.calls.filter((c) => !['user'].includes(c))).toEqual(['settings', 'filters', 'data', 'shell', 'overview', 'pins', 'marks'])
    const names = r.beacon.names()
    expect(names.filter((n) => n !== 'pins-ready')).toEqual(['boot-config', 'boot-prefs', 'data-open', 'userdb-open', 'map-shell', 'marks-ready', 'app-ready'])
    expect(names.indexOf('pins-ready')).toBeGreaterThan(names.indexOf('map-shell'))
    expect(r.beacon.events.find((e) => e.name === 'data-open')?.data).toEqual({ count: 119573, version: '2026-11-30.0.286e0343' })
    expect(r.sink.stages.at(-1)).toBe('ready')
    expect(r.boot.stage()).toBe('ready')
  })

  it('AU-BOOT-21 the places and the user database open at the same time, not one after the other [REQ-05]', async () => {
    const dataGate = gate<DataOpened>()
    const userStarted: string[] = []
    r = rig({
      data: { openActive: () => dataGate.promise },
      user: { open: async () => void userStarted.push('opened'), openInMemory: async () => undefined },
    })
    const done = r.boot.runStageA()
    // The user database opens while the places are still being opened.
    await vi.waitFor(() => expect(userStarted).toEqual(['opened']))
    expect(r.boot.stage()).toBe('data')
    dataGate.resolve(opened())
    await done
    expect(r.boot.stage()).toBe('ready')
  })

  it('AU-BOOT-22 the map shell appears and the app is ready without waiting for the pins [REQ-03][REQ-05]', async () => {
    const pins = gate<{ n: number }>()
    r = rig({ map: { mountShell: async () => undefined, startOverview: async () => undefined, loadPins: () => pins.promise } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.beacon.names()).toContain('map-shell')
    expect(r.beacon.names()).not.toContain('pins-ready')
    r.clock.advance(250)
    pins.resolve({ n: 5 })
    await r.boot.pinsSettled()
    expect(r.beacon.events.find((e) => e.name === 'pins-ready')?.data).toEqual({ n: 5, ms: 250 })
  })

  it('AU-BOOT-23 settings and filters that cannot load never stop the start [REQ-05]', async () => {
    r = rig({
      settings: { load: async () => { throw new Error('corrupt') } },
      filters: { load: async () => { throw new Error('corrupt too') } },
    })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.log.find('settings could not be loaded')).toHaveLength(1)
    expect(r.log.find('filters could not be loaded')).toHaveLength(1)
  })

  it('AU-BOOT-24 the launch link is held while starting and opened after the marks, once [REQ-03]', async () => {
    r = rig({ launchUrl: async () => 'interestingrocks://place/wells-01' })
    await r.boot.runStageA()
    expect(r.calls.slice(-2)).toEqual(['marks', 'link interestingrocks://place/wells-01'])
    expect(r.calls.filter((c) => c.startsWith('link'))).toHaveLength(1)
  })

  it('AU-BOOT-28 the start says whether a link opened the app, for the first-start offer of alerts (I-27) [REQ-12]', async () => {
    r = rig({ launchUrl: async () => 'interestingrocks://place/wells-01' })
    expect(r.boot.openedByLink()).toBe(false)
    await r.boot.runStageA()
    expect(r.boot.openedByLink()).toBe(true)
    r = rig()
    await r.boot.runStageA()
    expect(r.boot.openedByLink()).toBe(false)
  })

  it('AU-BOOT-30 a launch link whose opening never answers does not stop the start: after the time allowed it is logged, left to finish by itself, and the app is ready [REQ-03][REQ-07]', async () => {
    r = rig({ launchUrl: async () => 'https://rocks.example.test/signin?t=abcdefghijklmnop1234', openLink: () => new Promise<void>(() => undefined) })
    const a = r.boot.runStageA()
    // the opener has been called and holds the guard's timer; only then does time move
    await vi.waitFor(() => expect(r.clock.pending()).toBeGreaterThan(0))
    expect(r.boot.stage()).toBe('marks')
    r.clock.advance(r.deps.delays.launchLinkMs - 1)
    await Promise.resolve()
    expect(r.boot.stage()).toBe('marks')
    r.clock.advance(1)
    await a
    expect(r.boot.stage()).toBe('ready')
    expect(r.beacon.names().at(-1)).toBe('app-ready')
    expect(r.log.find('launch link gave no answer')).toHaveLength(1)
    // the link is a credential: its text is in no log line
    expect(JSON.stringify(r.log.entries())).not.toContain('abcdefghijklmnop1234')
  })

  it('AU-BOOT-30b a launch link that opens in time leaves no timer behind [REQ-03]', async () => {
    r = rig({ launchUrl: async () => 'interestingrocks://place/wells-01' })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.clock.pending()).toBe(0)
    expect(r.log.find('launch link')).toHaveLength(0)
  })

  it('AU-BOOT-25 a launch link that fails to open, or cannot be read, is logged and the app is ready anyway [REQ-03]', async () => {
    r = rig({ launchUrl: async () => 'x', openLink: async () => { throw new Error('nope') } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.log.find('launch link')).toHaveLength(1)
    r = rig({ launchUrl: async () => { throw new Error('plugin') } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
  })

  it('AU-BOOT-26 the marks failing to load leaves the map without badges and the start goes on [REQ-09]', async () => {
    r = rig({ marks: { load: async () => { throw new Error('rowsForIds failed') } } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.beacon.names()).not.toContain('marks-ready')
    expect(r.log.find('marks could not be loaded')).toHaveLength(1)
  })

  it('AU-BOOT-27 the first start reports its progress and clears it when the places are open [REQ-03]', async () => {
    r = rig({
      data: {
        openActive: async (onProgress) => {
          onProgress(0.25)
          onProgress(0.9)
          return opened()
        },
      },
    })
    await r.boot.runStageA()
    expect(r.sink.progress).toEqual([0.25, 0.9, null])
  })
})

describe('Boot data failures (6.2 step 3)', () => {
  it('AU-BOOT-02 an active database that will not open falls back to the previous version, and nothing is fatal [REQ-05]', async () => {
    r = rig({
      data: {
        openActive: async () => { throw new BootFailure('open_failed', 'count check failed') },
        openPrevious: async () => (r.calls.push('previous'), opened({ version: 'older' })),
      },
    })
    await r.boot.runStageA()
    expect(r.calls).toContain('previous')
    expect(r.sink.fatalNow).toBeNull()
    expect(r.boot.stage()).toBe('ready')
    expect(r.log.find('active places')).toHaveLength(1)
    expect(r.beacon.events.find((e) => e.name === 'data-open')?.data?.version).toBe('older')
  })

  it('AU-BOOT-02b with no usable previous version the bundled snapshot is installed again [REQ-05]', async () => {
    r = rig({
      data: {
        openActive: async () => { throw new BootFailure('open_failed', 'bad') },
        openPrevious: async () => { throw new BootFailure('open_failed', 'also bad') },
        installBundled: async () => (r.calls.push('bundled'), opened({ version: 'bundled' })),
      },
    })
    await r.boot.runStageA()
    expect(r.calls).toContain('bundled')
    expect(r.boot.stage()).toBe('ready')
  })

  it('AU-BOOT-03 when nothing opens the fatal screen is shown with the failure code and the app is not ready [REQ-05]', async () => {
    r = rig({
      data: {
        openActive: async () => { throw new BootFailure('open_failed', 'bad') },
        installBundled: async () => { throw new BootFailure('open_failed', 'copy failed') },
      },
    })
    await r.boot.runStageA()
    expect(r.sink.fatalNow).toEqual({ code: 'open_failed', detail: 'copy failed' })
    expect(r.boot.stage()).toBe('fatal')
    expect(r.beacon.names()).not.toContain('app-ready')
    expect(r.calls).not.toContain('shell')
  })

  it('AU-BOOT-03b a bundled snapshot that is missing is a broken build and says bundle_missing [REQ-05]', async () => {
    r = rig({
      data: {
        openActive: async () => { throw new BootFailure('bundle_missing', 'no manifest in the app') },
      },
    })
    await r.boot.runStageA()
    expect(r.sink.fatalNow?.code).toBe('bundle_missing')
  })

  it('AU-BOOT-03c an error that is not a BootFailure still ends on the fatal screen, never a blank page [REQ-05]', async () => {
    r = rig({ data: { openActive: async () => { throw new TypeError('x is not a function') } } })
    await r.boot.runStageA()
    expect(r.sink.fatalNow).toEqual({ code: 'open_failed', detail: 'x is not a function' })
  })

  it('AU-BOOT-06 data that needs a newer app opens anyway and the notice is raised, never a block [REQ-05]', async () => {
    r = rig({ data: { openActive: async () => opened({ needsNewerApp: true }) } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.sink.notices.has('data_needs_newer_app')).toBe(true)
  })

  it('AU-BOOT-15 retry after a fatal start runs the data step again and clears the screen when it works [REQ-05]', async () => {
    let attempts = 0
    r = rig({
      data: {
        openActive: async () => {
          if (++attempts === 1) throw new BootFailure('open_failed', 'first try')
          return opened()
        },
      },
    })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('fatal')
    await r.boot.retry()
    expect(r.sink.fatalNow).toBeNull()
    expect(r.boot.stage()).toBe('ready')
    expect(attempts).toBe(2)
  })

  it('AU-BOOT-16 get the places again installs the bundled snapshot with progress, then carries on [REQ-05]', async () => {
    // First start: the install inside the fallback chain fails too, so the fatal screen is up.
    r = rig({
      data: {
        openActive: async () => { throw new BootFailure('open_failed', 'bad') },
        installBundled: async () => { throw new BootFailure('open_failed', 'disk full') },
      },
    })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('fatal')
    r.deps.data.installBundled = async (onProgress) => {
      onProgress(0.5)
      return opened()
    }
    await r.boot.reinstall()
    expect(r.boot.stage()).toBe('ready')
    expect(r.sink.progress).toContain(0.5)
    expect(r.sink.fatalNow).toBeNull()
  })

  it('AU-BOOT-17 retry and reinstall do nothing when the app is not on the fatal screen [REQ-05]', async () => {
    await r.boot.runStageA()
    const before = r.calls.length
    await r.boot.retry()
    await r.boot.reinstall()
    expect(r.calls).toHaveLength(before)
  })
})

describe('Boot user database (6.2 step 4)', () => {
  it('AU-BOOT-04 a user database that cannot be opened is left alone, the app runs on an in-memory one and says so [REQ-09]', async () => {
    r = rig({ user: { open: async () => { throw new Error('migration failed') }, openInMemory: async () => void r.calls.push('user-memory') } })
    await r.boot.runStageA()
    expect(r.calls).toContain('user-memory')
    expect(r.sink.banners.has('userdb_memory')).toBe(true)
    expect(r.boot.stage()).toBe('ready')
    expect(r.beacon.names()).not.toContain('userdb-open')
    expect(r.log.find('user database')).toHaveLength(1)
  })

  it('AU-BOOT-04b when even the in-memory database fails the banner stays and the map still opens [REQ-09]', async () => {
    r = rig({
      user: {
        open: async () => { throw new Error('a') },
        openInMemory: async () => { throw new Error('b') },
      },
    })
    await r.boot.runStageA()
    expect(r.sink.banners.has('userdb_memory')).toBe(true)
    expect(r.boot.stage()).toBe('ready')
  })
})

describe('Boot pins (6.2 step 5 and 6)', () => {
  it('AU-BOOT-07 a points file that cannot be loaded raises the banner, the map and the list still start, Retry reloads [REQ-05]', async () => {
    let tries = 0
    r = rig({
      map: {
        mountShell: async () => undefined,
        startOverview: async () => undefined,
        loadPins: async () => {
          if (++tries === 1) throw new Error('checksum wrong')
          return { n: 9 }
        },
      },
    })
    await r.boot.runStageA()
    await r.boot.pinsSettled()
    expect(r.sink.banners.has('pins_failed')).toBe(true)
    expect(r.boot.stage()).toBe('ready')
    await r.boot.retryPins()
    expect(r.sink.banners.has('pins_failed')).toBe(false)
    expect(r.beacon.events.find((e) => e.name === 'pins-ready')?.data?.n).toBe(9)
  })

  it('AU-BOOT-08 an overview map that fails is logged and the person is told nothing [REQ-03]', async () => {
    r = rig({ map: { mountShell: async () => undefined, startOverview: async () => { throw new Error('404') }, loadPins: async () => ({ n: 1 }) } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('ready')
    expect(r.log.find('overview map')).toHaveLength(1)
    expect(r.sink.banners.size).toBe(0)
  })

  it('AU-BOOT-18 a map shell that cannot be mounted ends on the fatal screen [REQ-03]', async () => {
    r = rig({ map: { mountShell: async () => { throw new Error('no container') }, startOverview: async () => undefined, loadPins: async () => ({ n: 1 }) } })
    await r.boot.runStageA()
    expect(r.boot.stage()).toBe('fatal')
    expect(r.sink.fatalNow?.code).toBe('open_failed')
  })
})

describe('Boot stage B (6.1 step 8)', () => {
  it('AU-BOOT-05 a stage B job that throws or hangs is logged and ignored, the others run, and the stage finishes [REQ-05]', async () => {
    const ran: string[] = []
    r = rig({
      stageB: [
        { name: 'throws', run: async () => { throw new Error('boom') } },
        { name: 'hangs', run: () => new Promise<void>(() => undefined) },
        { name: 'works', run: async () => void ran.push('works') },
      ],
    })
    await r.boot.runStageA()
    const b = r.boot.runStageB()
    // The three jobs have started and the hung one holds a timer; only then does time move.
    await vi.waitFor(() => expect(r.clock.pending()).toBeGreaterThan(0))
    await vi.waitFor(() => expect(ran).toEqual(['works']))
    r.clock.advance(r.deps.delays.stageBJobMs)
    await b
    expect(ran).toEqual(['works'])
    expect(r.log.find('stage B job throws')).toHaveLength(1)
    expect(r.log.find('stage B job hangs')).toHaveLength(1)
    expect(r.beacon.names().at(-1)).toBe('stage-b-done')
    expect(r.boot.stage()).toBe('done')
  })

  it('AU-BOOT-19 stage B waits for the pins, or three seconds, whichever comes first [REQ-05]', async () => {
    const pins = gate<{ n: number }>()
    const ran: string[] = []
    r = rig({
      map: { mountShell: async () => undefined, startOverview: async () => undefined, loadPins: () => pins.promise },
      stageB: [{ name: 'one', run: async () => void ran.push('one') }],
    })
    await r.boot.runStageA()
    const b = r.boot.runStageB()
    expect(r.clock.pending()).toBe(1)
    r.clock.advance(2999)
    await Promise.resolve()
    await Promise.resolve()
    expect(ran).toEqual([])
    r.clock.advance(1)
    await b
    expect(ran).toEqual(['one'])
  })

  it('AU-BOOT-19b when the pins arrive first stage B starts at once and the timer is cancelled [REQ-05]', async () => {
    const ran: string[] = []
    r = rig({ stageB: [{ name: 'one', run: async () => void ran.push('one') }] })
    await r.boot.runStageA()
    await r.boot.runStageB()
    expect(ran).toEqual(['one'])
    expect(r.clock.pending()).toBe(0)
  })

  it('AU-BOOT-31 what a control on the map needs is read as the map comes up, not after the pins; one that throws or hangs holds nothing up [REQ-05][REQ-12]', async () => {
    const pins = gate<{ n: number }>()
    const ran: string[] = []
    r = rig({
      map: { mountShell: async () => undefined, startOverview: async () => undefined, loadPins: () => pins.promise },
      withMap: [
        { name: 'quick', run: async () => void ran.push('quick') },
        { name: 'throws', run: async () => { throw new Error('boom') } },
        { name: 'hangs', run: () => new Promise<void>(() => undefined) },
      ],
      stageB: [{ name: 'one', run: async () => void ran.push('one') }],
    })
    await r.boot.runStageA()
    expect(ran).toEqual([])
    const b = r.boot.runStageB()
    await vi.waitFor(() => expect(ran).toEqual(['quick']))
    pins.resolve({ n: 1 })
    await b
    expect(ran).toEqual(['quick', 'one'])
    expect(r.boot.stage()).toBe('done')
  })

  it('AU-BOOT-28 stage B does not run after a fatal start [REQ-05]', async () => {
    const ran: string[] = []
    r = rig({
      data: { openActive: async () => { throw new BootFailure('open_failed', 'x') } },
      stageB: [{ name: 'one', run: async () => void ran.push('one') }],
    })
    await r.boot.runStageA()
    await r.boot.runStageB()
    expect(ran).toEqual([])
  })
})

describe('Boot ready()', () => {
  it('AU-BOOT-29 ready() resolves when stage A has finished, whether it ended well or on the fatal screen [REQ-15]', async () => {
    const good = rig()
    const done = good.boot.ready()
    await good.boot.runStageA()
    await done
    const bad = rig({ data: { openActive: async () => { throw new BootFailure('open_failed', 'x') } } })
    const doneBad = bad.boot.ready()
    await bad.boot.runStageA()
    await doneBad
    expect(bad.boot.stage()).toBe('fatal')
  })
})
