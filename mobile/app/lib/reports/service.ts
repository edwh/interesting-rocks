// Reports on the phone (ux.md S-12, S-13): the draft of the sheet, the one tap that writes a report to the outbox and sends it
// when it can, the list My reports shows, the owner's news about sent reports, withdraw and delete. Framework-free: the Pinia
// store wraps it for Vue, the screens never reach the outbox or the user database directly.
//
// A report's life is the outbox's (core/src/reports/outbox.ts): draft, queued, sending, sent, failed, withdrawing, withdrawn.
// This class adds only what the screens need on top: the sheet's draft (kept per place in the settings table, because a draft
// with no outcome is not a report), the news the server gives about sent reports (kept as settings too: the reports table has
// no column for it), and the outcome of a tap in words the sheet can act on.
import type { ClientPlatform, Presence, Report, ReportFix, ReportPartStatus, ReportPlace } from '@rocks/core/api'
import type { Clock } from '@rocks/core/ports'
import type { AppLog } from '@rocks/core/ports'
import type { ReportRow, UserStore } from '@rocks/core/ports'
import {
  buildReport,
  draftIssues,
  draftOf,
  isDraftEmpty,
  newReportId,
  parseLastError,
  reasonWords,
  reportSummary,
  shownStatus,
  type DraftIssue,
  type ReportDraft,
  type ReportOutbox,
  type ServerNews,
  type ShownStatus,
} from '@rocks/core/reports'
import type { ServerApi } from '@rocks/core/server'
import { ServerError } from '@rocks/core/server'
import { SYNC_KEYS, type SyncReason } from '@rocks/core/sync'
import { DraftStore, newDraftState, type DraftState, type KeptDraftPhoto } from './drafts'
import { OWNER_KEY } from '~/lib/sync/marks'
import { canWriteOwn } from '~/lib/account/access'
import { errorText } from '~/lib/account/errors'

/** The Log a visit switch "Send my phone's position with this report", kept for the next report: '0' is off (decision I-31). */
export const SEND_FIX_KEY = 'reports.sendFix'

/** The phone's position for a report and the person's switch (api.md 8.0.4); `fix` is core's reportFix, null with none. */
export interface FixChoice {
  fix: ReportFix | null
  sendFix: boolean
}

export const NEWS_PREFIX = 'reports.news.'
export const NEWS_AT_KEY = 'reports.newsAt'
/** The news is asked for at most this often (ux.md S-13). */
export const NEWS_MIN_GAP_MS = 60_000

type Store = Pick<
  UserStore,
  'getSetting' | 'setSetting' | 'settingsWithPrefix' | 'getReport' | 'listReports' | 'insertReport' | 'updateReport' | 'deleteReport' | 'dueReports' | 'getSync'
>

export interface ReportsServiceDeps {
  user: Store
  /** Read when used: null until the user database is open. */
  outbox: () => ReportOutbox | null
  api: () => Pick<ServerApi, 'reports'> | null
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  rand: () => number
  client: { app: string; platform: ClientPlatform }
  account: { configured: () => boolean; signedIn: () => boolean }
  online: () => boolean
  trigger: (reason: SyncReason) => void
  clockCorrectionMs?: () => number
}

export type SavedWhy = 'noserver' | 'signedout' | 'offline' | 'retry'

/**
 * The screen's hand-over of a visit log's photos to the photo outbox under the report `reportId` (lib/photos/logPhotos.ts
 * handOverPhotos): resolves with the photos it could not queue, which stay in a kept draft.
 */
export type PhotoHandOver = (s: DraftState, reportId: string) => Promise<KeptDraftPhoto[]>

const photosOf = (s: DraftState): KeptDraftPhoto[] => (Array.isArray(s.photos) ? s.photos : [])

function withKept<T extends { kind: 'sent' | 'saved' | 'refused' }>(r: T, kept: number): T & { photosKept?: number } {
  return kept > 0 ? { ...r, photosKept: kept } : r
}

