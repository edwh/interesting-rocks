import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import { ALERTS_CHROME_KEY } from '~/composables/useAlertsChrome'
import type { AlertsChrome } from '~/composables/useAlertsChrome'
import { SERVICES_KEY } from '~/composables/useServices'
import type { AlertsState } from './menuRows'
import { ROUTE } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { makeKit, mountWith, routerWith } from '~/lib/list/testkit'
import type { Kit } from '~/lib/list/testkit'
import { useAccountStore } from '~/stores/account'
import { useReportsStore } from '~/stores/reports'
import { takeMenuMark } from '~/lib/menuReturn'
import { newDraftState } from '~/lib/reports/drafts'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { PLACE } from '~/lib/reports/testkit'
import MenuSheet from './MenuSheet.vue'

let kit: Kit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makeKit()
  document.body.innerHTML = '<div data-map-root></div>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function open(props: Record<string, unknown> = {}, paths: string[] = [ROUTE.ALERTS, ROUTE.PLACES, ROUTE.REPORTS, ROUTE.SIGNIN, ROUTE.ACCOUNT, ROUTE.SETTINGS]) {
  const router = routerWith(paths)
  const w = mountWith(kit, MenuSheet, { props, router, attach: true })
  wrappers.push(w)
  return { w, router }
}
const row = (w: VueWrapper, id: string) => w.get(`[data-testid=menu-${id}]`)

