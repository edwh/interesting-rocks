import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { defaultAlertSettings } from '~/lib/alerts/settings'
import AlertsView from './AlertsView.vue'
import DisclosureScreen from './DisclosureScreen.vue'
import OfferCard from './OfferCard.vue'
import SetupCard from './SetupCard.vue'

// Decision I-22 on the screens: an iPhone cannot explore with the app closed yet. The alerts screen says so in the
// catalogue's words and its exploring choice cannot be picked (no button that leads nowhere); the first-start offer and
// the card at Locate offer the while-open mode in its own words. The store is replaced by a recorder.
const store = vi.hoisted(() => ({ offerMode: 'whileOpen' as 'whileOpen' | 'exploring' | null, asksPlainly: false, calls: [] as string[] }))
vi.mock('~/stores/alerts', () => ({
  useAlertsStore: () => ({
    get offerMode() {
      return store.offerMode
    },
    get asksPlainly() {
      return store.asksPlainly
    },
    offerActions: { turnOn: async () => void store.calls.push('turnOn'), notNow: () => void store.calls.push('notNow') },
  }),
}))

import OfferLayer from './OfferLayer.vue'

function view(iphone: boolean) {
  return mount(AlertsView, {
    props: {
      mode: 'off', setup: { state: 'off', disclosure: 'exploring', rationale: false, silencedChannel: null }, status: null,
      settings: defaultAlertSettings(), units: 'mi', offsetMin: 0, busy: null, startProblem: null, layerSummary: { on: 13, total: 18 },
      exploringAvailable: false, phone: false, forgot: false, iphone,
    },
  })
}

describe('nearby alerts on an iPhone', () => {
  it('CT-IOS-ALERT-01 the alerts screen says that alerts with the app closed come later, and exploring cannot be chosen [REQ-20][REQ-12]', () => {
    const w = view(true)
    expect(w.text()).toContain(t('alerts.mode.unavailable_ios'))
    expect(w.text()).not.toContain(t('alerts.mode.unavailable'))
    expect(w.get('[data-testid=alerts-mode-exploring]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=alerts-mode-whileOpen]').attributes('disabled')).toBeUndefined()
    // a browser keeps its own words
    expect(view(false).text()).toContain(t('alerts.mode.unavailable'))
  })

  it('CT-IOS-ALERT-02 the first-start offer explains the while-open mode and says alerts with the app closed come later; its buttons are the usual two [REQ-12][REQ-14]', async () => {
    store.offerMode = 'whileOpen'
    store.calls.length = 0
    const w = mount(OfferLayer, { attachTo: document.body })
    expect(w.get('h2').text()).toBe(t('alerts.disclosure_open.title'))
    expect(w.get('[data-testid=offer-body]').text()).toBe(t('alerts.disclosure_open.body'))
    expect(w.get('[data-testid=offer-ios-later]').text()).toBe(t('alerts.offer.ios_later'))
    expect(w.text()).not.toContain('even when the app is closed')
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('alerts.offer.turn_on'), t('alerts.disclosure.cancel')])
    await w.get('[data-testid=offer-turn-on]').trigger('click')
    expect(store.calls).toEqual(['turnOn'])
    w.unmount()
    // Android keeps the exploring words
    store.offerMode = 'exploring'
    const a = mount(OfferLayer)
    expect(a.get('[data-testid=offer-body]').text()).toBe(t('alerts.disclosure.body'))
    expect(a.find('[data-testid=offer-ios-later]').exists()).toBe(false)
    a.unmount()
  })

  it('CT-IOS-ALERT-04 before the phone asks for location every message has Continue alone: the offer, the explanation and the card (Apple 5.1.1(iv), I-100) [REQ-12][REQ-14]', async () => {
    store.offerMode = 'whileOpen'
    store.asksPlainly = true
    store.calls.length = 0
    const w = mount(OfferLayer)
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('alerts.disclosure.continue')])
    await w.get('button').trigger('click')
    expect(store.calls).toEqual(['turnOn'])
    w.unmount()
    store.asksPlainly = false
    expect(mount(DisclosureScreen, { props: { variant: 'whileOpen', continueOnly: true } }).findAll('button').map((b) => b.text())).toEqual([t('alerts.disclosure.continue')])
    const needs = { state: 'needs_location' as const, disclosure: 'whileOpen' as const, rationale: false, silencedChannel: null }
    const card = (iphone: boolean) => mount(SetupCard, { props: { setup: needs, status: null, units: 'mi', offsetMin: 0, busy: null, startProblem: null, iphone } }).get('[data-testid=alerts-primary]').text()
    expect(card(true)).toBe(t('alerts.disclosure.continue'))
    expect(card(false)).toBe(t('loc.explain_allow'))
  })

  it('CT-IOS-ALERT-03 the card at Locate offers buzzing while the app is open, not with the screen off [REQ-12]', () => {
    expect(mount(OfferCard, { props: { whileOpen: true } }).get('[data-testid=offer-card-body]').text()).toBe(t('alerts.offer.card_body_open'))
    expect(mount(OfferCard).get('[data-testid=offer-card-body]').text()).toBe(t('alerts.offer.card_body'))
  })
})
