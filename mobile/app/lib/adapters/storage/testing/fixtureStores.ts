// Test support for other tasks: the real PlacesStore and UserStore on a built fixture (core/fixtures/places/v1 or v2)
// through sqlite-wasm in Node, so a store or screen test can ask real questions instead of scripting a fake.
import type { PlacesStore, UserStore } from '@rocks/core/ports'
import { openPlacesStore } from '../places'
import type { PlacesStoreWithMeta } from '../places'
import { openWasmDb } from '../sqlWasm'
import { openUserStore } from '../user'
import type { UserStoreWithWipe } from '../user'
import { buildFixture } from './fixtures'
import { loadSqliteForTests } from './loadSqlite'

export interface FixtureStores {
  places: PlacesStoreWithMeta & PlacesStore
  /** An empty user database in memory, migrated. */
  user: UserStoreWithWipe & UserStore
  /** The fixture's bytes and manifest, for tests that install it. */
  fixture: ReturnType<typeof buildFixture>
}

export async function openFixtureStores(version: 'v1' | 'v2' = 'v1', now = 0): Promise<FixtureStores> {
  const sqlite3 = await loadSqliteForTests()
  const fixture = buildFixture(version)
  const places = await openPlacesStore(openWasmDb(sqlite3, { bytes: fixture.db, readOnly: true, strict: true }), {
    contentHash: fixture.manifest.contentHash,
    places: fixture.manifest.counts.places,
  })
  const user = await openUserStore(openWasmDb(sqlite3, { strict: true }), now)
  return { places, user, fixture }
}
