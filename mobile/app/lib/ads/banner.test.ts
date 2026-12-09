import { describe, expect, it } from 'vitest'
import type { AdConsentInfo } from '@rocks/core/ports'
import { FakeClock } from '../adapters/clock/fake'
import { FakeLog } from '../adapters/log/fake'
import { CONSENT_GIVEN, CONSENT_NOT_REQUIRED, FakeAdNetwork } from '../adapters/adNetwork/fake'
import { AdBanner, CALL_LIMIT_MS, RETRY_MS, SLOT_MAX_PX, SLOT_MIN_PX, bannerSlotHeight } from './banner'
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

  it('AU-ADNET-02 the choice already given on an earlier start: consent information, then the kit is started, then the slot\'s height, then the banner; no form [REQ-18]', async () => {
    const { net, banner, last } = make()
    await banner.want(true, 360)
    expect(net.calls).toEqual(['requestConsentInfo', 'initialize', 'adaptiveHeight', 'showBanner'])
    expect(last().consent).toBe('allowed')
    expect(last().choicesOffered).toBe(false)
  })

  it('AU-ADNET-23 Google says no choice is needed (no consent message reaches the app; the app is offered only where the law asks for consent): no form, the kit is never started, no advert asked for, however often the slot shows [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = CONSENT_NOT_REQUIRED
    const { banner, last, wait } = make({ net, kept: 64 })
    await banner.want(true, 360)
    await banner.want(false, 360)
    await banner.want(true, 360)
    await wait(RETRY_MS * 3)
    expect(net.calls).toEqual(['requestConsentInfo'])
    expect(last().consent).toBe('refused')
    expect(last().slotHeight).toBe(SLOT_MIN_PX)
  })

  it('AU-ADNET-24 "Advertising choices" left so that Google says no choice is needed: the banner is taken away and none is asked for [REQ-18]', async () => {
    const net = new FakeAdNetwork()
    net.consentInfo = { ...CONSENT_GIVEN, privacyOptionsRequired: true }
    const { banner, last } = make({ net })
    await banner.want(true, 360)
    net.load()
    expect(last().shown).toBe(true)
    net.choicesAnswer = { ...CONSENT_NOT_REQUIRED, privacyOptionsRequired: true }
    await banner.showChoices()
    await flush()
    expect(net.calls.slice(-3)).toEqual(['showPrivacyOptionsForm', 'requestConsentInfo', 'removeBanner'])
    expect(last().consent).toBe('refused')
    expect(net.banner).toBe('none')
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
    net.consentInfo = { ...CONSENT_GIVEN, privacyOptionsRequired: true }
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

describe('calls on the banner that never answer (decision I-38)', () => {
  it('AU-ADNET-22 a hide or a remove with no answer counts as failed after the limit, so the calls that follow still go out [REQ-18]', async () => {
    const net = new FakeAdNetwork().hangNext('hideBanner')
    const { banner, wait, log } = make({ net })
    await banner.want(true, 360)
    net.load()
    void banner.want(false, 360)
    await flush()
    void banner.want(true, 360)
    await wait(CALL_LIMIT_MS - 1)
    expect(net.count('resumeBanner')).toBe(0)
    await wait(1)
    expect(net.calls.at(-1)).toBe('resumeBanner')
    expect(log.entries().some((e) => e.tag === 'ads' && e.msg === 'the banner could not be hidden')).toBe(true)
  })
})

// The iPhone and iPad kit behaves as the plugin's iOS code does (FakeAdNetwork with platform 'ios'): the banner goes up
// only when its advert arrives. An iPhone's slot is a phone's width; an iPad's full-screen window is wide, and one
// sharing the screen narrower.
const DEVICES = [
  { device: 'an iPhone', width: 390, turned: 844 },
  { device: 'an iPad', width: 1024, turned: 1366 },
] as const
const ios = (): FakeAdNetwork => new FakeAdNetwork(null, 'ios')

describe.each(DEVICES)('the banner on $device (decision I-38)', ({ device, width, turned }) => {
  it(`AU-ADNET-IOS-01 ${device}: consent first in Google's order, the kit started, the adaptive height for the slot's own width, then the banner; nothing on the screen until the advert arrives [REQ-18][REQ-20]`, async () => {
    const net = ios()
    net.consentInfo = REQUIRED
    const { banner, last } = make({ net })
    await banner.want(false, width)
    expect(net.calls).toEqual([])
    await banner.want(true, width)
    expect(net.calls).toEqual(['requestConsentInfo', 'showConsentForm', 'initialize', 'adaptiveHeight', 'showBanner'])
    expect(net.widths).toEqual([width])
    expect(net.banner).toBe('loading')
    expect(last().shown).toBe(false)
    net.load()
    expect(net.banner).toBe('shown')
    expect(last().shown).toBe(true)
    expect(last().choicesOffered).toBe(true)
  })

  it(`AU-ADNET-IOS-02 ${device}: the slot covered while the advert is still on its way: the banner is taken away, never hidden, so the advert cannot go up over the cover; uncovered, a new one is asked for [REQ-18][REQ-20]`, async () => {
    const net = ios()
    const { banner, last } = make({ net })
    await banner.want(true, width)
    await banner.want(false, width)
    expect(net.count('hideBanner')).toBe(0)
    expect(net.calls.at(-1)).toBe('removeBanner')
    expect(net.banner).toBe('none')
    // the advert that was on its way arrives: the kit no longer has the banner, nothing goes up
    net.load()
    await flush()
    expect(net.banner).toBe('none')
    expect(last().shown).toBe(false)
    await banner.want(true, width)
    expect(net.count('showBanner')).toBe(2)
    expect(net.count('resumeBanner')).toBe(0)
  })

  it(`AU-ADNET-IOS-03 ${device}: an advert on the screen is hidden under a cover and put back after; one refreshed while hidden stays hidden [REQ-18][REQ-20]`, async () => {
    const net = ios()
    const { banner, last } = make({ net })
    await banner.want(true, width)
    net.load()
    await banner.want(false, width)
    expect(net.calls.at(-1)).toBe('hideBanner')
    expect(net.banner).toBe('hidden')
    net.load()
    await flush()
    expect(net.banner).toBe('hidden')
    expect(last().shown).toBe(false)
    await banner.want(true, width)
    expect(net.calls.at(-1)).toBe('resumeBanner')
    expect(net.banner).toBe('shown')
    expect(net.count('showBanner')).toBe(1)
  })

  it(`AU-ADNET-IOS-04 ${device}: a failed load: the kit's kept view is removed at once, the slot falls back, and the banner is asked for again a minute later [REQ-18][REQ-20]`, async () => {
    const net = ios()
    const { banner, last, wait } = make({ net })
    await banner.want(true, width)
    net.fail('0 No ad to show.')
    expect(net.kept).toBe(true)
    await flush()
    expect(net.calls.at(-1)).toBe('removeBanner')
    expect(net.kept).toBe(false)
    expect(last().shown).toBe(false)
    await wait(RETRY_MS)
    expect(net.count('showBanner')).toBe(2)
    net.load()
    expect(last().shown).toBe(true)
  })

  it(`AU-ADNET-IOS-05 ${device}: a refused resume (the kit has no view on the screen, only a loading one) removes the banner, so nothing is left loading, and asks again a minute later [REQ-18][REQ-20]`, async () => {
    const net = ios()
    const { banner, wait } = make({ net })
    await banner.want(true, width)
    net.load()
    await banner.want(false, width)
    // the kit lost the hidden view and is loading another (as after a refresh)
    net.banner = 'loading'
    await banner.want(true, width)
    expect(net.calls.slice(-2)).toEqual(['resumeBanner', 'removeBanner'])
    expect(net.banner).toBe('none')
    await wait(RETRY_MS)
    expect(net.calls.at(-1)).toBe('showBanner')
  })

  it(`AU-ADNET-IOS-06 ${device}: a show or a resume that never answers (no root view) counts as failed after ${CALL_LIMIT_MS / 1000} s: the banner is removed, the calls behind it go out, and it is asked for again a minute later [REQ-18][REQ-20]`, async () => {
    const net = ios().hangNext('showBanner')
    const { banner, last, wait } = make({ net })
    void banner.want(true, width)
    await flush()
    expect(net.calls.at(-1)).toBe('showBanner')
    await wait(CALL_LIMIT_MS)
    expect(net.calls.at(-1)).toBe('removeBanner')
    expect(last().shown).toBe(false)
    await wait(RETRY_MS)
    expect(net.count('showBanner')).toBe(2)
    net.load()
    await banner.want(false, width)
    net.hangNext('resumeBanner')
    void banner.want(true, width)
    await flush()
    expect(net.calls.at(-1)).toBe('resumeBanner')
    await wait(CALL_LIMIT_MS)
    expect(net.calls.at(-1)).toBe('removeBanner')
    expect(last().shown).toBe(false)
  })

  it(`AU-ADNET-IOS-07 ${device}: a turn takes the banner away and asks for one of the new width; turned while covered, the new one waits for the slot to be uncovered [REQ-18][REQ-20]`, async () => {
    const net = ios()
    const { banner, wait } = make({ net })
    await banner.want(true, width)
    net.load()
    await banner.want(true, turned)
    await flush()
    expect(net.calls.slice(-3)).toEqual(['removeBanner', 'adaptiveHeight', 'showBanner'])
    expect(net.widths).toEqual([width, turned])
    await banner.want(false, width)
    await flush()
    expect(net.calls.at(-1)).toBe('removeBanner')
    await wait(RETRY_MS)
    expect(net.count('showBanner')).toBe(2)
    await banner.want(true, width)
    await flush()
    expect(net.calls.at(-1)).toBe('showBanner')
    expect(net.widths).toEqual([width, turned, width])
  })
})

describe('the banner on an iPad\'s wide window (decision I-38)', () => {
  it('AU-ADNET-IOS-08 the slot spans the window: the banner is asked for at the whole width, and its height (up to 90 px) is the slot\'s, so nothing above is covered [REQ-18][REQ-20]', async () => {
    const net = ios()
    net.adaptive = 90
    const { banner, last } = make({ net })
    await banner.want(true, 1366)
    expect(net.widths).toEqual([1366])
    expect(last().slotHeight).toBe(90)
    net.size(1366, 90)
    expect(last().slotHeight).toBe(90)
    net.size(1366, 120)
    expect(last().slotHeight).toBe(SLOT_MAX_PX)
  })

  it('AU-ADNET-IOS-09 sharing the screen (the window made narrower, then full again): each new width takes the banner away and asks for one of that width [REQ-18][REQ-20]', async () => {
    const net = ios()
    const { banner } = make({ net })
    await banner.want(true, 1024)
    net.load()
    await banner.want(true, 678)
    await flush()
    net.load()
    await banner.want(true, 1024)
    await flush()
    expect(net.widths).toEqual([1024, 678, 1024])
    expect(net.count('removeBanner')).toBe(2)
    expect(net.count('showBanner')).toBe(3)
    expect(net.banner).toBe('loading')
  })
})
