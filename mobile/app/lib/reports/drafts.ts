// The unsent Log a visit sheet, kept per place in the user database (ux.md S-12 "Closing": a draft reopens with every field).
// It is stored as one setting per place and account, `reports.draft.<placeId>@<syncId>`, because the reports table holds only
// reports that can be sent (a draft with no outcome is not a report). A dropped draft is the empty text: the settings table has
// no delete.
//
// A draft is the account's that kept it (review 4, A3 and P2; decision I-36 for rows): its syncId is in the draft and in its
// key, so two accounts may each keep one for the same place. Only that account's drafts are listed, opened, restored or sent;
// another account's stay, invisible, for their owner, and go with that account's rows after 90 days (the user store's
// pruneAside, which reads the account from the key) or when it is deleted (forgetAccountDrafts). Drafts kept by versions up to
// 0.6.0 are under `reports.draft.<placeId>` with no account: they are nobody's until claimDrafts gives them to the account the
// phone's rows belong to (at start) or to the next account that signs in. Every draft, whoever kept it, names its photo files,
// so the start-up sweep of photo files leaves them (draftPhotoFiles).
import type { ReportPlace } from '@rocks/core/api'
import type { CaptureSource, UserStore } from '@rocks/core/ports'
import type { PhotoPos } from '@rocks/core/photos'
import { emptyDraft, type ReportDraft } from '@rocks/core/reports'

export const DRAFT_PREFIX = 'reports.draft.'
/** Between the place id and the account in a draft's key; place ids never hold it (core's PLACE_ID). */
export const DRAFT_ACCOUNT_MARK = '@'

/** The setting a draft of `placeId` kept by `account` is stored under. */
export function draftKey(placeId: string, account: string): string {
  return `${DRAFT_PREFIX}${placeId}${DRAFT_ACCOUNT_MARK}${account}`
}

export interface DraftState {
  v: 1
  /** The report's client id: made when the sheet first opens and kept, so a retry is the same report (api.md D-API-35). */
  id: string
  place: ReportPlace
  /** The date of the visit, YYYY-MM-DD. */
  day: string
  /** "Also mark it visited on my list" (found only). */
  alsoVisited: boolean
  draft: ReportDraft
  updatedAt: number
  /**
   * The photos added to it (photos.md section 2), each kept in the app's own photo files under `file` while the draft is kept,
   * so "Keep for later" loses none of them; deleted when the draft is discarded, handed to the photo outbox when it is sent.
   */
  photos?: KeptDraftPhoto[]
  /**
   * The syncId of the account that kept it (review 4, A3). Absent only on a draft not yet kept (the sheet opened signed out)
   * and on drafts kept by 0.6.0 and before.
   */
  account?: string
  /**
   * Set on the draft that keeps the photos of a report already written to the outbox (review 4, A1): the report's client id.
   * Save report writes it before the report is sent, in place of the draft it came from, so the photos stay named until they
   * have their photo rows; it is dropped once they have, and stays, with the photos that could not be queued, when some could
   * not. Its own `id` is new, so My reports lists it beside its report. Its Save hands the photos over under `photosOf` and
   * sends no second report.
   */
  photosOf?: string
}

/** A photo of a kept draft: everything but the bytes, which are in the photo files under `file`. */
export interface KeptDraftPhoto {
  id: string
  source: CaptureSource
  width: number
  height: number
  pos: PhotoPos | null
  send: boolean
  takenDay: string
  file: string
}

/** The photo files every kept draft names, whoever kept it (they are not deleted by the sweep of files whose photo row is gone). */
export async function draftPhotoFiles(store: Slice): Promise<Set<string>> {
  const out = new Set<string>()
  for (const d of await new DraftStore(store).listAll()) for (const f of filesOf(d)) out.add(f)
  return out
}

const filesOf = (d: DraftState): string[] => (Array.isArray(d.photos) ? d.photos : []).map((p) => p?.file).filter((f): f is string => typeof f === 'string')

export function newDraftState(o: { id: string; place: ReportPlace; day: string; nowMs: number; account?: string | null }): DraftState {
  const s: DraftState = { v: 1, id: o.id, place: o.place, day: o.day, alsoVisited: true, draft: emptyDraft(), updatedAt: o.nowMs }
  if (typeof o.account === 'string' && o.account !== '') s.account = o.account
  return s
}

