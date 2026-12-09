#!/usr/bin/env node
// The requirement matrix (testing.md section 10, as built). It reads the requirement ids from
// docs/app/requirements.md, finds every test title in core/, mobile/ (app, e2e and the plugins' Kotlin tests),
// scripts/app/, scripts/layers/ and server/, and counts the [REQ-nn] tags (Kotlin writes REQ-nn without brackets) by
// level. The level is the prefix of the test id that starts the title (CU, AU, CT, SV, JV, RB, DB, ST, BE, EM); a
// title without one counts as "other". A skipped, todo or fixme test is not counted. Test groups (describe) are not
// tests, and neither is a test call written inside a string, template, comment or regular expression (a fixture
// file a test writes). A tag is a REQ-nn inside square brackets; a REQ-nn in the prose of a title is not one.
//
//   node scripts/app/check-matrix.mjs [--root DIR] [--json]
//
// Exit 1 when a requirement that is built (BUILT: REQ-01 to REQ-15, milestones 1 to 4) has no tagged test, or when a
// tag names a requirement that requirements.md does not list, or when a test file that imports only fakes carries a
// tag other than REQ-15 (a test of the test equipment proves no product requirement); 0 otherwise. Not yet done (testing.md 10): per-level
// minimums from docs/app/test-matrix.json, named anchor ids, and reading test-results/ to see the tests ran and
// passed.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The requirements milestone 1 ("the map in your pocket") must show proof for. */
export const M1 = ['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04', 'REQ-05', 'REQ-06', 'REQ-09', 'REQ-13', 'REQ-15']
/** The requirements built so far (milestones 1 to 4): each must show a tagged test. */
export const BUILT = Array.from({ length: 15 }, (_, i) => `REQ-${String(i + 1).padStart(2, '0')}`)
export const LEVELS = ['CU', 'AU', 'CT', 'SV', 'JV', 'RB', 'DB', 'ST', 'BE', 'EM', 'other']
const SCAN = ['core', 'mobile', 'scripts/app', 'scripts/layers', 'server']
const SKIP_DIRS = new Set(['node_modules', '.git', '.nuxt', '.output', '.output-e2e', 'build', 'dist', '.gradle', 'test-results', '.data'])
const SKIPPED_MODIFIERS = new Set(['skip', 'todo', 'fixme', 'skipIf', 'runIf'])
const TAG = /\bREQ-(\d{2})\b/g
const BRACKETS = /\[([^\]]*)\]/g

/**
 * The requirement tags of a title (testing.md 2.1): REQ-nn inside square brackets ([REQ-03], or [REQ-06, REQ-13]);
 * Kotlin titles cannot hold brackets and write a bare REQ-nn. A REQ-nn in the prose of a TypeScript or Go title is
 * not a tag (review 2, TQ-06: "(REQ-01 to REQ-15)" in a title counted as REQ-01 coverage).
 */
export function tagsOf(title, lang) {
  const parts = lang === 'kt' ? [title] : [...title.matchAll(BRACKETS)].map((b) => b[1])
  return [...new Set(parts.flatMap((p) => [...p.matchAll(TAG)].map((t) => `REQ-${t[1]}`)))]
}

/** [{ id: 'REQ-01', name: 'Stack' }] from the rows of the requirements table. */
export function parseRequirements(md) {
  const out = []
  for (const m of md.matchAll(/^\|\s*(REQ-\d{2})\s+([^|]*?)\s*\|/gm)) out.push({ id: m[1], name: m[2] })
  return out
}

/** The level of a test title: the prefix of its id when it is a known one, otherwise "other". */
export function levelOf(title) {
  const m = /^([A-Z]{2})-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d+\b/.exec(title.trim())
  return m && LEVELS.includes(m[1]) ? m[1] : 'other'
}

/** Reads a quoted string starting at src[i] (the quote); returns [text, index after the closing quote] or null. */
function readString(src, i) {
  const q = src[i]
  if (q !== "'" && q !== '"' && q !== '`') return null
  let s = ''
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j]
    if (c === '\\') { s += src[j + 1] ?? ''; j++; continue }
    if (c === q) return [s, j + 1]
    if (c === '\n' && q !== '`') return null
    s += c
  }
  return null
}

const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await'])

/**
 * The source with the insides of strings, template text, comments and regular expressions blanked (the same length,
 * newlines kept), so that a test call written inside one, such as a fixture file a test writes, is not taken for a
 * test (review 2, TQ-06). The quotes themselves stay, and so does the code inside a template's ${...}.
 */
