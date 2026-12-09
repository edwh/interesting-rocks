// Tests of the requirement matrix check (testing.md section 10, as built: tags counted by level, the requirements
// built so far must each have at least one test). Each case builds a small tree under build/check-matrix-test/.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BUILT, M1, extractTitles, importsOf, levelOf, matrix, parseRequirements, tagsOf, testsOnlyFakes } from './check-matrix.mjs'

const script = fileURLToPath(new URL('./check-matrix.mjs', import.meta.url))
const repo = fileURLToPath(new URL('../..', import.meta.url))
const scratch = join(repo, 'build', 'check-matrix-test')
mkdirSync(scratch, { recursive: true })
after(() => rmSync(scratch, { recursive: true, force: true }))

const REQS = `| Id | Requirement | How |
|---|---|---|
${['01 Stack', '02 Installable', '03 See places', '04 Filter', '05 Offline', '06 GPS', '07 Sign in', '08 Reports', '09 Visited',
    '10 Review', '11 Suggest', '12 Alerts', '13 Usage', '14 Privacy', '15 Tests', '16 Later']
  .map((r) => `| REQ-${r} | text | how |`).join('\n')}
`

/** A tree with requirements.md and the given files; returns its root. */
function tree(files) {
  const root = mkdtempSync(join(scratch, 't-'))
  for (const [rel, text] of Object.entries({ 'docs/app/requirements.md': REQS, ...files })) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  return root
}

/** Every built requirement tagged once, in a core test. */
const allM1 = BUILT.map((r, i) => `it('CU-X-${String(i).padStart(2, '0')} covers it [${r}]', () => {})`).join('\n')

test('ST-MATRIX-01 tags are counted by level in TypeScript, Node, Go and Kotlin titles, including multi-line and it.each titles [REQ-15]', () => {
  const root = tree({
    'core/src/a.test.ts': `${allM1}\nit(\n  'CU-A-01 split over lines [REQ-03][REQ-04]',\n  () => {})\nit.each(rows)('AU-B-01 %s each [REQ-09]', () => {})`,
    'mobile/e2e/b.e2e.ts': "test.describe('group [REQ-03]', () => {\n  test('BE-SEE-01 shows pins [REQ-03]', async () => {})\n})",
    'scripts/app/c.test.mjs': "test('ST-C-01 a check [REQ-15]', () => {})",
    'scripts/layers/test/l.test.mjs': "test('ST-L-01 a corrections check [REQ-10]', () => {})",
    'server/internal/d_test.go': 't.Run("SV-AUTH-01 expired link [REQ-07]", func(t *testing.T) {})',
    'mobile/plugins/p/android/src/test/kotlin/E.kt': 'fun `JV-DATA-01 a check REQ-05`() {}',
  })
  const m = matrix(root)
  assert.equal(m.byReq['REQ-03'].CU, 2, 'the BUILT line and the multi-line title')
  assert.equal(m.byReq['REQ-03'].BE, 1, 'test.describe is a group, not a test')
  assert.equal(m.byReq['REQ-04'].CU, 2)
  assert.equal(m.byReq['REQ-09'].AU, 1)
  assert.equal(m.byReq['REQ-15'].ST, 1)
  assert.equal(m.byReq['REQ-07'].SV, 1)
  assert.equal(m.byReq['REQ-10'].ST, 1, 'scripts/layers/test is read')
  assert.equal(m.byReq['REQ-05'].JV, 1)
  assert.deepEqual(m.missing, [])
  assert.deepEqual(m.unknown, [])
  const out = execFileSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.match(out, /REQ-03/)
  assert.match(out, /BE 1/)
})

test('ST-MATRIX-02 a built requirement with no tagged test fails and is named, milestone 4 ones too; one not built yet may have none [REQ-15]', () => {
  const root = tree({ 'core/src/a.test.ts': allM1.split('\n').filter((l) => !l.includes('[REQ-06]') && !l.includes('[REQ-11]')).join('\n') })
  assert.deepEqual(matrix(root).missing, ['REQ-06', 'REQ-11'])
  const r = spawnSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /REQ-06.*no test/)
  assert.match(r.stdout + r.stderr, /REQ-11.*no test/)
  assert.doesNotMatch(r.stdout + r.stderr, /REQ-16.*no test/)
})

