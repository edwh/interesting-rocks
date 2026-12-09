import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useConnectivityStore } from './connectivity'
import { useUiStore } from './ui'

let t: TestApp
beforeEach(() => {
  t = makeTestApp()
})

describe('connectivity store', () => {
  it('AU-NET-01 start reads the network state and follows its changes until stopped [REQ-05]', async () => {
    const c = useConnectivityStore()
    t.fakes.network.set({ online: false, type: 'none' })
    await c.start()
    expect(c.online).toBe(false)
    expect(c.type).toBe('none')
    t.fakes.network.set({ online: true, type: 'wifi' })
    expect(c.online).toBe(true)
    c.stop()
    expect(t.fakes.network.listenerCount).toBe(0)
  })

  it('AU-NET-02 reachable is unknown at first, true after a server answer and false after a failed call or a lost connection [REQ-05]', async () => {
    const c = useConnectivityStore()
    await c.start()
    expect(c.reachable).toBe('unknown')
    c.noteServerOk()
    expect(c.reachable).toBe(true)
    expect(c.lastServerOkAt).toBe(t.services.clock.now())
    c.noteServerFailure('timeout')
    expect(c.reachable).toBe(false)
    c.noteServerOk()
    t.fakes.network.set({ online: false, type: 'none' })
    expect(c.reachable).toBe(false)
  })

  it('AU-NET-03 the network saying online is a hint, not proof: reachable stays as the last real request left it [REQ-05]', async () => {
    const c = useConnectivityStore()
    await c.start()
    c.noteServerFailure('unreachable')
    t.fakes.network.set({ online: true, type: 'wifi' })
    expect(c.reachable).toBe(false)
  })

  it('AU-NET-04 coming to the foreground resets reachable to unknown [REQ-05]', async () => {
    const c = useConnectivityStore()
    await c.start()
    c.noteServerFailure('unreachable')
    t.fakes.appLife.emitForeground()
    expect(c.reachable).toBe('unknown')
  })

  it('AU-NET-05 the offline chip shows when the phone is offline or the server is not reachable, not while unknown [REQ-05]', async () => {
    const c = useConnectivityStore()
    await c.start()
    expect(c.showOffline).toBe(false)
    c.noteServerFailure('timeout')
    expect(c.showOffline).toBe(true)
    c.noteServerOk()
    expect(c.showOffline).toBe(false)
    t.fakes.network.set({ online: false, type: 'none' })
    expect(c.showOffline).toBe(true)
  })

  it('AU-NET-06 back online after more than a minute offline gives one snackbar; after less, none [REQ-05]', async () => {
    const c = useConnectivityStore()
    const ui = useUiStore()
    await c.start()
    t.fakes.network.set({ online: false, type: 'none' })
    t.fakes.clock.advance(30_000)
    t.fakes.network.set({ online: true, type: 'wifi' })
    expect(ui.toasts).toHaveLength(0)
    t.fakes.network.set({ online: false, type: 'none' })
    t.fakes.clock.advance(61_000)
    t.fakes.network.set({ online: true, type: 'wifi' })
    expect(ui.toasts.map((x) => x.text)).toEqual(['You are back online.'])
  })

  it('AU-NET-07 a network port that fails on first read leaves the app assuming online [REQ-05]', async () => {
    t.fakes.network.setFailing(true)
    const c = useConnectivityStore()
    await c.start()
    expect(c.online).toBe(true)
    expect(t.fakes.log.find('could not be read')).toHaveLength(1)
  })
})
