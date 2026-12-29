// The storage ports, exactly as data.md section 8 writes them (D-DATA-19, 8.2, 8.3, 8.4), with the row types
// that its CREATE statements imply, in camelCase. Additions are marked "ADDED" and listed in the task result.

import type { ActiveState } from './installer'

// ---- 8.1 The SQL port -----------------------------------------------------------------------------------

export type SqlValue = string | number | null
export type Row = Record<string, string | number | null>

export interface SqlTx {
  all<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T[]>
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>
  /** Exactly one statement, no parameters (DDL, PRAGMA). */
  exec(sql: string): Promise<void>
}
export interface SqlDb extends SqlTx {
  /** BEGIN, COMMIT, or ROLLBACK if fn throws. */
  transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>
  close(): Promise<void>
}

// ---- 8.2 PlacesStore (read-only) ------------------------------------------------------------------------

export type Access = 0 | 1 | 2 | 3

export interface PlaceRow {
  n: number
  id: string
  layer: number
  tier: 1 | 2
  access: Access
  approx: 0 | 1 | null
  photos: number
  lat5: number
  lon5: number
  name: string
  kind: string | null
  grade: string | null
  place: string | null
  seen: string | null
}
export interface NearRow extends PlaceRow {
  distM: number
}
export interface Box {
  la0: number
  la1: number
  lo0: number
  lo1: number
}
/** layers omitted = all; an empty array = nothing (no query is run); access omitted = all four. */
export interface PlaceFilter {
  layers?: readonly number[]
  tier1Only?: boolean
  access?: readonly Access[]
}

/** One row of the layers table. urlPrefixes and kinds are the JSON text parsed (key order preserved). */
export interface LayerRow {
  idx: number
  key: string
  name: string
  icon: string
  family: string
  color: string
  ink: string
  description: string
  source: string
  licence: string
  attribution: string
  fetched: string | null
  curated: boolean
  compact: boolean
  defaultOn: boolean
  defaultAccess: Access
  placeCount: number
  tier1Count: number
  photoCount: number
  urlPrefixes: Record<string, string> | null
  kinds: Record<string, string> | null
}

export interface PlacesInfo {
  dataVersion: string
  dataDate: string
  contentHash: string
  schemaVersion: number
  photoBase: string
  layers: LayerRow[]
}

/** The place_detail row (everything the card needs beyond PlaceRow). */
export interface PlaceDetail {
  groupName: string | null
  artist: string | null
  author: string | null
  region: string | null
  year: string | null
  about: string | null
  note: string | null
  url: string | null
  grid: string | null
  wikidata: string | null
  src: string | null
  seenBy: string | null
  itemCount: number | null
}
/** One photos row, as the source gives it (data.md 1.8). */
export interface PhotoRow {
  pos: number
  src: string
  page: string
  licence: string
  artist: string
  title: string | null
  date: string | null
}
/** card(n): the place row, its detail and at most four photo credits. */
export interface PlaceCard {
  place: PlaceRow
  detail: PlaceDetail
  photos: PhotoRow[]
}

/** data.md D-DATA-34. */
export interface SearchRequest {
  text: string
  scope: 'everything' | 'shown'
  filter?: PlaceFilter
  box?: Box
  restrictTo?: readonly number[]
  order?: 'relevance' | 'shortest'
  /** At most 5,000. */
  cap: number
}
export interface SearchResult {
  ns: number[]
  truncated: boolean
}