/**
 * What a tap on Send or Save did. `photosKept`: how many of its photos could not be handed to the photo outbox and stay in a
 * kept draft of the place (review 4, A1); absent when none.
 */
export type SubmitOutcome =
  | { kind: 'sent'; photosKept?: number }
  /** Kept on the phone; `why` says what it waits for. */
  | { kind: 'saved'; why: SavedWhy; photosKept?: number }
  /** The server refused it for good: its words; the draft is kept for the person to change. */
  | { kind: 'refused'; text: string; code: string | null; photosKept?: number }
  /** The report as written cannot be sent; nothing was written. */
  | { kind: 'invalid'; issue: DraftIssue | 'rejected'; field?: string; reason?: string }
  /** "It has gone" needs the person at the place. */
  | { kind: 'gone_locked' }
  /** The user database is not open. */
  | { kind: 'unavailable' }
  /** Not signed in: nothing was written (decision I-25). */
  | { kind: 'needs_signin' }

/** A visit opened to be edited (openEdit). */
export interface VisitEdit {
  state: DraftState
  /** The report the visit has now, or null when this phone holds none (it was marked on another phone, say). */
  sent: { id: string; report: Partial<Report> } | null
}

export interface ReportItem {
  id: string
  kind: 'draft' | 'report'
  placeId: string
  name: string
  layer: string
  /** When it was written (drafts: last changed). */
  at: number
  /** The date of the visit. */
  day: string
  status: ShownStatus
  summary: string
  /** For a failed report: why, in plain words. */
  reason: string | null
  report: Partial<Report>
  news: ServerNews | null
  state: string
}

interface StoredNews {
  status: 'active' | 'withdrawn'
  parts: ReportPartStatus[]
  at: number
  /** Kept by a version that knows of `map` on a part: what an older one kept is asked for once more (thanks.ts). */
  maps?: true
}

const readNews = (text: string | undefined): ServerNews | null => {
  if (text === undefined || text === '') return null
  try {
    const v = JSON.parse(text) as Partial<StoredNews>
    if ((v.status !== 'active' && v.status !== 'withdrawn') || !Array.isArray(v.parts)) return null
    return { status: v.status, parts: v.parts, ...(v.maps === true ? { maps: true as const } : {}) }
  } catch {
    return null
  }
}

/** A draft shaped as the report it would become, for the summary line. */
function draftAsReport(d: ReportDraft): Partial<Report> {
  const r: Partial<Report> = {}
  if (d.outcome !== null) r.outcome = d.outcome
  if (d.condition !== undefined) r.condition = d.condition
  if (d.needs.length > 0) r.needs = d.needs
  if (d.access !== undefined) r.access = d.access
  if (d.gone) r.gone = true
  if (d.position) r.position = d.position
  if (d.details.length > 0) r.details = d.details
  if (d.note.trim() !== '') r.note = d.note.trim()
  return r // a draft has no fix: the position is taken when it is sent

}

export class ReportsService {
  readonly drafts: DraftStore
  private readonly d: ReportsServiceDeps
  private lastNewsAt = 0

  constructor(deps: ReportsServiceDeps) {
    this.d = deps
    this.drafts = new DraftStore(deps.user)
  }

  // ---- the sheet's draft ----

  /**
   * The draft for a place: the one kept by the account whose drafts are shown (draftViewer), or a new one with its id, of the
   * account signed in. A new one is not kept until something is entered. Another account's draft is never opened (review 4, A3).
   */
  async openDraft(place: ReportPlace, today: string): Promise<DraftState> {
    const have = await this.drafts.get(place.id, await this.draftViewer())
    if (have !== null) return have
    return newDraftState({ id: newReportId(await this.correctedNow(), this.d.rand), place, day: today, nowMs: this.d.clock.now(), account: this.writer() })
  }

