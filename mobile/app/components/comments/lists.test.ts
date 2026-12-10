// The person's comments in a list of their own and the rows comments change (comments.md sections 2.6, 2.8 and 3.4, 6; ux.md
// S-13, S-20, S-21; CT-COMMENT-05): My reports' two tabs while comments are on or the phone holds any (the visit logs tab
// exactly the page as before), the Comments tab's rows with the place, the first line, the state word and the day, Remove with
// its question, a tap opening the place's card at its Comments section, a place gone from the data saying so and opening
// nothing, and the empty line; Settings' row of people hidden while photos or comments are on; About's rules row while
// photos, places or comments are on, and the rules page's parts. Every screen with comments off is as before. Names are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { COMMENT_AGREEMENT_VERSION, commentFirstLine } from '@rocks/core/comments'
import { fmtDate } from '@rocks/core/format'
import { newReportId } from '@rocks/core/reports'
import { t, tn } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { createFakeAccountAccess } from '~/lib/account/fake'
import { useBrowseStore } from '~/lib/list/browse'
import { fakeBrowse, MemoryPlaces, place } from '~/lib/list/fixtures'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { NOW } from '~/lib/reports/testkit'
import { makeTestApp } from '~/lib/storeTestkit'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import AboutPage from '~/components/about/AboutPage.vue'
import RulesView from '~/components/about/RulesView.vue'
import MyReportsPage from '~/components/reports/MyReportsPage.vue'
import SettingsPage from '~/components/settings/SettingsPage.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}

async function comment(env: StoreEnv, o: { placeId?: string; name?: string; text: string; patch?: Parameters<StoreEnv['user']['updateMyComment']>[1] }): Promise<string> {
  env.fakes.clock.advance(1000)
  const made = await env.access.comments!.add({
    id: newReportId(env.fakes.clock.now(), () => 0.5),
    place: { id: o.placeId ?? 'wd-q1', layer: 'sheepfolds', name: o.name ?? 'Sheepfold at Rydal', pos: [54.45123, -2.99871] },
    day: '2026-12-08',
    text: o.text,
    credit: 'Jo Bloggs',
    agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: NOW - 60000 },
  })
  if (!made.ok) throw new Error(made.reason)
  if (o.patch) await env.user.updateMyComment(made.clientId, o.patch, NOW)
  return made.clientId
}
async function reports(env: StoreEnv): Promise<VueWrapper> {
  const w = mount(MyReportsPage, { attachTo: document.body, global: env.global })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid="reports-view"]').exists()).toBe(true))
  await settle()
  return w
}

