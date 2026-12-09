// The third-party list of the app, made from what ships (architecture.md section 12, D-ARCH-28). Given the module
// ids of the client bundle, finds the package each came from (the nearest package.json with a name and a version),
// reads its licence and its licence file, and returns one row per package with the texts de-duplicated by hash.
// Pure apart from the file reads, which are passed in, so the tests run it over a tree held in memory.

import { createHash } from 'node:crypto'
import { dirname, join, sep } from 'node:path'

/** A licence file in a package's own folder: LICENSE, LICENCE, COPYING, with or without an extension or suffix. */
const LICENCE_FILE = /^(licen[cs]e|copying)([-._].*)?$/i

/**
 * @typedef {{ name: string, version: string, licence: string, homepage: string, textId: string, holder?: string, parts?: string[], terms?: string }} PackageLicence
 * @typedef {{ packages: PackageLicence[], texts: Record<string, string> }} LicenceFile
 * @typedef {{ readFile: (path: string) => string | null, listDir: (path: string) => string[] }} Reader
 */

/** The module id as a file path: no query, no virtual ids (they start with a NUL), forward slashes kept. */
export function moduleFile(id) {
  if (typeof id !== 'string' || id === '' || id.startsWith('\0') || id.startsWith('virtual:')) return null
  const path = id.replace(/[?#].*$/, '')
  if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path)) return null
  return path
}

/** The licence of a package.json: `license` as a string or `{type}`, or the old `licenses` array joined by OR. */
export function licenceOf(pkg) {
  const l = pkg.license
  if (typeof l === 'string') return l.trim()
  if (l && typeof l === 'object' && typeof l.type === 'string') return l.type.trim()
  if (Array.isArray(pkg.licenses)) {
    const types = pkg.licenses.map((x) => (typeof x === 'string' ? x : x?.type)).filter((x) => typeof x === 'string')
    if (types.length === 1) return types[0]
    if (types.length > 1) return `(${types.join(' OR ')})`
  }
  return ''
}

