// Golden tests of scripts/layers/apply-corrections.mjs (design server.md 8.4, fixes F-0 to F-8). Each test runs the
// script in a temporary folder, as a person would from the repository root, and compares the overrides it writes
// and the lines it prints with files in testdata/. Run: node --test scripts/layers/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'apply-corrections.mjs')
const DATA = path.join(HERE, 'testdata')
// Golden files are compared with line feeds only: Git on some machines checks text out with CRLF.
const read = (f) => fs.readFileSync(path.join(DATA, f), 'utf8').replace(/\r\n/g, '\n')

/** A temporary tree: scripts/layers/overrides.json (when given), the corrections file, built layer files. */
function tree({ overrides, input, layers = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-corrections-'))
  fs.mkdirSync(path.join(dir, 'scripts', 'layers'), { recursive: true })
  if (overrides !== undefined) {
    const text = typeof overrides === 'string' ? overrides : JSON.stringify(overrides, null, 1) + '\n'
    fs.writeFileSync(path.join(dir, 'scripts', 'layers', 'overrides.json'), text)
  }
  fs.writeFileSync(path.join(dir, 'corrections.json'), typeof input === 'string' ? input : JSON.stringify(input, null, 1))
  for (const [name, records] of Object.entries(layers)) {
    fs.mkdirSync(path.join(dir, 'data', 'layers'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'data', 'layers', name), JSON.stringify(records))
  }
  return dir
}

function run(dir, args) {
  const r = spawnSync(process.execPath, [SCRIPT, 'corrections.json', ...args], { cwd: dir, encoding: 'utf8' })
  const file = path.join(dir, 'scripts', 'layers', 'overrides.json')
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, overrides: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null }
}

/** A case file: { before, input, args, layers?, expect: { status?, overrides, stdout: [lines] } }. */
function playCase(name) {
  const c = JSON.parse(read(name))
  const dir = tree({ overrides: c.before, input: c.input, layers: c.layers })
  const r = run(dir, c.args)
  assert.equal(r.stderr, '', `${name}: stderr`)
  assert.equal(r.status, c.expect.status ?? 0, `${name}: exit status`)
  assert.deepEqual(r.stdout.split('\n'), [...c.expect.stdout, ''], `${name}: printed lines`)
  assert.deepEqual(JSON.parse(r.overrides), c.expect.overrides, `${name}: overrides`)
  return { dir, r, c }
}

test('ST-APPLY-00 apply-corrections F-0 old website file unchanged: the website file of today gives the same overrides and lines as before the fixes [REQ-10]', () => {
  const input = read('f0-old-website.json')
  const before = read('f0-overrides-before.json')
  for (const [args, out, written] of [
    [[], 'f0-stdout-dry.txt', 'f0-overrides-before.json'],
    [['--write'], 'f0-stdout-write.txt', 'f0-overrides-write.json'],
    [['--write', '--publish-notes'], 'f0-stdout-publish.txt', 'f0-overrides-publish.json'],
  ]) {
    const r = run(tree({ overrides: before, input }), args)
    assert.equal(r.status, 0)
    assert.equal(r.stderr, '')
    assert.equal(r.stdout, read(out), `lines with ${args.join(' ')}`)
    assert.equal(r.overrides, read(written), `overrides with ${args.join(' ')}`)
  }
})

test('ST-APPLY-01 apply-corrections F-1 notes are appended and not repeated [REQ-10]', () => {
  playCase('f1-notes-appended.case.json')
})

test('ST-APPLY-02 apply-corrections F-2 gone false removes the gone override; a source gone is untouched [REQ-10]', () => {
  playCase('f2-gone-false.case.json')
})

test('ST-APPLY-03 apply-corrections F-3 first from kept, move back clears [REQ-10]', () => {
  playCase('f3-first-from-kept.case.json')
  playCase('f3-move-back.case.json')
})

test('ST-APPLY-04 apply-corrections F-4 missing from does not crash [REQ-10]', () => {
  playCase('f4-missing-from.case.json')
})

test('ST-APPLY-05 apply-corrections F-5 set access and hide paths [REQ-10]', () => {
  playCase('f5-set-access-hide.case.json')
})

test('ST-APPLY-06 apply-corrections F-5 unknown keys ignored, bad values warned and ignored [REQ-10]', () => {
  playCase('f5-unknown-keys.case.json')
})

test('ST-APPLY-07 apply-corrections F-6 out of area skipped [REQ-10]', () => {
  playCase('f6-out-of-area.case.json')
})

test('ST-APPLY-08 apply-corrections F-6 large move warned [REQ-10]', () => {
  playCase('f6-large-move.case.json')
})

test('ST-APPLY-09 apply-corrections F-6 max-move refuses [REQ-10]', () => {
  playCase('f6-max-move.case.json')
})

test('ST-APPLY-10 apply-corrections F-7 src key preferred [REQ-10]', () => {
  playCase('f7-src-key.case.json')
})

test('ST-APPLY-11 apply-corrections F-7 unknown id warned [REQ-10]', () => {
  playCase('f7-unknown-id.case.json')
})

test('ST-APPLY-12 apply-corrections F-8 --overrides writes elsewhere and leaves the default file alone [REQ-10]', () => {
  const dir = tree({ overrides: { rocks: { a: { hide: true } } }, input: { exported: '2026-12-08T10:15:00.000Z', changes: [{ id: 'b', layer: 'rocks', name: 'B', gone: '2026-12-01' }] } })
  const other = path.join(dir, 'elsewhere', 'overrides.json')
  fs.mkdirSync(path.dirname(other))
  fs.writeFileSync(other, '{}\n')
  const r = run(dir, ['--write', '--overrides', other, '--today', '2026-12-09'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.overrides), { rocks: { a: { hide: true } } })
  assert.deepEqual(JSON.parse(fs.readFileSync(other, 'utf8')), { rocks: { b: { access: 'gone', date: '2026-12-09' } } })
  assert.match(r.stdout, new RegExp(`Wrote 1 correction\\(s\\) to ${other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`))
  // The value of a flag is never taken for the corrections file, whatever the order.
  const again = spawnSync(process.execPath, [SCRIPT, '--overrides', other, 'corrections.json', '--today=2026-12-10', '--write'], { cwd: dir, encoding: 'utf8' })
  assert.equal(again.status, 0, again.stderr)
  assert.equal(JSON.parse(fs.readFileSync(other, 'utf8')).rocks.b.date, '2026-12-10')
})

test('ST-APPLY-13 apply-corrections idempotent on a second run: the same file twice changes nothing more [REQ-10]', () => {
  for (const name of ['f1-notes-appended.case.json', 'f3-first-from-kept.case.json', 'f5-set-access-hide.case.json']) {
    const { dir, r } = playCase(name)
    const second = run(dir, JSON.parse(read(name)).args)
    assert.equal(second.status, 0)
    assert.equal(second.overrides, r.overrides, `${name}: second run changed the overrides`)
  }
  const input = read('f0-old-website.json')
  const dir = tree({ overrides: read('f0-overrides-before.json'), input })
  const once = run(dir, ['--write', '--publish-notes'])
  const twice = run(dir, ['--write', '--publish-notes'])
  assert.equal(twice.overrides, once.overrides, 'the website file applied twice')
})
