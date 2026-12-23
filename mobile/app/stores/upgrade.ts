// The oldest app the server works with (REQ-26, docs/app/app-versions.md; core/src/upgrade). Loaded at the very start, so
// a version the server has refused opens on the Update screen even with no connection. The account step of stage B
// gives it the question to ask (E53) and the 426s the server gives; from then it asks at start, when the app comes back
// to the foreground and when the phone comes back online, at most every six hours, and never with no connection.
import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { AppVersionResponse } from '@rocks/core/api'
import type { Cancel } from '@rocks/core/ports'
import { storeUrl, UpgradeGate } from '@rocks/core/upgrade'
import { useServices } from '~/composables/useServices'
import { nativePlatform } from '~/lib/adapters/env'

export const useUpgradeStore = defineStore('upgrade', () => {
  const { prefs, clock, config, appLife, network, links, log } = useServices()
  const gate = new UpgradeGate({ prefs, clock, version: config.version })
  /** Only the Update screen shows, and nothing else can be used. */
  const blocked = ref(false)
  /** The newer version the line mentions, or null. */
  const newer = ref<string | null>(null)
  gate.subscribe((s) => {
    blocked.value = s.blocked
    newer.value = s.newer
  })

  let loading: Promise<unknown> | null = null
  /** Reads what is kept. Never throws: a phone whose preferences cannot be read starts as if nothing was kept. */
  function load(): Promise<unknown> {
    loading ??= gate.load().catch((e: unknown) => log.warn('upgrade', 'could not read what was kept', { error: String(e) }))
    return loading
  }

  let ask: (() => Promise<AppVersionResponse>) | null = null
  let cancels: Cancel[] = []
  /** Is the phone online? A phone whose status cannot be read is taken to be online, as before. */
  async function online(): Promise<boolean> {
    return network.status().then((s) => s.online, () => true)
  }
  /**
   * Asks the rule now, unless it was read in the last six hours (force: ask anyway). With no connection it asks nobody:
   * a first start offline sends nothing at all (BE-OFFLINE-06), and coming back online asks then.
   */
  async function check(force = false): Promise<void> {
    if (ask === null) return
    await load()
    if (!(await online())) return
    await gate.check(ask, { force })
  }
  /** From the account step: how to ask, and the start of the checks. */
  function attach(a: () => Promise<AppVersionResponse>): void {
    ask = a
    for (const c of cancels) c()
    cancels = [
      appLife.onForeground(() => void check()),
      network.onChange((s) => {
        if (s.online) void check()
      }),
    ]
    void check()
  }
  /** A request was answered 426 upgrade_required. */
  function refused(): void {
    void load().then(() => gate.refused())
  }
  function dismiss(): void {
    void gate.dismiss()
  }
  /** The store's page for the app (ux.md S-28). */
  function openStore(): void {
    const url = storeUrl(nativePlatform(), config.appId)
    void links.openExternal(url).catch((e: unknown) => log.warn('upgrade', 'could not open the store', { error: String(e) }))
  }

  return { blocked, newer, load, attach, check, refused, dismiss, openStore }
})
