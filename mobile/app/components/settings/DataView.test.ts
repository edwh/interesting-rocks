import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import DataView from './DataView.vue'

function view(props: Record<string, unknown> = {}) {
  return mount(DataView, { props: { count: 119573, dataDate: '2026-12-06', sizeBytes: 31_000_000, state: { kind: 'idle' }, mode: 'auto', ...props } })
}

describe('DataView', () => {
  it('CT-DATA-01 the status line gives the count, the date and the size of the places on the phone [REQ-05]', () => {
    const w = view()
    const status = w.get('[data-testid=data-status]').text()
    expect(status).toContain(t('data.count', { n: '119,573' }))
    expect(status).toContain(t('data.version', { date: '6 December 2026' }))
    expect(status).toContain(t('data.size', { size: '31 MB' }))
  })

  it('CT-DATA-02 Check for updates raises check, is held while checking, and the answer is read out [REQ-05]', async () => {
    const w = view()
    await w.get('[data-testid=data-check]').trigger('click')
    expect(w.emitted('check')).toHaveLength(1)
    await w.setProps({ state: { kind: 'checking' } })
    expect(w.get('[data-testid=data-check]').attributes('disabled')).toBeDefined()
    expect(w.get('[role=status]').text()).toBe(t('data.checking'))
    await w.setProps({ state: { kind: 'latest' } })
    expect(w.get('[role=status]').text()).toBe(t('data.latest'))
    await w.setProps({ state: { kind: 'failed', code: 'timeout' } })
    expect(w.get('[role=status]').text()).toBe(t('data.failed_timeout'))
  })

  it('CT-DATA-06 the update choice shows the saved one with its hint, and a new choice is raised [REQ-05]', async () => {
    const w = view({ mode: 'ask' })
    expect(w.get('[data-testid=data-mode] legend').text()).toBe(t('data.mode'))
    const inputs = w.findAll('[data-testid=data-mode] input')
    expect((inputs[1]?.element as HTMLInputElement).checked).toBe(true)
    expect(w.findAll('[data-testid=data-mode] label').map((l) => l.text())).toEqual([t('data.mode_auto'), t('data.mode_ask')])
    expect(w.text()).toContain(t('data.mode_hint'))
    await inputs[0]?.setValue(true)
    expect(w.emitted('mode')).toEqual([['auto']])
  })

  it('CT-DATA-03 with no places open yet the page says it is loading [REQ-05]', () => {
    const w = view({ count: null, dataDate: null, sizeBytes: null })
    expect(w.get('[data-testid=data-status]').text()).toBe(t('common.loading'))
  })
})
