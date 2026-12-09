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
function flow(loc: FakeLocation, o: { allow?: boolean } = {}) {
  const seen: string[] = []
  const dialogs: LocateDialogs = {
    explain: async () => (seen.push('explain'), o.allow ?? true),
    denied: async () => void seen.push('denied'),
    offNote: () => void seen.push('off'),
  }
  const centred: { fix: { lat: number; lon: number }; minZoom: number }[] = []
  return { f: new LocateFlow(loc, dialogs, (fix, minZoom) => centred.push({ fix, minZoom }), () => ({ lat: 54, lon: -2 })), seen, centred }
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

  it('AU-LOCFLOW-03 with a fix a tap centres at zoom 15 or closer and follows, and a tap while following stops [REQ-06]', async () => {
    const loc = new FakeLocation(fixed, 'granted')
    const { f, centred } = flow(loc)
    await f.tap()
    expect(centred).toEqual([{ fix: { lat: 54, lon: -2 }, minZoom: 15 }])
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