  /**
   * "Edit my visit" (ux.md S-12b): the visit as it stands, for the person to change. The draft is the one kept for the place, if
   * there is one, else a new one that says what their report of that day said. `sent` is that report: the newest found one of the
   * day this phone has, one that says something before one that only says the place was found.
   */
  async openEdit(place: ReportPlace, day: string): Promise<VisitEdit> {
    const rows = await this.d.user.listReports({ placeId: place.id, limit: 50, account: this.viewer() })
    let sent: VisitEdit['sent'] = null
    for (const row of [...rows].sort((a, b) => b.createdAt - a.createdAt)) {
      if (!['queued', 'sending', 'sent'].includes(row.state)) continue
      let report: Partial<Report>
      try {
        report = JSON.parse(row.body) as Partial<Report>
      } catch {
        continue
      }
      if (report.outcome !== 'found' || report.day !== day) continue
      const says = !isDraftEmpty({ ...draftOf(report), outcome: null })
      if (sent === null || says) sent = { id: row.clientId, report }
      if (says) break
    }
    const have = await this.drafts.get(place.id, await this.draftViewer())
    if (have !== null) return { state: have, sent }
    const state = newDraftState({ id: await this.newId(), place, day, nowMs: this.d.clock.now(), account: this.writer() })
    return { state: sent === null ? state : { ...state, draft: draftOf(sent.report) }, sent }
  }

  /** The syncId of the account signed in now: drafts are kept, dropped and sent only under it. */
  private writer(): string | null {
    return this.d.outbox()?.signedInAccount() ?? null
  }

  /**
   * Whose drafts the screens show (review 4, A3, as for reports under I-36): the signed-in account's; signed out, the last
   * account's (the one the phone's rows belong to), since signing out hides nothing (D-UX-31).
   */
  private async draftViewer(): Promise<string | null> {
    const w = this.writer()
    if (w !== null) return w
    const owner = await this.d.user.getSync(OWNER_KEY)
    return owner === null || owner === '' ? null : owner
  }

  /** The person may write their own things (decision I-25, the one rule of lib/account/access.ts). */
  private canWrite(): boolean {
    return canWriteOwn({ configured: this.d.account.configured(), signedIn: this.d.account.signedIn() })
  }

  /**
   * Keeps the draft when anything is entered, forgets it when nothing is, under the account signed in. Signed out nothing is
   * kept (I-25); a draft of another account (the sheet opened before someone else signed in) is neither kept nor dropped.
   */
  async saveDraft(s: DraftState, entered: boolean): Promise<void> {
    const account = this.writer()
    if (!this.canWrite() || account === null) {
      this.d.log.info('reports', 'a draft was not kept: not signed in')
      return
    }
    if (s.account !== undefined && s.account !== account) {
      this.d.log.info('reports', 'a draft was not kept: another account is signed in')
      return
    }
    // The report of this draft is written already (Save went ahead): the draft that keeps its photos stands in its place and is
    // not overwritten by the sheet (review 4, A1).
    const written = s.photosOf === undefined ? await this.d.user.getReport(s.id) : null
    if (written !== null && written.state !== 'draft') {
      this.d.log.info('reports', 'a draft was not kept: its report is written')
      return
    }
    if (!entered) {
      await this.drafts.drop(s.place.id, account)
      return
    }
    await this.drafts.put({ ...s, account, updatedAt: this.d.clock.now() })
  }

  /** "Throw it away": the draft of the place shown on this phone now (the signed-in account's, or signed out the last one's). */
  async dropDraft(placeId: string): Promise<void> {
    await this.drafts.drop(placeId, await this.draftViewer())
  }

  // ---- the switch for the phone's position (decision I-31) ----

  /** Whether the next report carries the phone's position: on unless the person switched it off. */
  async sendFix(): Promise<boolean> {
    return (await this.d.user.getSetting(SEND_FIX_KEY)) !== '0'
  }

