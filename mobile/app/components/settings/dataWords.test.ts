import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { InstallErrorCode } from '@rocks/core/ports'
import { checkLine, failureKey, fmtSize } from './dataWords'

describe('data page words', () => {
  it('AU-DATAW-01 every InstallErrorCode maps to one of the failed_ words, and a failed check to failed_check [REQ-05]', () => {
    const table: Record<InstallErrorCode | 'check', string> = {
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
    for (const [code, key] of Object.entries(table)) expect(failureKey(code as InstallErrorCode | 'check')).toBe(key)
  })

  it('AU-DATAW-02 each state of the check has its line; idle has none [REQ-05]', () => {
    expect(checkLine({ kind: 'idle' })).toBeNull()
    expect(checkLine({ kind: 'checking' })).toBe(t('data.checking'))
    expect(checkLine({ kind: 'latest' })).toBe(t('data.latest'))
    expect(checkLine({ kind: 'no_source' })).toBe(t('data.no_source'))
    expect(checkLine({ kind: 'offline' })).toBe(t('data.offline'))
    expect(checkLine({ kind: 'incompatible' })).toBe(t('data.incompatible'))
    expect(checkLine({ kind: 'available', bytes: 31_400_000 })).toBe(t('data.available', { size: '31 MB' }))
    expect(checkLine({ kind: 'failed', code: 'hash-raw' })).toBe(t('data.failed_hash'))
    expect(checkLine({ kind: 'failed', code: 'check' })).toBe(t('data.failed_check'))
  })

  it('AU-DATAW-03 sizes are whole megabytes, never below one [REQ-05]', () => {
    expect(fmtSize(31_400_000)).toBe('31 MB')
    expect(fmtSize(1_250_000_000)).toBe('1,250 MB')
    expect(fmtSize(12_000)).toBe('1 MB')
  })
})
