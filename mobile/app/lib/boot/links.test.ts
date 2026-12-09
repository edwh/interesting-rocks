import { beforeEach, describe, expect, it } from 'vitest'
import { FakeLog } from '../adapters/log/fake'
import { createLinkOpener, isPersonLink } from './links'
import type { LinkDeps } from './links'

let log: FakeLog
let toasts: string[]
let shown: { id: string; lat: number; lon: number }[]
let signIns: string[]
let debugs: [string, Record<string, string>][]
let deps: LinkDeps

beforeEach(() => {
  log = new FakeLog()
  toasts = []
  shown = []
  signIns = []
  debugs = []
  deps = {
    config: { serverUrl: 'https://rocks.example.test/', build: 'debug', websiteUrl: 'https://edwh.github.io/interesting-rocks/', scheme: 'interestingrocks' },
    log,
    toast: (t) => void toasts.push(t),
    findPlace: async (id) => (id === 'wells-01' ? { lat: 51.2, lon: -2.64 } : null),
    showPlace: async (id, ll) => void shown.push({ id, ...ll }),
    signIn: async (token) => void signIns.push(token),
    debug: async (command, params) => void debugs.push([command, params]),
  }
})

describe('link opener', () => {
  it('AU-LINK-01 an app link to a known place shows that place [REQ-03]', async () => {
    await createLinkOpener(deps)('interestingrocks://place/wells-01')
    expect(shown).toEqual([{ id: 'wells-01', lat: 51.2, lon: -2.64 }])
    expect(toasts).toEqual([])
  })

  it('AU-LINK-02 the website form of a place link, with or without index.html, shows it too [REQ-03]', async () => {
    const open = createLinkOpener(deps)
    await open('https://edwh.github.io/interesting-rocks/#wells-01')
    await open('https://edwh.github.io/interesting-rocks/index.html#wells-01')
    expect(shown.map((s) => s.id)).toEqual(['wells-01', 'wells-01'])
  })

  it('AU-LINK-04 an id that is not in this version of the map gives the toast and shows nothing [REQ-03]', async () => {
    await createLinkOpener(deps)('interestingrocks://place/gone-99')
    expect(toasts).toEqual(['That place is not in this version of the map.'])
    expect(shown).toEqual([])
  })

  it('AU-LINK-05 a place that cannot be looked up is logged and tells the person it is not here, never a blank [REQ-03]', async () => {
    deps.findPlace = async () => { throw new Error('db closed') }
    await createLinkOpener(deps)('interestingrocks://place/wells-01')
    expect(toasts).toEqual(['That place is not in this version of the map.'])
    expect(log.find('could not look up')).toHaveLength(1)
  })

  it('AU-LINK-06 a sign-in link on the configured server hands its token to the sign-in seam [REQ-07]', async () => {
    await createLinkOpener(deps)('https://rocks.example.test/signin?t=abcdefghijklmnop1234')
    expect(signIns).toEqual(['abcdefghijklmnop1234'])
  })

  it('AU-LINK-07 with no sign-in seam (milestone 1) a sign-in link is ignored and logged without its token [REQ-07]', async () => {
    delete deps.signIn
    await createLinkOpener(deps)('https://rocks.example.test/signin?t=abcdefghijklmnop1234')
    expect(log.find('sign-in link')).toHaveLength(1)
    expect(JSON.stringify(log.entries())).not.toContain('abcdefghijklmnop1234')
  })

  it('AU-LINK-08 a debug link runs its command in a debug build and is ignored in a release build [REQ-15]', async () => {
    await createLinkOpener(deps)('interestingrocks://debug/open-layer?kind=menu')
    expect(debugs).toEqual([['open-layer', { kind: 'menu' }]])
    debugs.length = 0
    deps.config.build = 'release'
    await createLinkOpener(deps)('interestingrocks://debug/open-layer?kind=menu')
    expect(debugs).toEqual([])
  })

  it('AU-LINK-10 a debug command is not a link the person opened, so it does not hold back the first-start offer of alerts; a place or sign-in link is [REQ-12][REQ-15]', () => {
    expect(isPersonLink('interestingrocks://debug/beacon-state', deps.config)).toBe(false)
    expect(isPersonLink('interestingrocks://place/wells-01', deps.config)).toBe(true)
    expect(isPersonLink('https://rocks.example.test/signin?t=abcdefghijklmnop1234', deps.config)).toBe(true)
    expect(isPersonLink('https://evil.example/#wells-01', deps.config)).toBe(true)
  })

  it('AU-LINK-09 anything else is ignored and logged without its text, and a failing step never throws [REQ-03]', async () => {
    const open = createLinkOpener(deps)
    await open('https://evil.example/#wells-01')
    expect(shown).toEqual([])
    expect(log.find('unrecognised')).toHaveLength(1)
    deps.showPlace = async () => { throw new Error('map gone') }
    await expect(createLinkOpener(deps)('interestingrocks://place/wells-01')).resolves.toBeUndefined()
    expect(log.find('could not be opened')).toHaveLength(1)
  })
})
