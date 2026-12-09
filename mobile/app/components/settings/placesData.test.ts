import { describe, expect, it } from 'vitest'
import type { ActiveState, ActiveVersion, DataInstaller, Manifest } from '@rocks/core/ports'
import { FOLD_VERSION_SUPPORTED } from '@rocks/core/data'
import { checkForNewPlaces, readPlacesStatus } from './placesData'

const current: ActiveVersion = {
  dataVersion: '2026-12-06.abc',
  dataDate: '2026-12-06',
  revision: 1,
  contentHash: 'a'.repeat(64),
  schemaVersion: 1,
  pointsFormat: 1,
  foldVersion: FOLD_VERSION_SUPPORTED,
  dbName: 'places-2026-12-06.abc.db',
  pointsFile: 'points-2026-12-06.abc.bin',
  photoBase: '',
  places: 119573,
  installedAt: 0,
  source: 'asset',
}

const file = { file: 'f', bytes: 10, sha256: 'b'.repeat(64), gzipBytes: 20_000_000, gzipSha256: 'c'.repeat(64) }
function manifest(over: Partial<Manifest> = {}): Manifest {
  return {
    format: 1,
    schemaVersion: 1,
    pointsFormat: 1,
    foldVersion: FOLD_VERSION_SUPPORTED,
    minAppVersion: '0.1.0',
    dataVersion: '2026-12-20.def',
    dataDate: '2026-12-20',
    revision: 1,
    contentHash: 'd'.repeat(64),
    builtWith: { node: '22', script: 1, sqlite: '3' },
    photoBase: '',
    db: { ...file, file: 'places.db', pageSize: 4096 },
    points: { ...file, file: 'points.bin', records: 1, gzipBytes: 11_000_000 },
    counts: { layers: 1, places: 1, placesWithPhotos: 0, photoRows: 0, tier1: 0, aliases: 0 },
    layers: [],
    dataLicences: [],
    repairs: {},
    warnings: {},
    ...over,
  }
}

function installer(o: { active?: ActiveState | null; connected?: boolean; answer?: { status: number; text: string } | Error }) {
  const asked: string[] = []
  const inst = {
    kind: 'web' as const,
    async network() {
      return { connected: o.connected ?? true, metered: false }
    },
    async readActive() {
      return o.active === undefined ? { format: 1 as const, current, previous: null, healthyStarts: 1 } : o.active
    },
    async fetchManifest(url: string) {
      asked.push(url)
      if (o.answer instanceof Error) throw o.answer
      return o.answer ?? { status: 200, text: JSON.stringify(manifest()) }
    },
  } as unknown as DataInstaller
  return { inst, asked }
}

describe('places on this phone', () => {
  it('AU-DATA-01 the status comes from the active version: count, date and version [REQ-05]', async () => {
    expect(await readPlacesStatus(installer({}).inst)).toEqual({ count: 119573, dataDate: '2026-12-06', dataVersion: '2026-12-06.abc' })
    expect(await readPlacesStatus(installer({ active: null }).inst)).toBeNull()
  })

  it('AU-DATA-02 a check with no address says so and asks nothing; offline says so [REQ-05]', async () => {
    const none = installer({})
    expect(await checkForNewPlaces(none.inst, '', '0.1.0')).toEqual({ kind: 'no_source' })
    expect(none.asked).toEqual([])
    const offline = installer({ connected: false })
    expect(await checkForNewPlaces(offline.inst, 'https://rocks.example.org/data/', '0.1.0')).toEqual({ kind: 'offline' })
    expect(offline.asked).toEqual([])
  })

  it('AU-DATA-03 a newer manifest is available with its download size; the same one is the latest [REQ-05]', async () => {
    const newer = installer({})
    expect(await checkForNewPlaces(newer.inst, 'https://rocks.example.org/data/', '0.1.0')).toEqual({ kind: 'available', bytes: 31_000_000 })
    expect(newer.asked).toEqual(['https://rocks.example.org/data/manifest.json'])
    const same = installer({ answer: { status: 200, text: JSON.stringify(manifest({ dataDate: '2026-12-06', revision: 1 })) } })
    expect(await checkForNewPlaces(same.inst, 'https://rocks.example.org/data/', '0.1.0')).toEqual({ kind: 'latest' })
  })

  it('AU-DATA-04 a manifest for a newer app is incompatible; a bad answer or a failure is a failed check [REQ-05]', async () => {
    const tooNew = installer({ answer: { status: 200, text: JSON.stringify(manifest({ minAppVersion: '9.0.0' })) } })
    expect(await checkForNewPlaces(tooNew.inst, 'https://x.example.org/', '0.1.0')).toEqual({ kind: 'incompatible' })
    for (const answer of [{ status: 404, text: '' }, { status: 200, text: '{' }, new Error('boom')]) {
      expect(await checkForNewPlaces(installer({ answer }).inst, 'https://x.example.org/', '0.1.0')).toEqual({ kind: 'failed', code: 'check' })
    }
  })
})
