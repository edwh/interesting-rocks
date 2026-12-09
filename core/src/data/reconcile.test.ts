import { describe, expect, it } from 'vitest'
import type { PlaceRow, PlaceSnap } from '../ports/storage'
import { CANDIDATE_RADIUS_M, SAME_NAME_MAX_M, SAME_PLACE_MAX_M, judge, reconcile } from './reconcile'
import { MemPlaces, MemUser, loadFixture, snapOf } from './reconcile.testkit'

const V1 = loadFixture('v1')
const V2 = loadFixture('v2')
const CTX = { dataVersion: '2026-12-01.0.v2', now: 5000 }

/** A person who saved a place of v1 (visited) while v1 was installed, then v2 arrives. */
function saved(...ids: string[]) {
  const user = new MemUser()
  for (const id of ids) user.mark('visited', snapOf(V1, id), '2026-11-02')
  return user
}
const v2Places = (dropIds: string[] = []) =>
  new MemPlaces(V2.layers, V2.rows.filter((r) => !dropIds.includes(r.id)), V2.aliases)
const role1 = (k: string) => V1.roles[k]!.id
const role2 = (k: string) => V2.roles[k]!.id

describe('reconcile: the scenarios of data.md 7.4 on fixture v1 to v2', () => {
  it('CU-RC-01 RC-01 an unchanged place changes nothing [REQ-05][REQ-09]', async () => {
    const user = saved(role1('angelOfTheNorth'))
    const before = JSON.stringify([...user.visited])
    const s = await reconcile(v2Places(), user, CTX)
    expect(s).toEqual({ same: 1, refreshed: 0, relinked: 0, needsConfirm: 0, orphaned: 0, resolved: 0 })
    expect(JSON.stringify([...user.visited])).toBe(before)
    expect(user.settings.get('data.reconciled')).toBe(CTX.dataVersion)
  })

  it('CU-RC-02 RC-02 moved 20 m: the same place, the snapshot position is refreshed [REQ-05][REQ-09]', async () => {
    const id = role1('moved20')
    const user = saved(id)
    const s = await reconcile(v2Places(), user, CTX)
    expect(s.same).toBe(1)
    expect(s.refreshed).toBe(1)
    const now = V2.rows.find((r) => r.id === id)!
    expect(user.visited.get(id)!.snap.lat5).toBe(now.lat5)
    expect(user.visited.get(id)!.snap.lat5).not.toBe(snapOf(V1, id).lat5)
    expect(user.visited.get(id)!.dirty).toBe(0)
  })

  it('CU-RC-03 RC-03 moved 200 m with the same name: still the same place, refreshed [REQ-05][REQ-09]', async () => {
    const id = role1('moved200')
    const user = saved(id)
    const s = await reconcile(v2Places(), user, CTX)
    expect(s).toMatchObject({ same: 1, refreshed: 1, orphaned: 0, relinked: 0 })
  })

  it('CU-RC-04 RC-04 renamed in place: the same place, the snapshot name is refreshed [REQ-05][REQ-09]', async () => {
    const id = role1('renamed')
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.visited.get(id)!.snap.name).toBe(V2.rows.find((r) => r.id === id)!.name)
  })

  it('CU-RC-05 RC-05 the id now names another stop 189 m away: relinked auto to the original, which was added under a new id [REQ-05][REQ-09]', async () => {
    const oldId = role1('charmTrail1')
    expect(oldId).toBe(role2('reusedId'))
    const user = saved(oldId)
    const s = await reconcile(v2Places(), user, CTX)
    expect(s).toMatchObject({ relinked: 1, needsConfirm: 0, orphaned: 0 })
    const to = role2('reusedOriginal')
    expect(user.links.get(oldId)).toMatchObject({ newId: to, how: 'auto', needsConfirm: 0, dataVersion: CTX.dataVersion })
    expect(user.visited.get(to)).toMatchObject({ removed: 0, dirty: 1, on: '2026-11-02' })
    expect(user.visited.get(oldId)).toMatchObject({ removed: 1, dirty: 1 })
  })

  it('CU-RC-06 RC-06 the same with no original in the data: an orphan with reason reused, nothing attached to the new stop [REQ-05][REQ-09]', async () => {
    const oldId = role1('charmTrail1')
    const user = saved(oldId)
    const s = await reconcile(v2Places([role2('reusedOriginal')]), user, CTX)
    expect(s.orphaned).toBe(1)
    expect(user.orphans.get(oldId)).toMatchObject({ reason: 'reused', candidateId: null, sinceDataVersion: CTX.dataVersion, dismissed: 0 })
    expect(user.visited.get(oldId)!.removed).toBe(0)
    expect(user.links.size).toBe(0)
  })

  it('CU-RC-06b the original 190 m away is outside the 150 m radius: an orphan with reason reused [REQ-05][REQ-09]', async () => {
    const base = snapOf(V1, role1('charmTrail1'))
    const reused: PlaceRow = { ...V2.rows.find((r) => r.id === base.placeId)!, name: 'Another stop', lat5: base.lat5 + 170 }
    const original: PlaceRow = { ...reused, id: 'fx-far', n: 9999, name: base.name, lat5: base.lat5 + 0 }
    // the original is 190 m from the snapshot (170 lat5 = 189 m) on the other side
    const far: PlaceRow = { ...original, lat5: base.lat5 - 170 }
    const user = new MemUser()
    user.mark('visited', base, '2026-11-02')
    const places = new MemPlaces(V2.layers, [reused, far], {})
    await reconcile(places, user, CTX)
    expect(user.orphans.get(base.placeId)!.reason).toBe('reused')
  })

  it('CU-RC-07 RC-07 removed with nothing like it near: an orphan with reason removed and no candidate [REQ-05][REQ-09]', async () => {
    const id = role1('removedAlone')
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.orphans.get(id)).toMatchObject({ reason: 'removed', candidateId: null, snapName: V1.rows.find((r) => r.id === id)!.name })
  })

  it('CU-RC-08 RC-08 removed with a same-name twin in another layer within 150 m: relinked auto to the twin [REQ-05][REQ-09]', async () => {
    const id = role1('artworkAlsoWriters1')
    expect(id).toBe(role2('removedTwin'))
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.links.get(id)).toMatchObject({ newId: role2('twin'), how: 'auto', needsConfirm: 0 })
    expect(user.visited.get(role2('twin'))!.snap.layer).toBe('writers')
  })

  it('CU-RC-09 RC-09 removed with two candidates: relinked auto to the nearer, needs confirming [REQ-05][REQ-09]', async () => {
    const id = role1('removedTwoCandidates')
    const user = saved(id)
    const s = await reconcile(v2Places(), user, CTX)
    expect(user.links.get(id)).toMatchObject({ newId: role2('candidateNear'), how: 'auto', needsConfirm: 1 })
    expect(s).toMatchObject({ relinked: 1, needsConfirm: 1 })
  })

  it('CU-RC-10 RC-10 moved to another layer under a new id that the alias list names: relinked by alias [REQ-05][REQ-09]', async () => {
    const id = role1('layerMoved')
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.links.get(id)).toMatchObject({ newId: role2('layerMovedTo'), how: 'alias', needsConfirm: 0 })
    expect(user.visited.get(role2('layerMovedTo'))!.snap.layer).toBe('caves')
  })

  it('CU-RC-11 RC-11 an orphan whose id returns (v1 installed after v2): the orphan row is deleted [REQ-05][REQ-09]', async () => {
    const id = role1('removedAlone')
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.orphans.has(id)).toBe(true)
    const back = await reconcile(new MemPlaces(V1.layers, V1.rows, {}), user, { dataVersion: 'v1', now: 6000 })
    expect(user.orphans.has(id)).toBe(false)
    expect(back.resolved).toBe(1)
  })

  it('CU-RC-11b an orphan the person kept whose reason later changes (removed at v2, the id reused 5 km away at v3) keeps its since-version and stays dismissed (data.md 7.2, 7.3) [REQ-05][REQ-09]', async () => {
    const id = role1('removedAlone')
    const user = saved(id)
    await reconcile(v2Places(), user, CTX)
    expect(user.orphans.get(id)).toMatchObject({ reason: 'removed', sinceDataVersion: CTX.dataVersion, dismissed: 0 })
    user.orphans.get(id)!.dismissed = 1 // the person pressed Keep
    const v1row = V1.rows.find((r) => r.id === id)!
    const reused: PlaceRow = { ...v1row, name: 'Quite another place', lat5: v1row.lat5 + 4500 } // about 5 km north
    const s = await reconcile(new MemPlaces(V2.layers, [...V2.rows, reused], V2.aliases), user, { dataVersion: 'v3', now: 7000 })
    expect(s.orphaned).toBe(1)
    expect(user.orphans.get(id)).toMatchObject({ reason: 'reused', sinceDataVersion: CTX.dataVersion, dismissed: 1, at: 7000 })
    expect(await user.listOrphans({ includeDismissed: false })).toEqual([])
  })

  it('CU-RC-12 RC-12 old and new id both visited: one row under the new id with the earlier date, the old tombstoned [REQ-05][REQ-09]', async () => {
    const oldId = role1('layerMoved')
    const newId = role2('layerMovedTo')
    const user = new MemUser()
    user.mark('visited', snapOf(V1, oldId), '2026-10-01')
    user.mark('visited', { placeId: newId, name: "Bunyan's Oak", layer: 'caves', lat5: 1, lon5: 1 }, '2026-11-15')
    await reconcile(v2Places(), user, CTX)
    expect(user.visited.get(newId)).toMatchObject({ on: '2026-10-01', removed: 0, dirty: 1 })
    expect(user.visited.get(oldId)!.removed).toBe(1)
    expect([...user.visited.values()].filter((m) => !m.removed && (m.placeId === oldId || m.placeId === newId))).toHaveLength(1)
  })

  it('CU-RC-13 RC-13 a place added: nothing happens to what the person saved [REQ-05][REQ-09]', async () => {
    const user = saved(role1('angelOfTheNorth'))
    const s = await reconcile(v2Places(), user, CTX)
    expect(V2.rows.some((r) => r.id === role2('added1'))).toBe(true)
    expect(s).toMatchObject({ relinked: 0, orphaned: 0, resolved: 0 })
    expect(user.links.size + user.orphans.size).toBe(0)
  })

  it('CU-RC-14 RC-14 a queued report on a removed id is not touched [REQ-05][REQ-09]', async () => {
    const user = saved(role1('removedAlone'))
    const report = { clientId: 'r1', placeId: role1('removedAlone'), state: 'queued' }
    user.reports.push(report)
    const before = JSON.stringify(user.reports)
    await reconcile(v2Places(), user, CTX)
    expect(JSON.stringify(user.reports)).toBe(before)
    // and reconcile asks the user store for nothing about reports
    expect(Object.keys(Object.getPrototypeOf(user)).filter((k) => /report|outbox|alert|status/i.test(k))).toEqual([])
  })

  it('CU-RC-15 RC-15 running twice: the second run changes nothing [REQ-05][REQ-09]', async () => {
    const ids = ['moved20', 'moved200', 'renamed', 'charmTrail1', 'removedAlone', 'artworkAlsoWriters1', 'removedTwoCandidates', 'layerMoved'].map(role1)
    const user = saved(...ids)
    await reconcile(v2Places(), user, CTX)
    const snap = JSON.stringify({ v: [...user.visited], o: [...user.orphans], l: [...user.links] })
    const second = await reconcile(v2Places(), user, { dataVersion: CTX.dataVersion, now: 99999 })
    expect(JSON.stringify({ v: [...user.visited], o: [...user.orphans], l: [...user.links] })).toBe(snap)
    expect(second).toMatchObject({ refreshed: 0, relinked: 0, needsConfirm: 0, orphaned: 0, resolved: 0 })
  })

  it('CU-RC-16 RC-16 1,300 tracked ids are asked for in chunks of 500 or fewer [REQ-05][REQ-09]', async () => {
    const user = new MemUser()
    for (let i = 0; i < 1300; i++) user.mark('visited', { placeId: `gone-${i}`, name: `Gone ${i}`, layer: 'rocks', lat5: 5000000 + i * 10, lon5: -100000 }, '2026-11-02')
    const places = new MemPlaces(V2.layers, [], {})
    const s = await reconcile(places, user, CTX)
    expect(places.byIdsCalls.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...places.byIdsCalls)).toBeLessThanOrEqual(500)
    expect(s.orphaned).toBe(1300)
  })
})

