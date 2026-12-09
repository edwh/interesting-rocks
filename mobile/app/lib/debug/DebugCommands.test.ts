import { beforeEach, describe, expect, it } from 'vitest'
import { fakeServices } from '../adapters/fakes'
import type { Fakes } from '../adapters/fakes'
import { createDebugCommands, RESET_KEYS } from './DebugCommands'
import type { DebugDeps } from './DebugCommands'

let fakes: Fakes
let layers: [string, string | undefined][]
let links: string[]
let resets: string[]
let deps: DebugDeps

beforeEach(() => {
  const f = fakeServices()
  fakes = f.fakes
  layers = []
  links = []
  resets = []
  deps = {
    prefs: fakes.prefs,
    links: fakes.links,
    beacon: fakes.beacon,
    log: fakes.log,
    config: f.services.config,
    openLayer: (kind, key) => void layers.push([kind, key]),
    openLink: async (u) => void links.push(u),
    snapshot: () => ({ stage: 'done', route: '/', layerDepth: 2 }),
    resetPlaces: async () => void resets.push('places'),
    resetUser: async () => void resets.push('user'),
  }
})

describe('DebugCommands', () => {
  it('AU-DBG-01 open-layer pushes the named layer so the back button can be tested without driving the screen [REQ-15]', async () => {
    await createDebugCommands(deps)('open-layer', { kind: 'menu' })
    expect(layers).toEqual([['menu', undefined]])
  })

  it('AU-DBG-02 open-layer refuses a kind that is not a layer constant, and logs it [REQ-15]', async () => {
    await createDebugCommands(deps)('open-layer', { kind: 'nonsense' })
    expect(layers).toEqual([])
    expect(fakes.log.find('open-layer')).toHaveLength(1)
  })

  it('AU-DBG-03 open-link runs the same code as a link from the system, with the url given [REQ-15]', async () => {
    await createDebugCommands(deps)('open-link', { url: 'interestingrocks://place/wells-01' })
    expect(links).toEqual(['interestingrocks://place/wells-01'])
  })

  it('AU-DBG-04 beacon-state emits one beacon with the stage, the route and the layer depth [REQ-15]', async () => {
    await createDebugCommands(deps)('beacon-state', {})
    expect(fakes.beacon.events).toEqual([{ name: 'state', data: { stage: 'done', route: '/', layerDepth: 2 } }])
  })

  it('AU-DBG-05 directions calls the links port with the place given, as the card does [REQ-15]', async () => {
    await createDebugCommands(deps)('directions', { lat: '50.81', lon: '-2.47', name: 'Cerne Abbas Giant' })
    expect(fakes.links.directionsFor).toEqual([{ lat: 50.81, lon: -2.47, name: 'Cerne Abbas Giant' }])
  })

  it('AU-DBG-06 directions with a coordinate that is not a number does nothing and is logged [REQ-15]', async () => {
    await createDebugCommands(deps)('directions', { lat: 'north', lon: '1', name: 'x' })
    expect(fakes.links.directionsFor).toEqual([])
    expect(fakes.log.find('directions')).toHaveLength(1)
  })

  it('AU-DBG-07 reset clears every key the app keeps, then the places marker and the user database [REQ-15]', async () => {
    for (const k of RESET_KEYS) await fakes.prefs.set(k, 1)
    await fakes.prefs.set('ir.unrelated', 1)
    await createDebugCommands(deps)('reset', {})
    for (const k of RESET_KEYS) expect(await fakes.prefs.get(k, 'gone')).toBe('gone')
    expect(await fakes.prefs.get('ir.unrelated', 'gone')).toBe(1)
    expect(resets).toEqual(['places', 'user'])
  })

  it('AU-DBG-08 settings sets the server and data addresses under the same rules as the developer corner [REQ-15]', async () => {
    await createDebugCommands(deps)('settings', { server: 'http://10.0.2.2:7414', data: 'https://data.example.test/' })
    expect(await fakes.prefs.get('ir.dev.overrides.v1', null)).toEqual({ serverUrl: 'http://10.0.2.2:7414/', dataUrl: 'https://data.example.test/' })
  })

  it('AU-DBG-09 an address the rules refuse is not stored and is logged [REQ-02][REQ-17]', async () => {
    await createDebugCommands(deps)('settings', { server: 'http://evil.example.test/' })
    expect(await fakes.prefs.get('ir.dev.overrides.v1', null)).toBeNull()
    expect(fakes.log.find('refused')).toHaveLength(1)
  })

  it('AU-DBG-10 commands for features of later milestones say they are not in this build instead of failing [REQ-15]', async () => {
    const run = createDebugCommands(deps)
    for (const c of ['sync', 'report']) await run(c, {})
    expect(fakes.log.find('not in this build')).toHaveLength(2)
  })

  it('AU-DBG-22 signin hands an address to the sign-in screen\'s own submit, so a script can sign in as the store reviewer; it refuses what is not an address [REQ-07][REQ-15]', async () => {
    const asked: string[] = []
    deps.signIn = async (email) => void asked.push(email)
    const run = createDebugCommands(deps)
    await run('signin', { email: 'store.reviewer.account.x@review.invalid' })
    await run('signin', { email: 'not an address' })
    await run('signin', {})
    expect(asked).toEqual(['store.reviewer.account.x@review.invalid'])
    expect(fakes.log.find('signin')).toHaveLength(2)
    deps.signIn = undefined
    await run('signin', { email: 'store.reviewer.account.x@review.invalid' })
    expect(fakes.log.find('signin')).toHaveLength(3)
  })

  it('AU-DBG-16 route goes to a page of the app, so a script reaches Nearby alerts without driving the menu [REQ-12][REQ-15]', async () => {
    const went: string[] = []
    deps.navigate = async (p) => void went.push(p)
    const run = createDebugCommands(deps)
    await run('route', { path: '/alerts' })
    await run('route', { path: '/alerts/layers' })
    expect(went).toEqual(['/alerts', '/alerts/layers'])
  })

  it('AU-DBG-17 route refuses what is not a path of the app, and says so [REQ-12][REQ-15]', async () => {
    const went: string[] = []
    deps.navigate = async (p) => void went.push(p)
    const run = createDebugCommands(deps)
    await run('route', { path: 'https://evil.example/' })
    await run('route', { path: '//evil.example' })
    await run('route', { path: '/alerts/../x y' })
    await run('route', {})
    expect(went).toEqual([])
    expect(fakes.log.find('route:')).toHaveLength(4)
  })

  it('AU-DBG-18 explore-start and explore-stop do what the Start and Stop buttons do, and each is followed by an alerts-state beacon [REQ-12][REQ-15]', async () => {
    const calls: string[] = []
    deps.exploreStart = async () => void calls.push('start')
    deps.exploreStop = async () => void calls.push('stop')
    deps.alertsState = () => ({ mode: 'exploring', state: 'running' })
    const run = createDebugCommands(deps)
    await run('explore-start', {})
    await run('explore-stop', {})
    expect(calls).toEqual(['start', 'stop'])
    expect(fakes.beacon.events).toEqual([
      { name: 'alerts-state', data: { mode: 'exploring', state: 'running' } },
      { name: 'alerts-state', data: { mode: 'exploring', state: 'running' } },
    ])
  })

  it('AU-DBG-19 explore-start in a build with no alerts says so and does not fail [REQ-12][REQ-15]', async () => {
    await createDebugCommands(deps)('explore-start', {})
    expect(fakes.log.find('explore-start')).toHaveLength(1)
  })

  it('AU-DBG-21 alerts-settings changes the nearby-alert settings the way the screen does, from a JSON object, and refuses anything else [REQ-12][REQ-15]', async () => {
    const patches: unknown[] = []
    deps.alertsSettings = async (patch) => void patches.push(patch)
    const run = createDebugCommands(deps)
    await run('alerts-settings', { json: '{"quietHours":{"enabled":false,"startMin":1320,"endMin":420},"buzz":"quiet"}' })
    await run('alerts-settings', { json: '[1]' })
    await run('alerts-settings', { json: 'not json' })
    await run('alerts-settings', {})
    expect(patches).toEqual([{ quietHours: { enabled: false, startMin: 1320, endMin: 420 }, buzz: 'quiet' }])
    expect(fakes.log.find('alerts-settings')).toHaveLength(3)
  })

  it('AU-DBG-20 alerts-state emits the mode and the set-up state without starting anything [REQ-12][REQ-15]', async () => {
    deps.alertsState = () => ({ mode: 'whileOpen', state: 'open' })
    await createDebugCommands(deps)('alerts-state', {})
    expect(fakes.beacon.events).toEqual([{ name: 'alerts-state', data: { mode: 'whileOpen', state: 'open' } }])
  })

  it('AU-DBG-11 an unknown command is logged and does nothing [REQ-15]', async () => {
    await createDebugCommands(deps)('rm-rf', {})
    expect(fakes.log.find('unknown')).toHaveLength(1)
  })

  it('AU-DBG-13 mark visits or wants a place by id, then reports the counts in a marks beacon, so a script can prove it survived a restart [REQ-09][REQ-15]', async () => {
    const calls: [string, string][] = []
    deps.markPlace = async (id, as) => void calls.push([id, as])
    deps.marksCount = () => ({ visited: 3, wishlist: 1 })
    const run = createDebugCommands(deps)
    await run('mark', { id: 'wells-01', as: 'visited' })
    await run('mark', { id: 'wells-02', as: 'wishlist' })
    await run('mark', { id: 'wells-01', as: 'none' })
    await run('marks', {})
    expect(calls).toEqual([['wells-01', 'visited'], ['wells-02', 'wishlist'], ['wells-01', 'none']])
    expect(fakes.beacon.events).toEqual([
      { name: 'marks', data: { visited: 3, wishlist: 1 } },
      { name: 'marks', data: { visited: 3, wishlist: 1 } },
      { name: 'marks', data: { visited: 3, wishlist: 1 } },
      { name: 'marks', data: { visited: 3, wishlist: 1 } },
    ])
  })

  it('AU-DBG-14 mark refuses an id that is not an id and a state it does not know, and marks nothing [REQ-09][REQ-15]', async () => {
    const calls: string[] = []
    deps.markPlace = async (id) => void calls.push(id)
    deps.marksCount = () => ({ visited: 0, wishlist: 0 })
    const run = createDebugCommands(deps)
    await run('mark', { id: '../x', as: 'visited' })
    await run('mark', { id: 'wells-01', as: 'loved' })
    await run('mark', {})
    expect(calls).toEqual([])
    expect(fakes.log.find('mark:')).toHaveLength(3)
  })

  it('AU-DBG-15 locate starts watching the position, as the locate button does, so an injected fix reaches the app [REQ-06][REQ-15]', async () => {
    let started = 0
    deps.locate = async () => void started++
    await createDebugCommands(deps)('locate', {})
    expect(started).toBe(1)
    // a build that has no position (the e2e fakes) just says so and does not fail
    deps.locate = undefined
    await createDebugCommands(deps)('locate', {})
    expect(fakes.log.find('locate')).toHaveLength(1)
  })

  it('AU-DBG-12 a command that throws is logged and never reaches the caller [REQ-15]', async () => {
    deps.openLink = async () => { throw new Error('boom') }
    await expect(createDebugCommands(deps)('open-link', { url: 'x' })).resolves.toBeUndefined()
    expect(fakes.log.find('failed')).toHaveLength(1)
  })
})