describe('My reports with comments (CT-COMMENT-05)', () => {
  it('CT-COMMENT-05 with comments off and none on the phone, My reports is as before: no tabs [REQ-22][REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = await reports(env)
    expect(w.find('[data-testid=reports-tabs]').exists()).toBe(false)
    expect(w.text()).not.toContain(t('reports.tab_comments', { n: 0 }))
    expect(w.get('[data-testid=reports-empty]').text()).toBe(t('reports.empty'))
  })

  it('CT-COMMENT-05 with comments on: two tabs, visit logs first and chosen; the Comments tab asks for news and says when there are none [REQ-22]', async () => {
    const env = await makeStoreEnv({ comments: true })
    const news = vi.spyOn(env.access.comments!, 'askForNews')
    const w = await reports(env)
    const tabs = w.findAll('[data-testid=reports-tabs] [role=tab]')
    expect(tabs.map((x) => x.text())).toEqual([t('reports.tab_reports', { n: 0 }), t('reports.tab_comments', { n: 0 })])
    expect(tabs[0]!.attributes('aria-selected')).toBe('true')
    expect(w.get('[data-testid=reports-empty]').text()).toBe(t('reports.empty'))
    expect(news).not.toHaveBeenCalled()
    await w.get('[data-testid=reports-tab-comments]').trigger('click')
    await settle()
    expect(news).toHaveBeenCalledTimes(1)
    expect(w.find('[data-testid=reports-view]').exists()).toBe(false)
    expect(w.get('[data-testid=my-comments-empty]').text()).toBe(t('reports.comments_empty'))
    expect(w.get('[data-testid=reports-tab-comments]').attributes('aria-selected')).toBe('true')
  })

  it('CT-COMMENT-05 the rows: newest first, the place, the first line, the state word and the day; a tap opens the place at its comments; a place gone from the data says so and opens nothing [REQ-22]', async () => {
    const env = await makeStoreEnv()
    useBrowseStore().attach(fakeBrowse(new MemoryPlaces([place({ id: 'wd-q1', name: 'Sheepfold at Rydal', layer: 1 })])).source)
    const long = `${'A long first line about the walls and the gate, '.repeat(3)}end.\nSecond line.`
    await comment(env, { text: long, patch: { state: 'sent', attempts: 1, serverKey: 'k1', serverState: 'accepted' } })
    await comment(env, { placeId: 'wd-gone', name: 'Old cairn', text: 'Gone now.' })
    // comments off, but the phone holds some: the tabs show
    const w = await reports(env)
    expect(w.get('[data-testid=reports-tab-comments]').text()).toBe(t('reports.tab_comments', { n: 2 }))
    await w.get('[data-testid=reports-tab-comments]').trigger('click')
    await settle()
    const rows = w.findAll('[data-testid=my-comment]')
    expect(rows).toHaveLength(2)
    const [gone, kept] = rows
    expect(gone!.get('[data-testid=my-comment-place]').text()).toBe('Old cairn')
    expect(gone!.get('[data-testid=my-comment-gone]').text()).toBe(t('places.removed'))
    expect(gone!.get('[data-testid=my-comment-text]').text()).toBe('Gone now.')
    expect(gone!.get('[data-testid=my-comment-state]').text()).toBe(t('comment.state.waiting'))
    expect(kept!.get('[data-testid=my-comment-place]').text()).toBe('Sheepfold at Rydal')
    expect(kept!.find('[data-testid=my-comment-gone]').exists()).toBe(false)
    expect(kept!.get('[data-testid=my-comment-text]').text()).toBe(commentFirstLine(long))
    expect(kept!.get('[data-testid=my-comment-text]').text().endsWith('…')).toBe(true)
    expect(kept!.get('[data-testid=my-comment-text]').attributes('dir')).toBe('auto')
    expect(kept!.get('[data-testid=my-comment-state]').text()).toBe(t('comment.state.accepted'))
    expect(kept!.get('[data-testid=my-comment-date]').text()).toBe(fmtDate('2026-12-08', 'short'))
    expect(kept!.get('[data-testid=my-comment-open]').attributes('aria-label')).toBe(
      t('comment.row_sr', { place: 'Sheepfold at Rydal', status: t('comment.state.accepted'), date: fmtDate('2026-12-08', 'short') }),
    )
    await kept!.get('[data-testid=my-comment-open]').trigger('click')
    expect(w.emitted('open-comments')).toEqual([['wd-q1']])
    expect(gone!.get('[data-testid=my-comment-open]').attributes('disabled')).toBeDefined()
    await gone!.get('[data-testid=my-comment-open]').trigger('click')
    expect(w.emitted('open-comments')).toHaveLength(1)
  })

  it('CT-COMMENT-05 Remove on a row asks first and takes it off the list at once [REQ-22][REQ-14]', async () => {
    const env = await makeStoreEnv({ comments: true })
    await comment(env, { text: 'Sent one.', patch: { state: 'sent', attempts: 1, serverKey: 'k1', serverState: 'pending' } })
    await comment(env, { text: 'Never sent.' })
    const w = await reports(env)
    await w.get('[data-testid=reports-tab-comments]').trigger('click')
    await settle()
    const ui = useUiStore()
    await w.findAll('[data-testid=my-comment]')[0]!.get('[data-testid=my-comment-remove]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('comment.remove_title'), body: t('comment.remove_unsent'), confirmLabel: t('comment.remove_yes'), cancelLabel: t('comment.remove_no') }))
    ui.answerDialog('confirm')
    await settle()
    expect(w.findAll('[data-testid=my-comment-text]').map((x) => x.text())).toEqual(['Sent one.'])
    expect(ui.toasts.map((x) => x.text)).toEqual([t('comment.removed')])
    expect(w.get('[data-testid=reports-tab-comments]').text()).toBe(t('reports.tab_comments', { n: 1 }))
    await w.get('[data-testid=my-comment-remove]').trigger('click')
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ body: t('comment.remove_sent') }))
    ui.answerDialog('cancel')
    await settle()
    expect(w.findAll('[data-testid=my-comment]')).toHaveLength(1)
  })
})

