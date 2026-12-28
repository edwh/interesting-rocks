#!/usr/bin/env node
// Text lint (ux.md section 0 and section D): checks core/text/en-GB.json against the voice and character rules.
//
//   node scripts/app/lint-text.mjs            the rules on the catalogue and the privacy notice
//   node scripts/app/lint-text.mjs --usage    also: every key used in mobile/app exists, and every key is used
//
// The catalogue rules: _one and _other come in pairs with the same values (n and Count aside); no "!" and no emoji;
// only characters of the bundled Latin font subset, and straight quotes (D-UX-03); sentence case (no capital
// after the first word of a sentence except names and "OK"); British spelling; no jargon outside the Developer
// corner; no text over 240 characters except the privacy notice and the alerts disclosure; placeholders well formed.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const CATALOGUE_PATH = join(ROOT, 'core', 'text', 'en-GB.json')
export const PRIVACY_PATH = join(ROOT, 'core', 'text', 'privacy.en-GB.md')
const APP_DIR = join(ROOT, 'mobile', 'app')

const MAX_LENGTH = 240
/** Keys allowed to be longer than MAX_LENGTH (ux.md section D: the privacy notice and the disclosure). */
const LONG_ALLOWED = [/^privacy\./, /^alerts\.disclosure\./, /^alerts\.disclosure_open\./]
/** The Developer corner may use technical words. */
const JARGON_ALLOWED = [/^dev\./]

/** D-UX-03: U+0000-00FF, U+2000-206F, U+2212, U+20AC; control characters other than a line break are refused. */
function allowedChar(cp) {
  if (cp === 0x0a) return true
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return false
  return cp <= 0xff || (cp >= 0x2000 && cp <= 0x206f) || cp === 0x2212 || cp === 0x20ac
}

const CURLY = /[‘’‚‛“”„‟′″]/
/** Emoji; the copyright and registered signs are Latin-1 letters of the font, not emoji. */
const EMOJI = /(?![©®])\p{Extended_Pictographic}/u
const AMERICAN = /\b(colors?|colored|coloring|centers?|centered|grays?|grayed|neighbors?|neighborhoods?|favorites?|favorited|organiz\w*)\b/i
/** Jargon (section D). Upper-case abbreviations are matched as written; words in any case. */
const JARGON = [
  /\bPOIs?\b/,
  /\bAPIs?\b/,
  /\bgeofenc\w*/i,
  /\btokens?\b/i,
  /\bsync(s|ed|ing)?\b/i,
  /\bback-?ends?\b/i,
]
/** "database" only in the legal phrase "database right" or a licence's own name. */
const DATABASE = /\bdatabases?\b(?! rights?\b)/i
const DATABASE_NAMES = [/Open Database Licen[cs]e/g]

/**
 * Words that may be capitalised inside a sentence: names of things, places, services and the app, and "OK".
 * A capitalised word inside a sentence that is not here is a sentence-case error.
 */
export const NAMES = new Set([
  // the word "I" and "OK"
  'I', 'OK',
  // the app, places and services
  'Interesting', 'Rocks', 'Britain', 'England', 'Scotland', 'Wales', 'Northern', 'Ireland', 'Devon', 'OpenStreetMap', 'Geograph',
  'Wikimedia', 'Commons', 'Wikipedia', 'Wikidata', 'Google', 'Play', 'Android', 'Battery', 'Saver', 'Wi-Fi',
  // bodies, data and licences named in credits
  'Crown', 'OS', 'Royal', 'Mail', 'National', 'Statistics', 'Environment', 'Open', 'Government', 'Database',
  'Licence', 'Plaques', 'Geological', 'Conservation', 'Review', 'Limestone', 'Pavement', 'Order',
  // names of screens and buttons quoted in a sentence ("Open Settings, Places on this phone", "a Stop button")
  'Settings', 'Places', 'Stop',
  // the stores the app is in, and their owner's mark line on a place's page
  'App', 'Store', 'Apple', 'Inc',
  // the Green Man, the carved face the layer "Green Men" is named for
  'Green', 'Man',
])

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g

function placeholders(text) {
  return new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))
}

/**
 * Words of a text that break sentence case: capitalised words that are not the first word of a sentence and not
 * names. A sentence starts at the beginning, after ". ", "? ", ": " followed by a capital, a line break, or an
 * opening bracket or quote at the start. Placeholders and words inside double quotes (the person's own words or
 * an on-screen name being quoted) are left alone.
 */
