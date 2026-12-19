// The layer constants (ux.md section 1.4) and the one function that decides what the Android back button does.
import { backAction, LAYER, LAYER_KIND, ROUTE } from '@rocks/core/nav'
import type { BackAction, LayerKind, LayerStyle } from '@rocks/core/nav'

export { LAYER, LAYER_KIND }
export type { LayerKind, LayerStyle }

/** What a back press did, for the tests and the debug beacon. */
export interface BackResult {
  action: BackAction
  /** The layer that was closed or asked about, when the action concerned one. */
  layer?: string
}

/** The pieces pressBack needs, passed in so it can be tested without Vue. */
export interface BackDeps {
  layers: {
    depth(): number
    topKind(): string | undefined
    topGuarded(): boolean
    closeTop(): void
    askGuard(): Promise<void>
  }
  route: { path(): string; canGoBack(): boolean }
  router: { back(): void; replace(path: string): void | Promise<unknown> }
  appLife: { minimize(): Promise<void> }
  /** The Update screen is up (S-28): back only sends the app to the background. */
  blocked?: () => boolean
}

/** The Android back button, and Escape in a browser: the same rule (architecture.md 7.3). */
export async function pressBack(d: BackDeps): Promise<BackResult> {
  if (d.blocked?.() === true) {
    await d.appLife.minimize()
    return { action: 'minimize' }
  }
  const action = backAction({
    layers: d.layers.depth(),
    topGuarded: d.layers.topGuarded(),
    routeIsMap: d.route.path() === ROUTE.MAP,
    canGoBack: d.route.canGoBack(),
  })
  const layer = d.layers.topKind()
  switch (action) {
    case 'confirm-guard':
      await d.layers.askGuard()
      return { action, layer }
    case 'close-layer':
      d.layers.closeTop()
      return { action, layer }
    case 'router-back':
      d.router.back()
      return { action }
    case 'go-map':
      await d.router.replace(ROUTE.MAP)
      return { action }
    case 'minimize':
      await d.appLife.minimize()
      return { action }
  }
}
