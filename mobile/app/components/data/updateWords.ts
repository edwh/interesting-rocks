// The words of "Places on this phone" (ux.md S-19) for each state of the update machine (data.md D-DATA-25) and for
// what it last ended in, the failure words for every failure code (ux.md: the InstallErrorCode mapping), and the
// notice after a switch. Pure, so the page and the snackbars say the same thing and a test covers every state.
// text-keys: data.failed_
import { fmtDate, fmtNumber } from '@rocks/core/format'
import { t, tn } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import type { FailureCode, UpdateResult, UpdaterState } from '@rocks/core/data'
import { progressFraction } from '~/lib/data/dataService'
import type { UpdateNotice } from '~/lib/data/dataService'

const FAILED: Record<FailureCode, TextKey> = {
  offline: 'data.failed_offline',
  timeout: 'data.failed_timeout',
  http: 'data.failed_http',
  size: 'data.failed_size',
  'hash-gzip': 'data.failed_hash',
  'hash-raw': 'data.failed_hash',
  'no-space': 'data.failed_no_space',
  'db-invalid': 'data.failed_invalid',
  'points-invalid': 'data.failed_invalid',
  cancelled: 'data.failed_cancelled',
  io: 'data.failed_io',
  // not install errors: the manifest could not be read, the lists could not be moved across (the new places were not
  // used), the new places failed their checks after the switch (the old ones were put back)
  'check-failed': 'data.failed_check',
  reconcile: 'data.failed_io',
  'self-check': 'data.failed_invalid',
}

export function failureKey(code: FailureCode): TextKey {
  return FAILED[code]
}

/** A size for people: megabytes with one decimal under 100 MB ("12.5 MB", "31 MB"), whole above. */
export function fmtMegabytes(bytes: number): string {
  const mb = Math.max(0.1, bytes / 1_000_000)
  if (mb >= 100) return `${fmtNumber(Math.round(mb))} MB`
  const tenth = Math.round(mb * 10) / 10
  return `${Number.isInteger(tenth) ? fmtNumber(tenth) : fmtNumber(tenth, 1)} MB`
}

/** What the page says under "Check for updates". `busy` carries the bar's percentage when there is one. */
export type DataLine =
  | { kind: 'none' }
  | { kind: 'busy'; text: string; pct: number | null }
  | { kind: 'offer'; text: string }
  | { kind: 'info'; text: string }
  | { kind: 'failed'; text: string }

export interface LineContext {
  /** The places now on the phone, for "Places updated". */
  count: number
  dataDate: string
}

function fromResult(r: UpdateResult | null, ctx: LineContext): DataLine {
  if (r === null) return { kind: 'none' }
  switch (r.kind) {
    case 'offline':
      return { kind: 'info', text: t('data.offline') }
    case 'NoSource':
      return { kind: 'info', text: t('data.no_source') }
    case 'UpToDate':
      return { kind: 'info', text: t('data.latest') }
    case 'Incompatible':
      return { kind: 'info', text: t('data.incompatible') }
    case 'Failed':
      return { kind: 'failed', text: t(failureKey(r.code)) }
    case 'updated':
      return { kind: 'info', text: t('data.done', { n: fmtNumber(ctx.count), date: fmtDate(ctx.dataDate, 'long') }) }
  }
}

export function dataLine(s: UpdaterState, last: UpdateResult | null, ctx: LineContext): DataLine {
  switch (s.kind) {
    case 'Idle':
      return fromResult(last, ctx)
    case 'NoSource':
      return { kind: 'info', text: t('data.no_source') }
    case 'Checking':
      return { kind: 'busy', text: t('data.checking'), pct: null }
    case 'UpToDate':
      return { kind: 'info', text: t('data.latest') }
    case 'Incompatible':
      return { kind: 'info', text: t('data.incompatible') }
    case 'Available':
      return { kind: 'offer', text: t('data.available', { size: fmtMegabytes(s.downloadBytes) }) }
    case 'Staging': {
      const p = s.progress
      const pct = p === null ? 0 : Math.floor(progressFraction(p) * 100)
      if (p === null || p.phase === 'download') return { kind: 'busy', text: t('data.downloading', { pct }), pct }
      const key: TextKey = p.phase === 'verify' ? 'data.verifying' : p.phase === 'unpack' ? 'data.unpacking' : 'data.checking_files'
      return { kind: 'busy', text: t(key), pct }
    }
    case 'Reconciling':
      return { kind: 'busy', text: t('data.reconciling'), pct: 100 }
    case 'Switching':
    case 'Cleaning':
      return { kind: 'busy', text: t('data.switching'), pct: 100 }
    case 'Failed':
      return { kind: 'failed', text: t(failureKey(s.code)) }
  }
}

/** The snackbars after a switch, in order: the new places, the saved places that left the map, the new layers. */
export function noticeTexts(n: UpdateNotice): string[] {
  const out = [t('data.done', { n: fmtNumber(n.places), date: fmtDate(n.dataDate, 'long') })]
  if (n.gone > 0) out.push(tn('data.removed', n.gone, { n: n.gone }))
  if (n.newLayers.length > 0) out.push(t('data.new_layers', { names: n.newLayers.join(', ') }))
  return out
}
