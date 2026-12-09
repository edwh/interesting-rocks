import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { FailureCode, UpdaterState } from '@rocks/core/data'
import type { InstallErrorCode, Manifest } from '@rocks/core/ports'
import { dataLine, failureKey, noticeTexts } from './updateWords'

const M = { dataVersion: '2026-12-08.0.aaaa', db: { gzipBytes: 9_000_000 }, points: { gzipBytes: 3_500_000 } } as unknown as Manifest
const ctx = { count: 119573, dataDate: '2026-12-06' }

describe('the words of the data page for the update machine', () => {
  it('CT-DUP-01 every InstallErrorCode, and the check, reconcile and self-check failures, map to one failed_ text [REQ-05]', () => {
    const codes: Record<FailureCode, string> = {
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
      'check-failed': 'data.failed_check',
      reconcile: 'data.failed_io',
      'self-check': 'data.failed_invalid',
    }
    for (const [code, key] of Object.entries(codes)) expect(failureKey(code as FailureCode)).toBe(key)
    const install: InstallErrorCode[] = ['offline', 'timeout', 'http', 'size', 'hash-gzip', 'hash-raw', 'no-space', 'db-invalid', 'points-invalid', 'cancelled', 'io']
    for (const c of install) expect(t(failureKey(c))).toMatch(/\S/)
  })

  it('CT-DUP-02 each state of the machine has its line: checking, the offer with its size, progress by phase, reconciling, switching [REQ-05]', () => {
    const line = (s: UpdaterState) => dataLine(s, null, ctx)
    expect(line({ kind: 'Idle' })).toEqual({ kind: 'none' })
    expect(line({ kind: 'Checking' })).toEqual({ kind: 'busy', text: t('data.checking'), pct: null })
    expect(line({ kind: 'Available', manifest: M, downloadBytes: 12_500_000 })).toEqual({ kind: 'offer', text: t('data.available', { size: '12.5 MB' }) })
    expect(line({ kind: 'Staging', manifest: M, auto: true, progress: null })).toEqual({ kind: 'busy', text: t('data.downloading', { pct: 0 }), pct: 0 })
    const staged = (phase: 'download' | 'verify' | 'unpack' | 'check', done = 50) =>
      line({ kind: 'Staging', manifest: M, auto: false, progress: { requestId: 'r', phase, file: 'db', done, total: 100 } })
    // half the database's download: 0.9 of the bar is the database, 0.7 of that its download
    expect(staged('download')).toEqual({ kind: 'busy', text: t('data.downloading', { pct: 31 }), pct: 31 })
    expect(staged('verify')).toMatchObject({ kind: 'busy', text: t('data.verifying') })
    expect(staged('unpack')).toMatchObject({ kind: 'busy', text: t('data.unpacking') })
    expect(staged('check')).toMatchObject({ kind: 'busy', text: t('data.checking_files') })
    expect(line({ kind: 'Reconciling', manifest: M })).toEqual({ kind: 'busy', text: t('data.reconciling'), pct: 100 })
    expect(line({ kind: 'Switching', manifest: M })).toEqual({ kind: 'busy', text: t('data.switching'), pct: 100 })
    expect(line({ kind: 'Cleaning', manifest: M })).toEqual({ kind: 'busy', text: t('data.switching'), pct: 100 })
  })

  it('CT-DUP-03 the results: latest, nowhere to look, incompatible, a failure with Try again; and they stay readable after the machine is idle [REQ-05]', () => {
    expect(dataLine({ kind: 'UpToDate' }, { kind: 'UpToDate' }, ctx)).toEqual({ kind: 'info', text: t('data.latest') })
    expect(dataLine({ kind: 'NoSource' }, { kind: 'NoSource' }, ctx)).toEqual({ kind: 'info', text: t('data.no_source') })
    expect(dataLine({ kind: 'Incompatible', reason: 'app-too-old' }, null, ctx)).toEqual({ kind: 'info', text: t('data.incompatible') })
    expect(dataLine({ kind: 'Failed', code: 'hash-gzip', detail: 'x' }, null, ctx)).toEqual({ kind: 'failed', text: t('data.failed_hash') })
    // after five seconds the state is Idle; the last result is what the page says
    expect(dataLine({ kind: 'Idle' }, { kind: 'Failed', code: 'size', detail: 'x' }, ctx)).toEqual({ kind: 'failed', text: t('data.failed_size') })
    expect(dataLine({ kind: 'Idle' }, { kind: 'Incompatible', reason: 'schema' }, ctx)).toEqual({ kind: 'info', text: t('data.incompatible') })
    expect(dataLine({ kind: 'Idle' }, { kind: 'offline' }, ctx)).toEqual({ kind: 'info', text: t('data.offline') })
    expect(dataLine({ kind: 'Idle' }, { kind: 'UpToDate' }, ctx)).toEqual({ kind: 'info', text: t('data.latest') })
    expect(dataLine({ kind: 'Idle' }, { kind: 'updated', dataVersion: 'x' }, ctx)).toEqual({
      kind: 'info',
      text: t('data.done', { n: '119,573', date: '6 December 2026' }),
    })
  })

  it('CT-DUP-04 the notice after a switch: the new count and date, then how many saved places left the map, then the new layers [REQ-05][REQ-09]', () => {
    const base = { dataVersion: 'v', dataDate: '2026-12-08', places: 120004, gone: 0, newLayers: [] as string[] }
    expect(noticeTexts(base)).toEqual([t('data.done', { n: '120,004', date: '8 December 2026' })])
    expect(noticeTexts({ ...base, gone: 1 })[1]).toBe(t('data.removed_one'))
    expect(noticeTexts({ ...base, gone: 3 })[1]).toBe(t('data.removed_other', { n: 3 }))
    expect(noticeTexts({ ...base, newLayers: ['Caves', 'Ancient trees'] })[1]).toBe(t('data.new_layers', { names: 'Caves, Ancient trees' }))
  })
})
