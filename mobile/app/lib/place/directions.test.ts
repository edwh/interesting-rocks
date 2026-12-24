import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { DialogAnswer, DialogSpec } from '~/stores/ui'
import { chooseDirections } from './directions'

describe('the one Directions button (ux.md S-08, Directions)', () => {
  it('AU-DIRS-01 asks Which way? or the maps app in one dialog, and Cancel chooses nothing [REQ-06]', async () => {
    const asked: DialogSpec[] = []
    const ui = (a: DialogAnswer) => ({ confirm: async (spec: DialogSpec) => (asked.push(spec), a) })
    expect(await chooseDirections(ui('confirm'))).toBe('maps')
    expect(await chooseDirections(ui('third'))).toBe('way')
    expect(await chooseDirections(ui('cancel'))).toBeNull()
    expect(asked[0]).toEqual({ title: t('card.dir'), body: t('card.dir_body'), confirmLabel: t('card.dir_maps'), thirdLabel: t('card.dir_way'), cancelLabel: t('common.cancel') })
  })
})
