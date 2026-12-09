// The person's settings (architecture.md 5.2): what is stored, how an old or damaged value is read, and how the look
// reaches the page. Framework-free; the settings store is a thin holder over this.
import type { AppLog, Prefs } from '@rocks/core/ports'

export const SETTINGS_KEY = 'ir.settings.v1'
export const BAD_SETTINGS_KEY = 'ir.bad.settings'

export type Units = 'mi' | 'km'
export type Theme = 'system' | 'light' | 'dark'
export type TextSize = 'normal' | 'larger' | 'largest'
export type DataMode = 'auto' | 'ask'

export interface Settings {
  v: 1
  units: Units
  theme: Theme
  /** Stronger contrast (ux.md S-20). */
  contrast: boolean
  textSize: TextSize
  haptics: boolean
  /** Online map detail from OpenStreetMap when connected (brief E). */
  onlineTiles: boolean
  /** New places data: download on Wi-Fi without asking, or ask first (ux.md S-19). On mobile data it always asks. */
  dataMode: DataMode
  /** The first-run Welcome sheet has been seen (ux.md D-UX-14). */
  welcomeSeen: boolean
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  v: 1,
  units: 'mi',
  theme: 'system',
  contrast: false,
  textSize: 'normal',
  haptics: true,
  onlineTiles: true,
  dataMode: 'auto',
  welcomeSeen: false,
}

/** Text size multiplies the root size on top of the phone's own scale (ux.md S-20). */
export const TEXT_SCALE: Readonly<Record<TextSize, number>> = { normal: 1, larger: 1.15, largest: 1.3 }

const CHOICES: { [K in keyof Settings]?: readonly Settings[K][] } = {
  units: ['mi', 'km'],
  theme: ['system', 'light', 'dark'],
  textSize: ['normal', 'larger', 'largest'],
  dataMode: ['auto', 'ask'],
}
const FLAGS = ['contrast', 'haptics', 'onlineTiles', 'welcomeSeen'] as const

/**
 * Stored values merged over the defaults, field by field, so a field added later never breaks an old install and one
 * damaged field does not cost the others. `bad` says something stored could not be used.
 */
export function mergeSettings(raw: unknown): { settings: Settings; bad: boolean } {
  if (raw === undefined || raw === null) return { settings: { ...DEFAULT_SETTINGS }, bad: false }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { settings: { ...DEFAULT_SETTINGS }, bad: true }
  const r = raw as Record<string, unknown>
  const out: Settings = { ...DEFAULT_SETTINGS }
  let bad = false
  for (const key of Object.keys(CHOICES) as (keyof typeof CHOICES)[]) {
    if (!(key in r)) continue
    const allowed = CHOICES[key] as readonly unknown[]
    if (allowed.includes(r[key])) (out as unknown as Record<string, unknown>)[key] = r[key]
    else bad = true
  }
  for (const key of FLAGS) {
    if (!(key in r)) continue
    if (typeof r[key] === 'boolean') out[key] = r[key] as boolean
    else bad = true
  }
  return { settings: out, bad }
}

/** Never throws (architecture.md 6.2 step 2). A value that could not be used is kept once under `ir.bad.settings`. */
export async function loadSettings(prefs: Prefs, log: Pick<AppLog, 'warn'>): Promise<Settings> {
  try {
    const raw = await prefs.get<unknown>(SETTINGS_KEY, undefined)
    const { settings, bad } = mergeSettings(raw)
    if (bad) {
      log.warn('boot', 'settings could not be read, defaults used')
      if ((await prefs.get<unknown>(BAD_SETTINGS_KEY, undefined)) === undefined) await prefs.set(BAD_SETTINGS_KEY, raw)
    }
    return settings
  } catch (e) {
    log.warn('boot', 'settings store failed, defaults used', { error: e instanceof Error ? e.message : String(e) })
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(prefs: Prefs, s: Settings): Promise<void> {
  await prefs.set(SETTINGS_KEY, s)
}

/** The theme, contrast and text size as attributes and a variable on the root element (tokens.css reads them). */
export function applyToDocument(s: Settings, root: HTMLElement): void {
  if (s.theme === 'system') delete root.dataset.theme
  else root.dataset.theme = s.theme
  if (s.contrast) root.dataset.contrast = 'high'
  else delete root.dataset.contrast
  root.style.setProperty('--text-scale', String(TEXT_SCALE[s.textSize]))
}