export interface PlacesStore {
  /** meta + layers, read once at open. */
  readonly info: PlacesInfo
  /**
   * limit <= 5000. With `nearTo` the rows are the nearest to that point first, so a box with more places than the
   * limit gives the ones round the point and not an arbitrary part (the list of what is in view).
   */
  box(box: Box, f: PlaceFilter, limit: number, o?: { nearTo?: { lat5: number; lon5: number } }): Promise<{ rows: PlaceRow[]; truncated: boolean }>
  countBox(box: Box, f: PlaceFilter): Promise<number>
  /** n <= 500 (1,000 with skipN). */
  nearest(
    c: { lat5: number; lon5: number },
    n: number,
    f: PlaceFilter,
    o?: { clip?: Box; skipN?: ReadonlySet<number>; maxRadiusM?: number },
  ): Promise<NearRow[]>
  /** Unfiltered, limit <= 500. */
  within(c: { lat5: number; lon5: number }, radiusM: number, limit: number): Promise<NearRow[]>
  /** Chunks of 500; order not guaranteed. */
  byNumbers(ns: readonly number[]): Promise<PlaceRow[]>
  /** Chunks of 500. */
  byIds(ids: readonly string[]): Promise<PlaceRow[]>
  numbersForIds(ids: readonly string[]): Promise<Map<string, number>>
  card(n: number): Promise<PlaceCard | null>
  search(q: SearchRequest): Promise<SearchResult>
  countSearch(q: SearchRequest): Promise<number>
  aliases(oldIds: readonly string[]): Promise<Map<string, string>>
  close(): Promise<void>

  // ADDED (architecture.md N-DATA-02 asks for these; each is a one-statement query on the same tables).
  /** ADDED: one place by row number, or null. */
  byNumber(n: number): Promise<PlaceRow | null>
  /** ADDED: one place by id, or null (a link or a saved id). */
  byId(id: string): Promise<PlaceRow | null>
  /** ADDED: names only, for the DOM pin labels (LabelCache, architecture.md 9): cheaper than byNumbers. Chunks of 500. */
  namesForNumbers(ns: readonly number[]): Promise<Map<number, string>>
}

// ---- 8.3 UserStore (read and write) ---------------------------------------------------------------------

/** What is kept about a place so a saved row survives the place leaving the map (data.md 6.3 snap_* columns). */
export interface PlaceSnap {
  placeId: string
  name: string
  /** Layer key, not idx. */
  layer: string
  lat5: number
  lon5: number
}

export interface VisitedRow {
  placeId: string
  /** Local calendar date YYYY-MM-DD. */
  visitedOn: string
  snapName: string
  snapLayer: string
  snapLat5: number
  snapLon5: number
  /** local | notification | remote | report */
  source: string
  updatedAt: number
  removed: 0 | 1
  dirty: 0 | 1
  /** The device that made the mark (api.md D-API-22); absent when it was made before this phone knew its device id. */
  writer?: string | null
}
export interface WishRow {
  placeId: string
  addedOn: string
  snapName: string
  snapLayer: string
  snapLat5: number
  snapLon5: number
  updatedAt: number
  removed: 0 | 1
  dirty: 0 | 1
  writer?: string | null
}

/** `withdrawing` is a withdrawal the server has not yet confirmed (api.md 9, the outbox). */
export type ReportState = 'draft' | 'queued' | 'sending' | 'sent' | 'failed' | 'withdrawing' | 'withdrawn'
export interface ReportRow {
  clientId: string
  placeId: string
  state: ReportState | string
  createdAt: number
  updatedAt: number
  /** The report as JSON, sent verbatim; its fields belong to api.md. */
  body: string
  snapName: string
  snapLayer: string
  snapLat5: number
  snapLon5: number
  attempts: number
  nextAttemptAt: number | null
  lastError: string | null
  sentAt: number | null
  serverId: string | null
  /**
   * The syncId of the account the report was written under: it is sent and withdrawn only under that account and listed only
   * for it. null (or absent): no account is known, and the next account that sends claims it.
   */
  account?: string | null
}
export type NewReportRow = Pick<
  ReportRow,
  'clientId' | 'placeId' | 'state' | 'createdAt' | 'body' | 'snapName' | 'snapLayer' | 'snapLat5' | 'snapLon5' | 'account'
>

/**
 * A row of my_photos (user database migration 4, photos.md section 3): one of the person's own photos, queued, sent or
 * learnt of from the server (E30). States: waiting, sending, sent, failed, removing, removed.
 */