type Slice = Pick<UserStore, 'getSetting' | 'setSetting' | 'settingsWithPrefix'>

function read(text: string | null | undefined): DraftState | null {
  if (text === null || text === undefined || text === '') return null
  try {
    const v = JSON.parse(text) as Partial<DraftState>
    if (v === null || typeof v !== 'object' || v.v !== 1 || typeof v.id !== 'string' || typeof v.day !== 'string') return null
    if (v.place === undefined || typeof v.place.id !== 'string' || v.draft === undefined || typeof v.draft !== 'object') return null
    if (v.account !== undefined && (typeof v.account !== 'string' || v.account === '')) return null
    if (v.photosOf !== undefined && typeof v.photosOf !== 'string') return null
    return v as DraftState
  } catch {
    return null
  }
}

const ownedBy = (d: DraftState, account: string | null): boolean => account !== null && account !== '' && d.account === account
const newestFirst = (a: DraftState, b: DraftState): number => b.updatedAt - a.updatedAt

export class DraftStore {
  private readonly store: Slice
  constructor(store: Slice) {
    this.store = store
  }

  /** `account`'s draft for a place, or null (none, or nobody signed in). */
  async get(placeId: string, account: string | null): Promise<DraftState | null> {
    if (account === null || account === '') return null
    const d = read(await this.store.getSetting(draftKey(placeId, account)))
    return d !== null && ownedBy(d, account) && d.place.id === placeId ? d : null
  }

  /** Keeps a draft under its own account; one with no account is never kept (a RangeError: it would be nobody's). */
  async put(s: DraftState): Promise<void> {
    if (typeof s.account !== 'string' || s.account === '') throw new RangeError('a draft is kept only under an account')
    await this.store.setSetting(draftKey(s.place.id, s.account), JSON.stringify(s))
  }

  async drop(placeId: string, account: string | null): Promise<void> {
    if (account === null || account === '') return
    const key = draftKey(placeId, account)
    const have = await this.store.getSetting(key)
    if (have === null || have === '') return
    await this.store.setSetting(key, '')
  }

  /** `account`'s drafts, most recently changed first; none with nobody signed in. */
  async list(account: string | null): Promise<DraftState[]> {
    return (await this.listAll()).filter((d) => ownedBy(d, account))
  }

  /** Every draft on the phone, whoever kept it (0.6.0's of no account too), most recently changed first. */
  async listAll(): Promise<DraftState[]> {
    return (await this.entries()).map(([, d]) => d).sort(newestFirst)
  }

  /** [key, draft] for every readable draft. */
  async entries(): Promise<[string, DraftState][]> {
    const all = await this.store.settingsWithPrefix(DRAFT_PREFIX)
    const out: [string, DraftState][] = []
    for (const [k, text] of Object.entries(all)) {
      const d = read(text)
      if (d !== null) out.push([k, d])
    }
    return out
  }
}

/**
 * Gives every draft kept by 0.6.0 and before (no account) to `account`, under its own key, and empties the old setting.
 * Where `account` already keeps a newer draft for the same place, that one stays and the old one goes (its photo files are
 * then swept at the next start). Returns how many were given. Idempotent.
 */
export async function claimDrafts(store: Slice, account: string): Promise<number> {
  if (account === '') return 0
  const drafts = new DraftStore(store)
  let n = 0
  for (const [key, d] of await drafts.entries()) {
    if (d.account !== undefined) continue
    const have = await drafts.get(d.place.id, account)
    if (have === null || have.updatedAt < d.updatedAt) await drafts.put({ ...d, account })
    await store.setSetting(key, '')
    n++
  }
  return n
}

/**
 * The account was deleted: its drafts go. Returns the photo files they named, for the caller to delete (another account's
 * drafts and files stay).
 */
export async function forgetAccountDrafts(store: Slice, account: string): Promise<string[]> {
  const drafts = new DraftStore(store)
  const files: string[] = []
  for (const d of await drafts.list(account)) {
    files.push(...filesOf(d))
    await drafts.drop(d.place.id, account)
  }
  return files
}
