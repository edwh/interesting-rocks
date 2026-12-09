/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FOLD_VERSION, fold } from './fold'

// The table is shared with the native tests: core/fixtures/places/fold-vectors.json.
const VECTORS: ReadonlyArray<{ input: string; folded: string }> = JSON.parse(
  readFileSync(new URL('../../fixtures/places/fold-vectors.json', import.meta.url), 'utf8'),
)

describe('fold', () => {
  it('CU-FOLD-01 every vector folds to its stated value [REQ-04]', () => {
    for (const { input, folded } of VECTORS) expect(fold(input), input).toBe(folded)
  })

  it('CU-FOLD-02 folding twice gives the same text as folding once [REQ-04]', () => {
    for (const { input } of VECTORS) expect(fold(fold(input))).toBe(fold(input))
  })

  it('CU-FOLD-03 the version is the number the database records [REQ-04]', () => {
    expect(FOLD_VERSION).toBe(1)
  })

  it('CU-FOLD-04 the Turkish dotted capital I folds to i whatever the locale [REQ-04]', () => {
    // toLowerCase is locale independent in JavaScript; the accent is removed first so the result is 'i'
    expect(fold('İ')).toBe('i')
    expect(fold('I')).toBe('i')
  })

  it('CU-FOLD-05 final sigma and dotless i agree with their ordinary forms [REQ-04]', () => {
    expect(fold('ΟΔΟΣ')).toBe(fold('οδοσ'))
    expect(fold('ı')).toBe('i')
  })

  it('CU-FOLD-06 empty and blank text fold to the empty string [REQ-04]', () => {
    expect(fold('')).toBe('')
    expect(fold(' \t\n ')).toBe('')
  })
})
