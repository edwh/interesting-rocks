// The words of the "Places on this phone" page (ux.md S-19) for the state of a check for new places, and the
// failure words for each InstallErrorCode (data.md). This milestone shows the status line and "Check for updates";
// downloading, the auto-download choice and the places that left the map come with updates over the network.
// text-keys: data.failed_
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import type { InstallErrorCode } from '@rocks/core/ports'

export type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; bytes: number }
  | { kind: 'no_source' }
  | { kind: 'offline' }
  | { kind: 'incompatible' }
  | { kind: 'failed'; code: InstallErrorCode | 'check' }

const FAILED: Record<InstallErrorCode | 'check', TextKey> = {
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
  check: 'data.failed_check',
}

export function failureKey(code: InstallErrorCode | 'check'): TextKey {
  return FAILED[code]
}

/** A size for people: whole megabytes, at least 1. The unit is written as the website writes it. */
export function fmtSize(bytes: number): string {
  return `${fmtNumber(Math.max(1, Math.round(bytes / 1_000_000)))} MB`
}

/** The line under "Check for updates", or null when there is nothing to say. */
export function checkLine(s: CheckState): string | null {
  switch (s.kind) {
    case 'idle':
      return null
    case 'checking':
      return t('data.checking')
    case 'latest':
      return t('data.latest')
    case 'available':
      return t('data.available', { size: fmtSize(s.bytes) })
    case 'no_source':
      return t('data.no_source')
    case 'offline':
      return t('data.offline')
    case 'incompatible':
      return t('data.incompatible')
    case 'failed':
      return t(failureKey(s.code))
  }
}
