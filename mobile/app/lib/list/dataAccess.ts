// The one place where the browse screens meet the data store (app-storage's): the opened places store and the
// version of the places database that is open. Everything else of theirs they reach through the BrowseSource.
import type { PlacesStore } from '@rocks/core/ports'
import { useDataStore } from '~/stores/data'

export interface DataAccess {
  /** The opened places store, or null until the database is open. */
  places(): PlacesStore | null
  /** Changes when the database is replaced. */
  dataVersion(): string
}

/** The data store's open places database. Both reads are reactive, so a screen notices when the database is replaced. */
export function useDataAccess(): DataAccess {
  const data = useDataStore()
  return {
    places: () => data.places,
    // The change counter is part of the version, so a database replaced by the same version still reloads row numbers.
    dataVersion: () => (data.places === null ? '' : `${data.places.info.dataVersion}#${data.changes}`),
  }
}
