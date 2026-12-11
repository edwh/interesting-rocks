import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import type { AlertSettings } from '@rocks/core/ports'
import { defaultAlertSettings } from '~/lib/alerts/settings'
import type { SetupResult, SetupState } from '~/lib/alerts/setup'
import AlertsView from './AlertsView.vue'
import DisclosureScreen from './DisclosureScreen.vue'
import AlertSettingsForm from './AlertSettingsForm.vue'

const setup = (state: SetupState, over: Partial<SetupResult> = {}): SetupResult => ({ state, disclosure: 'exploring', rationale: false, silencedChannel: null, ...over })

function view(o: { mode?: 'off' | 'whileOpen' | 'exploring'; setup?: SetupResult; settings?: Partial<AlertSettings>; units?: 'mi' | 'km'; exploringAvailable?: boolean; phone?: boolean; forgot?: boolean } = {}) {
  return mount(AlertsView, {
    props: {
      mode: o.mode ?? 'off',
      setup: o.setup ?? setup('off'),
      status: null,
      settings: { ...defaultAlertSettings(), ...o.settings },
      units: o.units ?? 'mi',
      offsetMin: 0,
      busy: null,
      startProblem: null,
      layerSummary: { on: 13, total: 18 },
      exploringAvailable: o.exploringAvailable ?? true,
      phone: o.phone ?? true,
      forgot: o.forgot ?? false,
    },
  })
}

describe('the disclosure screen', () => {
  it('CT-ALERT-10 the exploring disclosure names the data, "even when the app is closed or the screen is off", the notice, and has Continue and Not now only [REQ-12][REQ-14]', async () => {
    const w = mount(DisclosureScreen, { props: { variant: 'exploring' } })
    const text = w.text()
    expect(text).toContain('location')
    expect(text).toContain('even when the app is closed or the screen is off')
    expect(text).toContain('A notice stays on screen')
    expect(text).toContain(t('alerts.disclosure.body2'))
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('alerts.disclosure.continue'), t('alerts.disclosure.cancel')])
    await w.get('[data-testid=alerts-disclosure-continue]').trigger('click')
    await w.get('[data-testid=alerts-disclosure-cancel]').trigger('click')
    expect(w.emitted('continue')).toHaveLength(1)
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('CT-ALERT-11 the while-open disclosure leaves out the background words and the notice [REQ-12][REQ-14]', () => {
    const w = mount(DisclosureScreen, { props: { variant: 'whileOpen' } })
    expect(w.text()).toContain('While Interesting Rocks is open')
    expect(w.text()).not.toContain('closed or the screen is off')
    expect(w.text()).not.toContain('notice')
    expect(w.find('[data-testid=alerts-disclosure-body2]').exists()).toBe(false)
    expect(w.findAll('button')).toHaveLength(2)
  })

  it('CT-ALERT-12 the disclosure covers the screen exactly when the state is needs_disclosure, in the variant of the mode [REQ-12]', () => {
    expect(view({ setup: setup('off') }).find('[data-testid=alerts-disclosure]').exists()).toBe(false)
    const e = view({ mode: 'exploring', setup: setup('needs_disclosure') })
    expect(e.get('[data-testid=alerts-disclosure]').attributes('data-variant')).toBe('exploring')
    const o = view({ mode: 'whileOpen', setup: setup('needs_disclosure', { disclosure: 'whileOpen' }) })
    expect(o.get('[data-testid=alerts-disclosure]').attributes('data-variant')).toBe('whileOpen')
  })
})

describe('the Nearby alerts view', () => {
  it('CT-ALERT-13 exactly one mode radio is chosen, with its hint; a change is raised [REQ-12]', async () => {
    const w = view({ mode: 'whileOpen' })
    const radios = w.findAll('[data-testid=alerts-mode] input[type=radio]')
    expect(radios).toHaveLength(3)
    expect(radios.filter((r) => (r.element as HTMLInputElement).checked)).toHaveLength(1)
    expect((w.get('[data-testid=alerts-mode-whileOpen]').element as HTMLInputElement).checked).toBe(true)
    expect(w.get('[data-testid=alerts-mode]').text()).toContain(t('alerts.mode.open_hint'))
    await w.get('[data-testid=alerts-mode-exploring]').setValue(true)
    expect(w.emitted('mode')).toEqual([['exploring']])
  })

  it('CT-ALERT-14 where exploring does not exist its radio is off and says so, and the while-open radio is there [REQ-12]', () => {
    const w = view({ exploringAvailable: false })
    expect((w.get('[data-testid=alerts-mode-exploring]').element as HTMLInputElement).disabled).toBe(true)
    expect(w.get('[data-testid=alerts-mode]').text()).toContain(t('alerts.mode.unavailable'))
    expect((w.get('[data-testid=alerts-mode-whileOpen]').element as HTMLInputElement).disabled).toBe(false)
  })

  it('CT-ALERT-14b with exploring chosen the view says a phone on silent will not buzz; with the other choices it says nothing [REQ-12]', () => {
    expect(view({ mode: 'off' }).find('[data-testid=alerts-silent-note]').exists()).toBe(false)
    expect(view({ mode: 'whileOpen' }).find('[data-testid=alerts-silent-note]').exists()).toBe(false)
    const note = view({ mode: 'exploring' }).get('[data-testid=alerts-silent-note]').text()
    expect(note).toBe(t('alerts.mode.silent_note'))
    expect(note).toContain('silent')
  })
})

