// The report outbox: a state machine over the user store's reports table (data.md 6.3). Reports are sent oldest first, one
// at a time, by their client id; the server answers a repeat of the same content with the stored result, so a retry after a
// lost answer never makes a second report (api.md D-API-35). The engine owns the timing of retries (one policy); this class
// only decides what each answer does to a row. Row states: draft, queued, sending, sent, failed, withdrawing, withdrawn.
// "Needs sign-in" and "update needed" are not stored states: they are read from the row's last error (reportStatus).

import type { Report } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { ReportRow, UserStore } from '../ports/storage'
import type { ServerApi } from '../server/api'
import { ServerError } from '../server/error'
import { canonicalise } from './canonical'
import { validateReport } from './validate'

export type ReportStore = Pick<UserStore, 'insertReport' | 'getReport' | 'listReports' | 'dueReports' | 'updateReport' | 'deleteReport' | 'claimReports'>

export interface OutboxDeps {
  store: ReportStore
  clock: Clock
  api: Pick<ServerApi, 'reports'>
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  /**
   * The syncId of the account signed in now, or null (decision I-36). A report is written under it, and is sent and withdrawn
   * only while that same account is signed in; another account's reports wait untouched for their own account.
   */
  account: () => string | null
  /** Milliseconds to add to the phone clock to get server time (D-API-26), for the validation of ids and days. Default 0. */
  clockCorrectionMs?: () => number
}

export interface OutboxRun {
  sent: number
  failed: number
  withdrawn: number
}

export type SaveResult = { ok: true } | { ok: false; status: number; field: string; reason: string }

/** What the outbox writes into a row's last_error: enough to show the person why, never a position or a token. */
export interface StoredError {
  code: string
  status?: number
  reason?: string
  field?: string
  at: number
}

export function parseLastError(text: string | null): StoredError | null {
  if (text === null) return null
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o.code !== 'string' || typeof o.at !== 'number') return null
  const out: StoredError = { code: o.code, at: o.at }
  if (typeof o.status === 'number') out.status = o.status
  if (typeof o.reason === 'string') out.reason = o.reason
  if (typeof o.field === 'string') out.field = o.field
  return out
}

export type ReportStatus =
  | 'draft'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'needs_sign_in'
  | 'update_needed'
  | 'no_server'
  | 'withdrawing'
  | 'withdrawn'

/** The one status a screen shows for a row, given whether the person is signed in and a server address is set. */
export function reportStatus(row: Pick<ReportRow, 'state' | 'lastError'>, ctx: { signedIn: boolean; configured: boolean }): ReportStatus {
  const err = parseLastError(row.lastError)
  const updateNeeded = err !== null && (err.code === 'upgrade_required' || err.reason === 'report_version_unsupported')
  switch (row.state) {
    case 'draft':
      return 'draft'
    case 'queued':
      if (updateNeeded) return 'update_needed'
      if (!ctx.configured) return 'no_server'
      if (!ctx.signedIn || err?.code === 'not_signed_in') return 'needs_sign_in'
      return 'queued'
    case 'sending':
      return 'sending'
    case 'sent':
      return 'sent'
    case 'failed':
      return updateNeeded ? 'update_needed' : 'failed'
    case 'withdrawing':
      return 'withdrawing'
    case 'withdrawn':
      return 'withdrawn'
    default:
      return 'queued'
  }
}

export class ReportOutbox {
  private readonly d: OutboxDeps
  constructor(deps: OutboxDeps) {
    this.d = deps
  }

  // ---- saving ----

