import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import type { LogEntry } from '@rocks/core/ports'
import DeveloperView from './DeveloperView.vue'
import LogViewer from './LogViewer.vue'

const effective = [
  { key: 'serverUrl' as const, value: 'https://rocks.example.org/', source: 'override' as const },
  { key: 'dataUrl' as const, value: 'https://rocks.example.org/data/', source: 'build' as const },
  { key: 'tileUrl' as const, value: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', source: 'build' as const },
]

function view(props: Record<string, unknown> = {}) {
  return mount(DeveloperView, {
    props: {
      build: 'release',
      overrides: { serverUrl: 'https://rocks.example.org/' },
      effective,
      entries: [],
      status: null,
      busy: false,
      ...props,
    },
  })
}

describe('DeveloperView', () => {
  it('CT-DEV-02 a release build refuses an http address with its words and keeps it from being saved [REQ-17]', async () => {
    const w = view()
    const input = w.get('[data-testid=dev-server] input')
    expect((input.element as HTMLInputElement).value).toBe('https://rocks.example.org/')
    await input.setValue('http://10.0.2.2:7411')
    await w.get('[data-testid=dev-server]').trigger('submit')
    expect(w.emitted('save')).toBeUndefined()
    const error = w.get('[data-testid=dev-server] [role=alert]')
    expect(error.text()).toBe(t('dev.invalid'))
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(input.attributes('aria-describedby')).toContain(error.attributes('id'))
    await input.setValue('https://other.example.org')
    await w.get('[data-testid=dev-server]').trigger('submit')
    expect(w.emitted('save')).toEqual([[{ key: 'serverUrl', value: 'https://other.example.org' }]])
    expect(w.find('[data-testid=dev-server] [role=alert]').exists()).toBe(false)
  })

  it('CT-DEV-03 a debug build takes http to the emulator host, and says https or http when refusing [REQ-17]', async () => {
    const w = view({ build: 'debug', overrides: {} })
    const input = w.get('[data-testid=dev-data] input')
    await input.setValue('http://example.org/')
    await w.get('[data-testid=dev-data]').trigger('submit')
    expect(w.get('[data-testid=dev-data] [role=alert]').text()).toBe(t('dev.invalid_debug'))
    await input.setValue('http://10.0.2.2:7410/data/')
    await w.get('[data-testid=dev-data]').trigger('submit')
    expect(w.emitted('save')).toEqual([[{ key: 'dataUrl', value: 'http://10.0.2.2:7410/data/' }]])
    // An empty address is allowed: it means none.
    await input.setValue('')
    await w.get('[data-testid=dev-data]').trigger('submit')
    expect(w.emitted('save')?.[1]).toEqual([{ key: 'dataUrl', value: '' }])
  })

  it('CT-DEV-04 shows the effective addresses with where each came from, and the buttons raise their events [REQ-17]', async () => {
    const w = view({ status: t('dev.test_ok', { v: '1.0.0' }) })
    const rows = w.findAll('[data-testid=dev-effective] li').map((li) => li.text())
    expect(rows[0]).toContain('https://rocks.example.org/')
    expect(rows[0]).toContain('override')
    expect(rows[2]).toContain('build')
    expect(w.get('[role=status]').text()).toBe(t('dev.test_ok', { v: '1.0.0' }))
    for (const id of ['dev-test', 'dev-check', 'dev-reset', 'dev-copy']) await w.get(`[data-testid=${id}]`).trigger('click')
    expect(Object.keys(w.emitted())).toEqual(expect.arrayContaining(['test', 'check-data', 'reset-places', 'copy-log']))
    expect(w.text()).toContain(t('dev.explain'))
    expect(w.text()).toContain(t('dev.server_hint'))
    expect(w.text()).toContain(t('dev.data_hint'))
  })
})

describe('LogViewer', () => {
  it('CT-DEV-05 shows the newest entries first with time, level, tag and message [REQ-17]', () => {
    const entries: LogEntry[] = [
      { t: Date.UTC(2026, 11, 9, 8, 0, 0), level: 'info', tag: 'boot', msg: 'started' },
      { t: Date.UTC(2026, 11, 9, 8, 0, 5), level: 'error', tag: 'data', msg: 'no manifest', data: { status: 404 } },
    ]
    const w = mount(LogViewer, { props: { entries } })
    const lines = w.findAll('li').map((li) => li.text())
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('error data no manifest status=404')
    expect(lines[1]).toContain('info boot started')
    expect(w.findAll('li')[0]?.classes()).toContain('log-error')
  })
})
