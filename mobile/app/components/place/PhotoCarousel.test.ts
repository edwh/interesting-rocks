import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { buildCard } from '~/lib/place/card-model'
import type { CardPhoto } from '~/lib/place/card-model'
import { makePlaceKit, sampleCard, samplePhoto, SAMPLE_LAYER } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import PhotoCarousel from './PhotoCarousel.vue'

let kit: PlaceKit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makePlaceKit()
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function photos(n: number, online = true): CardPhoto[] {
  return buildCard({
    card: sampleCard({ photos: Array.from({ length: n }, (_, i) => samplePhoto(i + 1, { artist: `Artist ${i + 1}` })) }),
    layer: SAMPLE_LAYER,
    photoBase: 'https://example.test/',
    visitedOn: null,
    wanted: false,
    currentYear: 2026,
    hiddenByFilters: false,
    online,
  }).photos
}

function show(p: CardPhoto[], index = 0) {
  const w = mount(PhotoCarousel, { props: { photos: p, index }, global: { provide: { [SERVICES_KEY as symbol]: kit.services } } })
  wrappers.push(w)
  return w
}

describe('PhotoCarousel', () => {
  it('CT-PHOTO-01 one photo has no arrows and no counter [REQ-03]', () => {
    const w = show(photos(1))
    expect(w.find('[data-testid=card-photo-next]').exists()).toBe(false)
    expect(w.find('[data-testid=card-photo-count]').exists()).toBe(false)
  })

  it('CT-PHOTO-02 the arrows move between photos and wrap round, with the counter and the credit following [REQ-03][REQ-13]', async () => {
    const w = show(photos(3))
    expect(w.get('[data-testid=card-photo-count]').text()).toBe('1 / 3')
    await w.get('[data-testid=card-photo-prev]').trigger('click')
    expect(w.get('[data-testid=card-photo-count]').text()).toBe('3 / 3')
    expect(w.get('img').attributes('src')).toBe('https://example.test/p3.jpg')
    expect(w.get('[data-testid=card-credit]').text()).toContain('Artist 3')
    await w.get('[data-testid=card-photo-next]').trigger('click')
    expect(w.get('[data-testid=card-photo-count]').text()).toBe('1 / 3')
    expect(w.emitted('index')).toEqual([[2], [0]])
  })

  it('CT-PHOTO-03 a photo is "loading" until it loads, and a failed one offers Try again that loads it again [REQ-03]', async () => {
    const w = show(photos(1))
    expect(w.get('[data-testid=card-photo-loading]').text()).toBe(t('card.photo_loading'))
    await w.get('img').trigger('error')
    expect(w.find('[data-testid=card-photo-loading]').exists()).toBe(false)
    expect(w.get('[data-testid=card-photo-failed]').text()).toContain(t('card.photo_failed'))
    await w.get('[data-testid=card-photo-failed] button').trigger('click')
    expect(w.get('img').attributes('src')).toBe('https://example.test/p1.jpg?retry=1')
    expect(w.find('[data-testid=card-photo-failed]').exists()).toBe(false)
    await w.get('img').trigger('load')
    expect(w.find('[data-testid=card-photo-loading]').exists()).toBe(false)
  })

  it('CT-PHOTO-04 the starting index is used and kept within the photos [REQ-03]', () => {
    expect(show(photos(3), 2).get('[data-testid=card-photo-count]').text()).toBe('3 / 3')
    expect(show(photos(3), 9).get('[data-testid=card-photo-count]').text()).toBe('3 / 3')
  })

  it('CT-PHOTO-05 offline with several photos the placeholder stays and the arrows still move the credit [REQ-13]', async () => {
    const w = show(photos(2, false))
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('[data-testid=card-credit]').text()).toContain('Artist 1')
    await w.get('[data-testid=card-photo-next]').trigger('click')
    expect(w.get('[data-testid=card-credit]').text()).toContain('Artist 2')
    expect(w.get('[data-testid=card-photo-offline]').text()).toBe(t('card.photo_offline'))
  })

  it('CT-PHOTO-04 a person\'s photo carries its key on the slide (data-photo-key) and the data\'s own photos carry none, so a browser test can tell them apart [REQ-22]', async () => {
    const own = photos(1)[0]!
    const person: CardPhoto = { ...own, url: 'https://example.test/photos/Jm3x9Qe2kTzA1bC4dE5fGh-t.jpg', people: { key: 'Jm3x9Qe2kTzA1bC4dE5fGh', author: 'x7Qm2LkP0aZr' } }
    const w = show([own, person])
    expect(w.get('[data-testid=card-photo]').attributes('data-photo-key')).toBeUndefined()
    await w.get('[data-testid=card-photo-next]').trigger('click')
    expect(w.get('[data-testid=card-photo]').attributes('data-photo-key')).toBe('Jm3x9Qe2kTzA1bC4dE5fGh')
  })
})