function app(o: { photosOn?: boolean; placesOn?: boolean; commentsOn?: boolean }) {
  const a = makeTestApp()
  const access = createFakeAccountAccess(o)
  const global = { plugins: [a.pinia], provide: { [SERVICES_KEY as symbol]: a.services, [ACCOUNT_ACCESS_KEY as symbol]: access } }
  return { ...a, access, global }
}

describe('Settings and About with comments (CT-COMMENT-05)', () => {
  it('CT-COMMENT-05 with only comments on, Settings says from how many people photos and comments are hidden; Show them again brings both back [REQ-22]', async () => {
    const a = app({ commentsOn: true })
    const settings = useSettingsStore()
    await settings.hideComment({ key: 'c1', author: 'auth-a' })
    await settings.hide({ key: 'p1', author: 'auth-b' })
    const w = mount(SettingsPage, { props: { dataSummary: '' }, global: a.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=settings-row-hidden]').text()).toContain(tn('settings.hidden_people', 2))
    await w.get('[data-testid=settings-unhide]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=settings-row-hidden]').exists()).toBe(false)
    expect(settings.hidden.authors).toEqual([])
    // the comment and the photo reported here stay hidden
    expect(settings.hidden.comments).toEqual(['c1'])
    expect(settings.hidden.photos).toEqual(['p1'])
  })

  it('CT-COMMENT-05 with photos and comments off, no such row, whatever is hidden [REQ-22]', async () => {
    const a = app({ placesOn: true })
    await useSettingsStore().hideComment({ key: 'c1', author: 'auth-a' })
    const w = mount(SettingsPage, { props: { dataSummary: '' }, global: a.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.find('[data-testid=settings-row-hidden]').exists()).toBe(false)
  })

  it('CT-COMMENT-05 About has the rules row while photos, places or comments are on, and not otherwise [REQ-22]', async () => {
    for (const flags of [{ commentsOn: true }, { placesOn: true }, { photosOn: true }]) {
      const a = app(flags)
      const w = mount(AboutPage, { props: { dataDate: null }, global: a.global })
      wrappers.push(w)
      await flushPromises()
      expect(w.get('[data-testid=about-rules]').text(), JSON.stringify(flags)).toContain(t('page.rules.title'))
    }
    const off = app({})
    const w = mount(AboutPage, { props: { dataDate: null }, global: off.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.find('[data-testid=about-rules]').exists()).toBe(false)
  })

  it('CT-COMMENT-05 the rules page gains the part for comments while comments are on, and for places while places are on; as before otherwise [REQ-22]', () => {
    const before = mount(RulesView, { props: { contact: 'hello@rocks.example.org' } })
    wrappers.push(before)
    expect(before.find('[data-testid=rules-comments]').exists()).toBe(false)
    expect(before.find('[data-testid=rules-places]').exists()).toBe(false)
    const w = mount(RulesView, { props: { contact: 'hello@rocks.example.org', comments: true, places: true } })
    wrappers.push(w)
    const c = w.get('[data-testid=rules-comments]')
    expect(c.get('h3').text()).toBe(t('page.rules.comments_head'))
    for (const k of ['own', 'people', 'safe', 'content', 'enforce'] as const) expect(c.text()).toContain(t(`page.rules.comments_${k}`))
    expect(c.text()).toContain(t('page.rules.comments_report', { contact: 'hello@rocks.example.org' }))
    const p = w.get('[data-testid=rules-places]')
    expect(p.get('h3').text()).toBe(t('page.rules.places_head'))
    for (const k of ['seen', 'private', 'copy', 'enforce', 'report'] as const) expect(p.text()).toContain(t(`page.rules.places_${k}`))
  })
})
