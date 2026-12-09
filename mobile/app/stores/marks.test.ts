import { beforeEach, describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { PlaceSnap } from '@rocks/core/ports'
import { FakeMarksUser } from '~/lib/place/fake-marks-user'
import { makePlaceKit } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import { useMarksStore } from './marks'
import { useUiStore } from './ui'

const snap: PlaceSnap = { placeId: 'a', name: 'Sheepfold at Rydal', layer: 'sheepfolds', lat5: 5445123, lon5: -299871 }
let kit: PlaceKit
beforeEach(() => {
  kit = makePlaceKit()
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

  it('AU-MARKS-10 using the store before the user database is attached is an error, not a silent loss [REQ-09]', () => {
    const marks = useMarksStore()
    expect(() => marks.markVisited(snap)).toThrow(/not attached/)
  })
})
