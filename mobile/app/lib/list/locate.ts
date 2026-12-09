// The Locate button's six states and what a tap does in each (ux.md S-04). Pure: the page gives it the location
// store's state and does what it answers.
// text-keys: locate.show locate.follow locate.stop locate.finding
import type { PositionPermission } from '@rocks/core/ports'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'

export type LocateState = 'unasked' | 'waiting' | 'idle' | 'following' | 'denied' | 'off'

/** The part of the location store's state this reads. */
export interface LocateInput {
  permission: PositionPermission
  status: 'idle' | 'waiting' | 'still-looking' | 'fixed' | 'lost' | 'denied' | 'approximate' | 'off'
  fix: { accuracyM: number } | null
  follow: boolean
}

export function locateState(i: LocateInput): LocateState {
  if (i.follow && i.fix !== null) return 'following'
  if (i.status === 'denied' || i.permission === 'denied') return 'denied'
  if (i.status === 'off') return 'off'
  if (i.fix !== null) return 'idle'
  if (i.status === 'waiting' || i.status === 'still-looking') return 'waiting'
  return 'unasked'
}

const NAME: Readonly<Record<LocateState, TextKey>> = {
  unasked: 'locate.show',
  waiting: 'locate.finding',
  idle: 'locate.follow',
  following: 'locate.stop',
  denied: 'locate.show',
  off: 'locate.show',
}

/** The accessible name, which changes with the state. */
export function locateName(s: LocateState): string {
  return t(NAME[s])
}

export type LocateAction = 'explain' | 'denied-dialog' | 'off-note' | 'follow' | 'stop' | 'none'

/** What a tap does (ux.md S-04 table). */
export function locateTap(s: LocateState): LocateAction {
  switch (s) {
    case 'unasked': return 'explain'
    case 'waiting': return 'none'
    case 'idle': return 'follow'
    case 'following': return 'stop'
    case 'denied': return 'denied-dialog'
    case 'off': return 'off-note'
  }
}

/** The chip over the button while following: "GPS ±12 m", or that the position is lost. Empty when not following. */
export function locateChip(i: LocateInput): string {
  if (!i.follow) return ''
  if (i.status === 'lost') return t('loc.lost')
  return i.fix === null ? '' : t('loc.accuracy', { n: fmtNumber(Math.round(i.fix.accuracyM)) })
}
