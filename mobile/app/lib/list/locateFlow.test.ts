import { describe, expect, it } from 'vitest'
import type { PositionPermission } from '@rocks/core/ports'
import { LocateFlow } from './locateFlow'
import type { LocateDialogs, LocationLike } from './locateFlow'
import type { LocateInput } from './locate'

class FakeLocation implements LocationLike {
  calls: string[] = []
  constructor(public input: LocateInput, private readonly permission: PositionPermission, private readonly afterRequest: PositionPermission = 'granted') {}
  state() { return this.input }
  async refreshPermission() { this.calls.push('refresh'); return this.permission }
  async request() { this.calls.push('request'); return this.afterRequest }
  start() { this.calls.push('start') }
  setFollow(on: boolean) { this.calls.push(on ? 'follow' : 'unfollow') }
}
function flow(loc: FakeLocation, o: { allow?: boolean; fix?: { lat: number; lon: number } | null; blocked?: () => boolean } = {}) {
  const seen: string[] = []
  const dialogs: LocateDialogs = {
    explain: async () => (seen.push('explain'), o.allow ?? true),
    denied: async () => void seen.push('denied'),
    offNote: () => void seen.push('off'),
    approximate: () => void seen.push('approximate'),
    far: () => void seen.push('far'),
  }
  const centred: { fix: { lat: number; lon: number }; minZoom: number }[] = []
  const at = { fix: o.fix === undefined ? { lat: 54, lon: -2 } : o.fix }
  const f = new LocateFlow(loc, dialogs, (fix, minZoom) => centred.push({ fix, minZoom }), () => at.fix, o.blocked ?? (() => false))
  return { f, seen, centred, at }
}
const unasked: LocateInput = { permission: 'prompt', status: 'idle', fix: null, follow: false }
const fixed: LocateInput = { permission: 'granted', status: 'fixed', fix: { accuracyM: 10 }, follow: false }

describe('Locate flow', () => {
  it('AU-LOCFLOW-01 the explainer comes first and the permission is asked only after Allow [REQ-06][REQ-14]', async () => {
    const loc = new FakeLocation(unasked, 'prompt')
    const { f, seen } = flow(loc)
    await f.tap()
    expect(seen).toEqual(['explain'])
    expect(loc.calls).toEqual(['refresh', 'request'])
    const refused = new FakeLocation(unasked, 'prompt')
    const r = flow(refused, { allow: false })
    await r.f.tap()
    expect(refused.calls).toEqual(['refresh'])
  })

  it('AU-LOCFLOW-02 a permission already given starts the watch without a dialog, and a refusal shows the Location is off dialog not the explainer [REQ-06]', async () => {
    const granted = new FakeLocation(unasked, 'granted')
    const g = flow(granted)
    expect(await g.f.ensure()).toBe(true)
    expect(g.seen).toEqual([])
    expect(granted.calls).toEqual(['refresh', 'start'])
    const denied = new FakeLocation({ ...unasked, permission: 'denied', status: 'denied' }, 'denied')
    const d = flow(denied)
    expect(await d.f.ensure()).toBe(false)
    expect(d.seen).toEqual(['denied'])
    const refusedNow = new FakeLocation(unasked, 'prompt', 'denied')
    const r = flow(refusedNow)
    expect(await r.f.ensure()).toBe(false)
    expect(r.seen).toEqual(['explain', 'denied'])
  })

  it('AU-LOCFLOW-16 on an iPhone the phone is asked at once, with no explainer, and a no just given brings no dialog; the next tap does (Apple 5.1.1(iv), I-100) [REQ-06][REQ-14]', async () => {
    const loc = Object.assign(new FakeLocation(unasked, 'prompt'), { asksPlainly: () => true })
    const a = flow(loc)
    await a.f.tap()
    expect(a.seen).toEqual([])
    expect(loc.calls).toEqual(['refresh', 'request'])
    const no = Object.assign(new FakeLocation(unasked, 'prompt', 'denied'), { asksPlainly: () => true })
    const n = flow(no)
    expect(await n.f.ensure()).toBe(false)
    expect(n.seen).toEqual([])
    const later = flow(Object.assign(new FakeLocation({ ...unasked, permission: 'denied', status: 'denied' }, 'denied'), { asksPlainly: () => true }))
    await later.f.tap()
    expect(later.seen).toEqual(['denied'])
  })

  it('AU-LOCFLOW-03 with a fix a tap centres at zoom 14 and follows, and a tap while following stops [REQ-06]', async () => {
    const loc = new FakeLocation(fixed, 'granted')
    const { f, centred } = flow(loc)
    await f.tap()
    expect(centred).toEqual([{ fix: { lat: 54, lon: -2 }, minZoom: 14 }])
    expect(loc.calls).toEqual(['follow'])
    loc.input = { ...fixed, follow: true }
    await f.tap()
    expect(loc.calls).toEqual(['follow', 'unfollow'])
  })

  it('AU-LOCFLOW-04 while waiting a tap does nothing, and with the phone location off it says so [REQ-06]', async () => {
    const waiting = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
    const w = flow(waiting)
    await w.f.tap()
    expect(waiting.calls).toEqual([])
    expect(w.seen).toEqual([])
    const off = flow(new FakeLocation({ ...unasked, permission: 'granted', status: 'off' }, 'granted'))
    await off.f.tap()
    expect(off.seen).toEqual(['off'])
  })

  it('AU-LOCFLOW-05 once there is a fix ensure asks for nothing [REQ-06]', async () => {
    const loc = new FakeLocation(fixed, 'prompt')
    expect(await flow(loc).f.ensure()).toBe(true)
    expect(loc.calls).toEqual([])
  })
})

