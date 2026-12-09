// The timer's install script accepts only a Node that can load the checker (review F20): the checker imports
// TypeScript files, which Node runs only with type stripping, on by default from 22.18. An older Node is stood in for
// by this one with type stripping switched off. Nothing is installed here. No network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..', '..', '..')
const CHECK = path.join(REPO, 'scripts', 'checker', 'systemd', 'check-node.sh')
const check = (node) => spawnSync('bash', [CHECK, node, REPO], { encoding: 'utf8' })

test('a Node that can load the checker passes', () => {
  const r = check(process.execPath)
  assert.equal(r.status, 0, r.stderr)
})

test('a Node without type stripping (as before 22.18) is refused, with the reason', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checker-node-'))
  const old = path.join(dir, 'node')
  fs.writeFileSync(old, `#!/bin/sh\nexec "${process.execPath}" --no-experimental-strip-types "$@"\n`, { mode: 0o755 })
  const r = check(old)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /cannot load the checker: it imports TypeScript files .* Node 22\.18 or newer/)
})

test('install.sh runs that check before it writes anything', () => {
  const text = fs.readFileSync(path.join(REPO, 'scripts', 'checker', 'systemd', 'install.sh'), 'utf8')
  const at = text.indexOf('check-node.sh')
  assert.ok(at > 0 && at < text.indexOf('mkdir -p "$DEST"'))
  assert.ok(!/MAJOR" -ge 22/.test(text), 'not the major version alone')
})
