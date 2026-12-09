# Storage adapters (app-storage)

The databases on the phone and in the browser (data.md sections 6 to 11).

| File | What it is |
|---|---|
| `index.ts` | `createStorage({ native, clock? })` gives `{ storage, installer, points, browser }`: the phone's SQLite plugin and `ir-data`, or sqlite-wasm and IndexedDB. |
| `places.ts` | `openPlacesStore(db, expect?)`: the read-only `PlacesStore` over any `SqlDb`, with the SQL and row limits of data.md 8.2 and the self-check that needs only the database. |
| `user.ts` | `openUserStore(db, now)`: migrates, then the `UserStore` (visited, wishlist, reports, outbox, status, settings, alert history, reconciliation, export). |
| `sqlWasm.ts` | `SqlDb` over sqlite-wasm (`openWasmDb`), the plugin rules checked when `strict`. |
| `nativeDb.ts`, `phone.ts` | `SqlDb` over the SQLite plugin connection; the `ir-data` wrapper `DataInstaller`; the native `StorageFactory`. `phone.ts` is the only file here that imports a Capacitor package. |
| `fileStore.ts`, `webUser.ts`, `webInstaller.ts`, `browser.ts` | The browser: IndexedDB file store, the persisted in-memory user database, `WebInstaller`, the browser `StorageFactory` (with `flushDb()` for the test seam). |
| `fake.ts`, `testing/` | `MemoryFileStore`, `FakeLocks`, `FakeIdbFactory`, `FakeSqlitePlugin` (enforces the rules of data.md section 9), `buildFixture(v)`, `openFixtureStores(v)`, `loadSqliteForTests()`. |

The data service (`lib/data/dataService.ts`) and the Pinia store (`stores/data.ts`) sit on top. The pure rules (manifest and
compatibility, migrations, reconcile, the update machine, the self-check, the cold-start plan) are in `core/src/data/`.

Tests need the fixture databases: `testing/fixtures.ts` builds them on demand with `scripts/app/build-app-db.mjs` into
`build/fixture-data/` (git-ignored). The real-snapshot test runs only if `make data` has built `mobile/public/data/snapshot`.
