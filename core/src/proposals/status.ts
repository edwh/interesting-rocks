// What a person is told about a place they added (new-places.md sections 2.6, 2.9 and 3.4; ux.md S-08 place_mine.*,
// CU-PLACE-04): one state word for every local state of my_places and every state the server reports, the line that explains
// a wait or a failure, and the line saying what the owner changed on accepting it. Pure; the screens render it.

import { reasonWords } from '../reports/display'
import { parseLastError } from '../reports/outbox'
import { hasText, t, type TextKey, type TextParams } from '../text/text'
import type { MyPlaceRow } from '../ports/storage'

/** The states of a row in my_places (new-places.md 3.1). */
export const PLACE_LOCAL_STATES = ['queued', 'sending', 'sent', 'failed', 'removing'] as const
/** The states of a proposal on the server (new-places.md 4.3), as E40 reports them. */
export const PLACE_SERVER_STATES = ['pending', 'shown', 'accepted', 'rejected', 'expired', 'taken_down'] as const
/** The reasons a reviewer chooses from (E43), each with its words place_mine.reason.<code>. */
export const PLACE_REASONS = ['exists', 'unconfirmed', 'no_layer', 'private', 'outside', 'copied', 'rules'] as const

export type PlaceShown = 'waiting' | 'sending' | 'failed' | 'pending' | 'shown' | 'accepted' | 'rejected' | 'expired' | 'taken_down' | 'on_map'

export interface PlaceWords {
  key: TextKey
  params: TextParams
}
export interface PlaceStatusView {
  shown: PlaceShown
  /** The state line (place_mine.state.*), with the reason where it has one. */
  word: PlaceWords
  /** Why it waits or why it failed, where there is more to say. */
  explain: PlaceWords | null
  /** place_mine.changed, for an accepted place the owner changed. */
  changed: PlaceWords | null
  /** The failed row's action besides Remove: `send_again` (through the agreement) when the rules for places changed. */
  action: 'send_again' | null
  /** The square pin is drawn: not while the public data holds the place (no duplicate pin, ever: section 3.4). */
  square: boolean
  /** The pin's look (section 2.6): dashed ring while it waits, plain once accepted, faded once refused, expired or taken off. */
  look: 'waiting' | 'accepted' | 'faded'
}

export type PlaceStatusRow = Pick<
  MyPlaceRow,
  'state' | 'serverState' | 'reason' | 'lastError' | 'onMap' | 'name' | 'layer' | 'lat5' | 'lon5' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5'
>

const words = (key: TextKey, params: TextParams = {}): PlaceWords => ({ key, params })

/** The words of a reviewer's reason; an unknown one reads as "it breaks the rules for places". */
export function placeReasonWords(reason: string | null): string {
  const key = `place_mine.reason.${reason ?? ''}`
  return t((hasText(key) ? key : 'place_mine.reason.rules') as TextKey)
}

/** What the map, the list and the card draw: the final values when the owner accepted it, else the ones sent. */
export function shownPlace(row: Pick<MyPlaceRow, 'name' | 'layer' | 'lat5' | 'lon5' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5'>): {
  name: string
  layer: string | null
  lat5: number
  lon5: number
} {
  const moved = row.finalLat5 !== null && row.finalLon5 !== null
  return {
    name: row.finalName ?? row.name,
    layer: row.finalLayer ?? row.layer,
    lat5: moved ? (row.finalLat5 as number) : row.lat5,
    lon5: moved ? (row.finalLon5 as number) : row.lon5,
  }
}

/**
 * place_mine.changed listing what the owner changed on accepting (the name, the layer, the position), joined by
 * place_mine.and for two and place_mine.list for three; null when nothing changed or nothing final is known.
 */
export function changedLine(row: Pick<MyPlaceRow, 'name' | 'layer' | 'lat5' | 'lon5' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5'>): PlaceWords | null {
  const parts: string[] = []
  if (row.finalName !== null && row.finalName !== row.name) parts.push(t('place_mine.changed_name'))
  if (row.finalLayer !== null && row.finalLayer !== row.layer) parts.push(t('place_mine.changed_layer'))
  if (row.finalLat5 !== null && row.finalLon5 !== null && (row.finalLat5 !== row.lat5 || row.finalLon5 !== row.lon5)) parts.push(t('place_mine.changed_pos'))
  if (parts.length === 0) return null
  let what: string
  if (parts.length === 1) what = parts[0]!
  else if (parts.length === 2) what = t('place_mine.and', { first: parts[0]!, second: parts[1]! })
  else what = t('place_mine.list', { items: parts.slice(0, -1).join(', '), last: parts.at(-1)! })
  return words('place_mine.changed', { what })
}

