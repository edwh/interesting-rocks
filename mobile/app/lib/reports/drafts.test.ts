import { beforeEach, describe, expect, it } from 'vitest'
import type { UserStore } from '@rocks/core/ports'
import { emptyDraft } from '@rocks/core/reports'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { DraftStore, claimDrafts, draftPhotoFiles, forgetAccountDrafts, newDraftState, type DraftState } from './drafts'

let user: UserStore
let drafts: DraftStore
beforeEach(async () => {
  user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), 1000)
  drafts = new DraftStore(user)
})

const place = { id: 'plaques-1', layer: 'plaques', name: 'Blue plaque', pos: [51.5073, -0.1276] as const }
const ID1 = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e51'
const ID2 = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e52'
const ID3 = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e53'
/** Two accounts on one phone (their syncIds); the drafts of the older tests are the first's. */
const A = 'sync-a'
const B = 'sync-b'

function state(over: Partial<DraftState> = {}): DraftState {
  return { ...newDraftState({ id: ID1, place, day: '2026-12-08', nowMs: 5000 }), ...over }
}
const mine = (over: Partial<DraftState> = {}): DraftState => state({ account: A, ...over })

describe('DraftStore: a draft is kept per place in the user database', () => {
  it('AU-DRAFT-01 a saved draft reopens with every field [REQ-08]', async () => {
    const s = mine({ alsoVisited: false, draft: { ...emptyDraft(), outcome: 'found', condition: 'fair', needs: ['clean'], access: 'limited', note: 'moss', details: [{ field: 'name', text: 'Lovelace House' }], position: { lat: 51.6, lon: -0.1, method: 'map' } } })
    await drafts.put(s)
    expect(await drafts.get('plaques-1', A)).toEqual(s)
  })

  it('AU-DRAFT-02 a place with no draft gives null [REQ-08]', async () => {
    expect(await drafts.get('nothing-1', A)).toBeNull()
  })

  it('AU-DRAFT-03 dropping a draft forgets it, and a second drop does nothing [REQ-08]', async () => {
    await drafts.put(mine())
    await drafts.drop('plaques-1', A)
    expect(await drafts.get('plaques-1', A)).toBeNull()
    await expect(drafts.drop('plaques-1', A)).resolves.toBeUndefined()
  })

  it('AU-DRAFT-04 one draft per place: saving again replaces it and keeps its id [REQ-08]', async () => {
    await drafts.put(mine())
    await drafts.put(mine({ draft: { ...emptyDraft(), note: 'second' } }))
    const list = await drafts.list(A)
    expect(list).toHaveLength(1)
    expect(list[0]?.draft.note).toBe('second')
    expect(list[0]?.id).toBe(ID1)
  })

  it('AU-DRAFT-05 the list holds every place\'s draft, newest first, and not the dropped ones [REQ-08]', async () => {
    await drafts.put(mine({ updatedAt: 100 }))
    await drafts.put(mine({ id: ID2, place: { ...place, id: 'wells-2' }, updatedAt: 300 }))
    await drafts.put(mine({ id: ID3, place: { ...place, id: 'rocks-3' }, updatedAt: 200 }))
    await drafts.drop('rocks-3', A)
    expect((await drafts.list(A)).map((d) => d.place.id)).toEqual(['wells-2', 'plaques-1'])
  })

  it('AU-DRAFT-06 a stored value that is not a draft is ignored, not an error; a draft is never kept without an account [REQ-08]', async () => {
    await user.setSetting(`reports.draft.plaques-1@${A}`, '{broken')
    await user.setSetting(`reports.draft.wells-2@${A}`, '{"v":9}')
    expect(await drafts.get('plaques-1', A)).toBeNull()
    expect(await drafts.list(A)).toEqual([])
    await expect(drafts.put(state())).rejects.toThrow(RangeError)
  })

  it('AU-DRAFT-08 a draft is the account\'s that kept it: two accounts each keep one for the same place, neither overwrites the other, and each sees only its own; one of no account is nobody\'s [REQ-08][REQ-14]', async () => {
    await drafts.put(state({ account: A, draft: { ...emptyDraft(), note: 'first person' } }))
    await drafts.put(state({ id: ID2, account: B, draft: { ...emptyDraft(), note: 'second person' } }))
    expect((await drafts.get('plaques-1', A))?.draft.note).toBe('first person')
    expect((await drafts.get('plaques-1', B))?.draft.note).toBe('second person')
    expect((await drafts.list(A)).map((d) => d.id)).toEqual([ID1])
    expect((await drafts.list(B)).map((d) => d.id)).toEqual([ID2])
    expect(await drafts.get('plaques-1', null)).toBeNull()
    expect(await drafts.list(null)).toEqual([])
    // a draft kept by 0.6.0 or before (one setting per place, no account) is shown to nobody until it is given an account
    await user.setSetting('reports.draft.wells-2', JSON.stringify(state({ id: ID3, place: { ...place, id: 'wells-2' } })))
    expect(await drafts.get('wells-2', A)).toBeNull()
    expect((await drafts.list(A)).map((d) => d.id)).toEqual([ID1])
    // dropping one account's draft leaves the other's
    await drafts.drop('plaques-1', A)
    expect(await drafts.get('plaques-1', A)).toBeNull()
    expect((await drafts.get('plaques-1', B))?.id).toBe(ID2)
    // every draft on the phone, whoever kept it, still names its photo files (the start-up sweep keeps them)
    expect((await drafts.listAll()).map((d) => d.id).sort()).toEqual([ID2, ID3].sort())
  })

  it('AU-DRAFT-09 the drafts kept by 0.6.0 and before are given to one account, each under its own key; one where that account already keeps a newer draft gives way to it [REQ-08][REQ-14]', async () => {
    await user.setSetting('reports.draft.plaques-1', JSON.stringify(state({ updatedAt: 100 })))
    await user.setSetting('reports.draft.wells-2', JSON.stringify(state({ id: ID2, place: { ...place, id: 'wells-2' }, updatedAt: 200 })))
    await drafts.put(state({ id: ID3, place: { ...place, id: 'wells-2' }, account: A, updatedAt: 300 }))
    expect(await claimDrafts(user, A)).toBe(2)
    expect((await drafts.get('plaques-1', A))?.id).toBe(ID1)
    expect((await drafts.get('wells-2', A))?.id).toBe(ID3)
    expect((await drafts.listAll()).map((d) => d.account)).toEqual([A, A])
    expect(await user.getSetting('reports.draft.plaques-1')).toBe('')
    // nothing left to give: a second account gets none
    expect(await claimDrafts(user, B)).toBe(0)
    expect(await drafts.list(B)).toEqual([])
  })

  it('AU-DRAFT-10 an account deleted: its drafts go, and the names of their photo files are given back to be deleted; another account\'s stay [REQ-08][REQ-14]', async () => {
    const photo = { id: ID3, source: 'camera' as const, width: 10, height: 10, pos: null, send: false, takenDay: '2026-12-08', file: `${ID3}.jpg` }
    await drafts.put(state({ account: A, photos: [photo] }))
    await drafts.put(state({ id: ID2, account: B, photos: [{ ...photo, id: ID2, file: `${ID2}.jpg` }] }))
    expect(await forgetAccountDrafts(user, A)).toEqual([`${ID3}.jpg`])
    expect(await drafts.list(A)).toEqual([])
    expect((await drafts.list(B)).map((d) => d.id)).toEqual([ID2])
    expect(await draftPhotoFiles(user)).toEqual(new Set([`${ID2}.jpg`]))
  })

  it('AU-DRAFT-07 a new draft state starts empty, dated by the caller, ticked to mark visited [REQ-08]', () => {
    const s = newDraftState({ id: ID1, place, day: '2026-12-08', nowMs: 5000 })
    expect(s).toMatchObject({ v: 1, id: ID1, day: '2026-12-08', alsoVisited: true, updatedAt: 5000 })
    expect(s.draft).toEqual(emptyDraft())
  })
})
