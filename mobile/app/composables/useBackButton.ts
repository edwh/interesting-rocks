import { onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { pressBack } from '~/lib/layers'
import type { BackDeps, BackResult } from '~/lib/layers'
import { useUiStore } from '~/stores/ui'
import { useUpgradeStore } from '~/stores/upgrade'
import { useServices } from './useServices'

/**
 * The Android back button as a stack of layers (architecture.md 7.3, ux.md 1.2): the top layer closes first, then a
 * route pops, then the map goes to the background. The browser has no back-button event; Escape does the layers
 * (LayerHost). Returns `press`, the same function the test seam's `pressBack` calls.
 */
export function useBackButton(): { press: () => Promise<BackResult> } {
  const ui = useUiStore()
  const router = useRouter()
  const route = useRoute()
  const { appLife } = useServices()
  const upgrade = useUpgradeStore()

  const deps = (): BackDeps => ({
    layers: {
      depth: () => ui.depth,
      topKind: () => ui.top?.kind,
      topGuarded: () => ui.topGuarded(),
      closeTop: () => void ui.closeTop(),
      askGuard: () => ui.askGuard(),
    },
    route: { path: () => route.path, canGoBack: () => ui.routeDepth > 0 },
    router: { back: () => router.back(), replace: (p) => router.replace(p) },
    appLife,
    blocked: () => upgrade.blocked,
  })
  const press = (): Promise<BackResult> => pressBack(deps())

  let stop: (() => void) | null = null
  onMounted(() => {
    stop = appLife.onBack(() => void press())
  })
  onBeforeUnmount(() => stop?.())
  return { press }
}
