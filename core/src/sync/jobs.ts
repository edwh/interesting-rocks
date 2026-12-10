// The small jobs that wrap other areas for the engine (architecture 8.3): `device` and `outbox`. The `marks` job is in
// marksJob.ts. Each is a few lines because the work is in DeviceIdentity and ReportOutbox.

import type { DeviceIdentity } from '../auth/device'
import type { PhotoOutbox } from '../photos/outbox'
import type { ReportOutbox } from '../reports/outbox'
import type { JobResult, SyncJob, SyncJobContext } from './engine'

/** Makes sure this install has a device token. Needs the network but not a sign-in. */
export class DeviceJob implements SyncJob {
  readonly name = 'device'
  readonly needsNetwork = true
  readonly needsSignIn = false
  private readonly identity: Pick<DeviceIdentity, 'ensure'>
  constructor(identity: Pick<DeviceIdentity, 'ensure'>) {
    this.identity = identity
  }
  async run(_ctx: SyncJobContext): Promise<JobResult> {
    await this.identity.ensure()
    return {}
  }
}

/**
 * The photo outbox (photos.md section 3), run after `outbox` so a photo's visit log goes first: photos one at a time, then
 * removals, then news of own photos when asked. Needs the network and a sign-in. With the server's feature flag off (or not
 * yet read) it does nothing at all and asks nothing.
 */
export class PhotosJob implements SyncJob {
  readonly name = 'photos'
  readonly needsNetwork = true
  readonly needsSignIn = true
  private readonly photos: Pick<PhotoOutbox, 'sendDue' | 'hasWork' | 'isEnabled'>
  constructor(photos: Pick<PhotoOutbox, 'sendDue' | 'hasWork' | 'isEnabled'>) {
    this.photos = photos
  }
  hasWork(): Promise<boolean> {
    return this.photos.hasWork()
  }
  async run(_ctx: SyncJobContext): Promise<JobResult> {
    if (!this.photos.isEnabled()) return { skipped: 'photos_off' }
    await this.photos.sendDue()
    return {}
  }
}

/** Sends unsent reports and withdrawals, oldest first. Needs the network and a sign-in. */
export class OutboxJob implements SyncJob {
  readonly name = 'outbox'
  readonly needsNetwork = true
  readonly needsSignIn = true
  private readonly outbox: Pick<ReportOutbox, 'sendDue' | 'pendingCount'>
  constructor(outbox: Pick<ReportOutbox, 'sendDue' | 'pendingCount'>) {
    this.outbox = outbox
  }
  async hasWork(): Promise<boolean> {
    return (await this.outbox.pendingCount()) > 0
  }
  async run(_ctx: SyncJobContext): Promise<JobResult> {
    await this.outbox.sendDue()
    return {}
  }
}
