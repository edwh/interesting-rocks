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

test('SG-04 the pre-commit hook runs the guard, and make hooks switches it on', () => {
  const hook = join(ROOT, '.githooks', 'pre-commit')
  assert.ok(statSync(hook).mode & 0o111, 'the hook is executable')
  assert.match(readFileSync(hook, 'utf8'), /society-guard\.mjs --staged/)
  assert.match(readFileSync(join(ROOT, 'Makefile'), 'utf8'), /git config core\.hooksPath \.githooks/)
})
