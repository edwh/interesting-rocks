import { describe, expect, it } from 'vitest'
import type { AppVersionResponse } from '../api/types'
import { FakeClock, MemoryPrefs } from '../ports/fakes'
import { createServerApi } from '../server/api'
import { ServerClient } from '../server/client'
import { jsonResponse, ScriptedHttp } from '../server/scriptedHttp.testkit'
import { CHECK_EVERY_MS, storeUrl, UPGRADE_PREF, UpgradeGate } from './index'

const T0 = 1796731200000
const answer = (o: Partial<AppVersionResponse> = {}): AppVersionResponse => ({ upgrade: false, recommend: false, min: null, recommended: null, ...o })

function gate(version = '0.8.0', prefs = new MemoryPrefs(), clock = new FakeClock({ nowMs: T0 })) {
  return { g: new UpgradeGate({ prefs, clock, version }), prefs, clock }
}

describe('UpgradeGate', () => {
  it('CU-UPGRADE-01 an answer below the minimum blocks, and the block is kept for this version across a restart, with no connection [REQ-26]', async () => {
    const { g, prefs, clock } = gate()
    await g.load()
    expect(g.state).toEqual({ blocked: false, newer: null })
    await g.check(async () => answer({ upgrade: true, min: '0.9.0' }))
    expect(g.state.blocked).toBe(true)
    // a restart: the screen is back before any answer
    const again = new UpgradeGate({ prefs, clock, version: '0.8.0' })
    await again.load()
    expect(again.state.blocked).toBe(true)
    // the updated app is not blocked by what the old one kept
    const updated = new UpgradeGate({ prefs, clock, version: '0.9.0' })
    await updated.load()
    expect(updated.state.blocked).toBe(false)
  })

  it('CU-UPGRADE-02 an answer that lets the version through takes the screen down (the minimum was lowered) [REQ-26]', async () => {
    const { g } = gate()
    await g.load()
    await g.refused()
    expect(g.state.blocked).toBe(true)
    await g.check(async () => answer(), { force: true })
    expect(g.state.blocked).toBe(false)
  })

  it('CU-UPGRADE-10 while refused it asks at every start and return, however recently it asked, so a lowered minimum takes the screen down at once [REQ-26]', async () => {
    const { g, prefs, clock } = gate()
    await g.load()
    await g.check(async () => answer({ upgrade: true, min: '0.9.0' }))
    expect(g.state.blocked).toBe(true)
    clock.advance(60_000)
    // a restart a minute later, the minimum lowered meanwhile
    const again = new UpgradeGate({ prefs, clock, version: '0.8.0' })
    await again.load()
    expect(again.state.blocked).toBe(true)
    let asked = 0
    await again.check(async () => {
      asked++
      return answer()
    })
    expect(asked).toBe(1)
    expect(again.state.blocked).toBe(false)
    // let through again, the six hours hold once more
    await again.check(async () => {
      asked++
      return answer()
    })
    expect(asked).toBe(1)
  })

  it('CU-UPGRADE-03 any 426 blocks at once; a failed check changes nothing and is asked again next time [REQ-26]', async () => {
    const { g } = gate()
    await g.load()
    let asked = 0
    await g.check(async () => {
      asked++
      throw new Error('offline')
    })
    expect(g.state.blocked).toBe(false)
    await g.check(async () => {
      asked++
      return answer()
    })
    expect(asked).toBe(2)
    await g.refused()
    expect(g.state.blocked).toBe(true)
  })

  it('CU-UPGRADE-04 the rule is asked at most every six hours unless forced, and one question at a time [REQ-26]', async () => {
    const { g, clock } = gate()
    await g.load()
    let asked = 0
    const ask = async () => {
      asked++
      return answer()
    }
    await Promise.all([g.check(ask), g.check(ask)])
    expect(asked).toBe(1)
    clock.advance(CHECK_EVERY_MS - 1)
    await g.check(ask)
    expect(asked).toBe(1)
    await g.check(ask, { force: true })
    expect(asked).toBe(2)
    clock.advance(CHECK_EVERY_MS)
    await g.check(ask)
    expect(asked).toBe(3)
  })

  it('CU-UPGRADE-05 below the recommended version there is a line, put away for that version only; never with the screen [REQ-26]', async () => {
    const { g, prefs, clock } = gate()
    await g.load()
    await g.check(async () => answer({ recommend: true, recommended: '0.9.0' }))
    expect(g.state).toEqual({ blocked: false, newer: '0.9.0' })
    await g.dismiss()
    expect(g.state.newer).toBeNull()
    const again = new UpgradeGate({ prefs, clock, version: '0.8.0' })
    await again.load()
    expect(again.state.newer).toBeNull()
    await again.check(async () => answer({ recommend: true, recommended: '0.9.1' }), { force: true })
    expect(again.state.newer).toBe('0.9.1')
    await again.check(async () => answer({ upgrade: true, recommended: '0.9.1' }), { force: true })
    expect(again.state).toEqual({ blocked: true, newer: null })
  })

  it('CU-UPGRADE-06 listeners hear each change once; what is kept is under ir.upgrade [REQ-26]', async () => {
    const { g, prefs } = gate()
    await g.load()
    const heard: boolean[] = []
    g.subscribe((s) => heard.push(s.blocked))
    await g.refused()
    await g.refused()
    expect(heard).toEqual([true])
    expect(await prefs.get(UPGRADE_PREF, {})).toMatchObject({ blockedFor: '0.8.0' })
  })
})

describe('UpgradeGate on a new phone', () => {
  it('CU-UPGRADE-09 a phone that has never asked asks at once, whatever its clock says [REQ-26]', async () => {
    const { g } = gate('0.8.0', new MemoryPrefs(), new FakeClock({ nowMs: 0 }))
    await g.load()
    let asked = 0
    await g.check(async () => {
      asked++
      return answer()
    })
    expect(asked).toBe(1)
  })
})

describe('storeUrl', () => {
  it("CU-UPGRADE-07 the Update button opens the store's https page: the App Store on iPhone and iPad, Google Play elsewhere, without a debug build's .dev [REQ-26]", () => {
    expect(storeUrl('ios', 'io.github.edwh.interestingrocks')).toBe('https://apps.apple.com/app/id6845099286')
    expect(storeUrl('android', 'io.github.edwh.interestingrocks')).toBe('https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks')
    expect(storeUrl('android', 'io.github.edwh.interestingrocks.dev')).toBe('https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks')
    expect(storeUrl('web', 'io.github.edwh.interestingrocks')).toBe('https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks')
  })
})

describe('E53 through the server client', () => {
  it('CU-UPGRADE-08 the rule is asked with no token, with the agent that names the version and platform [REQ-26]', async () => {
    const http = new ScriptedHttp().enqueue(jsonResponse(200, answer({ upgrade: true, min: '0.9.0' })))
    const api = createServerApi(new ServerClient({ http, clock: new FakeClock({ nowMs: T0 }), baseUrl: () => 'https://api.example/', token: async () => 'tok', appVersion: '0.8.0', platform: 'android' }))
    const a = await api.appVersion()
    expect(a.upgrade).toBe(true)
    const r = http.requests[0]
    expect(r?.url).toBe('https://api.example/v1/app-version')
    expect(r?.headers?.authorization).toBeUndefined()
    expect(r?.headers?.['user-agent']).toBe('InterestingRocks/0.8.0 (android)')
  })
})
