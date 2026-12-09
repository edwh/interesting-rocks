import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { useUiStore, discardGuard } from './ui'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('ui store layers', () => {
  it('AU-NAV-01 opening a layer puts it on top and a second open of the same one moves it up without a copy [REQ-03]', () => {
    const ui = useUiStore()
    ui.openLayer(LAYER.CARD, { key: 'a' })
    ui.openLayer(LAYER.VIEWER, { key: 'v' })
    ui.openLayer(LAYER.CARD, { key: 'a' })
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER, LAYER.CARD])
    expect(ui.depth).toBe(2)
  })

  it('AU-NAV-02 only one sheet is open at a time: a new sheet replaces the old one [REQ-03]', () => {
    const ui = useUiStore()
    ui.openLayer(LAYER.LIST)
    ui.openLayer(LAYER.CARD, { key: 'wells-01' })
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.CARD])
    ui.openLayer(LAYER.VIEWER)
    ui.openLayer(LAYER.MENU)
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER, LAYER.MENU])
  })

  it('AU-NAV-03 props given at open reach the layer view, and closeLayer removes a layer from the middle [REQ-03]', () => {
    const ui = useUiStore()
    ui.openLayer(LAYER.CARD, { key: 'x', props: { placeId: 'x' } })
    ui.openLayer(LAYER.WAY, { key: 'x' })
    expect(ui.layers[0]?.props).toEqual({ placeId: 'x' })
    ui.closeLayer(LAYER.CARD, 'x')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.WAY])
  })

  it('AU-NAV-04 closeTop pops one layer and closeAll empties the stack [REQ-03]', () => {
    const ui = useUiStore()
    ui.openLayer(LAYER.CARD, { key: 'a' })
    ui.openLayer(LAYER.WAY, { key: 'a' })
    expect(ui.closeTop()).toBe(LAYER.WAY)
    expect(ui.closeTop()).toBe(LAYER.CARD)
    expect(ui.closeTop()).toBeUndefined()
    ui.openLayer(LAYER.LOG)
    ui.closeAll()
    expect(ui.depth).toBe(0)
  })

  it('AU-NAV-05 modalOpen is true for a sheet or a full-height layer and false with only a dialog or nothing [REQ-03]', async () => {
    const ui = useUiStore()
    expect(ui.modalOpen).toBe(false)
    ui.openLayer(LAYER.FILTERS)
    expect(ui.modalOpen).toBe(true)
    ui.closeAll()
    const p = ui.confirm({ title: 'T', confirmLabel: 'Yes', cancelLabel: 'No' })
    expect(ui.modalOpen).toBe(false)
    ui.answerDialog('cancel')
    await p
  })
})

describe('ui store dialogs', () => {
  const spec = { title: 'Sure?', confirmLabel: 'Yes', cancelLabel: 'No' }

  it('AU-NAV-06 a dialog is a layer and its buttons answer the question and close it [REQ-03]', async () => {
    const ui = useUiStore()
    const p = ui.confirm(spec)
    expect(ui.top?.kind).toBe(LAYER.DIALOG)
    expect(ui.dialog?.title).toBe('Sure?')
    ui.answerDialog('confirm')
    await expect(p).resolves.toBe('confirm')
    expect(ui.depth).toBe(0)
    expect(ui.dialog).toBeNull()
  })

  it('AU-NAV-07 Back on a dialog counts as the cancel button [REQ-03]', async () => {
    const ui = useUiStore()
    const p = ui.confirm(spec)
    expect(ui.closeTop()).toBe(LAYER.DIALOG)
    await expect(p).resolves.toBe('cancel')
    expect(ui.dialog).toBeNull()
  })

  it('AU-NAV-08 a second question cancels the first so no promise is left waiting [REQ-03]', async () => {
    const ui = useUiStore()
    const first = ui.confirm(spec)
    const second = ui.confirm({ ...spec, title: 'Other?' })
    await expect(first).resolves.toBe('cancel')
    expect(ui.dialog?.title).toBe('Other?')
    ui.answerDialog('third')
    await expect(second).resolves.toBe('third')
    expect(ui.depth).toBe(0)
  })

  it('AU-NAV-09 a guarded layer asks the keep-for-later question and stays open on cancel [REQ-03][REQ-08]', async () => {
    const ui = useUiStore()
    const answers: string[] = []
    ui.openLayer(LAYER.LOG, { key: 'p', guard: () => 'confirm', guardSpec: discardGuard((a) => answers.push(a)) })
    expect(ui.topGuarded()).toBe(true)
    const asked = ui.askGuard()
    expect(ui.dialog?.title).toBe('Keep this report for later?')
    ui.answerDialog('cancel')
    await asked
    expect(ui.has(LAYER.LOG)).toBe(true)
    expect(answers).toEqual(['cancel'])
  })

  it('AU-NAV-10 keeping or dropping the draft answers the guard and closes the layer [REQ-03][REQ-08]', async () => {
    const ui = useUiStore()
    const answers: string[] = []
    for (const a of ['confirm', 'third'] as const) {
      ui.openLayer(LAYER.LOG, { key: 'p', guard: () => 'confirm', guardSpec: discardGuard((x) => answers.push(x)) })
      const asked = ui.askGuard()
      ui.answerDialog(a)
      await asked
      expect(ui.has(LAYER.LOG)).toBe(false)
    }
    expect(answers).toEqual(['confirm', 'third'])
  })
})

describe('ui store snackbars', () => {
  it('AU-NAV-11 snackbars queue and the first is the one shown [REQ-03]', () => {
    const ui = useUiStore()
    const a = ui.toast('One')
    ui.toast('Two', { label: 'Undo', run: () => undefined })
    expect(ui.currentToast?.text).toBe('One')
    ui.dismissToast(a)
    expect(ui.currentToast?.text).toBe('Two')
    expect(ui.currentToast?.actionLabel).toBe('Undo')
  })

  it('AU-NAV-12 bottom clearance never goes negative and is whole pixels [REQ-03]', () => {
    const ui = useUiStore()
    ui.setBottomClear(120.6)
    expect(ui.bottomClear).toBe(121)
    ui.setBottomClear(-5)
    expect(ui.bottomClear).toBe(0)
  })
})
