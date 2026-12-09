export type BackAction = 'close-layer' | 'confirm-guard' | 'router-back' | 'go-map' | 'minimize'

/**
 * What the Android back button (or Escape in a browser) does (architecture.md 7.3).
 * With layers open the top layer decides; without any, the route does.
 */
export function backAction(s: {
  layers: number
  topGuarded: boolean
  routeIsMap: boolean
  canGoBack: boolean
}): BackAction {
  if (s.layers > 0) return s.topGuarded ? 'confirm-guard' : 'close-layer'
  if (s.routeIsMap) return 'minimize'
  return s.canGoBack ? 'router-back' : 'go-map'
}
