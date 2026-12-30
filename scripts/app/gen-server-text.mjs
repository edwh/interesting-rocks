#!/usr/bin/env node
// Copies the words the Go server shows (the sign-in and deletion mail, and the pages it renders) from the one
// catalogue, core/text/en-GB.json, into server/internal/webtext/en-GB.json, which the server embeds. A Go module
// cannot embed a file from outside its folder, so the copy is committed and a test fails when it is stale
// (decisions.md I-05).
//
//   node scripts/app/gen-server-text.mjs          write the copy
//   node scripts/app/gen-server-text.mjs --check  exit 1 when the copy differs from a fresh generation
//
// Keys copied: every key starting with one of SERVER_PREFIXES, in catalogue order. Placeholders `{name}` are
// kept as written; the server fills them in.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const CATALOGUE = join(ROOT, 'core', 'text', 'en-GB.json')
export const SERVER_TEXT = join(ROOT, 'server', 'internal', 'webtext', 'en-GB.json')
// photo.reason.* are the app's words for why a photo was not used; the photo review page offers the same words to the
// reviewer, so that one key says what the reviewer chose and what the sender is told (ux.md, the photo words).
// place_mine.reason.* are the same for a new place not accepted or taken off the map (ux.md, the words for new places).
// comment.reason.* are the same for a comment not used (ux.md, S-08's comment words; comments.md 7).
// log.cond.* and log.needs.* are the app's words for what a visitor found; a shared visit's page says them (server.md section 18).
// card.fact.*, card.src.*, card.data, card.society.* and filters.access_* are the place card's own words for a place's facts,
// sources and credits; a place's page on the website shows the same ones (server.md section 17).
export const SERVER_PREFIXES = [
  'mail.', 'page.', 'photo.reason.', 'place_mine.reason.', 'comment.reason.',
  'log.cond.good', 'log.cond.fair', 'log.cond.poor', 'log.cond.very_poor',
  'log.needs.repair', 'log.needs.clean', 'log.needs.vegetation', 'log.needs.safety', 'log.needs.path', 'log.needs.signage',
  'card.fact.', 'card.src.', 'card.data', 'card.society.', 'filters.access_',
  'log.access.open', 'log.access.limited', 'log.access.restricted',
]

/** The catalogue keys the server needs, in catalogue order. */
export function serverKeys(catalogue) {
  return Object.keys(catalogue).filter((k) => SERVER_PREFIXES.some((p) => k.startsWith(p)))
}

/** The whole text of the server's copy for a catalogue. */
export function renderServerText(catalogue) {
  const out = {}
  for (const key of serverKeys(catalogue)) {
    const text = catalogue[key]
    if (typeof text !== 'string') throw new Error(`${key} is not a string`)
    out[key] = text
  }
  return `${JSON.stringify(out, null, 2)}\n`
}

function main(argv) {
  const catalogue = JSON.parse(readFileSync(CATALOGUE, 'utf8'))
  const text = renderServerText(catalogue)
  if (argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(SERVER_TEXT, 'utf8')
    } catch {
      /* missing counts as stale */
    }
    if (current !== text) {
      console.error('gen-server-text: server/internal/webtext/en-GB.json is stale: run node scripts/app/gen-server-text.mjs')
      return 1
    }
    console.log('gen-server-text: the server text is current')
    return 0
  }
  writeFileSync(SERVER_TEXT, text)
  console.log('gen-server-text: wrote server/internal/webtext/en-GB.json')
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
