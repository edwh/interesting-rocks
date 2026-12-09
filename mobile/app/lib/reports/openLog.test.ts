import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { useUiStore } from '~/stores/ui'
import { openLogVisit, registerLogGuard } from './openLog'

const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const, approx: false }

beforeEach(() => setActivePinia(createPinia()))

describe('openLogVisit', () => {
  it('AU-LOGOPEN-01 opens the Log a visit layer over the card, keyed by the place, with the place as props [REQ-08]', () => {
    const ui = useUiStore()
    openLogVisit(ui, { placeId: PLACE.id, place: PLACE })
    expect(ui.top).toMatchObject({ kind: LAYER.LOG, key: PLACE.id, props: { placeId: PLACE.id, place: PLACE, origin: 'sheet' } })
  })

  it('AU-LOGOPEN-02 Back closes at once with nothing entered, and asks "Keep this report for later?" with something entered [REQ-08]', async () => {
    const ui = useUiStore()
    let entered = false
    const answers: string[] = []
    const off = registerLogGuard(PLACE.id, { entered: () => entered, answer: (a) => answers.push(a) })
    openLogVisit(ui, { placeId: PLACE.id, place: PLACE })
    expect(ui.topGuarded()).toBe(false)
    entered = true
    expect(ui.topGuarded()).toBe(true)
    const asked = ui.askGuard()
    expect(ui.dialog?.title).toBe(t('log.discard_title'))
    expect([ui.dialog?.confirmLabel, ui.dialog?.thirdLabel, ui.dialog?.cancelLabel]).toEqual([t('log.discard_keep'), t('log.discard_drop'), t('log.discard_back')])
    ui.answerDialog('third')
    await asked
    expect(answers).toEqual(['third'])
    expect(ui.has(LAYER.LOG)).toBe(false)
    off()
    openLogVisit(ui, { placeId: PLACE.id, place: PLACE })
    expect(ui.topGuarded()).toBe(false)
  })
})
