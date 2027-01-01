import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import SettingsView from './SettingsView.vue'
import type { SettingsValues } from './settingsModel'

const values: SettingsValues = { units: 'mi', theme: 'system', contrast: false, textSize: 'normal', onlineTiles: true }
const summaries = { alerts: t('menu.alerts_off'), account: t('settings.account_out'), data: '119,573 places' }

function view(v: Partial<SettingsValues> = {}, more: { onlineMap?: boolean } = {}) {
  return mount(SettingsView, { props: { values: { ...values, ...v }, summaries, ...more } })
}

function checked(w: ReturnType<typeof view>, testid: string): string | undefined {
  const input = w.findAll(`[data-testid=${testid}] input`).find((i) => (i.element as HTMLInputElement).checked)
  return input?.element.parentElement?.textContent?.trim()
}

describe('SettingsView', () => {
  it('CT-SETTINGS-01 the segmented controls show the saved choices under their legends [REQ-04]', () => {
    const w = view({ units: 'km', theme: 'dark', textSize: 'largest' })
    expect(w.get('[data-testid=settings-units] legend').text()).toBe(t('settings.units'))
    expect(checked(w, 'settings-units')).toBe(t('settings.units_km'))
    expect(checked(w, 'settings-theme')).toBe(t('settings.theme_dark'))
    expect(checked(w, 'settings-text-size')).toBe(t('settings.text_largest'))
    expect(w.findAll('[data-testid=settings-theme] input')).toHaveLength(3)
    expect(w.text()).toContain(t('settings.text_hint'))
  })

  it('CT-SETTINGS-02 the switches show their state and hints, and a tap asks for the other state [REQ-04]', async () => {
    const w = view({ onlineTiles: true, contrast: false }, { onlineMap: true })
    const online = w.get('[data-testid=settings-online]')
    const contrast = w.get('[data-testid=settings-contrast]')
    expect(online.attributes('aria-checked')).toBe('true')
    expect(contrast.attributes('aria-checked')).toBe('false')
    expect(online.attributes('aria-describedby')).toBeTruthy()
    expect(w.text()).toContain(t('settings.online_hint'))
    expect(w.text()).toContain(t('settings.contrast_hint'))
    await online.trigger('click')
    await contrast.trigger('click')
    expect(w.emitted('change')).toEqual([[{ key: 'onlineTiles', value: false }], [{ key: 'contrast', value: true }]])
  })

  it('CT-SETTINGS-02b with no server for online map pictures there is no switch for them [REQ-04]', () => {
    const w = view()
    expect(w.find('[data-testid=settings-online]').exists()).toBe(false)
    expect(w.text()).not.toContain(t('settings.online'))
  })

  it('CT-SETTINGS-03 choosing a segment raises one change with the key and value [REQ-04]', async () => {
    const w = view()
    await w.findAll('[data-testid=settings-units] input')[1]?.setValue(true)
    await w.findAll('[data-testid=settings-theme] input')[2]?.setValue(true)
    await w.findAll('[data-testid=settings-text-size] input')[1]?.setValue(true)
    expect(w.emitted('change')).toEqual([
      [{ key: 'units', value: 'km' }],
      [{ key: 'theme', value: 'dark' }],
      [{ key: 'textSize', value: 'larger' }],
    ])
  })

  it('CT-SETTINGS-04 the rows show their summaries and open alerts, account, data and about in that order [REQ-04][REQ-11]', async () => {
    const w = view()
    const rows = w.findAll('.setting-row')
    expect(rows.map((r) => r.text())).toEqual([
      `${t('settings.alerts')}${summaries.alerts}`,
      `${t('settings.account')}${summaries.account}`,
      `${t('settings.data')}${summaries.data}`,
      t('settings.about'),
    ])
    for (const r of rows) await r.trigger('click')
    expect(w.emitted('open')).toEqual([['alerts'], ['account'], ['data'], ['about']])
    // "Suggest a data source" is reached only through About (D-UX-12).
    expect(w.text()).not.toContain(t('about.suggest'))
  })

  it('CT-SETTINGS-10 "Advertising choices" shows only when the consent kit says the choice must be changeable, before About, and asks for Google\'s form (I-38) [REQ-18]', async () => {
    expect(view().find('[data-testid=settings-row-ad-choices]').exists()).toBe(false)
    const w = mount(SettingsView, { props: { values, summaries, adChoices: true } })
    const row = w.get('[data-testid=settings-row-ad-choices]')
    expect(row.text()).toBe(`${t('settings.ad_choices')}${t('settings.ad_choices_summary')}`)
    expect(t('settings.ad_choices')).toBe('Advertising choices')
    const order = w.findAll('.settings-rows > *').map((r) => r.attributes('data-testid'))
    expect(order.slice(-2)).toEqual(['settings-row-ad-choices', 'settings-row-about'])
    await row.trigger('click')
    expect(w.emitted('adChoices')).toHaveLength(1)
    expect(w.emitted('open')).toBeUndefined()
  })

  it('CT-SETTINGS-14 release check of 0.7.2: signed in, the Account row shows the address on one line that shortens in the middle (the name gives way, the @ and domain stay), whole in the text for a screen reader, chevron last [REQ-07]', () => {
    const email = 'interesting.rocks.release.check.0712@example.invalid'
    const w = mount(SettingsView, { props: { values, summaries: { ...summaries, account: email }, email } })
    const row = w.get('[data-testid=settings-row-account]')
    const shown = row.get('.setting-row-summary')
    expect(shown.classes()).toContain('email-short')
    // read whole, in one piece; the two halves on the screen are hidden from the screen reader
    expect(shown.get('.sr-only').text()).toBe(email)
    expect(shown.get('.email-local').text()).toBe('interesting.rocks.release.check.0712')
    expect(shown.get('.email-domain').text()).toBe('@example.invalid')
    expect(shown.findAll('[aria-hidden="true"]').map((s) => s.text()).join('')).toBe(email)
    expect(row.element.lastElementChild?.getAttribute('data-icon')).toBe('chevron-right')
    // signed out, the words are as before, not an address
    expect(view().get('[data-testid=settings-row-account] .setting-row-summary').classes()).not.toContain('email-short')
  })
})
