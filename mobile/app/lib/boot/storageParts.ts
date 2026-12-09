// The storage pieces of Services (the factory, the points store, the data installer) come from the storage task's
// adapter folder. They are loaded here so that the rest of the app builds while that folder is being written; a
// missing folder leaves them as loud stand-ins that createServices supplies.
import type { DataInstaller, PointsStore, StorageFactory } from '@rocks/core/ports'
import type { ServiceParts } from '../services'

interface StorageModule {
  createStorage?(env: { native: boolean }): {
    storage?: StorageFactory
    factory?: StorageFactory
    points?: PointsStore
    installer?: DataInstaller
  }
}

const modules = import.meta.glob('../adapters/storage/index.ts') as Record<string, () => Promise<StorageModule>>

export async function loadStorageParts(env: { native: boolean }): Promise<ServiceParts> {
  const load = Object.values(modules)[0]
  if (load === undefined) return {}
  const m = await load()
  if (typeof m.createStorage !== 'function') return {}
  const made = m.createStorage(env)
  return { storage: made.storage ?? made.factory, points: made.points, installer: made.installer }
}
