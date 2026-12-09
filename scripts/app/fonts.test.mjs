// Checks the bundled fonts (ux.md section A, "Fonts to bundle"): the twelve woff2 files and the licence texts are
// present, the total is inside the budget, every file is declared by fonts.css and nothing is loaded from the
// network. A Node test rather than a Vitest one so that the app's type check does not need Node's types.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FONTS = join(ROOT, 'mobile', 'app', 'assets', 'fonts')
const BUDGET = 420_000

const EXPECTED = [
  'newsreader-latin-opsz-normal.woff2',
  'newsreader-latin-ext-opsz-normal.woff2',
  ...[400, 500, 600].flatMap((w) => [`ibm-plex-sans-latin-${w}-normal.woff2`, `ibm-plex-sans-latin-ext-${w}-normal.woff2`]),
  ...[400, 500].flatMap((w) => [`ibm-plex-mono-latin-${w}-normal.woff2`, `ibm-plex-mono-latin-ext-${w}-normal.woff2`]),
].sort()

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** Network font addresses: a font service, or a url() or @import that leaves the app. */
export function networkFontRefs(css) {
  const found = []
  for (const re of [
    /fonts\.(googleapis|gstatic)\.com/gi,
    /use\.typekit\.net|fonts\.bunny\.net|cdn\.jsdelivr\.net\/npm\/@fontsource/gi,
    /url\(\s*['"]?(https?:)?\/\/[^)]*\)/gi,
    /@import\s+(url\()?\s*['"]?(https?:)?\/\//gi,
  ])
    for (const m of css.matchAll(re)) found.push(m[0])
  return found
}

test('ST-FONTS-01 the twelve font files, six Latin and six Latin-extended, and nothing else [REQ-13]', () => {
  const files = readdirSync(FONTS).filter((f) => /\.(woff2?|ttf|otf|eot)$/.test(f)).sort()
  assert.deepEqual(files, EXPECTED)
  assert.equal(files.filter((f) => f.includes('-latin-ext-')).length, 6)
  for (const f of files) assert.deepEqual([...readFileSync(join(FONTS, f)).subarray(0, 4)], [0x77, 0x4f, 0x46, 0x32], `${f} is woff2`)
})

test('ST-FONTS-02 the fonts total under the 420,000 byte budget [REQ-13]', () => {
  const total = EXPECTED.reduce((sum, f) => sum + statSync(join(FONTS, f)).size, 0)
  assert.ok(total < BUDGET, `fonts total ${total} bytes`)
})

test('ST-FONTS-03 the licence texts are there and are the SIL Open Font Licence [REQ-13]', () => {
  for (const name of ['Newsreader-OFL.txt', 'IBM-Plex-Sans-OFL.txt', 'IBM-Plex-Mono-OFL.txt']) {
    const text = readFileSync(join(FONTS, 'LICENSES', name), 'utf8')
    assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/, name)
  }
})

test('ST-FONTS-04 fonts.css declares every file once with swap and a unicode range, and no italics [REQ-13]', () => {
  const css = readFileSync(join(FONTS, 'fonts.css'), 'utf8')
  const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1])
  assert.equal(faces.length, 12)
  const urls = faces.map((f) => /url\('\.\/([^']+)'\)/.exec(f)?.[1]).sort()
  assert.deepEqual(urls, EXPECTED)
  for (const f of faces) {
    assert.match(f, /font-display: swap;/)
    assert.match(f, /font-style: normal;/)
    assert.match(f, /unicode-range: U\+/)
  }
  const families = new Set(faces.map((f) => /font-family: '([^']+)'/.exec(f)?.[1]))
  assert.deepEqual([...families].sort(), ['IBM Plex Mono', 'IBM Plex Sans', 'Newsreader'])
})

test('ST-FONTS-05 no CSS in the app names a network font address [REQ-13]', () => {
  assert.deepEqual(networkFontRefs("@import url('https://fonts.googleapis.com/css2?family=Newsreader');"), [
    'fonts.googleapis.com',
    "url('https://fonts.googleapis.com/css2?family=Newsreader')",
    '@import url(\'https://',
  ])
  assert.equal(networkFontRefs("src: url(//cdn.example/f.woff2)").length, 1)
  assert.deepEqual(networkFontRefs("src: url('./ibm-plex-sans-latin-400-normal.woff2')"), [])
  const files = [
    ...walk(join(ROOT, 'mobile', 'app')).filter((f) => /\.(css|scss|vue|html)$/.test(f)),
    join(ROOT, 'mobile', 'nuxt.config.ts'),
  ]
  const offenders = files.flatMap((f) => networkFontRefs(readFileSync(f, 'utf8')).map((r) => `${relative(ROOT, f)}: ${r}`))
  assert.deepEqual(offenders, [])
})
