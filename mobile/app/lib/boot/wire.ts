// Connects the boot sequence's ports (boot.ts) to the stores and services other tasks own. This is the one file that
// knows their names, so a rename on their side is one edit here. A piece that does not exist yet is skipped with a log
// line, so the shell still starts (and the tests of boot itself never touch this file).
import type { Pinia } from 'pinia'
import { LAYER, ROUTE } from '@rocks/core/nav'
import type { Services } from '@rocks/core/ports'
import { useAppStore } from '~/stores/app'
import { useConnectivityStore } from '~/stores/connectivity'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import { BootFailure } from './boot'
import type { BootDeps, DataOpened } from './boot'
import type { LinkDeps } from './links'
import type { Delays } from '../testhooks'

/** What a store from another task may offer boot. Each is optional: a missing method is skipped and logged. */
interface DataStoreLike {
  /** Reads the active pointer, installs the bundled snapshot when needed, opens, checks. Throws on failure. */
  bootOpen?(onProgress: (p: number) => void): Promise<DataOpened>
  bootOpenPrevious?(): Promise<DataOpened>
  bootInstallBundled?(onProgress: (p: number) => void): Promise<DataOpened>
  /** Opens and migrates the user database; returns it for the marks store. Throws on failure. */
  openUser?(): Promise<unknown>
  openUserInMemory?(): Promise<unknown>
  resetPlaces?(): Promise<void>
  resetUser?(): Promise<void>
  placeLatLon?(id: string): Promise<{ lat: number; lon: number } | null>
}
interface MapStoreLike {
  mountShell?(): Promise<void> | void
  startOverview?(): Promise<void>
  loadPins?(): Promise<{ n: number }>
  flyToPlace?(id: string, at: { lat: number; lon: number }, minZoom: number, animate: boolean): void
}

type Loader<T> = () => Promise<Record<string, unknown> & T>
const dataModules = import.meta.glob('../../stores/data.ts') as Record<string, Loader<{ useDataStore?: (p?: Pinia) => DataStoreLike }>>
const mapModules = import.meta.glob('../../stores/map.ts') as Record<string, Loader<{ useMapStore?: (p?: Pinia) => MapStoreLike }>>

async function optionalStore<S>(mods: Record<string, () => Promise<Record<string, unknown>>>, name: string, pinia: Pinia): Promise<S | null> {
  const first = Object.values(mods)[0]
  if (first === undefined) return null
  const m = await first()
  const use = m[name] as ((p?: Pinia) => S) | undefined
  return use ? use(pinia) : null
}

export interface Wired {
  deps: BootDeps
  linkDeps: Pick<LinkDeps, 'findPlace' | 'showPlace'>
  resets: { resetPlaces?: () => Promise<void>; resetUser?: () => Promise<void> }
}

/** Builds the boot dependencies from the app's stores. Must run inside the Nuxt app context (after Pinia is installed). */
export async function wireBoot(o: { services: Services; pinia: Pinia; delays: Delays; router: { replace(p: string): Promise<unknown>; currentRoutePath(): string } }): Promise<Wired> {
  const { services, pinia } = o
  const { log } = services
  const app = useAppStore(pinia)
  const ui = useUiStore(pinia)
  const marks = useMarksStore(pinia)
  const data = await optionalStore<DataStoreLike>(dataModules, 'useDataStore', pinia)
  const map = await optionalStore<MapStoreLike>(mapModules, 'useMapStore', pinia)
  const skipped = (what: string): void => log.warn('boot', `${what} is not wired yet, skipped`)

  let userStore: unknown = null

  const deps: BootDeps = {
    clock: services.clock,
    log,
    beacon: services.beacon,
    sink: app.sink,
    delays: o.delays,
    launchUrl: () => services.appLife.launchUrl(),
    settings: { load: () => useSettingsStore(pinia).load() },
    filters: { load: () => useFiltersStore(pinia).load() },
    data: {
      openActive: async (p) => {
        if (data?.bootOpen) return data.bootOpen(p)
        skipped('the data store')
        throw new BootFailure('bundle_missing', 'the data store is not part of this build')
      },
      openPrevious: data?.bootOpenPrevious ? () => data.bootOpenPrevious!() : undefined,
      installBundled: data?.bootInstallBundled ? (p) => data.bootInstallBundled!(p) : undefined,
    },
    user: {
      open: async () => {
        if (!data?.openUser) return skipped('the user database')
        userStore = await data.openUser()
      },
      openInMemory: async () => {
        if (!data?.openUserInMemory) return skipped('the in-memory user database')
        userStore = await data.openUserInMemory()
      },
    },
    map: {
      mountShell: async () => {
        if (map?.mountShell) await map.mountShell()
        else skipped('the map store')
      },
      startOverview: async () => {
        await map?.startOverview?.()
      },
      loadPins: async () => {
        if (!map?.loadPins) {
          skipped('the pins')
          return { n: 0 }
        }
        return map.loadPins()
      },
    },
    marks: {
      load: async () => {
        if (userStore === null) return skipped('the marks')
        await marks.attach(userStore as Parameters<typeof marks.attach>[0])
      },
    },
    openLink: async () => undefined, // replaced by the plugin once the link opener exists
    stageB: [
      { name: 'position permission', run: async () => void (await useLocationStore(pinia).refreshPermission()) },
      { name: 'connectivity', run: () => useConnectivityStore(pinia).start() },
    ],
  }

  const linkDeps: Pick<LinkDeps, 'findPlace' | 'showPlace'> = {
    findPlace: async (id) => (data?.placeLatLon ? data.placeLatLon(id) : null),
    showPlace: async (id, at) => {
      if (o.router.currentRoutePath() !== ROUTE.MAP) await o.router.replace(ROUTE.MAP)
      ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      map?.flyToPlace?.(id, at, 14, !reduced)
    },
  }

  return { deps, linkDeps, resets: { resetPlaces: data?.resetPlaces?.bind(data), resetUser: data?.resetUser?.bind(data) } }
}
