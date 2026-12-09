// The slot with the advertising network's banner (decision I-38). The banner itself is drawn by the phone, not the
// page: these tests hold what the slot tells the network (through the fake) and what the slot shows meanwhile.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { Ad } from '@rocks/core/ads'
import { SERVICES_KEY } from '~/composables/useServices'
import { FakeAdNetwork } from '~/lib/adapters/adNetwork/fake'
import { testConfig } from '~/lib/adapters/fakes'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useAdNetworkStore } from '~/stores/adNetwork'
import { useUiStore } from '~/stores/ui'
import AdSlot from './AdSlot.vue'

const DATA = 'https://data.example.org/data/'
const NOON = Date.UTC(2026, 11, 9, 12)
const tea: Ad = { id: 'tea-room', advertiser: 'The Old Quarry Tea Room', title: 'Cake and a view of the quarry', url: 'https://tearoom.example.org/' }

// happy-dom lays nothing out: give every element the size of a phone's slot, so the slot is "on the screen".
const realRect = HTMLElement.prototype.getBoundingClientRect
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 750, width: 360, height: 50, right: 360, bottom: 800, x: 0, y: 750, toJSON: () => ({}) } as DOMRect
  }
})
let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  HTMLElement.prototype.getBoundingClientRect = realRect
})

const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve()
  await nextTick()
}

async function slot(o: { net?: FakeAdNetwork; ready?: boolean; ads?: Ad[] } = {}): Promise<{ w: VueWrapper; app: TestApp; net: FakeAdNetwork }> {
  const net = o.net ?? new FakeAdNetwork()
  const app = makeTestApp({ adNetwork: net, config: testConfig({ dataUrl: DATA }) })
  app.fakes.clock.advance(NOON)
  if (o.ads) app.fakes.ads.publish(o.ads)
  const w = mount(AdSlot, {
    props: { networkReady: o.ready ?? true },
    global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
    attachTo: document.body,
  })
  wrappers.push(w)
  await flush()
  return { w, app, net }
}
const fill = (w: VueWrapper): string | undefined => w.get('[data-testid=ad-slot]').attributes('data-fill')

