import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { useLocationStore } from '~/stores/location'
import { useUiStore } from '~/stores/ui'
import WhichWay from './WhichWay.vue'

let wrappers: VueWrapper[] = []
// The map's overview file is not served here: it falls back to the plain background, as with a damaged file.
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 }))))
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  vi.unstubAllGlobals()
})

const PLACE = { lat: 54.45123, lon: -2.99871 }
// 271.5 m south and west of the place, 420 yd away to the north-east.
const START = { lat: PLACE.lat - 271.5 / 111194.9, lon: PLACE.lon - 271.5 / (111194.9 * Math.cos((PLACE.lat * Math.PI) / 180)) }
let at = 1
const fix = (p: { lat: number; lon: number }, accuracyM = 8) => ({ ...p, accuracyM, atMs: at++ })

async function open(o: Parameters<typeof makeContainerApp>[0] = {}) {
  const app = await makeContainerApp(o)
  const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
  wrappers.push(w)
  await flushPromises()
  return { app, w }
}

describe('WhichWay', () => {
  it('CT-WAYLAYER-01 with a position and no network it shows 420 yd north-east, then "You are here." when the position reaches the place [REQ-06]', async () => {
    const { app, w } = await open({ online: false })
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.waiting'))
    app.fakes.position.emit(fix(START))
    await flushPromises()
    expect(w.get('[data-testid=way-distance]').text()).toBe('420 yd')
    expect(w.get('[data-testid=way-direction]').text()).toBe('north-east')
    expect(w.get('[data-testid=way-to]').text()).toBe(t('way.to', { name: 'Sheepfold at Rydal' }))
    // The shown text holds for 2 seconds, so the move onto the place shows once they have passed.
    app.clock.advance(2000)
    app.fakes.position.emit(fix(PLACE))
    await flushPromises()
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.here'))
    expect(w.get('[data-testid=way-hint]').text()).toBe(t('way.here_hint'))
    expect(app.fakes.haptics.calls).toEqual(['success'])
  })

  it('CT-WAYLAYER-01b with a position already known it shows no distance until the place has been read, then the true one [REQ-06]', async () => {
    const app = await makeContainerApp()
    const loc = useLocationStore()
    await loc.refreshPermission()
    loc.start()
    app.fakes.position.emit(fix(START))
    await flushPromises()
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    // Before the place is read it is not at latitude 0, longitude 0: no figure is shown, and none is held back.
    expect(w.find('[data-testid=way-distance]').exists()).toBe(false)
    await flushPromises()
    expect(w.get('[data-testid=way-distance]').text()).toBe('420 yd')
    loc.stop()
  })

  it('CT-WAYLAYER-02 the compass turns the arrow, and without one north is up [REQ-06]', async () => {
    const { app, w } = await open()
    app.fakes.position.emit(fix(START))
    // "No compass found" once the compass has had its two seconds.
    app.clock.advance(2000)
    await flushPromises()
    expect(w.get('[data-testid=way-note-northup]').text()).toBe(t('way.northup'))
    app.fakes.heading.nowMs = app.clock.now()
    app.fakes.heading.emit(90)
    await flushPromises()
    expect(w.find('[data-testid=way-note-northup]').exists()).toBe(false)
    const rot = Number(w.get('[data-testid=bearing-arrow]').attributes('data-rotation'))
    expect(Math.abs(rot - 315)).toBeLessThan(2)
  })

  it('CT-WAYLAYER-03 it watches the position while open and stops it on close only if it started it [REQ-06]', async () => {
    const { app, w } = await open()
    expect(app.fakes.position.watcherCount).toBe(1)
    w.unmount()
    wrappers = []
    expect(app.fakes.position.watcherCount).toBe(0)

    const held = await makeContainerApp()
    const loc = useLocationStore()
    await loc.refreshPermission()
    loc.start()
    const w2 = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...held.mountOptions })
    await flushPromises()
    w2.unmount()
    expect(held.fakes.position.watcherCount).toBe(1)
    loc.stop()
  })

  it('CT-WAYLAYER-04 with location refused it says location is off for this app and keeps Open maps app [REQ-06]', async () => {
    const app = await makeContainerApp()
    app.fakes.position.setPermission('denied')
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.denied'))
    expect(w.find('[data-testid=way-map]').exists()).toBe(false)
    await w.get('[data-testid=way-directions]').trigger('click')
    await flushPromises()
    expect(app.fakes.links.directionsFor).toHaveLength(1)
  })

  it('CT-WAYLAYER-05 when the permission has not been asked the explanation comes first, and Allow asks the system [REQ-06]', async () => {
    const app = await makeContainerApp()
    app.fakes.position.setPermission('prompt')
    app.fakes.position.requestAnswer = 'granted'
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog?.title).toBe(t('loc.explain_title')))
    expect(app.fakes.position.requested).toBe(0)
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(app.fakes.position.requested).toBe(1))
    await vi.waitFor(() => expect(app.fakes.position.watcherCount).toBe(1))
  })

  it('CT-WAYLAYER-20 on an iPhone the phone asks at once, with no message of ours first (Apple 5.1.1(iv), I-100) [REQ-06][REQ-14]', async () => {
    const app = await makeContainerApp()
    app.fakes.position.setPermission('prompt')
    app.fakes.position.asksPlainly = true
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await vi.waitFor(() => expect(app.fakes.position.requested).toBe(1))
    expect(useUiStore().dialog).toBeNull()
    await vi.waitFor(() => expect(app.fakes.position.watcherCount).toBe(1))
  })

  it('CT-WAYLAYER-06 "Not now" to the explanation leaves the words for location off for this app and asks nothing [REQ-06]', async () => {
    const app = await makeContainerApp()
    app.fakes.position.setPermission('prompt')
    const w = mount(WhichWay, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog).not.toBeNull())
    ui.answerDialog('cancel')
    await flushPromises()
    expect(app.fakes.position.requested).toBe(0)
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.denied'))
  })

  it('CT-WAYLAYER-07 on arrival Mark as visited writes today and the button goes [REQ-06][REQ-09]', async () => {
    const { app, w } = await open()
    app.fakes.position.emit(fix(PLACE, 6))
    await flushPromises()
    await w.get('[data-testid=way-visit]').trigger('click')
    await flushPromises()
    expect(app.user.visited.get('wd-q123')?.visitedOn).toBe('2026-12-09')
    expect(w.find('[data-testid=way-visit]').exists()).toBe(false)
  })

  it('CT-WAYLAYER-07b signed out, Mark as visited on arrival goes to sign-in first; back without signing in nothing is written (I-25) [REQ-06][REQ-09]', async () => {
    const { app, w } = await open({ signedIn: false, signInResult: false })
    app.fakes.position.emit(fix(PLACE, 6))
    await flushPromises()
    await w.get('[data-testid=way-visit]').trigger('click')
    await flushPromises()
    expect(app.signInScreens).toEqual(['marks'])
    expect(app.user.log).toEqual([])
    expect(w.find('[data-testid=way-visit]').exists()).toBe(true)
  })

  it('CT-WAYLAYER-08 the lower half is a map of the place, made when the screen opens and gone when it closes; there is no Show on map; Back closes only this layer [REQ-06]', async () => {
    const { app, w } = await open()
    const ui = useUiStore()
    ui.openLayer('card', { key: 'wd-q123' })
    ui.openLayer('way', { key: 'wd-q123' })
    await vi.waitFor(() => expect(w.find('[data-testid=way-mapview]').exists()).toBe(true), { timeout: 5_000 })
    expect(w.find('[data-testid=way-mapview] .leaflet-container').exists()).toBe(true)
    expect(w.find('[data-testid=way-map]').exists()).toBe(false)
    // The map moves nothing on the main map.
    expect(app.moves).toEqual([])
    // It watches no position of its own: the one watch is this screen's.
    expect(app.fakes.position.watcherCount).toBe(1)
    await w.get('[data-testid=layer-back]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(ui.depth).toBe(2)
  })

  it('CT-WAYLAYER-09 the heading carries the compass\'s own accuracy: unsure asks for the figure of eight, and "No compass found" waits two seconds [REQ-06]', async () => {
    const { app, w } = await open()
    app.fakes.position.emit(fix(START))
    await flushPromises()
    expect(w.find('[data-testid=way-note-northup]').exists()).toBe(false)
    app.clock.advance(2000)
    await flushPromises()
    expect(w.find('[data-testid=way-note-northup]').exists()).toBe(true)
    app.fakes.heading.nowMs = app.clock.now()
    app.fakes.heading.emit(90, 'low')
    await flushPromises()
    expect(w.find('[data-testid=way-note-northup]').exists()).toBe(false)
    expect(w.get('[data-testid=way-note-calibrate]').text()).toBe(t('way.calibrate'))
  })

})
