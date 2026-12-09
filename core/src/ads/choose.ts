// Choosing what the slot shows (REQ-18, decisions.md I-21). Only the clock takes part: nothing about the person, their
// position or the place they are looking at. Among the advertisements whose days include today (the phone's local day),
// each has an equal turn of ROTATE_MS in the order of the list.
import { localDay } from '../places/dates'
import { PLACEHOLDER } from './types'
import type { Ad, SlotFill } from './types'

/** How long one advertisement stays before the next has its turn. */
export const ROTATE_MS = 60_000

/** The advertisements whose days include `day` (YYYY-MM-DD): `from` and `until` are both inclusive and optional. */
export function adsForDay(ads: readonly Ad[], day: string): Ad[] {
  return ads.filter((a) => (a.from === undefined || a.from <= day) && (a.until === undefined || day <= a.until))
}

/** The advertisement whose turn it is at `nowMs`, or null when none is for today. */
export function chooseAd(ads: readonly Ad[], nowMs: number, offsetMinutes: number): Ad | null {
  const live = adsForDay(ads, localDay(nowMs, offsetMinutes))
  if (live.length === 0) return null
  const turn = Math.floor(nowMs / ROTATE_MS)
  return live[((turn % live.length) + live.length) % live.length] as Ad
}

/** What the slot is choosing for. */
export interface SlotInput {
  /** The phone has a connection (offline, the slot shows the placeholder: an advertisement could not be opened). */
  online: boolean
  /** The kept list, or null when there is none or no data address is set. */
  list: readonly Ad[] | null
  nowMs: number
  offsetMinutes: number
  /** The network's banner is on the screen over the slot (decision I-38); absent or false: it is not. */
  networkShown?: boolean
}

/** One source of things to show. The first source that offers something fills the slot. */
export type SlotSource = (i: SlotInput) => SlotFill | null

/** The owner's own list (I-21 item 2). */
export const listSource: SlotSource = (i) => {
  const ad = chooseAd(i.list ?? [], i.nowMs, i.offsetMinutes)
  return ad === null ? null : { kind: 'ad', source: 'list', ad }
}

/** The network's banner (I-21 item 1, decision I-38): first, whenever it is on the screen. */
export const networkSource: SlotSource = (i) => (i.networkShown === true ? NETWORK : null)
const NETWORK: SlotFill = Object.freeze({ kind: 'network' }) as SlotFill

/**
 * What the slot shows. Sources are asked in order (the network's banner, then the owner's list); with no connection,
 * or when none offers anything, the placeholder (I-21 item 3).
 */
export function chooseFill(i: SlotInput, sources: readonly SlotSource[] = [networkSource, listSource]): SlotFill {
  if (!i.online) return PLACEHOLDER
  for (const s of sources) {
    const f = s(i)
    if (f !== null) return f
  }
  return PLACEHOLDER
}

/** True when two fills show the same thing (the store keeps its value when nothing changed). */
export function sameFill(a: SlotFill, b: SlotFill): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'ad' && b.kind === 'ad') return a.ad === b.ad || JSON.stringify(a.ad) === JSON.stringify(b.ad)
  return true
}