export function codeOnly(src) {
  const out = src.split('')
  const n = src.length
  const blank = (a, b) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' '
  }
  const holes = [] // the brace depth at which each open ${ closes
  let depth = 0
  let prev = '' // the last token of code: a punctuation character or a whole word
  /** Template text from j up to its end or the next ${; returns where code goes on. */
  const template = (j) => {
    const from = j
    for (; j < n; j++) {
      if (src[j] === '\\') { j++; continue }
      if (src[j] === '`') { blank(from, j); prev = 'x'; return j + 1 }
      if (src[j] === '$' && src[j + 1] === '{') { blank(from, j); holes.push(depth); prev = '('; return j + 2 }
    }
    blank(from, n)
    return n
  }
  let i = 0
  while (i < n) {
    const c = src[i]
    const d = src[i + 1]
    if (c === '/' && d === '/') {
      const e = src.indexOf('\n', i)
      const end = e < 0 ? n : e
      blank(i, end)
      i = end
    } else if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2)
      const end = e < 0 ? n : e + 2
      blank(i, end)
      i = end
    } else if (c === "'" || c === '"') {
      let j = i + 1
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
      blank(i + 1, j)
      prev = 'x'
      i = j + 1
    } else if (c === '`') {
      i = template(i + 1)
    } else if (c === '}' && holes.length && holes[holes.length - 1] === depth) {
      holes.pop()
      i = template(i + 1)
    } else if (c === '/' && (prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORD.has(prev))) {
      let j = i + 1
      let inClass = false
      for (; j < n && src[j] !== '\n'; j++) {
        if (src[j] === '\\') { j++; continue }
        if (src[j] === '[') inClass = true
        else if (src[j] === ']') inClass = false
        else if (src[j] === '/' && !inClass) break
      }
      if (j < n && src[j] === '/') {
        blank(i + 1, j)
        prev = 'x'
        i = j + 1
      } else {
        prev = '/'
        i++
      }
    } else if (/[\w$]/.test(c)) {
      let j = i
      while (j < n && /[\w$]/.test(src[j])) j++
      prev = src.slice(i, j)
      i = j
    } else {
      if (c === '{') depth++
      else if (c === '}') depth--
      if (!/\s/.test(c)) prev = c
      i++
    }
  }
  return out.join('')
}

/** Skips a balanced (...) group starting at src[i] === '('; returns the index after it, or -1. */
function skipParens(src, i) {
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '(') depth++
    else if (src[j] === ')' && --depth === 0) return j + 1
  }
  return -1
}

/** Test titles in one source file: [{ title, skipped }]. lang is 'ts' (TypeScript and Node), 'go' or 'kt'. */
export function extractTitles(src, lang) {
  const out = []
  if (lang === 'go') {
    for (const m of src.matchAll(/\bt\.Run\(\s*"((?:\\.|[^"\\])*)"/g)) out.push({ title: m[1].replace(/\\(.)/g, '$1'), skipped: false })
    return out
  }
  if (lang === 'kt') {
    for (const m of src.matchAll(/\bfun\s+`([^`]+)`/g)) {
      const before = src.slice(0, m.index)
      const head = before.slice(Math.max(before.lastIndexOf('}'), before.lastIndexOf('{')) + 1)
      out.push({ title: m[1], skipped: /@Ignore\b/.test(head) })
    }
    return out
  }
  // Calls are found in the code alone (not in strings or comments); the title is read from the source.
  const code = codeOnly(src)
  const call = /(?<![.\w$])(it|test)((?:\.[A-Za-z]+)*)\(/g
  for (let m; (m = call.exec(code)); ) {
    const mods = m[2].split('.').filter(Boolean)
    if (mods.includes('describe') || mods.includes('step') || mods.includes('use') || mods.includes('extend')) continue
    let i = m.index + m[0].length
    if (mods.includes('each') || mods.includes('for')) {
      i = skipParens(code, i - 1)
      if (i < 0 || code[i] !== '(') continue
      i++
    }
    while (/\s/.test(src[i] ?? '')) i++
    const str = readString(src, i)
    if (!str) continue
    out.push({ title: str[0], skipped: mods.some((x) => SKIPPED_MODIFIERS.has(x)) })
  }
  return out
}

const RUNNER = /^(vitest|node:|@vue\/test-utils$|@playwright\/test$)/
const FAKE = /(^|\/)(fakes?|fake-[\w-]+)(\.[mc]?[jt]s)?$/

/** The modules a TypeScript or Node source imports at run time (import type is left out: it runs nothing). */
export function importsOf(src) {
  const code = codeOnly(src)
  const out = []
  for (const m of code.matchAll(/(?:^|[;\n])\s*(import|export)\b(\s+type\b)?(?:[^;'"`]*?\bfrom\s*|\s*)(['"])/g)) {
    if (m[2]) continue
    const str = readString(src, m.index + m[0].length - 1)
    if (str) out.push(str[0])
  }
  return out
}

