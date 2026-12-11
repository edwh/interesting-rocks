import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Presence } from '@rocks/core/api'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { newDraftState } from '~/lib/reports/drafts'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { PLACE } from '~/lib/reports/testkit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useReportsStore } from '~/stores/reports'
import { useUiStore } from '~/stores/ui'
import CardCommunity from './CardCommunity.vue'
import CardLogButton from './CardLogButton.vue'
import CardMyReports from './CardMyReports.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

describe('Recent visits on the place card', () => {
  it('CT-CARDCOM-01 shows the status in words: "One person found it on 12 Nov 2026. Two people have failed to find it since." [REQ-08]', async () => {
    const env = await makeStoreEnv()
    env.server.statuses.set({ id: PLACE.id, found: { n: 1, last: '2026-11-12' }, notFound: { n: 2, last: '2026-12-01' }, condition: { value: 'fair', n: 2, of: 3 }, day: '2026-12-01' })
    const w = keep(mount(CardCommunity, { props: { placeId: PLACE.id }, global: env.global }))
    await vi.waitFor(() => expect(w.findAll('[data-testid="card-community-line"]').length).toBeGreaterThan(0))
    const lines = w.findAll('[data-testid="card-community-line"]').map((x) => x.text())
    expect(lines[0]).toBe('One person found it on 12 Nov 2026. Two people have failed to find it since.')
    expect(lines[1]).toBe(t('card.community.condition_other', { label: t('log.cond.fair'), of: 3 }))
    expect(w.text()).toContain(t('card.community.head'))
    expect(w.find('[data-testid="card-community-checked"]').exists()).toBe(false)
  })

  it('CT-CARDCOM-02 offline it shows the cached status with its date, and with no cache only the offline line [REQ-08][REQ-05]', async () => {
    const env = await makeStoreEnv()
    env.server.statuses.set({ id: PLACE.id, found: { n: 3, last: '2026-11-12' }, day: '2026-11-12' })
    const first = keep(mount(CardCommunity, { props: { placeId: PLACE.id }, global: env.global }))
    await vi.waitFor(() => expect(first.find('[data-testid="card-community-line"]').exists()).toBe(true))
    first.unmount()
    wrappers = []
    useConnectivityStore().online = false
    const calls = env.server.statuses.statusCalls.length
    const cached = keep(mount(CardCommunity, { props: { placeId: PLACE.id }, global: env.global }))
    await vi.waitFor(() => expect(cached.find('[data-testid="card-community-checked"]').exists()).toBe(true))
    expect(cached.get('[data-testid="card-community-line"]').text()).toBe(t('card.community.found_many', { Count: 'Three', date: '12 Nov 2026' }))
    expect(cached.get('[data-testid="card-community-checked"]').text()).toBe(t('card.community.checked', { date: '8 Dec 2026' }))
    expect(env.server.statuses.statusCalls.length).toBe(calls)
    const other = keep(mount(CardCommunity, { props: { placeId: 'wd-q999' }, global: env.global }))
    await flushPromises()
    await vi.waitFor(() => expect(other.find('[data-testid="card-community-offline"]').text()).toBe(t('card.community.offline')))
  })

  it('CT-CARDCOM-03 a place nobody has logged says so; with no server address nothing is drawn or asked [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    const w = keep(mount(CardCommunity, { props: { placeId: PLACE.id }, global: env.global }))
    await vi.waitFor(() => expect(w.find('[data-testid="card-community-none"]').exists()).toBe(true))
    expect(w.get('[data-testid="card-community-none"]').text()).toBe(t('card.community.none'))

    const off = await makeStoreEnv({ configured: false, signedIn: false })
    const n = keep(mount(CardCommunity, { props: { placeId: PLACE.id }, global: off.global }))
    await flushPromises()
    expect(n.find('[data-testid="card-community"]').exists()).toBe(false)
    expect(off.server.statuses.statusCalls).toEqual([])
  })
})

describe('Your reports on this place', () => {
  it('CT-CARDMINE-01 lists the person\'s own reports on this place with their status, and nothing when there are none [REQ-08][REQ-09]', async () => {
    const env = await makeStoreEnv()
    const empty = keep(mount(CardMyReports, { props: { placeId: PLACE.id }, global: env.global }))
    await flushPromises()
    expect(empty.find('[data-testid="card-mine"]').exists()).toBe(false)

    const store = useReportsStore()
    await store.start()
    const s = newDraftState({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51', place: PLACE, day: '2026-12-08', nowMs: env.fakes.clock.now() })
    s.draft = { ...s.draft, outcome: 'found', condition: 'fair' }
    const at: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }
    expect(await store.submit(s, at)).toEqual({ kind: 'sent' })
    await vi.waitFor(() => expect(empty.find('[data-testid="card-mine"]').exists()).toBe(true))
    expect(empty.get('[data-testid="card-mine"]').text()).toContain(t('card.mine.head'))
    expect(empty.get('[data-testid="report-status"]').text()).toBe(t('report.status.sent'))
    expect(empty.get('[data-testid="report-summary"]').text()).toBe(`${t('report.sum.found')} · ${t('report.sum.cond', { label: t('log.cond.fair') })}`)
    expect(empty.find('[data-testid="report-withdraw"]').exists()).toBe(false)
    expect(empty.get('[data-testid="card-mine-all"]').text()).toBe(t('card.mine.all'))
  })
})

describe('Log a visit on the place card', () => {
  it('CT-CARDLOG-01 opens Log a visit over the card for this place [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const place = { ...PLACE, approx: false }
    const w = keep(mount(CardLogButton, { props: { placeId: PLACE.id, place }, global: env.global }))
    expect(w.text()).toBe(t('card.log'))
    await w.trigger('click')
    expect(useUiStore().top).toMatchObject({ kind: LAYER.LOG, key: PLACE.id, props: { placeId: PLACE.id, place } })
  })
})
