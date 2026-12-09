import { describe, expect, it } from 'vitest'
import { FakeLog } from '../adapters/log/fake'
import { FakePrefs } from '../adapters/prefs/fake'
import { OFFER_KEY, cardDue, decideOffer, loadOffer, saveOffer } from './offer'
import type { OfferMoment } from './offer'

// Decision I-27: when the first-start offer of nearby alerts is shown, and the one card that may follow it.

const moment = (o: Partial<OfferMoment> = {}): OfferMoment => ({
  record: 'new',
  exploringAvailable: true,
  mode: 'off',
  welcomeSeen: true,
  layers: 0,
  onMap: true,
  fromOutside: false,
  ...o,
})

describe('the first-start offer', () => {
  it('AU-OFFER-01 a new install: the offer waits for the Welcome sheet, then comes on the bare map [REQ-12]', () => {
    expect(decideOffer(moment({ welcomeSeen: false, layers: 1 }))).toBe('wait')
    expect(decideOffer(moment())).toBe('offer')
  })

  it('AU-OFFER-02 an install from before the offer (no record, the Welcome sheet long seen) meets it once; once answered it never comes again [REQ-12]', async () => {
    const prefs = new FakePrefs()
    const log = new FakeLog()
    expect(await loadOffer(prefs, log)).toBe('new')
    expect(decideOffer(moment({ record: await loadOffer(prefs, log) }))).toBe('offer')
    await saveOffer(prefs, 'not_now')
    expect(decideOffer(moment({ record: await loadOffer(prefs, log) }))).toBe('skip')
    await saveOffer(prefs, 'done')
    expect(decideOffer(moment({ record: await loadOffer(prefs, log) }))).toBe('skip')
  })

  it('AU-OFFER-03 never when a link or a notification opened the app, over another layer, or away from the map; the record stays for a later start [REQ-12]', () => {
    expect(decideOffer(moment({ fromOutside: true }))).toBe('skip')
    expect(decideOffer(moment({ layers: 1 }))).toBe('skip')
    expect(decideOffer(moment({ onMap: false }))).toBe('skip')
    // A first start opened by a link shows no Welcome sheet, so the offer keeps waiting.
    expect(decideOffer(moment({ welcomeSeen: false, fromOutside: true }))).toBe('wait')
  })

  it('AU-OFFER-04 not offered where the phone cannot explore, and settled for someone who already chose a mode [REQ-12]', () => {
    expect(decideOffer(moment({ exploringAvailable: false }))).toBe('skip')
    expect(decideOffer(moment({ mode: 'exploring' }))).toBe('settled')
    expect(decideOffer(moment({ mode: 'whileOpen' }))).toBe('settled')
  })

  it('AU-OFFER-05 after Not now the card is due at Locate, once, while alerts are still off [REQ-12]', () => {
    expect(cardDue({ record: 'not_now', exploringAvailable: true, mode: 'off' })).toBe(true)
    expect(cardDue({ record: 'new', exploringAvailable: true, mode: 'off' })).toBe(false)
    expect(cardDue({ record: 'done', exploringAvailable: true, mode: 'off' })).toBe(false)
    expect(cardDue({ record: 'not_now', exploringAvailable: true, mode: 'whileOpen' })).toBe(false)
    expect(cardDue({ record: 'not_now', exploringAvailable: false, mode: 'off' })).toBe(false)
  })

  it('AU-OFFER-06 a damaged record counts as answered, so nobody is asked twice [REQ-12]', async () => {
    const prefs = new FakePrefs()
    const log = new FakeLog()
    await prefs.set(OFFER_KEY, { nonsense: true })
    expect(await loadOffer(prefs, log)).toBe('done')
  })
})
