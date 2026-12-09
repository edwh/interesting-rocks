// The `data-update` job (architecture.md 8.3, data.md D-DATA-26): once a day, while the app is in the foreground and has
// a connection, ask the data side to check for new places. The check, the choice of whether to download (only on an
// unmetered connection unless the person asked, never on "Ask me first"), the install, the reconcile and the switch are
// the update machine's (core/src/data/updater.ts); this job only decides that a check is due.
//
// It needs no sign-in and not the account server: the places come from the data address, which is set even when no
// account server is. A manual sync ("Send now" on a report) does not force a check: the person checks for new places
// from the data page, which calls the machine directly, so a report sent by hand never starts a download.
import type { Clock } from '../ports/clock'
import type { JobResult, SyncJob, SyncJobContext } from './engine'

/** Once a day (data.md 11.4: `now - data.lastCheckAt >= 24 h`). */
export const DATA_CHECK_GAP_MS = 24 * 3600 * 1000

/** What the job needs from the data side (the app's data service). */
export interface DataUpdateTarget {
  /** An automatic check (`manual: false`): the machine applies its own guards and may download. Never throws for a failed check. */
  check(o: { manual: boolean }): Promise<void>
  /** When the last check began (`data.lastCheckAt`), epoch ms, or null when there has been none. */
  lastCheckAt(): Promise<number | null>
}

export interface DataUpdateJobDeps {
  target: DataUpdateTarget
  clock: Pick<Clock, 'now'>
  /** Shortened by the browser tests; default a day. */
  gapMs?: number
}

export class DataUpdateJob implements SyncJob {
  readonly name = 'data-update'
  readonly needsNetwork = true
  readonly needsSignIn = false
  readonly needsServer = false
  private readonly d: DataUpdateJobDeps
  private readonly gapMs: number

  constructor(d: DataUpdateJobDeps) {
    this.d = d
    this.gapMs = d.gapMs ?? DATA_CHECK_GAP_MS
  }

  private async due(): Promise<boolean> {
    const last = await this.d.target.lastCheckAt()
    if (last === null) return true
    const now = this.d.clock.now()
    // A clock set back before the last check would otherwise stop checks until it caught up.
    return last > now || now - last >= this.gapMs
  }

  /** For the engine's tick: a check is due. A failure to read counts as nothing to do (the run says why). */
  async hasWork(): Promise<boolean> {
    try {
      return await this.due()
    } catch {
      return false
    }
  }

  async run(_ctx: SyncJobContext): Promise<JobResult> {
    if (!(await this.due())) return { skipped: 'not_due' }
    await this.d.target.check({ manual: false })
    return {}
  }
}
