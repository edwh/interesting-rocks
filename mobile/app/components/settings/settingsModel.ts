// What the Settings screen shows and changes (ux.md S-20). The settings store holds and remembers the values;
// this is the screen's view of them.

export type Units = 'mi' | 'km'
export type Theme = 'system' | 'light' | 'dark'
export type TextSize = 'normal' | 'larger' | 'largest'

export interface SettingsValues {
  units: Units
  theme: Theme
  contrast: boolean
  textSize: TextSize
  onlineTiles: boolean
}

export type SettingsChange = { [K in keyof SettingsValues]: { key: K; value: SettingsValues[K] } }[keyof SettingsValues]

/** Where the rows at the foot of the screen lead. */
export type SettingsTarget = 'alerts' | 'account' | 'data' | 'about'

/** Text size multiplies the root size on top of the phone's own scale (ux.md S-20). */
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, larger: 1.15, largest: 1.3 }
