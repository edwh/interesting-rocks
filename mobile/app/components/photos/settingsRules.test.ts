// Settings and About while photos are on (photos.md 9.2 and 9.3; build step 9): the row that says from how many people photos
// are hidden on this phone, with "Show them again"; the rules for photos in About. With photos off both screens are exactly as
// before (CT-PHOTO-06).
import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t, tn } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { createFakeAccountAccess } from '~/lib/account/fake'
import { makeTestApp } from '~/lib/storeTestkit'
import { useSettingsStore } from '~/stores/settings'
import SettingsPage from '~/components/settings/SettingsPage.vue'
import AboutPage from '~/components/about/AboutPage.vue'
import RulesView from '~/components/about/RulesView.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function app(photosOn: boolean) {
  const a = makeTestApp()
  const access = createFakeAccountAccess({ photosOn })
  const global = { plugins: [a.pinia], provide: { [SERVICES_KEY as symbol]: a.services, [ACCOUNT_ACCESS_KEY as symbol]: access } }
  return { ...a, access, global }
}

describe('Settings: photos hidden from people (photos.md 9.2)', () => {
  it('CT-PHOTO-06 says from how many people photos are hidden, and "Show them again" brings them back and the row goes [REQ-22]', async () => {
    const a = app(true)
    const w = mount(SettingsPage, { props: { dataSummary: '' }, global: a.global })
    wrappers.push(w)
    expect(w.find('[data-testid=settings-row-hidden]').exists()).toBe(false)
    const settings = useSettingsStore()
    await settings.hide({ key: 'k1', author: 'auth-a' })
    await flushPromises()
    expect(w.get('[data-testid=settings-row-hidden]').text()).toContain(tn('settings.hidden_people', 1))
    expect(tn('settings.hidden_people', 1)).toBe("You've hidden photos and comments by 1 person")
    await settings.hide({ key: 'k2', author: 'auth-b' })
    await flushPromises()
    expect(w.get('[data-testid=settings-row-hidden]').text()).toContain("You've hidden photos and comments by 2 people")
    expect(w.get('[data-testid=settings-unhide]').text()).toBe(t('settings.unhide'))
    await w.get('[data-testid=settings-unhide]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=settings-row-hidden]').exists()).toBe(false)
    expect(settings.hidden.authors).toEqual([])
    // the photos reported here stay hidden
    expect(settings.hidden.photos).toEqual(['k1', 'k2'])
    expect(await a.services.prefs.get('ir.photos.hidden.v1', null)).toMatchObject({ authors: [], photos: ['k1', 'k2'] })
  })

  it('CT-PHOTO-06 the hidden lists are read back when the settings load (the app started again) [REQ-22]', async () => {
    const a = app(true)
    await a.services.prefs.set('ir.photos.hidden.v1', { v: 1, photos: ['k1'], authors: ['auth-a', 'auth-b', 'auth-c'], flags: [] })
    await useSettingsStore().load()
    const w = mount(SettingsPage, { props: { dataSummary: '' }, global: a.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=settings-row-hidden]').text()).toContain("You've hidden photos and comments by 3 people")
  })

  it('CT-PHOTO-06 with photos off there is no such row, whatever is hidden [REQ-22]', async () => {
    const a = app(false)
    await useSettingsStore().hide({ key: 'k1', author: 'auth-a' })
    const w = mount(SettingsPage, { props: { dataSummary: '' }, global: a.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.find('[data-testid=settings-row-hidden]').exists()).toBe(false)
    expect(w.text()).not.toContain(t('settings.unhide'))
  })
})

describe('About: the rules for photos (photos.md 9.3)', () => {
  it('CT-PHOTO-06 About has "Rules for photos" only while photos are on, and it opens the rules [REQ-22]', async () => {
    const on = app(true)
    const w = mount(AboutPage, { props: { dataDate: null }, global: on.global })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=about-rules]').text()).toContain(t('page.rules.title'))
    await w.get('[data-testid=about-rules]').trigger('click')
    expect(w.emitted('open')).toEqual([['rules']])
    // rows in order: the rules after the privacy notice, Suggest still last
    expect(w.findAll('.setting-row').map((r) => r.attributes('data-testid')).at(-1)).toBe('about-suggest')

    const off = app(false)
    const w2 = mount(AboutPage, { props: { dataDate: null }, global: off.global })
    wrappers.push(w2)
    await flushPromises()
    expect(w2.find('[data-testid=about-rules]').exists()).toBe(false)
    expect(w2.text()).not.toContain(t('page.rules.title'))
  })

  it('CT-PHOTO-06 the rules are the server\'s words (page.rules.*) with the owner\'s contact [REQ-22]', () => {
    const w = mount(RulesView, { props: { contact: 'photos@rocks.example.org' } })
    wrappers.push(w)
    for (const k of ['own', 'place', 'people', 'private', 'content', 'name', 'enforce'] as const) expect(w.text()).toContain(t(`page.rules.${k}`))
    expect(w.get('[data-testid=rules-report]').text()).toBe(t('page.rules.report', { contact: 'photos@rocks.example.org' }))
  })
})
