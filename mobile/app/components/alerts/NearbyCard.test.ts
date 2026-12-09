import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { AlertModel, AlertPlace } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import NearbyCard from './NearbyCard.vue'

const place = (id: string, name: string): AlertPlace => ({
  placeId: id, name, layerKey: 'wells', layerName: 'Holy wells', kind: null, distanceM: 90, bearingDeg: 45, lat5: 5000000, lon5: -100000, wanted: false, approx: false,
})
const single = (over: Partial<AlertModel> = {}): AlertModel => ({
  kind: 'single',
  places: [place('p1', 'Holy well at Rydal')],
  total: 1,
  title: 'Holy well at Rydal',
  text: 'Holy wells, about 100 yards north-east',
  bigText: 'Holy wells, about 100 yards north-east\nSpring',
  lines: [],
  more: null,
  photo: { src: 'photos/rydal.jpg', page: 'https://commons.wikimedia.org/wiki/File:Rydal.jpg', licence: 'CC BY-SA 2.0', artist: 'Jane Doe' },
  credit: 'Photo: Jane Doe, CC BY-SA 2.0, via Wikimedia Commons',
  ...over,
})
const cluster = (n: number): AlertModel => ({
  kind: 'cluster',
  places: Array.from({ length: Math.min(n, 12) }, (_, i) => place(`p${i}`, `Place ${i}`)),
  total: n,
  title: `${n} places near you`,
  text: `Place 0 and ${n - 1} more`,
  bigText: null,
  lines: Array.from({ length: Math.min(n, 5) }, (_, i) => `Place ${i}, Holy wells, about 100 yards north`),
  more: n > 5 ? `+${n - 5} more` : null,
  photo: null,
  credit: null,
})
const mountCard = (model: AlertModel, o: { online?: boolean; canMark?: boolean } = {}) =>
  mount(NearbyCard, { props: { model, photoBase: 'https://photos.example.test/', online: o.online ?? true, canMark: o.canMark ?? true } })

