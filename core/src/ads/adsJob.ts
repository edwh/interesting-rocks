// The `ads` job (REQ-18, decisions.md I-21; the pattern of the data-update job, architecture.md 8.3): fetch the owner's
// list of advertisements from the data address the first time the app is online after it starts, and after that at
// most once a day. It needs no sign-in and not the account server. The fetching and keeping are the ads port's.
import type { Clock } from '../ports/clock'
import type { JobResult, SyncJob, SyncJobContext } from '../sync/engine'

/** Once a day, after the fetch at start. */
export const ADS_FETCH_GAP_MS = 24 * 3600 * 1000

/** What the job needs from the ads side. */
export interface AdsJobTarget {
  /** Fetches the list now and keeps it when it is good. Never throws for a failed fetch. */
  refresh(): Promise<void>
  /** When the kept list was last fetched, epoch ms, or null when never. */
  lastFetchAt(): Promise<number | null>
}

export interface AdsJobDeps {
  target: AdsJobTarget
  clock: Pick<Clock, 'now'>
  gapMs?: number
}

export class AdsJob implements SyncJob {
  readonly name = 'ads'
  readonly needsNetwork = true
  readonly needsSignIn = false
  readonly needsServer = false
  private readonly d: AdsJobDeps
  private readonly gapMs: number
  /** A fetch has begun since the app started. */
  private fetchedThisRun = false
  private inFlight: Promise<void> | null = null

  constructor(d: AdsJobDeps) {
    this.d = d
    this.gapMs = d.gapMs ?? ADS_FETCH_GAP_MS
  }

  private async due(): Promise<boolean> {
    if (!this.fetchedThisRun) return true
    const last = await this.d.target.lastFetchAt()
    if (last === null) return true
    const now = this.d.clock.now()
    // A clock set back before the last fetch would otherwise stop fetches until it caught up.
    return last > now || now - last >= this.gapMs
  }

  async hasWork(): Promise<boolean> {
    if (this.inFlight !== null) return false
    try {
      return await this.due()
    } catch {
      return false
    }
  }

  async run(_ctx: SyncJobContext): Promise<JobResult> {
    // Two callers at once (the engine's start and the store's own) make one fetch.
    if (this.inFlight !== null) {
      await this.inFlight
      return { skipped: 'busy' }
    }
    if (!(await this.due())) return { skipped: 'not_due' }
    if (this.inFlight !== null) {
      await this.inFlight
      return { skipped: 'busy' }
    }
    this.fetchedThisRun = true
    this.inFlight = this.d.target.refresh()
    try {
      await this.inFlight
    } finally {
      this.inFlight = null
    }
    return {}
  }
}
