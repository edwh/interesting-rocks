// What the Settings screen shows and changes (ux.md S-20). The settings store holds and remembers the values
// (lib/settings.ts); this is the screen's view of them.
import type { Settings } from '~/lib/settings'

export type { TextSize, Theme, Units } from '~/lib/settings'

/** The settings this screen draws. Haptics and the data choice are kept by the store but have no row here yet. */
export type SettingsValues = Pick<Settings, 'units' | 'theme' | 'contrast' | 'textSize' | 'onlineTiles'>

export type SettingsChange = { [K in keyof SettingsValues]: { key: K; value: SettingsValues[K] } }[keyof SettingsValues]

/** Where the rows at the foot of the screen lead. */
export type SettingsTarget = 'alerts' | 'account' | 'data' | 'about'
