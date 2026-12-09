import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { t } from '@rocks/core/text'
import { ROUTE } from '~/lib/routes'
import LaterVersion from './LaterVersion.vue'
import { LATER_WORDS, isLaterWhat, laterOr, laterPath } from './later'

const Blank = { render: () => null }

describe('LaterVersion', () => {
  it('CT-LATER-01 says why each later screen does nothing yet, in the catalogue words [REQ-04]', () => {
    expect(mount(LaterVersion, { props: { what: 'alerts' } }).text()).toBe(t('alerts.status.off'))
    const account = mount(LaterVersion, { props: { what: 'account' } }).text()
    expect(account).toContain(t('error.noserver'))
    const suggest = mount(LaterVersion, { props: { what: 'suggest' } }).text()
    expect(suggest).toContain(t('suggest.lede'))
    expect(suggest).toContain(t('error.noserver'))
    expect(LATER_WORDS.suggest.title).toBe('suggest.title')
    expect(isLaterWhat('alerts')).toBe(true)
    expect(isLaterWhat('reports')).toBe(false)
  })

  it('AU-LATER-01 a row leads to the real screen once its page exists, to the stand-in until then [REQ-04]', () => {
    const without = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Blank }] })
    expect(laterOr(without, ROUTE.ALERTS, 'alerts')).toBe('/settings/later/alerts')
    const withAlerts = createRouter({ history: createMemoryHistory(), routes: [{ path: ROUTE.ALERTS, component: Blank }] })
    expect(laterOr(withAlerts, ROUTE.ALERTS, 'alerts')).toBe(ROUTE.ALERTS)
    expect(laterPath('account')).toBe('/settings/later/account')
  })
})
