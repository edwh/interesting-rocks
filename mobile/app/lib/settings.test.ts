import { describe, expect, it } from 'vitest'
import { MemoryPrefs } from '@rocks/core/ports'
import { FakeLog } from './adapters/log/fake'
import { DEFAULT_SETTINGS, SETTINGS_KEY, TEXT_SCALE, applyToDocument, loadSettings, mergeSettings, saveSettings } from './settings'

describe('settings', () => {
  it('AU-SET-01 an empty store gives the defaults: miles, match the phone, online detail on, welcome not seen [REQ-03]', () => {
    const r = mergeSettings(undefined)
    expect(r.settings).toEqual(DEFAULT_SETTINGS)
    expect(r.bad).toBe(false)
    expect(DEFAULT_SETTINGS).toMatchObject({ units: 'mi', theme: 'system', contrast: false, textSize: 'normal', onlineTiles: true, welcomeSeen: false })
  })

  it('AU-SET-02 stored values are merged over the defaults, so a field added later never breaks an old install [REQ-03]', () => {
    const r = mergeSettings({ v: 1, units: 'km', theme: 'dark' })
    expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, units: 'km', theme: 'dark' })
    expect(r.bad).toBe(false)
  })

  it('AU-SET-03 a field of the wrong kind falls back to its default and the rest are kept [REQ-03]', () => {
    const r = mergeSettings({ v: 1, units: 'furlongs', theme: 'dark', textSize: 3, welcomeSeen: 'yes' })
    expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' })
    expect(r.bad).toBe(true)
  })

  it('AU-SET-04 something that is not an object at all gives the defaults and is marked bad [REQ-03]', () => {
    for (const raw of ['text', 42, [1, 2], true]) {
      const r = mergeSettings(raw)
      expect(r.settings).toEqual(DEFAULT_SETTINGS)
      expect(r.bad).toBe(true)
    }
  })

  it('AU-BOOT-01 a stored value of the wrong shape starts the app on defaults, is kept once under ir.bad.settings and logs one line [REQ-03][REQ-05]', async () => {
    const prefs = new MemoryPrefs()
    const log = new FakeLog()
    await prefs.set(SETTINGS_KEY, ['not', 'settings'])
    expect(await loadSettings(prefs, log)).toEqual(DEFAULT_SETTINGS)
    expect(await prefs.get('ir.bad.settings', null)).toEqual(['not', 'settings'])
    expect(log.entries().filter((e) => e.level === 'warn')).toHaveLength(1)
    // A second start keeps the first bad copy (never overwritten) and logs its own line.
    await prefs.set(SETTINGS_KEY, 'other junk')
    await loadSettings(prefs, log)
    expect(await prefs.get('ir.bad.settings', null)).toEqual(['not', 'settings'])
    expect(log.entries().filter((e) => e.level === 'warn')).toHaveLength(2)
  })

  it('AU-BOOT-01b a failing store still gives defaults and never throws [REQ-05]', async () => {
    const prefs = new MemoryPrefs()
    prefs.setFailing(true)
    await expect(loadSettings(prefs, new FakeLog())).resolves.toEqual(DEFAULT_SETTINGS)
  })

  it('AU-SET-05 saving writes the versioned object and loading returns it [REQ-03]', async () => {
    const prefs = new MemoryPrefs()
    await saveSettings(prefs, { ...DEFAULT_SETTINGS, units: 'km', welcomeSeen: true })
    expect(await prefs.get(SETTINGS_KEY, null)).toMatchObject({ v: 1, units: 'km', welcomeSeen: true })
    expect((await loadSettings(prefs, new FakeLog())).units).toBe('km')
  })

  it('AU-SET-06 the look reaches the page: theme and contrast attributes and the text scale variable [REQ-03]', () => {
    const root = document.createElement('html')
    applyToDocument({ ...DEFAULT_SETTINGS, theme: 'dark', contrast: true, textSize: 'larger' }, root)
    expect(root.dataset.theme).toBe('dark')
    expect(root.dataset.contrast).toBe('high')
    expect(root.style.getPropertyValue('--text-scale')).toBe(String(TEXT_SCALE.larger))
    applyToDocument(DEFAULT_SETTINGS, root)
    expect(root.dataset.theme).toBeUndefined()
    expect(root.dataset.contrast).toBeUndefined()
    expect(root.style.getPropertyValue('--text-scale')).toBe('1')
  })
})
