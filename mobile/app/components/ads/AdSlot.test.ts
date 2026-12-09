import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { t } from '@rocks/core/text'
import type { Ad } from '@rocks/core/ads'
import { SERVICES_KEY } from '~/composables/useServices'
import { testConfig } from '~/lib/adapters/fakes'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import AdSlot from './AdSlot.vue'

const DATA = 'https://data.example.org/data/'
const NOON = Date.UTC(2026, 11, 9, 12)
const walks: Ad = {
  id: 'stone-walks',
  advertiser: 'Dale Stone Walks',
  title: 'Guided walks to the dry-stone sculptures',
  text: 'Small groups, every Saturday from April.',
  url: 'https://walks.example.org/sculpture-trail?from=app',
  image: 'ads/stone-walks.png',
}
const tea: Ad = { id: 'tea-room', advertiser: 'The Old Quarry Tea Room', title: 'Cake and a view of the quarry', url: 'https://tearoom.example.org/' }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await nextTick()
}

async function slot(o: { ads?: Ad[] | null; online?: boolean; dataUrl?: string } = {}): Promise<{ w: VueWrapper; app: TestApp }> {
  const app = makeTestApp({ config: testConfig({ dataUrl: o.dataUrl ?? DATA }) })
  app.fakes.clock.advance(NOON)
  if (o.ads) app.fakes.ads.publish(o.ads)
  if (o.online === false) app.fakes.network.set({ online: false, type: 'none' })
  const w = mount(AdSlot, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } }, attachTo: document.body })
  wrappers.push(w)
  await flush()
  return { w, app }
}

describe('AdSlot', () => {
  it('CT-ADS-01 an advertisement is one link named for it, with the label, the advertiser, the title, the text and the picture [REQ-18]', async () => {
    const { w } = await slot({ ads: [walks] })
    const links = w.findAll('a')
    expect(links).toHaveLength(1)
    const a = w.get('[data-testid=ad-slot-link]')
    expect(a.attributes('aria-label')).toBe(t('ad.link_label', { advertiser: walks.advertiser, title: walks.title }))
    expect(a.attributes('aria-label')).toBe('Advertisement from Dale Stone Walks: Guided walks to the dry-stone sculptures. Opens in your browser.')
    expect(w.get('[data-testid=ad-slot-label]').text()).toBe('Advertisement · Dale Stone Walks')
    expect(w.get('[data-testid=ad-slot-title]').text()).toBe(walks.title)
    expect(w.get('[data-testid=ad-slot-text]').text()).toBe(walks.text)
    const img = w.get('[data-testid=ad-slot-picture]')
    expect(img.attributes('src')).toBe(`${DATA}ads/stone-walks.png`)
    expect(img.attributes('alt')).toBe('')
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('ad')
    expect(w.get('[data-testid=ad-slot]').attributes('aria-label')).toBe('Advertisement')
  })

  it('CT-ADS-02 a tap hands exactly the list\'s address to the links port, nothing added [REQ-18]', async () => {
    const { w, app } = await slot({ ads: [walks] })
    await w.get('[data-testid=ad-slot-link]').trigger('click')
    await flush()
    expect(app.fakes.links.opened).toEqual(['https://walks.example.org/sculpture-trail?from=app'])
  })

  it('CT-ADS-03 without a text or a picture, only the label and the title show [REQ-18]', async () => {
    const { w } = await slot({ ads: [tea] })
    expect(w.find('[data-testid=ad-slot-text]').exists()).toBe(false)
    expect(w.find('[data-testid=ad-slot-picture]').exists()).toBe(false)
    expect(w.get('[data-testid=ad-slot-title]').text()).toBe(tea.title)
  })

  it('CT-ADS-04 a picture that fails to load is left out, and the advertisement stays [REQ-18]', async () => {
    const { w } = await slot({ ads: [walks] })
    await w.get('[data-testid=ad-slot-picture]').trigger('error')
    expect(w.find('[data-testid=ad-slot-picture]').exists()).toBe(false)
    expect(w.find('[data-testid=ad-slot-link]').exists()).toBe(true)
  })

  it('CT-ADS-05 the placeholder: the label and one quiet line, not a link and nothing focusable [REQ-18]', async () => {
    const { w } = await slot({ ads: null })
    expect(w.find('a').exists()).toBe(false)
    expect(w.findAll('button')).toHaveLength(0)
    expect(w.findAll('[tabindex]')).toHaveLength(0)
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('placeholder')
    expect(w.get('[data-testid=ad-slot-placeholder]').text()).toBe(`${t('ad.label')}${t('ad.placeholder')}`)
    await w.get('[data-testid=ad-slot]').trigger('click')
  })

  it('CT-ADS-06 offline, the placeholder shows even with a list; back online, the advertisement [REQ-18]', async () => {
    const { w, app } = await slot({ ads: [tea], online: false })
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('placeholder')
    app.fakes.network.set({ online: true, type: 'wifi' })
    await flush()
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('ad')
    app.fakes.network.set({ online: false, type: 'none' })
    await flush()
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('placeholder')
    expect(app.fakes.links.opened).toEqual([])
  })

  it('CT-ADS-07 long words are kept on one line each and cut, never wrapped; the whole words are in the name [REQ-18]', async () => {
    const long: Ad = { id: 'long', advertiser: 'A'.repeat(40), title: 'W'.repeat(60), text: 'x'.repeat(90), url: 'https://long.example.org/' }
    const { w } = await slot({ ads: [long] })
    expect(w.get('[data-testid=ad-slot-title]').text()).toBe('W'.repeat(60))
    expect(w.get('[data-testid=ad-slot-link]').attributes('aria-label')).toContain('W'.repeat(60))
    // the styles that keep each line to one: checked on the elements the browser lays out
    const label = w.get('[data-testid=ad-slot-label]').element as HTMLElement
    const line = (w.get('[data-testid=ad-slot-title]').element.parentElement as HTMLElement)
    expect(label.className).toContain('ad-label')
    expect(line.className).toContain('ad-line')
  })

  it('CT-ADS-08 with no data address the placeholder shows, whatever the port holds [REQ-18]', async () => {
    const { w } = await slot({ ads: [tea], dataUrl: '' })
    expect(w.get('[data-testid=ad-slot]').attributes('data-fill')).toBe('placeholder')
  })
})
