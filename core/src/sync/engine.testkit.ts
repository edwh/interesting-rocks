// Fakes for the engine tests: network, foreground events, a quiet log, and scripted jobs.
import type { Cancel } from '../ports/clock'
import type { NetStatus } from '../ports/device'
import type { AppLog, LogEntry } from '../ports/log'
import type { JobResult, SyncJob, SyncJobContext } from './engine'

export class FakeNetwork {
  private cbs: ((s: NetStatus) => void)[] = []
  private current: NetStatus = { online: true, type: 'wifi' }
  async status(): Promise<NetStatus> {
    return this.current
  }
  onChange(cb: (s: NetStatus) => void): Cancel {
    this.cbs.push(cb)
    return () => {
      this.cbs = this.cbs.filter((x) => x !== cb)
    }
  }
  set(s: NetStatus): void {
    this.current = s
    for (const cb of [...this.cbs]) cb(s)
  }
  listeners(): number {
    return this.cbs.length
  }
}

export class FakeLife {
  private cbs: (() => void)[] = []
  private bg: (() => void)[] = []
  onForeground(cb: () => void): Cancel {
    this.cbs.push(cb)
    return () => {
      this.cbs = this.cbs.filter((x) => x !== cb)
    }
  }
  onBackground(cb: () => void): Cancel {
    this.bg.push(cb)
    return () => {
      this.bg = this.bg.filter((x) => x !== cb)
    }
  }
  emitForeground(): void {
    for (const cb of [...this.cbs]) cb()
  }
  emitBackground(): void {
    for (const cb of [...this.bg]) cb()
  }
  listeners(): number {
    return this.cbs.length + this.bg.length
  }
}

export class QuietLog implements Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'> {
  readonly lines: string[] = []
  debug(tag: string, msg: string): void {
    this.lines.push(`debug ${tag} ${msg}`)
  }
  info(tag: string, msg: string): void {
    this.lines.push(`info ${tag} ${msg}`)
  }
  warn(tag: string, msg: string): void {
    this.lines.push(`warn ${tag} ${msg}`)
  }
  error(tag: string, msg: string): void {
    this.lines.push(`error ${tag} ${msg}`)
  }
  entries(): readonly LogEntry[] {
    return []
  }
}

/** A job whose behaviour each test scripts. */
export class FakeJob implements SyncJob {
  readonly name: string
  needsNetwork: boolean
  needsSignIn: boolean
  readonly calls: SyncJobContext[] = []
  /** Called for each run; throw to fail. Default: succeed. */
  behaviour: (ctx: SyncJobContext, n: number) => Promise<JobResult | void> | JobResult | void = () => undefined
  work = false
  /** Optional gate: the run waits for release() (to test single-flight). */
  private gate: Promise<void> | null = null
  private open: (() => void) | null = null

  constructor(name: string, o: { needsNetwork?: boolean; needsSignIn?: boolean } = {}) {
    this.name = name
    this.needsNetwork = o.needsNetwork ?? true
    this.needsSignIn = o.needsSignIn ?? false
  }
  async hasWork(): Promise<boolean> {
    return this.work
  }
  hold(): void {
    this.gate = new Promise<void>((r) => {
      this.open = r
    })
  }
  release(): void {
    this.open?.()
    this.gate = null
  }
  async run(ctx: SyncJobContext): Promise<JobResult | void> {
    this.calls.push(ctx)
    if (this.gate) await this.gate
    return this.behaviour(ctx, this.calls.length)
  }
}
