// The card's one Directions button (Edward, 24 Dec 2026: "Which way and directions - these feel like the same"). It asks
// which kind: Which way? (S-10, the app's arrow and distance, which works with no signal) or a route in the phone's maps
// app. The dialog keeps the card underneath, so Back from either comes back to it.
import { t } from '@rocks/core/text'
import type { DialogAnswer, DialogSpec } from '~/stores/ui'

export type DirectionsChoice = 'way' | 'maps' | null

export async function chooseDirections(ui: { confirm: (spec: DialogSpec) => Promise<DialogAnswer> }): Promise<DirectionsChoice> {
  const a = await ui.confirm({
    title: t('card.dir'),
    body: t('card.dir_body'),
    confirmLabel: t('card.dir_maps'),
    thirdLabel: t('card.dir_way'),
    cancelLabel: t('common.cancel'),
  })
  return a === 'confirm' ? 'maps' : a === 'third' ? 'way' : null
}
