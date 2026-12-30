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

test('ST-APPLY-00 apply-corrections F-0 old website file unchanged: the website file of today gives the same overrides as before the fixes, with --unchecked-moves for its moves of places the tree has no built layers for (F232) [REQ-10]', () => {
  const input = read('f0-old-website.json')
  const before = read('f0-overrides-before.json')
  for (const [args, out, written] of [
    [['--unchecked-moves'], 'f0-stdout-dry.txt', 'f0-overrides-before.json'],
    [['--write', '--unchecked-moves'], 'f0-stdout-write.txt', 'f0-overrides-write.json'],
    [['--write', '--publish-notes', '--unchecked-moves'], 'f0-stdout-publish.txt', 'f0-overrides-publish.json'],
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
  const once = run(dir, ['--write', '--publish-notes', '--unchecked-moves'])
  const twice = run(dir, ['--write', '--publish-notes', '--unchecked-moves'])
  assert.equal(twice.overrides, once.overrides, 'the website file applied twice')
})

const EXPORT = '2026-12-08T10:15:00.000Z'

test('ST-APPLY-14 apply-corrections SD-2 keys that are not usable (undefined, null, constructor, __proto__, control characters) and layers that do not exist are skipped one by one, never crash the batch [REQ-10]', () => {
  const input = { exported: EXPORT, changes: [
    { id: 'a', layer: 'constructor', name: 'A', gone: '2026-12-01' },
    { id: 'undefined', layer: 'rocks', name: 'U', gone: '2026-12-01' },
    { id: 'null', layer: 'rocks', name: 'N', gone: '2026-12-01' },
    { id: 'x', src: '__proto__', layer: 'rocks', name: 'P', gone: '2026-12-01' },
    { id: 'y', src: 'toString', layer: 'rocks', name: 'T', gone: '2026-12-01' },
    { id: 'z', src: 'a\u0001b', layer: 'rocks', name: 'C', gone: '2026-12-01' },
    { id: 'w', src: 'a‮b', layer: 'rocks', name: 'D', gone: '2026-12-01' },
    { id: 'q', src: 'undefined', layer: 'rocks', name: 'S', gone: '2026-12-01' },
    null,
    { id: 'good', layer: 'rocks', name: 'G', gone: '2026-12-01' },
  ] }
  const r = run(tree({ overrides: {}, input }), ['--write'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.overrides), { rocks: { good: { access: 'gone', date: '2026-12-08' } } })
  assert.match(r.stdout, /Wrote 1 correction/)
  assert.equal((r.stdout.match(/skipped/g) || []).length, 8)
  assert.ok(!Object.hasOwn(Object.prototype, 'good') && Object.getPrototypeOf(JSON.parse(r.overrides).rocks) === Object.prototype)
})

test('ST-APPLY-15 apply-corrections SD-1 a move is measured from the built record, not from the file\'s own from, and a far one is flagged or skipped [REQ-10]', () => {
  const layers = { 'rocks-1.json': [{ id: 'stone-house', name: 'Stone House', ll: [55.906, -3.4275] }] }
  const change = to => ({ id: 'stone-house', layer: 'rocks', name: 'Stone House', from: [52.0, -1.0], to })
  // a fake 22 m move from an invented from, 400 km from the real place: refused, nothing written
  let r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [change([52.0002, -1.0])] }, layers }), ['--write'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /rocks\/stone-house Stone House: moved \d+ m, over the 50000 m limit from the built position, skipped/)
  // a real move of 600 m: applied, with the large-move warning measured from the built position
  r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [{ ...change([55.9114, -3.4275]), from: [55.906, -3.4275] }] }, layers }), ['--write'])
  assert.match(r.stdout, /!! large move: rocks\/stone-house moved 6\d\d m/)
  assert.deepEqual(JSON.parse(r.overrides).rocks['stone-house'].from, [55.906, -3.4275])
  // a small move whose from is far from the built position is applied but says the file does not describe the place
  r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [change([55.9061, -3.4275])] }, layers }), [])
  assert.match(r.stdout, /!! the file's from is \d+ m from the built position of rocks\/stone-house/)
  assert.match(r.stdout, /moved 11 m/)
  // a name that is not the built record's is flagged
  r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [{ id: 'stone-house', layer: 'rocks', name: 'Nice Pub', gone: '2026-12-01' }] }, layers }), [])
  assert.match(r.stdout, /!! name differs from the built record of rocks\/stone-house: "Nice Pub" and "Stone House"/)
})

