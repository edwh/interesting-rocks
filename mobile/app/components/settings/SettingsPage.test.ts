import { describe, expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { ref } from 'vue'
import { ALERTS_CHROME_KEY } from '~/composables/useAlertsChrome'
import type { AlertsChrome } from '~/composables/useAlertsChrome'
import type { AlertsState } from '~/components/menu/menuRows'
import { SERVICES_KEY } from '~/composables/useServices'
import { SETTINGS_KEY } from '~/lib/settings'
import { makeTestApp } from '~/lib/storeTestkit'
import { FakeAdNetwork } from '~/lib/adapters/adNetwork/fake'
import { useAccountStore } from '~/stores/account'
import { useAdNetworkStore } from '~/stores/adNetwork'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import SettingsPage from './SettingsPage.vue'

function page(summary = '') {
  const app = makeTestApp()
  const w = mount(SettingsPage, {
    props: { dataSummary: summary },
    global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
  })
  return { w, ...app }
}

describe('SettingsPage', () => {
  it('CT-SETTINGS-05 shows the stored settings, and a change is applied at once and remembered [REQ-04]', async () => {
    const { w, fakes } = page()
    await fakes.prefs.set(SETTINGS_KEY, { v: 1, units: 'km', theme: 'dark' })
    await useSettingsStore().load()
    await flushPromises()
    const km = w.findAll('[data-testid=settings-units] input')[1]?.element as HTMLInputElement
    expect(km.checked).toBe(true)
    await w.get('[data-testid=settings-contrast]').trigger('click')
    await useSettingsStore().settled()
    expect(useSettingsStore().values.contrast).toBe(true)
    expect(document.documentElement.getAttribute('data-contrast')).not.toBeNull()
    expect(await fakes.prefs.get<Record<string, unknown>>(SETTINGS_KEY, {})).toMatchObject({ units: 'km', theme: 'dark', contrast: true })
  })

  it('CT-SETTINGS-07 the Nearby alerts row says what the app\'s alerts chrome says and follows it [REQ-12]', async () => {
    const menuState = ref<AlertsState>('off')
    const chrome: AlertsChrome = { menuState, exploring: ref(false), stop: () => undefined }
    const app = makeTestApp()
    const w = mount(SettingsPage, {
      props: { dataSummary: '' },
      global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services, [ALERTS_CHROME_KEY as symbol]: chrome } },
    })
    const alertsRow = () => w.findAll('.setting-row')[0]?.text()
    expect(alertsRow()).toBe(`${t('settings.alerts')}${t('menu.alerts_off')}`)
    menuState.value = 'exploring'
    await flushPromises()
    expect(alertsRow()).toBe(`${t('settings.alerts')}${t('menu.alerts_exploring')}`)
    menuState.value = 'problem'
    await flushPromises()
    expect(alertsRow()).toBe(`${t('settings.alerts')}${t('menu.alerts_problem')}`)
  })

  it('CT-SETTINGS-08 the Account row says Not signed in, or the signed-in address, following the account store [REQ-07]', async () => {
    const { w } = page()
    const accountRow = () => w.findAll('.setting-row')[1]?.text()
    expect(accountRow()).toBe(`${t('settings.account')}${t('settings.account_out')}`)
    useAccountStore().account = { email: 'me@example.org', createdDay: '2026-12-01', reviewer: false, syncId: 'abcdefgh' }
    await flushPromises()
    // the address as a screen reader reads it (in one piece) and as it is shown (in two halves, the first of which shortens)
    const row = w.findAll('.setting-row')[1]!
    expect(row.get('.setting-row-label').text()).toBe(t('settings.account'))
    expect(row.get('.email-short .sr-only').text()).toBe('me@example.org')
    expect(row.findAll('.email-short [aria-hidden="true"]').map((s) => s.text())).toEqual(['me', '@example.org'])
  })

  it('CT-SETTINGS-06 the alerts and account rows say what this version has, the places row its count; rows are raised [REQ-04]', async () => {
    const { w } = page(t('data.count', { n: '1,234' }))
    const rows = w.findAll('.setting-row').map((r) => r.text())
    expect(rows[0]).toBe(`${t('settings.alerts')}${t('menu.alerts_off')}`)
    expect(rows[1]).toBe(`${t('settings.account')}${t('settings.account_out')}`)
    expect(rows[2]).toBe(`${t('settings.data')}${t('data.count', { n: '1,234' })}`)
    await w.get('[data-testid=settings-row-data]').trigger('click')
    expect(w.emitted('open')).toEqual([['data']])
  })

  it('CT-SETTINGS-11 "Advertising choices" appears once Google says it is due, opens Google\'s form, and says so when it cannot (I-38) [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = { status: 'not_required', formAvailable: false, canRequestAds: true, privacyOptionsRequired: true }
    const app = makeTestApp({ adNetwork: net })
    const w = mount(SettingsPage, {
      props: { dataSummary: '' },
      global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
    })
    expect(w.find('[data-testid=settings-row-ad-choices]').exists()).toBe(false)
    await useAdNetworkStore().want(true, 360)
    await flushPromises()
    await w.get('[data-testid=settings-row-ad-choices]').trigger('click')
    await flushPromises()
    expect(net.calls).toContain('showPrivacyOptionsForm')
    net.failNext('showPrivacyOptionsForm')
    await w.get('[data-testid=settings-row-ad-choices]').trigger('click')
    await flushPromises()
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('settings.ad_choices_failed'))
  })

  it.each([
    ['an iPhone', 390],
    ['an iPad', 1024],
  ])('CT-SETTINGS-13 on %s with adverts, "Advertising choices" appears once Google says it is due and opens Google\'s form; withdrawn, the banner goes (I-38) [REQ-18][REQ-20]', async (_device, width) => {
    const net = new FakeAdNetwork(null, 'ios')
    net.consentInfo = { status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: true }
    const app = makeTestApp({ adNetwork: net })
    const w = mount(SettingsPage, {
      props: { dataSummary: '' },
      global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
    })
    expect(w.find('[data-testid=settings-row-ad-choices]').exists()).toBe(false)
    await useAdNetworkStore().want(true, width)
    net.load()
    await flushPromises()
    net.choicesAnswer = { status: 'obtained', formAvailable: true, canRequestAds: false, privacyOptionsRequired: true }
    await w.get('[data-testid=settings-row-ad-choices]').trigger('click')
    await flushPromises()
    expect(net.calls.slice(-3)).toEqual(['showPrivacyOptionsForm', 'requestConsentInfo', 'removeBanner'])
    expect(net.banner).toBe('none')
    // and the row stays, so the choice can be given again (iOS asks no question of its own: no tracking prompt)
    expect(w.find('[data-testid=settings-row-ad-choices]').exists()).toBe(true)
  })

  it('CT-SETTINGS-12 with the network absent there is never an "Advertising choices" row (I-38) [REQ-18]', async () => {
    const { w } = page()
    await useAdNetworkStore().want(true, 360)
    await flushPromises()
    expect(w.find('[data-testid=settings-row-ad-choices]').exists()).toBe(false)
  })
})