describe('the settings form', () => {
  function form(over: Partial<AlertSettings> = {}, o: { units?: 'mi' | 'km'; silenced?: 'buzz' | null; phone?: boolean; forgot?: boolean } = {}) {
    return mount(AlertSettingsForm, {
      props: { settings: { ...defaultAlertSettings(), ...over }, units: o.units ?? 'mi', layerSummary: { on: 13, total: 18 }, silenced: o.silenced ?? null, phone: o.phone ?? true, forgot: o.forgot ?? false },
    })
  }

  it('CT-ALERT-15 the defaults show highlights and unvisited on, Normal, Buzz, quiet hours 22:00 to 07:00, quiet when driving on (fast travel not allowed), names and pictures on, never [REQ-12]', () => {
    const w = form()
    expect(w.get('[data-testid=alerts-layers-row]').text()).toContain(t('alerts.what.layers_sum', { on: 13, total: 18 }))
    for (const id of ['alerts-highlights', 'alerts-unvisited', 'alerts-quiet', 'alerts-vehicle', 'alerts-lock-names', 'alerts-pictures']) expect(w.get(`[data-testid=${id}]`).attributes('aria-checked')).toBe('true')
    expect(defaultAlertSettings().includeVehicles).toBe(false) // the stored setting is unchanged; the switch shows it inverted
    expect((w.get('[data-testid=alerts-nearness] input:checked').element as HTMLInputElement).value).toBe('normal')
    expect((w.get('[data-testid=alerts-style-vibrate]').element as HTMLInputElement).checked).toBe(true)
    expect((w.get('[data-testid=alerts-quiet-from]').element as HTMLInputElement).value).toBe('22:00')
    expect((w.get('[data-testid=alerts-quiet-to]').element as HTMLInputElement).value).toBe('07:00')
    expect((w.get('[data-testid=alerts-auto-stop]').element as HTMLSelectElement).value).toBe('0')
    expect(w.text()).toContain(t('alerts.what.wanted'))
  })

  it('CT-ALERT-16 each control raises exactly the part of the settings it changes, as AlertSettings names it [REQ-12]', async () => {
    const w = form()
    await w.get('[data-testid=alerts-highlights]').trigger('click')
    await w.get('[data-testid=alerts-unvisited]').trigger('click')
    await w.get('[data-testid=alerts-vehicle]').trigger('click')
    await w.get('[data-testid=alerts-lock-names]').trigger('click')
    await w.get('[data-testid=alerts-pictures]').trigger('click')
    await w.get('[data-testid=alerts-quiet]').trigger('click')
    await w.get('[data-testid=alerts-nearness] input[value=wide]').setValue(true)
    await w.get('[data-testid=alerts-style-sound]').setValue(true)
    await w.get('[data-testid=alerts-auto-stop]').setValue('8')
    const quietFrom = w.get('[data-testid=alerts-quiet-from]')
    ;(quietFrom.element as HTMLInputElement).value = '23:30'
    await quietFrom.trigger('change')
    expect(w.emitted('change')).toEqual([
      [{ highlightsOnly: false }],
      [{ onlyUnvisited: false }],
      [{ includeVehicles: true }],
      [{ showNamesOnLockScreen: false }],
      [{ pictures: false }],
      [{ quietHours: { enabled: false, startMin: 1320, endMin: 420 } }],
      [{ nearness: 'wide' }],
      [{ buzz: 'sound' }],
      [{ autoStopHours: 8 }],
      [{ quietHours: { enabled: true, startMin: 23 * 60 + 30, endMin: 420 } }],
    ])
  })

  it('CT-ALERT-17 the hints that name a distance follow the units: yards or metres, mph or km/h [REQ-12][REQ-06]', async () => {
    const mi = form({ nearness: 'close' }, { units: 'mi' })
    expect(mi.get('[data-testid=alerts-near-hint]').text()).toBe(t('alerts.near_hint.close_mi'))
    expect(mi.text()).toContain(t('alerts.vehicle_hint_mi'))
    const km = form({ nearness: 'wide' }, { units: 'km' })
    expect(km.get('[data-testid=alerts-near-hint]').text()).toBe(t('alerts.near_hint.wide_km'))
    expect(km.text()).toContain(t('alerts.vehicle_hint_km'))
    expect(km.text()).not.toContain('mph')
  })

  it('CT-ALERT-56 "Quiet when I am driving" reads on for the stored includeVehicles false, off for true, writes the stored setting inverted, and its hint is in the person\'s units [REQ-12] [REQ-21] [REQ-06]', async () => {
    const quiet = form({ includeVehicles: false }, { units: 'mi' })
    const sw = quiet.get('[data-testid=alerts-vehicle]')
    expect(sw.text()).toBe(t('alerts.vehicle'))
    expect(sw.attributes('aria-checked')).toBe('true')
    // the hint is the switch's description, under it
    const hint = quiet.get(`#${sw.attributes('aria-describedby')}`)
    expect(hint.text()).toBe(t('alerts.vehicle_hint_mi'))
    expect(hint.text()).toContain('mph')
    // it says what Off is for, too: a passenger wants alerts on the move
    expect(hint.text().endsWith('Turn this off to get alerts as a passenger.')).toBe(true)
    // and promises only what the corrected latch keeps (trips.md 6.2; review 5, L8): a walk ends it, not a time; and not
    // car parks, which a car crawling at walking pace cannot be told from a walker in (its fourth version, refused 4c)
    expect(hint.text()).toContain("After a fast drive, they also wait until you've walked a little way, so they don't go off at most traffic lights.")
    expect(hint.text()).not.toContain('minutes')
    expect(hint.text()).not.toContain('car park')
    await sw.trigger('click')
    expect(quiet.emitted('change')).toEqual([[{ includeVehicles: true }]])
    const any = form({ includeVehicles: true }, { units: 'km' })
    const off = any.get('[data-testid=alerts-vehicle]')
    expect(off.attributes('aria-checked')).toBe('false')
    expect(any.get(`#${off.attributes('aria-describedby')}`).text()).toBe(t('alerts.vehicle_hint_km'))
    expect(t('alerts.vehicle_hint_km').endsWith('Turn this off to get alerts as a passenger.')).toBe(true)
    expect(any.text()).not.toContain('mph')
    await off.trigger('click')
    expect(any.emitted('change')).toEqual([[{ includeVehicles: false }]])
  })

  it('CT-ALERT-18 a silenced channel shows the line under the style radios with the route to that channel; otherwise nothing [REQ-12]', async () => {
    expect(form().find('[data-testid=alerts-silenced]').exists()).toBe(false)
    const w = form({}, { silenced: 'buzz' })
    expect(w.get('[data-testid=alerts-silenced]').text()).toContain(t('alerts.silenced'))
    await w.get('[data-testid=alerts-fix-channel]').trigger('click')
    expect(w.emitted('fix-channel')).toEqual([['buzz']])
  })

  it('CT-ALERT-19 quiet hours off hides the times; forgetting, the layers, the help and the phone settings are raised; a browser has no phone settings row [REQ-12]', async () => {
    const off = form({ quietHours: { enabled: false, startMin: 1320, endMin: 420 } })
    expect(off.find('[data-testid=alerts-quiet-times]').exists()).toBe(false)
    const w = form()
    await w.get('[data-testid=alerts-forget]').trigger('click')
    await w.get('[data-testid=alerts-layers-row]').trigger('click')
    await w.get('[data-testid=alerts-help-row]').trigger('click')
    await w.get('[data-testid=alerts-system-row]').trigger('click')
    expect(w.emitted('forget')).toHaveLength(1)
    expect(w.emitted('layers')).toHaveLength(1)
    expect(w.emitted('help')).toHaveLength(1)
    expect(w.emitted('system')).toHaveLength(1)
    expect(form({}, { phone: false }).find('[data-testid=alerts-system-row]').exists()).toBe(false)
    expect(form({}, { forgot: true }).get('[data-testid=alerts-forgot]').text()).toBe(t('alerts.reset_done'))
  })
})
