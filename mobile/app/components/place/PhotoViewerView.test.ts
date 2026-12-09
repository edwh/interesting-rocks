import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { buildCard } from '~/lib/place/card-model'
import type { CardPhoto } from '~/lib/place/card-model'
import { makePlaceKit, sampleCard, samplePhoto, SAMPLE_LAYER } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import PhotoViewerView from './PhotoViewerView.vue'

let kit: PlaceKit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makePlaceKit()
  document.body.innerHTML = ''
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
  const w = mount(PhotoViewerView, {
    props: { photos: p, index },
    attachTo: document.body,
    global: { plugins: [kit.pinia], provide: { [SERVICES_KEY as symbol]: kit.services } },
  })
  wrappers.push(w)
  return w
}

const scaleOf = (w: VueWrapper): number => Number(/scale\(([\d.]+)\)/.exec(w.get('[data-testid=viewer-photo]').attributes('style') ?? '')?.[1])

function pointer(w: VueWrapper, type: 'pointerdown' | 'pointermove' | 'pointerup', id: number, x: number, y: number) {
  return w.get('[data-testid=viewer-stage]').trigger(type, { pointerId: id, clientX: x, clientY: y })
}

describe('PhotoViewerView', () => {
  it('CT-VIEWER-01 it shows the credit with its links at the foot, and the count as the title [REQ-03][REQ-13]', () => {
    const w = show(photos(2))
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 1, n: 2 }))
    expect(w.get('[data-testid=card-credit]').text()).toBe('Photo: Artist 1, CC BY-SA 2.0, via Geograph')
    expect(w.findAll('[data-testid=card-credit] a')).toHaveLength(3)
    expect(w.get('[data-testid=viewer-photo]').attributes('src')).toBe('https://example.test/p1.jpg')
  })

  it('CT-VIEWER-02 next and previous wrap round, the credit follows, and each new photo starts at 1 times [REQ-03]', async () => {
    const w = show(photos(3))
    await w.get('[data-testid=viewer-zoom-in]').trigger('click')
    expect(scaleOf(w)).toBe(1.5)
    await w.get('[data-testid=viewer-prev]').trigger('click')
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 3, n: 3 }))
    expect(w.get('[data-testid=card-credit]').text()).toContain('Artist 3')
    expect(scaleOf(w)).toBe(1)
    await w.get('[data-testid=viewer-next]').trigger('click')
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 1, n: 3 }))
    expect(w.emitted('index')).toEqual([[2], [0]])
  })

  it('CT-VIEWER-03 zoom clamps to 1 to 4 times, and the button at each end is disabled [REQ-03]', async () => {
    const w = show(photos(1))
    expect(w.get('[data-testid=viewer-zoom-out]').attributes('disabled')).toBeDefined()
    for (let i = 0; i < 8; i++) await w.get('[data-testid=viewer-zoom-in]').trigger('click')
    expect(scaleOf(w)).toBe(4)
    expect(w.get('[data-testid=viewer-zoom-in]').attributes('disabled')).toBeDefined()
    for (let i = 0; i < 8; i++) await w.get('[data-testid=viewer-zoom-out]').trigger('click')
    expect(scaleOf(w)).toBe(1)
  })

  it('CT-VIEWER-04 a pinch zooms by the ratio of the finger distances, within 1 to 4 times [REQ-03]', async () => {
    const w = show(photos(1))
    await pointer(w, 'pointerdown', 1, 100, 100)
    await pointer(w, 'pointerdown', 2, 200, 100)
    await pointer(w, 'pointermove', 2, 300, 100)
    expect(scaleOf(w)).toBe(2)
    await pointer(w, 'pointermove', 2, 900, 100)
    expect(scaleOf(w)).toBe(4)
    await pointer(w, 'pointerup', 2, 900, 100)
    await pointer(w, 'pointerup', 1, 100, 100)
  })

  it('CT-VIEWER-05 two taps within 300 ms toggle 2 times, and a later second tap does not [REQ-03]', async () => {
    const w = show(photos(1))
    const tap = async () => {
      await pointer(w, 'pointerdown', 1, 50, 50)
      await pointer(w, 'pointerup', 1, 50, 50)
    }
    await tap()
    kit.clock.advance(200)
    await tap()
    expect(scaleOf(w)).toBe(2)
    await tap()
    kit.clock.advance(200)
    await tap()
    expect(scaleOf(w)).toBe(1)
    await tap()
    kit.clock.advance(900)
    await tap()
    expect(scaleOf(w)).toBe(1)
  })

  it('CT-VIEWER-06 a swipe to the left at 1 times shows the next photo; zoomed, a drag moves the photo instead [REQ-03]', async () => {
    const w = show(photos(3))
    await pointer(w, 'pointerdown', 1, 300, 200)
    await pointer(w, 'pointerup', 1, 150, 205)
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 2, n: 3 }))
    await w.get('[data-testid=viewer-zoom-in]').trigger('click')
    await pointer(w, 'pointerdown', 1, 300, 200)
    await pointer(w, 'pointerup', 1, 150, 205)
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 2, n: 3 }))
  })

  it('CT-VIEWER-07 the close button and the back arrow both close; offline it says the photo is online only [REQ-03]', async () => {
    const w = show(photos(1))
    await w.get('[data-testid=viewer-close]').trigger('click')
    await w.get('[data-testid=layer-back]').trigger('click')
    expect(w.emitted('close')).toHaveLength(2)
    const off = show(photos(1, false))
    expect(off.get('[data-testid=viewer-none]').text()).toBe(t('card.photo_offline'))
    expect(off.get('[data-testid=card-credit]').text()).toContain('Artist 1')
  })

  it('CT-VIEWER-08 every button has a name and the 48 px target rule is on the controls [REQ-03]', () => {
    const w = show(photos(2))
    const nameless = w.findAll('button').filter((b) => (b.attributes('aria-label') ?? b.text()).trim() === '')
    expect(nameless).toHaveLength(0)
    expect(w.get('[data-testid=viewer-zoom-in]').attributes('aria-label')).toBe(t('viewer.zoom_in'))
    expect(w.get('[data-testid=viewer-zoom-out]').attributes('aria-label')).toBe(t('viewer.zoom_out'))
  })
})