describe('MenuSheet', () => {
  it('CT-MENU-01 shows each row with the right subtitle for the alerts state and the waiting reports [REQ-03]', () => {
    const { w } = open({ alerts: 'exploring', waiting: 2, visited: 12, wanted: 5 })
    expect(w.get('h2').text()).toBe(t('menu.title'))
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_exploring'))
    expect(row(w, 'places').text()).toContain('12 visited, 5 on your list')
    expect(row(w, 'reports').text()).toContain('2 waiting to send')
    expect(row(w, 'settings').text()).toContain(t('menu.settings'))
  })

  it('CT-MENU-10 with no alerts state given the Nearby alerts row says what the app\'s alerts chrome says, and follows it; a state given by the caller wins [REQ-12]', async () => {
    const menuState = ref<AlertsState>('off')
    const chrome: AlertsChrome = { menuState, exploring: ref(false), stop: () => undefined }
    const w = mount(MenuSheet, {
      attachTo: document.body,
      global: { plugins: [kit.pinia, routerWith([ROUTE.ALERTS, ROUTE.PLACES, ROUTE.REPORTS, ROUTE.SIGNIN, ROUTE.ACCOUNT, ROUTE.SETTINGS])], provide: { [SERVICES_KEY as symbol]: kit.services, [ALERTS_CHROME_KEY as symbol]: chrome } },
    })
    wrappers.push(w)
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_off'))
    menuState.value = 'exploring'
    await w.vm.$nextTick()
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_exploring'))
    menuState.value = 'problem'
    await w.vm.$nextTick()
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_problem'))
    await w.setProps({ alerts: 'open' })
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_open'))
  })

  it('CT-MENU-02 a signed-out person sees Sign in and a signed-in one sees the address [REQ-03]', () => {
    expect(row(open().w, 'account').text()).toContain(t('menu.account_out'))
    const signedIn = open({ email: 'ann@example.org' }).w
    expect(row(signedIn, 'account').text()).toContain(t('menu.account_in'))
    expect(row(signedIn, 'account').text()).toContain('ann@example.org')
  })

  it('CT-MENU-15 release check of 0.7.2: the account row\'s address stays on one line and shortens in the middle, as the Settings row does, never breaking mid-word; its whole text is there for a screen reader [REQ-07]', () => {
    const email = 'interesting.rocks.release.check.0712@example.invalid'
    const r = row(open({ email }).w, 'account')
    expect(r.text()).toContain(email)
    const shown = r.get('.menu-sub .email-short')
    expect(shown.get('.sr-only').text()).toBe(email)
    expect(shown.get('.email-local').attributes('aria-hidden')).toBe('true')
    expect(shown.get('.email-local').text()).toBe('interesting.rocks.release.check.0712')
    expect(shown.get('.email-domain').text()).toBe('@example.invalid')
    // the other rows' lines are words, not addresses
    expect(row(open({ email }).w, 'places').find('.email-short').exists()).toBe(false)
  })

  it('CT-MENU-11 with no address given the account row follows the account store: Sign in, then Account with the address [REQ-07]', async () => {
    const { w } = open()
    expect(row(w, 'account').text()).toContain(t('menu.account_out'))
    useAccountStore(kit.pinia).account = { email: 'me@example.org', createdDay: '2026-12-01', reviewer: false, syncId: 'abcdefgh' }
    await w.vm.$nextTick()
    expect(row(w, 'account').text()).toContain(t('menu.account_in'))
    expect(row(w, 'account').text()).toContain('me@example.org')
  })

  it('CT-MENU-03 a row with a problem shows its words and a dot, and a row without one shows no dot [REQ-03]', () => {
    const { w } = open({ alerts: 'problem' })
    expect(row(w, 'alerts').text()).toContain(t('menu.alerts_problem'))
    expect(row(w, 'alerts').find('.menu-dot').exists()).toBe(true)
    expect(row(w, 'places').find('.menu-dot').exists()).toBe(false)
  })

  it('CT-MENU-04 choosing a row closes the Menu first and then goes to its screen [REQ-03]', async () => {
    const { w, router } = open()
    await row(w, 'places').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('go')).toEqual([[ROUTE.PLACES]])
    await router.isReady()
    expect(router.currentRoute.value.path).toBe(ROUTE.PLACES)
  })

  it('CT-MENU-14 choosing a row marks the map\'s history entry, so Back from that screen opens the Menu again [REQ-03]', async () => {
    window.history.replaceState({ kept: 1 }, '')
    const { w } = open()
    expect(takeMenuMark(window.history)).toBe(false)
    await row(w, 'reports').trigger('click')
    expect(window.history.state).toMatchObject({ kept: 1 })
    expect(takeMenuMark(window.history)).toBe(true)
  })

  it('CT-MENU-05 only the rows whose screens exist are offered, and the counts come from the marks store when not given [REQ-03][REQ-09]', () => {
    const { w } = open({}, [ROUTE.SETTINGS, ROUTE.PLACES])
    expect(w.findAll('[data-testid^=menu-]:not([data-testid=menu-rows])').map((r) => r.attributes('data-testid'))).toEqual(['menu-places', 'menu-settings'])
    expect(row(w, 'places').text()).toContain('0 visited, 0 on your list')
  })

  it('CT-MENU-12 with no counts given the reports row reads the reports on the phone when the Menu opens: a report sent says 1 sent, not None yet [REQ-08]', async () => {
    const env = await makeStoreEnv()
    // A report written and sent before the Menu was ever opened (the store's list is not read until a screen asks).
    const s = newDraftState({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51', place: PLACE, day: '2026-12-08', nowMs: env.fakes.clock.now() })
    s.draft = { ...s.draft, outcome: 'found', note: 'Moss.' }
    const reports = useReportsStore(env.pinia)
    await reports.saveDraft(s, true)
    expect(await reports.submit(s, { band: 'at', distanceM: 25, accuracyM: 10 })).toEqual({ kind: 'sent' })
    reports.items = []
    const w = mount(MenuSheet, { attachTo: document.body, global: { ...env.global, plugins: [...env.global.plugins, routerWith([ROUTE.ALERTS, ROUTE.PLACES, ROUTE.REPORTS, ROUTE.SIGNIN, ROUTE.ACCOUNT, ROUTE.SETTINGS])] } })
    wrappers.push(w)
    await flushPromises()
    expect(row(w, 'reports').text()).toContain('1 sent')
    expect(row(w, 'reports').text()).not.toContain(t('menu.reports_none'))
  })

  it('CT-MENU-13 a Menu with no account side (a build without a server) still opens, and its reports row says None yet [REQ-08]', () => {
    const { w } = open()
    expect(row(w, 'reports').text()).toContain(t('menu.reports_none'))
  })

  it('CT-MENU-06 the close button and the dimmed map both raise close, and every button has a name [REQ-03]', async () => {
    const { w } = open()
    await w.get('[data-testid=sheet-close]').trigger('click')
    await w.get('[data-testid=sheet-scrim]').trigger('click')
    expect(w.emitted('close')).toHaveLength(2)
    for (const b of w.findAll('button')) expect((b.attributes('aria-label') ?? b.text()).length).toBeGreaterThan(0)
  })
})