  /** Keeps the person's choice for the next report. Signed out nothing is kept (I-25). */
  async setSendFix(on: boolean): Promise<void> {
    if (!this.canWrite()) return
    await this.d.user.setSetting(SEND_FIX_KEY, on ? '1' : '0')
  }

  // ---- sending ----

  /**
   * The one tap of the sheet: checks the report, writes it to the outbox under its own id, and sends it if the person is signed
   * in and online. A second tap on the same report only asks what became of it. `presence` was worked out on the phone from the
   * latest fix. `where` is the phone's position by the same rule and the person's switch: a found or not-found report carries
   * it when there is one and the switch is on (decision I-31); without `where` it carries none.
   */
  async submit(s: DraftState, presence: Presence, where: FixChoice = { fix: null, sendFix: false }, handOver?: PhotoHandOver): Promise<SubmitOutcome> {
    // Signed out nothing is written (I-25); the screens ask for sign-in before the sheet opens, so this is the backstop.
    if (!this.canWrite()) return { kind: 'needs_signin' }
    const outbox = this.d.outbox()
    if (outbox === null) return { kind: 'unavailable' }
    // A draft is sent only by the account that kept it (review 4, A3): another account's needs that account signed in.
    const account = this.writer()
    if (account === null || (s.account !== undefined && s.account !== account)) return { kind: 'needs_signin' }
    const mine: DraftState = { ...s, account }
    // The photos of a report already written (the draft that kept them, or a second tap): handed over, no second report.
    if (s.photosOf !== undefined) return this.photosOnly(mine, s.photosOf, handOver)
    const existing = await this.d.user.getReport(s.id)
    if (existing !== null && existing.state !== 'draft') return photosOf(mine).length > 0 ? this.photosOnly({ ...mine, id: await this.newId(), photosOf: s.id }, s.id, handOver) : this.attempt(s.id)
    const issues = draftIssues(s.draft, s.place.pos)
    if (issues.length > 0) return { kind: 'invalid', issue: issues[0] as DraftIssue }
    if (s.draft.gone && presence.band !== 'at') return { kind: 'gone_locked' }
    const built = buildReport(s.draft, { id: s.id, place: s.place, day: s.day, presence, fix: where.fix, sendFix: where.sendFix, client: this.d.client }, await this.correctedNow())
    if (!built.ok) return { kind: 'invalid', issue: 'rejected', field: built.field, reason: built.reason }
    const saved = await outbox.enqueue(built.report)
    if (!saved.ok) return { kind: 'invalid', issue: 'rejected', field: saved.field, reason: saved.reason }
    const photos = photosOf(mine)
    if (photos.length === 0) {
      await this.drafts.drop(s.place.id, account)
      return this.attempt(s.id, mine)
    }
    // Review 4, A1: until a photo has its photo row only a kept draft names its file (the start-up sweep deletes the rest). So
    // before the report is sent, the draft becomes the one that keeps its photos (a new id, `photosOf` the report), in one write
    // under the same key; it goes only once every photo is queued, and stays with those that could not be.
    const keeper: DraftState = { ...mine, id: await this.newId(), photosOf: s.id, updatedAt: this.d.clock.now() }
    await this.drafts.put(keeper)
    // refused for good: the draft as it was at Save, every photo with it, goes back in its place (same key)
    const r = await this.attempt(s.id, mine)
    if (r.kind === 'sent' || r.kind === 'saved') return withKept(r, await this.handPhotos(keeper, s.id, handOver))
    // kept because the app is too old: the photos wait in the keeper until the report can go
    if (r.kind === 'refused' && r.code === 'upgrade_required') return { ...r, photosKept: photos.length }
    return r
  }

