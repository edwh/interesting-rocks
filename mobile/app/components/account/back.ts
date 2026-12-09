// Leaving an account route. The arrow pops one route, as the Back button does (ux.md 1.2); a page reached directly (a sign-in
// link, a restored process) has nothing below it, so it goes to its parent instead.
import type { Router } from 'vue-router'
import { ROUTE } from '~/lib/routes'

/** The screen below each account route when there is no history to pop. */
export const PARENT: Readonly<Record<string, string>> = {
  [ROUTE.SIGNIN]: ROUTE.MAP,
  [ROUTE.ACCOUNT]: ROUTE.MAP,
  [ROUTE.ACCOUNT_DELETE]: ROUTE.ACCOUNT,
}

export function goBack(router: Pick<Router, 'back' | 'replace'>, from: string, historyBack: unknown): void {
  if (typeof historyBack === 'string' && historyBack !== '') {
    router.back()
    return
  }
  void router.replace(PARENT[from] ?? ROUTE.MAP)
}