/**
 * True when a test file imports nothing but test runners and fakes: it can only test the fakes, which are test
 * equipment, so it may carry no requirement but REQ-15 (review 2, TQ-07).
 */
export function testsOnlyFakes(src) {
  const mods = importsOf(src).filter((p) => !RUNNER.test(p))
  return mods.length > 0 && mods.every((p) => FAKE.test(p))
}

function langOf(path) {
  if (/\.(test\.(ts|mts|js|mjs)|e2e\.ts)$/.test(path)) return 'ts'
  if (path.endsWith('_test.go')) return 'go'
  if (path.endsWith('.kt') && /(^|\/)src\/test\//.test(path)) return 'kt'
  return null
}

function* walk(dir) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(join(dir, e.name)) }
    else if (e.isFile()) yield join(dir, e.name)
  }
}

/** Counts the tagged tests under root. */
export function matrix(root) {
  const reqs = parseRequirements(readFileSync(join(root, 'docs/app/requirements.md'), 'utf8'))
  const known = new Set(reqs.map((r) => r.id))
  const byReq = Object.fromEntries(reqs.map((r) => [r.id, { ...Object.fromEntries(LEVELS.map((l) => [l, 0])), total: 0 }]))
  const unknown = []
  const fakeOnly = []
  let skipped = 0
  let tests = 0
  for (const top of SCAN) {
    for (const file of walk(join(root, top))) {
      const rel = relative(root, file).split('\\').join('/')
      const lang = langOf(rel)
      if (!lang) continue
      const src = readFileSync(file, 'utf8')
      const ofFakes = lang === 'ts' && testsOnlyFakes(src)
      for (const { title, skipped: isSkipped } of extractTitles(src, lang)) {
        const tags = tagsOf(title, lang)
        if (!tags.length) continue
        if (isSkipped) { skipped++; continue }
        tests++
        const level = levelOf(title)
        for (const tag of tags) {
          if (!known.has(tag)) { unknown.push({ tag, file: rel, title }); continue }
          if (ofFakes && tag !== 'REQ-15') { fakeOnly.push({ tag, file: rel, title }); continue }
          byReq[tag][level]++
          byReq[tag].total++
        }
      }
    }
  }
  const missing = BUILT.filter((id) => !byReq[id] || byReq[id].total === 0)
  return { reqs, byReq, missing, unknown, fakeOnly, skipped, tests }
}

function main(argv) {
  const rootArg = argv.indexOf('--root')
  const root = rootArg >= 0 ? argv[rootArg + 1] : fileURLToPath(new URL('../..', import.meta.url))
  const m = matrix(root)
  if (argv.includes('--json')) {
    console.log(JSON.stringify(m, null, 2))
  } else {
    console.log('Tagged tests per requirement and level (* = built, so it must have one):')
    for (const r of m.reqs) {
      const c = m.byReq[r.id]
      const levels = LEVELS.filter((l) => c[l]).map((l) => `${l} ${c[l]}`).join('  ')
      const mark = BUILT.includes(r.id) ? '*' : ' '
      console.log(`${mark} ${r.id} ${r.name.padEnd(22)} ${String(c.total).padStart(4)}  ${levels || (BUILT.includes(r.id) ? 'no test' : '-')}`)
    }
    console.log(`${m.tests} tagged tests; ${m.skipped} skipped ones not counted`)
  }
  for (const id of m.missing) console.error(`check-matrix: ${id} is built but no test carries [${id}]: no test`)
  for (const u of m.unknown) console.error(`check-matrix: ${u.file}: "${u.title}" names ${u.tag}, which docs/app/requirements.md does not list`)
  for (const u of m.fakeOnly) console.error(`check-matrix: ${u.file}: "${u.title}" names ${u.tag}, but the file imports only fakes, which no product change can make fail: tag it [REQ-15]`)
  return m.missing.length || m.unknown.length || m.fakeOnly.length ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
