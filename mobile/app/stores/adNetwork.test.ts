import { describe, expect, it } from 'vitest'
import { FakeAdNetwork } from '~/lib/adapters/adNetwork/fake'
import { testConfig } from '~/lib/adapters/fakes'
import { makeTestApp } from '~/lib/storeTestkit'
import { AD_SLOT_HEIGHT_KEY, useAdNetworkStore } from './adNetwork'
import { useAdsStore } from './ads'

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

describe('the advertising network store (decision I-38)', () => {
  it('AU-ADNETSTORE-01 absent: nothing is asked or read, the slot keeps 50 px and offers no choices [REQ-18]', async () => {
    // (an iPhone build without adverts, as every iPhone build made without the iOS ids)
    const net = new FakeAdNetwork('no_kit', 'ios')
    const app = makeTestApp({ adNetwork: net })
    const s = useAdNetworkStore()
    await s.want(true, 390)
    await s.showChoices()
    expect(net.calls).toEqual([])
    expect(await app.fakes.prefs.get(AD_SLOT_HEIGHT_KEY, null)).toBeNull()
    expect(s.absent).toBe(true)
    expect(s.slotHeight).toBe(50)
    expect(s.choicesOffered).toBe(false)
  })

  it('AU-ADNETSTORE-02 the slot\'s height kept from the last start is used before anything is asked, and a new height is kept [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.adaptive = 64
    const app = makeTestApp({ adNetwork: net })
    await app.fakes.prefs.set(AD_SLOT_HEIGHT_KEY, 58)
    const s = useAdNetworkStore()
    await s.start()
    expect(s.slotHeight).toBe(58)
    await s.want(true, 411)
    await flush()
    expect(s.slotHeight).toBe(64)
    expect(await app.fakes.prefs.get(AD_SLOT_HEIGHT_KEY, null)).toBe(64)
  })

  it('AU-ADNETSTORE-03 the slot\'s fill is the network while its banner is on the screen, the owner\'s list otherwise [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    const app = makeTestApp({ adNetwork: net, config: testConfig({ dataUrl: 'https://data.example.org/data/' }) })
    app.fakes.clock.advance(Date.UTC(2026, 11, 9, 12))
    app.fakes.ads.publish([{ id: 'a', advertiser: 'A', title: 'T', url: 'https://a.example.org/' }])
    const ads = useAdsStore()
    await ads.start(null)
    const s = useAdNetworkStore()
    await s.want(true, 360)
    expect(ads.fill.kind).toBe('ad')
    net.load()
    expect(ads.fill.kind).toBe('network')
    await s.want(false, 360)
    expect(ads.fill.kind).toBe('ad')
    expect(s.choicesOffered).toBe(false)
    await s.stop()
    expect(net.banner).toBe('none')
  })
})
