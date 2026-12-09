import { describe, expect, it } from 'vitest'
import type { AdConsentInfo } from '@rocks/core/ports'
import { FakeClock } from '../adapters/clock/fake'
import { FakeLog } from '../adapters/log/fake'
import { CONSENT_NOT_REQUIRED, FakeAdNetwork } from '../adapters/adNetwork/fake'
import { AdBanner, RETRY_MS, SLOT_MAX_PX, SLOT_MIN_PX, bannerSlotHeight } from './banner'
import type { AdBannerSnapshot } from './banner'

const REQUIRED: AdConsentInfo = { status: 'required', formAvailable: true, canRequestAds: false, privacyOptionsRequired: false }
const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

function make(o: { net?: FakeAdNetwork; kept?: number } = {}) {
  const net = o.net ?? new FakeAdNetwork()
  const clock = new FakeClock({ nowMs: 1_000_000 })
  const log = new FakeLog()
  const seen: AdBannerSnapshot[] = []
  const banner = new AdBanner({ port: net, clock, log, onChange: (s) => seen.push(s), keptSlotHeight: o.kept })
  const last = (): AdBannerSnapshot => banner.snapshot()
  /** Moves the clock on and lets the queued calls run. */
  const wait = async (ms: number): Promise<void> => {
    clock.advance(ms)
    await flush()
  }
  return { net, clock, log, banner, seen, last, wait }
}

describe('the consent order (decision I-38)', () => {
  it('AU-ADNET-01 nothing is asked of the kit until the banner is first wanted [REQ-18]', async () => {
    const { net, banner } = make()
    await banner.want(false, 360)
    await flush()
    expect(net.calls).toEqual([])
  })

  it('AU-ADNET-02 no choice needed: consent information, then the kit is started, then the slot\'s height, then the banner; no form [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    expect(net.calls).toEqual(['requestConsentInfo', 'initialize', 'adaptiveHeight', 'showBanner'])
    expect(last().consent).toBe('allowed')
    expect(last().choicesOffered).toBe(false)
  })

  it('AU-ADNET-03 a choice required and a form available: Google\'s form is shown before the kit is started; agreed, adverts follow and the choices are offered [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = REQUIRED
    const { banner, last, seen } = make({ net })
    await banner.want(true, 360)
    expect(net.calls).toEqual(['requestConsentInfo', 'showConsentForm', 'initialize', 'adaptiveHeight', 'showBanner'])
    expect(seen.some((s) => s.consent === 'form')).toBe(true)
    expect(last().consent).toBe('allowed')
    expect(last().choicesOffered).toBe(true)
  })

  it('AU-ADNET-04 a choice required but no form available: no form, the kit is never started, no advert asked for [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = { ...REQUIRED, formAvailable: false }
    const { banner, last } = make({ net })
    await banner.want(true, 360)
    expect(net.calls).toEqual(['requestConsentInfo'])
    expect(last().consent).toBe('refused')
  })

  it('AU-ADNET-05 the form answered so that no adverts may be asked for: the kit is never started this start, however often the slot shows [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = REQUIRED
    net.formAnswer = { status: 'obtained', formAvailable: true, canRequestAds: false, privacyOptionsRequired: true }
    const { banner, last, wait } = make({ net })
    await banner.want(true, 360)
    await banner.want(false, 360)
    await banner.want(true, 360)
    await wait(RETRY_MS * 3)
    expect(net.calls).toEqual(['requestConsentInfo', 'showConsentForm'])
    expect(last().consent).toBe('refused')
    expect(last().choicesOffered).toBe(true)
  })

  it('AU-ADNET-21 no adverts allowed: the slot goes back to its own 50 px, whatever height was kept [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = { ...REQUIRED, formAvailable: false }
    const { banner, last } = make({ net, kept: 64 })
    expect(last().slotHeight).toBe(64)
    await banner.want(true, 360)
    expect(last().slotHeight).toBe(SLOT_MIN_PX)
  })

  it('AU-ADNET-06 the consent kit gives no answer: nothing more is asked, and it is asked again a minute later, not sooner [REQ-18]', async () => {
    const net = new FakeAdNetwork().failNext('requestConsentInfo')
    const { banner, last, wait } = make({ net })
    await banner.want(true, 360)
    expect(net.calls).toEqual(['requestConsentInfo'])
    expect(last().consent).toBe('failed')
    await banner.want(false, 360)
    await banner.want(true, 360)
    await wait(RETRY_MS - 1)
    expect(net.count('requestConsentInfo')).toBe(1)
    await wait(1)
    expect(net.calls).toEqual(['requestConsentInfo', 'requestConsentInfo', 'initialize', 'adaptiveHeight', 'showBanner'])
  })

  it('AU-ADNET-07 the consent is asked once a start; the kit is started once [REQ-18]', async () => {
    const { net, banner } = make()
    await banner.want(true, 360)
    await banner.want(false, 360)
    await banner.want(true, 360)
    expect(net.count('requestConsentInfo')).toBe(1)
    expect(net.count('initialize')).toBe(1)
  })

  it('AU-ADNET-08 a start of the kit that fails is tried again a minute later [REQ-18]', async () => {
    const net = new FakeAdNetwork().failNext('initialize')
    const { banner, wait } = make({ net })
    await banner.want(true, 360)
    expect(net.count('showBanner')).toBe(0)
    await wait(RETRY_MS)
    expect(net.count('initialize')).toBe(2)
    expect(net.count('showBanner')).toBe(1)
  })

  it('AU-ADNET-09 "Advertising choices": Google\'s form, then the choice as it stands; withdrawn, the banner is taken away and none is asked for [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = { ...CONSENT_NOT_REQUIRED, privacyOptionsRequired: true }
    const { banner, last } = make({ net })
    await banner.want(true, 360)
    net.load()
    expect(last().choicesOffered).toBe(true)
    expect(last().shown).toBe(true)
    net.choicesAnswer = { status: 'obtained', formAvailable: true, canRequestAds: false, privacyOptionsRequired: true }
    await banner.showChoices()
    await flush()
    expect(net.calls.slice(-3)).toEqual(['showPrivacyOptionsForm', 'requestConsentInfo', 'removeBanner'])
    expect(last().consent).toBe('refused')
    expect(last().shown).toBe(false)
    expect(net.banner).toBe('none')
    // given again: the banner comes back
    net.choicesAnswer = { status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: true }
    await banner.showChoices()
    await flush()
    expect(net.calls.slice(-2)).toEqual(['adaptiveHeight', 'showBanner'])
  })
})

