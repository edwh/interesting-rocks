import { describe, expect, it } from 'vitest'
import {
  FOLD_VERSION_SUPPORTED,
  MANIFEST_FORMATS,
  POINTS_FORMATS,
  SUPPORTED_SCHEMAS,
  activeVersionFor,
  compareAppVersion,
  dbNameFor,
  evaluateManifest,
  isNewer,
  parseManifest,
  pointsFileFor,
} from './index'

function manifestObject(): Record<string, any> {
  return {
    format: 1,
    schemaVersion: 1,
    pointsFormat: 1,
    foldVersion: 1,
    minAppVersion: '1.0.0',
    dataVersion: '2026-11-30.0.286e0343',
    dataDate: '2026-11-30',
    revision: 0,
    contentHash: 'a'.repeat(64),
    builtWith: { node: '22.21.1', script: 1, sqlite: '3.50.4' },
    photoBase: 'https://edwh.github.io/interesting-rocks/',
    db: { file: 'places-x.db.gz', bytes: 10, sha256: 'b'.repeat(64), gzipBytes: 5, gzipSha256: 'c'.repeat(64), pageSize: 4096 },
    points: { file: 'places-x.pts.gz', bytes: 10, sha256: 'd'.repeat(64), gzipBytes: 5, gzipSha256: 'e'.repeat(64), records: 3 },
    counts: { layers: 1, places: 3, placesWithPhotos: 1, photoRows: 1, tier1: 1, aliases: 0 },
    layers: [],
    dataLicences: [],
    repairs: {},
    warnings: {},
  }
}
const text = (o: unknown) => JSON.stringify(o)