  /**
   * Hands the photos of `keeper` (a draft that keeps the photos of the report `reportId`) to the photo outbox, then drops it,
   * or keeps it with the photos that could not be queued. The report itself is not sent again: if it is still waiting it is
   * tried once now; whatever became of it otherwise, the photos go on their own (the outbox sends them once it has left).
   */
  private async photosOnly(keeper: DraftState, reportId: string, handOver?: PhotoHandOver): Promise<SubmitOutcome> {
    await this.drafts.put({ ...keeper, updatedAt: this.d.clock.now() })
    const kept = await this.handPhotos(keeper, reportId, handOver)
    const row = await this.d.user.getReport(reportId)
    const r: SubmitOutcome = row !== null && row.state === 'queued' ? await this.attempt(reportId) : { kind: 'sent' }
    return r.kind === 'sent' || r.kind === 'saved' || r.kind === 'refused' ? withKept(r, kept) : r
  }

  /** The hand-over, then the keeper settled: dropped when every photo is queued, else kept with those left. Returns how many are left. */
  private async handPhotos(keeper: DraftState, reportId: string, handOver?: PhotoHandOver): Promise<number> {
    const all = photosOf(keeper)
    let left: KeptDraftPhoto[] = all
    if (handOver !== undefined && all.length > 0) {
      try {
        left = await handOver(keeper, reportId)
      } catch (e) {
        this.d.log.warn('photos', 'the photos of a visit log could not be handed over; they stay with it', { error: e instanceof Error ? e.name : 'error' })
        left = all
      }
    }
    const account = keeper.account ?? null
    if (left.length === 0) await this.drafts.drop(keeper.place.id, account)
    else await this.drafts.put({ ...keeper, photos: left, updatedAt: this.d.clock.now() })
    return left.length
  }

  /**
   * Tries to send one queued report now and says what became of it. Used by the tap and after signing in. `restore` is the draft
   * to put back if the server refuses the report for good, so that nothing the person wrote is lost.
   */
  async attempt(id: string, restore?: DraftState): Promise<SubmitOutcome> {
    const outbox = this.d.outbox()
    if (outbox === null) return { kind: 'unavailable' }
    const row = await this.d.user.getReport(id)
    if (row === null) return { kind: 'unavailable' }
    if (row.state === 'sent') return { kind: 'sent' }
    if (!this.d.account.configured()) return this.waiting('noserver')
    if (!this.d.account.signedIn()) return this.waiting('signedout')
    if (!this.d.online()) return this.waiting('offline')
    try {
      await outbox.sendDue()
    } catch (e) {
      if (!(e instanceof ServerError)) throw e
      this.d.log.info('reports', `sending stopped: ${e.code ?? e.kind}`)
    }
    const after = await this.d.user.getReport(id)
    if (after === null) return { kind: 'unavailable' }
    if (after.state === 'sent') return { kind: 'sent' }
    const err = parseLastError(after.lastError)
    if (after.state === 'failed') {
      if (err?.code === 'upgrade_required' || err?.reason === 'report_version_unsupported') return { kind: 'refused', text: errorText('upgrade_required'), code: 'upgrade_required' }
      await this.discardFailed(id)
      if (restore) await this.drafts.put(restore)
      return { kind: 'refused', text: errorText(err?.code, err?.reason), code: err?.code ?? null }
    }
    if (err?.code === 'not_signed_in') return this.waiting('signedout')
    return this.waiting('retry')
  }

  /** "Send now": everything queued, then withdrawals. Throws the ServerError of a failure that may pass. Does nothing when it cannot send. */
  async sendQueued(): Promise<void> {
    const outbox = this.d.outbox()
    if (outbox === null || !this.d.account.configured() || !this.d.account.signedIn() || !this.d.online()) return
    await outbox.sendDue()
  }

  private waiting(why: SavedWhy): SubmitOutcome {
    this.d.trigger('enqueue')
    return { kind: 'saved', why }
  }

  // ---- the list ----

  private async news(): Promise<Record<string, string>> {
    return this.d.user.settingsWithPrefix(NEWS_PREFIX)
  }

