// The defaults of AlertSettings (alerts.md 2.2). Trace fixtures give a patch over these.
import { POLICY } from './policy'
import type { AlertSettings } from './types'

export const DEFAULT_SETTINGS: AlertSettings = {
  layerKeys: [
    'goldsworthy',
    'gormley',
    'landart',
    'artwork',
    'prehistoric',
    'wells',
    'greenman',
    'follies',
    'trees',
    'caves',
    'rocks',
    'writers',
    'ghostsigns',
  ],
  highlightsOnly: true,
  onlyUnvisited: true,
  nearness: 'normal',
  buzz: 'vibrate',
  quietHours: { enabled: true, startMin: POLICY.quietDefault.startMin, endMin: POLICY.quietDefault.endMin },
  includeVehicles: false,
  units: 'mi',
  showNamesOnLockScreen: true,
  pictures: true,
  autoStopHours: 0,
}

/** The defaults with a patch laid over them; nothing in the result is shared with the defaults. */
export function resolveSettings(patch: Partial<AlertSettings> = {}): AlertSettings {
  const base: AlertSettings = { ...DEFAULT_SETTINGS, layerKeys: [...DEFAULT_SETTINGS.layerKeys], quietHours: { ...DEFAULT_SETTINGS.quietHours } }
  const out: AlertSettings = { ...base, ...patch }
  out.layerKeys = [...out.layerKeys]
  out.quietHours = { ...out.quietHours }
  return out
}
