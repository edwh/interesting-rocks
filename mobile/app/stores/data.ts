// The places on the phone and the user database (data.md 8 and 11; architecture.md 5). Thin: the rules are in core/
// (reconcile, the update machine, the compatibility checks) and the work is in lib/data/dataService.ts. This holds the
// reactive copy the screens read (which places are open, how many, which version, what the update is doing, the saved
// places that left the map) and the methods the boot sequence calls (lib/boot/wire.ts).
//
// Updates over the network (ux.md S-19, data.md D-DATA-26): the check is automatic at start and on a return to the front
// once a day. That is the `data-update` job of the sync engine (core/src/sync/dataUpdateJob.ts), registered through the
// account side (useAccountAccess().sync) as soon as the places and the user database are open; where no account side is
// provided (tests), the store runs the same job itself at start and on each return to the front, so the places update
// whether or not the account side is there. The snackbars of S-19 are said from here.
import { computed, inject, ref, shallowRef } from 'vue'
import type { App } from 'vue'
import { defineStore, getActivePinia } from 'pinia'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { t } from '@rocks/core/text'
import type { UpdateResult, UpdaterState } from '@rocks/core/data'
import type { LayerRow, NearRow, PlacesStore, UserStore } from '@rocks/core/ports'
import { DataUpdateJob } from '@rocks/core/sync/dataUpdateJob'
import type { SyncJob, SyncReason } from '@rocks/core/sync'
import { useServices } from '~/composables/useServices'
import { fmtMegabytes, noticeTexts } from '~/components/data/updateWords'
import { openMemoryUser, readBundledManifest } from '~/lib/data/bundled'
import { DataService } from '~/lib/data/dataService'
import type { GonePlace, UpdateNotice } from '~/lib/data/dataService'
import { useMarksStore } from './marks'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

/** What the store needs of the account side's sync access (lib/account/access.ts SyncAccess). */
export interface DataSyncAccess {
  registerJob(job: SyncJob): () => void
}