test('ST-APPLY-16 apply-corrections SD-2 when the tree has scripts/layers.config.json a change for a layer that is not in it is skipped [REQ-10]', () => {
  const dir = tree({ overrides: {}, input: { exported: EXPORT, changes: [
    { id: 'a', layer: 'nowhere', name: 'A', gone: '2026-12-01' },
    { id: 'b', layer: 'rocks', name: 'B', gone: '2026-12-01' },
  ] } })
  fs.writeFileSync(path.join(dir, 'scripts', 'layers.config.json'), JSON.stringify([{ key: 'rocks' }]))
  const r = run(dir, ['--write'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.overrides), { rocks: { b: { access: 'gone', date: '2026-12-08' } } })
  assert.match(r.stdout, /- nowhere\/a A: not a layer of the map, skipped/)
})

test('ST-APPLY-17 apply-corrections SD-6 published notes and set texts lose control, direction-changing and invisible characters, with a warning; a line or paragraph separator becomes a space (SL-03) [REQ-10]', () => {
  const c = (n) => String.fromCodePoint(n)
  const RLO = c(0x202e), LRI = c(0x2066), ZWSP = c(0x200b), PS = c(0x2029), LS = c(0x2028), BEL = c(0x07)
  const input = { exported: EXPORT, changes: [
    { id: 'b', layer: 'rocks', name: 'B', notes: [{ d: '2026-12-01', text: `mark ${RLO} RLO ${LRI} iso ${ZWSP} zw ${PS} PS ${BEL} bell` }],
      set: { name: `Cairn${RLO}`, kind: `stone${LS}x` } },
  ] }
  const r = run(tree({ overrides: {}, input }), ['--write', '--publish-notes'])
  assert.equal(r.status, 0, r.stderr)
  const fix = JSON.parse(r.overrides).rocks.b
  assert.equal(fix.addNote, 'Reported 1 December 2026: mark  RLO  iso  zw PS  bell')
  assert.equal(fix.name, 'Cairn')
  assert.equal(fix.kind, 'stone x')
  assert.doesNotMatch(JSON.stringify(fix), /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u)
  assert.match(r.stdout, /!! removed control or invisible characters from rocks\/b/)
})

// Review round 2, SL-03: the server allows line feeds in a note (up to 8) and keeps the joiners U+200C and U+200D
// (validate.go HasControl), so the public map must not join the words either side of a line break or break an
// emoji or a Persian word.
test('ST-APPLY-18 apply-corrections SL-03 a note with line feeds keeps its word breaks: each line break becomes one space, with no warning [REQ-10]', () => {
  const LS = String.fromCodePoint(0x2028)
  const input = { exported: EXPORT, changes: [
    { id: 'n', layer: 'rocks', name: 'N', notes: [{ d: '2026-12-01', text: 'Follow the path to the left\nturn right at the gate\n\nThe sign says "Welcome"' }] },
    { id: 'm', layer: 'rocks', name: 'M', notes: [{ d: '2026-12-02', text: `Windows line ends\r\nand a tab\there ${LS} and a line separator` }] },
  ] }
  const dir = tree({ overrides: {}, input })
  const r = run(dir, ['--write', '--publish-notes'])
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.overrides).rocks
  assert.equal(o.n.addNote, 'Reported 1 December 2026: Follow the path to the left turn right at the gate The sign says "Welcome"')
  assert.equal(o.m.addNote, 'Reported 2 December 2026: Windows line ends and a tab here and a line separator')
  assert.doesNotMatch(r.stdout, /removed control or invisible/)
  // F-1 still holds: the same file again adds nothing.
  const again = run(dir, ['--write', '--publish-notes'])
  assert.equal(again.overrides, r.overrides)
  assert.match(again.stdout, /1 note\(s\) already there/)
})

