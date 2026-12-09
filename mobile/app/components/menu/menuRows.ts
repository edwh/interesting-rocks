// The rows of the Menu (ux.md S-02) as plain data: which rows there are, their words and whether one needs
// attention. A row whose screen does not exist in this build is left out, so the Menu never offers a door that
// opens nothing (alerts, reports and sign-in arrive with later milestones and their rows appear with them).
// text-keys: menu.alerts_open menu.alerts_exploring menu.alerts_problem
import { ROUTE } from '@rocks/core/nav'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'

export type AlertsState = 'off' | 'open' | 'exploring' | 'problem'

export interface MenuState {
  alerts: AlertsState
  visited: number
  wanted: number
  /** Reports waiting to be sent. */
  waiting: number
  /** A report has failed for good and needs the person. */
  reportFailed: boolean
  /** The signed-in address, or null when signed out. */
  email: string | null
}

export interface MenuRow {
  /** Test id and key: `menu-alerts`, `menu-places` and so on (the text key with the dot made a hyphen). */
  id: 'alerts' | 'places' | 'reports' | 'account' | 'settings'
  icon: string
  label: string
  sub: string
  route: string
  /** A small filled dot in the warning colour, with the words as well. */
  problem: boolean
}

const ALERTS_SUB: Readonly<Record<AlertsState, Parameters<typeof t>[0]>> = {
  off: 'menu.alerts_off',
  open: 'menu.alerts_open',
  exploring: 'menu.alerts_exploring',
  problem: 'menu.alerts_problem',
}

/** The words under "Nearby alerts" in the menu and in Settings for one alerts state. */
export const alertsSub = (s: AlertsState): string => t(ALERTS_SUB[s])

export function menuRows(s: MenuState, routeExists: (path: string) => boolean): MenuRow[] {
  const rows: MenuRow[] = [
    {
      id: 'alerts', icon: 'compass', label: t('menu.alerts'), sub: t(ALERTS_SUB[s.alerts]), route: ROUTE.ALERTS,
      problem: s.alerts === 'problem',
    },
    {
      id: 'places', icon: 'star', label: t('menu.places'),
      sub: t('menu.places_sub', { visited: fmtNumber(s.visited), wanted: fmtNumber(s.wanted) }), route: ROUTE.PLACES, problem: false,
    },
    {
      id: 'reports', icon: 'list', label: t('menu.reports'),
      sub: s.waiting === 0 ? t('menu.reports_none') : s.waiting === 1 ? t('menu.reports_waiting_one') : t('menu.reports_waiting_other', { n: fmtNumber(s.waiting) }),
      route: ROUTE.REPORTS, problem: s.reportFailed,
    },
    s.email === null
      ? { id: 'account', icon: 'info', label: t('menu.account_out'), sub: t('menu.account_out_sub'), route: ROUTE.SIGNIN, problem: false }
      : { id: 'account', icon: 'info', label: t('menu.account_in'), sub: t('menu.account_in_sub', { email: s.email }), route: ROUTE.ACCOUNT, problem: false },
    { id: 'settings', icon: 'settings', label: t('menu.settings'), sub: '', route: ROUTE.SETTINGS, problem: false },
  ]
  return rows.filter((r) => routeExists(r.route))
}