/** A web page for the package: its homepage, its repository, or its npm page. */
export function homepageOf(pkg) {
  if (typeof pkg.homepage === 'string' && /^https?:\/\//.test(pkg.homepage)) return pkg.homepage
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  if (typeof repo === 'string') {
    const m = /github\.com[/:]([^/]+\/[^/#.]+)/.exec(repo)
    if (m) return `https://github.com/${m[1]}`
    if (/^https?:\/\//.test(repo)) return repo.replace(/\.git$/, '')
  }
  return `https://www.npmjs.com/package/${pkg.name}`
}

export function textIdOf(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 12)
}

/**
 * Collects the packages the given module ids came from.
 * @param {Iterable<string>} ids module ids of the client bundle
 * @param {Reader} reader
 * @param {{ exclude?: string[], extra?: { name: string, version: string, licence: string, homepage: string, text: string, holder?: string, parts?: string[], terms?: string }[], carried?: (name: string) => string | null }} [o]
 *   exclude: package names that are the app itself (its licence is stated on the page); extra: rows that are not
 *   modules (the fonts); carried: the licence text the build keeps for a package that ships none of its own (used
 *   only when the package folder has no licence file, so the list is complete and a rebuild does not change it)
 * @returns {LicenceFile & { problems: string[] }}
 */
export function collectLicences(ids, reader, o = {}) {
  const exclude = new Set(o.exclude ?? [])
  /** @type {Map<string, string | null>} folder -> package folder */
  const folderCache = new Map()
  /** @type {Map<string, PackageLicence>} */
  const byKey = new Map()
  /** @type {Record<string, string>} */
  const texts = {}
  const problems = []

  function packageJsonAt(dir) {
    const raw = reader.readFile(join(dir, 'package.json'))
    if (raw === null) return null
    try {
      const pkg = JSON.parse(raw)
      return typeof pkg.name === 'string' && typeof pkg.version === 'string' ? pkg : null
    } catch {
      return null
    }
  }

  function packageDirOf(file) {
    const seen = []
    let dir = dirname(file)
    let found = null
    for (;;) {
      if (folderCache.has(dir)) {
        found = folderCache.get(dir) ?? null
        break
      }
      seen.push(dir)
      if (packageJsonAt(dir)) {
        found = dir
        break
      }
      const up = dirname(dir)
      if (up === dir) break
      dir = up
    }
    for (const d of seen) folderCache.set(d, found)
    return found
  }

  function licenceText(dir) {
    const names = reader.listDir(dir).filter((n) => LICENCE_FILE.test(n)).sort()
    for (const n of names) {
      const text = reader.readFile(join(dir, n))
      if (text !== null && text.trim() !== '') return text
    }
    return null
  }

  function add(row, read) {
    const key = `${row.name}@${row.version}`
    if (byKey.has(key)) return
    let textId = ''
    // Line endings depend on the checkout (a fresh one on a machine that converts them gives CRLF), not on the text:
    // one form, so the id and the written list are the same wherever the build runs.
    const text = typeof read === 'string' ? read.replace(/\r\n?/g, '\n') : null
    if (text !== null) {
      textId = textIdOf(text)
      texts[textId] = text
    } else {
      problems.push(`${key} has no licence text`)
    }
    if (!row.licence) problems.push(`${key} has no licence`)
    byKey.set(key, { ...row, textId })
  }

  for (const id of ids) {
    const file = moduleFile(id)
    if (file === null) continue
    const dir = packageDirOf(file.split('/').join(sep))
    if (dir === null) continue
    const pkg = packageJsonAt(dir)
    if (!pkg || exclude.has(pkg.name)) continue
    add({ name: pkg.name, version: pkg.version, licence: licenceOf(pkg), homepage: homepageOf(pkg) }, licenceText(dir) ?? o.carried?.(pkg.name) ?? null)
  }
  for (const e of o.extra ?? []) {
    // The native libraries (android.mjs) also carry their holder, the coordinates they cover, and the decision that
    // accepts terms outside the allow-list.
    const more = {}
    if (typeof e.holder === 'string' && e.holder !== '') more.holder = e.holder
    if (Array.isArray(e.parts) && e.parts.length > 0) more.parts = [...e.parts]
    if (typeof e.terms === 'string' && e.terms !== '') more.terms = e.terms
    // only in an Android build with the advertising kit (decision I-38)
    if (e.ads === true) more.ads = true
    add({ name: e.name, version: e.version, licence: e.licence, homepage: e.homepage, ...more }, e.text)
  }

  const packages = [...byKey.values()].sort(
    (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en') || a.version.localeCompare(b.version, 'en'),
  )
  const used = new Set(packages.map((p) => p.textId))
  const sortedTexts = Object.fromEntries(
    Object.keys(texts)
      .filter((k) => used.has(k))
      .sort()
      .map((k) => [k, texts[k]]),
  )
  return { packages, texts: sortedTexts, problems }
}

/**
 * Reads an installed npm package by name, for the native half of a plugin (android.mjs): its name, version, licence,
 * web page and licence text (its own file, else the carried one).
 * @param {Reader} reader
 * @param {string} nodeModules the folder the packages are installed in
 * @param {(name: string) => string | null} [carried]
 */
export function npmPackageReader(reader, nodeModules, carried) {
  return (name) => {
    const dir = join(nodeModules, ...name.split('/'))
    const raw = reader.readFile(join(dir, 'package.json'))
    if (raw === null) return null
    let pkg
    try {
      pkg = JSON.parse(raw)
    } catch {
      return null
    }
    if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') return null
    let text = null
    for (const n of reader.listDir(dir).filter((x) => LICENCE_FILE.test(x)).sort()) {
      const t = reader.readFile(join(dir, n))
      if (t !== null && t.trim() !== '') {
        text = t
        break
      }
    }
    return { name: pkg.name, version: pkg.version, licence: licenceOf(pkg), homepage: homepageOf(pkg), text: text ?? carried?.(pkg.name) ?? null }
  }
}

/** The file written into the app: stable key order and a final newline, so a rebuild changes nothing. */
export function licenceFileText(file) {
  return `${JSON.stringify({ packages: file.packages, texts: file.texts }, null, 1)}\n`
}