test('ST-APPLY-19 apply-corrections SL-03 ZWJ and ZWNJ survive in notes and set texts, as do flag tag characters; direction and zero-width characters still go [REQ-10]', () => {
  const c = (...n) => String.fromCodePoint(...n)
  const ZWJ = c(0x200d), ZWNJ = c(0x200c)
  const family = `${c(0x1f468)}${ZWJ}${c(0x1f469)}${ZWJ}${c(0x1f467)}`
  const persian = `${c(0x0645, 0x06cc)}${ZWNJ}${c(0x062e, 0x0648, 0x0627, 0x0647, 0x0645)}`
  const scotland = c(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f)
  const input = { exported: EXPORT, changes: [
    { id: 'j', layer: 'rocks', name: 'J', notes: [{ d: '2026-12-01', text: `A Persian sign says ${persian} and a family ${family} visited ${scotland}` }],
      set: { name: `Family ${family} plaque` } },
    { id: 'k', layer: 'rocks', name: 'K', notes: [{ d: '2026-12-01', text: `left${c(0x200e)}right${c(0x202e)}flip${c(0x200b)}zero${c(0x2066)}iso${c(0xfeff)}bom` }] },
  ] }
  const r = run(tree({ overrides: {}, input }), ['--write', '--publish-notes'])
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.overrides).rocks
  assert.equal(o.j.addNote, `Reported 1 December 2026: A Persian sign says ${persian} and a family ${family} visited ${scotland}`)
  assert.equal(o.j.name, `Family ${family} plaque`)
  assert.equal(o.k.addNote, 'Reported 1 December 2026: leftrightflipzeroisobom')
  assert.doesNotMatch(r.stdout, /removed control or invisible characters from rocks\/j/)
  assert.match(r.stdout, /removed control or invisible characters from rocks\/k/)
})

// Review round 2, SL-05: a move to where the place already is must not leave a sticky override that marks an
// approximate position exact.
const A = [51.5, -0.1]
const B = [51.5003, -0.1] // 33 m north of A
const mv = (from, to, n = 1) => ({ exported: EXPORT, changes: [{ id: 'mv-1', layer: 'plaques', name: 'Moved', from, to, moved: '2026-12-07', n }] })

test('ST-APPLY-20 apply-corrections F-3b SL-05 a move back applied a second time changes nothing (the built record is at its first position) [REQ-10]', () => {
  const layers = { 'plaques-1.json': [{ id: 'mv-1', name: 'Moved', ll: A, approx: true }] }
  const dir = tree({ overrides: {}, input: mv(A, B), layers })
  let r = run(dir, ['--write'])
  assert.deepEqual(JSON.parse(r.overrides).plaques['mv-1'], { ll: B, approx: false, from: A, date: '2026-12-08' })
  fs.writeFileSync(path.join(dir, 'corrections.json'), JSON.stringify(mv(B, A)))
  r = run(dir, ['--write'])
  assert.deepEqual(JSON.parse(r.overrides).plaques['mv-1'], { date: '2026-12-08' })
  assert.match(r.stdout, /moved back to its first position/)
  const once = r.overrides
  r = run(dir, ['--write'])
  assert.equal(r.overrides, once, 'the move back replayed wrote an override')
  assert.match(r.stdout, /- plaques\/mv-1 Moved: already there/)
})

