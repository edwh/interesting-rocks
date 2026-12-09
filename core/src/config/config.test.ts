import { describe, expect, it } from 'vitest'
import { DEFAULT_TILE_URL, DEFAULT_WEBSITE_URL, checkAddress, hostOf, resolveConfig } from './index'
import type { BuildDefaults } from './index'

const base: BuildDefaults = {
  version: '0.1.0',
  versionCode: 100,
  build: 'debug',
  gitDescribe: 'v0.1.0-3-gabc1234',
  appId: 'uk.org.interestingrocks',
  scheme: 'interestingrocks',
}

describe('checkAddress', () => {
  it('CU-CONFIG-01 a trailing slash is added once to the server and data addresses [REQ-02]', () => {
    expect(checkAddress('serverUrl', 'https://rocks.example.org', 'release')).toEqual({
      ok: true,
      url: 'https://rocks.example.org/',
    })
    expect(checkAddress('serverUrl', 'https://rocks.example.org/', 'release')).toEqual({
      ok: true,
      url: 'https://rocks.example.org/',
    })
    expect(checkAddress('dataUrl', 'https://rocks.example.org/data', 'release')).toEqual({
      ok: true,
      url: 'https://rocks.example.org/data/',
    })
  })

  it('CU-CONFIG-02 https is accepted in every build, with a port or a path [REQ-02][REQ-17]', () => {
    for (const build of ['release', 'debug', 'e2e'] as const) {
      expect(checkAddress('serverUrl', 'https://a.example.org:8443/api', build)).toEqual({
        ok: true,
        url: 'https://a.example.org:8443/api/',
      })
    }
  })

  it('CU-CONFIG-03 http is accepted outside release only for 10.0.2.2, localhost and 127.0.0.1 [REQ-02][REQ-17]', () => {
    for (const host of ['10.0.2.2', 'localhost', '127.0.0.1']) {
      for (const build of ['debug', 'e2e'] as const) {
        const r = checkAddress('serverUrl', `http://${host}:7411`, build)
        expect(r).toEqual({ ok: true, url: `http://${host}:7411/` })
      }
    }
    for (const host of ['example.org', '192.168.1.5', '10.0.2.3', 'localhost.evil.example', '127.0.0.2']) {
      const r = checkAddress('serverUrl', `http://${host}/`, 'debug')
      expect(r.ok).toBe(false)
    }
  })

  it('CU-CONFIG-04 other schemes, userinfo, spaces, queries and empty hosts are refused [REQ-02][REQ-17]', () => {
    const bad = [
      'ftp://example.org/',
      'javascript:alert(1)',
      'example.org',
      '//example.org/',
      'https://user:pw@example.org/',
      'https://exa mple.org/',
      'https://example.org/?x=1',
      'https://example.org/#top',
      'https:///path',
      'https://',
    ]
    for (const raw of bad) {
      expect(checkAddress('serverUrl', raw, 'debug').ok, raw).toBe(false)
    }
  })

  it('CU-CONFIG-05 a release build refuses every http address, even loopback [REQ-17]', () => {
    for (const host of ['10.0.2.2', 'localhost', '127.0.0.1']) {
      expect(checkAddress('serverUrl', `http://${host}:7411/`, 'release').ok).toBe(false)
    }
  })

  it('CU-CONFIG-06 the tile address keeps its placeholders and takes no slash [REQ-02]', () => {
    expect(checkAddress('tileUrl', 'https://tile.example.org/{z}/{x}/{y}.png', 'release')).toEqual({
      ok: true,
      url: 'https://tile.example.org/{z}/{x}/{y}.png',
    })
    expect(checkAddress('tileUrl', 'https://tile.example.org/{z}/{x}/{y}.png?key=1', 'release').ok).toBe(true)
  })

  it('CU-CONFIG-07 scheme and host are lower-cased and an empty address means none [REQ-02]', () => {
    expect(checkAddress('serverUrl', 'HTTPS://Rocks.Example.ORG/Api', 'release')).toEqual({
      ok: true,
      url: 'https://rocks.example.org/Api/',
    })
    expect(checkAddress('serverUrl', '', 'release')).toEqual({ ok: true, url: '' })
  })
})

describe('hostOf', () => {
  it('CU-CONFIG-08 hostOf gives the lower-case host without port, or null [REQ-07]', () => {
    expect(hostOf('https://Rocks.Example.org:8443/signin?t=x')).toBe('rocks.example.org')
    expect(hostOf('http://10.0.2.2:7411/')).toBe('10.0.2.2')
    expect(hostOf('mailto:a@b.c')).toBeNull()
    expect(hostOf('')).toBeNull()
  })
})

