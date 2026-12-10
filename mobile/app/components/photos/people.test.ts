// People's photos on the place card and in the viewer (photos.md sections 6.7, 7 and 9; build step 9): the card's carousel
// with the data's own photos first and then people's (CT-PHOTO-04), what this phone hides left out (AU-PHOTO-06), and with
// photos off, offline, or never said, the card exactly as before and E33 never asked. Keys and names are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { PlacePhotoItem, PlacePhotosResponse } from '@rocks/core/api'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { useAccountStore } from '~/stores/account'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import PlaceCardSheet from '~/components/place/PlaceCardSheet.vue'
import PhotoViewer from '~/components/place/PhotoViewer.vue'

const PLACE = 'wd-q123'
const item = (key: string, author: string, credit = 'Ada L.'): PlacePhotoItem => ({
  key,
  url: `https://rocks.example.org/photos/${key}-d.jpg`,
  thumbUrl: `https://rocks.example.org/photos/${key}-t.jpg`,
  w: 2048,
  h: 1365,
  credit,
  licence: 'CC-BY-SA-4.0',
  takenDay: '2026-12-08',
  author,
})
const ANSWER: PlacePhotosResponse = { photos: [item('k1', 'auth-a'), item('k2', 'auth-b', 'Ben Hill'), item('k3', 'auth-a')], day: '2026-12-09' }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function e33(answer: PlacePhotosResponse = ANSWER) {
  const calls: string[] = []
  return { calls, place: async (id: string) => (calls.push(id), structuredClone(answer)) }
}

async function card(o: Parameters<typeof makeContainerApp>[0]) {
  const app = await makeContainerApp(o)
  const w = mount(PlaceCardSheet, { props: { placeId: PLACE }, ...app.mountOptions })
  wrappers.push(w)
  await flushPromises()
  return { app, w }
}
const count = (w: VueWrapper): string => w.get('[data-testid=card-photo-count]').text()
async function next(w: VueWrapper, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) await w.get('[data-testid=card-photo-next]').trigger('click')
}

describe('people\'s photos on the card (CT-PHOTO-04)', () => {
  it('CT-PHOTO-04 the data\'s own photos come first, then people\'s, newest first, in one carousel with one counter [REQ-22][REQ-13]', async () => {
    const s = e33()
    const { w } = await card({ photos: { place: s.place } })
    await vi.waitFor(() => expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 5 })))
    expect(s.calls).toEqual([PLACE])
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Geograph')
    await next(w, 2)
    expect(count(w)).toBe(t('card.photo_count', { i: 3, n: 5 }))
    // the small copy on the card; the credit: the name with no link, the licence linked to its deed, the app to the rules
    expect(w.get('[data-testid=card-photo] img').attributes('src')).toBe('https://rocks.example.org/photos/k1-t.jpg')
    expect(w.get('[data-testid=card-photo] img').attributes('alt')).toBe(t('card.photo_alt', { name: 'Sheepfold at Rydal', artist: 'Ada L.' }))
    const credit = w.get('[data-testid=card-credit]')
    expect(credit.text()).toBe(t('card.credit', { artist: 'Ada L.', licence: 'CC BY-SA 4.0', host: t('card.host.app') }))
    expect(credit.text()).toBe('Photo: Ada L., CC BY-SA 4.0, via Interesting Rocks')
    expect(credit.findAll('a').map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
      [t('card.host.app'), 'https://rocks.example.org/rules'],
    ])
    await next(w)
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Ben Hill, CC BY-SA 4.0, via Interesting Rocks')
    // the wrap round goes back to the data's first
    await next(w, 2)
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 5 }))
  })

  it('CT-PHOTO-04 the answer is kept for ten minutes: a card opened again asks nothing; after that it asks again [REQ-22]', async () => {
    const s = e33()
    const { app, w } = await card({ photos: { place: s.place } })
    await vi.waitFor(() => expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 5 })))
    w.unmount()
    wrappers = []
    const again = mount(PlaceCardSheet, { props: { placeId: PLACE }, ...app.mountOptions })
    wrappers.push(again)
    await flushPromises()
    expect(count(again)).toBe(t('card.photo_count', { i: 1, n: 5 }))
    expect(s.calls).toEqual([PLACE])
    again.unmount()
    wrappers = []
    app.clock.advance(10 * 60000)
    const later = mount(PlaceCardSheet, { props: { placeId: PLACE }, ...app.mountOptions })
    wrappers.push(later)
    await flushPromises()
    expect(s.calls).toEqual([PLACE, PLACE])
  })

  it('CT-PHOTO-04 in the viewer the display copy and its credit are shown, and "Report this photo" only under people\'s photos [REQ-22][REQ-13]', async () => {
    const s = e33()
    const app = await makeContainerApp({ photos: { place: s.place } })
    const w = mount(PhotoViewer, { props: { placeId: PLACE, index: 0 }, ...app.mountOptions })
    wrappers.push(w)
    await vi.waitFor(() => expect(w.get('h2').text()).toBe(t('viewer.count', { i: 1, n: 5 })))
    expect(w.find('[data-testid=viewer-report]').exists()).toBe(false)
    await w.get('[data-testid=viewer-next]').trigger('click')
    expect(w.find('[data-testid=viewer-report]').exists()).toBe(false)
    await w.get('[data-testid=viewer-next]').trigger('click')
    expect(w.get('[data-testid=viewer-photo]').attributes('src')).toBe('https://rocks.example.org/photos/k1-d.jpg')
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Ada L., CC BY-SA 4.0, via Interesting Rocks')
    const report = w.get('[data-testid=viewer-report]')
    expect(report.text()).toBe(t('photo_flag.button'))
    // opened again at a person's photo, with the answer already kept: it opens on that photo, not before the data's own load
    const again = mount(PhotoViewer, { props: { placeId: PLACE, index: 3 }, ...app.mountOptions })
    wrappers.push(again)
    await flushPromises()
    expect(again.get('h2').text()).toBe(t('viewer.count', { i: 4, n: 5 }))
    expect(again.get('[data-testid=viewer-photo]').attributes('src')).toBe('https://rocks.example.org/photos/k2-d.jpg')
    await report.trigger('click')
    const ui = useUiStore()
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.FLAG, key: 'k1', props: { photoKey: 'k1', author: 'auth-a' } })
  })
})

