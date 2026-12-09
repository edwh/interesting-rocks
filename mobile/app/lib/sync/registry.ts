// The list of jobs the sync engine runs, and the handle that reaches the engine once it exists. Kept apart from the engine
// so a task can register its job (community status, data update, suggestions) before stage B has built the engine: the job
// is simply in the list when the engine starts. The engine reads the list on every pass, so a job added later runs on the
// next one too.
import type { SyncEngine, SyncJob, SyncReason } from '@rocks/core/sync'

export class SyncRegistry {
  /** The live list the engine is built with. Do not replace it. */
  readonly jobs: SyncJob[] = []
  private engine: SyncEngine | null = null

  /** Adds a job after the ones already there. Returns the function that takes it out again. */
  register(job: SyncJob): () => void {
    if (this.jobs.some((j) => j.name === job.name)) throw new Error(`the sync job "${job.name}" is already registered`)
    this.jobs.push(job)
    return () => {
      const i = this.jobs.indexOf(job)
      if (i >= 0) this.jobs.splice(i, 1)
    }
  }

  /** Puts the app's own jobs in front, in this order: they run before anything a screen registered. */
  prepend(jobs: readonly SyncJob[]): void {
    for (const job of jobs) {
      if (this.jobs.some((j) => j.name === job.name)) throw new Error(`the sync job "${job.name}" is already registered`)
    }
    this.jobs.unshift(...jobs)
  }

  attach(engine: SyncEngine | null): void {
    this.engine = engine
  }

  /** Asks the engine for a run; nothing happens before it exists or after it was stopped. */
  trigger(reason: SyncReason): void {
    this.engine?.trigger(reason)
  }
}