describe('AdSlot with the advertising network (decision I-38)', () => {
  it('CT-ADNET-01 before the Welcome sheet and the offer of alerts are done with, nothing is asked of the network [REQ-18]', async () => {
    const { net, w } = await slot({ ready: false, ads: [tea] })
    expect(net.calls).toEqual([])
    expect(fill(w)).toBe('ad')
    await w.setProps({ networkReady: true })
    await flush()
    expect(net.calls).toEqual(['requestConsentInfo', 'initialize', 'adaptiveHeight', 'showBanner'])
  })

  it('CT-ADNET-02 an advert came: the slot shows nothing of its own under the banner, no link, nothing focusable, still labelled [REQ-18]', async () => {
    const { net, w } = await slot({ ads: [tea] })
    expect(fill(w)).toBe('ad')
    net.load()
    await flush()
    expect(fill(w)).toBe('network')
    expect(w.find('[data-testid=ad-slot-network]').exists()).toBe(true)
    expect(w.find('a').exists()).toBe(false)
    expect(w.findAll('[tabindex]')).toHaveLength(0)
    expect(w.get('[data-testid=ad-slot]').attributes('aria-label')).toBe('Advertisement')
  })

  it('CT-ADNET-03 a sheet, a layer or a dialog opens: the banner is hidden and the slot shows the owner\'s advertisement; closed, it comes back [REQ-18]', async () => {
    const { net, w } = await slot({ ads: [tea] })
    net.load()
    await flush()
    const ui = useUiStore()
    for (const open of [() => ui.openLayer('placeCard'), () => ui.openLayer('settings'), () => void ui.confirm({ title: 'Discard?', confirmLabel: 'Discard', cancelLabel: 'Keep' })]) {
      open()
      await flush()
      expect(net.banner).toBe('hidden')
      expect(fill(w)).toBe('ad')
      ui.closeAll()
      await flush()
      expect(net.banner).toBe('shown')
      expect(fill(w)).toBe('network')
    }
  })

  it('CT-ADNET-04 a text field takes the focus (the keyboard): the banner is hidden until it leaves [REQ-18]', async () => {
    const { net, w } = await slot()
    net.load()
    await flush()
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await flush()
    expect(net.banner).toBe('hidden')
    expect(fill(w)).toBe('placeholder')
    input.blur()
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await flush()
    expect(net.banner).toBe('shown')
    input.remove()
  })

  it('CT-ADNET-05 a failed load: the owner\'s advertisement or the placeholder at once, at the same place [REQ-18]', async () => {
    const { net, w } = await slot({ ads: [tea] })
    net.load()
    await flush()
    net.fail()
    await flush()
    expect(fill(w)).toBe('ad')
    expect(w.find('[data-testid=ad-slot-link]').exists()).toBe(true)
  })

  it('CT-ADNET-06 offline: the banner is hidden and the slot shows the placeholder [REQ-18]', async () => {
    const { net, w, app } = await slot({ ads: [tea] })
    net.load()
    await flush()
    app.fakes.network.set({ online: false, type: 'none' })
    await flush()
    expect(net.banner).toBe('hidden')
    expect(fill(w)).toBe('placeholder')
  })

  it('CT-ADNET-07 the slot goes (a screen without it): the banner is hidden with it [REQ-18]', async () => {
    const { net, w } = await slot()
    net.load()
    await flush()
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    await flush()
    expect(net.banner).toBe('hidden')
  })

  it('CT-ADNET-08 something else over the slot (looked for along it): the banner is hidden [REQ-18]', async () => {
    const { net } = await slot()
    net.load()
    await flush()
    const over = document.createElement('div')
    const real = document.elementFromPoint
    document.elementFromPoint = () => over
    window.dispatchEvent(new Event('resize'))
    await flush()
    expect(net.banner).toBe('hidden')
    document.elementFromPoint = real
  })

  it('CT-ADNET-10 on an iPhone, a sheet opening while the advert is on its way: the banner is taken away, not hidden, and asked for again when it closes [REQ-18][REQ-20]', async () => {
    const { net, w } = await slot({ net: new FakeAdNetwork(null, 'ios'), ads: [tea] })
    expect(net.banner).toBe('loading')
    expect(fill(w)).toBe('ad')
    const ui = useUiStore()
    ui.openLayer('placeCard')
    await flush()
    expect(net.count('hideBanner')).toBe(0)
    expect(net.banner).toBe('none')
    net.load()
    await flush()
    expect(net.banner).toBe('none')
    expect(fill(w)).toBe('ad')
    ui.closeAll()
    await flush()
    expect(net.count('showBanner')).toBe(2)
    net.load()
    await flush()
    expect(fill(w)).toBe('network')
  })

  it('CT-ADNET-11 on an iPad, the slot\'s whole width is the banner\'s, and sharing the screen (a narrower window) asks for one of the new width [REQ-18][REQ-20]', async () => {
    let wide = 1024
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { left: 0, top: 700, width: wide, height: 90, right: wide, bottom: 790, x: 0, y: 700, toJSON: () => ({}) } as DOMRect
    }
    const net = new FakeAdNetwork(null, 'ios')
    net.adaptive = 90
    const { w } = await slot({ net })
    expect(net.widths).toEqual([1024])
    expect(useAdNetworkStore().slotHeight).toBe(90)
    net.load()
    await flush()
    expect(fill(w)).toBe('network')
    wide = 678
    window.dispatchEvent(new Event('resize'))
    await flush()
    expect(net.widths).toEqual([1024, 678])
    expect(net.calls.slice(-3)).toEqual(['removeBanner', 'adaptiveHeight', 'showBanner'])
  })

  it('CT-ADNET-09 the network absent: the slot is exactly as before, nothing is asked and the height stays 50 px [REQ-18]', async () => {
    const { net, w } = await slot({ net: new FakeAdNetwork('no_kit'), ads: [tea] })
    expect(net.calls).toEqual([])
    expect(fill(w)).toBe('ad')
    expect(useAdNetworkStore().slotHeight).toBe(50)
  })
})