describe('the banner\'s life (decision I-38)', () => {
  it('AU-ADNET-10 the banner counts as shown only once an advert has come and while the slot wants it [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    expect(last().shown).toBe(false)
    net.load()
    expect(last().shown).toBe(true)
  })

  it('AU-ADNET-11 covered (any cover the page reports) it is hidden and kept; uncovered, the same banner is put back, not asked for again [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    net.load()
    await banner.want(false, 360)
    expect(net.calls.at(-1)).toBe('hideBanner')
    expect(net.banner).toBe('hidden')
    expect(last().shown).toBe(false)
    await banner.want(true, 360)
    expect(net.calls.at(-1)).toBe('resumeBanner')
    expect(net.count('showBanner')).toBe(1)
    expect(last().shown).toBe(true)
  })

  it('AU-ADNET-12 an advert that comes while the slot is covered stays hidden until the slot is uncovered [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    await banner.want(false, 360)
    net.load()
    await flush()
    expect(net.banner).toBe('hidden')
    expect(last().shown).toBe(false)
    await banner.want(true, 360)
    expect(net.banner).toBe('shown')
    expect(last().shown).toBe(true)
  })

  it('AU-ADNET-13 a failed load: the slot falls back at once, and the banner is asked for again a minute later while still wanted [REQ-18]', async () => {
    const { net, banner, last, wait, log } = make()
    await banner.want(true, 360)
    net.load()
    net.fail('3 No fill')
    expect(last().shown).toBe(false)
    expect(log.entries().some((e) => e.tag === 'ads' && /again in a minute/.test(e.msg))).toBe(true)
    await banner.want(false, 360)
    await banner.want(true, 360)
    expect(net.count('showBanner')).toBe(1)
    await wait(RETRY_MS)
    expect(net.count('showBanner')).toBe(2)
    net.load()
    expect(last().shown).toBe(true)
  })

  it('AU-ADNET-14 a failed load while the slot is gone is not retried until it is wanted again [REQ-18]', async () => {
    const { net, banner, wait } = make()
    await banner.want(true, 360)
    net.fail()
    await banner.want(false, 360)
    await wait(RETRY_MS * 2)
    expect(net.count('showBanner')).toBe(1)
    await banner.want(true, 360)
    expect(net.count('showBanner')).toBe(2)
  })

  it('AU-ADNET-15 a turn of the device (a new width): the banner is taken away and one of the new width asked for, shown only if wanted [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    net.load()
    net.adaptive = 50
    await banner.want(true, 780)
    await flush()
    expect(net.calls.slice(-3)).toEqual(['removeBanner', 'adaptiveHeight', 'showBanner'])
    expect(last().slotHeight).toBe(50)
    // turned while covered: taken away, and asked for only when the slot is uncovered
    await banner.want(false, 360)
    await flush()
    expect(net.calls.at(-1)).toBe('removeBanner')
    await banner.want(true, 360)
    await flush()
    expect(net.calls.at(-1)).toBe('showBanner')
  })

  it('AU-ADNET-16 a screen without the slot (it goes): the banner is hidden at once; disposing takes it away [REQ-18]', async () => {
    const { net, banner } = make()
    await banner.want(true, 360)
    net.load()
    await banner.want(false, 360)
    expect(net.banner).toBe('hidden')
    await banner.dispose()
    expect(net.banner).toBe('none')
    await banner.want(true, 360)
    expect(net.count('showBanner')).toBe(1)
  })

  it('AU-ADNET-17 the kit absent: nothing is ever asked, the snapshot says so, and the slot keeps its own height [REQ-18]', async () => {
    const net = new FakeAdNetwork('no_kit')
    const { banner, last } = make({ net, kept: 72 })
    await banner.want(true, 360)
    await banner.showChoices()
    await banner.want(true, 780)
    expect(net.calls).toEqual([])
    expect(last()).toEqual({ absent: true, consent: 'not_asked', shown: false, slotHeight: SLOT_MIN_PX, choicesOffered: false })
  })

  it('AU-ADNET-18 the slot\'s height: the adaptive height for its width before the banner is asked for, the banner\'s own size after, the kept height at start [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.adaptive = 62
    const { banner, last, seen } = make({ net, kept: 58 })
    expect(last().slotHeight).toBe(58)
    await banner.want(true, 411)
    const before = seen.findIndex((s) => s.slotHeight === 62)
    expect(before).toBeGreaterThanOrEqual(0)
    expect(net.calls.indexOf('adaptiveHeight')).toBeLessThan(net.calls.indexOf('showBanner'))
    net.size(411, 64)
    expect(last().slotHeight).toBe(64)
    net.size(0, 0)
    expect(last().slotHeight).toBe(64)
  })

  it('AU-ADNET-19 bannerSlotHeight: never below the slot\'s 50 px, never above 90, whole pixels [REQ-18]', () => {
    expect(bannerSlotHeight(null)).toBe(50)
    expect(bannerSlotHeight(32)).toBe(50)
    expect(bannerSlotHeight(50)).toBe(50)
    expect(bannerSlotHeight(56.4)).toBe(57)
    expect(bannerSlotHeight(120)).toBe(SLOT_MAX_PX)
    expect(bannerSlotHeight(Number.NaN)).toBe(50)
  })

  it('AU-ADNET-20 a banner that cannot be shown (the call fails) falls back and is tried again a minute later [REQ-18]', async () => {
    const net = new FakeAdNetwork().failNext('showBanner')
    const { banner, last, wait } = make({ net })
    await banner.want(true, 360)
    expect(last().shown).toBe(false)
    await wait(RETRY_MS)
    expect(net.count('showBanner')).toBe(2)
  })
})