test('ST-MATRIX-03 a skipped, todo or fixme test is not counted as proof [REQ-15]', () => {
  const root = tree({
    'core/src/a.test.ts': `${allM1.replace(/^it\('(CU-X-\d+ covers it \[REQ-06\])'/m, "it.skip('$1'")}\nit.todo('CU-T-01 later [REQ-06]')\ntest.fixme('BE-T-01 later [REQ-06]', () => {})`,
  })
  const m = matrix(root)
  assert.equal(m.byReq['REQ-06'].total, 0)
  assert.equal(m.skipped, 3)
  assert.deepEqual(m.missing, ['REQ-06'])
})

test('ST-MATRIX-04 a tag naming a requirement that requirements.md does not list fails [REQ-15]', () => {
  const root = tree({ 'core/src/a.test.ts': `${allM1}\nit('CU-Z-01 a stray tag [REQ-42]', () => {})` })
  assert.deepEqual(matrix(root).unknown, [{ tag: 'REQ-42', file: 'core/src/a.test.ts', title: 'CU-Z-01 a stray tag [REQ-42]' }])
  const r = spawnSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /REQ-42/)
})

test('ST-MATRIX-05 node_modules, build output and files that are not tests are not read [REQ-15]', () => {
  const root = tree({
    'core/src/a.test.ts': allM1,
    'mobile/node_modules/x/y.test.ts': "it('CU-N-01 a dependency [REQ-16]', () => {})",
    'mobile/.output/z.test.ts': "it('CU-N-02 output [REQ-16]', () => {})",
    'mobile/plugins/p/android/build/T.kt': 'fun `JV-N-03 built REQ-16`() {}',
    'core/src/plain.ts': "it('CU-N-04 not a test file [REQ-16]', () => {})",
  })
  assert.equal(matrix(root).byReq['REQ-16'].total, 0)
})

test('ST-MATRIX-06 the level is the prefix of the test id, and a title without a known one counts as other [REQ-15]', () => {
  assert.equal(levelOf('CU-SYNC-04 backoff [REQ-05]'), 'CU')
  assert.equal(levelOf('EM-START-01 starts [REQ-02]'), 'EM')
  assert.equal(levelOf('XX-A-01 odd prefix [REQ-02]'), 'other')
  assert.equal(levelOf('no id at all [REQ-02]'), 'other')
  assert.deepEqual(extractTitles("it(`CU-T-01 template ${x} [REQ-03]`, () => {})", 'ts'), [{ title: 'CU-T-01 template ${x} [REQ-03]', skipped: false }])
  assert.deepEqual(extractTitles("it('CU-T-02 it\\'s escaped [REQ-03]', () => {})", 'ts'), [{ title: "CU-T-02 it's escaped [REQ-03]", skipped: false }])
})

test('ST-MATRIX-08 a test call written inside a string, a template, a comment or a regular expression is not a test; the code around them still is [REQ-15]', () => {
  const src = [
    "const fixture = \"it('CU-S-01 in a string [REQ-16]', () => {})\"",
    "const other = 'test(\"CU-S-02 in single quotes [REQ-16]\", () => {})'",
    'const tpl = `it(\'CU-S-03 in a template [REQ-16]\') ${count / 2} test(\'CU-S-04 after a hole [REQ-16]\')`',
    "// it('CU-S-05 commented out [REQ-16]', () => {})",
    "/* test('CU-S-06 in a block comment [REQ-16]', () => {}) */",
    "const quote = /it's '/g",
    "const half = total / 2; const path = 'a/b'",
    "it('CU-S-07 a real one after all that [REQ-03]', () => { expect(`${a}`).toBe(\"it('x [REQ-16]')\") })",
    "test.each([1, ')'])('CU-S-08 a real each [REQ-04]', () => {})",
  ].join('\n')
  assert.deepEqual(extractTitles(src, 'ts').map((t) => t.title), ['CU-S-07 a real one after all that [REQ-03]', 'CU-S-08 a real each [REQ-04]'])
})

test('ST-MATRIX-09 the fixture files this test file writes add nothing to the real matrix: only its own test() calls count, none of them for REQ-16 [REQ-15]', () => {
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const titles = extractTitles(self, 'ts').map((t) => t.title)
  const calls = self.split('\n').filter((l) => l.startsWith('test(')).length
  assert.equal(titles.length, calls)
  assert.ok(titles.every((t) => /^ST-MATRIX-\d+ /.test(t)), titles.join('\n'))
  const root = tree({ 'scripts/app/check-matrix.test.mjs': self })
  const m = matrix(root)
  assert.equal(m.tests, calls)
  assert.equal(m.byReq['REQ-16'].total, 0)
  assert.equal(m.byReq['REQ-03'].total, 0)
})

