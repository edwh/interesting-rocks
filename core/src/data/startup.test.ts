import { describe, expect, it } from 'vitest'
import { planStartup, settledAfterHealthyStart } from './startup'
import { activeFor, manifestFor } from './updater.testkit'

const old = manifestFor({ dataDate: '2026-11-30' })
const newer = manifestFor({ dataDate: '2026-12-01' })
const APP = '1.0.0'

describe('first start and every cold start (data.md 11.3)', () => {
  it('CU-BOOT-01 no active.json: install from the asset, blocking [REQ-05][REQ-03]', () => {
    expect(planStartup(null, old, APP)).toEqual({ kind: 'install', blocking: true, why: 'no-data' })
  })

  it('CU-BOOT-02 installed data this app cannot read: install from the asset, blocking [REQ-05]', () => {
    const a = activeFor(old)
    a.current.schemaVersion = 2
    expect(planStartup(a, old, APP)).toEqual({ kind: 'install', blocking: true, why: 'unsupported' })
    const b = activeFor(old)
    b.current.foldVersion = 2
    expect(planStartup(b, old, APP).kind).toBe('install')
    const c = activeFor(old)
    c.current.pointsFormat = 2
    expect(planStartup(c, old, APP).kind).toBe('install')
  })

  it('CU-BOOT-03 a bundle newer than the installed data: install in the background as an update [REQ-05]', () => {
    expect(planStartup(activeFor(old), newer, APP)).toEqual({ kind: 'install', blocking: false, why: 'bundle-newer' })
  })

  it('CU-BOOT-04 equal or older bundle, whatever the hash: the self-check of what is installed [REQ-05]', () => {
    expect(planStartup(activeFor(old), old, APP)).toEqual({ kind: 'self-check' })
    expect(planStartup(activeFor(newer), old, APP)).toEqual({ kind: 'self-check' })
    const sameStamp = manifestFor({ dataDate: '2026-11-30', hash: 'e'.repeat(64) })
    expect(planStartup(activeFor(old), sameStamp, APP)).toEqual({ kind: 'self-check' })
  })

  it('CU-BOOT-05 a bundle this app cannot install (minAppVersion above it) is ignored; with no data at all it is still the only source [REQ-05]', () => {
    const tooNew = manifestFor({ dataDate: '2026-12-05', minAppVersion: '9.0.0' })
    expect(planStartup(activeFor(old), tooNew, APP)).toEqual({ kind: 'self-check' })
    expect(planStartup(null, tooNew, APP)).toEqual({ kind: 'install', blocking: true, why: 'no-data' })
  })

  it('CU-BOOT-06 no bundled manifest: with data, self-check; with none, a blocking install that will fail loudly [REQ-05]', () => {
    expect(planStartup(activeFor(old), null, APP)).toEqual({ kind: 'self-check' })
    expect(planStartup(null, null, APP)).toEqual({ kind: 'install', blocking: true, why: 'no-data' })
  })
})

describe('the first healthy start after a switch (data.md 11.4 invariant 4)', () => {
  it('CU-BOOT-07 healthyStarts 0 with a previous: drop previous, healthyStarts 1, clean up keeping current only [REQ-05]', () => {
    const a = activeFor(newer)
    a.healthyStarts = 0
    a.previous = activeFor(old).current
    const r = settledAfterHealthyStart(a)
    expect(r).not.toBeNull()
    expect(r!.next).toEqual({ ...a, previous: null, healthyStarts: 1 })
    expect(r!.keep).toEqual({ dbNames: [a.current.dbName], pointsFiles: [a.current.pointsFile] })
  })

  it('CU-BOOT-08 already settled: nothing to write [REQ-05]', () => {
    const a = activeFor(newer)
    a.healthyStarts = 1
    expect(settledAfterHealthyStart(a)).toBeNull()
  })
})
