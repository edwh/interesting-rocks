import { describe, expect, it } from 'vitest'
import { MemoryPrefs } from '@rocks/core/ports'
import type { RuntimeConfig } from '@rocks/core/config'
import type { HttpPort, HttpRequest, LogEntry } from '@rocks/core/ports'
import { TransportError } from '@rocks/core/ports'
import {
  DEV_ON_KEY,
  DEV_OVERRIDES_KEY,
  addressError,
  diagnosticsText,
  effectiveAddresses,
  isDevOn,
  loadOverrides,
  saveOverride,
  setDevOn,
  testConnection,
} from './devCorner'

const config: RuntimeConfig = {
  version: '0.1.0',
  versionCode: 100,
  build: 'release',
  gitDescribe: 'v0.1.0-3-gabc1234',
  appId: 'uk.org.interestingrocks',
  scheme: 'interestingrocks',
  serverUrl: 'https://rocks.example.org/',
  dataUrl: 'https://rocks.example.org/data/',
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  websiteUrl: 'https://edwh.github.io/interesting-rocks/',
  userAgentToken: 'InterestingRocks/0.1.0',
}

describe('developer corner addresses', () => {
  it('AU-DEV-01 release builds take only https; debug builds also take http to the emulator host and loopback [REQ-17]', () => {
    expect(addressError('serverUrl', 'https://rocks.example.org', 'release')).toBeNull()
    expect(addressError('serverUrl', 'http://10.0.2.2:7411', 'release')).toBe('dev.invalid')
    expect(addressError('serverUrl', 'ftp://rocks.example.org', 'release')).toBe('dev.invalid')
    expect(addressError('serverUrl', 'http://10.0.2.2:7411', 'debug')).toBeNull()
    expect(addressError('dataUrl', 'http://localhost:7410/data', 'e2e')).toBeNull()
    expect(addressError('serverUrl', 'http://example.org', 'debug')).toBe('dev.invalid_debug')
    expect(addressError('serverUrl', '', 'release')).toBeNull()
  })

  it('AU-DEV-02 a typed address is kept as typed (tidied), an empty one means none, a refused one is not kept [REQ-17]', async () => {
    const prefs = new MemoryPrefs()
    expect(await saveOverride(prefs, 'serverUrl', ' https://Rocks.Example.org/api ', 'release')).toEqual({ ok: true, url: 'https://rocks.example.org/api/' })
    expect(await saveOverride(prefs, 'dataUrl', '', 'release')).toEqual({ ok: true, url: '' })
    expect(await saveOverride(prefs, 'serverUrl', 'http://10.0.2.2/', 'release')).toEqual({ ok: false, error: 'dev.invalid' })
    expect(await loadOverrides(prefs)).toEqual({ serverUrl: 'https://rocks.example.org/api/', dataUrl: '' })
    expect(await prefs.get(DEV_OVERRIDES_KEY, null)).toEqual({ serverUrl: 'https://rocks.example.org/api/', dataUrl: '' })
  })

  it('AU-DEV-03 stored overrides of the wrong shape are dropped, keeping the good ones [REQ-17]', async () => {
    const prefs = new MemoryPrefs()
    await prefs.set(DEV_OVERRIDES_KEY, { serverUrl: 42, dataUrl: 'https://cdn.example.org/', other: 'x' })
    expect(await loadOverrides(prefs)).toEqual({ dataUrl: 'https://cdn.example.org/' })
    await prefs.set(DEV_OVERRIDES_KEY, 'nonsense')
    expect(await loadOverrides(prefs)).toEqual({})
  })

  it('AU-DEV-04 the corner is on in debug builds, and in release only once turned on [REQ-17]', async () => {
    const prefs = new MemoryPrefs()
    expect(await isDevOn(prefs, 'debug')).toBe(true)
    expect(await isDevOn(prefs, 'release')).toBe(false)
    await setDevOn(prefs)
    expect(await prefs.get(DEV_ON_KEY, false)).toBe(true)
    expect(await isDevOn(prefs, 'release')).toBe(true)
  })
})

