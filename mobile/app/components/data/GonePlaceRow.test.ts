import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import type { GonePlace } from '~/lib/data/dataService'
import GonePlaceRow from './GonePlaceRow.vue'

const GONE: GonePlace = { kind: 'gone', id: 'gcr-2409', name: 'Millenderdale', layer: 'rocks', lat5: 5600000, lon5: -300000, reason: 'removed' }
const UNSURE: GonePlace = { kind: 'unsure', id: 'osm-n1', newId: 'fx-near-60', name: "Willy Pott's Rock", newName: "Willy Pott's Rock", layer: 'rocks', lat5: 5500000, lon5: -200000 }

describe('GonePlaceRow', () => {
  it('CT-DUP-10 a place that left the map shows its saved name and layer with Keep, Find it and Relink, each raised [REQ-05][REQ-09]', async () => {
    const w = mount(GonePlaceRow, { props: { place: GONE, layerName: 'Rocks' } })
    expect(w.text()).toContain('Millenderdale')
    expect(w.text()).toContain('Rocks')
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('data.gone.keep'), t('data.gone.find'), t('data.gone.relink')])
    await w.get('[data-testid=gone-keep]').trigger('click')
    await w.get('[data-testid=gone-find]').trigger('click')
    await w.get('[data-testid=gone-relink]').trigger('click')
    expect(Object.keys(w.emitted())).toEqual(expect.arrayContaining(['keep', 'find', 'relink']))
    expect(w.attributes('data-testid')).toBe('gone-row-gcr-2409')
  })

  it('CT-DUP-11 an uncertain guess asks "Is this the same place?" with Yes, it is and No, choose another [REQ-05][REQ-09]', async () => {
    const w = mount(GonePlaceRow, { props: { place: UNSURE, layerName: 'Rocks' } })
    expect(w.text()).toContain(t('data.gone.confirm_head'))
    expect(w.text()).toContain(t('data.gone.confirm_body', { old: "Willy Pott's Rock", new: "Willy Pott's Rock" }))
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('data.gone.confirm_yes'), t('data.gone.confirm_no')])
    await w.get('[data-testid=gone-confirm-yes]').trigger('click')
    await w.get('[data-testid=gone-confirm-no]').trigger('click')
    expect(w.emitted('confirm')).toHaveLength(1)
    expect(w.emitted('reject')).toHaveLength(1)
    expect(w.find('[data-testid=gone-keep]').exists()).toBe(false)
  })
})
