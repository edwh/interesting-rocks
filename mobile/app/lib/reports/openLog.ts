// How a screen opens Log a visit (ux.md S-12, LAYER.LOG) and how Back asks before an unsent draft is left. The layer itself
// knows whether anything is entered; it registers that here while it is open, so the layer stack's guard (asked by the
// Back button, outside the component) can ask the same question the layer's own Close does.
import { LAYER } from '@rocks/core/nav'
import type { ReportPlace } from '@rocks/core/api'
import { discardGuard, type DialogAnswer, type OpenOptions } from '~/stores/ui'

/** What the layer needs of the place: the report's snapshot and whether the map's position is approximate. */
export interface LogPlace extends ReportPlace {
  approx: boolean
}

export interface LogGuard {
  /** Anything entered that has not been sent. */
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

/** Opens Log a visit for a place. `place` is given by a screen that has it (the card); without it the layer reads it. */
export function openLogVisit(ui: Opener, o: { placeId: string; place?: LogPlace; origin?: 'sheet' | 'notification' }): void {
  const id = o.placeId
  ui.openLayer(LAYER.LOG, {
    key: id,
    props: { placeId: id, place: o.place, origin: o.origin ?? 'sheet' },
    guard: () => (guards.get(id)?.entered() === true ? 'confirm' : 'ok'),
    guardSpec: discardGuard((a) => guards.get(id)?.answer(a)),
  })
}
