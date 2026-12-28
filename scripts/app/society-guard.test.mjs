// The Milestone Society's records never reach git (the repository is public; the Society's data is used by permission).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findSocietyData, SOCIETY_ONLY_LAYERS } from './society-guard.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARD = join(ROOT, 'scripts', 'app', 'society-guard.mjs')
const run = (args, cwd) => spawnSync(process.execPath, [GUARD, ...args], { cwd, encoding: 'utf8' })

test('SG-01 nothing committed at HEAD is the Society\'s data', () => {
  const r = run(['HEAD'], ROOT)
  assert.equal(r.status, 0, r.stderr)
})

test('SG-02 each kind of Society data is found, and code or photo credits naming it are not', () => {
  const found = findSocietyData([
    { path: 'data/layers/milestones-1.json', text: '[{"id":"osm-n1"},{"id": "mss-ch_chwa03","name":"Milepost"}]' },
    { path: 'data/layers/tollhouses-2.json', text: null },
    { path: 'core/fixtures/x/waysidecrosses-1.json', text: '[]' },
    { path: 'scripts/work/raw/MS_Database.xlsx', text: null },
    { path: 'data/layers.json', text: '[{"attribution":"Milestone data © The Milestone Society, used with permission"}]' },
  ])
  assert.equal(found.length, 5, found.join('\n'))
  assert.deepEqual(findSocietyData([
    { path: 'site/app/lib/society.ts', text: "export const fromSociety = (id) => id.startsWith('mss-')" },
    { path: 'data/layers/milestones-1.json', text: '[{"id":"nhle-1","photo":{"artist":"Milestone Society","license":"CC BY-SA 2.0"}}]' },
    { path: 'data/layers.json', text: '[{"source":"Historic England"}]' },
    { path: 'data/layers/tollhousesx-1.json', text: '[]' },
  ]), [])
  assert.deepEqual(SOCIETY_ONLY_LAYERS, ['boundarystones', 'tollhouses', 'waysidecrosses'])
})

test('SG-06 the tests\' made-up record may be in the fixtures, and nowhere else; a real number there is found', () => {
  const at = (path, id) => findSocietyData([{ path, text: `[{"id":"${id}","name":"Milestone, A56"}]` }]).length
  assert.equal(at('core/fixtures/places/v1/data/layers/milestones-1.json', 'mss-zz_test01'), 0)
  assert.equal(at('core/fixtures/places/v1/data/layers/milestones-1.json', 'mss-ch_chwa03'), 1)
  assert.equal(at('core/fixtures/places/v1/data/layers/milestones-1.json', 'mss-zz_other'), 1)
  assert.equal(at('data/layers/milestones-1.json', 'mss-zz_test01'), 1)
  assert.equal(at('mobile/core/fixtures/x.json', 'mss-zz_test01'), 1)
})

test('SG-03 --staged refuses a commit that adds Society records and allows one that does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'society-guard-'))
  try {
    const git = (...a) => assert.equal(spawnSync('git', a, { cwd: dir }).status, 0, `git ${a.join(' ')}`)
    git('init', '-q')
    mkdirSync(join(dir, 'data', 'layers'), { recursive: true })
    writeFileSync(join(dir, 'data', 'layers', 'rocks-1.json'), '[{"id":"osm-n1"}]')
    git('add', '.')
    assert.equal(run(['--staged'], dir).status, 0)
    writeFileSync(join(dir, 'data', 'layers', 'milestones-1.json'), '[{"id":"mss-aa-yo-seat"}]')
    git('add', '.')
    const r = run(['--staged'], dir)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /data\/layers\/milestones-1\.json: has Milestone Society records/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('SG-05 --push refuses a push with Society records in any commit, also one a later commit removed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'society-guard-'))
  try {
    const git = (...a) => {
      const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' })
      assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`)
      return r.stdout.trim()
    }
    const push = (lines) => spawnSync(process.execPath, [GUARD, '--push'], { cwd: dir, encoding: 'utf8', input: lines })
    git('init', '-q')
    git('config', 'user.email', 'test@example.org')
    git('config', 'user.name', 'Test')
    mkdirSync(join(dir, 'data', 'layers'), { recursive: true })
    writeFileSync(join(dir, 'data', 'layers', 'rocks-1.json'), '[{"id":"osm-n1"}]')
    git('add', '.')
    git('commit', '-qm', 'clean')
    const clean = git('rev-parse', 'HEAD')
    const ZERO = '0'.repeat(40)
    assert.equal(push(`refs/heads/main ${clean} refs/heads/main ${ZERO}\n`).status, 0, 'a new branch with clean commits')
    writeFileSync(join(dir, 'data', 'layers', 'tollhouses-1.json'), '[]')
    git('add', '.')
    git('commit', '-qm', 'oops')
    const oops = git('rev-parse', 'HEAD')
    git('rm', '-q', 'data/layers/tollhouses-1.json')
    git('commit', '-qm', 'removed again')
    const tip = git('rev-parse', 'HEAD')
    const r = push(`refs/heads/main ${tip} refs/heads/main ${clean}\n`)
    assert.equal(r.status, 1)
    assert.match(r.stderr, new RegExp(`${oops.slice(0, 10)} data/layers/tollhouses-1\\.json`))
    assert.equal(push(`(delete) ${ZERO} refs/heads/old ${tip}\n`).status, 0, 'deleting a branch sends nothing')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('SG-04 the hooks run the guard, and make hooks switches them on', () => {
  for (const [name, mode] of [['pre-commit', '--staged'], ['pre-push', '--push']]) {
    const hook = join(ROOT, '.githooks', name)
    assert.ok(statSync(hook).mode & 0o111, `${name} is executable`)
    assert.ok(readFileSync(hook, 'utf8').includes(`society-guard.mjs ${mode}`), name)
  }
  assert.match(readFileSync(join(ROOT, 'Makefile'), 'utf8'), /git config core\.hooksPath \.githooks/)
})
