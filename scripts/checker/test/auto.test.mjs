// What the check finds goes onto the map by itself, and only a fault in reading a source is left out (lib/auto.mjs, decision I-94).
// Against a small fixture repository, with no network; the emails (which begin "(This email was written and sent by an AI assistant on
// Edward's behalf.)") are only collected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeRepo, cli, latest, rec } from './fixtures/repo.mjs'
import { autoApply, faultsIn } from '../lib/auto.mjs'
import { mailHtml, mailText } from '../lib/mail.mjs'

const stones = (n, o = () => ({})) => Array.from({ length: n }, (_, i) => rec(i + 1, o(i + 1)))
const wells = (n) => stones(n, (i) => ({ id: `wd-q${i + 500}`, src: `wikidata Q${i + 500}`, name: `Well ${i}`, ll: [52 + i / 100, -2] }))
const upstream = (f, key, records) => fs.writeFileSync(path.join(f.up, `${key}.json`), JSON.stringify(records))
const places = (f, key) => {
  const m = JSON.parse(fs.readFileSync(path.join(f.repo, 'data', 'layers.json'), 'utf8')).find((l) => l.key === key)
  return Object.fromEntries((m?.files || []).flatMap((x) => JSON.parse(fs.readFileSync(path.join(f.repo, x.file), 'utf8'))).map((r) => [r.id, r]))
}
const count = (f, key) => Object.keys(places(f, key)).length
const data = (f) => ['data/layers.json', ...fs.readdirSync(path.join(f.repo, 'data', 'layers')).sort().map((x) => `data/layers/${x}`)].map((x) => x + fs.readFileSync(path.join(f.repo, x), 'utf8')).join('\n')
const make = (o) => makeRepo({ ...o, settings: { auto: {}, ...o.settings } })
let minute = 0
/** One weekly run: the check, then the automatic step. */
function week(f, o = {}) {
  const now = new Date(Date.UTC(2026, 11, 9, 3, minute++)).toISOString()
  const r = cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: now })
  assert.equal(r.status, 0, r.stderr)
  const mails = []
  const log = autoApply({ repo: f.repo, configFile: f.cfg, run: latest(f), clock: () => new Date(now), publish: undefined, send: (m) => { mails.push({ ...m, text: mailText(m), html: mailHtml(m) }); return { ok: true } }, ...o })
  return { log: log.join('\n'), mails }
}

test('the source is authoritative: added, removed, renamed, moved and changed places all go on, and nobody is asked', () => {
  const f = make({ keys: { stones: stones(40) } })
  const change = { 3: { name: 'Grumbling Obelisk' }, 4: { name: 'Singing Pillar', ll: [54.05, -2.9] }, 5: { about: 'A better description.' }, 6: { ll: [55.5, -3] } }
  upstream(f, 'stones', [...stones(40, (n) => change[n] || {}).filter((r) => r.id !== 'wd-q7'), rec(41)])
  const { log, mails } = week(f)
  assert.match(log, /^applied .*: 1 sources$/)
  const now = places(f, 'stones')
  assert.equal(Object.keys(now).length, 40)
  assert.ok(now['wd-q41'] && !now['wd-q7'])
  assert.deepEqual([now['wd-q3'].name, now['wd-q4'].ll, now['wd-q5'].about, now['wd-q6'].ll], ['Grumbling Obelisk', [54.05, -2.9], 'A better description.', [55.5, -3]])
  assert.deepEqual(mails, [])
})

test('a layer that loses a few percent goes on; one that loses over a tenth is left as it was and told once, and the others go on', () => {
  const f = make({ keys: { stones: stones(200), wells: wells(40) } })
  upstream(f, 'stones', stones(188))
  assert.deepEqual(week(f).mails, [])
  assert.equal(count(f, 'stones'), 188)
  // a tenth and more of the layer under new ids, which the fetch itself does not notice
  upstream(f, 'stones', stones(188, (n) => (n <= 30 ? { id: `wd-q${n + 2000}`, src: `wikidata Q${n + 2000}` } : {})))
  upstream(f, 'wells', wells(41))
  const one = week(f)
  assert.match(one.log, /1 sources, with 1 layers left as they were/)
  assert.ok(places(f, 'stones')['wd-q1'])
  assert.equal(count(f, 'wells'), 41)
  assert.equal(one.mails.length, 1)
  assert.ok(one.mails[0].text.startsWith('(This email was written and sent by an AI assistant'))
  assert.match(one.mails[0].subject, /Layer stones could not be brought up to date/)
  assert.match(one.mails[0].text, /Nothing is needed from you/)
  assert.deepEqual(week(f).mails, [], 'not told again while it lasts')
})

