import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { testConfig } from '~/lib/adapters/fakes'
import { useAppStore } from './app'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('app store', () => {
  it('AU-APP-01 it keeps the name and version the first page shows, and takes the version from the configuration [REQ-02]', () => {
    const a = useAppStore()
    expect(a.title).toBe(`Interesting Rocks ${a.version}`)
    a.setConfig(testConfig({ version: '9.9.9', build: 'release' }))
    expect(a.version).toBe('9.9.9')
    expect(a.isRelease).toBe(true)
  })

  it('AU-APP-02 the map is hidden until the places and the user database are open, and hidden again on a fatal error [REQ-03]', () => {
    const a = useAppStore()
    for (const s of ['html', 'config', 'prefs', 'data'] as const) {
      a.sink.setStage(s)
      expect(a.mapVisible, s).toBe(false)
    }
    a.sink.setStage('map')
    expect(a.mapVisible).toBe(true)
    a.sink.setFatal({ code: 'open_failed', detail: 'x' })
    expect(a.mapVisible).toBe(false)
  })

  it('AU-APP-03 the sink sets progress, banners and notices one at a time without disturbing the others [REQ-05]', () => {
    const a = useAppStore()
    a.sink.setProgress(0.4)
    a.sink.setBanner('pins_failed', true)
    a.sink.setNotice('data_needs_newer_app', true)
    expect(a.progress).toBe(0.4)
    expect(a.banners).toEqual({ userdb_memory: false, pins_failed: true })
    a.sink.setBanner('userdb_memory', true)
    a.sink.setBanner('pins_failed', false)
    expect(a.banners).toEqual({ userdb_memory: true, pins_failed: false })
    expect(a.notices.data_needs_newer_app).toBe(true)
  })

  it('AU-APP-04 the retry buttons reach the boot sequence once it has registered, and do nothing before [REQ-05]', async () => {
    const a = useAppStore()
    await a.retry()
    const calls: string[] = []
    a.registerBoot({
      retry: async () => void calls.push('retry'),
      reinstall: async () => void calls.push('reinstall'),
      retryPins: async () => void calls.push('pins'),
    })
    await a.retry()
    await a.reinstall()
    await a.retryPins()
    expect(calls).toEqual(['retry', 'reinstall', 'pins'])
  })
})
