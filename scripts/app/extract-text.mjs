#!/usr/bin/env node
// Builds the interface text catalogue core/text/en-GB.json from the word tables of docs/app/design/ux.md, followed
// by those of core/text/format-words.md (the small words of the formatting helpers, which ux.md does not list).
//
// A word table is a Markdown table whose header is "| key (prefix `x.`) | text |" or "| key | text |"; each row is
// "| `name` | text |" and the key is the prefix plus the name (ux.md section 0 and section D). Keys keep the order
// of the document. A key that appears twice with different text is an error; twice with the same text is allowed.
// In a text cell "\n" is a line break and "\|" a literal bar.
//
//   node scripts/app/extract-text.mjs          write core/text/en-GB.json
//   node scripts/app/extract-text.mjs --check  exit 1 when the committed file differs from a fresh extraction

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const UX_PATH = join(ROOT, 'docs', 'app', 'design', 'ux.md')
export const FORMAT_WORDS_PATH = join(ROOT, 'core', 'text', 'format-words.md')
export const SOURCES = [UX_PATH, FORMAT_WORDS_PATH]
export const CATALOGUE_PATH = join(ROOT, 'core', 'text', 'en-GB.json')

const HEADER = /^\|\s*key(?:\s*\(prefix `([^`]*)`\))?\s*\|\s*text\s*\|\s*$/
const SEPARATOR = /^\|[\s:|-]+\|\s*$/
const KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/

/** Splits a table row into its cells, honouring "\|" as a literal bar. */
function cells(line) {
  const out = []
  let cur = ''
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '\\' && body[i + 1] === '|') { cur += '|'; i++; continue }
    if (c === '|') { out.push(cur.trim()); cur = ''; continue }
    cur += c
  }
  out.push(cur.trim())
  return out
}

function unescapeText(s) {
  return s.replace(/\\n/g, '\n')
}

/**
 * Extracts every key and text from the word tables of a Markdown document.
 * @param {string} markdown
 * @returns {{ entries: Array<[string, string]>, errors: string[] }}
 */
export function extractText(markdown) {
  const lines = markdown.split(/\r?\n/)
  const map = new Map()
  const where = new Map()
  const errors = []
  let prefix = null // null when not inside a word table
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const head = HEADER.exec(line)
    if (head) { prefix = head[1] ?? ''; continue }
    if (prefix === null) continue
    if (!line.startsWith('|')) { prefix = null; continue }
    if (SEPARATOR.test(line)) continue
    const row = cells(line)
    const at = `line ${i + 1}`
    if (row.length !== 2) { errors.push(`${at}: a word table row needs two cells, found ${row.length}`); continue }
    const name = /^`([^`]+)`$/.exec(row[0])
    if (!name) { errors.push(`${at}: the key cell must be one backticked name: ${row[0]}`); continue }
    const key = prefix + name[1]
    if (!KEY.test(key)) { errors.push(`${at}: not a valid key: ${key}`); continue }
    const text = unescapeText(row[1])
    if (text === '') { errors.push(`${at}: ${key} has no text`); continue }
    if (map.has(key)) {
      if (map.get(key) !== text) errors.push(`${at}: ${key} has different text from ${where.get(key)}`)
      continue
    }
    map.set(key, text)
    where.set(key, at)
  }
  return { entries: [...map], errors }
}

/** The catalogue file's exact contents for a set of entries. */
export function renderCatalogue(entries) {
  return JSON.stringify(Object.fromEntries(entries), null, 2) + '\n'
}

/**
 * Extracts the whole catalogue: ux.md first, then the formatting words. A key in both with different text is an
 * error, as within one document.
 */
export function extractAll(sources = SOURCES) {
  const map = new Map()
  const errors = []
  for (const path of sources) {
    const name = relative(ROOT, path)
    const one = extractText(readFileSync(path, 'utf8'))
    for (const e of one.errors) errors.push(`${name} ${e}`)
    for (const [key, text] of one.entries) {
      if (map.has(key) && map.get(key) !== text) errors.push(`${name}: ${key} has different text from an earlier file`)
      if (!map.has(key)) map.set(key, text)
    }
  }
  return { entries: [...map], errors }
}

function main(argv) {
  const { entries, errors } = extractAll()
  if (errors.length) {
    for (const e of errors) console.error(`extract-text: ${e}`)
    return 1
  }
  const fresh = renderCatalogue(entries)
  if (argv.includes('--check')) {
    let current = ''
    try { current = readFileSync(CATALOGUE_PATH, 'utf8') } catch { /* missing counts as stale */ }
    if (current !== fresh) {
      console.error('extract-text: core/text/en-GB.json is stale: run node scripts/app/extract-text.mjs')
      return 1
    }
    console.log(`extract-text: en-GB.json is current (${entries.length} keys)`)
    return 0
  }
  mkdirSync(dirname(CATALOGUE_PATH), { recursive: true })
  writeFileSync(CATALOGUE_PATH, fresh)
  console.log(`extract-text: wrote ${entries.length} keys to core/text/en-GB.json`)
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
