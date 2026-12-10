// The unsent Log a visit sheet, kept per place in the user database (ux.md S-12 "Closing": a draft reopens with every field).
// It is stored as one setting per place, `reports.draft.<placeId>`, because the reports table holds only reports that can be sent
// (a draft with no outcome is not a report). A dropped draft is the empty text: the settings table has no delete.
import type { ReportPlace } from '@rocks/core/api'
import type { CaptureSource, UserStore } from '@rocks/core/ports'
import type { PhotoPos } from '@rocks/core/photos'
import { emptyDraft, type ReportDraft } from '@rocks/core/reports'

export const DRAFT_PREFIX = 'reports.draft.'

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

/** The photo files every kept draft names (they are not deleted by the sweep of files whose photo row is gone). */
export async function draftPhotoFiles(store: Slice): Promise<Set<string>> {
  const out = new Set<string>()
  for (const d of await new DraftStore(store).list()) for (const p of Array.isArray(d.photos) ? d.photos : []) if (typeof p?.file === 'string') out.add(p.file)
  return out
}

export function newDraftState(o: { id: string; place: ReportPlace; day: string; nowMs: number }): DraftState {
  return { v: 1, id: o.id, place: o.place, day: o.day, alsoVisited: true, draft: emptyDraft(), updatedAt: o.nowMs }
}

type Slice = Pick<UserStore, 'getSetting' | 'setSetting' | 'settingsWithPrefix'>

function read(text: string | null): DraftState | null {
  if (text === null || text === '') return null
  try {
    const v = JSON.parse(text) as Partial<DraftState>
    if (v === null || typeof v !== 'object' || v.v !== 1 || typeof v.id !== 'string' || typeof v.day !== 'string') return null
    if (v.place === undefined || typeof v.place.id !== 'string' || v.draft === undefined || typeof v.draft !== 'object') return null
    return v as DraftState
  } catch {
    return null
  }
}

export class DraftStore {
  private readonly store: Slice
  constructor(store: Slice) {
    this.store = store
  }

  async get(placeId: string): Promise<DraftState | null> {
    return read(await this.store.getSetting(DRAFT_PREFIX + placeId))
  }

  async put(s: DraftState): Promise<void> {
    await this.store.setSetting(DRAFT_PREFIX + s.place.id, JSON.stringify(s))
  }

  async drop(placeId: string): Promise<void> {
    if ((await this.store.getSetting(DRAFT_PREFIX + placeId)) === null) return
    await this.store.setSetting(DRAFT_PREFIX + placeId, '')
  }

  /** Every place's draft, most recently changed first. */
  async list(): Promise<DraftState[]> {
    const all = await this.store.settingsWithPrefix(DRAFT_PREFIX)
    return Object.values(all)
      .map(read)
      .filter((d): d is DraftState => d !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
}
