// The main-thread side of the clustering worker (architecture.md 9.1, 9.2): numbers every request, drops replies
// that are not the latest, and falls back to the same engine on the main thread when the worker cannot be made,
// dies, says error or does not become ready. No DOM and no Worker API here: a Transport hides both.
import type { Cancel, Clock } from '@rocks/core/ports'
import type { Bbox, ClusterReply, FromWorker, PinFilter, ToWorker } from './protocol'

/** One channel to an engine: a Web Worker, or the engine run on this thread. */
export interface Transport {
  post(msg: ToWorker, transfer?: Transferable[]): void
  /** Called once, before the first post. `onFail` is for a channel that broke (a worker's `error` event). */
  listen(onMessage: (m: FromWorker) => void, onFail: (e: Error) => void): void
  close(): void
}

export interface ClientDeps {
  clock: Clock
  /** Null where there is no Worker; the client then starts on the main thread. */
  makeWorker: (() => Transport) | null
  makeInline: () => Transport
  log?: (level: 'info' | 'warn', msg: string, data?: Record<string, string | number | boolean>) => void
  /** How long the worker has to become ready before the client gives up on it (default 15 s). */
  initTimeoutMs?: number
}

export type ClientMode = 'idle' | 'worker' | 'inline' | 'closed'

interface Waiting<T> {
  seq: number
  msg: ToWorker
  resolve: (v: T | null) => void
}

export class ClusterClient {
  private transport: Transport | null = null
  private current: ClientMode = 'idle'
  private epoch = 0
  private clustersSeq = 0
  private expandSeq = 0
  private initArgs: { points: ArrayBuffer; layerCount: number } | null = null
  private initDone: { resolve: (v: { n: number; ms: number }) => void; reject: (e: Error) => void } | null = null
  private isReady = false
  private lastFilter: { epoch: number; spec: PinFilter } | null = null
  private filterWait: { epoch: number; resolve: (v: { passing: number; ms: number } | null) => void } | null = null
  private clustersWait: Waiting<ClusterReply> | null = null
  private expandWait: Waiting<number> | null = null
  private timer: Cancel | null = null

  constructor(private readonly d: ClientDeps) {}

  get mode(): ClientMode {
    return this.current
  }

  /** Starts the engine and reads the points file in it. Rejects only when the main-thread engine refuses the file too. */
  init(points: ArrayBuffer, layerCount: number): Promise<{ n: number; ms: number }> {
    this.initArgs = { points, layerCount }
    return new Promise((resolve, reject) => {
      this.initDone = { resolve, reject }
      if (this.d.makeWorker === null) {
        this.startInline()
        return
      }
      try {
        this.attach(this.d.makeWorker(), 'worker')
      } catch (e) {
        this.log('warn', `the clustering worker could not be made: ${String(e)}; clustering on the main thread`)
        this.startInline()
        return
      }
      this.timer = this.d.clock.after(this.d.initTimeoutMs ?? 15_000, () => {
        this.timer = null
        if (!this.isReady) this.fallback('the clustering worker did not become ready')
      })
      // The worker gets a copy, so the original is still here for a fallback.
      const copy = points.slice(0)
      this.transport?.post({ t: 'init', points: copy, layerCount }, [copy])
      this.postEarlyFilter()
    })
  }

  /**
   * A new points file for the engine that is running (the places were updated, data.md D-DATA-25 `dataChanged`). The
   * index built from the old file is gone: waiting requests are answered with nothing and the caller sends its filter
   * again. Before the first init it is the first init.
   */
  reload(points: ArrayBuffer, layerCount: number): Promise<{ n: number; ms: number }> {
    if (this.current === 'idle') return this.init(points, layerCount)
    if (this.current === 'closed' || this.transport === null) return Promise.reject(new Error('the clustering engine is closed'))
    this.initArgs = { points, layerCount }
    this.epoch++
    this.filterWait?.resolve(null)
    this.filterWait = null
    this.settleWaiting()
    this.initDone?.reject(new Error('replaced by a newer points file'))
    return new Promise((resolve, reject) => {
      this.initDone = { resolve, reject }
      // The worker gets a copy, so the original is still here for a fallback.
      const copy = this.current === 'worker' ? points.slice(0) : points
      this.transport?.post({ t: 'init', points: copy, layerCount }, this.current === 'worker' ? [copy] : undefined)
    })
  }

  /** A new filter: the index is rebuilt. Resolves with the count, or null when a newer filter came first. */
  filter(spec: PinFilter): Promise<{ passing: number; ms: number } | null> {
    this.epoch++
    this.lastFilter = { epoch: this.epoch, spec }
    this.filterWait?.resolve(null)
    this.settleWaiting()
    if (this.current === 'closed') return Promise.resolve(null)
    return new Promise((resolve) => {
      this.filterWait = { epoch: this.epoch, resolve }
      this.transport?.post({ t: 'filter', epoch: this.epoch, spec })
    })
  }

