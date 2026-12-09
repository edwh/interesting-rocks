import { beforeEach, describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { PlaceSnap } from '@rocks/core/ports'
import { FakeMarksUser } from '~/lib/place/fake-marks-user'
import { makePlaceKit } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import { signInForTest, signOutForTest } from '~/lib/account/testSignIn'
import { useAccountStore } from './account'
import { useMarksStore } from './marks'
import { useUiStore } from './ui'

const snap: PlaceSnap = { placeId: 'a', name: 'Sheepfold at Rydal', layer: 'sheepfolds', lat5: 5445123, lon5: -299871 }
let kit: PlaceKit
beforeEach(() => {
  kit = makePlaceKit()
  // Signed in, as every write needs since decision I-25; the signed-out rule has its own tests below.
  signInForTest(kit.pinia)
})

describe('marks store, signed out (I-25)', () => {
  it('AU-MARKS-12 signed out, every write is refused and nothing reaches the user database; what is already there stays shown [REQ-09]', async () => {
    const user = new FakeMarksUser()
    // A mark made by the first test build, before the rule: it stays and is shown.
    await user.setVisited(snap, '2026-12-08', 'local', 1)
    user.log.length = 0
    signOutForTest(kit.pinia)
    const marks = useMarksStore()
    await marks.attach(user)
    expect(marks.visitedIds.has('a')).toBe(true)
    const before = marks.revision
    const other: PlaceSnap = { ...snap, placeId: 'b' }
    expect(await marks.markVisited(other)).toBe(false)
    expect(await marks.setWanted(other)).toBe(false)
    expect(await marks.clearVisited('a')).toBe(false)
    expect(await marks.clearWanted('a')).toBe(false)
    expect(user.log).toEqual([])
    expect(marks.visitedIds.has('a')).toBe(true)
    expect(marks.visitedIds.has('b')).toBe(false)
    expect(marks.wantedIds.size).toBe(0)
    expect(marks.revision).toBe(before)
    // Refused, not failed: no "something went wrong" toast.
    expect(useUiStore().currentToast).toBeFalsy()
    // Signed in again, the same write is made.
    signInForTest(kit.pinia)
    expect(await marks.markVisited(other)).toBe(true)
    expect(user.visited.has('b')).toBe(true)
  })

  it('AU-MARKS-13 a copy with no server address is read-only even with a remembered account [REQ-09]', async () => {
    const user = new FakeMarksUser()
    const marks = useMarksStore()
    await marks.attach(user)
    useAccountStore(kit.pinia).configured = false
    expect(await marks.markVisited(snap)).toBe(false)
    expect(user.log).toEqual([])
  })
})

describe('marks store', () => {
  it('AU-MARKS-08 it reads the user database when attached, and every change bumps the revision the map watches [REQ-09]', async () => {
    const user = new FakeMarksUser()
    const marks = useMarksStore()
    expect(marks.ready).toBe(false)
    await marks.attach(user)
    expect(marks.ready).toBe(true)
    const before = marks.revision
    await marks.markVisited(snap)
    expect(marks.visited.get('a')?.on).toBe('2026-12-09')
    expect(marks.visitedIds.has('a')).toBe(true)
    expect(marks.revision).toBeGreaterThan(before)
    await marks.setWanted(snap)
    expect(marks.wantedIds.has('a')).toBe(true)
  })

  it('AU-MARKS-09 a failed write reverts the screen state and shows a toast; the log keeps the cause, not the place [REQ-09]', async () => {
    const user = new FakeMarksUser()
    const marks = useMarksStore()
    await marks.attach(user)
    user.failWith = new Error('disk full')
    expect(await marks.markVisited(snap)).toBe(false)
    expect(marks.visitedIds.has('a')).toBe(false)
    expect(useUiStore().currentToast?.text).toBe(t('error.unknown'))
    expect(kit.log.lines.some((l) => l.level === 'warn' && l.tag === 'marks')).toBe(true)
  })

  it('AU-MARKS-11 bind then load is what the boot sequence does: nothing is read until load, and load reads again each time [REQ-09]', async () => {
    const user = new FakeMarksUser()
    user.wishlist.set('w', { placeId: 'w', addedOn: '2026-01-01', snapName: 'W', snapLayer: 'art', snapLat5: 1, snapLon5: 2, updatedAt: 1, removed: 0, dirty: 0 })
    const marks = useMarksStore()
    marks.bind(user)
    expect(marks.ready).toBe(false)
    expect(marks.wantedIds.size).toBe(0)
    await marks.load()
    expect(marks.ready).toBe(true)
    expect(marks.wantedIds.has('w')).toBe(true)
    user.wishlist.delete('w')
    await marks.load()
    expect(marks.wantedIds.size).toBe(0)
  })

  it('AU-MARKS-10 using the store before the user database is attached is an error, not a silent loss [REQ-09]', () => {
    const marks = useMarksStore()
    expect(() => marks.markVisited(snap)).toThrow(/not attached/)
  })
})