export function sentenceCaseErrors(text) {
  const plain = text.replace(PLACEHOLDER, 'x').replace(/"[^"]*"/g, '"x"')
  const errors = []
  for (const sentence of plain.split(/(?<=[.?:;…])\s+|\n+/)) {
    const words = sentence.split(/[\s/]+/).filter(Boolean)
    words.forEach((raw, i) => {
      if (i === 0) return
      // "I'm", "I've", "I'll" and "I'd" are the word "I" (ux.md section D, review 9).
      const word = raw.replace(/^[("'([]+|[)"',.;:?…\]]+$/g, '').replace(/'s$/, '').replace(/^I'(m|ve|ll|d)$/, 'I')
      if (!/^[A-Z]/.test(word)) return
      if (NAMES.has(word)) return
      // Abbreviations and codes in capitals (GPS, CSV, BY-SA, PR3), and mixed-case names (GeoJSON, ODbL, Wi-Fi).
      if (word.length > 1 && /^[A-Z0-9-]+$/.test(word)) return
      if (/^[A-Z][a-z]*[A-Z]/.test(word)) return
      errors.push(word)
    })
  }
  return errors
}

/**
 * Lints a catalogue (key to text). Returns one message per problem.
 * @param {Record<string, string>} catalogue
 */
export function lintCatalogue(catalogue) {
  const problems = []
  const keys = Object.keys(catalogue)
  const say = (key, msg) => problems.push(`${key}: ${msg}`)
  for (const key of keys) {
    const text = catalogue[key]
    if (typeof text !== 'string' || text === '') { say(key, 'text must be a non-empty string'); continue }
    if (text.includes('!')) say(key, 'no exclamation marks')
    if (EMOJI.test(text)) say(key, 'no emoji')
    if (CURLY.test(text)) say(key, 'quotes and apostrophes are straight (D-UX-03)')
    for (const ch of text) {
      const cp = ch.codePointAt(0)
      if (!allowedChar(cp)) { say(key, `character U+${cp.toString(16).toUpperCase().padStart(4, '0')} is outside the Latin font subset`); break }
    }
    const american = AMERICAN.exec(text)
    if (american) say(key, `British spelling: "${american[0]}"`)
    if (!JARGON_ALLOWED.some((re) => re.test(key))) {
      for (const re of JARGON) {
        const m = re.exec(text)
        if (m) say(key, `jargon: "${m[0]}"`)
      }
      let rest = text
      for (const re of DATABASE_NAMES) rest = rest.replace(re, '')
      if (DATABASE.test(rest)) say(key, 'jargon: "database" outside "database right"')
    }
    if (text.length > MAX_LENGTH && !LONG_ALLOWED.some((re) => re.test(key)))
      say(key, `longer than ${MAX_LENGTH} characters (${text.length})`)
    const stray = text.replace(PLACEHOLDER, '')
    if (/[{}]/.test(stray)) say(key, 'a brace that is not part of a {name} placeholder')
    const caps = sentenceCaseErrors(text)
    if (caps.length) say(key, `sentence case: ${caps.join(', ')}`)

    const plural = /^(.*)_(one|other)$/.exec(key)
    if (plural) {
      const [, base, form] = plural
      const twin = `${base}_${form === 'one' ? 'other' : 'one'}`
      if (!(twin in catalogue)) say(key, `plural without its pair ${twin}`)
      else if (form === 'one') {
        // The _one text often writes the count as a word ("One person", "1 mile"), so _other may have one more
        // value than _one, the count; otherwise the values must be the same.
        const one = placeholders(text)
        const other = placeholders(catalogue[twin])
        const extraInOne = [...one].filter((p) => !other.has(p))
        const extraInOther = [...other].filter((p) => !one.has(p))
        if (extraInOne.length || extraInOther.length > 1)
          say(key, `values differ from ${twin}: {${[...one].join('},{')}} and {${[...other].join('},{')}}`)
      }
    }
  }
  return problems
}

/** The values the privacy notice may hold, filled from the owner configuration at build (ux.md S-21, D-UX table 7). */
export const PRIVACY_VALUES = ['owner', 'contact', 'mailer', 'delete_url', 'log_days']
/** Services the notice must name, because the app sends something to each (ux.md S-21 tests). */
const PRIVACY_MENTIONS = ['postcodes.io', 'OpenStreetMap', 'Wikimedia Commons', 'Geograph']

/**
 * Lints the privacy notice (core/text/privacy.en-GB.md): the character and voice rules of the catalogue other
 * than sentence case and length, only the owner values as placeholders, and every service it must name.
 */
export function lintPrivacy(markdown) {
  const problems = []
  const lines = markdown.split('\n')
  const text = lines.join(' ')
  const say = (msg) => problems.push(`privacy.en-GB.md: ${msg}`)
  if (text.includes('!')) say('no exclamation marks')
  if (EMOJI.test(text)) say('no emoji')
  if (CURLY.test(text)) say('quotes and apostrophes are straight (D-UX-03)')
  for (const ch of markdown) {
    const cp = ch.codePointAt(0)
    if (!allowedChar(cp)) { say(`character U+${cp.toString(16).toUpperCase().padStart(4, '0')} is outside the Latin font subset`); break }
  }
  const american = AMERICAN.exec(text)
  if (american) say(`British spelling: "${american[0]}"`)
  for (const re of JARGON) {
    const m = re.exec(text)
    if (m) say(`jargon: "${m[0]}"`)
  }
  if (DATABASE.test(text)) say('jargon: "database" outside "database right"')
  for (const name of placeholders(markdown)) if (!PRIVACY_VALUES.includes(name)) say(`unknown value {${name}}`)
  if (/[{}]/.test(markdown.replace(PLACEHOLDER, ''))) say('a brace that is not part of a {name} placeholder')
  for (const m of PRIVACY_MENTIONS) if (!text.includes(m)) say(`must name ${m}`)
  return problems
}

/**
 * Keys used in source files: t('x.y'), tn('x.y', ...), tParts('x.y', ...) and the same with double quotes. A
 * template t(`x.y.${v}`) uses every key starting "x.y.". Other keys built at run time cannot be seen; a file may
 * declare them with a comment "text-keys: a.b a.c" (a name ending in "." or "_" covers every key it starts).
 */
export function keysUsed(source) {
  const used = new Set()
  for (const m of source.matchAll(/\b(?:t|tn|tParts)\(\s*['"`]([a-z][a-z0-9_.]*)['"`]/g)) used.add(m[1])
  for (const m of source.matchAll(/\b(?:t|tn|tParts)\(\s*`([a-z][a-z0-9_.]*[._])\$\{/g)) used.add(m[1])
  for (const m of source.matchAll(/text-keys:([^\n*]*)/g)) for (const k of m[1].trim().split(/\s+/)) if (k) used.add(k)
  return used
}

/**
 * Checks use against the catalogue: every used key exists (a plural base counts if its _one and _other exist) and
 * every key is used (a plural pair counts as used through its base; a key counts as used if a used prefix ending
 * in "." or "_" covers it, for keys chosen at run time such as fmt.month.).
 * @param {Record<string, string>} catalogue
 * @param {Map<string, string>} sources file name to contents
 */
export function lintUsage(catalogue, sources) {
  const problems = []
  const used = new Map()
  for (const [file, src] of sources) for (const k of keysUsed(src)) if (!used.has(k)) used.set(k, file)
  const exists = (k) => k in catalogue || (`${k}_one` in catalogue && `${k}_other` in catalogue) || k.endsWith('.') || k.endsWith('_')
  for (const [k, file] of used) if (!exists(k)) problems.push(`${file}: uses the missing key ${k}`)
  const prefixes = [...used.keys()].filter((k) => k.endsWith('.') || k.endsWith('_'))
  for (const key of Object.keys(catalogue)) {
    const base = key.replace(/_(one|other)$/, '')
    if (used.has(key) || used.has(base) || prefixes.some((p) => key.startsWith(p))) continue
    problems.push(`${key}: not used anywhere`)
  }
  return problems
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|vue|mjs|js)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p)
  }
  return out
}

function main(argv) {
  const catalogue = JSON.parse(readFileSync(CATALOGUE_PATH, 'utf8'))
  const problems = lintCatalogue(catalogue)
  problems.push(...lintPrivacy(readFileSync(PRIVACY_PATH, 'utf8')))
  if (argv.includes('--usage')) {
    const files = [...walk(APP_DIR), ...walk(join(ROOT, 'core', 'src'))]
    const sources = new Map(files.map((f) => [relative(ROOT, f), readFileSync(f, 'utf8')]))
    problems.push(...lintUsage(catalogue, sources))
  }
  for (const p of problems) console.error(`lint-text: ${p}`)
  if (problems.length) return 1
  console.log(`lint-text: ${Object.keys(catalogue).length} texts pass`)
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