  /** Keep a draft of the sheet: never sent, may be invalid, editable until it is queued. */
  async saveDraft(report: Report): Promise<SaveResult> {
    const existing = await this.d.store.getReport(report.id)
    if (existing) return { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
    await this.insert(report, 'draft', JSON.stringify(report))
    return { ok: true }
  }

  async updateDraft(report: Report): Promise<SaveResult> {
    const row = await this.d.store.getReport(report.id)
    if (!row || row.state !== 'draft') return { ok: false, status: 409, field: 'id', reason: 'not_a_draft' }
    await this.d.store.updateReport(report.id, { body: JSON.stringify(report) }, this.d.clock.now())
    return { ok: true }
  }

  /** Validate the draft as the server will, then make it a queued report with its canonical body. */
  async queue(clientId: string): Promise<SaveResult> {
    const row = await this.d.store.getReport(clientId)
    if (!row || row.state !== 'draft') return { ok: false, status: 409, field: 'id', reason: 'not_a_draft' }
    let raw: unknown
    try {
      raw = JSON.parse(row.body)
    } catch {
      return { ok: false, status: 400, field: '', reason: 'wrong_type' }
    }
    const v = validateReport(raw, { nowMs: this.serverNow() })
    if (!v.ok) return { ok: false, status: v.status, field: v.field, reason: v.reason }
    await this.d.store.updateReport(clientId, { state: 'queued', body: canonicalise(v.report) }, this.d.clock.now())
    return { ok: true }
  }

  /** Validate and queue a finished report in one step. The same id with the same content again is a no-op. */
  async enqueue(report: Report): Promise<SaveResult> {
    const v = validateReport(report, { nowMs: this.serverNow() })
    if (!v.ok) return { ok: false, status: v.status, field: v.field, reason: v.reason }
    const text = canonicalise(v.report)
    const existing = await this.d.store.getReport(v.report.id)
    if (existing) return existing.body === text && existing.state !== 'draft' ? { ok: true } : { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
    await this.insert(v.report, 'queued', text)
    return { ok: true }
  }

  // ---- sending ----

  /**
   * Sends every queued report, oldest first, one at a time, then every withdrawal. A permanent refusal fails that one
   * report and carries on. Any other failure puts the row back in the queue and throws the ServerError: the engine decides
   * when to try again (one retry policy), and the oldest report goes first again.
   */
  async sendDue(): Promise<OutboxRun> {
    const run: OutboxRun = { sent: 0, failed: 0, withdrawn: 0 }
    // Only the signed-in account's own reports go, under its own sign-in (I-36); with nobody signed in nothing goes.
    const acct = this.d.account()
    if (acct === null) return run
    await this.d.store.claimReports(acct)
    await this.recover()
    for (;;) {
      // The account changed part way: what is left waits for its own account.
      if (this.d.account() !== acct) return run
      const [row] = await this.d.store.dueReports(this.d.clock.now(), 1, acct)
      if (!row) break
      await this.sendOne(row, run)
    }
    const withdrawing = (await this.d.store.listReports({ states: ['withdrawing'], limit: 500, account: acct })).reverse()
    for (const row of withdrawing) {
      if (this.d.account() !== acct) return run
      await this.withdrawOne(row, run, acct)
    }
    return run
  }

  /** The account reports are written and sent under now (null when nobody is signed in). */
  signedInAccount(): string | null {
    return this.d.account()
  }

  /** A row found `sending` at start was interrupted: treat it as unsent (the id makes a repeat safe). */
  async recover(): Promise<number> {
    const rows = await this.d.store.listReports({ states: ['sending'], limit: 500 })
    for (const r of rows) await this.d.store.updateReport(r.clientId, { state: 'queued' }, this.d.clock.now())
    return rows.length
  }

  /** Reports and withdrawals a send could still do: for the engine's tick. */
  async pendingCount(): Promise<number> {
    const acct = this.d.account()
    if (acct === null) return 0
    const rows = await this.d.store.listReports({ states: ['queued', 'sending', 'withdrawing'], limit: 500, account: acct })
    return rows.length
  }

  // ---- the person's actions ----

  /** The person withdraws a report. A draft is deleted; a report never tried is withdrawn here; one the server may hold is withdrawn there. */
  async withdraw(clientId: string): Promise<void> {
    const row = await this.d.store.getReport(clientId)
    if (!row) return
    const now = this.d.clock.now()
    switch (row.state) {
      case 'draft':
        await this.d.store.deleteReport(clientId)
        return
      case 'queued':
        await this.d.store.updateReport(clientId, row.attempts === 0 ? { state: 'withdrawn' } : { state: 'withdrawing' }, now)
        return
      case 'sending':
      case 'sent':
        await this.d.store.updateReport(clientId, { state: 'withdrawing' }, now)
        return
      case 'failed':
        await this.d.store.updateReport(clientId, { state: 'withdrawn' }, now)
        return
      default:
        return
    }
  }

  /** The person discards a failed report they have read. Anything else is refused (false). */
  async discard(clientId: string): Promise<boolean> {
    const row = await this.d.store.getReport(clientId)
    if (!row || row.state !== 'failed') return false
    await this.d.store.deleteReport(clientId)
    return true
  }

  /** After an app update: reports kept because the app was too old are queued again. Returns how many. */
  async requeueUpdateNeeded(): Promise<number> {
    const rows = await this.d.store.listReports({ states: ['failed', 'queued'], limit: 500 })
    let n = 0
    for (const r of rows) {
      const err = parseLastError(r.lastError)
      if (err && (err.code === 'upgrade_required' || err.reason === 'report_version_unsupported')) {
        await this.d.store.updateReport(r.clientId, { state: 'queued', lastError: null }, this.d.clock.now())
        n++
      }
    }
    return n
  }

  // ---- internals ----

  private serverNow(): number {
    return this.d.clock.now() + (this.d.clockCorrectionMs?.() ?? 0)
  }

  private async insert(report: Report, state: 'draft' | 'queued', body: string): Promise<void> {
    await this.d.store.insertReport({
      clientId: report.id,
      placeId: report.place.id,
      state,
      createdAt: this.d.clock.now(),
      body,
      snapName: report.place.name,
      snapLayer: report.place.layer,
      snapLat5: Math.round(report.place.pos[0] * 1e5),
      snapLon5: Math.round(report.place.pos[1] * 1e5),
      account: this.d.account(),
    })
  }

  private async sendOne(row: ReportRow, run: OutboxRun): Promise<void> {
    const store = this.d.store
    let body: Report
    try {
      body = JSON.parse(row.body) as Report
    } catch {
      await store.updateReport(row.clientId, { state: 'failed', lastError: errorText('local_corrupt', undefined, this.d.clock.now()) }, this.d.clock.now())
      run.failed++
      return
    }
    await store.updateReport(row.clientId, { state: 'sending', attempts: row.attempts + 1 }, this.d.clock.now())
    try {
      const res = await this.d.api.reports.create(body)
      await store.updateReport(row.clientId, { state: 'sent', sentAt: this.d.clock.now(), serverId: res.report?.id ?? row.clientId, lastError: null }, this.d.clock.now())
      run.sent++
    } catch (e) {
      const now = this.d.clock.now()
      if (!(e instanceof ServerError)) {
        await store.updateReport(row.clientId, { state: 'queued' }, now)
        throw e
      }
      if (e.action === 'permanent') {
        await store.updateReport(row.clientId, { state: 'failed', lastError: errorText(e.code ?? e.kind, e, now) }, now)
        run.failed++
        this.d.log.info('outbox', `a report was refused: ${e.code ?? e.kind}${e.reason ? ' ' + e.reason : ''}`)
        return
      }
      await store.updateReport(row.clientId, { state: 'queued', lastError: errorText(e.code ?? e.kind, e, now) }, now)
      throw e
    }
  }

  private async withdrawOne(row: ReportRow, run: OutboxRun, acct: string): Promise<void> {
    const store = this.d.store
    try {
      await this.d.api.reports.withdraw(row.clientId)
    } catch (e) {
      const now = this.d.clock.now()
      if (!(e instanceof ServerError)) throw e
      if (e.kind === 'not_found') {
        // "Not found" means "nothing to withdraw" only when the request went under the report's own account: if the account
        // changed while it was out, the answer is about another account's reports and the withdrawal waits for its own.
        if (this.d.account() !== acct || (row.account != null && row.account !== acct)) return
        // The server has no such report of this account's: there is nothing to withdraw.
        await store.updateReport(row.clientId, { state: 'withdrawn', lastError: null }, now)
        run.withdrawn++
        return
      }
      if (e.action === 'permanent') {
        await store.updateReport(row.clientId, { state: 'failed', lastError: errorText(e.code ?? e.kind, e, now) }, now)
        run.failed++
        return
      }
      await store.updateReport(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
      throw e
    }
    await store.updateReport(row.clientId, { state: 'withdrawn', lastError: null }, this.d.clock.now())
    run.withdrawn++
  }
}

function errorText(code: string, e: ServerError | undefined, at: number): string {
  const o: StoredError = { code, at }
  if (e?.status !== undefined) o.status = e.status
  if (e?.reason !== undefined) o.reason = e.reason
  if (e?.field !== undefined) o.field = e.field
  return JSON.stringify(o)
}