export const useDataStore = defineStore('data', () => {
  const { storage, installer, points, clock, log, config, network, appLife, photoFiles } = useServices()
  // taken now, so they are this app's stores whatever Pinia is active when an update ends
  const ui = useUiStore()
  const settingsStore = useSettingsStore()
  const marks = useMarksStore()

  const places = shallowRef<PlacesStore | null>(null)
  const user = shallowRef<UserStore | null>(null)
  const update = shallowRef<UpdaterState>({ kind: 'Idle' })
  const lastResult = shallowRef<UpdateResult | null>(null)
  const dataVersion = ref('')
  const dataDate = ref('')
  const count = ref(0)
  const sizeBytes = ref<number | null>(null)
  const userInMemory = ref(false)
  const needsNewerApp = ref(false)
  /** Counts every replacement of the places, so a store that caches row numbers (they are valid only inside one data version) reloads. */
  const changes = ref(0)
  /** The saved places that left the map and the uncertain relinks, as last read (`refreshGone`). */
  const gone = shallowRef<readonly GonePlace[]>([])

  function sync(): void {
    places.value = service.places
    user.value = service.user
    update.value = service.update
    lastResult.value = service.lastResult
    dataVersion.value = service.places?.info.dataVersion ?? ''
    dataDate.value = service.places?.info.dataDate ?? ''
    count.value = service.active?.current.places ?? 0
    sizeBytes.value = service.sizeBytes
    userInMemory.value = service.userInMemory
    needsNewerApp.value = service.needsNewerApp
    if (changes.value !== service.changes) {
      changes.value = service.changes
      // what the person saved may have moved to other ids (a reconcile, a relink): the lists read them again
      if (marks.ready) void marks.load().catch((e) => log.warn('data', 'the saved places could not be read again', { error: String(e) }))
    }
  }

  function told(n: UpdateNotice): void {
    for (const text of noticeTexts(n)) ui.toast(text)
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
    autoDownload: () => (settingsStore.values.dataMode === 'ask' ? 'ask' : 'unmetered'),
    meteredHint: async () => (await network.status()).type === 'cellular',
    onUpdated: told,
    photoFiles,
  })

  // The connection turning metered stops an automatic download (the offer stays).
  network.onChange((s) => void service.networkChanged(s).catch(() => undefined))

  /**
   * An automatic check (the job's). When it ends with an offer the person did not ask for (on mobile data, or "Ask me
   * first"), the snackbar offers it with "Update now" (ux.md S-19). Without a data address there is nothing to check.
   */
  async function autoCheck(): Promise<void> {
    if (config.dataUrl === '') return
    await service.check({ manual: false })
    const s = service.update
    if (s.kind === 'Available') {
      ui.toast(t('data.available', { size: fmtMegabytes(s.downloadBytes) }), { label: t('data.update'), run: () => void download() })
    }
  }

  const job = new DataUpdateJob({ target: { check: () => autoCheck(), lastCheckAt: () => service.lastCheckAt() }, clock })

  // ---- who runs the job: the sync engine once registered, else the store at start and on each return ----------
  let unregister: (() => void) | null = null
  let ownChecks: (() => void) | null = null
  let opened = { places: false, user: false }

  function stopOwnChecks(): void {
    ownChecks?.()
    ownChecks = null
  }

  /** Puts the data-update job on the sync engine (through the account side). The store's own checks stop. */
  function registerSync(access: DataSyncAccess): void {
    stopOwnChecks()
    unregister?.()
    unregister = access.registerJob(job)
  }

  async function runOwn(reason: SyncReason): Promise<void> {
    if (unregister !== null) return
    try {
      if (!(await network.status()).online) return
      await job.run({ reason, online: true })
    } catch (e) {
      log.warn('data', 'the check for new places did not run', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /**
   * The account side's sync access (lib/account/access.ts), when the app provides it. The boot plugin provides it after
   * this store is made (lib/boot/wire.ts makes the stores first), so it is looked up in the app's context when the places
   * and the user database are open, not when the store is set up. Null in tests that provide none.
   */
  const app = (getActivePinia() as unknown as { _a?: App } | undefined)?._a
  function accountSync(): DataSyncAccess | null {
    if (app === undefined) return null
    try {
      return app.runWithContext(() => inject(ACCOUNT_ACCESS_KEY, null))?.sync ?? null
    } catch {
      return null
    }
  }

  function startOwnChecks(): void {
    if (unregister !== null || ownChecks !== null || !opened.places || !opened.user) return
    const access = accountSync()
    if (access !== null) {
      registerSync(access)
      return
    }
    ownChecks = appLife.onForeground(() => void runOwn('foreground'))
    void runOwn('start')
  }

  async function bootOpen(onProgress: (p: number) => void) {
    const r = await service.bootOpen(onProgress)
    opened = { ...opened, places: true }
    startOwnChecks()
    return r
  }
  async function bootOpenPrevious() {
    const r = await service.bootOpenPrevious()
    opened = { ...opened, places: true }
    startOwnChecks()
    return r
  }
  async function bootInstallBundled(onProgress: (p: number) => void) {
    const r = await service.bootInstallBundled(onProgress)
    opened = { ...opened, places: true }
    startOwnChecks()
    return r
  }
  async function openUser() {
    const u = await service.openUser()
    opened = { ...opened, user: true }
    startOwnChecks()
    return u
  }
  async function openUserInMemory() {
    const u = await service.openUserInMemory()
    opened = { ...opened, user: true }
    startOwnChecks()
    return u
  }

  // ---- the person's actions ------------------------------------------------------------------------------------

  function download(): Promise<void> {
    return service.download()
  }

  /** "Try again" after a failure: a check, and the download it offers (the person asked for it, so on any connection). */
  async function retry(): Promise<void> {
    await service.check({ manual: true })
    if (service.update.kind === 'Available') await service.download()
  }

  async function refreshGone(): Promise<void> {
    try {
      gone.value = await service.gonePlaces()
    } catch (e) {
      log.warn('data', 'the places that left the map could not be read', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  async function keepGone(id: string): Promise<void> {
    await service.keepGone(id)
    await refreshGone()
  }

  async function confirmLink(oldId: string): Promise<void> {
    await service.confirmLink(oldId)
    await refreshGone()
  }

  /** "Relink" (and "No, choose another", with the guessed place as `from`). Says "Relinked to …". */
  async function relinkGone(oldId: string, newId: string, from?: string): Promise<void> {
    await service.relinkGone(oldId, newId, from)
    const row = await service.places?.byId(newId)
    await refreshGone()
    if (row) ui.toast(t('data.gone.relinked', { name: row.name }))
  }

  const nearby = (at: { lat5: number; lon5: number }): Promise<NearRow[]> => service.nearby(at)

  const layers = computed<readonly LayerRow[]>(() => places.value?.info.layers ?? [])
  const open = computed(() => places.value !== null)
  /** True while an update is being fetched, checked or switched in. */
  const busy = computed(() => ['Checking', 'Staging', 'Reconciling', 'Switching', 'Cleaning'].includes(update.value.kind))

  return {
    places, user, layers, open, busy, update, lastResult, dataVersion, dataDate, count, sizeBytes, userInMemory, needsNewerApp, changes, gone,
    // start-up (lib/boot/wire.ts)
    bootOpen,
    bootOpenPrevious,
    bootInstallBundled,
    openUser,
    openUserInMemory,
    resetPlaces: () => service.resetPlaces(),
    resetUser: () => service.resetUser(),
    placeLatLon: (id: string) => service.placeLatLon(id),
    // a step after each swap of the places, before the stores read them (the account side's added places, new-places.md 3.4)
    addSwapHook: (hook: (p: PlacesStore) => Promise<void>) => service.addSwapHook(hook),
    // the points file for the map's clustering
    loadPoints: () => points.load(),
    // updates (automatic once a day through the data-update job; "Check for updates" is manual)
    registerSync,
    check: (o?: { manual?: boolean }) => service.check(o),
    download,
    retry,
    cancel: () => service.cancel(),
    // places that left the map
    refreshGone,
    keepGone,
    confirmLink,
    relinkGone,
    nearby,
  }
})