test('ST-APPLY-21 apply-corrections F-3c SL-05 a net-zero move (from and to the same) writes nothing, with or without the built record [REQ-10]', () => {
  for (const layers of [{}, { 'plaques-1.json': [{ id: 'mv-1', name: 'Moved', ll: A, approx: true }] }]) {
    const r = run(tree({ overrides: {}, input: mv(A, [51.50001, -0.1], 2), layers }), ['--write', '--unchecked-moves'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.overrides), {}, JSON.stringify(layers))
    assert.match(r.stdout, /- plaques\/mv-1 Moved: already there/)
    assert.match(r.stdout, /Wrote 0 correction/)
  }
  // With another part, that part is applied and the position is left alone.
  const input = mv(A, A)
  input.changes[0].gone = '2026-12-07'
  const r = run(tree({ overrides: {}, input }), ['--write', '--unchecked-moves'])
  assert.deepEqual(JSON.parse(r.overrides), { plaques: { 'mv-1': { access: 'gone', date: '2026-12-08' } } })
  assert.match(r.stdout, /\+ plaques\/mv-1 Moved: already there, gone \(reported 2026-12-07\)/)
})

const gone = (c) => ({ exported: EXPORT, changes: [{ layer: 'plaques', name: 'P', gone: '2026-12-01', ...c }] })

test('ST-APPLY-22 apply-corrections F42 a change is for the record its id names: a src that belongs to another record is refused, in a compact layer too [REQ-10]', () => {
  // Built files that keep src: the src is another record's.
  let layers = { 'plaques-1.json': [{ id: 'op-1', name: 'P', src: 'openplaques 1', ll: A }, { id: 'op-2', name: 'Q', src: 'openplaques 2', ll: B }] }
  let r = run(tree({ overrides: {}, input: gone({ id: 'op-1', src: 'openplaques 2' }), layers }), ['--write'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /- plaques\/op-1 P: its src "openplaques 2" belongs to op-2, not to this record, skipped/)
  // A compact layer's files carry no src: the src's own stable id names another record.
  layers = { 'plaques-1.json': [{ id: 'op-52164', name: 'P', ll: A }, { id: 'op-28182', name: 'Famous', ll: B }] }
  r = run(tree({ overrides: {}, input: gone({ id: 'op-52164', src: 'openplaques 28182' }), layers }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /its src "openplaques 28182" names the record op-28182, not this one, skipped/)
  // Without built files the src still has to fit the id.
  r = run(tree({ overrides: {}, input: gone({ id: 'op-52164', src: 'openplaques 28182' }) }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), {})
  // The record's own src, in a compact layer, is the key, and the line says so.
  r = run(tree({ overrides: {}, input: gone({ id: 'op-52164', src: 'openplaques 52164' }), layers }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), { plaques: { 'openplaques 52164': { access: 'gone', date: '2026-12-08' } } })
  assert.match(r.stdout, /\+ plaques\/op-52164 P: gone \(reported 2026-12-01\) \(written under "openplaques 52164"\)/)
})

test('ST-APPLY-23 apply-corrections F67 a src or id that several records share is never the key: the src gives way to the id, and an id the build gave to several is refused [REQ-10]', () => {
  const layers = { 'goldsworthy-1.json': [
    { id: 'melmerby-washfold', name: 'Melmerby', src: 'sheepfoldscumbria.co.uk (official list)', ll: A },
    { id: 'other-fold', name: 'Other', src: 'sheepfoldscumbria.co.uk (official list)', ll: B }] }
  let r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [{ id: 'melmerby-washfold', layer: 'goldsworthy', name: 'Melmerby', src: 'sheepfoldscumbria.co.uk (official list)', gone: '2026-12-01' }] }, layers }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), { goldsworthy: { 'melmerby-washfold': { access: 'gone', date: '2026-12-08' } } })
  assert.match(r.stdout, /^\+ goldsworthy\/melmerby-washfold Melmerby: gone \(reported 2026-12-01\)$/m)
  // Three ghost signs the build gave lgs-brymay, lgs-brymay-2 and lgs-brymay-3: the first's id names all three to the build.
  const signs = { 'ghostsigns-1.json': [{ id: 'lgs-brymay', name: 'Bryant', ll: A }, { id: 'lgs-brymay-2', name: 'Bryant', ll: B }, { id: 'lgs-brymay-3', name: 'Bryant', ll: B }] }
  r = run(tree({ overrides: {}, input: { exported: EXPORT, changes: [{ id: 'lgs-brymay', layer: 'ghostsigns', name: 'Bryant', gone: '2026-12-01' }] }, layers: signs }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /- ghostsigns\/lgs-brymay Bryant: other records share its id lgs-brymay/)
})

