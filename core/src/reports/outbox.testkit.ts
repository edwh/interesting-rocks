// Fakes for the outbox tests: the report half of the user store, and the report half of the server (idempotent on the id,
// with a switch that loses the answer after the server has stored the report).
import { canonicalise, contentHash } from './canonical'
import { validateReport } from './validate'
import type { HttpPort, HttpRequest, HttpResponse } from '../ports/http'
import { TransportError } from '../ports/http'
import type { NewReportRow, ReportRow } from '../ports/storage'
import type { ReportStore } from './outbox'

export class MemoryReportStore implements ReportStore {
  readonly rows = new Map<string, ReportRow>()
  /** Every state a row was moved to, in order, for assertions. */
  readonly log: string[] = []
  async insertReport(r: NewReportRow): Promise<void> {
    if (this.rows.has(r.clientId)) throw new Error(`UNIQUE constraint failed: reports.client_id (${r.clientId})`)
    this.rows.set(r.clientId, { ...r, account: r.account ?? null, updatedAt: r.createdAt, attempts: 0, nextAttemptAt: null, lastError: null, sentAt: null, serverId: null })
    this.log.push(`${r.clientId.slice(-4)}:insert:${r.state}`)
  }
  async getReport(id: string): Promise<ReportRow | null> {
    const r = this.rows.get(id)
    return r ? { ...r } : null
  }
  /** The account whose marks the phone holds (sync_state marks.account), for listReports with account null. */
  owner: string | null = null
  private ofAccount(r: ReportRow, account: string | null | undefined): boolean {
    if (account === undefined) return true
    const want = account ?? this.owner
    return r.account == null || (want !== null && r.account === want)
  }
  async listReports(o: { placeId?: string; states?: readonly string[]; limit: number; account?: string | null }): Promise<ReportRow[]> {
    return [...this.rows.values()]
      .filter((r) => (o.placeId === undefined || r.placeId === o.placeId) && (o.states === undefined || o.states.includes(r.state)) && this.ofAccount(r, o.account))
      .sort((a, b) => b.createdAt - a.createdAt || (a.clientId < b.clientId ? 1 : -1))
      .slice(0, Math.min(o.limit, 500))
      .map((r) => ({ ...r }))
  }
  async claimReports(account: string): Promise<number> {
    let n = 0
    for (const r of this.rows.values()) {
      if (r.account == null) {
        r.account = account
        n++
      }
    }
    return n
  }
  async dueReports(now: number, limit: number, account?: string): Promise<ReportRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.state === 'queued' && (r.nextAttemptAt === null || r.nextAttemptAt <= now) && this.ofAccount(r, account))
      .sort((a, b) => a.createdAt - b.createdAt || (a.clientId < b.clientId ? -1 : 1))
      .slice(0, Math.min(limit, 20))
      .map((r) => ({ ...r }))
  }
  async updateReport(id: string, patch: Partial<Pick<ReportRow, 'state' | 'body' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'sentAt' | 'serverId'>>, now: number): Promise<void> {
    const r = this.rows.get(id)
    if (!r) throw new Error('no such report')
    Object.assign(r, patch, { updatedAt: now })
    if (patch.state) this.log.push(`${id.slice(-4)}:${patch.state}`)
  }
  async deleteReport(id: string): Promise<void> {
    this.rows.delete(id)
    this.log.push(`${id.slice(-4)}:deleted`)
  }
}

/** POST /v1/reports and DELETE /v1/reports/{id} as api.md 8.1 and 8.4 describe them. */
export class FakeReportsServer implements HttpPort {
  /** Each report with the bearer that sent it: as on the real server, a report is another account's to every other bearer. */
  readonly stored = new Map<string, { hash: string; status: 'active' | 'withdrawn'; canonical: string; by?: string }>()
  readonly requests: HttpRequest[] = []
  /** The next n answers are lost after the server handled the request. */
  loseAnswers = 0
  /** Answers given to the next requests instead of handling them. */
  readonly scripted: HttpResponse[] = []
  private readonly nowMs: () => number
  constructor(nowMs: () => number) {
    this.nowMs = nowMs
  }

  async request(r: HttpRequest): Promise<HttpResponse> {
    this.requests.push(r)
    const s = this.scripted.shift()
    if (s) return s
    const res = this.handle(r)
    if (this.loseAnswers > 0) {
      this.loseAnswers--
      throw new TransportError('timeout', 'answer lost')
    }
    return res
  }

  private json(status: number, body: unknown): HttpResponse {
    return { status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(body) }
  }

  private handle(r: HttpRequest): HttpResponse {
    const path = r.url.replace(/^https?:\/\/[^/]+/, '')
    if (r.method === 'POST' && path === '/v1/reports') {
      let raw: unknown
      try {
        raw = JSON.parse(r.body ?? '')
      } catch {
        return this.json(400, { error: 'bad_request', field: '', reason: 'wrong_type' })
      }
      const v = validateReport(raw, { nowMs: this.nowMs() })
      if (!v.ok) return this.json(v.status, { error: v.error, field: v.field, reason: v.reason })
      const canonical = canonicalise(v.report)
      const hash = contentHash(canonical)
      const have = this.stored.get(v.report.id)
      const summary = { report: { id: v.report.id, placeId: v.report.place.id, layer: v.report.place.layer, day: v.report.day, outcome: v.report.outcome, status: have?.status ?? 'active', createdDay: '2026-12-08', parts: [] } }
      if (have) return have.hash === hash ? this.json(200, summary) : this.json(409, { error: 'id_conflict' })
      this.stored.set(v.report.id, { hash, status: 'active', canonical, by: r.headers?.authorization ?? '' })
      return this.json(201, summary)
    }
    const del = /^\/v1\/reports\/([^/]+)$/.exec(path)
    if (r.method === 'DELETE' && del) {
      const have = this.stored.get(decodeURIComponent(del[1]!))
      if (!have || (have.by !== undefined && have.by !== (r.headers?.authorization ?? ''))) return this.json(404, { error: 'not_found' })
      have.status = 'withdrawn'
      return this.json(200, { id: del[1], status: 'withdrawn', createdDay: '2026-12-08', parts: [], report: {} })
    }
    return this.json(404, { error: 'not_found' })
  }

  activeCount(): number {
    return [...this.stored.values()].filter((s) => s.status === 'active').length
  }
}
