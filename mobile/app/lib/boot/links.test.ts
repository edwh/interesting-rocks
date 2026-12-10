import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeLog } from '../adapters/log/fake'
import { createLinkOpener, isPersonLink } from './links'
import type { LinkDeps } from './links'

let log: FakeLog
let toasts: string[]
let shown: { id: string; lat: number; lon: number }[]
let signIns: string[]
let screens: string[]
let debugs: [string, Record<string, string>][]
let deps: LinkDeps

beforeEach(() => {
  log = new FakeLog()
  toasts = []
  shown = []
  signIns = []
  screens = []
  debugs = []
  deps = {
    config: { serverUrl: 'https://rocks.example.test/', build: 'debug', websiteUrl: 'https://edwh.github.io/interesting-rocks/', scheme: 'interestingrocks' },
    log,
    toast: (t) => void toasts.push(t),
    findPlace: async (id) => (id === 'wells-01' ? { lat: 51.2, lon: -2.64 } : null),
    showPlace: async (id, ll) => void shown.push({ id, ...ll }),
    signIn: { show: async () => void screens.push('signin'), approve: async (token) => (signIns.push(token), true) },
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

  it('AU-LINK-11 a sign-in link shows the sign-in screen and starts the approval without waiting for it: at a cold start the approval can only finish after start-up does, and start-up waits for the link [REQ-07]', async () => {
    const order: string[] = []
    let approved = ''
    deps.signIn = {
      show: async () => void order.push('show'),
      // never answers, as at a cold start, where the account side is built only after the link has been opened
      approve: (token) => {
        order.push('approve')
        approved = token
        return new Promise<boolean>(() => undefined)
      },
    }
    await createLinkOpener(deps)('https://rocks.example.test/signin?t=abcdefghijklmnop1234')
    expect(order).toEqual(['show', 'approve'])
    expect(approved).toBe('abcdefghijklmnop1234')
  })

  it('AU-LINK-12 an approval that fails later is logged without the token and troubles nobody; a sign-in screen that cannot be shown starts no approval [REQ-07]', async () => {
    deps.signIn = { show: async () => undefined, approve: async () => { throw new Error('the account side broke') } }
    await createLinkOpener(deps)('https://rocks.example.test/signin?t=abcdefghijklmnop1234')
    await Promise.resolve()
    await Promise.resolve()
    expect(log.find('could not be approved')).toHaveLength(1)
    expect(JSON.stringify(log.entries())).not.toContain('abcdefghijklmnop1234')
    const started: string[] = []
    deps.signIn = { show: async () => { throw new Error('no router') }, approve: async (t) => (started.push(t), true) }
    await createLinkOpener(deps)('https://rocks.example.test/signin?t=abcdefghijklmnop1234')
    expect(started).toEqual([])
    expect(log.find('could not be opened')).toHaveLength(1)
  })

  it('AU-LINK-14 the system can hand the same sign-in link over more than once (Android gives a link that started the app again at every later restart; an iPhone gives a launch link twice): it is acted on once [REQ-07]', async () => {
    const LINK = 'https://rocks.example.test/signin?t=abcdefghijklmnop1234'
    const answered = new Set<string>()
    let finish: (answered: boolean) => void = () => undefined
    deps.signIn = {
      show: async () => void screens.push('signin'),
      approve: (token) => {
        signIns.push(token)
        return new Promise<boolean>((resolve) => {
          finish = resolve
        })
      },
      answered: { has: async (t) => answered.has(t), add: async (t) => void answered.add(t) },
    }
    const open = createLinkOpener(deps)
    // twice in one run, the second while the first is still being approved
    await open(LINK)
    await open(LINK)
    expect(signIns).toEqual(['abcdefghijklmnop1234'])
    expect(screens).toEqual(['signin'])
    // the server answers: the link is remembered as answered
    finish(true)
    await vi.waitFor(() => expect(answered.has('abcdefghijklmnop1234')).toBe(true))
    // handed over again, now or after a restart (a new opener over the same record): nothing is shown and nothing is sent
    await open(LINK)
    await createLinkOpener(deps)(LINK)
    expect(signIns).toHaveLength(1)
    expect(screens).toHaveLength(1)
    expect(log.find('already answered')).toHaveLength(2)
    expect(JSON.stringify(log.entries())).not.toContain('abcdefghijklmnop1234')
    // another link is another matter
    await open('https://rocks.example.test/signin?t=zyxwvutsrqponmlk9876')
    expect(signIns).toHaveLength(2)
  })

  it('AU-LINK-15 a link the server could not be asked about (no connection) is not remembered: handed over again, it is tried again [REQ-07]', async () => {
    const LINK = 'https://rocks.example.test/signin?t=abcdefghijklmnop1234'
    const answered = new Set<string>()
    let reachable = false
    deps.signIn = {
      show: async () => void screens.push('signin'),
      approve: async (token) => (signIns.push(token), reachable),
      answered: { has: async (t) => answered.has(t), add: async (t) => void answered.add(t) },
    }
    const open = createLinkOpener(deps)
    await open(LINK)
    await vi.waitFor(() => expect(signIns).toHaveLength(1))
    await Promise.resolve()
    expect(answered.size).toBe(0)
    reachable = true
    await vi.waitFor(async () => {
      await open(LINK)
      expect(signIns).toHaveLength(2)
    })
    await vi.waitFor(() => expect(answered.size).toBe(1))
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
