import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import AboutView from './AboutView.vue'
import { DEV_TAPS, DEV_TAP_GAP_MS, createDevTaps } from './devTaps'

describe('createDevTaps', () => {
  it('AU-ABOUT-01 the seventh tap in a row turns the corner on; a pause starts the count again [REQ-17]', () => {
    let now = 1_000
    const taps = createDevTaps(() => now)
    expect(DEV_TAPS).toBe(7)
    for (let i = 1; i < DEV_TAPS; i++) {
      expect(taps.tap()).toBe(false)
      now += DEV_TAP_GAP_MS - 1
    }
    expect(taps.tap()).toBe(true)
    // After a pause longer than the gap, six more taps are not enough.
    now += DEV_TAP_GAP_MS + 1
    for (let i = 1; i < DEV_TAPS; i++) expect(taps.tap()).toBe(false)
    now += DEV_TAP_GAP_MS + 1
    expect(taps.tap()).toBe(false)
  })
})

function about(props: Record<string, unknown> = {}) {
  return mount(AboutView, { props: { version: '1.0.0', dataDate: '2026-12-06', devOn: false, now: () => 0, ...props } })
}

describe('AboutView', () => {
  it('CT-ABOUT-00 the name is shown with the app icon beside it, a picture with no words of its own', () => {
    const w = about()
    const mark = w.get('[data-testid=about-mark]')
    expect(mark.element.tagName).toBe('IMG')
    expect(mark.attributes('alt')).toBe('')
    expect(w.get('.about-brand').text()).toBe('Interesting Rocks')
  })

  it('CT-ABOUT-01 shows the version, the data date and the rows, with Suggest a data source last [REQ-13][REQ-11]', async () => {
    const w = about()
    expect(w.get('[data-testid=about-version]').text()).toBe(t('about.version', { v: '1.0.0' }))
    expect(w.text()).toContain(t('about.lede'))
    expect(w.text()).toContain(t('data.version', { date: '6 December 2026' }))
    const rows = w.findAll('.setting-row')
    expect(rows.map((r) => r.text())).toEqual([t('about.credits'), t('about.licences'), t('about.privacy'), t('about.source'), t('about.suggest')])
    for (const r of rows) await r.trigger('click')
    expect(w.emitted('open')).toEqual([['credits'], ['licences'], ['privacy'], ['source'], ['suggest']])
  })

  it('CT-ABOUT-02 seven taps on the version turn on the developer corner once; its row then shows above Suggest [REQ-17]', async () => {
    const w = about()
    const version = w.get('[data-testid=about-version]')
    for (let i = 0; i < 6; i++) await version.trigger('click')
    expect(w.emitted('dev-on')).toBeUndefined()
    await version.trigger('click')
    expect(w.emitted('dev-on')).toHaveLength(1)
    await w.setProps({ devOn: true })
    for (let i = 0; i < 7; i++) await version.trigger('click')
    expect(w.emitted('dev-on')).toHaveLength(1)
    const rows = w.findAll('.setting-row').map((r) => r.text())
    expect(rows.slice(-2)).toEqual([t('about.dev'), t('about.suggest')])
    await w.get('[data-testid=about-dev]').trigger('click')
    expect(w.emitted('open')).toEqual([['developer']])
  })
})
