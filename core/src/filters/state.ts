import { ACCESS_KEYS, type AccessKey } from '../places/access'
import { DEFAULT_STEP_INDEX, clampStepIndex } from './near'

export const FILTERS_VERSION = 1

/** The "Places near" setting. `placeId` names a place (its position is looked up each time, BUG-004); `ll` is a
 * searched town or postcode, which has no id. "me" is never stored (WEB-046). */
export interface NearSetting {
  mode: 'off' | 'me' | 'place'
  placeId?: string
  placeLabel?: string
  ll?: [number, number]
  stepIndex: number
}

/** The stored filter shape, `ir.filters.v1` (architecture.md section 4). Text search is not part of it. */
export interface Filters {
  v: 1
  /** Only layers the person changed. A layer not here takes the manifest's `defaultOn` (D-ARCH-16, D-UX-22). */
  layerOverrides: Record<string, boolean>
  highlightsOnly: boolean
  hideVisited: boolean
  /** Never remembered: it is a view of the wishlist, not a setting (WEB-023). */
  wantedOnly: boolean
  /** The same for the visited list: only the places marked visited. At most one of the two is on (decision I-85). */
  visitedOnly: boolean
  /** A value in the list is shown. One meaning everywhere (BUG-018). */
  accessShown: AccessKey[]
  near: NearSetting
}

export function defaultFilters(): Filters {
  return {
    v: 1,
    layerOverrides: {},
    highlightsOnly: true,
    hideVisited: false,
    wantedOnly: false,
    visitedOnly: false,
    accessShown: [...ACCESS_KEYS],
    near: { mode: 'off', stepIndex: DEFAULT_STEP_INDEX },
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function readNear(raw: unknown): NearSetting {
  const o = isRecord(raw) ? raw : {}
  const stepIndex = clampStepIndex(o.stepIndex)
  if (o.mode !== 'place') return { mode: 'off', stepIndex }
  const label = typeof o.placeLabel === 'string' ? o.placeLabel : undefined
  const id = typeof o.placeId === 'string' && o.placeId !== '' ? o.placeId : undefined
  const ll = o.ll
  const validLl =
    Array.isArray(ll) && ll.length === 2 && typeof ll[0] === 'number' && typeof ll[1] === 'number' &&
    Number.isFinite(ll[0]) && Number.isFinite(ll[1]) && Math.abs(ll[0]) <= 90 && Math.abs(ll[1]) <= 180
  if (id === undefined && !validLl) return { mode: 'off', stepIndex }
  const near: NearSetting = { mode: 'place', stepIndex }
  if (id !== undefined) near.placeId = id
  if (label !== undefined) near.placeLabel = label
  if (validLl) near.ll = [ll[0] as number, ll[1] as number]
  return near
}

/**
 * Filters from whatever was stored. Defaults are applied here, at read time, and never saved, so a layer or a
 * setting added later takes its own default. Unknown keys are dropped (BUG-015); unknown layer keys are kept
 * because a later manifest may bring the layer back.
 */
export function readFilters(raw: unknown): Filters {
  const o = isRecord(raw) ? raw : {}
  const overrides: Record<string, boolean> = {}
  if (isRecord(o.layerOverrides)) {
    for (const [k, v] of Object.entries(o.layerOverrides)) if (typeof v === 'boolean') overrides[k] = v
  }
  let accessShown = [...ACCESS_KEYS]
  if (Array.isArray(o.accessShown)) {
    const known = ACCESS_KEYS.filter((k) => (o.accessShown as unknown[]).includes(k))
    if (known.length > 0 || o.accessShown.length === 0) accessShown = known
  }
  return {
    v: 1,
    layerOverrides: overrides,
    highlightsOnly: o.highlightsOnly !== false,
    hideVisited: o.hideVisited === true,
    wantedOnly: false,
    visitedOnly: false,
    accessShown,
    near: readNear(o.near),
  }
}

/** What is written to storage: never want-to-visit-only or visited-only, never "my location" (its step is kept). */
export function forStorage(f: Filters): Filters {
  return {
    ...f,
    wantedOnly: false,
    visitedOnly: false,
    layerOverrides: { ...f.layerOverrides },
    accessShown: [...f.accessShown],
    near: f.near.mode === 'me' ? { mode: 'off', stepIndex: f.near.stepIndex } : { ...f.near },
  }
}

/** The number on the Filters button: highlights, hide visited, visited only, want to visit only and each unticked access value (WEB-020). */
export function filterBadge(f: Filters): number {
  const unticked = ACCESS_KEYS.filter((k) => !f.accessShown.includes(k)).length
  return (f.highlightsOnly ? 1 : 0) + (f.hideVisited ? 1 : 0) + (f.wantedOnly ? 1 : 0) + (f.visitedOnly ? 1 : 0) + unticked
}

/** "Back to the usual filters": layers and the start point are not touched. */
export function resetFilters(f: Filters): Filters {
  const d = defaultFilters()
  return { ...d, layerOverrides: f.layerOverrides, near: f.near }
}
