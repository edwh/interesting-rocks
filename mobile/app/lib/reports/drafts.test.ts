import { beforeEach, describe, expect, it } from 'vitest'
import type { UserStore } from '@rocks/core/ports'
import { emptyDraft } from '@rocks/core/reports'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { DraftStore, newDraftState, type DraftState } from './drafts'

let user: UserStore
let drafts: DraftStore
beforeEach(async () => {
  user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), 1000)
  drafts = new DraftStore(user)
})

const place = { id: 'plaques-1', layer: 'plaques', name: 'Blue plaque', pos: [51.5073, -0.1276] as const }
const ID1 = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e51'

function state(over: Partial<DraftState> = {}): DraftState {
  return { ...newDraftState({ id: ID1, place, day: '2026-12-08', nowMs: 5000 }), ...over }
}

describe('DraftStore: a draft is kept per place in the user database', () => {
  it('AU-DRAFT-01 a saved draft reopens with every field [REQ-08]', async () => {
    const s = state({ alsoVisited: false, draft: { ...emptyDraft(), outcome: 'found', condition: 'fair', needs: ['clean'], access: 'limited', note: 'moss', details: [{ field: 'name', text: 'Lovelace House' }], position: { lat: 51.6, lon: -0.1, method: 'map' } } })
    await drafts.put(s)
    expect(await drafts.get('plaques-1')).toEqual(s)
  })

  it('AU-DRAFT-02 a place with no draft gives null [REQ-08]', async () => {
    expect(await drafts.get('nothing-1')).toBeNull()
  })

  it('AU-DRAFT-03 dropping a draft forgets it, and a second drop does nothing [REQ-08]', async () => {
    await drafts.put(state())
    await drafts.drop('plaques-1')
    expect(await drafts.get('plaques-1')).toBeNull()
    await expect(drafts.drop('plaques-1')).resolves.toBeUndefined()
  })

  it('AU-DRAFT-04 one draft per place: saving again replaces it and keeps its id [REQ-08]', async () => {
    await drafts.put(state())
    await drafts.put(state({ draft: { ...emptyDraft(), note: 'second' } }))
    const list = await drafts.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.draft.note).toBe('second')
    expect(list[0]?.id).toBe(ID1)
  })

  it('AU-DRAFT-05 the list holds every place\'s draft, newest first, and not the dropped ones [REQ-08]', async () => {
    await drafts.put(state({ updatedAt: 100 }))
    await drafts.put(state({ id: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e52', place: { ...place, id: 'wells-2' }, updatedAt: 300 }))
    await drafts.put(state({ id: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e53', place: { ...place, id: 'rocks-3' }, updatedAt: 200 }))
    await drafts.drop('rocks-3')
    expect((await drafts.list()).map((d) => d.place.id)).toEqual(['wells-2', 'plaques-1'])
  })

  it('AU-DRAFT-06 a stored value that is not a draft is ignored, not an error [REQ-08]', async () => {
    await user.setSetting('reports.draft.plaques-1', '{broken')
    await user.setSetting('reports.draft.wells-2', '{"v":9}')
    expect(await drafts.get('plaques-1')).toBeNull()
    expect(await drafts.list()).toEqual([])
  })

  it('AU-DRAFT-07 a new draft state starts empty, dated by the caller, ticked to mark visited [REQ-08]', () => {
    const s = newDraftState({ id: ID1, place, day: '2026-12-08', nowMs: 5000 })
    expect(s).toMatchObject({ v: 1, id: ID1, day: '2026-12-08', alsoVisited: true, updatedAt: 5000 })
    expect(s.draft).toEqual(emptyDraft())
  })
})
