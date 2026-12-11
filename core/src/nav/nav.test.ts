import { describe, expect, it } from 'vitest'
import { LAYER, LAYER_KIND, LayerStack, ROUTE, asideForPick, backAction, routePath } from './index'

describe('ROUTE and LAYER constants', () => {
  it('CU-NAV-01 ROUTE values are the paths of ux.md 1.4 [REQ-03]', () => {
    expect(ROUTE).toEqual({
      MAP: '/',
      PLACES: '/places',
      REPORTS: '/reports',
      REPORT: '/reports/:id',
      SIGNIN: '/signin',
      ACCOUNT: '/account',
      ACCOUNT_DELETE: '/account/delete',
      ALERTS: '/alerts',
      ALERTS_LAYERS: '/alerts/layers',
      ALERTS_HELP: '/alerts/help',
      SETTINGS: '/settings',
      SETTINGS_DATA: '/settings/data',
      SETTINGS_ABOUT: '/settings/about',
      SETTINGS_CREDITS: '/settings/credits',
      SETTINGS_LICENCES: '/settings/licences',
      SETTINGS_PRIVACY: '/settings/privacy',
      SETTINGS_SUGGEST: '/settings/suggest',
      SETTINGS_DEVELOPER: '/settings/developer',
      SETTINGS_RULES: '/settings/rules',
    })
  })

  it('CU-NAV-02 every route path is unique and starts with a slash [REQ-03]', () => {
    const paths = Object.values(ROUTE)
    expect(new Set(paths).size).toBe(paths.length)
    for (const p of paths) expect(p.startsWith('/')).toBe(true)
  })

  it('CU-NAV-03 LAYER values and kinds are those of ux.md 1.4 and every layer has exactly one kind [REQ-03]', () => {
    expect(LAYER).toEqual({
      WELCOME: 'welcome',
      MENU: 'menu',
      LIST: 'list',
      FILTERS: 'filters',
      CARD: 'card',
      CHOOSER: 'chooser',
      VIEWER: 'viewer',
      WAY: 'way',
      LOG: 'log',
      PICK: 'pick',
      DIALOG: 'dialog',
      OFFER: 'offer',
      AGREE: 'agree',
      FLAG: 'flag',
      PROPOSE: 'propose',
      COMMENT: 'comment',
    })
    expect(LAYER_KIND).toEqual({
      welcome: 'sheet',
      menu: 'sheet',
      list: 'sheet',
      filters: 'sheet',
      card: 'sheet',
      chooser: 'sheet',
      viewer: 'full',
      way: 'full',
      log: 'full',
      pick: 'bar',
      dialog: 'dialog',
      offer: 'full',
      agree: 'full',
      flag: 'full',
      propose: 'full',
      comment: 'full',
    })
    expect(Object.keys(LAYER_KIND).sort()).toEqual(Object.values(LAYER).sort())
  })

  it('CU-NAV-04 routePath fills the :id parameter and encodes it [REQ-03]', () => {
    expect(routePath(ROUTE.REPORT, { id: 'abc-1' })).toBe('/reports/abc-1')
    expect(routePath(ROUTE.REPORT, { id: 'a/b' })).toBe('/reports/a%2Fb')
    expect(routePath(ROUTE.SETTINGS)).toBe('/settings')
    expect(() => routePath(ROUTE.REPORT)).toThrow(/id/)
  })
})

