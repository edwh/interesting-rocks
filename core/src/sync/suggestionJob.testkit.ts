// The outbox half of the user store in memory, with the semantics written in storage.ts (state = 'queued' and due, oldest first).
import type { NewOutboxRow, OutboxRow } from '../ports/storage'
import type { OutboxStore } from './suggestionJob'

export class MemoryOutboxStore implements OutboxStore {
  readonly rows = new Map<string, OutboxRow>()
  async insertOutbox(o: NewOutboxRow): Promise<void> {
    if (this.rows.has(o.clientId)) throw new Error(`UNIQUE constraint failed: outbox.client_id (${o.clientId})`)
    this.rows.set(o.clientId, { ...o, updatedAt: o.createdAt, attempts: 0, nextAttemptAt: null, lastError: null })
  }
  async dueOutbox(now: number, limit: number): Promise<OutboxRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.state === 'queued' && (r.nextAttemptAt === null || r.nextAttemptAt <= now))
      .sort((a, b) => a.createdAt - b.createdAt || (a.clientId < b.clientId ? -1 : 1))
      .slice(0, Math.min(limit, 20))
      .map((r) => ({ ...r }))
  }
  async updateOutbox(id: string, patch: Partial<Pick<OutboxRow, 'state' | 'body' | 'attempts' | 'nextAttemptAt' | 'lastError'>>, now: number): Promise<void> {
    const r = this.rows.get(id)
    if (!r) throw new Error('no such row')
    Object.assign(r, patch, { updatedAt: now })
  }
}
