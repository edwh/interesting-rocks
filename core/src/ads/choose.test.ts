import { describe, expect, it } from 'vitest'
import { ROTATE_MS, adsForDay, chooseAd, chooseFill, listSource, networkSource, sameFill } from './choose'
import type { SlotSource } from './choose'
import { PLACEHOLDER } from './types'
import type { Ad } from './types'

const ad = (id: string, over: Partial<Ad> = {}): Ad => ({ id, advertiser: 'A', title: `Title ${id}`, url: `https://${id}.example.org/`, ...over })
// 9 December 2026, 12:00 UTC, a whole number of turns
const NOON = Date.UTC(2026, 11, 9, 12, 0, 0)

describe('choosing what the slot shows', () => {
  it('CU-ADS-10 only advertisements whose days include today take part; both ends are inclusive [REQ-18]', () => {
    const ads = [ad('always'), ad('from', { from: '2026-12-09' }), ad('until', { until: '2026-12-09' }), ad('later', { from: '2026-12-10' }), ad('over', { until: '2026-12-08' })]
    expect(adsForDay(ads, '2026-12-09').map((a) => a.id)).toEqual(['always', 'from', 'until'])
    expect(adsForDay(ads, '2026-12-10').map((a) => a.id)).toEqual(['always', 'from', 'later'])
  })

  it('CU-ADS-11 today is the local day of the injected clock, not the UTC day [REQ-18]', () => {
    const ads = [ad('tomorrow', { from: '2026-12-10' })]
    const lateEvening = Date.UTC(2026, 11, 9, 23, 30)
    expect(chooseAd(ads, lateEvening, 0)).toBeNull()
    // an hour east of UTC it is already the 10th
    expect(chooseAd(ads, lateEvening, 60)?.id).toBe('tomorrow')
  })

  it('CU-ADS-12 each advertisement for today has an equal turn of ROTATE_MS, in the order of the list [REQ-18]', () => {
    const ads = [ad('a'), ad('b'), ad('c')]
    const seen: Record<string, number> = { a: 0, b: 0, c: 0 }
    const order: string[] = []
    for (let i = 0; i < 300; i++) {
      const id = (chooseAd(ads, NOON + i * ROTATE_MS, 0) as Ad).id
      seen[id] = (seen[id] ?? 0) + 1
      if (i < 4) order.push(id)
    }
    expect(seen).toEqual({ a: 100, b: 100, c: 100 })
    expect(new Set(order.slice(0, 3)).size).toBe(3)
    expect(order[3]).toBe(order[0])
    // within one turn nothing changes
    expect(chooseAd(ads, NOON, 0)).toBe(chooseAd(ads, NOON + ROTATE_MS - 1, 0))
    expect(ROTATE_MS).toBe(60_000)
  })

  it('CU-ADS-13 nothing for today, no list or no connection: the placeholder [REQ-18]', () => {
    expect(chooseAd([], NOON, 0)).toBeNull()
    expect(chooseFill({ online: true, list: null, nowMs: NOON, offsetMinutes: 0 })).toEqual(PLACEHOLDER)
    expect(chooseFill({ online: true, list: [], nowMs: NOON, offsetMinutes: 0 })).toEqual(PLACEHOLDER)
    expect(chooseFill({ online: true, list: [ad('old', { until: '2026-01-01' })], nowMs: NOON, offsetMinutes: 0 })).toEqual(PLACEHOLDER)
    expect(chooseFill({ online: false, list: [ad('a')], nowMs: NOON, offsetMinutes: 0 })).toEqual(PLACEHOLDER)
    expect(chooseFill({ online: true, list: [ad('a')], nowMs: NOON, offsetMinutes: 0 })).toEqual({ kind: 'ad', source: 'list', ad: ad('a') })
  })

  it('CU-ADS-14 the choice is a function of the list and the clock only: the same moment gives the same answer [REQ-18]', () => {
    // The input has no room for the person, their position or the place they look at; the same input, the same answer.
    const ads = [ad('a'), ad('b')]
    const input = { online: true, list: ads, nowMs: NOON + 5 * ROTATE_MS, offsetMinutes: 0 }
    expect(chooseFill(input)).toEqual(chooseFill({ ...input }))
    expect(Object.keys(input).sort()).toEqual(['list', 'nowMs', 'offsetMinutes', 'online'])
  })

  it('CU-ADS-15 sources are asked in order and the first that offers something fills the slot [REQ-18]', () => {
    const banner: SlotSource = () => ({ kind: 'placeholder' })
    const nothing: SlotSource = () => null
    const input = { online: true, list: [ad('a')], nowMs: NOON, offsetMinutes: 0 }
    expect(chooseFill(input, [nothing, listSource])).toEqual({ kind: 'ad', source: 'list', ad: ad('a') })
    expect(chooseFill(input, [banner, listSource])).toEqual(PLACEHOLDER)
    expect(chooseFill(input, [])).toEqual(PLACEHOLDER)
  })

  it('CU-ADS-16 sameFill tells a change of advertisement from none [REQ-18]', () => {
    const a = { kind: 'ad', source: 'list', ad: ad('a') } as const
    expect(sameFill(a, { kind: 'ad', source: 'list', ad: ad('a') })).toBe(true)
    expect(sameFill(a, { kind: 'ad', source: 'list', ad: ad('b') })).toBe(false)
    expect(sameFill(a, PLACEHOLDER)).toBe(false)
    expect(sameFill(PLACEHOLDER, { kind: 'placeholder' })).toBe(true)
  })

  it('CU-ADS-17 the network banner on the screen goes before the owner\'s list; not shown, the list or the placeholder as before; offline, the placeholder [REQ-18]', () => {
    const input = { online: true, list: [ad('a')], nowMs: NOON, offsetMinutes: 0 }
    expect(chooseFill({ ...input, networkShown: true })).toEqual({ kind: 'network' })
    expect(chooseFill({ ...input, list: null, networkShown: true })).toEqual({ kind: 'network' })
    expect(chooseFill({ ...input, networkShown: false })).toEqual({ kind: 'ad', source: 'list', ad: ad('a') })
    expect(chooseFill(input)).toEqual({ kind: 'ad', source: 'list', ad: ad('a') })
    expect(chooseFill({ ...input, list: null, networkShown: false })).toEqual(PLACEHOLDER)
    expect(chooseFill({ ...input, online: false, networkShown: true })).toEqual(PLACEHOLDER)
    expect(networkSource({ ...input, networkShown: true })).toEqual({ kind: 'network' })
    expect(sameFill({ kind: 'network' }, { kind: 'network' })).toBe(true)
    expect(sameFill({ kind: 'network' }, PLACEHOLDER)).toBe(false)
  })
})