export type MyPhotoState = 'waiting' | 'sending' | 'sent' | 'failed' | 'removing' | 'removed'
export interface MyPhotoRow {
  clientId: string
  /** The syncId of the account it was written under; it is sent only under that account (I-36). */
  account: string | null
  /** The visit log it belongs to (its client id). */
  reportClientId: string | null
  placeId: string
  /** JSON { id, layer, name, lat5, lon5 } of the place as the person saw it; { id } alone for a photo sent from another phone. */
  placeSnapshot: string
  /** The phone's own copy (PhotoFilesPort name), until the photo is removed; null for a photo sent from another phone. */
  file: string | null
  /** The small copy kept once the server has decided (a later step writes it). */
  thumb: string | null
  /** The record sent as E29's part `record` (JSON text); null for a photo sent from another phone and once removed. */
  record: string | null
  sha256: string | null
  state: MyPhotoState | string
  attempts: number
  /** As the report outbox's: JSON { code, status?, reason?, at }. */
  lastError: string | null
  /** The server's public key of the photo, once sent. */
  serverKey: string | null
  /** pending, accepted, rejected, removed, taken_down or expired, as the server last said. */
  serverState: string | null
  /** The reviewer's reason for a rejected photo. */
  reason: string | null
  /** The name the server credits the photo with (E30's credit, migration 5); null until it has said. */
  credit: string | null
  createdAt: number
  updatedAt: number
}
export type NewMyPhotoRow = Pick<MyPhotoRow, 'clientId' | 'account' | 'reportClientId' | 'placeId' | 'placeSnapshot' | 'file' | 'record' | 'sha256' | 'state' | 'createdAt'> &
  Partial<Pick<MyPhotoRow, 'serverKey' | 'serverState' | 'reason' | 'credit'>>
export type MyPhotoPatch = Partial<Pick<MyPhotoRow, 'state' | 'attempts' | 'lastError' | 'serverKey' | 'serverState' | 'reason' | 'file' | 'thumb' | 'record' | 'credit'>>

/**
 * A row of my_places (user database migration 6, new-places.md section 3.1): a place the person proposed, queued on this
 * phone, sent, or learnt of from the server (E40) for one proposed on another phone. States: queued, sending, sent, failed,
 * removing. Positions are integers of 1e-5 degree. The square pin and the card draw the final columns when set, else the
 * sent ones.
 */
export type MyPlaceState = 'queued' | 'sending' | 'sent' | 'failed' | 'removing'
export interface MyPlaceRow {
  /** UUIDv7; the place id is 'ir-' followed by it. */
  clientId: string
  /** The syncId of the account it was written under; it is sent and shown only under that account (I-36). */
  account: string | null
  state: MyPlaceState | string
  /** The E39 record as sent (canonical JSON text); for one learnt of from E40, that listing's item. */
  body: string
  name: string
  /** null: "I am not sure". */
  layer: string | null
  lat5: number
  lon5: number
  /** pending, accepted, rejected, expired or taken_down, as the server last said; null until it has. */
  serverState: string | null
  /** The reviewer's reason (place_mine.reason.*) for a rejected or taken-down place. */
  reason: string | null
  decidedDay: string | null
  finalName: string | null
  finalLayer: string | null
  finalLat5: number | null
  finalLon5: number | null
  /** 1 while the active places database holds 'ir-' || client_id: the square pin is then not drawn. */
  onMap: 0 | 1
  /** The day to mark it visited once it is on the map; null when done or not asked. */
  markVisited: string | null
  attempts: number
  nextAttemptAt: number | null
  /** As the report outbox's: JSON { code, status?, reason?, field?, at }. */
  lastError: string | null
  createdAt: number
  updatedAt: number
}
export type NewMyPlaceRow = Pick<MyPlaceRow, 'clientId' | 'account' | 'state' | 'body' | 'name' | 'layer' | 'lat5' | 'lon5' | 'createdAt'> &
  Partial<Pick<MyPlaceRow, 'serverState' | 'reason' | 'decidedDay' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5' | 'onMap' | 'markVisited'>>
export type MyPlacePatch = Partial<
  Pick<
    MyPlaceRow,
    | 'state'
    | 'body'
    | 'name'
    | 'layer'
    | 'lat5'
    | 'lon5'
    | 'serverState'
    | 'reason'
    | 'decidedDay'
    | 'finalName'
    | 'finalLayer'
    | 'finalLat5'
    | 'finalLon5'
    | 'onMap'
    | 'markVisited'
    | 'attempts'
    | 'nextAttemptAt'
    | 'lastError'
  >
