import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '~/lib/settings'
import { useSettingsStore } from './settings'

let t: TestApp
beforeEach(() => {
  t = makeTestApp()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('style')
})

describe('settings store', () => {
  it('AU-SET-10 it starts on the defaults and load reads what was saved [REQ-03]', async () => {
    await t.services.prefs.set(SETTINGS_KEY, { v: 1, units: 'km', haptics: false })
    const s = useSettingsStore()
    expect(s.values).toEqual(DEFAULT_SETTINGS)
    expect(s.loaded).toBe(false)
    await s.load()
    expect(s.loaded).toBe(true)
    expect(s.units).toBe('km')
    expect(s.values.haptics).toBe(false)
  })

  it('AU-SET-11 a change shows at once, is saved behind it, and reaches the haptics adapter and the page [REQ-03]', async () => {
    const s = useSettingsStore()
    await s.load()
    s.change({ key: 'theme', value: 'dark' })
    s.change({ key: 'haptics', value: false })
    expect(s.values.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(t.fakes.haptics.enabled).toBe(false)
    await s.settled()
    expect(await t.services.prefs.get(SETTINGS_KEY, null)).toMatchObject({ v: 1, theme: 'dark', haptics: false })
  })

  it('AU-SET-12 a failed write is logged and the value stays for this run [REQ-03]', async () => {
    const s = useSettingsStore()
    await s.load()
    ;(t.fakes.prefs as unknown as { setFailing(on: boolean): void }).setFailing(true)
    s.change({ key: 'units', value: 'km' })
    await s.settled()
    expect(s.units).toBe('km')
    expect(t.fakes.log.find('could not save')).toHaveLength(1)
  })

  it('AU-SET-13 the welcome sheet flag survives a restart [REQ-03]', async () => {
    const first = useSettingsStore()
    await first.load()
    first.change({ key: 'welcomeSeen', value: true })
    await first.settled()
    const again = makeTestApp({ prefs: t.services.prefs })
    const second = useSettingsStore()
    await second.load()
    expect(second.welcomeSeen).toBe(true)
    expect(again.services.prefs).toBe(t.services.prefs)
  })
})
