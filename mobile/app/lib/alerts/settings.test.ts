import { describe, expect, it } from 'vitest'
import { FakeLog } from '../adapters/log/fake'
import { FakePrefs } from '../adapters/prefs/fake'
import {
  ALERTS_KEY,
  BAD_ALERTS_KEY,
  channelOf,
  defaultAlertsPrefs,
  forPlugin,
  layerIsOn,
  loadAlertsPrefs,
  mergeAlertsPrefs,
  minuteToTime,
  nearHintKey,
  saveAlertsPrefs,
  setAllLayers,
  setLayer,
  timeToMinute,
} from './settings'

describe('alert settings', () => {
  it('AU-ALERT-20 a new install is off, with no disclosure accepted, the 13 default layers, highlights and unvisited only [REQ-12]', () => {
    const d = defaultAlertsPrefs()
    expect(d.mode).toBe('off')
    expect(d.disclosureVersion).toBe(0)
    expect(d.settings.layerKeys).toHaveLength(13)
    for (const dense of ['listed', 'plaques', 'warmemorials', 'milestones', 'museums']) expect(d.settings.layerKeys).not.toContain(dense)
    expect(d.settings).toMatchObject({ highlightsOnly: true, onlyUnvisited: true, nearness: 'normal', buzz: 'vibrate', includeVehicles: false, showNamesOnLockScreen: true, pictures: true, autoStopHours: 0 })
    expect(d.settings.quietHours).toEqual({ enabled: true, startMin: 1320, endMin: 420 })
  })

  it('AU-ALERT-21 defaults are fresh copies: changing one never changes the next [REQ-12]', () => {
    const a = defaultAlertsPrefs()
    a.settings.layerKeys.push('x')
    a.settings.quietHours.enabled = false
    const b = defaultAlertsPrefs()
    expect(b.settings.layerKeys).toHaveLength(13)
    expect(b.settings.quietHours.enabled).toBe(true)
  })

  it('AU-ALERT-21b a record saved before the two acceptances were kept apart: a version under whileOpen or off was for the short text only [REQ-14]', () => {
    expect(mergeAlertsPrefs({ v: 1, mode: 'whileOpen', disclosureVersion: 1 }).prefs).toMatchObject({ disclosureVersion: 0, disclosureOpenVersion: 1 })
    expect(mergeAlertsPrefs({ v: 1, mode: 'off', disclosureVersion: 1 }).prefs).toMatchObject({ disclosureVersion: 0, disclosureOpenVersion: 1 })
    expect(mergeAlertsPrefs({ v: 1, mode: 'exploring', disclosureVersion: 1 }).prefs).toMatchObject({ disclosureVersion: 1, disclosureOpenVersion: 0 })
    expect(mergeAlertsPrefs({ v: 1, mode: 'whileOpen', disclosureVersion: 0, disclosureOpenVersion: 1 }).prefs).toMatchObject({ disclosureVersion: 0, disclosureOpenVersion: 1 })
  })

  it('AU-ALERT-22 stored values are merged field by field; one damaged field costs only itself [REQ-12]', () => {
    const { prefs, bad } = mergeAlertsPrefs({ v: 1, mode: 'whileOpen', disclosureVersion: 0, disclosureOpenVersion: 1, settings: { nearness: 'wide', buzz: 'loud', pictures: false, quietHours: { enabled: false, startMin: 60, endMin: 120 } } })
    expect(bad).toBe(true)
    expect(prefs.mode).toBe('whileOpen')
    expect(prefs.disclosureOpenVersion).toBe(1)
    expect(prefs.settings.nearness).toBe('wide')
    expect(prefs.settings.buzz).toBe('vibrate')
    expect(prefs.settings.pictures).toBe(false)
    expect(prefs.settings.quietHours).toEqual({ enabled: false, startMin: 60, endMin: 120 })
    expect(mergeAlertsPrefs(undefined).bad).toBe(false)
    expect(mergeAlertsPrefs('nonsense')).toMatchObject({ bad: true, prefs: { mode: 'off' } })
  })

  it('AU-ALERT-23 quiet hours outside 0 to 1439, a repeated layer key and more than 64 layers are cleaned, not trusted [REQ-12]', () => {
    expect(mergeAlertsPrefs({ settings: { quietHours: { enabled: true, startMin: 1440, endMin: 0 } } })).toMatchObject({ bad: true })
    const many = Array.from({ length: 80 }, (_, i) => `k${i}`)
    const { prefs } = mergeAlertsPrefs({ settings: { layerKeys: ['a', 'a', ...many] } })
    expect(prefs.settings.layerKeys).toHaveLength(64)
    expect(prefs.settings.layerKeys.filter((k) => k === 'a')).toHaveLength(1)
  })

  it('AU-ALERT-24 loading never throws; damaged text is kept once under the bad key; saving round-trips [REQ-12]', async () => {
    const prefs = new FakePrefs()
    const log = new FakeLog()
    await prefs.set(ALERTS_KEY, { mode: 'nope' })
    const loaded = await loadAlertsPrefs(prefs, log)
    expect(loaded.mode).toBe('off')
    expect(await prefs.get(BAD_ALERTS_KEY, null)).toEqual({ mode: 'nope' })
    const next = { ...loaded, mode: 'exploring' as const, disclosureVersion: 1 }
    await saveAlertsPrefs(prefs, next)
    expect(await loadAlertsPrefs(prefs, log)).toMatchObject({ mode: 'exploring', disclosureVersion: 1 })
  })

  it('AU-ALERT-25 the plugin gets a copy with the app units laid over it [REQ-12][REQ-06]', () => {
    const base = defaultAlertsPrefs().settings
    const sent = forPlugin(base, 'km')
    expect(sent.units).toBe('km')
    expect(base.units).toBe('mi')
    sent.layerKeys.push('zzz')
    expect(base.layerKeys).not.toContain('zzz')
  })

  it('AU-ALERT-26 layers are turned on and off one by one or all together, and keys the manifest does not list are kept [REQ-12]', () => {
    let s = defaultAlertsPrefs().settings
    s = setLayer(s, 'museums', true)
    expect(layerIsOn(s, 'museums')).toBe(true)
    s = setLayer(s, 'museums', true)
    expect(s.layerKeys.filter((k) => k === 'museums')).toHaveLength(1)
    s = setLayer(s, 'goldsworthy', false)
    expect(layerIsOn(s, 'goldsworthy')).toBe(false)
    s = { ...s, layerKeys: [...s.layerKeys, 'future'] }
    const none = setAllLayers(s, ['goldsworthy', 'museums', 'wells'], false)
    expect(none.layerKeys).not.toContain('wells')
    expect(none.layerKeys).toContain('future')
    const all = setAllLayers(none, ['goldsworthy', 'museums'], true)
    expect(all.layerKeys).toEqual(expect.arrayContaining(['goldsworthy', 'museums', 'future']))
  })

  it('AU-ALERT-27 the style picks the channel, nearness the hint in the units, minutes the 24-hour time [REQ-12]', () => {
    expect(channelOf('vibrate')).toBe('buzz')
    expect(channelOf('sound')).toBe('sound')
    expect(channelOf('quiet')).toBe('quiet')
    expect(nearHintKey('normal', 'mi')).toBe('alerts.near_hint.normal_mi')
    expect(nearHintKey('wide', 'km')).toBe('alerts.near_hint.wide_km')
    expect(minuteToTime(1320)).toBe('22:00')
    expect(minuteToTime(420)).toBe('07:00')
    expect(timeToMinute('07:05')).toBe(425)
    expect(timeToMinute('24:00')).toBeNull()
    expect(timeToMinute('7')).toBeNull()
  })
})