describe('reconcile: the thresholds', () => {
  const snap = (name: string): PlaceSnap => ({ placeId: 'x', name, layer: 'rocks', lat5: 5100000, lon5: -100000 })
  /** A row north of the snapshot by about `m` metres. */
  const north = (m: number, name: string) => ({ name, lat5: 5100000 + Math.round(m / 1.1119), lon5: -100000 })

  it('CU-RC-17 constants are the ones of data.md 7.1 [REQ-05]', () => {
    expect([SAME_PLACE_MAX_M, SAME_NAME_MAX_M, CANDIDATE_RADIUS_M]).toEqual([30, 2000, 150])
  })

  it('CU-RC-18 a different name is the same place within 30 m and another place beyond (29 and 31 m) [REQ-05][REQ-09]', () => {
    expect(judge(snap('A'), north(29, 'B'))).toBe('SAME')
    expect(judge(snap('A'), north(31, 'B'))).toBe('REUSED')
  })

  it('CU-RC-19 the same name is the same place up to 2 km and a different place beyond (1,999 and 2,001 m) [REQ-05][REQ-09]', () => {
    expect(judge(snap('St Mary’s Church'), north(1999, 'st marys church'))).toBe('SAME')
    expect(judge(snap('St Mary’s Church'), north(2001, 'st marys church'))).toBe('REUSED')
  })

  it('CU-RC-20 a missing row is REMOVED [REQ-05]', () => {
    expect(judge(snap('A'), null)).toBe('REMOVED')
  })

  it('CU-RC-21 candidates are searched within 150 m: 149 m is found, 151 m is not [REQ-05][REQ-09]', async () => {
    for (const [m, expectRelink] of [[149, true], [151, false]] as const) {
      const user = new MemUser()
      user.mark('visited', snap('Old Stone'), '2026-11-02')
      const cand: PlaceRow = { n: 1, id: 'cand', layer: 0, tier: 1, access: 2, approx: null, photos: 0, ...north(m, 'Old Stone'), kind: null, grade: null, place: null, seen: null }
      await reconcile(new MemPlaces([{ idx: 0, key: 'rocks' }], [cand], {}), user, CTX)
      expect(user.links.has('x'), `${m} m`).toBe(expectRelink)
    }
  })
})
