import { describe, expect, it } from 'vitest'
import type { ActiveState } from '@rocks/core/ports'
import { resolveDataFiles } from './dataFiles'

const active = (): ActiveState => ({
  format: 1,
  current: {
    dataVersion: '2026-11-30.0.6c13c002',
    dataDate: '2026-11-30',
    revision: 0,
    contentHash: 'c0ffee',
    schemaVersion: 1,
    pointsFormat: 1,
    foldVersion: 1,
    dbName: 'places_2026-11-30.0.6c13c002',
    pointsFile: 'points/places-2026-11-30.0.6c13c002.pts',
    photoBase: '',
    places: 267,
    installedAt: 0,
    source: 'asset',
  },
  previous: null,
  healthyStarts: 1,
})

describe('the data files for the plugin', () => {
  it('AU-ALERT-80 on a phone the paths come from the data plugin: the points file path and the database file with the plugin suffix [REQ-12][REQ-05]', async () => {
    const files = await resolveDataFiles({
      installer: { readActive: async () => active() },
      native: true,
      pathsSource: async () => ({
        paths: async () => ({ dataDir: '/data/user/0/app/files/nb/data', databasesDir: '/data/user/0/app/databases/' }),
        pointsPath: async (o) => ({ path: `/data/user/0/app/files/nb/data/${o.pointsFile}` }),
      }),
    })
    expect(files).toEqual({
      pointsPath: '/data/user/0/app/files/nb/data/points/places-2026-11-30.0.6c13c002.pts',
      placesDbPath: '/data/user/0/app/databases/places_2026-11-30.0.6c13c002SQLite.db',
      dataVersion: '2026-11-30.0.6c13c002',
      contentHash: 'c0ffee',
    })
  })

  it('AU-ALERT-81 in a browser there are no paths, only the version and the hash; with nothing installed there are no files [REQ-12]', async () => {
    expect(await resolveDataFiles({ installer: { readActive: async () => active() }, native: false })).toEqual({
      pointsPath: '',
      placesDbPath: '',
      dataVersion: '2026-11-30.0.6c13c002',
      contentHash: 'c0ffee',
    })
    expect(await resolveDataFiles({ installer: { readActive: async () => null }, native: true })).toBeNull()
  })

  it('AU-ALERT-82 a data plugin that cannot answer is an error for the caller, not an invented path [REQ-12]', async () => {
    await expect(
      resolveDataFiles({
        installer: { readActive: async () => active() },
        native: true,
        pathsSource: async () => ({
          paths: async () => {
            throw new Error('no plugin')
          },
          pointsPath: async () => ({ path: '/x' }),
        }),
      }),
    ).rejects.toThrow('no plugin')
  })
})