  private item(row: ReportRow, news: Record<string, string>): ReportItem {
    let report: Partial<Report> = {}
    try {
      report = JSON.parse(row.body) as Partial<Report>
    } catch {
      report = {}
    }
    const n = readNews(news[NEWS_PREFIX + row.clientId])
    const status = shownStatus(row, { signedIn: this.d.account.signedIn(), configured: this.d.account.configured() }, n)
    const err = parseLastError(row.lastError)
    return {
      id: row.clientId,
      kind: row.state === 'draft' ? 'draft' : 'report',
      placeId: row.placeId,
      name: row.snapName,
      layer: row.snapLayer,
      at: row.createdAt,
      day: report.day ?? '',
      status,
      summary: reportSummary(report),
      reason: status === 'failed' ? reasonWords(err?.reason) : null,
      report,
      news: n,
      state: row.state,
    }
  }

  private draftItem(s: DraftState): ReportItem {
    const report = draftAsReport(s.draft)
    return {
      id: s.id,
      kind: 'draft',
      placeId: s.place.id,
      name: s.place.name,
      layer: s.place.layer,
      at: s.updatedAt,
      day: s.day,
      status: 'draft',
      summary: reportSummary(report),
      reason: null,
      report,
      news: null,
      state: 'draft',
    }
  }

  /**
   * Whose reports the screens show (decision I-36): the signed-in account's; signed out, the last account's (signing out hides
   * nothing, D-UX-31). Another account's reports on this phone are never listed.
   */
  private viewer(): string | null {
    return this.d.outbox()?.signedInAccount() ?? null
  }

  /** The reports and drafts of the account whose things this phone shows now (viewer, draftViewer), newest first. */
  async list(): Promise<ReportItem[]> {
    const news = await this.news()
    const rows = await this.d.user.listReports({ limit: 500, account: this.viewer() })
    const items = [...rows.map((r) => this.item(r, news)), ...(await this.drafts.list(await this.draftViewer())).map((s) => this.draftItem(s))]
    return items.sort((a, b) => b.at - a.at)
  }

  /** The reports and draft about one place, newest first. */
  async forPlace(placeId: string): Promise<ReportItem[]> {
    const news = await this.news()
    const rows = await this.d.user.listReports({ placeId, limit: 50, account: this.viewer() })
    const draft = await this.drafts.get(placeId, await this.draftViewer())
    const items = [...rows.map((r) => this.item(r, news)), ...(draft ? [this.draftItem(draft)] : [])]
    return items.sort((a, b) => b.at - a.at)
  }

  // ---- the owner's news ----

  /**
   * Asks the server what became of the person's reports and keeps the answer (the review of each part, and whether it was
   * withdrawn). At most once a minute unless `force`. Throws the ServerError of a failure; changes nothing then.
   */
  async refreshNews(o: { force?: boolean } = {}): Promise<number | 'skipped'> {
    const api = this.d.api()
    if (api === null || !this.d.account.signedIn()) return 'skipped'
    const now = this.d.clock.now()
    if (o.force !== true && this.lastNewsAt !== 0 && now - this.lastNewsAt < NEWS_MIN_GAP_MS) return 'skipped'
    this.lastNewsAt = now
    let cursor: string | undefined
    let kept = 0
    const writes: [string, string][] = []
    for (let page = 0; page < 5; page++) {
      const res = await api.reports.list({ limit: 100, ...(cursor ? { cursor } : {}) })
      for (const s of res.reports) {
        if ((await this.d.user.getReport(s.id)) === null) continue
        const news: StoredNews = { status: s.status, parts: s.parts, at: now, maps: true }
        writes.push([NEWS_PREFIX + s.id, JSON.stringify(news)])
        kept++
      }
      if (res.next === null || res.next === undefined || res.next === '') break
      cursor = res.next
    }
    for (const [k, v] of writes) await this.d.user.setSetting(k, v)
    await this.d.user.setSetting(NEWS_AT_KEY, String(now))
    return kept
  }