describe('LayerStack', () => {
  it('CU-NAV-05 push, top, pop, depth and closeAll behave as a stack [REQ-03]', () => {
    const s = new LayerStack()
    expect(s.top()).toBeUndefined()
    expect(s.pop()).toBeUndefined()
    s.push({ kind: LAYER.LIST })
    s.push({ kind: LAYER.CARD, key: 'a' })
    expect(s.depth()).toBe(2)
    expect(s.top()).toMatchObject({ kind: 'card', key: 'a' })
    expect(s.pop()).toMatchObject({ kind: 'card' })
    expect(s.top()).toMatchObject({ kind: 'list' })
    s.push({ kind: LAYER.MENU })
    s.closeAll()
    expect(s.depth()).toBe(0)
    expect(s.top()).toBeUndefined()
  })

  it('CU-NAV-06 pushing the same kind and key moves it to the top and does not duplicate [REQ-03]', () => {
    const s = new LayerStack()
    s.push({ kind: LAYER.CARD, key: 'a' })
    s.push({ kind: LAYER.LIST })
    s.push({ kind: LAYER.CARD, key: 'a' })
    expect(s.kinds()).toEqual(['list', 'card'])
    s.push({ kind: LAYER.CARD, key: 'b' })
    expect(s.kinds()).toEqual(['list', 'card', 'card'])
    expect(s.depth()).toBe(3)
  })

  it('CU-NAV-07 the stack is at most four deep and drops the oldest below the top [REQ-03]', () => {
    const s = new LayerStack()
    for (const k of ['welcome', 'menu', 'list', 'filters', 'card']) s.push({ kind: k })
    expect(s.depth()).toBe(4)
    expect(s.kinds()).toEqual(['menu', 'list', 'filters', 'card'])
    expect(s.top()?.kind).toBe('card')
  })

  it('CU-NAV-08 topGuarded is true only when the top layer has a guard that answers confirm [REQ-03]', () => {
    const s = new LayerStack()
    expect(s.topGuarded()).toBe(false)
    let answer: 'ok' | 'confirm' = 'confirm'
    s.push({ kind: LAYER.LOG, guard: () => answer })
    expect(s.topGuarded()).toBe(true)
    answer = 'ok'
    expect(s.topGuarded()).toBe(false)
    answer = 'confirm'
    s.push({ kind: LAYER.DIALOG })
    expect(s.topGuarded()).toBe(false)
  })

  it('CU-NAV-09 pushing an existing kind and key again replaces its guard [REQ-03]', () => {
    const s = new LayerStack()
    s.push({ kind: LAYER.LOG, key: 'x', guard: () => 'confirm' })
    s.push({ kind: LAYER.LOG, key: 'x', guard: () => 'ok' })
    expect(s.depth()).toBe(1)
    expect(s.topGuarded()).toBe(false)
  })

  it('CU-NAV-10 kinds() lists the stack bottom first and is a copy [REQ-03]', () => {
    const s = new LayerStack()
    s.push({ kind: LAYER.LIST })
    const k = s.kinds()
    k.push('hack')
    expect(s.kinds()).toEqual(['list'])
  })

  it('CU-NAV-20 review 7: every layer under pick mode steps aside for the map, Which way? and the card as well as the visit log; one opened above it does not; with no pick mode none does [REQ-08][REQ-23]', () => {
    expect(asideForPick([LAYER.CARD, LAYER.WAY, LAYER.LOG, LAYER.PICK])).toEqual([true, true, true, false])
    expect(asideForPick([LAYER.PROPOSE, LAYER.PICK])).toEqual([true, false])
    expect(asideForPick([LAYER.PICK])).toEqual([false])
    expect(asideForPick([LAYER.LOG, LAYER.PICK, LAYER.DIALOG])).toEqual([true, false, false])
    expect(asideForPick([LAYER.CARD, LAYER.LOG])).toEqual([false, false])
    expect(asideForPick([])).toEqual([])
  })
})

describe('backAction', () => {
  const cases: [string, Parameters<typeof backAction>[0], ReturnType<typeof backAction>][] = [
    ['a guarded layer asks to confirm', { layers: 1, topGuarded: true, routeIsMap: true, canGoBack: false }, 'confirm-guard'],
    ['a guarded layer on another route still confirms', { layers: 2, topGuarded: true, routeIsMap: false, canGoBack: true }, 'confirm-guard'],
    ['an unguarded layer closes', { layers: 1, topGuarded: false, routeIsMap: true, canGoBack: false }, 'close-layer'],
    ['an unguarded layer on another route closes', { layers: 3, topGuarded: false, routeIsMap: false, canGoBack: true }, 'close-layer'],
    ['no layer, not the map, history: router back', { layers: 0, topGuarded: false, routeIsMap: false, canGoBack: true }, 'router-back'],
    ['no layer, not the map, no history: go to the map', { layers: 0, topGuarded: false, routeIsMap: false, canGoBack: false }, 'go-map'],
    ['no layer, the map, no history: minimise', { layers: 0, topGuarded: false, routeIsMap: true, canGoBack: false }, 'minimize'],
    ['no layer, the map, with history: minimise', { layers: 0, topGuarded: false, routeIsMap: true, canGoBack: true }, 'minimize'],
  ]
  for (const [i, [title, input, want]] of cases.entries()) {
    it(`CU-NAV-${String(11 + i).padStart(2, '0')} ${title} [REQ-03]`, () => {
      expect(backAction(input)).toBe(want)
    })
  }

  it('CU-NAV-19 topGuarded is ignored when there is no layer [REQ-03]', () => {
    expect(backAction({ layers: 0, topGuarded: true, routeIsMap: true, canGoBack: false })).toBe('minimize')
  })
})
