import { describe, expect, it } from 'vitest'
import { bannerHold, slotCovered, takesText } from './cover'
import type { BannerMoment } from './cover'

const CLEAR: BannerMoment = { slotShown: true, firstStartDone: true, layersOpen: 0, typing: false, covered: false, online: true, visible: true }

describe('when the network banner may be on the screen (decision I-38)', () => {
  it('AU-ADCOVER-01 the slot shown, first start done, online, nothing over it: the banner may be there [REQ-18]', () => {
    expect(bannerHold(CLEAR)).toBeNull()
  })

  it('AU-ADCOVER-02 each kind of cover holds it off: a sheet, a layer, the menu or a dialog (any layer), the keyboard, anything else over the slot [REQ-18]', () => {
    expect(bannerHold({ ...CLEAR, layersOpen: 1 })).toBe('layer')
    expect(bannerHold({ ...CLEAR, layersOpen: 3 })).toBe('layer')
    expect(bannerHold({ ...CLEAR, typing: true })).toBe('keyboard')
    expect(bannerHold({ ...CLEAR, covered: true })).toBe('covered')
  })

  it('AU-ADCOVER-03 a screen without the slot, the app off the screen, offline, and before the Welcome sheet and the offer of alerts are done with: no banner [REQ-18]', () => {
    expect(bannerHold({ ...CLEAR, slotShown: false })).toBe('no_slot')
    expect(bannerHold({ ...CLEAR, visible: false })).toBe('hidden')
    expect(bannerHold({ ...CLEAR, online: false })).toBe('offline')
    expect(bannerHold({ ...CLEAR, firstStartDone: false })).toBe('first_start')
    // no slot wins over everything else
    expect(bannerHold({ ...CLEAR, slotShown: false, firstStartDone: false, layersOpen: 2 })).toBe('no_slot')
  })

  it('AU-ADCOVER-04 a field that takes typed text means the keyboard; buttons, boxes and the page itself do not [REQ-18]', () => {
    const el = (html: string): Element => {
      const d = document.createElement('div')
      d.innerHTML = html
      return d.firstElementChild as Element
    }
    expect(takesText(el('<input>'))).toBe(true)
    expect(takesText(el('<input type="search">'))).toBe(true)
    expect(takesText(el('<textarea></textarea>'))).toBe(true)
    expect(takesText(el('<input type="checkbox">'))).toBe(false)
    expect(takesText(el('<button>x</button>'))).toBe(false)
    expect(takesText(null)).toBe(false)
  })

  it('AU-ADCOVER-05 the slot is covered when anything but itself is on top at a point along it; not laid out counts as covered [REQ-18]', () => {
    const slot = document.createElement('aside')
    const inner = document.createElement('span')
    slot.appendChild(inner)
    const other = document.createElement('div')
    slot.getBoundingClientRect = () => ({ left: 0, top: 600, width: 400, height: 50, right: 400, bottom: 650, x: 0, y: 600, toJSON: () => ({}) }) as DOMRect
    expect(slotCovered(slot, () => inner)).toBe(false)
    expect(slotCovered(slot, () => slot)).toBe(false)
    expect(slotCovered(slot, (x) => (x > 300 ? other : slot))).toBe(true)
    expect(slotCovered(slot, () => null)).toBe(false)
    slot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
    expect(slotCovered(slot, () => slot)).toBe(true)
  })
})