describe('resolveConfig', () => {
  it('CU-CONFIG-09 with nothing set there is no server, no data address and the default tiles [REQ-17]', () => {
    const r = resolveConfig(base)
    expect(r.config.serverUrl).toBe('')
    expect(r.config.dataUrl).toBe('')
    expect(r.config.tileUrl).toBe(DEFAULT_TILE_URL)
    expect(r.config.websiteUrl).toBe(DEFAULT_WEBSITE_URL)
    expect(r.config.userAgentToken).toBe(`InterestingRocks/0.1.0 (+${DEFAULT_WEBSITE_URL})`)
    expect(r.refused).toEqual([])
  })

  it('CU-CONFIG-20 the website is interesting-rocks.org, and the user-agent token names it [REQ-17]', () => {
    expect(DEFAULT_WEBSITE_URL).toBe('https://interesting-rocks.org/')
    expect(resolveConfig(base).config.userAgentToken).toBe('InterestingRocks/0.1.0 (+https://interesting-rocks.org/)')
  })

  it('CU-CONFIG-10 precedence is hooks, then developer override, then build defaults, and the source is reported [REQ-02]', () => {
    const d = { ...base, serverUrl: 'https://build.example.org/', tileUrl: 'https://build.example.org/t/{z}/{x}/{y}.png' }
    const o = { serverUrl: 'https://override.example.org/', tileUrl: 'https://override.example.org/t/{z}/{x}/{y}.png' }
    const h = { serverUrl: 'https://hooks.example.org/' }
    const r = resolveConfig(d, o, h)
    expect(r.config.serverUrl).toBe('https://hooks.example.org/')
    expect(r.config.tileUrl).toBe('https://override.example.org/t/{z}/{x}/{y}.png')
    expect(r.sources.serverUrl).toBe('hooks')
    expect(r.sources.tileUrl).toBe('override')
    expect(r.sources.dataUrl).toBe('build')
    expect(resolveConfig(d).config.serverUrl).toBe('https://build.example.org/')
    expect(resolveConfig(d).sources.serverUrl).toBe('build')
  })

  it('CU-CONFIG-11 a refused address is logged for the caller and the next lower source is used [REQ-02][REQ-17]', () => {
    const d = { ...base, serverUrl: 'https://build.example.org/' }
    const r = resolveConfig(d, { serverUrl: 'http://evil.example.org/' }, { serverUrl: 'ftp://x/' })
    expect(r.config.serverUrl).toBe('https://build.example.org/')
    expect(r.sources.serverUrl).toBe('build')
    expect(r.refused.map((x) => [x.key, x.source])).toEqual([
      ['serverUrl', 'hooks'],
      ['serverUrl', 'override'],
    ])
    expect(r.refused[0]?.message).toBe('config: address refused')
  })

  it('CU-CONFIG-12 in a release build the hooks are ignored and a developer override must be https [REQ-17]', () => {
    const d = { ...base, build: 'release' as const, serverUrl: 'https://build.example.org/' }
    const r = resolveConfig(d, { serverUrl: 'http://10.0.2.2:7411/' }, { serverUrl: 'https://hooks.example.org/', build: 'debug' })
    expect(r.config.build).toBe('release')
    expect(r.config.serverUrl).toBe('https://build.example.org/')
    expect(r.refused.map((x) => x.source)).toEqual(['override'])
    const ok = resolveConfig(d, { serverUrl: 'https://override.example.org' })
    expect(ok.config.serverUrl).toBe('https://override.example.org/')
  })

  it('CU-CONFIG-13 the data address defaults to the effective server address plus data/, and an explicit one wins [REQ-05]', () => {
    const d = { ...base, serverUrl: 'https://build.example.org/' }
    expect(resolveConfig(d).config.dataUrl).toBe('https://build.example.org/data/')
    expect(resolveConfig(d, undefined, { serverUrl: 'https://hooks.example.org' }).config.dataUrl).toBe(
      'https://hooks.example.org/data/',
    )
    const r = resolveConfig(d, { dataUrl: 'https://cdn.example.org/files' })
    expect(r.config.dataUrl).toBe('https://cdn.example.org/files/')
    expect(r.sources.dataUrl).toBe('override')
  })

  it('CU-CONFIG-14 an empty address from a source means none and still wins over lower sources [REQ-17]', () => {
    const d = { ...base, serverUrl: 'https://build.example.org/' }
    const r = resolveConfig(d, undefined, { serverUrl: '', tileUrl: '' })
    expect(r.config.serverUrl).toBe('')
    expect(r.config.dataUrl).toBe('')
    expect(r.config.tileUrl).toBe('')
    expect(r.sources.serverUrl).toBe('hooks')
  })

  it('CU-CONFIG-15 hooks may replace the build kind and version outside release, and the user agent follows [REQ-15]', () => {
    const r = resolveConfig(base, undefined, { build: 'e2e', version: '9.9.9' })
    expect(r.config.build).toBe('e2e')
    expect(r.config.userAgentToken).toBe(`InterestingRocks/9.9.9 (+${DEFAULT_WEBSITE_URL})`)
    const http = resolveConfig(base, undefined, { build: 'e2e', serverUrl: 'http://127.0.0.1:7411' })
    expect(http.config.serverUrl).toBe('http://127.0.0.1:7411/')
  })
})
