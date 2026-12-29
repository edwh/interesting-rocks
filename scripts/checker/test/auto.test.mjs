// The weekly check's routine changes go onto the map by themselves, and anything odd waits (lib/auto.mjs, decision I-91). Against a
// small fixture repository, with no network; the emails (which begin "(This email was written and sent by an AI assistant on Edward's
// behalf.)") are only collected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeRepo, cli, latest, rec, toolDir } from './fixtures/repo.mjs'
import { approve, autoApply, heldMessage, pageItems, sortReport, takeAnswers, whyHeld } from '../lib/auto.mjs'
import { mailText } from '../lib/mail.mjs'

const stones = (n, o = () => ({})) => Array.from({ length: n }, (_, i) => rec(i + 1, o(i + 1)))
const upstream = (f, key, records) => fs.writeFileSync(path.join(f.up, `${key}.json`), JSON.stringify(records))
const places = (f, key) => {
  const m = JSON.parse(fs.readFileSync(path.join(f.repo, 'data', 'layers.json'), 'utf8')).find((l) => l.key === key)
  return Object.fromEntries((m?.files || []).flatMap((x) => JSON.parse(fs.readFileSync(path.join(f.repo, x.file), 'utf8'))).map((r) => [r.id, r]))
}
const data = (f) => ['data/layers.json', ...fs.readdirSync(path.join(f.repo, 'data', 'layers')).sort().map((x) => `data/layers/${x}`)].map((x) => x + fs.readFileSync(path.join(f.repo, x), 'utf8')).join('\n')
const held = (f) => JSON.parse(fs.readFileSync(path.join(toolDir(f), 'held.json'), 'utf8'))
/** A repository with no build steps of its own after the layers, unless the test gives some. */
const make = (o) => makeRepo({ ...o, settings: { auto: {}, ...o.settings } })
let minute = 0
/** One weekly run: the check, then the automatic step. */
function week(f, o = {}) {
  const now = new Date(Date.UTC(2026, 11, 9, 3, minute++)).toISOString()
  const r = cli(f, ['run', '--no-judge', '--force', 'all'], { CHECKER_NOW: now })
  assert.equal(r.status, 0, r.stderr)
  const mails = []
  const log = autoApply({ repo: f.repo, configFile: f.cfg, run: latest(f), clock: () => new Date(now), used: new Set(), publish: undefined, send: (m) => { mails.push({ ...m, text: mailText(m) }); return { ok: true } }, page: { put: () => ({ ok: false, off: true }), link: () => null }, ...o })
  return { log: log.join('\n'), mails }
}

test('added, removed and changed places go on without asking, and nobody is written to', () => {
  const f = make({ keys: { stones: stones(40) } })
  upstream(f, 'stones', [...stones(40, (n) => (n === 5 ? { about: 'A better description.' } : {})).filter((r) => r.id !== 'wd-q7'), rec(41)])
  const { log, mails } = week(f)
  assert.match(log, /^applied .*: 1 sources, with 0 places and 0 layers held back$/)
  const now = places(f, 'stones')
  assert.equal(Object.keys(now).length, 40)
  assert.ok(now['wd-q41'] && !now['wd-q7'])
  assert.equal(now['wd-q5'].about, 'A better description.')
  assert.deepEqual(mails, [])
})