>

/**
 * A row of my_comments (user database migration 7, comments.md section 3.1): a comment the person wrote on a place, queued on
 * this phone, sent, or learnt of from the server (E47) for one written on another phone. States: queued, sending, sent,
 * failed, removing. A row whose server state becomes `removed` is deleted.
 */
export type MyCommentState = 'queued' | 'sending' | 'sent' | 'failed' | 'removing'
export interface MyCommentRow {
  /** UUIDv7, the record's id. */
  clientId: string
  /** The syncId of the account it was written under; it is sent and shown only under that account (I-36). */
  account: string | null
  state: MyCommentState | string
  /** The E45 record as sent (canonical JSON text); for one learnt of from E47, that listing's item. */
  body: string
  placeId: string
  /** JSON { name, layer, pos } of the place as the person saw it ({ name, layer } for one learnt of from E47): the row is listed even if the place leaves the data. */
  placeSnapshot: string
  /** As sent; the server's text once it has said; '' once removed on the server. */
  text: string
  /** The name it is credited with, frozen. */
  credit: string
  /** The day written. */
  day: string
  /** E47's key once known: marks the own comment in E46's list. */
  serverKey: string | null
  /** pending, accepted, rejected, removed, taken_down or expired, as the server last said; null until it has. */
  serverState: string | null
  /** The reviewer's reason (comment.reason.*) for a rejected comment. */
  reason: string | null
  decidedDay: string | null
  attempts: number
  nextAttemptAt: number | null
  /** As the report outbox's: JSON { code, status?, reason?, field?, at }. */
  lastError: string | null
  createdAt: number
  updatedAt: number
}
export type NewMyCommentRow = Pick<MyCommentRow, 'clientId' | 'account' | 'state' | 'body' | 'placeId' | 'placeSnapshot' | 'text' | 'credit' | 'day' | 'createdAt'> &
  Partial<Pick<MyCommentRow, 'serverKey' | 'serverState' | 'reason' | 'decidedDay'>>
export type MyCommentPatch = Partial<
  Pick<MyCommentRow, 'state' | 'body' | 'text' | 'serverKey' | 'serverState' | 'reason' | 'decidedDay' | 'attempts' | 'nextAttemptAt' | 'lastError'>
>
/**
 * The condition of a conditional update or delete of an own row (photo, place, comment): it changes the row only while the
 * row is still in this state (and, when given, has been tried this many times). An outbox marks a row as being sent, and
 * Remove deletes an unsent one, by such a step, so neither overtakes the other (review 4, A4).
 */
export interface MyRowWhen {
  state: string
  attempts?: number
}

export interface OutboxRow {
  clientId: string
  /** 'suggestion' (further kinds come from api.md). */
  kind: string
  state: string
  createdAt: number
  updatedAt: number
  body: string
  attempts: number
  nextAttemptAt: number | null
  lastError: string | null
}
export type NewOutboxRow = Pick<OutboxRow, 'clientId' | 'kind' | 'state' | 'createdAt' | 'body'>

export interface AlertEventRow {
  eventId: string
  placeId: string
  at: number
  kind: string
  snapName: string
  snapLayer: string
  dataVersion: string | null
  /** JSON from alerts.md; must never hold the person's position. */
  body: string | null
}

/** A saved place (visited, wishlist or with a report) as reconciliation sees it. */
export interface TrackedPlace {
  placeId: string
  snapName: string
  snapLayer: string
  snapLat5: number
  snapLon5: number
}
export interface OrphanRow {
  placeId: string
  /** removed | reused */
  reason: string
  sinceDataVersion: string
  candidateId: string | null
  dismissed: 0 | 1
  snapName: string
  snapLayer: string
  snapLat5: number
  snapLon5: number
  at: number
}
export interface LinkRow {
  oldId: string
  newId: string
  /** alias | auto | confirmed | manual */
  how: string
  needsConfirm: 0 | 1
  dataVersion: string
  at: number
}

