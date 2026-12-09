import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { useLocationStore } from './location'

let t: TestApp
beforeEach(() => {
  t = makeTestApp()
  t.fakes.position.setPermission('prompt')
})

describe('location store', () => {
  it('AU-LOC-40 it mirrors the controller: permission, fix and status follow the port [REQ-06]', async () => {
    const s = useLocationStore()
    expect(s.status).toBe('idle')
    expect(s.hasFix).toBe(false)
    await s.request()
    expect(s.permission).toBe('granted')
    expect(s.watching).toBe(true)
    t.fakes.position.emit({ lat: 50.8, lon: -2.47, accuracyM: 6, atMs: 1 })
    expect(s.status).toBe('fixed')
    expect(s.fix).toMatchObject({ lat: 50.8 })
    expect(s.hasFix).toBe(true)
  })

  it('AU-LOC-41 refreshing the permission never prompts [REQ-06]', async () => {
    const s = useLocationStore()
    await s.refreshPermission()
    expect(t.fakes.position.requested).toBe(0)
    expect(s.permission).toBe('prompt')
  })

  it('AU-LOC-42 follow mode is switched on and is cleared by stop [REQ-06]', async () => {
    const s = useLocationStore()
    await s.request()
    s.setFollow(true)
    expect(s.follow).toBe(true)
    s.stop()
    expect(s.follow).toBe(false)
    expect(s.watching).toBe(false)
  })

  it('AU-LOC-44 at the start, a permission already given starts the watch without a prompt, and none given starts nothing (I-26) [REQ-06][REQ-14]', async () => {
    const asked = useLocationStore()
    await asked.startIfAllowed()
    expect(asked.watching).toBe(false)
    expect(asked.watchedFromStart).toBe(false)
    expect(t.fakes.position.requested).toBe(0)

    t = makeTestApp()
    t.fakes.position.setPermission('granted')
    const given = useLocationStore()
    await given.startIfAllowed()
    expect(given.watching).toBe(true)
    expect(given.watchedFromStart).toBe(true)
    expect(t.fakes.position.requested).toBe(0)
  })

  it('AU-LOC-43 a name for the nearest place reaches the fix beacon as an id and a rounded distance [REQ-06]', async () => {
    const s = useLocationStore()
    s.setNearest(() => ({ id: 'wells-01', dm: 1234 }))
    await s.request()
    t.fakes.position.emit({ lat: 50.8, lon: -2.47, accuracyM: 6, atMs: 1 })
    expect(t.fakes.beacon.events.find((e) => e.name === 'fix')?.data).toEqual({ nearest: 'wells-01', dm: 1230 })
  })
})
