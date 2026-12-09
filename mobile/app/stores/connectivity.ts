// Connectivity (architecture.md 5.2, D-ARCH-09). The network port's word is a hint; only the outcome of a real
// request says whether the server is reachable. Nothing is saved.
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@rocks/core/text'
import type { Cancel, NetStatus } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { useUiStore } from './ui'

/** Offline for longer than this earns a "You are back online." snackbar (ux.md S-24). */
const BACK_ONLINE_AFTER_MS = 60_000

export const useConnectivityStore = defineStore('connectivity', () => {
  const { network, appLife, clock, log } = useServices()
  const ui = useUiStore()
  const online = ref(true)
  const type = ref<NetStatus['type']>('unknown')
  /** true after any successful server call; false after unreachable, timeout or a lost connection; unknown after foreground. */
  const reachable = ref<boolean | 'unknown'>('unknown')
  const lastServerOkAt = ref<number | null>(null)
  let lostAt: number | null = null
  let cancels: Cancel[] = []

  const showOffline = computed(() => !online.value || reachable.value === false)

  function lose(): void {
    lostAt ??= clock.now()
  }
  function regain(): void {
    if (lostAt !== null && clock.now() - lostAt > BACK_ONLINE_AFTER_MS) ui.toast(t('net.back_online'))
    lostAt = null
  }

  function take(s: NetStatus): void {
    const was = online.value
    online.value = s.online
    type.value = s.type
    if (!s.online) {
      reachable.value = false
      lose()
    } else if (!was) {
      reachable.value = 'unknown'
      regain()
    }
  }

  async function start(): Promise<void> {
    stop()
    try {
      take(await network.status())
    } catch (e) {
      log.warn('network', 'status could not be read, assuming online', { error: e instanceof Error ? e.message : String(e) })
    }
    cancels = [network.onChange(take), appLife.onForeground(() => (reachable.value = 'unknown'))]
  }

  function stop(): void {
    for (const c of cancels) c()
    cancels = []
  }

  function noteServerOk(): void {
    reachable.value = true
    lastServerOkAt.value = clock.now()
    if (online.value) regain()
  }
  function noteServerFailure(kind: 'unreachable' | 'timeout'): void {
    log.info('network', 'server not reachable', { kind })
    reachable.value = false
    lose()
  }

  return { online, type, reachable, lastServerOkAt, showOffline, start, stop, noteServerOk, noteServerFailure }
})
