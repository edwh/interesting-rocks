import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { sampleCard } from '~/lib/place/testkit'
import { signOutForTest } from '~/lib/account/testSignIn'
import { useAccountStore } from '~/stores/account'
import { useFiltersStore } from '~/stores/filters'
import YourPlacesPage from './YourPlacesPage.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const snap = (id: string, name: string) => ({ placeId: id, name, layer: 'sheepfolds', lat5: 5445123, lon5: -299871 })

async function open(props: { initialTab?: 'visited' | 'wanted' } = {}, o: { signedOut?: boolean; configured?: boolean } = {}) {
  const app = await makeContainerApp()
  await app.marks.markVisited(snap('wd-q123', 'Sheepfold at Rydal'), '2026-12-05')
  await app.marks.markVisited(snap('gone-1', 'Lost cairn'), '2026-10-01')
  await app.marks.setWanted(snap('wd-q123', 'Sheepfold at Rydal'))
  // Marks on the phone from before the rule (I-25), then signed out (or a copy with no server address).
  if (o.signedOut) signOutForTest(app.pinia)
  if (o.configured === false) useAccountStore(app.pinia).configured = false
  const w = mount(YourPlacesPage, { props, ...app.mountOptions })
  wrappers.push(w)
  await flushPromises()
  return { app, w }
}

describe('YourPlacesPage', () => {
  it('CT-YOURSPAGE-01 both lists come from the marks, newest visit first, with counts, and a removed place keeps its saved name [REQ-09]', async () => {
    const { w } = await open()
    expect(w.get('[data-testid=places-tab-visited]').text()).toBe(t('places.tab_visited', { n: 2 }))
    expect(w.get('[data-testid=places-tab-wanted]').text()).toBe(t('places.tab_wanted', { n: 1 }))
    const rows = w.findAll('[data-testid=places-rows] li button').map((r) => r.attributes('data-testid'))
    expect(rows).toEqual(['places-row-wd-q123', 'places-row-gone-1'])
    const gone = w.get('[data-testid=places-row-gone-1]')
    expect(gone.text()).toContain('Lost cairn')
    expect(gone.text()).toContain(t('places.removed'))
    expect(w.get('[data-testid=places-row-wd-q123]').text()).toContain('Sheepfolds · Rydal, Cumbria')
    expect(w.get('[data-testid=places-kept]').text()).toBe(t('places.kept_account'))
    expect(w.find('[data-testid=places-account]').exists()).toBe(false)
    expect(w.find('[data-testid=places-noserver]').exists()).toBe(false)
  })

  it('CT-YOURSPAGE-08 signed out: it says what an account gives with Sign in, and still lists the marks already on the phone (I-25) [REQ-09]', async () => {
    const { app, w } = await open({}, { signedOut: true })
    expect(w.get('[data-testid=places-account]').text()).toContain(t('places.account_body'))
    expect(w.get('[data-testid=places-tab-visited]').text()).toBe(t('places.tab_visited', { n: 2 }))
    expect(w.findAll('[data-testid=places-rows] li button')).toHaveLength(2)
    expect(w.get('[data-testid=places-kept]').text()).toBe(t('places.kept_local'))
    await w.get('[data-testid=places-account-signin]').trigger('click')
    await flushPromises()
    expect(app.signInScreens).toEqual(['places'])
    // Back signed in, the page is as for a signed-in person.
    expect(w.find('[data-testid=places-account]').exists()).toBe(false)
  })

  it('CT-YOURSPAGE-09 a copy with no server address says marking is not switched on, with no Sign in (I-25) [REQ-09]', async () => {
    const { w } = await open({}, { signedOut: true, configured: false })
    expect(w.get('[data-testid=places-noserver]').text()).toBe(t('places.noserver'))
    expect(w.find('[data-testid=places-account-signin]').exists()).toBe(false)
    expect(w.findAll('[data-testid=places-rows] li button')).toHaveLength(2)
  })

  it('CT-YOURSPAGE-02 opening a row raises open-place with the id, for a place in the map and for one that left it [REQ-09]', async () => {
    const { w } = await open()
    await w.get('[data-testid=places-row-gone-1]').trigger('click')
    await w.get('[data-testid=places-row-wd-q123]').trigger('click')
    expect(w.emitted('open-place')).toEqual([['gone-1'], ['wd-q123']])
  })

  it('CT-YOURSPAGE-03 Show on the map turns on want to visit only, and does not save it [REQ-09]', async () => {
    const { app, w } = await open({ initialTab: 'wanted' })
    await w.get('[data-testid=places-show-map]').trigger('click')
    expect(w.emitted('show-on-map')).toHaveLength(1)
    const filters = useFiltersStore()
    expect(filters.filters.wantedOnly).toBe(true)
    await filters.settled()
    expect(JSON.stringify(await app.fakes.prefs.get('ir.filters.v1', {}))).not.toContain('wantedOnly":true')
  })

  it('CT-YOURSPAGE-04 the list to visit is nearest first once there is a position [REQ-09]', async () => {
    const app = await makeContainerApp()
    await app.marks.setWanted({ placeId: 'far', name: 'Far', layer: 'sheepfolds', lat5: 5500000, lon5: -300000 }, '2026-12-01')
    await app.marks.setWanted({ placeId: 'near', name: 'Near', layer: 'sheepfolds', lat5: 5445000, lon5: -299000 }, '2026-11-01')
    app.state.position = [54.45, -2.99]
    const { useLocationStore } = await import('~/stores/location')
    const loc = useLocationStore()
    await loc.refreshPermission()
    loc.start()
    app.fakes.position.emit({ lat: 54.45, lon: -2.99, accuracyM: 5, atMs: 1 })
    const w = mount(YourPlacesPage, { props: { initialTab: 'wanted' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.findAll('[data-testid=places-rows] li button').map((r) => r.attributes('data-testid'))).toEqual(['places-row-near', 'places-row-far'])
    expect(w.get('[data-testid=places-row-near]').text()).toMatch(/yd|mi/)
  })

  it('CT-YOURSPAGE-05 Share GPX file hands the places the map still has to the share sheet, named for the list [REQ-09]', async () => {
    const { app, w } = await open({ initialTab: 'wanted' })
    await w.get('[data-testid=places-gpx]').trigger('click')
    await flushPromises()
    expect(app.fakes.files.exported).toHaveLength(1)
    const file = app.fakes.files.exported[0]!
    expect(file.fileName).toBe('want-to-visit.gpx')
    expect(file.text).toContain('Sheepfold at Rydal')
    expect(file.text).not.toContain('Lost cairn')
  })

  it('CT-YOURSPAGE-06 when the places database cannot be read no row is called removed, and the lists still show [REQ-09]', async () => {
    const app = await makeContainerApp()
    await app.marks.markVisited(snap('wd-q123', 'Sheepfold at Rydal'), '2026-12-05')
    app.db.failWith = new Error('db closed')
    const w = mount(YourPlacesPage, { ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=places-row-wd-q123]').attributes('data-removed')).toBe('false')
    app.db.cards.clear()
  })

  it('CT-YOURSPAGE-07 a place added to the list while the page is open appears at once [REQ-09]', async () => {
    const { app, w } = await open({ initialTab: 'wanted' })
    app.db.add(sampleCard({ place: { id: 'new-1', n: 11, name: 'New place' } }))
    await app.marks.setWanted(snap('new-1', 'New place'))
    await flushPromises()
    expect(w.get('[data-testid=places-tab-wanted]').text()).toBe(t('places.tab_wanted', { n: 2 }))
    expect(w.find('[data-testid=places-row-new-1]').exists()).toBe(true)
  })
})
