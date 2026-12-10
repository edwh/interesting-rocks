// The identifiers ux.md section 1.4 owns. Every test and every component refers to these constants, so a
// rename is one edit. Router: hash mode (architecture.md 7.1), so paths are shown without the "#".

export const ROUTE = {
  MAP: '/',
  PLACES: '/places',
  REPORTS: '/reports',
  REPORT: '/reports/:id',
  SIGNIN: '/signin',
  ACCOUNT: '/account',
  ACCOUNT_DELETE: '/account/delete',
  ALERTS: '/alerts',
  ALERTS_LAYERS: '/alerts/layers',
  ALERTS_HELP: '/alerts/help',
  SETTINGS: '/settings',
  SETTINGS_DATA: '/settings/data',
  SETTINGS_ABOUT: '/settings/about',
  SETTINGS_CREDITS: '/settings/credits',
  SETTINGS_LICENCES: '/settings/licences',
  SETTINGS_PRIVACY: '/settings/privacy',
  SETTINGS_SUGGEST: '/settings/suggest',
  SETTINGS_DEVELOPER: '/settings/developer',
  /** The rules for photos (photos.md 9.3), from About while the server has photos on. */
  SETTINGS_RULES: '/settings/rules',
} as const

export type RoutePattern = (typeof ROUTE)[keyof typeof ROUTE]

/** Fills the `:name` parameters of a route pattern with encoded values. */
export function routePath(pattern: RoutePattern, params: Record<string, string> = {}): string {
  return pattern.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name]
    if (v === undefined) throw new Error(`routePath: missing parameter "${name}" for ${pattern}`)
    return encodeURIComponent(v)
  })
}
