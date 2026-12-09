// The person's alert choices (alerts.md 2.2, ux.md S-16): the mode, the disclosure they accepted and the AlertSettings.
// Framework-free. Saved in Prefs as one document so a field added later never breaks an old install: stored values
// are merged over the defaults field by field, and a damaged field costs only itself (as lib/settings.ts does).
//
// Where the choices live (alerts.md 2.2 says the plugin is the source of truth while exploring runs): the plugin
// keeps the settings it was given by `configure`, but it has no call to read them back, so the page keeps its own copy
// here and hands it over at start-up and on every change. The two can only differ if a hand-over failed, and the
// next start-up repeats it.
import { DEFAULT_SETTINGS as ENGINE_DEFAULTS } from '@rocks/core/alerts'
import type { AlertMode, AlertSettings, BuzzStyle, ChannelKey, Nearness } from '@rocks/core/ports'
import type { AppLog, Prefs } from '@rocks/core/ports'
import type { TextKey } from '@rocks/core/text'

export const ALERTS_KEY = 'ir.alerts.v1'
export const BAD_ALERTS_KEY = 'ir.bad.alerts'

export interface AlertsPrefs {
  v: 1
  mode: AlertMode
  /** The version of the background (exploring) disclosure accepted; 0 for none. The plugin is told only this one. */
  disclosureVersion: number
  /** The version of the short while-open disclosure accepted; 0 for none. It does not satisfy exploring. */
  disclosureOpenVersion: number
  settings: AlertSettings
}

/** The settings of a new install, with the units of the app's own Settings laid over them by `forPlugin`. */
export function defaultAlertSettings(): AlertSettings {
  return { ...ENGINE_DEFAULTS, layerKeys: [...ENGINE_DEFAULTS.layerKeys], quietHours: { ...ENGINE_DEFAULTS.quietHours } }
}

export const DEFAULT_ALERTS: Readonly<AlertsPrefs> = {
  v: 1,
  mode: 'off',
  disclosureVersion: 0,
  disclosureOpenVersion: 0,
  settings: defaultAlertSettings(),
}

export function defaultAlertsPrefs(): AlertsPrefs {
  return { v: 1, mode: 'off', disclosureVersion: 0, disclosureOpenVersion: 0, settings: defaultAlertSettings() }
}

const MODES: readonly AlertMode[] = ['off', 'whileOpen', 'exploring']
const NEARNESS: readonly Nearness[] = ['close', 'normal', 'wide']
const BUZZ: readonly BuzzStyle[] = ['vibrate', 'sound', 'quiet']
const AUTO_STOP: readonly AlertSettings['autoStopHours'][] = [0, 3, 8, 24]
const FLAGS = ['highlightsOnly', 'onlyUnvisited', 'includeVehicles', 'showNamesOnLockScreen', 'pictures'] as const

const isMinute = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 1439

/** The most layer keys the plugin accepts (alerts.md 2.2 `configure`). */
export const MAX_LAYER_KEYS = 64

/** Stored values merged over the defaults. `bad` says something stored could not be used. */
export function mergeAlertsPrefs(raw: unknown): { prefs: AlertsPrefs; bad: boolean } {
  const out = defaultAlertsPrefs()
  if (raw === undefined || raw === null) return { prefs: out, bad: false }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { prefs: out, bad: true }
  const r = raw as Record<string, unknown>
  let bad = false
  if ('mode' in r) {
    if (MODES.includes(r.mode as AlertMode)) out.mode = r.mode as AlertMode
    else bad = true
  }
  if ('disclosureVersion' in r) {
    if (typeof r.disclosureVersion === 'number' && Number.isInteger(r.disclosureVersion) && r.disclosureVersion >= 0) out.disclosureVersion = r.disclosureVersion
    else bad = true
  }
  if ('disclosureOpenVersion' in r) {
    if (typeof r.disclosureOpenVersion === 'number' && Number.isInteger(r.disclosureOpenVersion) && r.disclosureOpenVersion >= 0) out.disclosureOpenVersion = r.disclosureOpenVersion
    else bad = true
  } else if (out.mode !== 'exploring' && out.disclosureVersion > 0) {
    // Saved before the two acceptances were kept apart: outside exploring, the version was for the short text only.
    out.disclosureOpenVersion = out.disclosureVersion
    out.disclosureVersion = 0
  }
  if ('settings' in r) {
    if (typeof r.settings !== 'object' || r.settings === null || Array.isArray(r.settings)) bad = true
    else {
      const s = r.settings as Record<string, unknown>
      const set = out.settings
      if ('layerKeys' in s) {
        if (Array.isArray(s.layerKeys) && s.layerKeys.every((k) => typeof k === 'string')) {
          set.layerKeys = [...new Set(s.layerKeys as string[])].slice(0, MAX_LAYER_KEYS)
        } else bad = true
      }
      if ('nearness' in s) {
        if (NEARNESS.includes(s.nearness as Nearness)) set.nearness = s.nearness as Nearness
        else bad = true
      }
      if ('buzz' in s) {
        if (BUZZ.includes(s.buzz as BuzzStyle)) set.buzz = s.buzz as BuzzStyle
        else bad = true
      }
      if ('autoStopHours' in s) {
        if (AUTO_STOP.includes(s.autoStopHours as AlertSettings['autoStopHours'])) set.autoStopHours = s.autoStopHours as AlertSettings['autoStopHours']
        else bad = true
      }
      for (const key of FLAGS) {
        if (!(key in s)) continue
        if (typeof s[key] === 'boolean') set[key] = s[key] as boolean
        else bad = true
      }
      if ('quietHours' in s) {
        const q = s.quietHours as Record<string, unknown> | null
        if (q !== null && typeof q === 'object' && typeof q.enabled === 'boolean' && isMinute(q.startMin) && isMinute(q.endMin)) {
          set.quietHours = { enabled: q.enabled, startMin: q.startMin, endMin: q.endMin }
        } else bad = true
      }
    }
  }
  return { prefs: out, bad }
}

