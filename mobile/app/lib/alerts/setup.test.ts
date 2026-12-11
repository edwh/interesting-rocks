import { describe, expect, it } from 'vitest'
import type { AlertCapabilities, AlertPermissionStatus, AlertStatus } from '@rocks/core/ports'
import { PRIMARY_ACTION, alertsSetupState, isRefusedForGood } from './setup'
import type { SetupInput, SetupState } from './setup'

const caps = (over: Partial<AlertCapabilities> = {}): AlertCapabilities => ({
  platform: 'android',
  backgroundService: true,
  nativeNotifications: true,
  canBuzz: true,
  playServices: true,
  debug: false,
  pluginVersion: 1,
  engineVersion: 2,
  sdkInt: 35,
  ...over,
})
const perms = (over: Partial<AlertPermissionStatus> = {}): AlertPermissionStatus => ({
  notifications: 'granted',
  location: 'precise',
  locationServices: true,
  channels: { status: 'ok', buzz: 'ok', sound: 'ok', quiet: 'ok', attention: 'ok' },
  ...over,
})
const status = (over: Partial<AlertStatus> = {}): AlertStatus => ({
  state: 'off',
  pausedReason: null,
  startedAtMs: null,
  lastFixAtMs: null,
  lastAlertAtMs: null,
  watching: null,
  warnings: [],
  lastExit: null,
  dataVersion: null,
  engineVersion: 2,
  quietForSpeed: false,
  ...over,
})
const input = (over: Partial<SetupInput> = {}): SetupInput => ({
  mode: 'exploring',
  capabilities: caps(),
  disclosureVersion: 1,
  disclosureOpenVersion: 0,
  permissions: perms(),
  dataReady: true,
  status: status(),
  channel: 'buzz',
  ...over,
})
const stateOf = (over: Partial<SetupInput> = {}): SetupState => alertsSetupState(input(over)).state

