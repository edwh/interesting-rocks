// Places added in the app go on the map with the automatic update (lib/places.mjs, decisions I-91 and I-92). Against a small fixture
// repository and a stand-in for rocks-server; the emails (which begin "(This email was written and sent by an AI assistant on Edward's
// behalf.)") are only collected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeRepo, rec, REPO, toolDir } from './fixtures/repo.mjs'
import { LIVE, updateAppPlaces } from '../lib/places.mjs'

const id = (n) => `ir-0193f0c2-7b1e-7c3a-9d4e-${String(n).padStart(12, '0')}`
const place = (n, o = {}) => ({ id: id(n), layer: 'stones', name: `Found ${n}`, ll: [51 + n / 100, -1], added: '2026-12-29', ...o })
function setUp() {
  const f = makeRepo({ keys: { stones: Array.from({ length: 20 }, (_, i) => rec(i + 1)) }, settings: { auto: {} } })
  fs.copyFileSync(path.join(REPO, 'scripts/layers/apply-corrections.mjs'), path.join(f.repo, 'scripts/layers/apply-corrections.mjs'))
  const list = path.join(f.root, 'current.json'), told = path.join(f.root, 'told.txt'), server = path.join(f.root, 'server.sh')
  fs.writeFileSync(server, `case "$1" in places-current) cat ${list};; places-published) [ ! -e ${f.root}/deaf ] || { echo no >&2; exit 1; }; { echo "$2 $(cat)"; } >> ${told};; *) exit 2;; esac`)
  const env = { ...process.env, CHECKER_REVIEW_COMMAND: `bash ${server}`, CHECKER_APP_PLACES: '1' }
  return { f, mails: [], current: (places) => fs.writeFileSync(list, JSON.stringify({ places })), told: () => (fs.existsSync(told) ? fs.readFileSync(told, 'utf8').trim().split('\n') : []), env }
}
const update = (s, o = {}) => updateAppPlaces({ repo: s.f.repo, configFile: s.f.cfg, env: s.env, publish: undefined, send: (m) => { s.mails.push(m); return { ok: true } }, ...o }).join('\n')
const built = (f) => JSON.parse(fs.readFileSync(path.join(f.repo, 'data/layers.json'), 'utf8')).flatMap((l) => l.files.flatMap((x) => JSON.parse(fs.readFileSync(path.join(f.repo, x.file), 'utf8')))).map((r) => r.id)
const mine = (f) => built(f).filter((x) => x.startsWith('ir-')).sort()

test('new places go on and refused ones come off with nothing else changed, and the server is told only what is live', () => {
  const s = setUp()
  s.current([place(1), place(2)])
  assert.match(update(s), /2 new, 0 taken off, 2 in all/)
  assert.deepEqual(mine(s.f), [id(1), id(2)])
  assert.deepEqual(s.told(), [JSON.stringify({ ids: [id(1), id(2)] })])
  assert.equal(update(s), '', 'nothing changed: nothing is built, published or told')
  assert.equal(s.told().length, 1)
  s.current([place(2)])
  assert.match(update(s), /0 new, 1 taken off, 1 in all/)
  assert.deepEqual(mine(s.f), [id(2)])
  s.current([])
  update(s)
  assert.deepEqual(mine(s.f), [])
  assert.equal(built(s.f).length, 20)
  assert.equal(s.told().at(-1), '--none {"ids":[]}', 'an empty list is said to be meant')
  assert.deepEqual(s.mails, [])
})

test('a publish that fails puts everything back, tells nobody but the owner, and the places go on at the next run', () => {
  const s = setUp()
  s.current([place(1)])
  assert.match(update(s, { publish: 'echo the host is away >&2; exit 1' }), /could NOT be updated: it could not be published: the host is away/)
  assert.deepEqual(mine(s.f), [])
  assert.ok(!fs.existsSync(path.join(s.f.repo, LIVE)))
  assert.deepEqual(s.told(), [])
  assert.equal(s.mails.length, 1)
  update(s, { publish: 'true' })
  assert.deepEqual(mine(s.f), [id(1)])
  assert.equal(s.told().length, 1)
})

test('when the server could not be told, it is told at the next run without publishing again', () => {
  const s = setUp()
  s.current([place(1)])
  fs.writeFileSync(path.join(s.f.root, 'deaf'), '')
  assert.match(update(s), /the server could NOT be told/)
  fs.rmSync(path.join(s.f.root, 'deaf'))
  assert.equal(update(s, { publish: 'exit 1' }), '')
  assert.equal(s.told().length, 1)
})

test('no list, or one that has lost most of its places, changes nothing', () => {
  const s = setUp()
  s.current(Array.from({ length: 30 }, (_, i) => place(i + 1)))
  update(s)
  s.current([place(1)])
  assert.match(update(s), /lost 29 of 30 places at once/)
  fs.writeFileSync(path.join(s.f.root, 'current.json'), 'oh no')
  assert.match(update(s), /the server did not give its list/)
  assert.equal(mine(s.f).length, 30)
  assert.equal(s.mails.length, 2)
})

test('a place that is not usable is left out and said; one a source lists too leads to that record', () => {
  const s = setUp()
  s.current([place(1, { layer: 'nowhere' }), place(2), place(3, { name: 'Stone 5', ll: [54.05, -3] })])
  const log = update(s)
  assert.match(log, /could NOT be put on the map: app place ir-.*1: not a layer of the map, skipped/)
  assert.deepEqual(mine(s.f), [id(2)])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.f.repo, 'build/app-merged.json'), 'utf8')), { [id(3)]: 'wd-q5' })
  assert.ok(fs.existsSync(path.join(toolDir(s.f), 'app-places-told.json')))
})

test('it does nothing until it is switched on', () => {
  const s = setUp()
  assert.equal(update(s, { env: { ...s.env, CHECKER_APP_PLACES: undefined } }), '')
})
