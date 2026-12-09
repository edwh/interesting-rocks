// The sync engine's state for the screens (architecture.md 5.2): whether it is running, whether it is waiting for a sign-in or
// an update of the app, and one entry per job. The engine itself lives in lib/account/side.ts and persists nothing here.
// The registry is the list of jobs: a task registers its job through useAccountAccess().sync.registerJob.
import { computed, markRaw, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { Cancel } from '@rocks/core/ports'
import type { SyncEngine, SyncJob, SyncReason, SyncStatus } from '@rocks/core/sync'
import { SyncRegistry } from '~/lib/sync/registry'

const idle = (): SyncStatus => ({ running: false, retryAt: null, needsSignIn: false, needsUpgrade: false, lastRunAt: null, jobs: {} })

export const useSyncStore = defineStore('sync', () => {
  const registry = markRaw(new SyncRegistry())
  const status = shallowRef<SyncStatus>(idle())
  let cancel: Cancel | null = null

  const running = computed(() => status.value.running)
  /** A job found the person signed out: reports and marks wait for a sign-in. */
  const needsSignIn = computed(() => status.value.needsSignIn)
  /** The server refused for being too old: the outbox stops and keeps everything (ux.md S-24). */
  const needsUpgrade = computed(() => status.value.needsUpgrade)

  /** Follows an engine (stage B calls this once). */
  function attach(engine: SyncEngine): void {
    cancel?.()
    status.value = engine.status()
    cancel = engine.onStatus((s) => {
      status.value = s
    })
  }

  const trigger = (reason: SyncReason): void => registry.trigger(reason)
  const register = (job: SyncJob): (() => void) => registry.register(job)

  return { registry, status, running, needsSignIn, needsUpgrade, attach, trigger, register }
})