/** Why a queued place still waits: the day's ten, or twenty waiting to be checked; otherwise it goes when online. */
function waitingExplain(lastError: string | null): PlaceWords | null {
  const e = parseLastError(lastError)
  if (e?.code === 'rate_limited') return words('propose.limit.day')
  if (e?.code === 'place_limit' && e.reason === 'pending') return words('propose.limit.pending')
  return null
}

/** Why a place could not be sent. */
function failedExplain(lastError: string | null): { explain: PlaceWords | null; action: 'send_again' | null } {
  const e = parseLastError(lastError)
  if (e === null) return { explain: null, action: null }
  if (e.code === 'agreement_outdated') return { explain: words('place_agree.changed'), action: 'send_again' }
  if (e.code === 'place_limit') return { explain: words('propose.limit.total'), action: null }
  if (e.code === 'place_exists') return { explain: words('propose.err.exists'), action: null }
  return { explain: words('propose.err.invalid', { reason: reasonWords(e.reason) }), action: null }
}

/** The status of one own place, or null for one being removed (it has left the person's map and lists already). */
export function placeStatus(row: PlaceStatusRow): PlaceStatusView | null {
  const base = { changed: null, action: null, square: row.onMap !== 1 } as const
  if (row.onMap === 1 && row.state !== 'removing') {
    // the public data holds it: the ordinary pin and the public card, whatever the server last said (section 3.4)
    return { ...base, shown: 'on_map', word: words('place_mine.state.on_map'), explain: null, changed: changedLine(row), look: 'accepted' }
  }
  switch (row.state) {
    case 'queued':
      return { ...base, shown: 'waiting', word: words('place_mine.state.waiting'), explain: waitingExplain(row.lastError), look: 'waiting' }
    case 'sending':
      return { ...base, shown: 'sending', word: words('place_mine.state.sending'), explain: null, look: 'waiting' }
    case 'failed': {
      const f = failedExplain(row.lastError)
      return { ...base, shown: 'failed', word: words('place_mine.state.failed'), explain: f.explain, action: f.action, look: 'faded' }
    }
    case 'removing':
      return null
    default:
      break
  }
  switch (row.serverState) {
    // waiting to be checked, but going on the map with the next update (decision I-92)
    case 'shown':
      return { ...base, shown: 'shown', word: words('place_mine.state.shown'), explain: null, look: 'waiting' }
    case 'accepted':
      return { ...base, shown: 'accepted', word: words('place_mine.state.accepted'), explain: null, changed: changedLine(row), look: 'accepted' }
    case 'rejected':
      return { ...base, shown: 'rejected', word: words('place_mine.state.rejected', { reason: placeReasonWords(row.reason) }), explain: null, look: 'faded' }
    case 'expired':
      return { ...base, shown: 'expired', word: words('place_mine.state.expired'), explain: null, look: 'faded' }
    case 'taken_down':
      return { ...base, shown: 'taken_down', word: words('place_mine.state.taken_down', { reason: placeReasonWords(row.reason) }), explain: null, look: 'faded' }
    default:
      // sent, and the server's word not yet known (or pending): waiting to be checked
      return { ...base, shown: 'pending', word: words('place_mine.state.pending'), explain: null, look: 'waiting' }
  }
}

/** Which body Remove asks with (place_mine.remove_*): not sent yet, sent and not accepted, or accepted. */
export function removeBody(row: Pick<MyPlaceRow, 'state' | 'serverState' | 'onMap'>): TextKey {
  if (row.onMap === 1 || row.serverState === 'accepted') return 'place_mine.remove_accepted'
  if (row.state === 'sent' || row.state === 'sending') return 'place_mine.remove_sent'
  return 'place_mine.remove_unsent'
}