test('a layer left as it is keeps the places it takes from another layer: that one is left too', () => {
  const all = stones(200, (n) => (n <= 15 ? { name: `War Memorial ${n}`, kind: 'Memorial' } : {}))
  const memorials = Array.from({ length: 5 }, (_, i) => rec(900 + i, { name: `Cross ${i}`, kind: 'Memorial', ll: [52 + i / 100, -2] }))
  const f = make({ keys: { stones: all, memorials }, layers: { memorials: { claims: { from: ['stones'], name: '\\bwar memorial\\b' } } } })
  assert.equal(count(f, 'memorials'), 20)
  upstream(f, 'stones', all.map((r, i) => (i < 15 ? { ...r, name: `Obelisk ${i + 1}` } : r)))
  const before = data(f), { mails } = week(f)
  assert.equal(data(f), before)
  assert.equal(mails.length, 1)
})

test('when the app refuses the data or it cannot be published, everything is put back and the owner is told', () => {
  const f = make({ keys: { stones: stones(40) } })
  upstream(f, 'stones', [...stones(40), rec(41)])
  const before = data(f), seen = path.join(f.root, 'published')
  const a = week(f, { publish: `cp data/layers.json ${seen}; echo the host is away >&2; exit 1` })
  assert.match(a.log, /not applied: it could not be published: the host is away\. Everything was put back as it was/)
  assert.ok(fs.existsSync(seen), 'the publishing ran on the new data')
  assert.equal(data(f), before)
  assert.match(a.mails[0].text, /The map is as it was before/)
  fs.writeFileSync(path.join(f.repo, 'refuse.mjs'), "console.error('FAIL F-16: too many gone'); process.exit(1)")
  const cfg = JSON.parse(fs.readFileSync(f.cfg, 'utf8'))
  fs.writeFileSync(f.cfg, JSON.stringify({ ...cfg, auto: { appBuild: ['refuse.mjs'] } }))
  const b = week(f, { publish: `touch ${seen}-2` })
  assert.match(b.log, /the app's data build refused it: FAIL F-16/)
  assert.ok(!fs.existsSync(`${seen}-2`), 'and nothing was published')
  assert.equal(data(f), before)
  fs.writeFileSync(f.cfg, JSON.stringify(cfg))
  week(f, { publish: 'true' })
  assert.ok(places(f, 'stones')['wd-q41'], 'the next week it goes on')
})

test('a source that failed leaves its layer alone and is not reported here', () => {
  const f = make({ keys: { stones: stones(40), wells: wells(40) } })
  upstream(f, 'stones', stones(10))
  upstream(f, 'wells', wells(40).slice(1))
  const { mails } = week(f)
  assert.deepEqual([count(f, 'stones'), count(f, 'wells')], [40, 39])
  assert.deepEqual(mails, [])
})

test('what counts as a fault', () => {
  const of = (code, count, o = {}) => faultsIn({ alarms: [{ code, count, layers: code.includes('art') ? ['art'] : [], message: code }], sources: [], layers: [{ key: 'art', counts: { before: 1000 } }] }, o)
  const left = (...a) => [...of(...a).layers.keys()]
  assert.deepEqual(left('credit:art', 500), [], 'a changed credit is the source\'s to change')
  assert.deepEqual(left('loss:layer:art', 100), [])
  assert.deepEqual(left('loss:layer:art', 101), ['art'])
  assert.deepEqual(left('churn:layer:art', 101), ['art'])
  assert.deepEqual(left('photos:layer:art', 31), ['art'], 'photos lost by many at once are a failed look-up')
  assert.deepEqual(of('build:failed').stop, ['build:failed'])
  assert.deepEqual(of('app:stale-revision').stop, [])
  assert.deepEqual(of('app:F-04').stop, ['app:F-04'])
  assert.deepEqual(of('app:F-04', 0, { buildChecks: true }).stop, [])
})
