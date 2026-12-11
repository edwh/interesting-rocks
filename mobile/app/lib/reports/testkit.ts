// Test support for the reports code and screens: a server that keeps reports as api.md describes (idempotent on the id, withdraw,
// the list with per-part review), a real user database in memory, and a ReportsService wired to them. No test code in the app.
import type { CreateReportResponse, PartReview, Report, ReportListResponse, StoredReport } from '@rocks/core/api'
import type { UserStore } from '@rocks/core/ports'
import { FakeClock } from '@rocks/core/ports/fakes'
import { ReportOutbox, canonicalise, validateReport } from '@rocks/core/reports'
import type { ServerApi } from '@rocks/core/server'
import { ServerError } from '@rocks/core/server'
import type { SyncReason } from '@rocks/core/sync'
import { FakeStatusServer } from '@rocks/core/sync/communityJob.testkit'
import { fakeServerApi, serverError } from '~/lib/account/fake'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { ReportsService } from './service'

export const NOW = 1796731200000 // 2026-12-08T12:00:00Z

export class FakeReportServer {
  readonly stored = new Map<string, { text: string; status: 'active' | 'withdrawn'; parts: { part: string; review: PartReview }[]; createdDay: string }>()
  readonly createCalls: string[] = []
  readonly withdrawCalls: string[] = []
  listCalls = 0
  /** The next create fails with this (then it is cleared). */
  createFails: unknown = null
  /** Run as each create arrives, before anything else: a test looks at the phone while a report is being sent. */
  onCreate: (() => Promise<void> | void) | null = null
  /** The next create stores the report and then loses the answer. */
  loseAnswer = false
  withdrawFails: unknown = null
  listFails: unknown = null
  private readonly nowMs: () => number
  constructor(nowMs: () => number) {
    this.nowMs = nowMs
  }

  /** What the owner did: set the review of a stored report's parts. */
  review(id: string, parts: { part: string; review: PartReview }[]): void {
    const s = this.stored.get(id)
    if (s) s.parts = parts
  }

  /** The community status half of the server (api.md 9): records and a numbered change feed. */
  readonly statuses = new FakeStatusServer()

  api(): ServerApi {
    return fakeServerApi({
      status: (ids) => this.statuses.status(ids),
      statusChanges: (o) => this.statuses.statusChanges(o),
      reports: {
        create: async (report: Report): Promise<CreateReportResponse> => {
          this.createCalls.push(report.id)
          await this.onCreate?.()
          if (this.createFails) {
            const e = this.createFails
            this.createFails = null
            throw e
          }
          const v = validateReport(report, { nowMs: this.nowMs() })
          if (!v.ok) throw serverError(v.status, v.error, { reason: v.reason })
          const text = canonicalise(v.report)
          const have = this.stored.get(report.id)
          if (have && have.text !== text) throw serverError(409, 'id_conflict')
          if (!have) this.stored.set(report.id, { text, status: 'active', parts: [], createdDay: '2026-12-08' })
          if (this.loseAnswer) {
            this.loseAnswer = false
            throw new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'lost' })
          }
          const s = this.stored.get(report.id)!
          return { report: { id: report.id, placeId: report.place.id, layer: report.place.layer, day: report.day, outcome: report.outcome, status: s.status, createdDay: s.createdDay, parts: s.parts } }
        },
        withdraw: async (id: string) => {
          this.withdrawCalls.push(id)
          if (this.withdrawFails) {
            const e = this.withdrawFails
            this.withdrawFails = null
            throw e
          }
          const s = this.stored.get(id)
          if (!s) throw serverError(404, 'not_found')
          s.status = 'withdrawn'
          return { id, status: 'withdrawn', createdDay: s.createdDay, parts: s.parts, report: {} } as StoredReport
        },
        list: async (): Promise<ReportListResponse> => {
          this.listCalls++
          if (this.listFails) {
            const e = this.listFails
            this.listFails = null
            throw e
          }
          const reports: StoredReport[] = [...this.stored.entries()].map(([id, s]) => ({ id, status: s.status, createdDay: s.createdDay, parts: s.parts, report: JSON.parse(s.text) as Partial<Report> }))
          return { reports, next: null }
        },
      },
    })
  }

  activeCount(): number {
    return [...this.stored.values()].filter((s) => s.status === 'active').length
  }
}

export interface Harness {
  clock: FakeClock
  user: UserStore
  server: FakeReportServer
  service: ReportsService
  outbox: ReportOutbox
  /** `account` is the syncId of whoever is signed in (decision I-36: reports are written and sent under it). */
  state: { configured: boolean; signedIn: boolean; online: boolean; outboxReady: boolean; account: string }
  triggers: SyncReason[]
  logLines: string[]
}

/** A service over a real in-memory user database and the fake server, signed in and online by default. */
export async function makeHarness(over: Partial<Harness['state']> = {}, o: { skewMs?: number } = {}): Promise<Harness> {
  const clock = new FakeClock({ nowMs: NOW })
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const server = new FakeReportServer(() => clock.now())
  const state = { configured: true, signedIn: true, online: true, outboxReady: true, account: 'acct-1', ...over }
  // The phone holds this account's rows, as after its sign-in (lib/sync/marks.ts adoptAccountRows): signed out, its reports still show.
  await user.setSync('marks.account', state.account)
  const triggers: SyncReason[] = []
  const logLines: string[] = []
  const log = { debug: (_t: string, m: string) => void logLines.push(m), info: (_t: string, m: string) => void logLines.push(m), warn: (_t: string, m: string) => void logLines.push(m), error: (_t: string, m: string) => void logLines.push(m) }
  const api = server.api()
  // `skewMs`: the phone clock is this far behind the server's, as the account side tells the outbox (clockCorrectionMs)
  const outbox = new ReportOutbox({ store: user, clock, api, log, account: () => (state.signedIn ? state.account : null), clockCorrectionMs: () => o.skewMs ?? 0 })
  let seed = 7
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
  const service = new ReportsService({
    user,
    outbox: () => (state.outboxReady ? outbox : null),
    api: () => (state.configured ? api : null),
    clock,
    log,
    rand,
    client: { app: '1.0.0', platform: 'android' },
    account: { configured: () => state.configured, signedIn: () => state.signedIn },
    online: () => state.online,
    trigger: (r) => void triggers.push(r),
  })
  return { clock, user, server, service, outbox, state, triggers, logLines }
}

export const PLACE = { id: 'plaques-1', layer: 'plaques', name: 'Blue plaque, Ada Lovelace', pos: [51.5073, -0.1276] as const, dataVersion: '2026-11-30.286e0343' }
