import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import OfferCard from './OfferCard.vue'

// The first-start offer and its one card (decision I-27, ux.md S-01). The store is replaced by a recorder: what the
// buttons do with the set-up is the store's (stores/alerts.offer.test.ts).
const calls = vi.hoisted(() => [] as string[])
vi.mock('~/stores/alerts', () => ({
  useAlertsStore: () => ({
    offerActions: {
      turnOn: async () => void calls.push('turnOn'),
      notNow: () => void calls.push('notNow'),
    },
  }),
}))

import OfferLayer from './OfferLayer.vue'
import DisclosureScreen from './DisclosureScreen.vue'

describe('the first-start offer', () => {
  it('CT-OFFER-01 says what the phone will do in the words of the explanation, with Turn it on as the main button and Not now [REQ-12][REQ-14]', async () => {
    calls.length = 0
    const w = mount(OfferLayer, { attachTo: document.body })
    expect(w.get('[role=dialog]').attributes('aria-modal')).toBe('true')
    expect(w.get('h2').text()).toBe(t('alerts.disclosure.title'))
    expect(w.get('[data-testid=offer-body]').text()).toBe(t('alerts.disclosure.body'))
    expect(w.text()).toContain('even when the app is closed or the screen is off')
    expect(w.text()).toContain(t('alerts.offer.later'))
    const buttons = w.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual([t('alerts.offer.turn_on'), t('alerts.disclosure.cancel')])
    await w.get('[data-testid=offer-turn-on]').trigger('click')
    expect(calls).toEqual(['turnOn'])
    w.unmount()
    // Answered: leaving does not count as Not now as well.
    expect(calls).toEqual(['turnOn'])
  })

  it('CT-OFFER-05 the offer and the explanation say the same, and nothing a signed-out phone cannot do: its alert has no Mark visited (I-25) [REQ-09][REQ-12]', () => {
    const offer = mount(OfferLayer)
    const explanation = mount(DisclosureScreen, { props: { variant: 'exploring' } })
    for (const w of [offer, explanation]) {
      expect(w.text()).toContain(t('alerts.disclosure.body2'))
      expect(w.text()).not.toMatch(/marking a place visited from an alert/i)
    }
    expect(t('alerts.disclosure.body2')).toBe('An alert never marks a place as visited for you.')
    offer.unmount()
  })

  it('CT-OFFER-02 Not now, and leaving the screen unanswered (Back, another screen), are both remembered as Not now [REQ-12]', async () => {
    calls.length = 0
    const a = mount(OfferLayer)
    await a.get('[data-testid=offer-not-now]').trigger('click')
    a.unmount()
    expect(calls).toEqual(['notNow'])
    calls.length = 0
    const b = mount(OfferLayer)
    b.unmount()
    expect(calls).toEqual(['notNow'])
  })

  it('CT-OFFER-03 opened again from the card, its main button says Continue [REQ-12]', () => {
    const w = mount(OfferLayer, { props: { again: true } })
    expect(w.get('[data-testid=offer-turn-on]').text()).toBe(t('alerts.disclosure.continue'))
    w.unmount()
  })

  it('CT-OFFER-04 the card at Locate offers alerts once more in one line, with Turn it on and No thanks [REQ-12]', async () => {
    const w = mount(OfferCard)
    expect(w.get('h2').text()).toBe(t('alerts.disclosure.title'))
    expect(w.text()).toContain(t('alerts.offer.card_body'))
    await w.get('[data-testid=offer-card-on]').trigger('click')
    await w.get('[data-testid=offer-card-no]').trigger('click')
    expect(w.emitted('on')).toHaveLength(1)
    expect(w.emitted('no')).toHaveLength(1)
    expect(w.get('[data-testid=offer-card-on]').text()).toBe(t('alerts.offer.turn_on'))
    expect(w.get('[data-testid=offer-card-no]').text()).toBe(t('alerts.offer.card_no'))
  })
})
