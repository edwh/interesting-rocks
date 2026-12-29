import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { PlaceSnap } from '@rocks/core/ports'
import { FakeMarksUser } from './fake-marks-user'
import { Marks } from './marks'

// 2026-12-05 23:30 UTC. In British Summer Time (+60) it would be the 6th; in winter (offset 0) it is the 5th.
const LATE_EVENING_UTC = Date.UTC(2026, 11, 5, 23, 30)

const snap = (id: string, name = `Place ${id}`): PlaceSnap => ({ placeId: id, name, layer: 'sheepfolds', lat5: 5445123, lon5: -299871 })

function setup(o: { offset?: number; correctionMs?: number } = {}) {
  const clock = new FakeClock({ nowMs: LATE_EVENING_UTC })
  clock.setOffset(o.offset ?? 0)
  const user = new FakeMarksUser()
  const failures: unknown[] = []
  let changes = 0
  const marks = new Marks({ user, clock, correctionMs: () => o.correctionMs ?? 0, onFail: (e) => failures.push(e), onChange: () => changes++ })
  return { clock, user, marks, failures, changes: () => changes }
}

describe('Marks', () => {
  it('AU-MARKS-01 marking visited changes the state at once and writes today, local, with a snapshot of the place [REQ-09]', async () => {
    const { marks, user } = setup({ offset: 60 })
    let release!: () => void
    user.hold = new Promise<void>((r) => (release = r))
    const done = marks.markVisited(snap('a'))
    expect(marks.visited.get('a')?.on).toBe('2026-12-06')
    expect(user.visited.size).toBe(0)
    release()
    expect(await done).toBe(true)
    expect(user.visited.get('a')).toMatchObject({
      visitedOn: '2026-12-06',
      snapName: 'Place a',
      snapLayer: 'sheepfolds',
      snapLat5: 5445123,
      snapLon5: -299871,
      source: 'local',
      dirty: 1,
    })
  })

  it('AU-MARKS-01b the local day follows the phone offset, not UTC [REQ-09]', async () => {
    const winter = setup({ offset: 0 })
    await winter.marks.markVisited(snap('a'))
    expect(winter.user.visited.get('a')?.visitedOn).toBe('2026-12-05')
  })

  it('AU-MARKS-08 a mark and a removal are stamped with the clock the server gave, while the day stays the phone\'s own [REQ-09]', async () => {
    const ahead = setup({ correctionMs: -2 * 86400000 }) // the phone clock is two days ahead of the server
    await ahead.marks.markVisited(snap('a'))
    expect(ahead.user.visited.get('a')).toMatchObject({ visitedOn: '2026-12-05', updatedAt: LATE_EVENING_UTC - 2 * 86400000 })
    await ahead.marks.clearVisited('a')
    expect(ahead.user.visited.get('a')).toMatchObject({ removed: 1, updatedAt: LATE_EVENING_UTC - 2 * 86400000 })
  })

  it('AU-MARKS-02 a failed write reverts the mark and says so; a failed removal puts the old date back [REQ-09]', async () => {
    const { marks, user, failures } = setup()
    user.failWith = new Error('disk full')
    expect(await marks.markVisited(snap('a'))).toBe(false)
    expect(marks.visited.has('a')).toBe(false)
    expect(failures).toHaveLength(1)

    user.failWith = null
    await marks.markVisited(snap('a'), '2026-11-01')
    user.failWith = new Error('disk full')
    expect(await marks.clearVisited('a')).toBe(false)
    expect(marks.visited.get('a')?.on).toBe('2026-11-01')
    expect(failures).toHaveLength(2)

    user.failWith = new Error('disk full')
    expect(await marks.setWanted(snap('w'))).toBe(false)
    expect(marks.wanted.has('w')).toBe(false)
  })

  it('AU-MARKS-03 load reads every page of both lists, keeps the snapshots, and skips removed rows [REQ-09]', async () => {
    const { marks, user } = setup()
    for (let i = 0; i < 1203; i++) {
      const id = `p${String(i).padStart(4, '0')}`
      user.visited.set(id, {
        placeId: id, visitedOn: '2026-01-01', snapName: `Name ${id}`, snapLayer: 'old', snapLat5: 1, snapLon5: 2,
        source: 'local', updatedAt: 1, removed: 0, dirty: 0,
      })
    }
    user.visited.set('gone', { placeId: 'gone', visitedOn: '2026-01-01', snapName: 'x', snapLayer: 'old', snapLat5: 1, snapLon5: 2, source: 'local', updatedAt: 1, removed: 1, dirty: 1 })
    // more than two pages of wanted places too, so a wrong page step in either loop loses rows (review 2, TQ-02)
    for (let i = 0; i < 1203; i++) {
      const id = `w${String(i).padStart(4, '0')}`
      user.wishlist.set(id, { placeId: id, addedOn: '2026-02-02', snapName: `Wanted ${id}`, snapLayer: 'art', snapLat5: 3, snapLon5: 4, updatedAt: 1, removed: 0, dirty: 0 })
    }
    user.wishlist.set('wgone', { placeId: 'wgone', addedOn: '2026-02-02', snapName: 'x', snapLayer: 'art', snapLat5: 3, snapLon5: 4, updatedAt: 1, removed: 1, dirty: 1 })
    await marks.load()
    expect(marks.visited.size).toBe(1203)
    expect(marks.visited.has('gone')).toBe(false)
    expect(marks.visited.get('p0007')?.snap).toEqual({ placeId: 'p0007', name: 'Name p0007', layer: 'old', lat5: 1, lon5: 2 })
    expect(marks.wanted.size).toBe(1203)
    expect(marks.wanted.has('wgone')).toBe(false)
    for (const edge of ['w0000', 'w0499', 'w0500', 'w0999', 'w1000', 'w1202']) expect(marks.wanted.has(edge), edge).toBe(true)
    expect(marks.wanted.get('w0007')).toEqual({ on: '2026-02-02', snap: { placeId: 'w0007', name: 'Wanted w0007', layer: 'art', lat5: 3, lon5: 4 } })
  })

  it('AU-MARKS-04 a removal can be undone with the date it had, and a change of date keeps one row [REQ-09]', async () => {
    const { marks, user } = setup()
    await marks.markVisited(snap('a'), '2026-10-10')
    const before = marks.visited.get('a')
    expect(await marks.clearVisited('a')).toBe(true)
    expect(marks.visited.has('a')).toBe(false)
    expect(user.visited.get('a')?.removed).toBe(1)
    expect(await marks.markVisited(before!.snap, before!.on)).toBe(true)
    expect(user.visited.get('a')).toMatchObject({ visitedOn: '2026-10-10', removed: 0 })
    expect(await marks.markVisited(snap('a'), '2026-10-12')).toBe(true)
    expect(marks.visited.size).toBe(1)
    expect(marks.visited.get('a')?.on).toBe('2026-10-12')
  })

  it('AU-MARKS-05 a date after today is refused and nothing is written [REQ-09]', async () => {
    const { marks, user } = setup()
    expect(await marks.markVisited(snap('a'), '2026-12-06')).toBe(false)
    expect(await marks.markVisited(snap('a'), '2026-02-30')).toBe(false)
    expect(user.log).toEqual([])
    expect(marks.visited.size).toBe(0)
  })

  it('AU-MARKS-06 writes to one place go to the store in the order made, and an early failure does not undo a later mark [REQ-09]', async () => {
    const { marks, user } = setup()
    let release!: () => void
    user.hold = new Promise<void>((r) => (release = r))
    user.failNext(new Error('first fails'))
    const first = marks.setWanted(snap('a'))
    const second = marks.clearWanted('a')
    release()
    await Promise.all([first, second])
    expect(user.log).toEqual(['setWishlist a 2026-12-05', 'clearWishlist a'])
    expect(marks.wanted.has('a')).toBe(false)

    const t = setup()
    t.user.failNext(new Error('x'))
    let rel!: () => void
    t.user.hold = new Promise<void>((r) => (rel = r))
    const one = t.marks.setWanted(snap('b'))
    const two = t.marks.setWanted(snap('b'))
    rel()
    expect(await one).toBe(false)
    expect(await two).toBe(true)
    expect(t.marks.wanted.has('b')).toBe(true)
  })

  it('AU-MARKS-07 want to visit and visited are independent, and every change is announced once [REQ-09]', async () => {
    const { marks, changes } = setup()
    await marks.setWanted(snap('a'))
    await marks.markVisited(snap('a'))
    expect(marks.wanted.has('a') && marks.visited.has('a')).toBe(true)
    expect(marks.visitedIds()).toEqual(new Set(['a']))
    expect(marks.wantedIds()).toEqual(new Set(['a']))
    expect(changes()).toBe(2)
    await marks.clearWanted('zzz')
    expect(changes()).toBe(2)
  })
})
