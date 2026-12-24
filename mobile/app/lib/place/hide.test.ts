import { describe, expect, it } from 'vitest'
import { layerMidSentence } from './hide'
import { t } from '@rocks/core/text'

describe('Hide <layer> (ux.md S-08, Hide)', () => {
  it('AU-HIDE-01 a layer name goes mid-sentence in lower case, unless its second word has a capital too [REQ-04]', () => {
    const cases: [string, string][] = [
      ['Holy wells', 'holy wells'],
      ['Plaques', 'plaques'],
      ["Writers' places", "writers' places"],
      ['Follies, grottoes and hill figures', 'follies, grottoes and hill figures'],
      ['Andy Goldsworthy', 'Andy Goldsworthy'],
      ['Green Men', 'Green Men'],
      ['  Public art ', 'public art'],
    ]
    for (const [name, want] of cases) expect(layerMidSentence(name), name).toBe(want)
    expect(t('card.hide', { layer: layerMidSentence('Holy wells') })).toBe('Hide holy wells')
  })
})
