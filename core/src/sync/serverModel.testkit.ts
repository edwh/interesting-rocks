// A model of POST /v1/sync written from api.md section 7, for tests: it applies the merge rule, takes a sequence number
// for every stored change, remembers each device's cursor, pages with `more`, and rejects bad rows. It plays the
// scenarios of fixtures/reports/sync-scenarios.json and serves as the fake server of the marks job tests.

import type { SyncKind, SyncPushItem, SyncRequest, SyncResponse, SyncRow } from '../api/types'
import { mergeIncoming, validateSyncItem } from './merge'

export interface ModelStep {
  expect: {
    accepted: number
    lost: SyncResponse['lost']
    rejected: { kind: string; placeId: string; reason: string }[]
    more: boolean
    returned: { kind: string; placeId: string; present: boolean; at: number; device: string }[]
  }
}

interface Stored {
  row: SyncRow
  seq: number
}

export class ServerModel {
  readonly syncId = 'k3v9x2ab'
  private readonly stored = new Map<string, Stored>()
  private counter = 0
  private readonly cursors = new Map<string, number>()
  private readonly nowMs: () => number
  /** How many requests were answered, for tests. */
  requests = 0
  /** When set, the next sync answers 409 cursor_mismatch once (the cursor belongs to another account). */
  failWith: { status: number; error: string } | null = null

  constructor(o: { nowMs: () => number }) {
    this.nowMs = o.nowMs
  }

  /**
   * One request from `device`. The cursor is the one from that device's previous response unless `fresh` (start again) or
   * the request names its own `cursor` as "<syncId>.<seq>".
   */
  sync(device: string, req: SyncRequest, o: { fresh?: boolean } = {}): SyncResponse {
    this.requests++
    const now = this.nowMs()
    const lost: SyncResponse['lost'] = []
    const rejected: SyncResponse['rejected'] = []
    let accepted = 0
    for (const item of req.items) {
      const reason = validateSyncItem(item, now)
      if (reason) {
        rejected.push({ kind: String((item as { kind: unknown }).kind), placeId: String((item as { placeId: unknown }).placeId), reason })
        continue
      }
      const key = `${item.kind}:${item.placeId}`
      const cur = this.stored.get(key)
      const verdict = mergeIncoming(cur ? cur.row : null, { at: item.at, device })
      if (verdict === 'lost') {
        lost.push({ kind: item.kind, placeId: item.placeId, winner: { at: cur!.row.at, device: cur!.row.device, present: cur!.row.present } })
      } else {
        accepted++
        if (verdict === 'accepted') this.stored.set(key, { row: { ...item, device }, seq: ++this.counter })
      }
    }

    let since = 0
    if (req.cursor) since = Number(req.cursor.split('.')[1] ?? 0)
    else if (!o.fresh) since = this.cursors.get(device) ?? 0
    const limit = req.limit ?? 300
    const changes = [...this.stored.values()].filter((s) => s.seq > since).sort((a, b) => a.seq - b.seq)
    const page = changes.slice(0, limit)
    const more = changes.length > limit
    const cursorSeq = more ? page[page.length - 1]!.seq : this.counter
    this.cursors.set(device, cursorSeq)
    return {
      items: page.map((s) => s.row),
      accepted,
      lost,
      rejected,
      cursor: `${this.syncId}.${cursorSeq}`,
      more,
      serverNowMs: now,
    }
  }

  /** The account's rows after the run: kind, placeId, present, at, device; sorted by kind then placeId. */
  rows(): { kind: SyncKind; placeId: string; present: boolean; at: number; device: string }[] {
    return [...this.stored.values()]
      .map((s) => ({ kind: s.row.kind, placeId: s.row.placeId, present: s.row.present, at: s.row.at, device: s.row.device }))
      .sort((a, b) => (a.kind === b.kind ? (a.placeId < b.placeId ? -1 : 1) : a.kind < b.kind ? -1 : 1))
  }

  /** Test helper: put a row in directly with the next sequence number. */
  seed(row: SyncRow): void {
    this.stored.set(`${row.kind}:${row.placeId}`, { row, seq: ++this.counter })
  }
}

export type { SyncPushItem }
