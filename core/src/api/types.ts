// Request and response types of every endpoint in api.md. Instants are integer milliseconds ("at", "serverNowMs") or
// RFC 3339 UTC ("expiresAt"); everything else is a day, YYYY-MM-DD (D-API-04). Unknown response fields are ignored
// (D-API-03), so these types list only what the app reads.

import type { SyncRejectReason } from './errors'

export type LatLon5 = readonly [lat: number, lon: number]

// ---- E01 health, E02 devices, E03 me ----
export interface HealthResponse {
  ok: boolean
  version: string
  schemaVersion: number
  dataVersion: string | null
  serverNowMs: number
}

// ---- E53 app-version (REQ-26): the rule for the app that asks, read from its user agent ----
export interface AppVersionResponse {
  /** This version is older than the platform's minimum: every other request it makes is 426. */
  upgrade: boolean
  /** This version is older than the recommended one. */
  recommend: boolean
  min: string | null
  recommended: string | null
}

export type DevicePlatform = 'android' | 'ios' | 'web' | 'test'
export interface RegisterDeviceRequest {
  platform: DevicePlatform
  appVersion: string
  label?: string
}
export interface RegisterDeviceResponse {
  deviceId: string
  token: string
}

export interface AccountInfo {
  email: string
  createdDay: string
  reviewer: boolean
  syncId: string
}
export interface MeResponse {
  device: { id: string; createdDay: string }
  signedIn: boolean
  account?: AccountInfo
  api: { version: number; minApp: string }
  serverNowMs: number
  /**
   * Features the server has switched on (photos.md 6.2: `photos` when PHOTOS_ENABLED=1; new-places.md 4.2: `places` when
   * PLACES_ENABLED=1; comments.md 4.2: `comments` when COMMENTS_ENABLED=1). Absent: none.
   */
  features?: { photos?: boolean; places?: boolean; comments?: boolean }
}

// ---- E04 to E07 sign-in ----
export interface SignInStartRequest {
  email: string
}
export interface SignInStartResponse {
  request: string
  /** What this phone shows while it waits: a link opened anywhere else asks for it. Absent from a server older than it. */
  code?: string
  expiresAt: string
  pollAfterMs: number
}
export type PollResponse =
  | { status: 'pending' }
  | { status: 'approved'; account: AccountInfo }
  | { status: 'expired' }
  | { status: 'unknown' }
export interface ApproveRequest {
  link: string
}
export interface ApproveResponse {
  ok: boolean
  signedIn: boolean
}
export interface OkResponse {
  ok: boolean
}

// ---- E08, E09 devices of the account ----
export interface AccountDevice {
  id: string
  label: string
  platform: DevicePlatform
  createdDay: string
  lastSeenDay: string
  current: boolean
}
export interface DevicesResponse {
  devices: AccountDevice[]
}

// ---- E10 sync ----
export type SyncKind = 'visited' | 'wishlist'
/** One row as pushed: the writing device is stamped by the server. */
export interface SyncPushItem {
  kind: SyncKind
  placeId: string
  present: boolean
  /** Required when present. */
  day?: string
  at: number
  name?: string
  layer?: string
  pos?: LatLon5
}
/** One row as returned: the pushed fields plus the writing device. */
export interface SyncRow extends SyncPushItem {
  device: string
}
export interface SyncRequest {
  cursor?: string
  limit?: number
  items: SyncPushItem[]
}
export interface SyncStamp {
  at: number
  device: string
  present: boolean
}
export interface SyncResponse {
  items: SyncRow[]
  accepted: number
  lost: { kind: SyncKind; placeId: string; winner: SyncStamp }[]
  rejected: { kind: string; placeId: string; reason: SyncRejectReason | string }[]
  cursor: string
  more: boolean
  serverNowMs: number
}

// ---- E11 to E14 reports ----
export type Outcome = 'found' | 'not_found' | 'not_looked'
export type Origin = 'sheet' | 'notification'
export type Condition = 'good' | 'fair' | 'poor' | 'very_poor' | 'cant_tell'
export type Need = 'repair' | 'clean' | 'vegetation' | 'safety' | 'path' | 'signage' | 'other'
/** How open a place is to the public, as a report says it (not the numeric access of the places database). */
export type ReportAccess = 'open' | 'limited' | 'restricted'
export type PositionMethod = 'gps' | 'map'
export type DetailField = 'name' | 'kind' | 'year' | 'artist' | 'description' | 'layer' | 'position' | 'other'
export type PresenceBand = 'at' | 'near' | 'away' | 'unknown'
export type ClientPlatform = 'android' | 'ios' | 'web'

