import { describe, expect, it } from 'vitest'
import { ROUTE } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { alertsMenuState, menuRows } from './menuRows'
import type { MenuState } from './menuRows'

const all = () => true
const state = (o: Partial<MenuState> = {}): MenuState => ({ alerts: 'off', visited: 12, wanted: 5, waiting: 0, sent: 0, reportFailed: false, email: null, ...o })
const sub = (rows: ReturnType<typeof menuRows>, id: string) => rows.find((r) => r.id === id)?.sub

describe('menu rows', () => {
  it('AU-MENU-01 the alerts row says what each alerts state is, and only the problem state has a dot [REQ-03]', () => {
    expect(sub(menuRows(state({ alerts: 'off' }), all), 'alerts')).toBe(t('menu.alerts_off'))
    expect(sub(menuRows(state({ alerts: 'open' }), all), 'alerts')).toBe(t('menu.alerts_open'))
    expect(sub(menuRows(state({ alerts: 'exploring' }), all), 'alerts')).toBe(t('menu.alerts_exploring'))
    const problem = menuRows(state({ alerts: 'problem' }), all).find((r) => r.id === 'alerts')
    expect(problem?.sub).toBe(t('menu.alerts_problem'))
    expect(problem?.problem).toBe(true)
    expect(menuRows(state(), all).filter((r) => r.problem)).toHaveLength(0)
  })

  it('AU-MENU-05 the alerts row says what is happening now, not the chosen mode: exploring only while it runs, ready to start when it is stopped [REQ-12]', () => {
    expect(alertsMenuState('exploring', 'running')).toBe('exploring')
    for (const st of ['ready', 'needs_disclosure', 'needs_notifications', 'needs_location', 'needs_data'] as const) {
      expect(alertsMenuState('exploring', st), st).toBe('ready')
    }
    for (const st of ['paused', 'notifications_refused', 'location_refused', 'location_approximate', 'location_services_off'] as const) {
      expect(alertsMenuState('exploring', st), st).toBe('problem')
    }
    expect(alertsMenuState('exploring', 'unavailable')).toBe('off')
    expect(alertsMenuState('off', 'off')).toBe('off')
    expect(alertsMenuState('whileOpen', 'open')).toBe('open')
    expect(alertsMenuState('whileOpen', 'location_refused')).toBe('problem')
    expect(sub(menuRows(state({ alerts: 'ready' }), all), 'alerts')).toBe('Ready to start')
    expect(sub(menuRows(state({ alerts: 'exploring' }), all), 'alerts')).toBe('Exploring')
    expect(sub(menuRows(state({ alerts: 'open' }), all), 'alerts')).toBe('On while the app is open')
    expect(menuRows(state({ alerts: 'ready' }), all).find((r) => r.id === 'alerts')?.problem).toBe(false)
  })

  it('AU-MENU-06 with nothing waiting the reports row counts the reports sent, and says None yet only when there are none [REQ-08]', () => {
    expect(sub(menuRows(state({ waiting: 0, sent: 1 }), all), 'reports')).toBe('1 sent')
    expect(sub(menuRows(state({ waiting: 0, sent: 3 }), all), 'reports')).toBe('3 sent')
    expect(sub(menuRows(state({ waiting: 2, sent: 3 }), all), 'reports')).toBe('2 waiting to send')
    expect(sub(menuRows(state({ waiting: 0, sent: 0 }), all), 'reports')).toBe(t('menu.reports_none'))
  })

  it('AU-MENU-02 the places row counts visited and the list, the reports row counts what waits and a failed report has the dot [REQ-03][REQ-09]', () => {
    const rows = menuRows(state({ visited: 1234, wanted: 0 }), all)
    expect(sub(rows, 'places')).toBe('1,234 visited, 0 on your list')
    expect(sub(menuRows(state({ waiting: 0 }), all), 'reports')).toBe(t('menu.reports_none'))
    expect(sub(menuRows(state({ waiting: 1 }), all), 'reports')).toBe(t('menu.reports_waiting_one'))
    expect(sub(menuRows(state({ waiting: 4 }), all), 'reports')).toBe('4 waiting to send')
    expect(menuRows(state({ reportFailed: true }), all).find((r) => r.id === 'reports')?.problem).toBe(true)
  })

  it('AU-MENU-03 signed out the row reads Sign in, signed in it shows the address and opens the account [REQ-03]', () => {
    const out = menuRows(state(), all).find((r) => r.id === 'account')
    expect([out?.label, out?.sub, out?.route]).toEqual([t('menu.account_out'), t('menu.account_out_sub'), ROUTE.SIGNIN])
    const inn = menuRows(state({ email: 'ann@example.org' }), all).find((r) => r.id === 'account')
    expect([inn?.label, inn?.sub, inn?.route]).toEqual([t('menu.account_in'), 'ann@example.org', ROUTE.ACCOUNT])
  })

  it('AU-MENU-04 a row whose screen is not in this build is left out, in the design order [REQ-03]', () => {
    const only = new Set<string>([ROUTE.PLACES, ROUTE.SETTINGS])
    expect(menuRows(state(), (p) => only.has(p)).map((r) => r.id)).toEqual(['places', 'settings'])
    expect(menuRows(state(), all).map((r) => r.id)).toEqual(['alerts', 'places', 'reports', 'account', 'settings'])
  })
})
