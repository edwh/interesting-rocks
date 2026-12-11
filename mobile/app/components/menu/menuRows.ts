// The rows of the Menu (ux.md S-02) as plain data: which rows there are, their words and whether one needs
// attention. A row whose screen does not exist in this build is left out, so the Menu never offers a door that
// opens nothing (alerts, reports and sign-in arrive with later milestones and their rows appear with them).
// text-keys: menu.alerts_open menu.alerts_exploring menu.alerts_ready menu.alerts_problem
import { ROUTE } from '@rocks/core/nav'
import type { AlertMode } from '@rocks/core/ports'
import { fmtNumber } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { SetupState } from '~/lib/alerts/setup'

export type AlertsState = 'off' | 'open' | 'exploring' | 'ready' | 'problem'

/**
 * What the alerts row says: what is happening now, not the mode chosen (ux.md S-02). Exploring is named only while it
 * runs; chosen but stopped, or with its set-up unfinished, it is ready to start.
 */
export function alertsMenuState(mode: AlertMode, st: SetupState): AlertsState {
  if (mode === 'off') return 'off'
  if (mode === 'exploring') {
    if (st === 'running') return 'exploring'
    if (st === 'unavailable') return 'off'
    if (st === 'paused' || st.endsWith('_refused') || st === 'location_approximate' || st === 'location_services_off') return 'problem'
    return 'ready'
  }
  return st === 'location_refused' || st === 'location_approximate' ? 'problem' : 'open'
}

export interface MenuState {
  alerts: AlertsState
  visited: number
  wanted: number
  /** Reports waiting to be sent. */
  waiting: number
  /** Reports sent and not withdrawn: counted when none waits, so a sent report never reads as "None yet". */
  sent: number
  /** A report has failed for good and needs the person. */
  reportFailed: boolean
  /** The signed-in address, or null when signed out. */
  email: string | null
  /** The server has adding places switched on (features.places): the row Add a place shows (new-places.md 2.1). */
  placesOn?: boolean
}

export interface MenuRow {
  /** Test id and key: `menu-alerts`, `menu-places` and so on (the text key with the dot made a hyphen). */
  id: 'alerts' | 'places' | 'add_place' | 'reports' | 'account' | 'settings'
  icon: string
  label: string
  sub: string
  /** The screen the row opens; empty for a row that starts something instead (`action`). */
  route: string
  /** Add a place is not a screen of its own: the row starts it over the map (ux.md S-26 "The way in"). */
  action?: 'add_place'
  /** A small filled dot in the warning colour, with the words as well. */
  problem: boolean
  /** The line is an email address: one line, shortened in the middle when long (EmailAddress, as the Settings row). */
  email?: boolean
}

const ALERTS_SUB: Readonly<Record<AlertsState, Parameters<typeof t>[0]>> = {
  off: 'menu.alerts_off',
  open: 'menu.alerts_open',
  exploring: 'menu.alerts_exploring',
  ready: 'menu.alerts_ready',
  problem: 'menu.alerts_problem',
}

/** The words under "Nearby alerts" in the menu and in Settings for one alerts state. */
export const alertsSub = (s: AlertsState): string => t(ALERTS_SUB[s])

/** The words under My reports: what waits to be sent, else how many were sent, else none yet. */
function reportsSub(s: MenuState): string {
  if (s.waiting === 1) return t('menu.reports_waiting_one')
  if (s.waiting > 1) return t('menu.reports_waiting_other', { n: fmtNumber(s.waiting) })
  if (s.sent === 1) return t('menu.reports_sent_one')
  if (s.sent > 1) return t('menu.reports_sent_other', { n: fmtNumber(s.sent) })
  return t('menu.reports_none')
}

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
    ...(s.placesOn === true
      ? [{ id: 'add_place' as const, icon: 'plus', label: t('menu.add_place'), sub: t('menu.add_place_sub'), route: '', action: 'add_place' as const, problem: false }]
      : []),
    {
      id: 'reports', icon: 'list', label: t('menu.reports'),
      sub: reportsSub(s),
      route: ROUTE.REPORTS, problem: s.reportFailed,
    },
    s.email === null
      ? { id: 'account', icon: 'info', label: t('menu.account_out'), sub: t('menu.account_out_sub'), route: ROUTE.SIGNIN, problem: false }
      : { id: 'account', icon: 'info', label: t('menu.account_in'), sub: t('menu.account_in_sub', { email: s.email }), route: ROUTE.ACCOUNT, problem: false, email: true },
    { id: 'settings', icon: 'settings', label: t('menu.settings'), sub: '', route: ROUTE.SETTINGS, problem: false },
  ]
  return rows.filter((r) => r.action !== undefined || routeExists(r.route))
}