export interface ReportPlace {
  id: string
  layer: string
  name: string
  pos: LatLon5
  src?: string
  wikidata?: string
  dataVersion?: string
}
export interface Presence {
  band: PresenceBand
  distanceM?: number
  accuracyM?: number
}
export interface ReportPosition {
  lat: number
  lon: number
  method: PositionMethod
  accuracyM?: number
}
/** Where the phone was when the report was written (api.md 8.0.4, decision I-31): 5 decimals, accuracy in whole metres 0 to 100. */
export interface ReportFix {
  lat: number
  lon: number
  accuracyM: number
}
export interface ReportDetail {
  field: DetailField
  text: string
}
export interface Report {
  v: 1
  id: string
  place: ReportPlace
  day: string
  outcome: Outcome
  origin?: Origin
  presence?: Presence
  /** Never public; seen by the author and the reviewer only (I-31). */
  fix?: ReportFix
  condition?: Condition
  needs?: Need[]
  access?: ReportAccess
  gone?: true
  position?: ReportPosition
  details?: ReportDetail[]
  note?: string
  client: { app: string; platform: ClientPlatform }
}

export type PartReview = 'pending' | 'accepted' | 'rejected' | 'stale'
export interface ReportPartStatus {
  part: string
  review: PartReview
  /** Where an accepted correction has got to: waiting for the next daily update of the map, or on it (decision I-97). */
  map?: 'due' | 'live'
}
export interface ReportSummary {
  id: string
  placeId: string
  layer: string
  day: string
  outcome: Outcome
  status: 'active' | 'withdrawn'
  createdDay: string
  parts: ReportPartStatus[]
}
/** E54: the visit whose page is wanted. The ids are the phone's own; what they name may still be on its way. */
export interface ShareVisitRequest {
  placeId: string
  day: string
  report?: string
  photo?: string
  comment?: string
}
export interface ShareVisitResponse {
  key: string
  /** The address of the visit's page. */
  url: string
}
export interface CreateReportResponse {
  report: ReportSummary
}
export interface StoredReport {
  id: string
  status: 'active' | 'withdrawn'
  createdDay: string
  parts: ReportPartStatus[]
  report: Partial<Report>
}
export interface ReportListResponse {
  reports: StoredReport[]
  next: string | null
}

// ---- E15, E16 community status (section 9) ----
export interface CommunityStatus {
  id: string
  found?: { n: number; last: string }
  notFound?: { n: number; last: string }
  condition?: { value: Condition; n: number; of: number }
  needs?: Partial<Record<Need, number>>
  access?: Partial<Record<ReportAccess, number>>
  mayBeGone?: boolean
  day?: string
}
export interface StatusResponse {
  status: CommunityStatus[]
  asOf: string
}
export interface StatusChangesResponse {
  items: (CommunityStatus | { id: string; removed: true })[]
  cursor: string
  more: boolean
}

// ---- E17, E18 suggestions ----
export type SuggestionFormat = 'csv' | 'geojson' | 'api' | 'web_page' | 'other' | 'unknown'
export type SuggestionLicence = 'ogl' | 'cc0' | 'cc_by' | 'cc_by_sa' | 'odbl' | 'public_domain' | 'unknown' | 'other'
export interface SuggestionRequest {
  id: string
  name: string
  url?: string
  covers: string
  layer?: string
  size?: string
  format?: SuggestionFormat
  licence?: SuggestionLicence
  why?: string
  iRunIt?: boolean
  contactOk?: boolean
}
export type SuggestionStatus = 'new' | 'seen' | 'accepted' | 'declined' | 'done'
export interface SuggestionResponse {
  suggestion: { id: string; status: SuggestionStatus; createdDay: string }
}
export interface SuggestionListResponse {
  suggestions: { id: string; name: string; status: SuggestionStatus; createdDay: string }[]
}

// ---- E20, E21 delete my account ----
export interface DeletionRequestResponse {
  sent: boolean
  expiresAt: string
}
export interface DeleteAccountResponse {
  deleted: boolean
  removed: { reports: number; syncRows: number; devices: number; suggestions: number }
}

