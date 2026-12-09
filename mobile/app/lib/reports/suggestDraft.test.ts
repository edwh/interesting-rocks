import { beforeEach, describe, expect, it } from 'vitest'
import type { UserStore } from '@rocks/core/ports'
import { emptySuggestionForm } from '@rocks/core/sync'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { SuggestionDrafts } from './suggestDraft'

let user: UserStore
let drafts: SuggestionDrafts
beforeEach(async () => {
  user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), 1000)
  drafts = new SuggestionDrafts(user)
})

describe('SuggestionDrafts: the form is kept when it is closed', () => {
  it('AU-SUGGDRAFT-01 a saved form is restored with every box [REQ-11]', async () => {
    const form = { ...emptySuggestionForm(), name: 'Trail', covers: 'Devon', layer: 'artwork', format: 'csv' as const, licence: 'ogl' as const, why: 'photos', contactOk: true }
    await drafts.put({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e60', form })
    expect(await drafts.get()).toEqual({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e60', form })
  })

  it('AU-SUGGDRAFT-02 no draft gives null, and clearing forgets it [REQ-11]', async () => {
    expect(await drafts.get()).toBeNull()
    await drafts.put({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e60', form: emptySuggestionForm() })
    await drafts.clear()
    expect(await drafts.get()).toBeNull()
  })

  it('AU-SUGGDRAFT-03 a stored value that is not a form is ignored [REQ-11]', async () => {
    await user.setSetting('suggest.draft', '{"id":1}')
    expect(await drafts.get()).toBeNull()
    await user.setSetting('suggest.draft', 'nope')
    expect(await drafts.get()).toBeNull()
  })

  it('AU-SUGGDRAFT-04 boxes missing from an older draft take their blank value [REQ-11]', async () => {
    await user.setSetting('suggest.draft', JSON.stringify({ id: '01a25518-8500-7c3a-9d4e-5a1b2c3d4e60', form: { name: 'Only a name' } }))
    expect((await drafts.get())?.form).toEqual({ ...emptySuggestionForm(), name: 'Only a name' })
  })
})
