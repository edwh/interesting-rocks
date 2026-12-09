import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CATALOGUE_PATH, UX_PATH, extractAll, extractText, renderCatalogue } from './extract-text.mjs'

const doc = [
  '# A screen',
  '',
  '| key (prefix `start.`) | text |',
  '|---|---|',
  '| `title` | Interesting Rocks |',
  '| `pct` | Ready… {pct}% |',
  '',
  'Some prose with a | bar.',
  '',
  '| key | text |',
  '|---|---|',
  '| `mail.body` | First line:\\n{link} |',
  '| `common.or` | this \\| that |',
  '',
  '| Constant | Value |',
  '|---|---|',
  '| `MAP` | `/` |',
].join('\n')

test('ST-TEXT-01 word tables give prefixed keys in document order, line breaks and bars [REQ-15]', () => {
  const { entries, errors } = extractText(doc)
  assert.deepEqual(errors, [])
  assert.deepEqual(entries, [
    ['start.title', 'Interesting Rocks'],
    ['start.pct', 'Ready… {pct}%'],
    ['mail.body', 'First line:\n{link}'],
    ['common.or', 'this | that'],
  ])
})

test('ST-TEXT-02 a key repeated with different text fails, with the same text it is kept once [REQ-15]', () => {
  const same = extractText(doc + '\n\n| key (prefix `start.`) | text |\n|---|---|\n| `title` | Interesting Rocks |\n')
  assert.deepEqual(same.errors, [])
  assert.equal(same.entries.length, 4)
  const differ = extractText(doc + '\n\n| key (prefix `start.`) | text |\n|---|---|\n| `title` | Other words |\n')
  assert.equal(differ.errors.length, 1)
  assert.match(differ.errors[0], /start\.title has different text from line 5/)
})

test('ST-TEXT-03 malformed rows are errors, not silently dropped [REQ-15]', () => {
  const bad = extractText('| key | text |\n|---|---|\n| title | No backticks |\n| `Bad.Key` | x |\n| `a.b` |  |\n')
  assert.equal(bad.errors.length, 3)
  assert.equal(bad.entries.length, 0)
})

test('ST-TEXT-04 the committed catalogue equals a fresh extraction of ux.md and the format words [REQ-15]', () => {
  const { entries, errors } = extractAll()
  assert.deepEqual(errors, [])
  assert.equal(readFileSync(CATALOGUE_PATH, 'utf8'), renderCatalogue(entries))
})

test('ST-TEXT-05 keys from ux.md tables and keys ux.md mentions in its prose are in the catalogue [REQ-15]', () => {
  const catalogue = JSON.parse(readFileSync(CATALOGUE_PATH, 'utf8'))
  const keys = Object.keys(catalogue)
  for (const k of ['start.title', 'card.community.found_many', 'mail.signin.body', 'common.close', 'error.rate_other'])
    assert.ok(k in catalogue, `${k} missing`)
  assert.equal(catalogue['mail.signin.body'].includes('\n{link}\n\n'), true)

  // Every backticked dotted name in ux.md whose first part is a catalogue area must name a key, a plural pair, a
  // group of keys, a wildcard that matches, or (for shorthand inside a screen's own table) a key ending with it.
  const md = readFileSync(UX_PATH, 'utf8')
  const areas = new Set(keys.map((k) => k.split('.')[0]))
  const refs = new Set([...md.matchAll(/`([a-z][a-z0-9_]*(?:\.[a-z0-9_*]+)+)`/g)].map((m) => m[1]))
  const unresolved = [...refs].filter((r) => {
    if (!areas.has(r.split('.')[0])) return false
    if (r in catalogue) return false
    if (r.includes('*')) {
      const re = new RegExp('^' + r.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$')
      return !keys.some((k) => re.test(k))
    }
    return !keys.some((k) => k === `${r}_one` || k.startsWith(`${r}.`) || k.endsWith(`.${r}`))
  })
  assert.deepEqual(unresolved, [])
})