/** Never throws. A value that could not be used is kept once under `ir.bad.alerts`. */
export async function loadAlertsPrefs(prefs: Prefs, log: Pick<AppLog, 'warn'>): Promise<AlertsPrefs> {
  try {
    const raw = await prefs.get<unknown>(ALERTS_KEY, undefined)
    const { prefs: merged, bad } = mergeAlertsPrefs(raw)
    if (bad) {
      log.warn('alerts', 'alert settings could not be read, defaults used where they were damaged')
      if ((await prefs.get<unknown>(BAD_ALERTS_KEY, undefined)) === undefined) await prefs.set(BAD_ALERTS_KEY, raw)
    }
    return merged
  } catch (e) {
    log.warn('alerts', 'alert settings could not be loaded, defaults used', { error: e instanceof Error ? e.message : String(e) })
    return defaultAlertsPrefs()
  }
}

export async function saveAlertsPrefs(prefs: Prefs, p: AlertsPrefs): Promise<void> {
  await prefs.set(ALERTS_KEY, p)
}

/** What is handed to the plugin: the saved settings with the app's units laid over them. A copy: nothing is shared. */
export function forPlugin(s: AlertSettings, units: 'mi' | 'km'): AlertSettings {
  return { ...s, units, layerKeys: [...s.layerKeys], quietHours: { ...s.quietHours } }
}

/** The channel the chosen style posts on (alerts.md 6.1). */
export const channelOf = (buzz: BuzzStyle): ChannelKey => (buzz === 'vibrate' ? 'buzz' : buzz === 'sound' ? 'sound' : 'quiet')

/** The hint under "How near", in the person's units. */
export const nearHintKey = (n: Nearness, units: 'mi' | 'km'): TextKey => `alerts.near_hint.${n}_${units}` as TextKey

/** The layers a layer picker shows as on: the saved set, and nothing else. */
export function layerIsOn(s: AlertSettings, key: string): boolean {
  return s.layerKeys.includes(key)
}

/** One layer turned on or off; the order of the others is kept and the result never holds a key twice. */
export function setLayer(s: AlertSettings, key: string, on: boolean): AlertSettings {
  const rest = s.layerKeys.filter((k) => k !== key)
  return { ...s, layerKeys: on ? [...rest, key].slice(0, MAX_LAYER_KEYS) : rest }
}

/** All on or all off for the layers the picker lists; keys the manifest does not list keep their state. */
export function setAllLayers(s: AlertSettings, listed: readonly string[], on: boolean): AlertSettings {
  const keep = s.layerKeys.filter((k) => !listed.includes(k))
  return { ...s, layerKeys: on ? [...keep, ...listed].slice(0, MAX_LAYER_KEYS) : keep }
}

/** "13:00" style time of a minute of the day, for the 24-hour inputs. */
export function minuteToTime(min: number): string {
  const m = Math.max(0, Math.min(1439, Math.round(min)))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** The minute of the day for "HH:MM"; null when the text is not a time. */
export function timeToMinute(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  return h <= 23 && mi <= 59 ? h * 60 + mi : null
}
