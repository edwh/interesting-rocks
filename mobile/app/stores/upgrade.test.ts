import { beforeEach, describe, expect, it } from 'vitest'
import type { AppVersionResponse } from '@rocks/core/api'
import { CHECK_EVERY_MS, UPGRADE_PREF } from '@rocks/core/upgrade'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useUpgradeStore } from './upgrade'

let t: TestApp
beforeEach(() => {
  t = makeTestApp()
})

const answer = (o: Partial<AppVersionResponse> = {}): AppVersionResponse => ({ upgrade: false, recommend: false, min: null, recommended: null, ...o })
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

describe('upgrade store', () => {
  it('AU-UPGRADE-01 a refusal kept for this version shows the screen at load, before any question and with no connection [REQ-26]', async () => {
    await t.services.prefs.set(UPGRADE_PREF, { blockedFor: t.services.config.version })
    const u = useUpgradeStore()
    await u.load()
    expect(u.blocked).toBe(true)
  })

  it('AU-UPGRADE-02 once attached it asks the rule at once, and again on coming back to the foreground or online once six hours have passed [REQ-26]', async () => {
    const u = useUpgradeStore()
    await u.load()
    let asked = 0
    let next = answer()
    u.attach(async () => {
      asked++
      return next
    })
    await settle()
    expect(asked).toBe(1)
    t.fakes.appLife.emitForeground()
    await settle()
    expect(asked).toBe(1)
    t.fakes.clock.advance(CHECK_EVERY_MS)
    next = answer({ upgrade: true, min: '99.0.0' })
    t.fakes.appLife.emitForeground()
    await settle()
    expect(asked).toBe(2)
    expect(u.blocked).toBe(true)
    t.fakes.clock.advance(CHECK_EVERY_MS)
    next = answer()
    t.fakes.network.set({ online: false, type: 'none' })
    await settle()
    expect(asked).toBe(2)
    t.fakes.network.set({ online: true, type: 'wifi' })
    await settle()
    expect(asked).toBe(3)
    expect(u.blocked).toBe(false)
  })

  it('AU-UPGRADE-05 with no connection it asks nobody, at the start or on coming back to the foreground; coming online asks [REQ-26][REQ-05]', async () => {
    t.fakes.network.set({ online: false, type: 'none' })
    const u = useUpgradeStore()
    await u.load()
    let asked = 0
    u.attach(async () => {
      asked++
      return answer()
    })
    await settle()
    t.fakes.appLife.emitForeground()
    await settle()
    expect(asked).toBe(0)
    t.fakes.network.set({ online: true, type: 'wifi' })
    await settle()
    expect(asked).toBe(1)
  })

  it('AU-UPGRADE-03 a 426 from any request blocks at once and is kept [REQ-26]', async () => {
    const u = useUpgradeStore()
    await u.load()
    u.refused()
    await settle()
    expect(u.blocked).toBe(true)
    expect(await t.services.prefs.get(UPGRADE_PREF, {})).toMatchObject({ blockedFor: t.services.config.version })
  })

  it("AU-UPGRADE-04 Update opens the store's page; the line names the newer version and Close puts it away [REQ-26]", async () => {
    const u = useUpgradeStore()
    await u.load()
    u.attach(async () => answer({ recommend: true, recommended: '99.0.0' }))
    await settle()
    expect(u.newer).toBe('99.0.0')
    u.openStore()
    await settle()
    // the browser build has no store of its own: the Play listing, without a debug build's ".dev"
    expect(t.fakes.links.opened).toEqual(['https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'])
    u.dismiss()
    await settle()
    expect(u.newer).toBeNull()
  })
})