// ---- E29 to E32 the person's own photos (photos.md section 6.2) ----
/** One own photo as E30 lists it (and E29 answers it). Position, credit and the address are not read by the outbox. */
export interface MyPhotoItem {
  id: string
  key: string
  placeId: string
  report?: string | null
  takenDay?: string
  state: 'pending' | 'shown' | 'accepted' | 'rejected' | 'removed' | 'taken_down' | 'expired' | string
  reason?: string | null
  credit?: string
  createdDay?: string
  decidedDay?: string | null
  url?: string
}
export interface UploadPhotoResponse {
  photo: MyPhotoItem
}
// ---- E33, E34 people's photos of a place, and a report of one (photos.md sections 7 and 9) ----
/** One accepted photo of a place as E33 lists it: no position, no id, no address. */
export interface PlacePhotoItem {
  key: string
  /** The display copy (at most 2048 px), E35. */
  url: string
  /** The small copy (at most 480 px), E35. */
  thumbUrl: string
  w: number
  h: number
  /** The name its sender chose to be credited with, frozen with the photo. */
  credit: string
  /** `CC-BY-SA-4.0`. */
  licence: string
  takenDay?: string
  /** The same for every photo of one account, and nothing else: what hiding a person's photos on a phone goes by. */
  author: string
}
/** E33: newest decided first, at most 8. `day` is the server's date. */
export interface PlacePhotosResponse {
  photos: PlacePhotoItem[]
  day?: string
}
export type PhotoFlagReason = 'person' | 'offensive' | 'unlawful' | 'private' | 'copy' | 'wrong_place' | 'other'
/** E34's body. */
export interface PhotoFlagRequest {
  reason: PhotoFlagReason
  note?: string
}

// ---- E45 to E49 comments on a place (comments.md section 4.2) ----
/**
 * One own comment as E47 lists it (and E45 and E48 answer it). `text` is "" once removed; `reason` is the reviewer's code
 * for a rejected comment, else null. No position.
 */
export interface MyCommentItem {
  id: string
  key: string
  placeId: string
  place?: { name: string; layer: string }
  day: string
  text: string
  credit: string
  state: 'pending' | 'shown' | 'accepted' | 'rejected' | 'removed' | 'taken_down' | 'expired' | string
  reason?: string | null
  createdDay?: string
  decidedDay?: string | null
}
/** E45's answer, 201 (made) or 200 (the same id and content again), and E48's. */
export interface CommentResponse {
  comment: MyCommentItem
}
/** E47: newest first; the cursor of the next page, null at the end. */
export interface MyCommentListResponse {
  comments: MyCommentItem[]
  next: string | null
}
/** One accepted comment of a place as E46 lists it: no id, no position, no email, no handle. */
export interface PlaceCommentItem {
  /** The public id (22 random characters): what a report and the phone's own-comment match go by. */
  key: string
  text: string
  /** The name its writer chose to be credited with, frozen with the comment. */
  credit: string
  /** `CC-BY-SA-4.0`. */
  licence: string
  /** The day written. */
  day: string
  /** E33's author for the same account: what hiding a person on a phone goes by, for photos and comments alike. */
  author: string
}
/** E46: newest day first, at most 20; `more` when the place has more; `day` the server's date. */
export interface PlaceCommentsResponse {
  comments: PlaceCommentItem[]
  more?: boolean
  day?: string
}
export type CommentFlagReason = 'offensive' | 'private' | 'spam' | 'misleading' | 'unlawful' | 'other'
/** E49's body. */
export interface CommentFlagRequest {
  reason: CommentFlagReason
  note?: string
}

/** E30. The envelope follows E10's list (ReportListResponse): the page and the cursor of the next, null at the end. */
export interface MyPhotoListResponse {
  photos: MyPhotoItem[]
  next: string | null
}

// ---- E39 to E41 the places the person proposed (new-places.md section 4.2) ----
/** A position as E39 sends it and E40 lists it. */
export interface PlaceItemPos {
  lat: number
  lon: number
  method?: PositionMethod
  accuracyM?: number
}
/**
 * One own proposal as E40 lists it (and E39 answers it). `final` is the owner's values once accepted, else null. The phone
 * reads id, state, reason, layer, name, pos, decidedDay and final; the rest it keeps as the row's body.
 */
export interface MyPlaceItem {
  id: string
  placeId?: string
  state: 'pending' | 'shown' | 'accepted' | 'rejected' | 'expired' | 'taken_down' | string
  reason?: string | null
  layer?: string | null
  name: string
  note?: string
  pos: PlaceItemPos
  fix?: { lat: number; lon: number; accuracyM: number } | null
  day?: string
  createdDay?: string
  decidedDay?: string | null
  final?: { layer: string; name: string; pos: PlaceItemPos } | null
  /** E40 from 0.6.1: the version of the rules for places it was sent under (review 4, P4). */
  agreement?: { version: number } | null
}
/** E39's answer, 201 (made) or 200 (the same id and content again). */
export interface ProposePlaceResponse {
  place: MyPlaceItem
}
/** E40: newest first; the cursor of the next page, null at the end. */
export interface MyPlaceListResponse {
  places: MyPlaceItem[]
  next: string | null
}