test('one odd place waits as it was while the rest of its layer goes on; it is told once, and goes on when approved', () => {
  const f = make({ keys: { stones: stones(40) } })
  upstream(f, 'stones', [...stones(40, (n) => (n === 3 ? { name: 'Grumbling Obelisk' } : {})), rec(41)])
  // "Stone 3" has a word in common only with names that keep it
  const one = week(f)
  assert.match(one.log, /1 places and 0 layers held back/)
  assert.equal(places(f, 'stones')['wd-q3'].name, 'Stone 3')
  assert.ok(places(f, 'stones')['wd-q41'], 'the new place beside it went on')
  assert.equal(one.mails.length, 1)
  assert.ok(one.mails[0].text.startsWith('(This email was written and sent by an AI assistant'))
  assert.match(one.mails[0].text, /Stone 3, Layer stones\nNew name: Grumbling Obelisk\n/)
  const two = week(f)
  assert.deepEqual(two.mails, [], 'still waiting, but not told again')
  assert.equal(places(f, 'stones')['wd-q3'].name, 'Stone 3')
  assert.deepEqual(Object.keys(held(f)), ['stones/wd-q3'])
  const ok = approve({ repo: f.repo, configFile: f.cfg, which: ['1'] })
  assert.ok(ok.ok, ok.message)
  assert.match(ok.message, /--only stones --force stones/)
  week(f)
  assert.equal(places(f, 'stones')['wd-q3'].name, 'Grumbling Obelisk')
  assert.deepEqual(held(f), {})
  assert.equal(approve({ repo: f.repo, configFile: f.cfg, which: ['1'] }).ok, false)
})

test('a place somebody has marked is not taken off, one nobody has marked is, and when the marks cannot be read none is', () => {
  const f = make({ keys: { stones: stones(40) } })
  upstream(f, 'stones', stones(40).filter((r) => !['wd-q7', 'wd-q8'].includes(r.id)))
  const { mails } = week(f, { used: new Set(['wd-q7']) })
  assert.ok(places(f, 'stones')['wd-q7'])
  assert.ok(!places(f, 'stones')['wd-q8'])
  assert.match(mails[0].text, /somebody has marked it/)
  const g = make({ keys: { stones: stones(40) } })
  upstream(g, 'stones', stones(40).filter((r) => r.id !== 'wd-q7'))
  week(g, { used: null })
  assert.ok(places(g, 'stones')['wd-q7'])
})

test('a layer that would lose many places waits whole; the others go on', () => {
  const f = make({ keys: { stones: stones(200), wells: stones(40, (n) => ({ id: `wd-q${n + 500}`, src: `wikidata Q${n + 500}`, name: `Well ${n}`, ll: [52 + n / 100, -2] })) } })
  const wells = JSON.parse(fs.readFileSync(path.join(f.up, 'wells.json'), 'utf8'))
  upstream(f, 'stones', stones(188))
  upstream(f, 'wells', [...wells, { ...wells[0], id: 'wd-q900', src: 'wikidata Q900', name: 'New Well', ll: [51, -1] }])
  const { log, mails } = week(f)
  assert.match(log, /1 sources, with 0 places and 1 layers held back/)
  assert.equal(Object.keys(places(f, 'stones')).length, 200)
  assert.equal(Object.keys(places(f, 'wells')).length, 41)
  assert.match(mails[0].text, /The whole layer Layer stones/)
})

test('a layer that waits keeps the places it takes from another layer: that one waits with it', () => {
  const all = stones(200, (n) => (n <= 15 ? { name: `War Memorial ${n}`, kind: 'Memorial' } : {}))
  const memorials = Array.from({ length: 5 }, (_, i) => rec(900 + i, { name: `Cross ${i}`, kind: 'Memorial', ll: [52 + i / 100, -2] }))
  const f = make({ keys: { stones: all, memorials }, layers: { memorials: { claims: { from: ['stones'], name: '\\bwar memorial\\b' } } } })
  assert.equal(Object.keys(places(f, 'memorials')).length, 20)
  upstream(f, 'stones', all.map((r, i) => (i < 15 ? { ...r, name: `Obelisk ${i + 1}` } : r)))
  const before = data(f)
  const { mails } = week(f)
  assert.equal(data(f), before)
  assert.equal(mails.length, 1)
  assert.match(mails[0].text, /The whole layer Layer memorials/)
  assert.doesNotMatch(mails[0].text, /The whole layer Layer stones/)
})

test('when the app refuses the data or it cannot be published, everything is put back and the owner is told', () => {
  const f = make({ keys: { stones: stones(40) } })
  upstream(f, 'stones', [...stones(40), rec(41)])
  const before = data(f), seen = path.join(f.root, 'published')
  const a = week(f, { publish: `cp data/layers.json ${seen}; echo the host is away >&2; exit 1` })
  assert.match(a.log, /not applied: it could not be published: the host is away\. Everything was put back as it was/)
  assert.ok(fs.existsSync(seen), 'the publishing ran on the new data')
  assert.equal(data(f), before)
  assert.match(a.mails[0].text, /not on the map yet/)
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
  assert.deepEqual(held(f), {})
})

