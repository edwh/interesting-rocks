import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import type { GonePlace } from '~/lib/data/dataService'
import DataView from './DataView.vue'
import type { DataLine } from './updateWords'

const GONE: GonePlace = { kind: 'gone', id: 'gcr-2409', name: 'Millenderdale', layer: 'rocks', lat5: 5600000, lon5: -300000, reason: 'removed' }

function view(props: Record<string, unknown> = {}) {
  return mount(DataView, {
    props: {
      count: 119573,
      dataDate: '2026-12-06',
      sizeBytes: 31_000_000,
      line: { kind: 'none' } as DataLine,
      busy: false,
      mode: 'auto',
      gone: [],
      layerName: (key: string) => (key === 'rocks' ? 'Rocks' : key),
      picker: null,
      ...props,
    },
  })
}

describe('DataView (Places on this phone)', () => {
  it('CT-DUP-20 what is on the phone: count, date and size [REQ-05]', () => {
    const s = view().get('[data-testid=data-status]').text()
    expect(s).toContain(t('data.count', { n: '119,573' }))
    expect(s).toContain(t('data.version', { date: '6 December 2026' }))
    expect(s).toContain(t('data.size', { size: '31 MB' }))
    expect(view({ count: null }).get('[data-testid=data-status]').text()).toBe(t('common.loading'))
  })

  it('CT-DUP-21 Check for updates is raised, and held while the machine is busy [REQ-05]', async () => {
    const w = view()
    await w.get('[data-testid=data-check]').trigger('click')
    expect(w.emitted('check')).toHaveLength(1)
    await w.setProps({ busy: true, line: { kind: 'busy', text: t('data.checking'), pct: null } })
    expect(w.get('[data-testid=data-check]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=data-line]').text()).toBe(t('data.checking'))
    expect(w.find('[data-testid=data-progress]').exists()).toBe(false)
  })

  it('CT-DUP-22 the offer shows its size with Update now and Not now [REQ-05]', async () => {
    const w = view({ line: { kind: 'offer', text: t('data.available', { size: '12.5 MB' }) } })
    expect(w.get('[data-testid=data-line]').text()).toBe(t('data.available', { size: '12.5 MB' }))
    expect(w.get('[data-testid=data-update]').text()).toBe(t('data.update'))
    expect(w.get('[data-testid=data-later]').text()).toBe(t('data.later'))
    await w.get('[data-testid=data-update]').trigger('click')
    await w.get('[data-testid=data-later]').trigger('click')
    expect(w.emitted('update')).toHaveLength(1)
    expect(w.emitted('later')).toHaveLength(1)
  })

  it('CT-DUP-23 progress is a determinate bar with the words of the phase [REQ-05]', () => {
    const w = view({ busy: true, line: { kind: 'busy', text: t('data.downloading', { pct: 42 }), pct: 42 } })
    const bar = w.get('[data-testid=data-progress]')
    expect(bar.attributes('role')).toBe('progressbar')
    expect(bar.attributes('aria-valuenow')).toBe('42')
    expect(bar.attributes('aria-valuemin')).toBe('0')
    expect(bar.attributes('aria-valuemax')).toBe('100')
    expect(w.get('[data-testid=data-line]').text()).toBe(t('data.downloading', { pct: 42 }))
  })

  it('CT-DUP-24 a failure says what happened in plain words with Try again [REQ-05]', async () => {
    const w = view({ line: { kind: 'failed', text: t('data.failed_hash') } })
    expect(w.get('[data-testid=data-line]').text()).toBe(t('data.failed_hash'))
    expect(w.get('[data-testid=data-retry]').text()).toBe(t('data.retry'))
    await w.get('[data-testid=data-retry]').trigger('click')
    expect(w.emitted('retry')).toHaveLength(1)
    expect(view({ line: { kind: 'info', text: t('data.latest') } }).find('[data-testid=data-retry]').exists()).toBe(false)
  })

  it('CT-DUP-25 the update choice, with its hint [REQ-05]', async () => {
    const w = view({ mode: 'ask' })
    const inputs = w.findAll('[data-testid=data-mode] input')
    expect((inputs[1]!.element as HTMLInputElement).checked).toBe(true)
    expect(w.text()).toContain(t('data.mode_hint'))
    await inputs[0]!.setValue(true)
    expect(w.emitted('mode')).toEqual([['auto']])
  })

  it('CT-DUP-26 places that left the map: the heading, the hint and a row each, whose choices are raised with the place [REQ-05][REQ-09]', async () => {
    expect(view().find('[data-testid=data-gone]').exists()).toBe(false)
    const w = view({ gone: [GONE] })
    const section = w.get('[data-testid=data-gone]')
    expect(section.text()).toContain(t('data.gone.head'))
    expect(section.text()).toContain(t('data.gone.hint'))
    expect(section.text()).toContain('Rocks')
    await w.get('[data-testid=gone-keep]').trigger('click')
    await w.get('[data-testid=gone-find]').trigger('click')
    await w.get('[data-testid=gone-relink]').trigger('click')
    expect(w.emitted('keep')).toEqual([[GONE]])
    expect(w.emitted('find')).toEqual([[GONE]])
    expect(w.emitted('relink')).toEqual([[GONE]])
  })

  it('CT-DUP-27 Relink offers the places round the saved one under "Choose the place it became"; a pick and Cancel are raised [REQ-05][REQ-09]', async () => {
    const picker = { forId: GONE.id, rows: [{ id: 'fx-added-rock', name: 'Fixture Added Rock', layerName: 'Rocks', distance: '1.2 km' }] }
    const w = view({ gone: [GONE], picker })
    const p = w.get('[data-testid=relink-picker]')
    expect(p.text()).toContain(t('data.gone.relink_pick'))
    expect(p.text()).toContain('Fixture Added Rock')
    expect(p.text()).toContain('1.2 km')
    await w.get('[data-testid=relink-pick-fx-added-rock]').trigger('click')
    expect(w.emitted('pick')).toEqual([['fx-added-rock']])
    await w.get('[data-testid=relink-cancel]').trigger('click')
    expect(w.emitted('cancelPick')).toHaveLength(1)
    expect(w.find('[data-testid=relink-none]').exists()).toBe(false)
  })

  it('CT-DUP-28 Relink with no place round the saved one says so, with Cancel [REQ-05][REQ-09]', () => {
    const w = view({ gone: [GONE], picker: { forId: GONE.id, rows: [] } })
    expect(w.get('[data-testid=relink-none]').text()).toBe(t('data.gone.relink_none'))
    expect(w.find('[data-testid=relink-cancel]').exists()).toBe(true)
  })
})
