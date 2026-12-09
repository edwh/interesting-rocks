// The places on the phone and the user database (data.md 8 and 11; architecture.md 5). Thin: the rules are in core/
// (reconcile, the update machine, the compatibility checks) and the work is in lib/data/dataService.ts. This holds the
// reactive copy the screens read (which places are open, how many, which version, what the update is doing) and the
// methods the boot sequence calls (lib/boot/wire.ts).
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { UpdateResult, UpdaterState } from '@rocks/core/data'
import type { LayerRow, PlacesStore, UserStore } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { openMemoryUser, readBundledManifest } from '~/lib/data/bundled'
import { DataService } from '~/lib/data/dataService'

export const useDataStore = defineStore('data', () => {
  const { storage, installer, points, clock, log, config } = useServices()

  const places = shallowRef<PlacesStore | null>(null)
  const user = shallowRef<UserStore | null>(null)
  const update = shallowRef<UpdaterState>({ kind: 'Idle' })
  const lastResult = shallowRef<UpdateResult | null>(null)
  const dataVersion = ref('')
  const dataDate = ref('')
  const count = ref(0)
  const userInMemory = ref(false)
  const needsNewerApp = ref(false)
  /** Counts every replacement of the places, so a store that caches row numbers (they are valid only inside one data version) reloads. */
  const changes = ref(0)

  function sync(): void {
    places.value = service.places
    user.value = service.user
    update.value = service.update
    lastResult.value = service.lastResult
    dataVersion.value = service.places?.info.dataVersion ?? ''
    dataDate.value = service.places?.info.dataDate ?? ''
    count.value = service.active?.current.places ?? 0
    userInMemory.value = service.userInMemory
    needsNewerApp.value = service.needsNewerApp
    changes.value = service.changes
  }

  const service: DataService = new DataService({
    storage,
    installer,
    clock,
    log,
    appVersion: config.version,
    dataUrl: () => config.dataUrl,
    readBundledManifest: () => readBundledManifest((u) => fetch(u), document.baseURI),
    memoryUser: () => openMemoryUser(clock.now()),
    onChange: sync,
  })

  const layers = computed<readonly LayerRow[]>(() => places.value?.info.layers ?? [])
  const open = computed(() => places.value !== null)
  /** True while an update is being fetched, checked or switched in. */
  const busy = computed(() => ['Checking', 'Staging', 'Reconciling', 'Switching', 'Cleaning'].includes(update.value.kind))

  return {
    places, user, layers, open, busy, update, lastResult, dataVersion, dataDate, count, userInMemory, needsNewerApp, changes,
    // start-up (lib/boot/wire.ts)
    bootOpen: (onProgress: (p: number) => void) => service.bootOpen(onProgress),
    bootOpenPrevious: () => service.bootOpenPrevious(),
    bootInstallBundled: (onProgress: (p: number) => void) => service.bootInstallBundled(onProgress),
    openUser: () => service.openUser(),
    openUserInMemory: () => service.openUserInMemory(),
    resetPlaces: () => service.resetPlaces(),
    resetUser: () => service.resetUser(),
    placeLatLon: (id: string) => service.placeLatLon(id),
    // the points file for the map's clustering
    loadPoints: () => points.load(),
    // updates (the check is automatic at cold start and after 24 hours away; "Check now" is manual)
    check: (o?: { manual?: boolean }) => service.check(o),
    download: () => service.download(),
    cancel: () => service.cancel(),
  }
})
