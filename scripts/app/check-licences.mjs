#!/usr/bin/env node
// The licence check (architecture.md section 12, D-ARCH-28; decisions.md I-14).
//
// 1. What ships: every row of mobile/app/assets/licences.json (written by the app build from the client bundle,
//    mobile/modules/licences) must be under the allow-list and carry its licence text.
// 2. What does not ship: every other package of mobile/package-lock.json. GPL, AGPL, LGPL, SSPL, UNLICENSED and
//    commercial licences fail outright; any other licence outside the allow-list fails until it is named, with a
//    reason, in scripts/app/licence-exceptions.json. A name ending in "*" names every package starting so.
//
//   node scripts/app/check-licences.mjs [--list <licences.json>] [--lock <package-lock.json>] [--exceptions <file>]
//
// Exit 0 when all is well, 1 with one line per problem otherwise.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LIST_PATH = join(ROOT, 'mobile', 'app', 'assets', 'licences.json')
export const LOCK_PATH = join(ROOT, 'mobile', 'package-lock.json')
export const EXCEPTIONS_PATH = join(ROOT, 'scripts', 'app', 'licence-exceptions.json')

/** The allow-list for what ships (brief A, architecture.md section 12). */
export const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'BlueOak-1.0.0', 'OFL-1.1']
/** Never allowed anywhere, exception or not. */
const FORBIDDEN = /GPL|SSPL|^UNLICENSED$|commercial|proprietary/i

/** Reads an SPDX expression into a tree; null when it does not parse. */
function parse(expr) {
  const tokens = String(expr).match(/\(|\)|[^\s()]+/g) ?? []
  let i = 0
  function atom() {
    const tok = tokens[i]
    if (tok === undefined) return null
    if (tok === '(') {
      i++
      const inner = or()
      if (inner === null || tokens[i] !== ')') return null
      i++
      return inner
    }
    if (tok === ')' || /^(AND|OR|WITH)$/i.test(tok)) return null
    i++
    // "X WITH exception" is X with an added permission: judged as X.
    if (tokens[i]?.toUpperCase() === 'WITH') {
      if (tokens[i + 1] === undefined || tokens[i + 1] === '(' || tokens[i + 1] === ')') return null
      i += 2
    }
    return { id: tok.replace(/\+$/, '') }
  }
  function and() {
    const parts = [atom()]
    while (tokens[i]?.toUpperCase() === 'AND') {
      i++
      parts.push(atom())
    }
    if (parts.includes(null)) return null
    return parts.length === 1 ? parts[0] : { and: parts }
  }
  function or() {
    const parts = [and()]
    while (tokens[i]?.toUpperCase() === 'OR') {
      i++
      parts.push(and())
    }
    if (parts.includes(null)) return null
    return parts.length === 1 ? parts[0] : { or: parts }
  }
  if (tokens.length === 0) return null
  const tree = or()
  return tree !== null && i === tokens.length ? tree : null
}

/** True when the licence can be taken on terms that each pass `ok`. */
function satisfiable(node, ok) {
  if ('id' in node) return ok(node.id)
  if ('and' in node) return node.and.every((n) => satisfiable(n, ok))
  return node.or.some((n) => satisfiable(n, ok))
}

/** Inside the allow-list: an OR needs one allowed side, an AND needs every part allowed. */
export function licenceAllowed(expr) {
  const tree = parse(expr)
  return tree !== null && satisfiable(tree, (id) => ALLOWED.includes(id))
}

/** Forbidden when no way of taking the licence avoids a forbidden one (an unreadable licence is not forbidden). */
export function licenceForbidden(expr) {
  const tree = parse(expr)
  if (tree === null) return FORBIDDEN.test(String(expr))
  return !satisfiable(tree, (id) => !FORBIDDEN.test(id))
}

/**
 * The shipped list: each package under the allow-list and with a licence text.
 * @param {{ packages: { name: string, version: string, licence: string, textId: string }[], texts: Record<string, string> }} file
 * @returns {string[]} problems
 */
export function checkShipped(file) {
  const problems = []
  for (const p of file.packages ?? []) {
    const who = `${p.name}@${p.version}`
    if (!p.licence) problems.push(`${who} ships with no licence`)
    else if (!licenceAllowed(p.licence)) problems.push(`${who} ships under ${p.licence}, outside the allow-list`)
    const text = p.textId ? file.texts?.[p.textId] : undefined
    if (typeof text !== 'string' || text.trim() === '') problems.push(`${who} has no licence text`)
  }
  return problems
}

function exceptionFor(name, licence, exceptions) {
  return exceptions.find((e) => {
    const matches = e.name.endsWith('*') ? name.startsWith(e.name.slice(0, -1)) : name === e.name
    return matches && (e.licence ?? '') === licence && typeof e.reason === 'string' && e.reason.trim() !== ''
  })
}

/**
 * The packages that do not ship (everything installed but the shipped names).
 * @param {{ packages: Record<string, { version?: string, license?: string, dev?: boolean, link?: boolean, extraneous?: boolean }> }} lock
 * @param {Set<string>} shippedNames
 * @param {{ name: string, licence: string, reason: string }[]} exceptions
 * @returns {string[]} problems
 */
export function checkDevTree(lock, shippedNames, exceptions) {
  const problems = []
  const seen = new Set()
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path.startsWith('node_modules/') && !path.includes('/node_modules/')) continue
    if (entry.link || entry.extraneous) continue
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (shippedNames.has(name)) continue
    const licence = typeof entry.license === 'string' ? entry.license.trim() : ''
    const who = `${name}@${entry.version ?? '?'}`
    if (seen.has(`${who} ${licence}`)) continue
    seen.add(`${who} ${licence}`)
    if (licence !== '' && licenceAllowed(licence)) continue
    if (licence !== '' && licenceForbidden(licence)) {
      problems.push(`${who} is under ${licence}, which is never allowed, even at build time`)
      continue
    }
    if (exceptionFor(name, licence, exceptions)) continue
    problems.push(`${who} is under ${licence || 'no licence'}: name it with a reason in scripts/app/licence-exceptions.json`)
  }
  return problems
}

function argValue(argv, flag, fallback) {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

export function main(argv = process.argv.slice(2)) {
  const listPath = argValue(argv, '--list', LIST_PATH)
  const lockPath = argValue(argv, '--lock', LOCK_PATH)
  const exceptionsPath = argValue(argv, '--exceptions', EXCEPTIONS_PATH)
  if (!existsSync(listPath)) {
    console.error(`licences: ${listPath} is missing; the app build writes it (mobile/modules/licences)`)
    return 1
  }
  const list = JSON.parse(readFileSync(listPath, 'utf8'))
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  const exceptions = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, 'utf8')).exceptions ?? [] : []
  const problems = [...checkShipped(list), ...checkDevTree(lock, new Set(list.packages.map((p) => p.name)), exceptions)]
  for (const p of problems) console.log(`FAIL ${p}`)
  if (problems.length > 0) {
    console.log(`licences: ${problems.length} problems`)
    return 1
  }
  console.log(`licences: ${list.packages.length} shipped packages inside the allow-list, build-only tree clear`)
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main())
