/// <reference types="node" />
import { spawnSync } from 'node:child_process'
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

describe('fold in another process', () => {
  it('CU-FOLD-07 every vector folds the same under the Turkish locale and another time zone, as the build script runs it [REQ-04][REQ-15]', () => {
    // the data build runs fold.ts directly under Node, whatever locale the machine has (data.md 4.3)
    const script = `import { fold } from ${JSON.stringify(new URL('./fold.ts', import.meta.url).href)};
      const v = ${JSON.stringify(VECTORS)};
      process.stdout.write(JSON.stringify(v.map((x) => fold(x.input))));`
    const r = spawnSync(process.execPath, ['--input-type=module', '--disable-warning=ExperimentalWarning', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'tr_TR.UTF-8', LANG: 'tr_TR.UTF-8', TZ: 'Pacific/Auckland' },
    })
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual(VECTORS.map((x) => x.folded))
  })
})
