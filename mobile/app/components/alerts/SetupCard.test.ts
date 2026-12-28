import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { AlertStatus, PausedReason } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { alertsSetupState } from '~/lib/alerts/setup'
import type { SetupResult, SetupState } from '~/lib/alerts/setup'
import SetupCard from './SetupCard.vue'

const status = (over: Partial<AlertStatus> = {}): AlertStatus => ({
  state: 'off', pausedReason: null, startedAtMs: null, lastFixAtMs: null, lastAlertAtMs: null, watching: null, warnings: [], lastExit: null, dataVersion: null, engineVersion: 2, quietForSpeed: false, ...over,
})
const result = (state: SetupState, over: Partial<SetupResult> = {}): SetupResult => ({ state, disclosure: 'exploring', rationale: false, silencedChannel: null, ...over })

function card(setup: SetupResult, o: { status?: AlertStatus | null; units?: 'mi' | 'km'; busy?: 'requesting' | 'starting' | null; startProblem?: 'failed' | null; quietForSpeed?: boolean } = {}) {
  return mount(SetupCard, { props: { setup, status: o.status ?? null, units: o.units ?? 'mi', offsetMin: 0, busy: o.busy ?? null, startProblem: o.startProblem ?? null, quietForSpeed: o.quietForSpeed ?? false } })
}