test('ST-MATRIX-10 a tag is REQ-nn in square brackets, one or a list; REQ-nn in the prose of a title is not a tag, except in Kotlin, which cannot write brackets [REQ-15]', () => {
  assert.deepEqual(tagsOf('CU-A-01 one [REQ-03]', 'ts'), ['REQ-03'])
  assert.deepEqual(tagsOf('CU-A-02 a list [REQ-06, REQ-13] and another [REQ-09]', 'ts'), ['REQ-06', 'REQ-13', 'REQ-09'])
  assert.deepEqual(tagsOf('ST-A-03 covers REQ-01 to REQ-15 (REQ-02) [REQ-15]', 'ts'), ['REQ-15'])
  assert.deepEqual(tagsOf('SV-A-04 says REQ-08 in prose [REQ-10]', 'go'), ['REQ-10'])
  assert.deepEqual(tagsOf('JV-A-05 a check REQ-05 REQ-12', 'kt'), ['REQ-05', 'REQ-12'])
  const root = tree({ 'core/src/a.test.ts': `${allM1}\nit('CU-P-01 like REQ-16 but tagged [REQ-03]', () => {})` })
  assert.equal(matrix(root).byReq['REQ-16'].total, 0)
})

test('ST-MATRIX-11 a test file that imports only fakes may carry only [REQ-15]: a product tag there fails and is named, and is not counted [REQ-15]', () => {
  const fakesOnly = "import { describe, expect, it } from 'vitest'\nimport type { SecureStore } from '@rocks/core/ports'\nimport {\n  MemoryFiles,\n} from './fakes'\nimport { FakeLog } from '../log/fake'\n"
  assert.deepEqual(importsOf(fakesOnly), ['vitest', './fakes', '../log/fake'])
  assert.equal(testsOnlyFakes(fakesOnly), true)
  assert.equal(testsOnlyFakes(`${fakesOnly}import { createStore } from './store'\n`), false, 'a product module is tested too')
  assert.equal(testsOnlyFakes("import { it } from 'vitest'\nconst s = 'x'\n"), false, 'no import at all is not a test of fakes')
  const root = tree({
    'core/src/a.test.ts': allM1,
    'core/src/ports/fakes.test.ts': `${fakesOnly}it('CU-F-01 the fake answers as told [REQ-14]', () => {})\nit('CU-F-02 the fake fails when told [REQ-15]', () => {})`,
    'core/src/b.test.ts': `${fakesOnly}import { realThing } from './real'\nit('CU-F-03 the product with a fake [REQ-14]', () => {})`,
  })
  const m = matrix(root)
  assert.deepEqual(m.fakeOnly, [{ tag: 'REQ-14', file: 'core/src/ports/fakes.test.ts', title: 'CU-F-01 the fake answers as told [REQ-14]' }])
  assert.equal(m.byReq['REQ-14'].total, 2, 'the BUILT line and CU-F-03, not CU-F-01')
  const r = spawnSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /fakes\.test\.ts.*CU-F-01.*imports only fakes/)
})

test('ST-MATRIX-07 the real requirements file lists REQ-01 onwards with no gap, and the real repository covers every built requirement (REQ-01 to REQ-15) [REQ-15]', () => {
  const reqs = parseRequirements(readFileSync(join(repo, 'docs/app/requirements.md'), 'utf8'))
  assert.ok(reqs.length >= 15, `${reqs.length} requirements`)
  assert.deepEqual(reqs.map((r) => r.id), Array.from({ length: reqs.length }, (_, i) => `REQ-${String(i + 1).padStart(2, '0')}`))
  assert.deepEqual(M1, ['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04', 'REQ-05', 'REQ-06', 'REQ-09', 'REQ-13', 'REQ-15'])
  assert.deepEqual(BUILT, Array.from({ length: 15 }, (_, i) => `REQ-${String(i + 1).padStart(2, '0')}`))
  const m = matrix(repo)
  assert.deepEqual(m.missing, [])
  assert.deepEqual(m.unknown, [])
  assert.deepEqual(m.fakeOnly, [])
})
