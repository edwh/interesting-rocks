// Tests of the requirement matrix check (testing.md section 10, as built: tags counted by level, milestone-1
// requirements must each have at least one test). Each case builds a small tree under build/check-matrix-test/.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { M1, extractTitles, levelOf, matrix, parseRequirements } from './check-matrix.mjs'

const script = fileURLToPath(new URL('./check-matrix.mjs', import.meta.url))
const repo = fileURLToPath(new URL('../..', import.meta.url))
const scratch = join(repo, 'build', 'check-matrix-test')
mkdirSync(scratch, { recursive: true })
after(() => rmSync(scratch, { recursive: true, force: true }))

const REQS = `| Id | Requirement | How |
|---|---|---|
${['01 Stack', '02 Installable', '03 See places', '04 Filter', '05 Offline', '06 GPS', '07 Sign in', '09 Visited', '13 Usage', '15 Tests']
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

/** Every milestone-1 requirement tagged once, in a core test. */
const allM1 = M1.map((r, i) => `it('CU-X-${String(i).padStart(2, '0')} covers it [${r}]', () => {})`).join('\n')

test('ST-MATRIX-01 tags are counted by level in TypeScript, Node, Go and Kotlin titles, including multi-line and it.each titles [REQ-15]', () => {
  const root = tree({
    'core/src/a.test.ts': `${allM1}\nit(\n  'CU-A-01 split over lines [REQ-03][REQ-04]',\n  () => {})\nit.each(rows)('AU-B-01 %s each [REQ-09]', () => {})`,
    'mobile/e2e/b.e2e.ts': "test.describe('group [REQ-03]', () => {\n  test('BE-SEE-01 shows pins [REQ-03]', async () => {})\n})",
    'scripts/app/c.test.mjs': "test('ST-C-01 a check [REQ-15]', () => {})",
    'server/internal/d_test.go': 't.Run("SV-AUTH-01 expired link [REQ-07]", func(t *testing.T) {})',
    'mobile/plugins/p/android/src/test/kotlin/E.kt': 'fun `JV-DATA-01 a check REQ-05`() {}',
  })
  const m = matrix(root)
  assert.equal(m.byReq['REQ-03'].CU, 2, 'the M1 line and the multi-line title')
  assert.equal(m.byReq['REQ-03'].BE, 1, 'test.describe is a group, not a test')
  assert.equal(m.byReq['REQ-04'].CU, 2)
  assert.equal(m.byReq['REQ-09'].AU, 1)
  assert.equal(m.byReq['REQ-15'].ST, 1)
  assert.equal(m.byReq['REQ-07'].SV, 1)
  assert.equal(m.byReq['REQ-05'].JV, 1)
  assert.deepEqual(m.missing, [])
  assert.deepEqual(m.unknown, [])
  const out = execFileSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.match(out, /REQ-03/)
  assert.match(out, /BE 1/)
})

test('ST-MATRIX-02 a milestone-1 requirement with no tagged test fails and is named [REQ-15]', () => {
  const root = tree({ 'core/src/a.test.ts': allM1.split('\n').filter((l) => !l.includes('[REQ-06]')).join('\n') })
  assert.deepEqual(matrix(root).missing, ['REQ-06'])
  const r = spawnSync('node', [script, '--root', root], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /REQ-06.*no test/)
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
    'mobile/node_modules/x/y.test.ts': "it('CU-N-01 a dependency [REQ-07]', () => {})",
    'mobile/.output/z.test.ts': "it('CU-N-02 output [REQ-07]', () => {})",
    'mobile/plugins/p/android/build/T.kt': 'fun `JV-N-03 built REQ-07`() {}',
    'core/src/plain.ts': "it('CU-N-04 not a test file [REQ-07]', () => {})",
  })
  assert.equal(matrix(root).byReq['REQ-07'].total, 0)
})

test('ST-MATRIX-06 the level is the prefix of the test id, and a title without a known one counts as other [REQ-15]', () => {
  assert.equal(levelOf('CU-SYNC-04 backoff [REQ-05]'), 'CU')
  assert.equal(levelOf('EM-START-01 starts [REQ-02]'), 'EM')
  assert.equal(levelOf('XX-A-01 odd prefix [REQ-02]'), 'other')
  assert.equal(levelOf('no id at all [REQ-02]'), 'other')
  assert.deepEqual(extractTitles("it(`CU-T-01 template ${x} [REQ-03]`, () => {})", 'ts'), [{ title: 'CU-T-01 template ${x} [REQ-03]', skipped: false }])
  assert.deepEqual(extractTitles("it('CU-T-02 it\\'s escaped [REQ-03]', () => {})", 'ts'), [{ title: "CU-T-02 it's escaped [REQ-03]", skipped: false }])
})

test('ST-MATRIX-07 the real requirements file lists REQ-01 to REQ-17 and the real repository covers every milestone-1 requirement [REQ-15]', () => {
  const reqs = parseRequirements(readFileSync(join(repo, 'docs/app/requirements.md'), 'utf8'))
  assert.deepEqual(reqs.map((r) => r.id), Array.from({ length: 17 }, (_, i) => `REQ-${String(i + 1).padStart(2, '0')}`))
  assert.deepEqual(M1, ['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04', 'REQ-05', 'REQ-06', 'REQ-09', 'REQ-13', 'REQ-15'])
  const m = matrix(repo)
  assert.deepEqual(m.missing, [])
  assert.deepEqual(m.unknown, [])
})
