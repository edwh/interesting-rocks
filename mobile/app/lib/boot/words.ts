// The few start-up words the catalogue (core/text/en-GB.json) does not have yet. Each has the key it should have
// and a plain fallback; the catalogue's text wins as soon as the key exists. Listed in the build result so the
// text task can add them.
import { hasText, t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'

export interface Word {
  key: string
  fallback: string
}

export const BOOT_WORDS = {
  userdb_memory: {
    key: 'start.userdb_memory',
    fallback: 'Your visited places and list cannot be saved right now, so changes will be lost when the app closes. Nothing already saved has been touched.',
  },
  pins_failed: { key: 'start.pins_failed', fallback: 'The place layer could not be loaded.' },
  pins_retry: { key: 'start.pins_retry', fallback: 'Try again' },
} as const satisfies Record<string, Word>

export function bootText(w: Word): string {
  return hasText(w.key) ? t(w.key as TextKey) : w.fallback
}