describe('manifest', () => {
  it('CU-DATA-01 the manifest the build wrote parses [REQ-05]', () => {
    const r = parseManifest(text(manifestObject()))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.manifest.dataVersion).toBe('2026-11-30.0.286e0343')
  })

  it('CU-DATA-02 text that is not JSON, or not an object, or lacks a field, is refused with a reason [REQ-05]', () => {
    expect(parseManifest('<html>')).toMatchObject({ ok: false, reason: 'bad-json' })
    expect(parseManifest('[]')).toMatchObject({ ok: false, reason: 'invalid' })
    const o = manifestObject()
    delete o.db
    expect(parseManifest(text(o))).toMatchObject({ ok: false, reason: 'invalid' })
    const p = manifestObject()
    p.revision = 'zero'
    expect(parseManifest(text(p))).toMatchObject({ ok: false, reason: 'invalid' })
    const q = manifestObject()
    q.db.sha256 = 'short'
    expect(parseManifest(text(q))).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('CU-DATA-03 a file name that could leave the data folder is refused [REQ-05]', () => {
    for (const bad of ['../x.db.gz', 'a/b.db.gz', '/etc/passwd', 'a\\b.gz', '']) {
      const o = manifestObject()
      o.db.file = bad
      expect(parseManifest(text(o)), bad).toMatchObject({ ok: false, reason: 'invalid' })
    }
  })

  it('CU-DATA-04 the constants are the ones this app is built with [REQ-05]', () => {
    expect(MANIFEST_FORMATS).toEqual([1])
    expect(SUPPORTED_SCHEMAS).toEqual([1])
    expect(POINTS_FORMATS).toEqual([1])
    expect(FOLD_VERSION_SUPPORTED).toBe(1)
  })
})

describe('compatibility rules 1 to 5 in order', () => {
  const ctx = { appVersion: '1.0.0', installed: null }
  const parsed = (o: Record<string, any>) => {
    const r = parseManifest(text(o))
    if (!r.ok) throw new Error(r.detail)
    return r.manifest
  }

  it('CU-DATA-05 rule 1: an unknown manifest format is manifest-format [REQ-05]', () => {
    const o = manifestObject()
    o.format = 2
    expect(evaluateManifest(parsed(o), ctx)).toEqual({ kind: 'incompatible', reason: 'manifest-format' })
  })

  it('CU-DATA-06 rule 2: an unknown schema, points format or fold version is schema [REQ-05]', () => {
    for (const key of ['schemaVersion', 'pointsFormat', 'foldVersion']) {
      const o = manifestObject()
      o[key] = 2
      expect(evaluateManifest(parsed(o), ctx), key).toEqual({ kind: 'incompatible', reason: 'schema' })
    }
  })

  it('CU-DATA-07 rule 3: a minAppVersion above the app is app-too-old [REQ-05]', () => {
    const o = manifestObject()
    o.minAppVersion = '1.0.1'
    expect(evaluateManifest(parsed(o), ctx)).toEqual({ kind: 'incompatible', reason: 'app-too-old' })
    o.minAppVersion = '1.0.0'
    expect(evaluateManifest(parsed(o), ctx).kind).toBe('available')
  })

  it('CU-DATA-08 the first failing rule wins: format before schema before app version [REQ-05]', () => {
    const o = manifestObject()
    o.format = 9
    o.schemaVersion = 9
    o.minAppVersion = '9.0.0'
    expect(evaluateManifest(parsed(o), ctx)).toEqual({ kind: 'incompatible', reason: 'manifest-format' })
    o.format = 1
    expect(evaluateManifest(parsed(o), ctx)).toEqual({ kind: 'incompatible', reason: 'schema' })
  })

  it('CU-DATA-09 rule 4: data that is not newer than the installed data is not-newer; rule 5: otherwise available [REQ-05]', () => {
    const o = manifestObject()
    const installed = { dataDate: '2026-11-30', revision: 0 }
    expect(evaluateManifest(parsed(o), { appVersion: '1.0.0', installed })).toEqual({ kind: 'not-newer' })
    o.revision = 1
    expect(evaluateManifest(parsed(o), { appVersion: '1.0.0', installed }).kind).toBe('available')
    o.revision = 0
    o.dataDate = '2026-12-01'
    expect(evaluateManifest(parsed(o), { appVersion: '1.0.0', installed }).kind).toBe('available')
  })

  it('CU-DATA-10 incompatible beats not-newer: an old manifest too new for the app still says update the app [REQ-05]', () => {
    const o = manifestObject()
    o.minAppVersion = '2.0.0'
    expect(evaluateManifest(parsed(o), { appVersion: '1.0.0', installed: { dataDate: '2027-01-01', revision: 5 } })).toEqual({
      kind: 'incompatible',
      reason: 'app-too-old',
    })
  })
})

describe('versions', () => {
  it('CU-DATA-11 newer compares the date, then the revision; equal is not newer whatever the hash [REQ-05]', () => {
    const base = { dataDate: '2026-11-30', revision: 0 }
    expect(isNewer({ dataDate: '2026-12-01', revision: 0 }, base)).toBe(true)
    expect(isNewer({ dataDate: '2026-11-29', revision: 9 }, base)).toBe(false)
    expect(isNewer({ dataDate: '2026-11-30', revision: 1 }, base)).toBe(true)
    expect(isNewer({ dataDate: '2026-11-30', revision: 0 }, base)).toBe(false)
    expect(isNewer({ dataDate: '2026-11-30', revision: 0 }, null)).toBe(true)
    expect(isNewer({ dataDate: '2026-11-30', revision: 10 }, { dataDate: '2026-11-30', revision: 9 })).toBe(true)
  })

  it('CU-DATA-12 app versions compare as dotted integers, not as text [REQ-05]', () => {
    expect(compareAppVersion('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareAppVersion('1.0.0', '1.0.0')).toBe(0)
    expect(compareAppVersion('0.9.9', '1.0.0')).toBeLessThan(0)
    expect(compareAppVersion('1.0', '1.0.0')).toBe(0)
    expect(compareAppVersion('1.0.1', '1.0')).toBeGreaterThan(0)
  })

  it('CU-DATA-13 the live names follow data.md 11.2 [REQ-05]', () => {
    expect(dbNameFor('2026-11-30.0.286e0343')).toBe('places_2026_11_30_0_286e0343')
    expect(pointsFileFor('2026-11-30.0.286e0343')).toBe('points/places-2026-11-30.0.286e0343.pts')
    const m = parseManifest(text(manifestObject()))
    if (!m.ok) throw new Error('x')
    expect(activeVersionFor(m.manifest, 'asset', 1796713200000)).toEqual({
      dataVersion: '2026-11-30.0.286e0343',
      dataDate: '2026-11-30',
      revision: 0,
      contentHash: 'a'.repeat(64),
      schemaVersion: 1,
      pointsFormat: 1,
      foldVersion: 1,
      dbName: 'places_2026_11_30_0_286e0343',
      pointsFile: 'points/places-2026-11-30.0.286e0343.pts',
      photoBase: 'https://edwh.github.io/interesting-rocks/',
      places: 3,
      installedAt: 1796713200000,
      source: 'asset',
    })
  })
})
