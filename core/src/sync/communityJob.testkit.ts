// Fakes for the community status job: the status cache half of the user store, and the two status endpoints of the server
// (api.md 9.1 and 9.2), with a numbered change history so the cursor means something.
import type { CommunityStatus, StatusChangesResponse, StatusResponse } from '../api/types'
import { ServerError } from '../server/error'
import type { StatusStore } from './communityJob'

export class MemoryStatusStore implements StatusStore {
  readonly rows = new Map<string, { body: string; fetchedAt: number }>()
  readonly sync = new Map<string, string>()
  prunedTo: number | null = null
  async getStatus(ids: readonly string[]): Promise<Map<string, { body: string; fetchedAt: number }>> {
    const out = new Map<string, { body: string; fetchedAt: number }>()
    for (const id of ids) {
      const r = this.rows.get(id)
      if (r) out.set(id, { ...r })
    }
    return out
  }
  async putStatus(rows: readonly { placeId: string; body: string; fetchedAt: number }[]): Promise<void> {
    for (const r of rows) this.rows.set(r.placeId, { body: r.body, fetchedAt: r.fetchedAt })
  }
  async pruneStatus(maxRows: number): Promise<void> {
    this.prunedTo = maxRows
    const over = this.rows.size - maxRows
    if (over <= 0) return
    const oldest = [...this.rows.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt).slice(0, over)
    for (const [id] of oldest) this.rows.delete(id)
  }
  async getSync(key: string): Promise<string | null> {
    return this.sync.get(key) ?? null
  }
  async setSync(key: string, value: string): Promise<void> {
    this.sync.set(key, value)
  }
}

/** A server that holds one record per place and a numbered list of changes. */
export class FakeStatusServer {
  readonly records = new Map<string, CommunityStatus>()
  private readonly changes: { seq: number; id: string }[] = []
  private seq = 0
  /** The ids of each `status` call, and the `since` of each `statusChanges` call, for assertions. */
  readonly statusCalls: string[][] = []
  readonly changeCalls: (string | undefined)[] = []
  /** The next call throws this. */
  failNext: unknown = null
  /** Largest answer of a changes page. */
  pageSize = 500
  /** A `since` above this answers 409 cursor_mismatch (a restored server). */
  highest = (): number => this.seq

  set(rec: CommunityStatus): void {
    this.records.set(rec.id, rec)
    this.changes.push({ seq: ++this.seq, id: rec.id })
  }
  remove(id: string): void {
    this.records.delete(id)
    this.changes.push({ seq: ++this.seq, id })
  }

  private maybeFail(): void {
    if (this.failNext) {
      const e = this.failNext
      this.failNext = null
      throw e
    }
  }

  async status(ids: readonly string[]): Promise<StatusResponse> {
    this.statusCalls.push([...ids])
    this.maybeFail()
    if (ids.length < 1 || ids.length > 100) throw new Error('status takes 1 to 100 ids')
    return { status: ids.flatMap((id) => (this.records.has(id) ? [this.records.get(id) as CommunityStatus] : [])), asOf: String(this.seq) }
  }

  async statusChanges(o: { since?: string; limit?: number } = {}): Promise<StatusChangesResponse> {
    this.changeCalls.push(o.since)
    this.maybeFail()
    const since = o.since === undefined || o.since === '' ? 0 : Number(o.since)
    if (since > this.seq) throw new ServerError({ kind: 'conflict', action: 'permanent', retryable: false, status: 409, code: 'cursor_mismatch', detail: '409' })
    const limit = Math.min(o.limit ?? 500, this.pageSize)
    // Each place appears once, at its latest change, oldest first.
    const latest = new Map<string, number>()
    for (const c of this.changes) latest.set(c.id, c.seq)
    const list = [...latest.entries()].filter(([, s]) => s > since).sort((a, b) => a[1] - b[1])
    const page = list.slice(0, limit)
    const items = page.map(([id]) => (this.records.has(id) ? (this.records.get(id) as CommunityStatus) : { id, removed: true as const }))
    const cursor = page.length > 0 ? String(page[page.length - 1]![1]) : String(since)
    return { items, cursor: list.length > limit ? cursor : String(this.seq), more: list.length > limit }
  }
}