test('ST-APPLY-24 apply-corrections F68 an earlier correction under the record\'s other key is merged into the new one and its entry removed, and the line says so [REQ-10]', () => {
  const layers = { 'plaques-1.json': [{ id: 'op-1201', name: 'P', ll: A }] }
  const before = { plaques: { 'op-1201': { access: 'gone', hide: true, date: '2026-11-01' } } }
  const r = run(tree({ overrides: before, input: { exported: EXPORT, changes: [{ id: 'op-1201', layer: 'plaques', name: 'P', src: 'openplaques 1201', set: { year: '1890' } }] }, layers }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), { plaques: { 'openplaques 1201': { access: 'gone', hide: true, year: '1890', date: '2026-12-08' } } })
  assert.match(r.stdout, /\+ plaques\/op-1201 P: set year \(written under "openplaques 1201"; merged with the earlier correction under "op-1201"\)/)
})

test('ST-APPLY-25 apply-corrections F232 a move of a place that is not in the layers folder is skipped, and with --unchecked-moves its distance is said to be the file\'s own [REQ-10]', () => {
  const input = { exported: EXPORT, changes: [{ id: 'mss-bs-1', layer: 'boundarystones', name: 'Stone', from: [52, -1], to: [52.00007, -1] }] }
  let r = run(tree({ overrides: {}, input }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /- boundarystones\/mss-bs-1 Stone: moved, but its layer is not in data\/layers, so the distance cannot be checked; skipped/)
  // The layer is there but the record is not.
  r = run(tree({ overrides: {}, input, layers: { 'boundarystones-1.json': [{ id: 'mss-bs-2', name: 'Other', ll: A }] } }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), {})
  assert.match(r.stdout, /moved, but the place is not in data\/layers/)
  r = run(tree({ overrides: {}, input }), ['--write', '--unchecked-moves'])
  assert.match(r.stdout, /\+ boundarystones\/mss-bs-1 Stone: moved 8 m by the file's own "from", not checked/)
})

test('ST-APPLY-26 apply-corrections F269 a name change is left out when the id is the slug of the built record\'s name, whatever name the file gives; kept when it is not [REQ-10]', () => {
  const layers = { 'plaques-1.json': [{ id: 'blue-plaque', name: 'Blue plaque', ll: A }, { id: 'op-1201', name: 'Ada Lovelace', ll: B }] }
  const input = { exported: EXPORT, changes: [
    { id: 'blue-plaque', layer: 'plaques', name: 'Something else', set: { name: 'Another name', year: '1901' } },
    { id: 'op-1201', layer: 'plaques', name: 'op 1201', set: { name: 'Ada Lovelace plaque' } }] }
  const r = run(tree({ overrides: {}, input, layers }), ['--write'])
  assert.deepEqual(JSON.parse(r.overrides), { plaques: { 'blue-plaque': { year: '1901', date: '2026-12-08' }, 'op-1201': { name: 'Ada Lovelace plaque', date: '2026-12-08' } } })
  assert.match(r.stdout, /!! left out: plaques\/blue-plaque set.name, which would change its id/)
})