export interface UserStore {
  // visited
  /** removed = 0, at most 20,000 rows. */
  visitedIds(): Promise<Set<string>>
  /** ORDER BY visited_on DESC, place_id; limit <= 500. */
  visitedPage(limit: number, offset: number): Promise<VisitedRow[]>
  /**
   * INSERT OR REPLACE. The row is the account's whose marks the phone holds, or, given `account`, that account's (a visit
   * from a notification belongs to the account that tapped it, decision I-36).
   */
  setVisited(snap: PlaceSnap, on: string, source: string, now: number, account?: string): Promise<void>
  /** Tombstone: removed = 1, dirty = 1; stamped `now`, or just after the row's own stamp if that is later (I-79). */
  clearVisited(placeId: string, now: number): Promise<void>
  /** dirty = 1, limit <= 200. */
  dirtyVisited(limit: number): Promise<VisitedRow[]>
  /** dirty = 0 where updated_at <= upTo; then delete clean tombstones. */
  markVisitedPushed(placeIds: readonly string[], upTo: number): Promise<void>
  /**
   * A dirty row the server turned away for its time (at_in_future, decision I-79) gets the new stamp `to`, but only while its
   * updated_at is still `from` (a row changed since keeps its own). It stays dirty, so it goes again.
   */
  restampVisited(placeId: string, from: number, to: number): Promise<void>
  /** INSERT OR REPLACE where the remote row is newer (updated_at, then writer, as the server orders them); dirty = 0. */
  applyRemoteVisited(rows: readonly VisitedRow[]): Promise<void>

  // wishlist (same shapes; "likewise" in data.md 8.3)
  wishlistIds(): Promise<Set<string>>
  wishlistPage(limit: number, offset: number): Promise<WishRow[]>
  setWishlist(snap: PlaceSnap, on: string, now: number): Promise<void>
  clearWishlist(placeId: string, now: number): Promise<void>
  dirtyWishlist(limit: number): Promise<WishRow[]>
  markWishlistPushed(placeIds: readonly string[], upTo: number): Promise<void>
  restampWishlist(placeId: string, from: number, to: number): Promise<void>
  applyRemoteWishlist(rows: readonly WishRow[]): Promise<void>

  // marks and accounts (milestone 4; api.md 17; decision I-36). Every mark and removal belongs to the account it was made
  // under (the owner, sync_state marks.account, when it was written), sent or not; a row with no account (made before the
  // rule) joins the next account that signs in. Only the owner's rows and rows of no account are pushed or shown.
  /**
   * A different account signed in: moves every row of `syncId` (synced, not yet sent, and removals not yet sent) and every
   * synced row of no account to the shelf under `syncId`, notes the account as put aside, and forgets the sync cursor and the
   * owner (sync_state marks.cursor, marks.account). One transaction. Returns how many rows were set aside.
   */
  setAsideMarks(syncId: string): Promise<number>
  /**
   * An account signed in again: puts the rows set aside under `syncId` back as that account's (dirty = 1, so they are sent
   * again; removals stay removals) except where a row for that place exists now, and empties that shelf. Returns how many rows
   * came back.
   */
  restoreAsideMarks(syncId: string): Promise<number>
  /** Rows of no account become `syncId`'s (I-25: marks from before the rule join the account at the first sign-in). Returns how many. */
  claimMarks(syncId: string): Promise<number>
  /**
   * The account was deleted. clear: every visited and wishlist row goes. Otherwise the live rows stay, with no account and
   * marked dirty (a later account gets them, as the person chose), and tombstones go. Other accounts' shelves stay (they are
   * other people's). Either way the sync cursor and owner are forgotten.
   */
  detachMarks(o: { clear: boolean }): Promise<void>
  /**
   * Housekeeping: notes when each account other than the owner was first seen put aside (its shelf or its reports), and removes
   * the shelf and the reports of every account put aside for longer than `maxAgeMs` (it never signed in here again). Returns
   * how many accounts were removed. The visit logs kept for later (settings `reports.draft.<placeId>@<syncId>`) count as their
   * account's rows and are emptied with them (review 4, A3). A removal still waiting to be sent (a photo, comment or place in
   * state `removing`, a visit removal on the shelf) is never removed: it stays for its account (decision I-79).
   */
  pruneAside(now: number, maxAgeMs: number): Promise<number>