describe('NearbyCard', () => {
  it('CT-ALERT-30b signed out (marking not allowed, I-25): no Mark visited, the other buttons stay; it is not shown by default [REQ-12][REQ-09]', () => {
    const w = mountCard(single(), { canMark: false })
    expect(w.find('[data-testid=nearby-visited]').exists()).toBe(false)
    expect(w.findAll('.nearby-actions button').map((b) => b.text())).toEqual([t('notify.act.directions'), t('notify.act.not_now'), t('nearby.dismiss')])
    const bare = mount(NearbyCard, { props: { model: single(), photoBase: 'https://photos.example.test/', online: true } })
    expect(bare.find('[data-testid=nearby-visited]').exists()).toBe(false)
  })

  it('CT-ALERT-30 one place shows its title, its lines and the three buttons of the notification [REQ-12]', async () => {
    const w = mountCard(single())
    expect(w.get('[data-testid=nearby-title]').text()).toBe('Holy well at Rydal')
    expect(w.get('[data-testid=nearby-text]').text()).toBe('Holy wells, about 100 yards north-east')
    expect(w.text()).toContain('Spring')
    expect(w.findAll('.nearby-actions button').map((b) => b.text())).toEqual([t('notify.act.visited'), t('notify.act.directions'), t('notify.act.not_now'), t('nearby.dismiss')])
    await w.get('[data-testid=nearby-visited]').trigger('click')
    await w.get('[data-testid=nearby-directions]').trigger('click')
    await w.get('[data-testid=nearby-not-now]').trigger('click')
    await w.get('[data-testid=nearby-dismiss]').trigger('click')
    await w.get('[data-testid=nearby-open]').trigger('click')
    expect(w.emitted('visited')).toHaveLength(1)
    expect(w.emitted('directions')).toHaveLength(1)
    expect(w.emitted('not-now')).toHaveLength(1)
    expect(w.emitted('dismiss')).toHaveLength(1)
    expect(w.emitted('open')).toHaveLength(1)
    expect(w.get('[data-testid=nearby-open]').attributes('aria-label')).toBe(t('nearby.open_label', { name: 'Holy well at Rydal' }))
  })

  it('CT-ALERT-31 online, the first photo shows with its credit line, resolved against the photo base [REQ-12][REQ-13]', () => {
    const w = mountCard(single())
    expect(w.get('[data-testid=nearby-photo]').attributes('src')).toBe('https://photos.example.test/photos/rydal.jpg')
    expect(w.get('[data-testid=nearby-credit]').text()).toBe('Photo: Jane Doe, CC BY-SA 2.0, via Wikimedia Commons')
    expect(w.get('[data-testid=nearby-photo-loading]').text()).toBe(t('nearby.photo_loading'))
  })

  it('CT-ALERT-36 a photo that cannot be loaded goes away with its loading line and its credit, leaving the words alone (found on the emulator, where the picture host was not reachable from the page) [REQ-12][REQ-13]', async () => {
    const w = mountCard(single())
    await w.get('[data-testid=nearby-photo]').trigger('error')
    expect(w.find('[data-testid=nearby-photo-figure]').exists()).toBe(false)
    expect(w.find('[data-testid=nearby-photo-loading]').exists()).toBe(false)
    expect(w.find('[data-testid=nearby-credit]').exists()).toBe(false)
    expect(w.get('[data-testid=nearby-title]').text()).toBe('Holy well at Rydal')
    // a new alert tries its own photo again
    await w.setProps({ model: single({ places: [place('p2', 'Another well')], title: 'Another well' }) })
    expect(w.find('[data-testid=nearby-photo]').exists()).toBe(true)
  })

  it('CT-ALERT-32 offline, or with no photo, there is no picture; a picture without its credit is never drawn [REQ-12][REQ-13]', () => {
    expect(mountCard(single(), { online: false }).find('[data-testid=nearby-photo]').exists()).toBe(false)
    expect(mountCard(single({ photo: null, credit: null })).find('[data-testid=nearby-photo]').exists()).toBe(false)
    // a photo in the model whose credit is missing is not drawn
    const bad = mountCard(single({ credit: null }))
    expect(bad.find('[data-testid=nearby-photo]').exists()).toBe(false)
    expect(bad.find('img').exists()).toBe(false)
    // every picture that is drawn has a credit next to it
    const ok = mountCard(single())
    expect(ok.findAll('img')).toHaveLength(1)
    expect(ok.findAll('figcaption')).toHaveLength(1)
  })

  it('CT-ALERT-33 several places show the count title, up to five lines and "+N more", and only Not now (and dismiss) [REQ-12]', async () => {
    const w = mountCard(cluster(8))
    expect(w.get('[data-testid=nearby-title]').text()).toBe('8 places near you')
    expect(w.findAll('[data-testid=nearby-lines] li')).toHaveLength(6)
    expect(w.get('[data-testid=nearby-more]').text()).toBe('+3 more')
    expect(w.find('[data-testid=nearby-visited]').exists()).toBe(false)
    expect(w.find('[data-testid=nearby-directions]').exists()).toBe(false)
    expect(w.find('[data-testid=nearby-photo]').exists()).toBe(false)
    await w.get('[data-testid=nearby-not-now]').trigger('click')
    expect(w.emitted('not-now')).toHaveLength(1)
    expect(w.get('[data-testid=nearby-open]').attributes('aria-label')).toBe(t('nearby.open_label', { name: t('notify.many.title', { n: 8 }) }))
    const three = mountCard(cluster(3))
    expect(three.findAll('[data-testid=nearby-lines] li')).toHaveLength(3)
    expect(three.find('[data-testid=nearby-more]').exists()).toBe(false)
  })

  it('CT-ALERT-34 a long swipe sideways dismisses the card, a short touch does not [REQ-12]', async () => {
    const w = mountCard(single())
    await w.trigger('pointerdown', { clientX: 10 })
    await w.trigger('pointerup', { clientX: 40 })
    expect(w.emitted('dismiss')).toBeUndefined()
    await w.trigger('pointerdown', { clientX: 10 })
    await w.trigger('pointerup', { clientX: 120 })
    expect(w.emitted('dismiss')).toHaveLength(1)
  })
})
