// SEAM: words and routes for the screens that arrive in later milestones (decisions.md build order): Nearby alerts
// (M2), Account (M4) and Suggest a data source (M4). See LaterVersion.vue.
// text-keys: alerts.title alerts.status.off account.title settings.account_out error.noserver suggest.title suggest.lede
import type { Router } from 'vue-router'
import type { TextKey } from '@rocks/core/text'
import { ROUTE } from '~/lib/routes'

export type LaterWhat = 'alerts' | 'account' | 'suggest'

export const LATER_WORDS: Record<LaterWhat, { title: TextKey; body: TextKey[] }> = {
  alerts: { title: 'alerts.title', body: ['alerts.status.off'] },
  account: { title: 'account.title', body: ['settings.account_out', 'error.noserver'] },
  suggest: { title: 'suggest.title', body: ['suggest.lede', 'error.noserver'] },
}

export function isLaterWhat(x: unknown): x is LaterWhat {
  return x === 'alerts' || x === 'account' || x === 'suggest'
}

/** The stand-in page for a screen not built yet. */
export function laterPath(what: LaterWhat): string {
  return `${ROUTE.SETTINGS}/later/${what}`
}

/**
 * Where a Settings row for a later screen leads: the real screen once a page for it exists, the stand-in until
 * then. So building the alerts or account screen needs no change here.
 */
export function laterOr(router: Pick<Router, 'resolve'>, route: string, what: LaterWhat): string {
  return router.resolve(route).matched.length > 0 ? route : laterPath(what)
}