describe('what this phone hides, on the card (AU-PHOTO-06)', () => {
  it('AU-PHOTO-06 a photo reported here and every photo of a hidden author are left out of the card and the viewer; "Show them again" brings the author back [REQ-22]', async () => {
    const s = e33()
    const { app, w } = await card({ photos: { place: s.place } })
    await vi.waitFor(() => expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 5 })))
    const settings = useSettingsStore()
    await settings.hide({ key: 'k2' })
    await flushPromises()
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 4 }))
    await settings.hide({ key: 'k9', author: 'auth-a' })
    await flushPromises()
    // only the data's two are left
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 2 }))
    const viewer = mount(PhotoViewer, { props: { placeId: PLACE, index: 0 }, ...app.mountOptions })
    wrappers.push(viewer)
    await flushPromises()
    expect(viewer.get('h2').text()).toBe(t('viewer.count', { i: 1, n: 2 }))
    // kept on the phone across a restart of the app
    const kept = await app.services.prefs.get<{ photos: string[]; authors: string[] }>('ir.photos.hidden.v1', { photos: [], authors: [] })
    expect(kept.photos.sort()).toEqual(['k2', 'k9'])
    expect(kept.authors).toEqual(['auth-a'])
    await settings.unhide()
    await flushPromises()
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 4 }))
    expect(s.calls).toEqual([PLACE])
  })
})

describe('with photos off, offline, or never said (photos.md 6.7)', () => {
  it('CT-PHOTO-04 with photos off the card is exactly as before and E33 is never asked; switched on, it is asked [REQ-22]', async () => {
    const s = e33()
    const app = await makeContainerApp({ photos: { place: s.place } })
    useAccountStore().photosOn = false
    const w = mount(PlaceCardSheet, { props: { placeId: PLACE }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 2 }))
    expect(w.text()).not.toContain(t('card.host.app'))
    expect(s.calls).toEqual([])
    useAccountStore().photosOn = true
    await vi.waitFor(() => expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 5 })))
    expect(s.calls).toEqual([PLACE])
    // switched off again: people's photos go at once
    useAccountStore().photosOn = false
    await flushPromises()
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 2 }))
  })

  it('CT-PHOTO-04 offline people\'s photos are not shown and nothing is asked; the data\'s own show their placeholder as before [REQ-22][REQ-03]', async () => {
    const s = e33()
    const { w } = await card({ photos: { place: s.place }, online: false })
    expect(s.calls).toEqual([])
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 2 }))
    expect(w.get('[data-testid=card-photo-offline]').text()).toBe(t('card.photo_offline'))
  })

  it('CT-PHOTO-04 an answer that cannot be had leaves the card with the data\'s own photos and no message [REQ-22]', async () => {
    const calls: string[] = []
    const { w } = await card({ photos: { place: async (id: string) => (calls.push(id), Promise.reject(new Error('boom'))) } })
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0))
    await flushPromises()
    expect(count(w)).toBe(t('card.photo_count', { i: 1, n: 2 }))
  })
})
