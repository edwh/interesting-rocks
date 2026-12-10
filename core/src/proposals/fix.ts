// Where the phone was when a place is added (new-places.md section 2 step 5, CU-PLACE-02). Only a place put by hand on the
// map carries the phone's own position, and then only when the person leaves the tick `propose.fix_send` on, by the rule of
// a report's fix (api.md 8.0.4, `reportFix`: no older than 120 s, 100 m or better, not a mock, position permission granted,
// the day seen being today). A place from "Use my position" sends none: its position is the fix. Nothing here logs a position.

import type { TextKey, TextParams } from '../text/text'
import { reportFix } from '../reports/draft'
import type { PresenceContext, PresenceFix } from '../reports/presence'
import type { PositionMethod } from '../api/types'
import type { ProposalFix } from './record'

export interface ProposalFixInput {
  method: PositionMethod
  /** The tick `propose.fix_send` (on by default; shared with the report's "Send my phone's position"). */
  send: boolean
  /** The latest fix when Send is pressed, or null. */
  fix: PresenceFix | null
  permission: PresenceContext['permission']
  /** The moment Send is pressed. */
  nowMs: number
  /** The day seen is the person's local today. */
  dayIsToday: boolean
}

/** The `fix` the record carries, or null. */
export function proposalFix(i: ProposalFixInput): ProposalFix | null {
  if (i.method !== 'map' || !i.send) return null
  return reportFix(i.fix, { nowMs: i.nowMs, dayIsToday: i.dayIsToday, permission: i.permission })
}

/**
 * The line under the tick (shown only for a place put by hand): with a fix that would go, `propose.fix_hint` with its
 * accuracy; with none, `propose.fix_none`. null for a place from the phone's position, where there is no tick. `fix` is
 * proposalFix's answer with the tick taken as on, so the line says what the tick would send.
 */
export function proposalFixLine(method: PositionMethod, fix: ProposalFix | null): { key: TextKey; params: TextParams } | null {
  if (method !== 'map') return null
  if (fix === null) return { key: 'propose.fix_none', params: {} }
  return { key: 'propose.fix_hint', params: { n: fix.accuracyM } }
}