  // reports and outbox
  insertReport(r: NewReportRow): Promise<void>
  getReport(clientId: string): Promise<ReportRow | null>
  /**
   * limit <= 500, newest first. `account` absent: every row. A syncId: that account's rows and rows of no account. null: the
   * rows of the account whose marks this phone holds (sync_state marks.account, the last one signed in) and rows of no account.
   */
  listReports(o: { placeId?: string; states?: readonly string[]; limit: number; account?: string | null }): Promise<ReportRow[]>
  /** state = 'queued' and due, ORDER BY created_at; limit <= 20. With `account`, only that account's rows and rows of no account. */
  dueReports(now: number, limit: number, account?: string): Promise<ReportRow[]>
  /** Reports of no account become `account`'s. Returns how many. */
  claimReports(account: string): Promise<number>
  updateReport(
    clientId: string,
    patch: Partial<Pick<ReportRow, 'state' | 'body' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'sentAt' | 'serverId'>>,
    now: number,
  ): Promise<void>
  /** Drafts and withdrawn only; the caller checks. */
  deleteReport(clientId: string): Promise<void>
  insertOutbox(o: NewOutboxRow): Promise<void>
  dueOutbox(now: number, limit: number): Promise<OutboxRow[]>
  /** data.md writes "(...)": the patch fields mirror updateReport's bookkeeping fields. */
  updateOutbox(
    clientId: string,
    patch: Partial<Pick<OutboxRow, 'state' | 'body' | 'attempts' | 'nextAttemptAt' | 'lastError'>>,
    now: number,
  ): Promise<void>

  // the person's own photos (migration 4, photos.md section 3)
  /** account must be a syncId: photos are written only while signed in. */
  insertMyPhoto(r: NewMyPhotoRow): Promise<void>
  getMyPhoto(clientId: string): Promise<MyPhotoRow | null>
  /** Newest first, limit <= 500. account: that account's rows only; placeId, reportClientId and states narrow further. */
  listMyPhotos(o: { account?: string; placeId?: string; reportClientId?: string; states?: readonly string[]; limit: number }): Promise<MyPhotoRow[]>
  /**
   * The oldest `waiting` photo of `account` whose visit log has left the phone: its report is sent, failed or withdrawn, or
   * is not on this phone at all. null when none.
   */
  nextMyPhotoToSend(account: string): Promise<MyPhotoRow | null>
  /** With `when`, only while the row is so (MyRowWhen). True when a row changed. */
  updateMyPhoto(clientId: string, patch: MyPhotoPatch, now: number, when?: MyRowWhen): Promise<boolean>
  /** With `when`, only while the row is so. True when a row went. */
  deleteMyPhoto(clientId: string, when?: MyRowWhen): Promise<boolean>

  // the places the person proposed (migration 6, new-places.md section 3.1)
  /** account must be a syncId: places are proposed only while signed in. */
  insertMyPlace(r: NewMyPlaceRow): Promise<void>
  getMyPlace(clientId: string): Promise<MyPlaceRow | null>
  /**
   * Newest first, limit <= 500. `account` absent: every row. A syncId: that account's rows. null: the rows of the account whose
   * marks this phone holds (sync_state marks.account, the last one signed in), none when there is none. states narrows further.
   */
  listMyPlaces(o: { account?: string | null; states?: readonly string[]; limit: number }): Promise<MyPlaceRow[]>
  /** The oldest `queued` row of `account` whose next attempt is due at `now` (or never set). null when none. */
  nextMyPlaceToSend(account: string, now: number): Promise<MyPlaceRow | null>
  /** With `when`, only while the row is so (MyRowWhen). True when a row changed. */
  updateMyPlace(clientId: string, patch: MyPlacePatch, now: number, when?: MyRowWhen): Promise<boolean>
  /** With `when`, only while the row is so. True when a row went. */
  deleteMyPlace(clientId: string, when?: MyRowWhen): Promise<boolean>

