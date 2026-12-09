import { describe, expect, it } from 'vitest'
import { openFixtureStores } from './testing/fixtureStores'

describe('the fixture stores other tests use', () => {
  it('AU-FIX-01 the places of fixture v1 and an empty user database are ready to ask [REQ-15]', async () => {
    const { places, user, fixture } = await openFixtureStores('v1', 7)
    expect(places.info.dataVersion).toBe(fixture.manifest.dataVersion)
    expect((await places.box({ la0: 4980000, la1: 6100000, lo0: -1070000, lo1: 200000 }, {}, 5000)).rows).toHaveLength(fixture.manifest.counts.places)
    expect(await user.visitedIds()).toEqual(new Set())
    await user.wipeAll()
  })
})
