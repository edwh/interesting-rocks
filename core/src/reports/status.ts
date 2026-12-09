// The public community status of a place (api.md 9): reading the record the server sends, and the rules for its wording
// on the place card (ux.md S-08 "Recent visits"). Pure: no clock, no network. The record holds counts and days only, never a
// name, an email or a time of day (D-API-32), and reading it keeps it that way: unknown keys are dropped, and a part that does
// not fit the shape is dropped on its own, never the whole record, because a newer server may send more than this app knows.

import type { CommunityStatus, Condition, Need, ReportAccess } from '../api/types'
import { fmtDate } from '../format/format'
import { t, tn, type TextKey } from '../text/text'
import { dayNumber, localDay } from './days'

const CONDITIONS: readonly Condition[] = ['good', 'fair', 'poor', 'very_poor', 'cant_tell']
/** The fixed order of the "needs" and "access" lists: ties in the counts are put in this order. */
export const NEED_ORDER: readonly Need[] = ['repair', 'clean', 'vegetation', 'safety', 'path', 'signage', 'other']
export const ACCESS_ORDER: readonly ReportAccess[] = ['open', 'limited', 'restricted']

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 1e9
const isDay = (v: unknown): v is string => typeof v === 'string' && dayNumber(v) !== null

function countAndDay(v: unknown): { n: number; last: string } | undefined {
  if (!isObject(v) || !isCount(v.n) || !isDay(v.last)) return undefined
  return { n: v.n, last: v.last }
}

function tally<K extends string>(v: unknown, keys: readonly K[]): Partial<Record<K, number>> | undefined {
  if (!isObject(v)) return undefined
  const out: Partial<Record<K, number>> = {}
  for (const k of keys) if (isCount(v[k])) out[k] = v[k]
  return Object.keys(out).length > 0 ? out : undefined
}

/** One record as api.md section 9 describes it, or null when it is not a record of a place. */
export function parseStatus(raw: unknown): CommunityStatus | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || raw.id === '') return null
  const out: CommunityStatus = { id: raw.id }
  const found = countAndDay(raw.found)
  if (found) out.found = found
  const notFound = countAndDay(raw.notFound)
  if (notFound) out.notFound = notFound
  const c = raw.condition
  if (isObject(c) && CONDITIONS.includes(c.value as Condition) && isCount(c.n) && isCount(c.of) && c.of >= c.n) {
    out.condition = { value: c.value as Condition, n: c.n, of: c.of }
  }
  const needs = tally(raw.needs, NEED_ORDER)
  if (needs) out.needs = needs
  const access = tally(raw.access, ACCESS_ORDER)
  if (access) out.access = access
  if (raw.mayBeGone === true) out.mayBeGone = true
  if (isDay(raw.day)) out.day = raw.day
  return out
}

/** An item of the changes feed (api.md 9.2): a record, or `{ id, removed: true }` for a place that lost its last report. */
export function parseChangeItem(raw: unknown): CommunityStatus | { id: string; removed: true } | null {
  if (isObject(raw) && raw.removed === true) return typeof raw.id === 'string' && raw.id !== '' ? { id: raw.id, removed: true } : null
  return parseStatus(raw)
}

/** A body kept in the community_status cache, or null when it cannot be read. */
export function parseStatusBody(text: string): CommunityStatus | null {
  try {
    return parseStatus(JSON.parse(text))
  } catch {
    return null
  }
}

/** True when the record says something a person can be told. */
export function hasStatus(s: CommunityStatus): boolean {
  return s.found !== undefined || s.notFound !== undefined || s.condition !== undefined || s.needs !== undefined || s.access !== undefined || s.mayBeGone === true
}

function listOf<K extends string>(counts: Partial<Record<K, number>>, order: readonly K[], word: (k: K, n: number) => string): string {
  return order
    .filter((k) => counts[k] !== undefined)
    .map((k, i) => ({ k, n: counts[k] as number, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => word(x.k, x.n))
    .join(', ')
}

const date = (day: string): string => fmtDate(day, 'short')

/**
 * The paragraphs of "Recent visits" for one record, in the order of ux.md S-08: the find with the misses since (one
 * paragraph), the condition, what needs attention, access, and "may be gone". Empty when the record says nothing.
 */
export function communityLines(s: CommunityStatus): string[] {
  const lines: string[] = []
  const { found, notFound } = s
  if (found) {
    const first = found.n === 1 ? t('card.community.found_on', { date: date(found.last) }) : t('card.community.found_many', { Count: found.n, date: date(found.last) })
    const since = notFound ? ' ' + tn('card.community.since', notFound.n, { Count: notFound.n }) : ''
    lines.push(first + since)
  } else if (notFound) {
    lines.push(tn('card.community.lost', notFound.n, { Count: notFound.n, date: date(notFound.last) }))
  }
  if (s.condition) {
    lines.push(tn('card.community.condition', s.condition.of, { label: t(`log.cond.${s.condition.value}` as TextKey), of: s.condition.of }))
  }
  if (s.needs) {
    const list = listOf(s.needs, NEED_ORDER, (k, n) => t(`card.community.need.${k}` as TextKey, { n }))
    if (list) lines.push(t('card.community.needs', { list }))
  }
  if (s.access) {
    const list = listOf(s.access, ACCESS_ORDER, (k, n) => t(`card.community.acc.${k}` as TextKey, { n }))
    if (list) lines.push(t('card.community.access', { list }))
  }
  if (s.mayBeGone === true) lines.push(t('card.community.may_be_gone'))
  return lines
}

/** What the card draws for the community status. */
export type CommunityView =
  | { kind: 'lines'; lines: string[]; checked: string | null }
  | { kind: 'none'; checked: string | null }
  /** No cached answer and no connection. */
  | { kind: 'offline' }
  /** No cached answer yet, but a connection: the card is asking. */
  | { kind: 'unknown' }

export interface CachedStatus {
  /** null: the server has no record for the place (nobody has logged it). */
  status: CommunityStatus | null
  fetchedAt: number
}

const DAY_MS = 86400000

/**
 * The line shown depends on the cache and the connection: from the cache with its date; "Last checked" when it is
 * more than a day old or the phone is offline; with no cache and no connection only the offline line (ux.md S-08).
 */
export function communityView(cached: CachedStatus | null, o: { nowMs: number; online: boolean; offsetMinutes: number }): CommunityView {
  if (cached === null) return o.online ? { kind: 'unknown' } : { kind: 'offline' }
  const stale = !o.online || o.nowMs - cached.fetchedAt > DAY_MS
  const checked = stale ? t('card.community.checked', { date: date(localDay(cached.fetchedAt, o.offsetMinutes)) }) : null
  if (cached.status === null || !hasStatus(cached.status)) return { kind: 'none', checked }
  return { kind: 'lines', lines: communityLines(cached.status), checked }
}