  /** When the news was last fetched, epoch ms, or null. */
  async newsAt(): Promise<number | null> {
    const v = Number(await this.d.user.getSetting(NEWS_AT_KEY))
    return Number.isFinite(v) && v > 0 ? v : null
  }

  // ---- withdraw and delete ----

  /** Withdraws a report: a draft goes, one never tried is withdrawn here, one the server may hold is withdrawn there when online. */
  async withdraw(id: string): Promise<void> {
    const outbox = this.d.outbox()
    if (outbox === null) return
    await outbox.withdraw(id)
    const row = await this.d.user.getReport(id)
    if (row?.state !== 'withdrawing') return
    if (this.d.account.configured() && this.d.account.signedIn() && this.d.online()) {
      try {
        await outbox.sendDue()
      } catch (e) {
        if (!(e instanceof ServerError)) throw e
      }
    }
    if ((await this.d.user.getReport(id))?.state === 'withdrawing') this.d.trigger('enqueue')
  }

  /**
   * Deletes a report that was never sent: a draft, or one the server refused (and a withdrawn one). Returns a function that puts
   * it back, or null when this one cannot be deleted (a sent report can only be withdrawn).
   */
  async remove(id: string): Promise<(() => Promise<void>) | null> {
    const outbox = this.d.outbox()
    const row = await this.d.user.getReport(id)
    if (row === null) {
      const draft = (await this.drafts.list(await this.draftViewer())).find((x) => x.id === id)
      if (draft === undefined) return null
      await this.drafts.drop(draft.place.id, draft.account ?? null)
      return () => this.drafts.put(draft)
    }
    if (outbox === null) return null
    if (row.state === 'failed') {
      await this.discardFailed(id)
    } else if (row.state === 'withdrawn' || row.state === 'draft') {
      await this.d.user.deleteReport(id)
    } else {
      return null
    }
    return async () => {
      await this.d.user.insertReport({
        clientId: row.clientId, placeId: row.placeId, state: row.state, createdAt: row.createdAt, body: row.body,
        snapName: row.snapName, snapLayer: row.snapLayer, snapLat5: row.snapLat5, snapLon5: row.snapLon5, account: row.account ?? null,
      })
      await this.d.user.updateReport(row.clientId, { attempts: row.attempts, nextAttemptAt: row.nextAttemptAt, lastError: row.lastError, sentAt: row.sentAt, serverId: row.serverId }, this.d.clock.now())
    }
  }

  /**
   * Removes a failed row. The outbox's own `discard` goes through `deleteReport`, which the real user store limits to drafts and
   * withdrawn rows, so a failed row would stay; moving it to withdrawn first is what the store allows.
   */
  private async discardFailed(id: string): Promise<void> {
    await this.d.user.updateReport(id, { state: 'withdrawn' }, this.d.clock.now())
    await this.d.user.deleteReport(id)
  }

  /**
   * The phone's clock corrected by the offset the server last showed (the marks job keeps it as SYNC_KEYS.skew), as the
   * outboxes correct theirs: report and photo ids are made from it, so a phone whose clock is wrong still makes ids the
   * server takes (review 4, A1 c). The deps' clockCorrectionMs, when given, wins.
   */
  async correctedNow(): Promise<number> {
    const given = this.d.clockCorrectionMs?.()
    if (given !== undefined) return this.d.clock.now() + given
    const kept = Number((await this.d.user.getSync(SYNC_KEYS.skew)) ?? 0)
    return this.d.clock.now() + (Number.isFinite(kept) ? kept : 0)
  }

  /** A new client id (UUIDv7) from the corrected clock: for a photo added to a visit log (review 4, A1 c). */
  async newId(): Promise<string> {
    return newReportId(await this.correctedNow(), this.d.rand)
  }
}