describe('alertsSetupState', () => {
  it('AU-ALERT-01 nothing wanted is off, whatever else is true [REQ-12]', () => {
    expect(stateOf({ mode: 'off', permissions: perms({ location: 'denied' }), disclosureVersion: 0 })).toBe('off')
  })

  it('AU-ALERT-02 exploring on a phone with no background service is unavailable, and wins over every later rule [REQ-12]', () => {
    expect(stateOf({ capabilities: caps({ backgroundService: false, platform: 'web' }), disclosureVersion: 0 })).toBe('unavailable')
    expect(stateOf({ capabilities: null })).toBe('unavailable')
  })

  it('AU-ALERT-03 the disclosure comes before any permission; the while-open mode has its own shorter one [REQ-12][REQ-14]', () => {
    const e = alertsSetupState(input({ disclosureVersion: 0, permissions: perms({ notifications: 'prompt' }) }))
    expect(e).toMatchObject({ state: 'needs_disclosure', disclosure: 'exploring' })
    const o = alertsSetupState(input({ mode: 'whileOpen', disclosureVersion: 0, capabilities: caps({ backgroundService: false, platform: 'web' }) }))
    expect(o).toMatchObject({ state: 'needs_disclosure', disclosure: 'whileOpen' })
  })

  it('AU-ALERT-03b each mode has its own acceptance: the while-open one never satisfies exploring, the exploring one covers both [REQ-12][REQ-14]', () => {
    expect(alertsSetupState(input({ disclosureVersion: 0, disclosureOpenVersion: 1 }))).toMatchObject({ state: 'needs_disclosure', disclosure: 'exploring' })
    expect(alertsSetupState(input({ mode: 'whileOpen', disclosureVersion: 0, disclosureOpenVersion: 1 })).state).not.toBe('needs_disclosure')
    expect(alertsSetupState(input({ mode: 'whileOpen', disclosureVersion: 1, disclosureOpenVersion: 0 })).state).not.toBe('needs_disclosure')
  })

  it('AU-ALERT-04 notifications are asked first: prompt asks, rationale says why first, denied is refused for good [REQ-12]', () => {
    expect(alertsSetupState(input({ permissions: perms({ notifications: 'prompt', location: 'prompt' }) }))).toMatchObject({ state: 'needs_notifications', rationale: false })
    expect(alertsSetupState(input({ permissions: perms({ notifications: 'prompt-with-rationale' }) }))).toMatchObject({ state: 'needs_notifications', rationale: true })
    expect(stateOf({ permissions: perms({ notifications: 'denied', location: 'prompt' }) })).toBe('notifications_refused')
    expect(isRefusedForGood('notifications_refused')).toBe(true)
  })

  it('AU-ALERT-05 location follows notifications: prompt, refused for good, and only an approximate position [REQ-12]', () => {
    expect(stateOf({ permissions: perms({ location: 'prompt' }) })).toBe('needs_location')
    expect(alertsSetupState(input({ permissions: perms({ location: 'prompt-with-rationale' }) }))).toMatchObject({ state: 'needs_location', rationale: true })
    expect(stateOf({ permissions: perms({ location: 'denied' }) })).toBe('location_refused')
    expect(stateOf({ permissions: perms({ location: 'approximate' }) })).toBe('location_approximate')
    expect(isRefusedForGood('location_approximate')).toBe(true)
    expect(isRefusedForGood('needs_location')).toBe(false)
  })

  it('AU-ALERT-06 the phone location switch is checked after the permissions, for exploring only [REQ-12]', () => {
    expect(stateOf({ permissions: perms({ locationServices: false }) })).toBe('location_services_off')
    expect(stateOf({ permissions: perms({ locationServices: false, location: 'denied' }) })).toBe('location_refused')
    expect(stateOf({ mode: 'whileOpen', capabilities: caps({ backgroundService: false }), permissions: perms({ notifications: 'unavailable', locationServices: false }) })).toBe('open')
  })

  it('AU-ALERT-07 a silenced or blocked channel is a warning that never blocks; the chosen style says which [REQ-12]', () => {
    const channels = { status: 'ok', buzz: 'silenced', sound: 'ok', quiet: 'blocked', attention: 'ok' } as const
    expect(alertsSetupState(input({ permissions: perms({ channels }) }))).toMatchObject({ state: 'ready', silencedChannel: 'buzz' })
    expect(alertsSetupState(input({ permissions: perms({ channels }), channel: 'quiet' }))).toMatchObject({ state: 'ready', silencedChannel: 'quiet' })
    expect(alertsSetupState(input({ permissions: perms({ channels }), channel: 'sound' })).silencedChannel).toBeNull()
  })

  it('AU-ALERT-08 exploring needs the places; the while-open mode needs them too [REQ-12]', () => {
    expect(stateOf({ dataReady: false })).toBe('needs_data')
    expect(stateOf({ mode: 'whileOpen', dataReady: false, capabilities: caps({ backgroundService: false }), permissions: perms({ notifications: 'unavailable' }) })).toBe('needs_data')
  })

  it('AU-ALERT-09 ready, running (also while starting) and paused follow the plugin status [REQ-12]', () => {
    expect(stateOf({ status: status({ state: 'off' }) })).toBe('ready')
    expect(stateOf({ status: null })).toBe('ready')
    expect(stateOf({ status: status({ state: 'starting' }) })).toBe('running')
    expect(stateOf({ status: status({ state: 'running' }) })).toBe('running')
    expect(stateOf({ status: status({ state: 'paused', pausedReason: 'killed' }) })).toBe('paused')
  })

  it('AU-ALERT-10 a permission taken away while running sends the person to the state it names, not to running [REQ-12]', () => {
    expect(stateOf({ status: status({ state: 'running' }), permissions: perms({ location: 'denied' }) })).toBe('location_refused')
    expect(stateOf({ status: status({ state: 'paused', pausedReason: 'permission_notifications' }), permissions: perms({ notifications: 'denied' }) })).toBe('notifications_refused')
  })

  it('AU-ALERT-11 the while-open mode skips notifications, the service and the status, and needs location only [REQ-12]', () => {
    const w = (p: Partial<AlertPermissionStatus>): SetupState =>
      stateOf({ mode: 'whileOpen', capabilities: caps({ backgroundService: false, platform: 'web' }), permissions: perms({ notifications: 'unavailable', locationServices: null, channels: null, ...p }) })
    expect(w({ location: 'prompt' })).toBe('needs_location')
    expect(w({ location: 'denied' })).toBe('location_refused')
    expect(w({ location: 'approximate' })).toBe('location_approximate')
    expect(w({ location: 'precise' })).toBe('open')
    expect(w({ location: 'precise', notifications: 'denied' })).toBe('open')
  })

  it('AU-ALERT-12 every state has one primary action, and refused states route to the phone settings [REQ-12]', () => {
    expect(PRIMARY_ACTION.needs_disclosure).toBe('accept_disclosure')
    expect(PRIMARY_ACTION.notifications_refused).toBe('open_notification_settings')
    expect(PRIMARY_ACTION.location_refused).toBe('open_app_settings')
    expect(PRIMARY_ACTION.location_approximate).toBe('open_app_settings')
    expect(PRIMARY_ACTION.location_services_off).toBe('open_location_settings')
    expect(PRIMARY_ACTION.ready).toBe('start')
    expect(PRIMARY_ACTION.running).toBe('stop')
    expect(PRIMARY_ACTION.paused).toBe('resume')
    expect(PRIMARY_ACTION.needs_data).toBe('none')
  })

  it('AU-ALERT-13 unknown answers from the plugin never throw and read as the first step [REQ-12]', () => {
    expect(stateOf({ permissions: null })).toBe('needs_notifications')
    expect(stateOf({ mode: 'whileOpen', capabilities: null, permissions: null })).toBe('needs_location')
  })
})
