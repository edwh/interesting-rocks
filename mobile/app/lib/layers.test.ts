import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER_KIND, ROUTE } from '@rocks/core/nav'
import { useUiStore, discardGuard } from '~/stores/ui'
import { LAYER, pressBack } from './layers'
import type { BackDeps } from './layers'

/** A back press against the real ui store with a scripted route, router and app life. */
function rig(path: string, canGoBack: boolean) {
  setActivePinia(createPinia())
  const ui = useUiStore()
  const log: string[] = []
  const deps: BackDeps = {
    layers: {
      depth: () => ui.depth,
      topKind: () => ui.top?.kind,
      topGuarded: () => ui.topGuarded(),
      closeTop: () => void ui.closeTop(),
      askGuard: () => ui.askGuard(),
    },
    route: { path: () => path, canGoBack: () => canGoBack },
    router: { back: () => void log.push('router-back'), replace: (p) => void log.push(`replace ${p}`) },
    appLife: { minimize: async () => void log.push('minimize') },
  }
  return { ui, deps, log }
}

describe('pressBack', () => {
  it('AU-BACK-20 under the Update screen Back only sends the app to the background, whatever is open [REQ-26]', async () => {
    const { ui, deps, log } = rig(ROUTE.MAP, true)
    ui.openLayer(LAYER.WAY)
    expect(await pressBack({ ...deps, blocked: () => true })).toEqual({ action: 'minimize' })
    expect(log).toEqual(['minimize'])
    expect(ui.depth).toBe(1)
  })

  it('AU-BACK-01 with a layer open Back closes the top one and leaves the route alone [REQ-03]', async () => {
    const { ui, deps, log } = rig(ROUTE.MAP, false)
    ui.openLayer(LAYER.VIEWER, { key: 'a' })
    ui.openLayer(LAYER.WAY, { key: 'a' })
    expect(await pressBack(deps)).toEqual({ action: 'close-layer', layer: LAYER.WAY })
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER])
    expect(log).toEqual([])
  })

  it('AU-BACK-02 on the map with the card, then the list below it closed in turn, Back ends with the app sent to the background [REQ-03]', async () => {
    const { ui, deps, log } = rig(ROUTE.MAP, false)
    ui.openLayer(LAYER.LIST)
    ui.openLayer(LAYER.CARD, { key: 'wells-01' }) // a sheet replaces the list
    expect((await pressBack(deps)).action).toBe('close-layer')
    expect((await pressBack(deps)).action).toBe('minimize')
    expect(log).toEqual(['minimize'])
  })

  it('AU-BACK-03 on a route with history Back pops it, and with none it goes to the map instead of leaving [REQ-03]', async () => {
    const a = rig(ROUTE.SETTINGS, true)
    expect((await pressBack(a.deps)).action).toBe('router-back')
    expect(a.log).toEqual(['router-back'])
    const b = rig(ROUTE.SETTINGS_ABOUT, false)
    expect((await pressBack(b.deps)).action).toBe('go-map')
    expect(b.log).toEqual([`replace ${ROUTE.MAP}`])
  })

  it('AU-BACK-04 a dialog is the top layer, so Back answers it as cancel and the layer beneath stays [REQ-03]', async () => {
    const { ui, deps } = rig(ROUTE.MAP, false)
    ui.openLayer(LAYER.VIEWER, { key: 'a' })
    const answer = ui.confirm({ title: 'Sure?', confirmLabel: 'Yes', cancelLabel: 'No' })
    expect((await pressBack(deps)).layer).toBe(LAYER.DIALOG)
    await expect(answer).resolves.toBe('cancel')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER])
  })

  it('AU-BACK-05 a guarded layer asks first: Back opens the question and the layer stays until it is answered [REQ-03][REQ-08]', async () => {
    const { ui, deps } = rig(ROUTE.MAP, false)
    const answers: string[] = []
    ui.openLayer(LAYER.LOG, { key: 'p', guard: () => 'confirm', guardSpec: discardGuard((a) => answers.push(a)) })
    const pressed = pressBack(deps)
    await Promise.resolve()
    expect(ui.dialog?.title).toBe('Keep this report for later?')
    expect(ui.has(LAYER.LOG)).toBe(true)
    ui.answerDialog('third')
    expect((await pressed).action).toBe('confirm-guard')
    expect(ui.has(LAYER.LOG)).toBe(false)
    expect(answers).toEqual(['third'])
  })

  it('AU-BACK-06 a guard that says ok does not ask [REQ-03]', async () => {
    const { ui, deps } = rig(ROUTE.MAP, false)
    ui.openLayer(LAYER.LOG, { key: 'p', guard: () => 'ok', guardSpec: discardGuard() })
    expect((await pressBack(deps)).action).toBe('close-layer')
    expect(ui.dialog).toBeNull()
  })

  it('AU-NAV-20 every layer constant has a kind and every kind is used by a layer constant [REQ-03]', () => {
    expect(Object.values(LAYER).sort()).toEqual(Object.keys(LAYER_KIND).sort())
  })
})
