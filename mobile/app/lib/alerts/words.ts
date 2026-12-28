// The words of the Nearby alerts screen (ux.md S-16): which line of the catalogue each state, paused reason, warning and
// problem uses. Pure; the screens call these and put the text in. Keys are built here, so they are declared for the
// text lint (a name ending in "." or "_" covers every key it starts).
// text-keys: alerts.status. alerts.warn. alerts.near_hint. alerts.auto_stop_ alerts.mode. alerts.how. alerts.near. alerts.disclosure. alerts.disclosure_open. alerts.notify. loc.explain_ common.try_again error.unknown
import type { AlertStatus, AlertWarning, PausedReason } from '@rocks/core/ports'
import { fmtBearing, fmtDistance } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'
import type { StartProblem } from './controller'
import type { SetupAction, SetupState } from './setup'

const PAUSED: Readonly<Record<PausedReason, TextKey>> = {
  restarted: 'alerts.status.paused_restarted',
  updated: 'alerts.status.paused_updated',
  killed: 'alerts.status.paused_killed',
  location_off_timeout: 'alerts.status.paused_location_off',
  permission_location: 'alerts.status.paused_location_permission',
  permission_notifications: 'alerts.status.paused_notifications_permission',
  notifications_blocked: 'alerts.status.paused_notifications_blocked',
  channel_blocked: 'alerts.status.paused_channel_blocked',
  data_missing: 'alerts.status.paused_data_missing',
  stopped_auto: 'alerts.status.paused_auto',
}

const WARNING: Readonly<Record<AlertWarning, TextKey>> = {
  location_off: 'alerts.warn.location_off',
  battery_saver: 'alerts.warn.battery_saver',
  no_play_services: 'alerts.warn.no_play_services',
  no_fix_yet: 'alerts.warn.no_fix_yet',
  notification_dismissed: 'alerts.warn.notification_dismissed',
}

export const pausedLine = (reason: PausedReason | null): string => t(reason === null ? 'alerts.status.paused_killed' : PAUSED[reason])
export const warningLine = (w: AlertWarning): string => t(WARNING[w])

/** The paused reasons that mean the phone stopped the service by itself, which is when "If exploring keeps stopping" helps. */
export const isKill = (reason: PausedReason | null): boolean => reason === 'killed'

/** "Watching 12 places within 1 mile." */
export function watchingLine(status: AlertStatus | null, units: 'mi' | 'km'): string | null {
  if (status === null || status.watching === null) return null
  const radius = t(units === 'mi' ? 'alerts.status.radius_mi' : 'alerts.status.radius_km')
  const n = status.watching.places
  if (n === 0) return t('alerts.status.watching_none', { radius })
  return n === 1 ? t('alerts.status.watching_one', { radius }) : t('alerts.status.watching_other', { n, radius })
}

/** "Nearest: Milestone, A660, 690 yd north-west.": which place it is, under how many (Edward, 28 December 2026: "Tell me what it is"). */
export function nearestLine(status: AlertStatus | null, units: 'mi' | 'km'): string | null {
  const n = status?.watching?.nearest
  if (!n) return null
  return t('alerts.status.nearest', { name: n.name, distance: fmtDistance(n.distanceM, units), direction: fmtBearing(n.bearingDeg) })
}

/** "Since 10:12": the phone's local time, 24-hour. */
export function sinceLine(startedAtMs: number | null, offsetMin: number): string | null {
  if (startedAtMs === null) return null
  const d = new Date(startedAtMs + offsetMin * 60_000)
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return t('alerts.status.since', { time: `${hh}:${mm}` })
}

/** What a stop from the phone's list of active apps looks like: the last exit says the person asked for it. */
export const userStopped = (s: AlertStatus | null): boolean => s?.lastExit?.reason === 'user_requested'

/** The one line a state says (the card's text); null where the state is drawn by its own screen or has more than one line. */
export function stateLine(state: SetupState, status: AlertStatus | null): string | null {
  switch (state) {
    case 'off':
      return t('alerts.status.off')
    case 'unavailable':
      return t('alerts.mode.unavailable')
    case 'notifications_refused':
      return t('alerts.status.notifications_refused')
    case 'location_refused':
      return t('alerts.status.location_refused')
    case 'location_approximate':
      return t('alerts.status.approx')
    case 'location_services_off':
      return t('alerts.status.services_off')
    case 'needs_data':
      return t('alerts.status.needs_data')
    case 'ready':
      return t('alerts.status.ready')
    case 'open':
      return t('alerts.status.open')
    case 'paused':
      return status?.state === 'paused' && userStopped(status) ? t('alerts.status.user_stopped') : pausedLine(status?.pausedReason ?? null)
    default:
      return null
  }
}

/** The text of a state's primary button. */
export function actionLabel(a: SetupAction): string | null {
  switch (a) {
    case 'accept_disclosure':
      return t('alerts.disclosure.continue')
    case 'request_notifications':
      return t('alerts.notify.allow')
    case 'request_location':
      return t('loc.explain_allow')
    case 'open_notification_settings':
    case 'open_app_settings':
    case 'open_location_settings':
      return t('alerts.fix')
    case 'start':
      return t('alerts.start')
    case 'stop':
      return t('alerts.stop')
    case 'resume':
      return t('alerts.resume')
    case 'none':
      return null
  }
}

/** What went wrong with Start: the catalogue has one line for this (ux.md S-16 has none of its own for each code). */
export function startProblemLine(_p: StartProblem): string {
  return t('error.unknown')
}