test('a source that failed leaves its layer alone and is not reported here', () => {
  const f = make({ keys: { stones: stones(40), wells: stones(40, (n) => ({ id: `wd-q${n + 500}`, src: `wikidata Q${n + 500}`, name: `Well ${n}`, ll: [52 + n / 100, -2] })) } })
  upstream(f, 'stones', stones(10))
  upstream(f, 'wells', JSON.parse(fs.readFileSync(path.join(f.up, 'wells.json'), 'utf8')).slice(1))
  const { mails } = week(f)
  assert.equal(Object.keys(places(f, 'stones')).length, 40)
  assert.equal(Object.keys(places(f, 'wells')).length, 39)
  assert.deepEqual(mails, [])
})

test('what makes one place wait', () => {
  const none = new Set(), f = (o) => ({ kind: 'changed', reasons: [], flags: [], before: { id: 'a' }, after: { id: 'a' }, ...o })
  assert.equal(whyHeld(f({ reasons: ['changed at the source: text'] }), none), null)
  assert.match(whyHeld(f({ reasons: ['the licence or credit this record carries changed'] }), none), /credit/)
  assert.match(whyHeld(f({ reasons: ['moved 2400 m, more than 2 km'] }), none), /moved/)
  assert.match(whyHeld(f({ mark: { verdict: 'orphaned' } }), none), /another place/)
  assert.match(whyHeld(f({ override: { case: 'contradicted' } }), none), /by hand/)
  assert.equal(whyHeld(f({ override: { case: 'caught-up' } }), none), null)
  assert.equal(whyHeld(f({ kind: 'removed', after: undefined, mark: { verdict: 'orphaned' } }), none), null)
  assert.match(whyHeld(f({ kind: 'removed', after: undefined, mark: { verdict: 'orphaned' } }), new Set(['a'])), /marked/)
  assert.equal(whyHeld(f({ kind: 'merged', mark: { verdict: 'carried', to: 'b' } }), new Set(['a'])), null, 'its marks follow it')
})

test('an alarm that names no layer stops everything, but for the date and what the real build will say itself', () => {
  const findings = (code) => ({ alarms: [{ code, layers: [], message: code }], layers: [], sources: [] })
  assert.deepEqual(sortReport(findings('build:failed'), null).stop, ['build:failed'])
  assert.deepEqual(sortReport(findings('app:stale-revision'), null).stop, [])
  assert.deepEqual(sortReport(findings('app:F-04'), null).stop, ['app:F-04'])
  assert.deepEqual(sortReport(findings('app:F-04'), null, { buildChecks: true }).stop, [])
})

test('many places waiting for one reason are one item in the email', () => {
  const h = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`art/a${i}`, { key: `art/a${i}`, layer: 'art', id: `a${i}`, name: `Work ${i}`, why: 'the credit or licence of its photo changed' }]))
  const m = heldMessage({ ...h, 'art/z': { key: 'art/z', layer: 'art', id: 'z', name: 'Zed', why: 'it moved more than 2 km' } }, true, () => 'Sculpture')
  const text = mailText(m)
  assert.match(m.subject, /2 map changes are waiting/)
  assert.match(text, /1\. 23 places in Sculpture\nSuch as Work 0; Work 1; Work 10\.\nFor each of them: the credit or licence/)
  assert.match(text, /2\. Zed, Sculpture/)
})

