#!/usr/bin/env node
// Compiles layout.mjml to layout.html, the file the Go server embeds (build-time only; the server never runs Node).
//
//   npm install            once, in this folder (mjml is pinned to an exact version in package.json)
//   node build.mjs         write layout.html
//   node build.mjs --check exit 1 when layout.html is not what the sources compile to
//
// The first line of layout.html records a hash of the sources (SOURCES below, line ends as LF). The Go test
// TestMailTemplateFresh recomputes that hash without Node and, when node_modules is installed, recompiles and
// compares the whole file. The values (links, code, words) are not here: Go's html/template fills them in.

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import mjml2html from 'mjml'

const DIR = dirname(fileURLToPath(import.meta.url))
export const SOURCES = ['layout.mjml', 'package.json'] // sorted; keep in step with sourceFiles in mail_test.go
const OUT = join(DIR, 'layout.html')

/** sha256 over each source as "name\n" + content with LF line ends + "\n". */
export function sourceHash() {
  const h = createHash('sha256')
  for (const name of SOURCES) {
    const text = readFileSync(join(DIR, name), 'utf8').replace(/\r\n/g, '\n')
    h.update(`${name}\n${text}\n`)
  }
  return h.digest('hex')
}

/** The whole text of layout.html for the current sources. */
export function compile() {
  const { html, errors } = mjml2html(readFileSync(join(DIR, 'layout.mjml'), 'utf8'), {
    validationLevel: 'strict',
    minify: false,
    keepComments: false,
  })
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'))
  return `<!-- mjml-source-sha256: ${sourceHash()} -->\n${html.replace(/\r\n/g, '\n').trimEnd()}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fresh = compile()
  if (process.argv.includes('--check')) {
    let have = ''
    try { have = readFileSync(OUT, 'utf8') } catch { /* missing */ }
    if (have !== fresh) { console.error('layout.html is stale: run `npm run build` in server/internal/mail/templates'); process.exit(1) }
    console.log('layout.html is fresh')
  } else {
    writeFileSync(OUT, fresh)
    console.log(`wrote layout.html (${fresh.length} bytes)`)
  }
}