// Decision I-26: a position the person asked for ends with the map on them, with no second tap.
describe('Zoom to me (I-26)', () => {
  it('AU-LOCFLOW-06 asked through the explainer and the permission: the first fix centres at zoom 14 and follows [REQ-06]', async () => {
    const loc = new FakeLocation(unasked, 'prompt')
    const { f, centred, at } = flow(loc, { fix: null })
    await f.tap()
    expect(loc.calls).toEqual(['refresh', 'request'])
    expect(centred).toEqual([])
    at.fix = { lat: 51.5, lon: -0.1 }
    f.onFix()
    expect(centred).toEqual([{ fix: { lat: 51.5, lon: -0.1 }, minZoom: 14 }])
    expect(loc.calls).toEqual(['refresh', 'request', 'follow'])
    // Once only: later fixes are the following's to handle.
    f.onFix()
    expect(centred).toHaveLength(1)
    expect(loc.calls.filter((c) => c === 'follow')).toHaveLength(1)
  })

  it('AU-LOCFLOW-07 already allowed but no fix yet, or a tap while waiting: the first fix centres and follows; a refusal leaves the map alone [REQ-06]', async () => {
    const granted = new FakeLocation(unasked, 'granted')
    const g = flow(granted, { fix: null })
    await g.f.tap()
    expect(granted.calls).toEqual(['refresh', 'start'])
    g.at.fix = { lat: 52, lon: 1 }
    g.f.onFix()
    expect(g.centred).toEqual([{ fix: { lat: 52, lon: 1 }, minZoom: 14 }])
    expect(granted.calls).toContain('follow')

    const waiting = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
    const w = flow(waiting, { fix: null })
    await w.f.tap()
    expect(waiting.calls).toEqual([])
    w.at.fix = { lat: 53, lon: 2 }
    w.f.onFix()
    expect(w.centred).toEqual([{ fix: { lat: 53, lon: 2 }, minZoom: 14 }])
    expect(waiting.calls).toEqual(['follow'])

    const refused = new FakeLocation(unasked, 'prompt', 'denied')
    const r = flow(refused, { fix: null })
    await r.f.tap()
    r.at.fix = { lat: 53, lon: 2 }
    r.f.onFix()
    expect(r.centred).toEqual([])
    expect(refused.calls).not.toContain('follow')
    const notNow = new FakeLocation(unasked, 'prompt')
    const n = flow(notNow, { allow: false, fix: null })
    await n.f.tap()
    n.at.fix = { lat: 53, lon: 2 }
    n.f.onFix()
    expect(n.centred).toEqual([])
  })

  it('AU-LOCFLOW-08 started with location already allowed: the first fix centres at zoom 14 once, without following [REQ-06]', () => {
    const loc = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
    const { f, centred, at } = flow(loc, { fix: null })
    f.armStart()
    at.fix = { lat: 50, lon: -4 }
    f.onFix()
    expect(centred).toEqual([{ fix: { lat: 50, lon: -4 }, minZoom: 14 }])
    expect(loc.calls).toEqual([])
    f.onFix()
    expect(centred).toHaveLength(1)
  })

  it('AU-LOCFLOW-09 at the start the map is left alone when the app was opened by a link, the map was moved first, or a card or layer is open; once only [REQ-06]', () => {
    // The page's rule for "blocked" is these three; here each one is the fake's answer at the time of the first fix.
    for (const why of ['opened by a link or a notification', 'the person moved the map', 'a place card is open']) {
      let blocked = false
      const loc = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
      const { f, centred, at } = flow(loc, { fix: null, blocked: () => blocked })
      f.armStart()
      blocked = true
      at.fix = { lat: 50, lon: -4 }
      f.onFix()
      expect(centred, why).toEqual([])
      // The chance has gone: a later fix with nothing in the way does not move the map either.
      blocked = false
      f.onFix()
      expect(centred, why).toEqual([])
      expect(loc.calls, why).toEqual([])
    }
  })

  it('AU-LOCFLOW-10 the start zoom is not armed when a fix is already held, and a tap afterwards still follows [REQ-06]', async () => {
    const loc = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
    const held = flow(loc)
    held.f.armStart()
    held.f.onFix()
    expect(held.centred).toEqual([])
    // A tap while waiting after a start arming: the tap wins and follows, even if the start would be blocked.
    const w = flow(loc, { fix: null, blocked: () => true })
    w.f.armStart()
    await w.f.tap()
    w.at.fix = { lat: 50, lon: -4 }
    w.f.onFix()
    expect(w.centred).toEqual([{ fix: { lat: 50, lon: -4 }, minZoom: 14 }])
    expect(loc.calls).toEqual(['follow'])
  })
})