test('the page gets the list, the email its button, and the answers come back: yes goes on, no stays and is not asked again', () => {
  const f = make({ keys: { stones: stones(40) } }), file = path.join(f.root, 'page.json'), answers = path.join(f.root, 'answers.json')
  // a stand-in for rocks-server on its host
  const server = path.join(f.root, 'server.sh')
  fs.writeFileSync(server, `case "$1 $2" in "review-data put") cat > ${file};; "review-data answers") cat ${answers};; "review-link "*) echo "https://example.org/r/abc?to=$4";; *) exit 2;; esac`)
  const env = { ...process.env, CHECKER_REVIEW_COMMAND: `bash ${server}`, CHECKER_MAIL_TO: 'owner@example.org', CHECKER_PUBLISH_COMMAND: '' }
  upstream(f, 'stones', stones(40, (n) => (n === 3 ? { name: 'Grumbling Obelisk' } : n === 4 ? { name: 'Singing Pillar' } : {})))
  const one = week(f, { env, page: undefined })
  const list = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(list.run, latest(f))
  assert.deepEqual(list.items.map((x) => [x.key, x.name, x.now, x.kind, x.layerName]), [['stones/wd-q3', 'Stone 3', 'Grumbling Obelisk', 'changed', 'Layer stones'], ['stones/wd-q4', 'Stone 4', 'Singing Pillar', 'changed', 'Layer stones']])
  assert.equal(one.mails[0].link, 'https://example.org/r/abc?to=/review/data')
  assert.doesNotMatch(one.mails[0].text, /tell Claude/)
  const answer = (i, a, version = list.items[i].version) => ({ key: list.items[i].key, version, answer: a, at: '2026-12-30T08:00:00Z' })
  fs.writeFileSync(answers, JSON.stringify([answer(0, 'yes', 'another'), answer(1, 'no'), { key: '__proto__', version: 'x', answer: 'yes' }]))
  const common = { repo: f.repo, configFile: f.cfg, env }
  assert.deepEqual(takeAnswers(common), { log: ['1 answers read from the review page'], jobs: [] }, 'an answer to another version does not count')
  fs.writeFileSync(answers, JSON.stringify([answer(0, 'yes'), answer(1, 'no')]))
  assert.deepEqual(takeAnswers(common), { log: ['1 answers read from the review page'], jobs: ['stones'] })
  const two = week(f, { env, page: undefined })
  assert.equal(places(f, 'stones')['wd-q3'].name, 'Grumbling Obelisk')
  assert.equal(places(f, 'stones')['wd-q4'].name, 'Stone 4')
  assert.deepEqual(two.mails, [])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).items, [], 'nothing is left to answer')
  // the source offers something else for the refused one: that is a new question
  upstream(f, 'stones', stones(40, (n) => (n === 3 ? { name: 'Grumbling Obelisk' } : n === 4 ? { name: 'Dancing Column' } : {})))
  const three = week(f, { env, page: undefined })
  assert.match(three.mails[0].text, /New name: Dancing Column/)
  assert.equal(places(f, 'stones')['wd-q4'].name, 'Stone 4')
})

test('an answer that cannot be read is said, and changes nothing', () => {
  const f = make({ keys: { stones: stones(40) } })
  const r = takeAnswers({ repo: f.repo, configFile: f.cfg, env: { ...process.env, CHECKER_REVIEW_COMMAND: 'echo away >&2; exit 1 #' } })
  assert.deepEqual(r, { log: ['the answers on the review page could NOT be read: away'], jobs: [] })
})

test('a name that is only the start of a longer text is advised against', () => {
  const [x] = pageItems({ a: { key: 'a', layer: 'p', id: 'a', version: 'v', kind: 'changed', name: 'Old Workshop', now: 'A rare survivor from the first\u2026', why: 'the new name has nothing in common with the old one' } }, () => 'Plaques')
  assert.equal(x.suggested, 'no')
})

test('what goes to the page keeps to its limits: one line, and not too long', () => {
  const [x] = pageItems({ a: { key: 'a', layer: 'p', id: 'a', version: 'v', kind: 'changed', name: 'Two\nlines\u0007 here', now: 'word '.repeat(100), why: 'x'.repeat(3000) } }, () => 'Plaques')
  assert.equal(x.name, 'Two lines here')
  assert.deepEqual([[...x.now].length, [...x.why].length], [200, 1000])
})
