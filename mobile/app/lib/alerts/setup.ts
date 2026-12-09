// The set-up state machine of nearby alerts (alerts.md 8.2, ux.md S-16). One pure function: the inputs the page
// knows (the mode the person wants, what the phone can do, which disclosure they accepted, the permissions, whether
// the places are ready, the plugin's status) give the one state to show. Evaluation is in the order of the table; the
// first rule that holds is the state. The words of each state are in ux.md and the catalogue; the screens choose them.
import type {
  AlertCapabilities,
  AlertMode,
  AlertPermissionStatus,
  AlertStatus,
  ChannelKey,
} from '@rocks/core/ports'

/**
 * The states of alerts.md 8.2 in their order, plus `off` (nothing wanted) and `open` (the while-open mode is ready, so it
 * is on whenever the app is visible; it has no Start button). `channel_silenced` is a warning that never blocks: it is
 * the `silencedChannel` of the result, not a state.
 */
export type SetupState =
  | 'off'
  | 'unavailable'
  | 'needs_disclosure'
  | 'needs_notifications'
  | 'notifications_refused'
  | 'needs_location'
  | 'location_refused'
  | 'location_approximate'
  | 'location_services_off'
  | 'needs_data'
  | 'ready'
  | 'open'
  | 'running'
  | 'paused'

/** The disclosure version this build asks the person to accept (Policy.requiredDisclosureVersion of the engine). */
export const REQUIRED_DISCLOSURE_VERSION = 1

export interface SetupInput {
  mode: AlertMode
  /** null until the plugin has answered: nothing about the phone is known yet. */
  capabilities: AlertCapabilities | null
  /** The version of the background (exploring) disclosure the person has accepted; 0 for none. */
  disclosureVersion: number
  /**
   * The version of the shorter while-open disclosure accepted; 0 for none. It never satisfies exploring: that text does
   * not say the app keeps looking "even when the app is closed or the screen is off" (ux.md D-UX-32). The exploring
   * text says everything the while-open one does, so accepting it covers both modes.
   */
  disclosureOpenVersion?: number
  /** null until the plugin has answered. */
  permissions: AlertPermissionStatus | null
  /** The places are installed and the points file is known to the plugin (or, in a browser, loaded). */
  dataReady: boolean
  /** null when the plugin has not answered. */
  status: AlertStatus | null
  /** The channel the chosen style uses (alerts.md 8.2 row 5b). */
  channel: ChannelKey
}

export interface SetupResult {
  state: SetupState
  /** Which disclosure the screen shows: the background one or the shorter while-open one. */
  disclosure: 'exploring' | 'whileOpen'
  /** Alerts.md 3: with the rationale due the screen says why before Android asks again. */
  rationale: boolean
  /** The channel the person's phone has silenced or blocked, or null (the warning of row 5b). */
  silencedChannel: ChannelKey | null
}

const asks = (v: string): boolean => v === 'prompt' || v === 'prompt-with-rationale'

/** The state for these inputs. Never throws; unknown or missing answers are read as the safest state. */
export function alertsSetupState(i: SetupInput): SetupResult {
  const exploring = i.mode === 'exploring'
  const result = (state: SetupState, extra: Partial<SetupResult> = {}): SetupResult => ({
    state,
    disclosure: exploring ? 'exploring' : 'whileOpen',
    rationale: false,
    silencedChannel: null,
    ...extra,
  })
  if (i.mode === 'off') return result('off')

  // 1. Exploring needs the background service, which only the Android app has.
  if (exploring && !(i.capabilities?.backgroundService ?? false)) return result('unavailable')

  // 2. The disclosure comes before any permission is asked.
  const accepted = exploring ? i.disclosureVersion : Math.max(i.disclosureVersion, i.disclosureOpenVersion ?? 0)
  if (accepted < REQUIRED_DISCLOSURE_VERSION) return result('needs_disclosure')

  const p = i.permissions
  // Nothing is known about permissions yet: ask for nothing, show the first step that needs no answer.
  if (p === null) return result(exploring ? 'needs_notifications' : 'needs_location')

  // 3. Notifications first, for exploring only (the while-open card is drawn by the page).
  if (exploring) {
    if (p.notifications === 'denied') return result('notifications_refused')
    if (asks(p.notifications) || p.notifications === 'unavailable') {
      return result('needs_notifications', { rationale: p.notifications === 'prompt-with-rationale' })
    }
  }

  // 4. Location, in both modes. Approximate counts as refused: its fixes never pass the 60 m gate.
  if (p.location === 'denied') return result('location_refused')
  if (p.location === 'approximate') return result('location_approximate')
  if (asks(p.location) || p.location === 'unavailable') {
    return result('needs_location', { rationale: p.location === 'prompt-with-rationale' })
  }

  // 5. The phone's location switch (exploring only: the while-open mode asks the browser or the app directly).
  if (exploring && p.locationServices === false) return result('location_services_off')

  // 5b. A silenced or blocked channel is a warning that never blocks.
  const health = exploring ? p.channels?.[i.channel] : undefined
  const silencedChannel: ChannelKey | null = health === 'silenced' || health === 'blocked' ? i.channel : null

  // 6. The places.
  if (exploring && !i.dataReady) return result('needs_data', { silencedChannel })
  if (!exploring && !i.dataReady) return result('needs_data')

  if (!exploring) return result('open')

  // 7 to 9. The service.
  const s = i.status?.state ?? 'off'
  if (s === 'running' || s === 'starting') return result('running', { silencedChannel })
  if (s === 'paused') return result('paused', { silencedChannel })
  return result('ready', { silencedChannel })
}

/** The call a state's primary button makes, as named in alerts.md 8.2 (the "Plugin call" column). */
export type SetupAction =
  | 'accept_disclosure'
  | 'request_notifications'
  | 'open_notification_settings'
  | 'request_location'
  | 'open_app_settings'
  | 'open_location_settings'
  | 'start'
  | 'stop'
  | 'resume'
  | 'none'

export const PRIMARY_ACTION: Readonly<Record<SetupState, SetupAction>> = {
  off: 'none',
  unavailable: 'none',
  needs_disclosure: 'accept_disclosure',
  needs_notifications: 'request_notifications',
  notifications_refused: 'open_notification_settings',
  needs_location: 'request_location',
  location_refused: 'open_app_settings',
  location_approximate: 'open_app_settings',
  location_services_off: 'open_location_settings',
  needs_data: 'none',
  ready: 'start',
  open: 'none',
  running: 'stop',
  paused: 'resume',
}

/** A state that is "refused for good": the phone will not ask again, so the only route is its settings. */
export const isRefusedForGood = (s: SetupState): boolean =>
  s === 'notifications_refused' || s === 'location_refused' || s === 'location_approximate'