// A person far from the places (ux.md S-04): the map cannot show where they are, so it is not sent there.
describe('far from the places', () => {
  const NEW_YORK = { lat: 40.7128, lon: -74.006 }
  const KENDAL = { lat: 54.328, lon: -2.7285 }

  it('AU-LOCFLOW-11 a tap with a position outside the map\'s area shows the whole country with the note, does not follow, and a later tap does the same [REQ-06]', async () => {
    const loc = new FakeLocation(fixed, 'granted')
    const { f, seen, centred, at } = flow(loc, { fix: NEW_YORK })
    await f.tap()
    expect(seen).toEqual(['far'])
    expect(centred).toEqual([])
    expect(loc.calls).toEqual([])
    await f.tap()
    expect(seen).toEqual(['far', 'far'])
    expect(loc.calls).toEqual([])
    // the person has travelled: the button works as it always has
    at.fix = KENDAL
    await f.tap()
    expect(centred).toEqual([{ fix: KENDAL, minZoom: 14 }])
    expect(loc.calls).toEqual(['follow'])
    expect(seen).toEqual(['far', 'far'])
  })

  it('AU-LOCFLOW-12 a tap that waits for the first position, which is outside the map\'s area: the note and the whole country, no following [REQ-06]', async () => {
    const loc = new FakeLocation(unasked, 'prompt')
    const { f, seen, centred, at } = flow(loc, { fix: null })
    await f.tap()
    expect(f.awaitingFix).toBe(true)
    at.fix = NEW_YORK
    f.onFix()
    expect(f.awaitingFix).toBe(false)
    expect(seen).toEqual(['explain', 'far'])
    expect(centred).toEqual([])
    expect(loc.calls).toEqual(['refresh', 'request'])
    f.onFix()
    expect(seen).toEqual(['explain', 'far'])
  })

  it('AU-LOCFLOW-13 while following, a position outside the map\'s area ends the following with the note, once [REQ-06]', () => {
    const loc = new FakeLocation({ ...fixed, follow: true }, 'granted')
    const { f, seen, at } = flow(loc, { fix: KENDAL })
    f.onFix()
    expect(seen).toEqual([])
    at.fix = NEW_YORK
    f.onFix()
    expect(seen).toEqual(['far'])
    expect(loc.calls).toEqual(['unfollow'])
    loc.input = { ...fixed, follow: false }
    f.onFix()
    f.onFix()
    expect(seen).toEqual(['far'])
    expect(loc.calls).toEqual(['unfollow'])
  })

  it('AU-LOCFLOW-14 a start with location allowed and the first position outside the map\'s area leaves the map alone and says nothing (the person asked for nothing) [REQ-06]', () => {
    const loc = new FakeLocation({ ...unasked, permission: 'granted', status: 'waiting' }, 'granted')
    const { f, seen, centred, at } = flow(loc, { fix: null })
    f.armStart()
    at.fix = NEW_YORK
    f.onFix()
    expect(centred).toEqual([])
    expect(seen).toEqual([])
  })

  it('AU-LOCFLOW-20 only approximate location: the note says so, nothing waits for a position that never comes, and the watch is not started [REQ-06]', async () => {
    const already = new FakeLocation(unasked, 'approximate')
    const a = flow(already, { fix: null })
    await a.f.tap()
    expect(a.seen).toEqual(['approximate'])
    expect(already.calls).toEqual(['refresh'])
    expect(a.f.awaitingFix).toBe(false)

    const chosenNow = new FakeLocation(unasked, 'prompt', 'approximate')
    const c = flow(chosenNow, { fix: null })
    expect(await c.f.ensure()).toBe(false)
    expect(c.seen).toEqual(['explain', 'approximate'])
    expect(chosenNow.calls).toEqual(['refresh', 'request'])
  })

  it('AU-LOCFLOW-12 coming back after a while brings the next fix to the middle once, unless something is open [REQ-06]', () => {
    const w = flow(new FakeLocation(fixed, 'granted'))
    w.f.onFix() // an ordinary fix does nothing
    expect(w.centred).toEqual([])
    w.f.armReturn()
    w.f.onFix()
    w.f.onFix()
    expect(w.centred).toEqual([{ fix: { lat: 54, lon: -2 }, minZoom: 14 }])
    const open = flow(new FakeLocation(fixed, 'granted'), { blocked: () => true })
    open.f.armReturn()
    open.f.onFix()
    expect(open.centred).toEqual([])
  })
})