function http(answer: (r: HttpRequest) => Promise<{ status: number; text: string }>): HttpPort & { asked: HttpRequest[] } {
  const asked: HttpRequest[] = []
  return {
    asked,
    async request(r) {
      asked.push(r)
      const a = await answer(r)
      return { status: a.status, headers: {}, text: a.text }
    },
  }
}

describe('effective addresses', () => {
  it('AU-DEV-07 each address in effect says whether it came from the build, an override or the test hooks [REQ-17]', () => {
    const defaults = { version: '0.1.0', versionCode: 100, build: 'debug' as const, gitDescribe: 'x', appId: 'a', scheme: 's', serverUrl: 'https://build.example.org/' }
    const running = { ...config, build: 'debug' as const, serverUrl: 'https://over.example.org/', dataUrl: 'http://127.0.0.1:7410/data/', tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }
    const r = effectiveAddresses(running, defaults, { serverUrl: 'https://over.example.org/' })
    expect(r).toEqual([
      { key: 'serverUrl', value: 'https://over.example.org/', source: 'override' },
      { key: 'dataUrl', value: 'http://127.0.0.1:7410/data/', source: 'hooks' },
      { key: 'tileUrl', value: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', source: 'build' },
    ])
  })
})

describe('test the connection', () => {
  it('AU-DEV-05 asks the health address and reports the server version, or that it could not reach it [REQ-17]', async () => {
    const ok = http(async () => ({ status: 200, text: JSON.stringify({ ok: true, version: '1.2.3' }) }))
    expect(await testConnection(ok, 'https://rocks.example.org/')).toEqual({ ok: true, version: '1.2.3' })
    expect(ok.asked[0]?.url).toBe('https://rocks.example.org/v1/health')
    expect(ok.asked[0]?.method).toBe('GET')
    const down = http(async () => ({ status: 503, text: JSON.stringify({ ok: false }) }))
    expect(await testConnection(down, 'https://rocks.example.org/')).toEqual({ ok: false })
    const garbled = http(async () => ({ status: 200, text: '<html>' }))
    expect(await testConnection(garbled, 'https://rocks.example.org/')).toEqual({ ok: false })
    const gone = http(async () => {
      throw new TransportError('unreachable', 'no route')
    })
    expect(await testConnection(gone, 'https://rocks.example.org/')).toEqual({ ok: false })
    expect(await testConnection(gone, '')).toEqual({ ok: false })
    expect(gone.asked).toHaveLength(1)
  })
})

describe('diagnostics', () => {
  it('AU-DEV-06 hold the versions, the kinds of recent errors and the log, never an email address or a position [REQ-14][REQ-17]', () => {
    const entries: LogEntry[] = [
      { t: Date.UTC(2026, 11, 9, 8, 0, 0), level: 'info', tag: 'boot', msg: 'started' },
      { t: Date.UTC(2026, 11, 9, 8, 0, 1), level: 'error', tag: 'sync', msg: 'failed for someone@example.org', data: { lat: '51.50740' } },
      { t: Date.UTC(2026, 11, 9, 8, 0, 2), level: 'warn', tag: 'data', msg: 'slow' },
      { t: Date.UTC(2026, 11, 9, 8, 0, 3), level: 'error', tag: 'sync', msg: 'again at -2.47470' },
    ]
    const text = diagnosticsText(config, '2026-12-06.abc', entries)
    expect(text).toContain('0.1.0 (100) release v0.1.0-3-gabc1234')
    expect(text).toContain('2026-12-06.abc')
    expect(text).toMatch(/sync 2, data 1/)
    expect(text).toContain('2026-12-09T08:00:01.000Z error sync failed for [email] lat=[num]')
    expect(text).not.toContain('someone@example.org')
    expect(text).not.toContain('51.5074')
    expect(text).not.toContain('2.4747')
  })
})
