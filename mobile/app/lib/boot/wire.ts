// Connects the boot sequence's ports (boot.ts) to the stores and services other tasks own. This is the one file that
// knows their names, so a rename on their side is one edit here.
import type { Pinia } from 'pinia'
import { LAYER, ROUTE } from '@rocks/core/nav'
import type { Services } from '@rocks/core/ports'
import { useAlertsStore } from '~/stores/alerts'
import { useAppStore } from '~/stores/app'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useFiltersStore } from '~/stores/filters'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import { startAccount } from '../account/start'
import type { BootDeps } from './boot'
import type { LinkDeps } from './links'
import type { Delays } from '../testhooks'

export interface Wired {
  deps: BootDeps
  linkDeps: Pick<LinkDeps, 'findPlace' | 'showPlace'>
  resets: { resetPlaces: () => Promise<void>; resetUser: () => Promise<void> }
}

export interface WireOptions {
  services: Services
  pinia: Pinia
  delays: Delays
  router: { replace(p: string): Promise<unknown>; currentRoutePath(): string }
}

/** Builds the boot dependencies from the app's stores. Must run inside the Nuxt app context (after Pinia is installed). */
export async function wireBoot(o: WireOptions): Promise<Wired> {
  const { services, pinia } = o
  const { log, clock } = services
  const app = useAppStore(pinia)
  const ui = useUiStore(pinia)
  const marks = useMarksStore(pinia)
  const data = useDataStore(pinia)
  const map = useMapStore(pinia)

  let userStore: Parameters<typeof marks.attach>[0] | null = null

  const deps: BootDeps = {
    clock,
    log,
    beacon: services.beacon,
    sink: app.sink,
    delays: o.delays,
    launchUrl: () => services.appLife.launchUrl(),
    settings: { load: () => useSettingsStore(pinia).load() },
    filters: { load: () => useFiltersStore(pinia).load() },
    data: {
      openActive: (p) => data.bootOpen(p),
      openPrevious: () => data.bootOpenPrevious(),
      installBundled: (p) => data.bootInstallBundled(p),
    },
    user: {
      open: async () => {
        userStore = await data.openUser()
      },
      openInMemory: async () => {
        userStore = await data.openUserInMemory()
      },
    },
    map: {
      // The map component mounts when the start-up stage makes the page visible. A link may have taken the app to
      // another screen, and then there is no map to wait for: it loads the pins itself when it mounts.
      mountShell: async () => {
        if (o.router.currentRoutePath() !== ROUTE.MAP) return
        let cancel: () => void = () => undefined
        const limit = new Promise<never>((_, reject) => {
          cancel = clock.after(o.delays.stageBJobMs, () => reject(new Error('the map did not mount')))
        })
        try {
          await Promise.race([map.mountShell(), limit])
        } finally {
          cancel()
        }
      },
      startOverview: () => map.startOverview(),
      loadPins: async () => {
        const loading = map.loadPins()
        if (loading === null) return { n: data.count }
        const r = await loading
        return { n: r.n }
      },
    },
    marks: {
      load: async () => {
        if (userStore === null) throw new Error('the user database is not open')
        await marks.attach(userStore)
      },
    },
    openLink: async () => undefined, // replaced by the plugin once the link opener exists
    // The map's button to start or stop exploring needs to know what the phone can do and whether it explores already
    // (ux.md S-03): three quick questions, asked as the map comes up. The rest of alerts waits its turn in stage B.
    withMap: [{ name: 'exploring', run: () => useAlertsStore(pinia).readPhone() }],
    stageB: [
      // Never prompts; a permission already given starts the watch, so the first fix can bring the map to the person (I-26).
      { name: 'position permission', run: () => useLocationStore(pinia).startIfAllowed() },
      { name: 'connectivity', run: () => useConnectivityStore(pinia).start() },
      // Alerts (architecture.md 6.1 step 8): the saved choices, the hand-over to the plugin, the notification outbox
      // drained once into visited marks, the pending taps opened. Never prompts, never throws.
      { name: 'alerts', run: () => useAlertsStore(pinia).stageB() },
      // Accounts and sync (architecture.md 6.1 step 8): the device identity, the remembered sign-in and the sync engine.
      // With no server address nothing is sent; the first paint never waits for any of it.
      { name: 'account', run: async () => void (await startAccount({ services, pinia, delays: o.delays, userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent })) },
    ],
  }

  const linkDeps: Pick<LinkDeps, 'findPlace' | 'showPlace'> = {
    findPlace: (id) => data.placeLatLon(id),
    showPlace: async (id, at) => {
      if (o.router.currentRoutePath() !== ROUTE.MAP) await o.router.replace(ROUTE.MAP)
      ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      map.flyToPlace(id, at, 14, !reduced)
    },
  }

  return { deps, linkDeps, resets: { resetPlaces: () => data.resetPlaces(), resetUser: () => data.resetUser() } }
}
