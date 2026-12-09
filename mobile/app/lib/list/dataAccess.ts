// The one place where the browse screens meet the data store (app-storage's): the opened places store and the
// version of the places database that is open. Everything else of theirs they reach through the BrowseSource.
import type { PlacesStore } from '@rocks/core/ports'

export interface DataAccess {
  /** The opened places store, or null until the database is open. */
  places(): PlacesStore | null
  /** Changes when the database is replaced. */
  dataVersion(): string
}

/** Until the data store is wired in, nothing is open and the screens say they are loading. */
export function useDataAccess(): DataAccess {
  return { places: () => null, dataVersion: () => '' }
}
