// Leaving a route under Settings. The arrow pops one route, as the Back button does (ux.md 1.2 row 6); a page
// reached directly (a link, a restored process) has nothing below it, so it goes to its parent instead.
import type { Router } from 'vue-router'
import { ROUTE } from '~/lib/routes'
import type { RoutePattern } from '~/lib/routes'

/** The screen below each settings route when there is no history to pop. */
export const PARENT: Partial<Record<RoutePattern, RoutePattern>> = {
  [ROUTE.SETTINGS]: ROUTE.MAP,
  [ROUTE.SETTINGS_DATA]: ROUTE.SETTINGS,
  [ROUTE.SETTINGS_ABOUT]: ROUTE.SETTINGS,
  [ROUTE.SETTINGS_CREDITS]: ROUTE.SETTINGS_ABOUT,
  [ROUTE.SETTINGS_LICENCES]: ROUTE.SETTINGS_ABOUT,
  [ROUTE.SETTINGS_PRIVACY]: ROUTE.SETTINGS_ABOUT,
  [ROUTE.SETTINGS_RULES]: ROUTE.SETTINGS_ABOUT,
  [ROUTE.SETTINGS_SUGGEST]: ROUTE.SETTINGS_ABOUT,
  [ROUTE.SETTINGS_DEVELOPER]: ROUTE.SETTINGS_ABOUT,
}

/** Pops one route when the router's history has one below, otherwise replaces this route with its parent. */
export function goBack(router: Pick<Router, 'back' | 'replace'>, from: RoutePattern, historyBack: unknown): void {
  if (typeof historyBack === 'string' && historyBack !== '') {
    router.back()
    return
  }
  void router.replace(PARENT[from] ?? ROUTE.MAP)
}
