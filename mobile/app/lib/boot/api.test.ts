import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { fakeServices } from '../adapters/fakes'
import { pressBack } from '../layers'
import type { BackDeps } from '../layers'
import { initHooks, resetHooks, setApi, hooks, delays, DEFAULT_DELAYS } from '../testhooks'
import { useUiStore } from '~/stores/ui'
import { buildTestApi } from './api'
import type { IrTest } from '../testhooks'

function rig() {
  setActivePinia(createPinia())
  const ui = useUiStore()
  const { services } = fakeServices()
  const pushed: string[] = []
  let path = '/'
  const deps: BackDeps = {
    layers: { depth: () => ui.depth, topKind: () => ui.top?.kind, topGuarded: () => ui.topGuarded(), closeTop: () => void ui.closeTop(), askGuard: () => ui.askGuard() },
    route: { path: () => path, canGoBack: () => false },
    router: { back: () => undefined, replace: () => undefined },
    appLife: { minimize: async () => undefined },
  }
  const links: string[] = []
  const api = buildTestApi({
    services,
    stage: () => 'ready',
    ready: async () => undefined,
    ui,
    router: { push: async (p) => void ((path = p), pushed.push(p)), path: () => path },
    pressBack: () => pressBack(deps),
    openLink: async (u) => void links.push(u),
    idle: async () => undefined,
  })
  return { api, ui, pushed, links, services }
}

describe('test seam', () => {
  it('AU-SEAM-01 in a debug build the hooks are read once and the delays are the production ones where the test gives none [REQ-15]', () => {
    resetHooks()
    const source: { __IR_TEST__?: IrTest } = { __IR_TEST__: { delays: { toastMs: 5 } } }
    expect(initHooks('debug', source)).toBe(source.__IR_TEST__)
    expect(delays().toastMs).toBe(5)
    expect(delays().retryBaseMs).toEqual(DEFAULT_DELAYS.retryBaseMs)
    expect(delays().splashStillStartingMs).toBe(8000)
  })

  it('AU-SEAM-02 in a release build the hooks are ignored and removed, so nothing later can read them [REQ-15]', () => {
    const source: { __IR_TEST__?: IrTest } = { __IR_TEST__: { delays: { toastMs: 5 }, config: { serverUrl: 'https://x.test/' } } }
    expect(initHooks('release', source)).toBeUndefined()
    expect(source.__IR_TEST__).toBeUndefined()
    expect(hooks()).toBeUndefined()
    expect(delays().toastMs).toBe(DEFAULT_DELAYS.toastMs)
  })

  it('AU-SEAM-03 the app writes its handles into the hooks after start-up and not when there are none [REQ-15]', () => {
    resetHooks()
    const { api } = rig()
    setApi(api)
    expect(hooks()).toBeUndefined()
    initHooks('debug', { __IR_TEST__: {} })
    setApi(api)
    expect(hooks()?.api).toBe(api)
  })

  it('AU-SEAM-04 the api drives the layers: stack lists kinds bottom first, closeAll empties it, pressBack is the real back action [REQ-15]', async () => {
    const { api, ui } = rig()
    ui.openLayer(LAYER.VIEWER, { key: 'a' })
    ui.openLayer(LAYER.WAY, { key: 'a' })
    expect(api.layers.stack()).toEqual([LAYER.VIEWER, LAYER.WAY])
    expect((await api.pressBack()).action).toBe('close-layer')
    expect(api.layers.stack()).toEqual([LAYER.VIEWER])
    api.layers.closeAll()
    expect(api.layers.stack()).toEqual([])
    expect((await api.pressBack()).action).toBe('minimize')
  })

  it('AU-SEAM-05 the api navigates, opens links and reports the stage and the services [REQ-15]', async () => {
    const { api, pushed, links, services } = rig()
    await api.router.push('/settings')
    expect(api.router.path()).toBe('/settings')
    expect(pushed).toEqual(['/settings'])
    await api.openLink('interestingrocks://place/wells-01')
    expect(links).toEqual(['interestingrocks://place/wells-01'])
    expect(api.stage()).toBe('ready')
    expect(api.services).toBe(services)
    await expect(api.ready()).resolves.toBeUndefined()
  })
})
