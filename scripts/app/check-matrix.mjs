#!/usr/bin/env node
// The requirement matrix (testing.md section 10, as built). It reads the requirement ids from
// docs/app/requirements.md, finds every test title in core/, mobile/ (app, e2e and the plugins' Kotlin tests),
// scripts/app/, scripts/layers/ and server/, and counts the [REQ-nn] tags (Kotlin writes REQ-nn without brackets) by
// level. The level is the prefix of the test id that starts the title (CU, AU, CT, SV, JV, RB, DB, ST, BE, EM); a
// title without one counts as "other". A skipped, todo or fixme test is not counted. Test groups (describe) are not
// tests.
//
//   node scripts/app/check-matrix.mjs [--root DIR] [--json]
//
// Exit 1 when a requirement that is built (BUILT: REQ-01 to REQ-15, milestones 1 to 4) has no tagged test, or when a
// tag names a requirement that requirements.md does not list; 0 otherwise. Not yet done (testing.md 10): per-level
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
  const call = /(?<![.\w$])(it|test)((?:\.[A-Za-z]+)*)\(/g
  for (let m; (m = call.exec(src)); ) {
    const mods = m[2].split('.').filter(Boolean)
    if (mods.includes('describe') || mods.includes('step') || mods.includes('use') || mods.includes('extend')) continue
    let i = m.index + m[0].length
    if (mods.includes('each') || mods.includes('for')) {
      i = skipParens(src, i - 1)
      if (i < 0 || src[i] !== '(') continue
      i++
    }
    while (/\s/.test(src[i] ?? '')) i++
    const str = readString(src, i)
    if (!str) continue
    out.push({ title: str[0], skipped: mods.some((x) => SKIPPED_MODIFIERS.has(x)) })
  }
  return out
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
  let skipped = 0
  let tests = 0
  for (const top of SCAN) {
    for (const file of walk(join(root, top))) {
      const rel = relative(root, file).split('\\').join('/')
      const lang = langOf(rel)
      if (!lang) continue
      for (const { title, skipped: isSkipped } of extractTitles(readFileSync(file, 'utf8'), lang)) {
        const tags = [...new Set([...title.matchAll(TAG)].map((t) => `REQ-${t[1]}`))]
        if (!tags.length) continue
        if (isSkipped) { skipped++; continue }
        tests++
        const level = levelOf(title)
        for (const tag of tags) {
          if (!known.has(tag)) { unknown.push({ tag, file: rel, title }); continue }
          byReq[tag][level]++
          byReq[tag].total++
        }
      }
    }
  }
  const missing = BUILT.filter((id) => !byReq[id] || byReq[id].total === 0)
  return { reqs, byReq, missing, unknown, skipped, tests }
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
  return m.missing.length || m.unknown.length ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
