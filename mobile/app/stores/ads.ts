// The advertisement slot's state (REQ-18, decisions.md I-21). Thin: reading the list, choosing and the job's timing are
// core's (core/src/ads); fetching and keeping are the ads port's. This holds what the slot shows (`fill`), whether the
// slot is held away by a screen that must have none (a permission explanation), and starts the `ads` job: on the sync
// engine when the account side provides one, and always once itself at start, because the engine's start pass may have
// run before the slot existed (the job makes one fetch of the two).
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { AdsJob, adImageUrl, chooseFill, ROTATE_MS } from '@rocks/core/ads'
import type { Ad, SlotFill } from '@rocks/core/ads'
import type { AdsRefresh, Cancel } from '@rocks/core/ports'
import type { SyncJob, SyncReason } from '@rocks/core/sync'
import { useServices } from '~/composables/useServices'
import { useAdNetworkStore } from './adNetwork'

/** What the store needs of the account side's sync access (lib/account/access.ts SyncAccess). */
export interface AdsSyncAccess {
  registerJob(job: SyncJob): () => void
}

export const useAdsStore = defineStore('ads', () => {
  const { ads: port, clock, network, config, log, appLife, beacon } = useServices()

  /** The good entries of the kept list, or null when there is none. */
  const kept = shallowRef<readonly Ad[] | null>(null)
  const online = ref(true)
  /** The clock as last read: moved on every turn, so the choice follows the rotation and the day. */
  const nowMs = ref(clock.now())
  const started = ref(false)
  let cancels: Cancel[] = []
  let unregister: (() => void) | null = null

  // The network's banner, when it is on the screen over the slot, goes first (decision I-38).
  const adNetwork = useAdNetworkStore()
  const fill = computed<SlotFill>(() =>
    chooseFill({
      online: online.value,
      list: config.dataUrl === '' ? null : kept.value,
      nowMs: nowMs.value,
      offsetMinutes: clock.offsetMinutes(nowMs.value),
      networkShown: adNetwork.shown,
    }),
  )
  function took(r: AdsRefresh): void {
    if (r.kind === 'updated') kept.value = r.list.ads
    else if (r.kind === 'none') kept.value = null
    beacon.emit('ads-list', { outcome: r.kind, n: kept.value?.length ?? 0 })
  }

  async function refresh(): Promise<void> {
    took(await port.refresh())
  }

  const job = new AdsJob({ target: { refresh, lastFetchAt: () => port.lastFetchAt() }, clock })

  async function runOwn(reason: SyncReason): Promise<void> {
    try {
      if (!(await network.status()).online) return
      await job.run({ reason, online: true })
    } catch (e) {
      log.warn('ads', 'the list of advertisements was not fetched', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /**
   * Starts the slot's work once: the kept list, the connection, the turn of the clock and the job. Called by the slot
   * when it first shows; later calls do nothing.
   */
  async function start(access: AdsSyncAccess | null): Promise<void> {
    if (started.value) return
    started.value = true
    try {
      kept.value = (await port.kept())?.ads ?? null
    } catch {
      kept.value = null
    }
    try {
      online.value = (await network.status()).online
    } catch {
      online.value = true
    }
    cancels.push(
      network.onChange((s) => {
        online.value = s.online
        if (s.online && unregister === null) void runOwn('online')
      }),
      clock.every(ROTATE_MS, () => {
        nowMs.value = clock.now()
      }),
    )
    if (access !== null) {
      try {
        unregister = access.registerJob(job)
      } catch (e) {
        log.warn('ads', 'the ads job could not be registered', { error: e instanceof Error ? e.message : String(e) })
      }
    }
    if (unregister === null) cancels.push(appLife.onForeground(() => void runOwn('foreground')))
    nowMs.value = clock.now()
    await runOwn('start')
  }

  /** For tests and a sign-out of everything: stop listening and take the job off the engine. */
  function stop(): void {
    for (const c of cancels) c()
    cancels = []
    unregister?.()
    unregister = null
    started.value = false
  }

  /** The picture's address under the data address. */
  const imageUrl = (ad: Ad): string | null => (ad.image === undefined || config.dataUrl === '' ? null : adImageUrl(config.dataUrl, ad.image))

  return { fill, kept, online, started, start, stop, imageUrl, refresh }
})

/**
 * The screens that must show no advertisement while they are open (I-21: the permission explanations). Apart from the
 * ads store so that such a screen needs no services: it takes a hold and releases it when it closes.
 */
export const useAdHoldsStore = defineStore('adHolds', () => {
  const holds = ref(0)
  const held = computed(() => holds.value > 0)

  /** Holds the slot away. Returns the release (safe to call twice). */
  function hold(): () => void {
    holds.value++
    let released = false
    return () => {
      if (released) return
      released = true
      holds.value--
    }
  }

  return { held, hold }
})