  /** The places and clusters in the box. Null when a later request, a new filter or a dispose made this one stale. */
  clusters(bbox: Bbox, zoom: number): Promise<ClusterReply | null> {
    if (this.current === 'closed') return Promise.resolve(null)
    this.clustersWait?.resolve(null)
    return new Promise((resolve) => {
      const msg: ToWorker = { t: 'clusters', seq: ++this.clustersSeq, epoch: this.epoch, bbox, zoom }
      this.clustersWait = { seq: this.clustersSeq, msg, resolve }
      this.transport?.post(msg)
    })
  }

  /** The zoom at which the cluster breaks up, or null when the cluster is gone or the answer is stale. */
  expand(clusterId: number): Promise<number | null> {
    if (this.current === 'closed') return Promise.resolve(null)
    this.expandWait?.resolve(null)
    return new Promise((resolve) => {
      const msg: ToWorker = { t: 'expand', seq: ++this.expandSeq, epoch: this.epoch, clusterId }
      this.expandWait = { seq: this.expandSeq, msg, resolve }
      this.transport?.post(msg)
    })
  }

  dispose(): void {
    if (this.current === 'closed') return
    this.cancelTimer()
    this.transport?.post({ t: 'dispose' })
    this.transport?.close()
    this.transport = null
    this.current = 'closed'
    this.filterWait?.resolve(null)
    this.filterWait = null
    this.settleWaiting()
  }

  // ---- inside ----------------------------------------------------------------------------------------------

  private attach(t: Transport, mode: 'worker' | 'inline'): void {
    this.transport = t
    this.current = mode
    t.listen(
      (m) => this.receive(t, m),
      (e) => {
        if (this.transport === t) this.fail(e.message)
      },
    )
  }

  private startInline(): void {
    const args = this.initArgs
    if (args === null) return
    this.attach(this.d.makeInline(), 'inline')
    this.transport?.post({ t: 'init', points: args.points, layerCount: args.layerCount })
    if (!this.isReady) this.postEarlyFilter()
  }

  /** A filter, or a request, given before the engine was started is sent right after its init. */
  private postEarlyFilter(): void {
    if (this.lastFilter !== null) this.transport?.post({ t: 'filter', epoch: this.lastFilter.epoch, spec: this.lastFilter.spec })
    if (this.clustersWait !== null) this.transport?.post(this.clustersWait.msg)
    if (this.expandWait !== null) this.transport?.post(this.expandWait.msg)
  }

  private receive(from: Transport, m: FromWorker): void {
    if (this.transport !== from) return // a closed channel's late message
    switch (m.t) {
      case 'ready':
        this.isReady = true
        this.cancelTimer()
        this.initDone?.resolve({ n: m.n, ms: m.ms })
        this.initDone = null
        return
      case 'filtered':
        if (this.filterWait !== null && m.epoch === this.filterWait.epoch && m.epoch === this.epoch) {
          this.filterWait.resolve({ passing: m.passing, ms: m.ms })
          this.filterWait = null
        }
        return
      case 'clusters':
        if (this.clustersWait !== null && m.epoch === this.epoch && m.seq === this.clustersWait.seq && m.seq === this.clustersSeq) {
          const w = this.clustersWait
          this.clustersWait = null
          w.resolve({ items: m.items, total: m.total })
        }
        return
      case 'expandZoom':
        if (this.expandWait !== null && m.epoch === this.epoch && m.seq === this.expandWait.seq && m.seq === this.expandSeq) {
          const w = this.expandWait
          this.expandWait = null
          w.resolve(m.zoom < 0 ? null : m.zoom)
        }
        return
      case 'error':
        this.fail(`${m.where}: ${m.message}`)
        return
    }
  }

  /** A worker that failed goes to the main thread; the main thread failing is the end of the road. */
  private fail(reason: string): void {
    if (this.current === 'worker') {
      this.fallback(reason)
      return
    }
    this.log('warn', `the clustering engine failed: ${reason}`)
    if (this.initDone !== null) {
      this.initDone.reject(new Error(reason))
      this.initDone = null
    }
    this.settleWaiting()
    this.filterWait?.resolve(null)
    this.filterWait = null
  }

  private fallback(reason: string): void {
    this.cancelTimer()
    this.log('warn', `${reason}; clustering on the main thread`)
    this.transport?.close()
    this.transport = null
    this.startInline()
    const t = this.transport as Transport | null
    if (t === null) return
    // startInline already sent all of this when the worker never got ready; otherwise it is sent here.
    if (!this.isReady) return
    if (this.lastFilter !== null) t.post({ t: 'filter', epoch: this.lastFilter.epoch, spec: this.lastFilter.spec })
    if (this.clustersWait !== null) t.post(this.clustersWait.msg)
    if (this.expandWait !== null) t.post(this.expandWait.msg)
  }

  private settleWaiting(): void {
    this.clustersWait?.resolve(null)
    this.clustersWait = null
    this.expandWait?.resolve(null)
    this.expandWait = null
  }

  private cancelTimer(): void {
    this.timer?.()
    this.timer = null
  }

  private log(level: 'info' | 'warn', msg: string): void {
    this.d.log?.(level, msg)
  }
}
