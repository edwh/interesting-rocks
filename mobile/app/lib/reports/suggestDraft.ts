// The Suggest a data source form, kept when the screen is left (ux.md S-22: "the form is kept as a draft if closed"). One setting,
// `suggest.draft`, holding the form and the client id of the suggestion it would become, so sending it twice is one suggestion.
import type { UserStore } from '@rocks/core/ports'
import { emptySuggestionForm, type SuggestionForm } from '@rocks/core/sync'

export const SUGGEST_DRAFT_KEY = 'suggest.draft'

export interface SuggestionDraft {
  id: string
  form: SuggestionForm
}

export class SuggestionDrafts {
  private readonly store: Pick<UserStore, 'getSetting' | 'setSetting'>
  constructor(store: Pick<UserStore, 'getSetting' | 'setSetting'>) {
    this.store = store
  }

  async get(): Promise<SuggestionDraft | null> {
    const text = await this.store.getSetting(SUGGEST_DRAFT_KEY)
    if (text === null || text === '') return null
    try {
      const v = JSON.parse(text) as { id?: unknown; form?: unknown }
      if (typeof v.id !== 'string' || v.form === null || typeof v.form !== 'object') return null
      return { id: v.id, form: { ...emptySuggestionForm(), ...(v.form as Partial<SuggestionForm>) } }
    } catch {
      return null
    }
  }

  async put(d: SuggestionDraft): Promise<void> {
    await this.store.setSetting(SUGGEST_DRAFT_KEY, JSON.stringify(d))
  }

  async clear(): Promise<void> {
    if ((await this.store.getSetting(SUGGEST_DRAFT_KEY)) !== null) await this.store.setSetting(SUGGEST_DRAFT_KEY, '')
  }
}
