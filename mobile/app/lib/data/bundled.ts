// The bundled snapshot's manifest and the empty user database: the two small things the data service needs from the
// page. Kept apart from the Pinia store so a test can run them without a browser.
import type { UserStore } from '@rocks/core/ports'
import { loadSqlite3, openWasmDb } from '../adapters/storage/sqlWasm'
import type { Sqlite3Like } from '../adapters/storage/sqlWasm'
import { openUserStore } from '../adapters/storage/user'

/** The text of data/snapshot/manifest.json next to the app (in the APK it is a web asset), or null if it cannot be read. */
export async function readBundledManifest(fetchFn: (url: string) => Promise<{ ok: boolean; text(): Promise<string> }>, baseUri: string): Promise<string | null> {
  try {
    const r = await fetchFn(new URL('data/snapshot/manifest.json', baseUri).href)
    return r.ok ? await r.text() : null
  } catch {
    return null
  }
}

/** An empty user database in memory (data.md: the app still runs when the real one cannot be opened; nothing is kept). */
export async function openMemoryUser(now: number, sqlite3?: Sqlite3Like): Promise<UserStore> {
  return openUserStore(openWasmDb(sqlite3 ?? (await loadSqlite3()), {}), now)
}