  // the person's own comments (migration 7, comments.md section 3.1)
  /** account must be a syncId: comments are written only while signed in. */
  insertMyComment(r: NewMyCommentRow): Promise<void>
  getMyComment(clientId: string): Promise<MyCommentRow | null>
  /**
   * Newest first, limit <= 500. `account` absent: every row. A syncId: that account's rows. null: the rows of the account whose
   * marks this phone holds (sync_state marks.account, the last one signed in), none when there is none. placeId and states
   * narrow further.
   */
  listMyComments(o: { account?: string | null; placeId?: string; states?: readonly string[]; limit: number }): Promise<MyCommentRow[]>
  /** The oldest `queued` row of `account` whose next attempt is due at `now` (or never set). null when none. */
  nextMyCommentToSend(account: string, now: number): Promise<MyCommentRow | null>
  /** With `when`, only while the row is so (MyRowWhen). True when a row changed. */
  updateMyComment(clientId: string, patch: MyCommentPatch, now: number, when?: MyRowWhen): Promise<boolean>
  /** With `when`, only while the row is so. True when a row went. */
  deleteMyComment(clientId: string, when?: MyRowWhen): Promise<boolean>

  // community status cache
  /** Chunks of 500. */
  getStatus(placeIds: readonly string[]): Promise<Map<string, { body: string; fetchedAt: number }>>
  putStatus(rows: readonly { placeId: string; body: string; fetchedAt: number }[]): Promise<void>
  /** Delete the oldest beyond maxRows. */
  pruneStatus(maxRows: number): Promise<void>

  // sync cursors and settings
  getSync(key: string): Promise<string | null>
  setSync(key: string, value: string): Promise<void>
  getSetting(key: string): Promise<string | null>
  setSetting(key: string, value: string): Promise<void>
  /** key >= prefix and key < prefix + U+FFFF. */
  settingsWithPrefix(prefix: string): Promise<Record<string, string>>

  // alert history
  /** INSERT OR IGNORE, one transaction, <= 200 rows; returns the inserted count. */
  appendAlertEvents(rows: readonly AlertEventRow[]): Promise<number>
  alertEventsFor(placeId: string, limit: number): Promise<AlertEventRow[]>
  /** limit <= 500. */
  recentAlertEvents(limit: number): Promise<AlertEventRow[]>
  /** Default 180 days. */
  pruneAlertEvents(olderThan: number): Promise<void>

  // reconciliation (data.md section 7)
  listTracked(limit: number, offset: number): Promise<TrackedPlace[]>
  refreshSnapshot(placeId: string, snap: PlaceSnap): Promise<void>
  relink(
    oldId: string,
    newId: string,
    newSnap: PlaceSnap,
    how: string,
    needsConfirm: boolean,
    dataVersion: string,
    now: number,
  ): Promise<void>
  upsertOrphan(o: OrphanRow): Promise<void>
  deleteOrphan(placeId: string): Promise<void>
  listOrphans(o: { includeDismissed: boolean }): Promise<OrphanRow[]>
  dismissOrphan(placeId: string): Promise<void>
  listLinks(limit: number): Promise<LinkRow[]>
  confirmLink(oldId: string): Promise<void>

  /** For REQ-14 ("a copy of my data"). Pages internally in chunks of 500. */
  exportAll(): Promise<{
    visited: VisitedRow[]
    wishlist: WishRow[]
    reports: ReportRow[]
    settings: Record<string, string>
  }>
  close(): Promise<void>
}

// ---- 8.4 Factory ----------------------------------------------------------------------------------------

export interface StorageFactory {
  /** Read-only. */
  openPlaces(active: ActiveState): Promise<PlacesStore>
  /** Runs migrations. */
  openUser(): Promise<UserStore>
  readonly kind: 'native' | 'web'
  /** false: private window with no IndexedDB. */
  readonly userDbPersistent: boolean
}

/** The points file as the cluster engine reads it (architecture.md section 6, N-DATA-02). */
export interface PointsStore {
  /** The whole points file. */
  load(): Promise<ArrayBuffer>
}
