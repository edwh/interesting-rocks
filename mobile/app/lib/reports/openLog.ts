// How a screen opens Log a visit (ux.md S-12, LAYER.LOG) and how Back asks before an unsent draft is left. The layer itself
// knows whether anything is entered; it registers that here while it is open, so the layer stack's guard (asked by the
// Back button, outside the component) can ask the same question the layer's own Close does.
import { LAYER } from '@rocks/core/nav'
import type { ReportPlace } from '@rocks/core/api'
import { t } from '@rocks/core/text'
import { discardCommentSpec } from '~/lib/comments/addComment'
import { discardGuard, type DialogAnswer, type DialogSpec, type OpenOptions } from '~/stores/ui'

/** What the layer needs of the place: the report's snapshot and whether the map's position is approximate. */
export interface LogPlace extends ReportPlace {
  approx: boolean
}

export interface LogGuard {
  /** Anything entered that leaving would lose: a report not sent, or in the visit flow a comment not saved. */
  entered(): boolean
  /** The answer to "Keep this report for later?": confirm keeps it, third throws it away. */
  answer(a: DialogAnswer): void
}

const guards = new Map<string, LogGuard>()

/** The open layer for a place says how to answer Back. Returns the function that takes it away again. */
export function registerLogGuard(placeId: string, g: LogGuard): () => void {
  guards.set(placeId, g)
  return () => {
    if (guards.get(placeId) === g) guards.delete(placeId)
  }
}

interface Opener {
  openLayer(kind: string, o?: OpenOptions): void
}

/** The account side as opening Log a visit needs it (decision I-25). */
export interface LogGate {
  canWrite: { readonly value: boolean }
  requireSignIn(reason: 'report'): Promise<boolean>
}

/** "Leave without saving?", asked when "Edit my visit" is left with something changed. Its confirm leaves. */
export function leaveEditSpec(): DialogSpec {
  return {
    title: t('visit.edit.leave_title'),
    body: t('visit.edit.leave_body'),
    confirmLabel: t('visit.edit.leave_drop'),
    cancelLabel: t('visit.edit.leave_back'),
    destructive: true,
  }
}

/**
 * Opens Log a visit for a place. `flow: 'visit'` is the steps after "Mark as visited" (decision I-70): photos and a comment,
 * then more info, each with Skip; the report it ends with is sent however it is left, so every visit reaches the server.
 * `flow: 'edit'` is "Edit my visit" on a place already visited (S-12b): everything on one page, saved with one button.
 * Without it, the whole form with its "What happened?" question. `place` is given by a screen that has it (the card); without it the layer reads it.
 * Signed out, it asks for sign-in before the sheet opens (I-25), so no draft is ever kept for a signed-out person; it
 * opens once they are back signed in, and not at all when they come back without. True when it opened.
 */
export async function openLogVisit(
  ui: Opener,
  o: { placeId: string; place?: LogPlace; origin?: 'sheet' | 'notification'; flow?: 'visit' | 'edit' },
  gate: LogGate,
): Promise<boolean> {
  if (!gate.canWrite.value && !((await gate.requireSignIn('report')) && gate.canWrite.value)) return false
  const id = o.placeId
  ui.openLayer(LAYER.LOG, {
    key: id,
    props: { placeId: id, place: o.place, origin: o.origin ?? 'sheet', flow: o.flow ?? 'report' },
    guard: () => (guards.get(id)?.entered() === true ? 'confirm' : 'ok'),
    guardSpec:
      o.flow === 'visit' ? { dialog: discardCommentSpec() }
      : o.flow === 'edit' ? { dialog: leaveEditSpec(), onAnswer: (a) => guards.get(id)?.answer(a) }
      : discardGuard((a) => guards.get(id)?.answer(a)),
  })
  return true
}
