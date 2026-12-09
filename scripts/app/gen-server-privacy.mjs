#!/usr/bin/env node
// Copies the privacy notice, core/text/privacy.en-GB.md, into server/internal/web/privacy.en-GB.md, which the Go
// server embeds and renders at /privacy with the owner's values filled in from its configuration. A Go module cannot
// embed a file from outside its folder, so the copy is committed and a Go test (SV-PAGE-20) fails when it is stale
// (decisions.md I-05, the same arrangement as gen-server-text.mjs for the catalogue).
//
//   node scripts/app/gen-server-privacy.mjs          write the copy
//   node scripts/app/gen-server-privacy.mjs --check  exit 1 when the copy differs from the notice

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const NOTICE = join(ROOT, 'core', 'text', 'privacy.en-GB.md')
export const SERVER_NOTICE = join(ROOT, 'server', 'internal', 'web', 'privacy.en-GB.md')

function main(argv) {
  const text = readFileSync(NOTICE, 'utf8')
  if (argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(SERVER_NOTICE, 'utf8')
    } catch {
      /* missing counts as stale */
    }
    if (current !== text) {
      console.error('gen-server-privacy: server/internal/web/privacy.en-GB.md is stale: run node scripts/app/gen-server-privacy.mjs')
      return 1
    }
    console.log('gen-server-privacy: the server copy of the privacy notice is current')
    return 0
  }
  writeFileSync(SERVER_NOTICE, text)
  console.log('gen-server-privacy: wrote server/internal/web/privacy.en-GB.md')
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