describe('SetupCard', () => {
  const rows: [SetupState, string, string | null, string | null][] = [
    ['off', t('alerts.status.off'), null, null],
    ['unavailable', t('alerts.mode.unavailable'), null, null],
    ['notifications_refused', t('alerts.status.notifications_refused'), t('alerts.fix'), 'open_notification_settings'],
    ['location_refused', t('alerts.status.location_refused'), t('alerts.fix'), 'open_app_settings'],
    ['location_approximate', t('alerts.status.approx'), t('alerts.fix'), 'open_app_settings'],
    ['location_services_off', t('alerts.status.services_off'), t('alerts.fix'), 'open_location_settings'],
    ['needs_data', t('alerts.status.needs_data'), null, null],
    ['ready', t('alerts.status.ready'), t('alerts.start'), 'start'],
    ['open', t('alerts.status.open'), null, null],
  ]
  for (const [state, line, button, action] of rows) {
    it(`CT-ALERT-01 ${state} says its line and has ${button ?? 'no button'} [REQ-12]`, async () => {
      const w = card(result(state))
      expect(w.get('[data-testid=alerts-line]').text()).toBe(line)
      if (button === null) expect(w.find('[data-testid=alerts-primary]').exists()).toBe(false)
      else {
        const b = w.get('[data-testid=alerts-primary]')
        expect(b.text()).toBe(button)
        await b.trigger('click')
        expect(w.emitted('action')).toEqual([[action]])
      }
    })
  }

  it('CT-ALERT-02 the notification explanation and the location explainer come before their asks, each with its allow button [REQ-12][REQ-14]', async () => {
    const n = card(result('needs_notifications'))
    expect(n.get('[data-testid=alerts-explainer-title]').text()).toBe(t('alerts.notify.title'))
    expect(n.get('[data-testid=alerts-explainer-body]').text()).toBe(t('alerts.notify.body'))
    expect(n.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.notify.allow'))
    await n.get('[data-testid=alerts-primary]').trigger('click')
    expect(n.emitted('action')).toEqual([['request_notifications']])
    const l = card(result('needs_location'))
    expect(l.get('[data-testid=alerts-explainer-title]').text()).toBe(t('loc.explain_title'))
    expect(l.get('[data-testid=alerts-primary]').text()).toBe(t('loc.explain_allow'))
    await l.get('[data-testid=alerts-primary]').trigger('click')
    expect(l.emitted('action')).toEqual([['request_location']])
  })

  it('CT-ALERT-03 running shows Exploring, how many places within what, since when, each warning, and Stop [REQ-12]', async () => {
    const w = card(result('running'), {
      status: status({ state: 'running', startedAtMs: Date.UTC(2026, 11, 9, 10, 12), watching: { places: 12, withinM: 1609 }, warnings: ['battery_saver', 'no_fix_yet'] }),
    })
    expect(w.get('[data-testid=alerts-running]').text()).toBe(t('alerts.status.running'))
    expect(w.get('[data-testid=alerts-watching]').text()).toBe(t('alerts.status.watching_other', { n: 12, radius: t('alerts.status.radius_mi') }))
    expect(w.get('[data-testid=alerts-since]').text()).toBe(t('alerts.status.since', { time: '10:12' }))
    expect(w.findAll('[data-testid=alerts-warnings] li').map((x) => x.text())).toEqual([t('alerts.warn.battery_saver'), t('alerts.warn.no_fix_yet')])
    expect(w.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.stop'))
    await w.get('[data-testid=alerts-primary]').trigger('click')
    expect(w.emitted('action')).toEqual([['stop']])
  })

  it('CT-ALERT-58 the card names the nearest place watched, how far and which way, in the person\'s units; none while there is none [REQ-12][REQ-06]', () => {
    const running = (nearest: { id: string; name: string; distanceM: number; bearingDeg: number } | null, units: 'mi' | 'km' = 'mi') =>
      card(result('running'), { units, status: status({ state: 'running', watching: { places: 12, withinM: 1609, nearest } }) })
    const stone = { id: 'mss-zz_test01', name: 'Milestone, A99', distanceM: 630, bearingDeg: 315 }
    expect(running(stone).get('[data-testid=alerts-nearest]').text()).toBe('Nearest: Milestone, A99, 0.4\u00a0mi north-west.')
    expect(running(stone, 'km').get('[data-testid=alerts-nearest]').text()).toBe('Nearest: Milestone, A99, 630\u00a0m north-west.')
    expect(running(null).find('[data-testid=alerts-nearest]').exists()).toBe(false)
  })

  it('CT-ALERT-04 the watching line follows the count and the units: one, none, other; kilometres [REQ-12][REQ-06]', () => {
    const run = (places: number, units: 'mi' | 'km') => card(result('running'), { units, status: status({ state: 'running', watching: { places, withinM: 1 } }) }).get('[data-testid=alerts-watching]').text()
    expect(run(1, 'mi')).toBe('Watching 1 place within 1 mile.')
    expect(run(0, 'mi')).toBe('No places to watch within 1 mile.')
    expect(run(3, 'km')).toBe('Watching 3 places within 2 km.')
  })

  it('CT-ALERT-05 starting says Starting and the button waits [REQ-12]', () => {
    const w = card(result('running'), { status: status({ state: 'starting' }), busy: 'starting' })
    expect(w.get('[data-testid=alerts-running]').text()).toBe(t('alerts.status.starting'))
    expect(w.get('[data-testid=alerts-primary]').attributes('disabled')).toBeDefined()
  })

  const reasons: [PausedReason, string][] = [
    ['restarted', t('alerts.status.paused_restarted')],
    ['updated', t('alerts.status.paused_updated')],
    ['killed', t('alerts.status.paused_killed')],
    ['location_off_timeout', t('alerts.status.paused_location_off')],
    ['permission_location', t('alerts.status.paused_location_permission')],
    ['permission_notifications', t('alerts.status.paused_notifications_permission')],
    ['notifications_blocked', t('alerts.status.paused_notifications_blocked')],
    ['channel_blocked', t('alerts.status.paused_channel_blocked')],
    ['data_missing', t('alerts.status.paused_data_missing')],
    ['stopped_auto', t('alerts.status.paused_auto')],
  ]
  for (const [reason, line] of reasons) {
    it(`CT-ALERT-06 paused for ${reason} says its line and offers Carry on exploring [REQ-12]`, async () => {
      const w = card(result('paused'), { status: status({ state: 'paused', pausedReason: reason }) })
      expect(w.get('[data-testid=alerts-line]').text()).toBe(line)
      expect(w.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.resume'))
      await w.get('[data-testid=alerts-primary]').trigger('click')
      expect(w.emitted('action')).toEqual([['resume']])
      // only a kill offers the help link
      expect(w.find('[data-testid=alerts-help-link]').exists()).toBe(reason === 'killed')
    })
  }

  it('CT-ALERT-07 a stop from the phone list of active apps says so, and the help link is not offered [REQ-12]', () => {
    const w = card(result('paused'), { status: status({ state: 'paused', pausedReason: 'killed', lastExit: { atMs: 1, reason: 'user_requested' } }) })
    expect(w.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.user_stopped'))
    expect(w.find('[data-testid=alerts-help-link]').exists()).toBe(false)
  })

  it('CT-ALERT-08 a Start that failed says so under the card; refusals for good name the settings route only, with no ask button [REQ-12]', () => {
    const w = card(result('notifications_refused'), { startProblem: 'failed' })
    expect(w.get('[data-testid=alerts-problem]').text()).toBe(t('error.unknown'))
    expect(w.findAll('button')).toHaveLength(1)
    expect(w.get('[data-testid=alerts-primary]').attributes('data-action')).toBe('open_notification_settings')
  })

  it('CT-ALERT-09 the card is the one the set-up function picks for a real input [REQ-12]', () => {
    const r = alertsSetupState({
      mode: 'exploring',
      capabilities: { platform: 'android', backgroundService: true, nativeNotifications: true, canBuzz: true, playServices: true, debug: false, pluginVersion: 1, engineVersion: 2, sdkInt: 35 },
      disclosureVersion: 1,
      disclosureOpenVersion: 0,
      permissions: { notifications: 'granted', location: 'denied', locationServices: true, channels: null },
      dataReady: true,
      status: null,
      channel: 'buzz',
    })
    expect(card(r).get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.location_refused'))
  })

  it('CT-ALERT-53 a question refused once says in one sentence what is missing, with one button, Ask again, that asks it again [REQ-12][REQ-14]', async () => {
    const n = card(result('needs_notifications', { rationale: true }))
    expect(n.find('[data-testid=alerts-explainer-title]').exists()).toBe(false)
    expect(n.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.notifications_once'))
    expect(n.findAll('button')).toHaveLength(1)
    expect(n.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.ask_again'))
    await n.get('[data-testid=alerts-primary]').trigger('click')
    expect(n.emitted('action')).toEqual([['request_notifications']])

    const l = card(result('needs_location', { rationale: true }))
    expect(l.get('[data-testid=alerts-line]').text()).toBe(t('alerts.status.location_once'))
    expect(l.get('[data-testid=alerts-primary]').text()).toBe(t('alerts.ask_again'))
    await l.get('[data-testid=alerts-primary]').trigger('click')
    expect(l.emitted('action')).toEqual([['request_location']])
  })

  it('CT-ALERT-54 while the set-up asks, the card shows the question being asked and its button waits [REQ-12]', () => {
    const w = card(result('needs_location'), { busy: 'requesting' })
    expect(w.get('[data-testid=alerts-explainer-title]').text()).toBe(t('loc.explain_title'))
    expect(w.get('[data-testid=alerts-primary]').attributes('disabled')).toBeDefined()
  })

  it('CT-ALERT-57 the card says why it is quiet and when alerts start again only while quiet for speed: under the watching line while exploring, under the line of the while-open mode, and nowhere else [REQ-12] [REQ-21]', () => {
    const driving = t('alerts.status_driving')
    // a person who has just parked is told when alerts come back
    expect(driving).toBe("Quiet while you seem to be driving. Alerts start again once you've walked a little way.")
    const running = status({ state: 'running', startedAtMs: Date.UTC(2026, 11, 9, 10, 12), watching: { places: 12, withinM: 1609 } })
    const r = card(result('running'), { status: running, quietForSpeed: true })
    expect(r.get('[data-testid=alerts-driving]').text()).toBe(driving)
    // in the order of ux.md S-16's running row: the count, the driving line, then since when
    expect(r.findAll('p').map((p) => p.attributes('data-testid'))).toEqual(['alerts-watching', 'alerts-driving', 'alerts-since'])
    expect(card(result('running'), { status: running, quietForSpeed: false }).find('[data-testid=alerts-driving]').exists()).toBe(false)
    const open = card(result('open'), { quietForSpeed: true })
    expect(open.findAll('p').map((p) => p.text())).toEqual([t('alerts.status.open'), driving])
    expect(card(result('open')).find('[data-testid=alerts-driving]').exists()).toBe(false)
    for (const s of ['off', 'ready', 'paused', 'needs_location'] as SetupState[]) {
      expect(card(result(s), { status: status({ state: s === 'paused' ? 'paused' : 'off' }), quietForSpeed: true }).text(), s).not.toContain(driving)
    }
  })
})
