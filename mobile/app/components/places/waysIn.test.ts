// The ways in to Add a place (new-places.md section 2 steps 1 and 2, ux.md S-02, S-07 and S-26 "The way in"): the Menu row
// and the list's line, shown only while the server's features.places is on; signed out, sign-in first. CT-PLACE-06.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER, ROUTE } from '@rocks/core/nav'
import { PLACE_AGREEMENT_PREF, makePlaceAgreement } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import { useBrowseStore } from '~/lib/list/browse'
import { fakeBrowse, MemoryPlaces } from '~/lib/list/fixtures'
import { routerWith } from '~/lib/list/testkit'
import { FakePlaceOutbox } from '~/lib/places/testkit'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useFiltersStore } from '~/stores/filters'
import { useUiStore } from '~/stores/ui'
import ListSheet from '~/components/list/ListSheet.vue'
import MenuSheet from '~/components/menu/MenuSheet.vue'

const PATHS = [ROUTE.ALERTS, ROUTE.PLACES, ROUTE.REPORTS, ROUTE.SIGNIN, ROUTE.ACCOUNT, ROUTE.SETTINGS]

let env: StoreEnv
let wrappers: VueWrapper[] = []
beforeEach(async () => {
  env = await makeStoreEnv()
  env.access.places = new FakePlaceOutbox().asOutbox()
  document.body.innerHTML = '<div data-map-root></div>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const global = () => ({ ...env.global, plugins: [...env.global.plugins, routerWith(PATHS)] })
const agreed = () => env.services.prefs.set(PLACE_AGREEMENT_PREF, makePlaceAgreement(env.fakes.clock.now(), env.access.accountId()!))
function menu(): VueWrapper {
  const w = mount(MenuSheet, { attachTo: document.body, global: global() })
  wrappers.push(w)
  return w
}
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flushPromises()
}
async function list(): Promise<VueWrapper> {
  useBrowseStore().attach(fakeBrowse(new MemoryPlaces([])).source)
  const filters = useFiltersStore()
  await filters.load()
  filters.setHighlights(false)
  const w = mount(ListSheet, { attachTo: document.body, global: global() })
  wrappers.push(w)
  await settle()
  return w
}
const rowIds = (w: VueWrapper) => w.findAll('[data-testid^=menu-]').map((r) => r.attributes('data-testid')).filter((id) => id !== 'menu-rows')

describe('the ways in to Add a place (CT-PLACE-06)', () => {
  it('CT-PLACE-06 the Menu has no Add a place row while the server\'s features.places is absent, and the rows are as before [REQ-23]', () => {
    const w = menu()
    expect(w.find('[data-testid=menu-add_place]').exists()).toBe(false)
    expect(rowIds(w)).toEqual(['menu-alerts', 'menu-places', 'menu-reports', 'menu-account', 'menu-settings'])
  })

  it('CT-PLACE-06 with places on, the row Add a place with its line comes after Your places [REQ-23]', async () => {
    env.access.placesOn.value = true
    const w = menu()
    await flushPromises()
    expect(rowIds(w)).toEqual(['menu-alerts', 'menu-places', 'menu-add_place', 'menu-reports', 'menu-account', 'menu-settings'])
    const row = w.get('[data-testid=menu-add_place]')
    expect(row.text()).toContain(t('menu.add_place'))
    expect(row.text()).toContain(t('menu.add_place_sub'))
    env.access.placesOn.value = false
    await flushPromises()
    expect(w.find('[data-testid=menu-add_place]').exists()).toBe(false)
  })

  it('CT-PLACE-06 the row closes the Menu and, once agreed, opens pick mode for a new place [REQ-23]', async () => {
    env.access.placesOn.value = true
    await agreed()
    const w = menu()
    await w.get('[data-testid=menu-add_place]').trigger('click')
    await settle()
    expect(w.emitted('close')).toHaveLength(1)
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.PICK, props: { mode: 'new' } })
  })

  it('CT-PLACE-06 signed out, the row says sign-in is needed and goes to sign-in; there it stops when the person does not sign in [REQ-23]', async () => {
    env.access.placesOn.value = true
    env.access.signedIn.value = false
    env.access.signInResult = false
    const w = menu()
    await w.get('[data-testid=menu-add_place]').trigger('click')
    await settle()
    expect(env.access.signInRequests).toEqual(['place'])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('propose.signin_needed'))
    expect(useUiStore().has(LAYER.PICK)).toBe(false)
    expect(useUiStore().has(LAYER.AGREE)).toBe(false)
  })

  it('CT-PLACE-06 signed out, once signed in it carries on to the agreement [REQ-23]', async () => {
    env.access.placesOn.value = true
    env.access.signedIn.value = false
    const w = menu()
    await w.get('[data-testid=menu-add_place]').trigger('click')
    await settle()
    expect(env.access.signInRequests).toEqual(['place'])
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.AGREE, props: { topic: 'places' } })
  })

  it('CT-PLACE-06 the list\'s empty view has no line to add a place while places are off [REQ-23]', async () => {
    const w = await list()
    expect(w.get('[data-testid=empty-state]').text()).toBe(t('list.empty_view'))
    expect(w.find('[data-testid=list-add-missing]').exists()).toBe(false)
  })

  it('CT-PLACE-06 with places on, the empty view has the line Add a place, which closes the list and starts adding [REQ-23]', async () => {
    env.access.placesOn.value = true
    await agreed()
    const w = await list()
    const line = w.get('[data-testid=list-add-missing]')
    expect(line.text()).toBe(t('list.add_missing'))
    await line.trigger('click')
    await settle()
    expect(w.emitted('close')).toHaveLength(1)
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.PICK, props: { mode: 'new' } })
  })

  it('CT-PLACE-06 a copy with no server address says adding places is not switched on, and nothing else [REQ-23]', async () => {
    env = await makeStoreEnv({ configured: false })
    env.access.places = new FakePlaceOutbox().asOutbox()
    env.access.placesOn.value = true
    const w = menu()
    await w.get('[data-testid=menu-add_place]').trigger('click')
    await settle()
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('propose.noserver')])
    expect(env.access.signInRequests).toEqual([])
    expect(useUiStore().layers).toEqual([])
  })
})
