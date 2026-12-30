// The Wikidata part of scripts/layers/interests/layers.py, with no network: the query each theme sends (the caves
// query leaves out the Northern Ireland filter that timed it out; every other theme keeps it), and how the answers
// to one query per class are merged into one record per item, which build.ingb then keeps to Great Britain by
// position. The query service is replaced by a stand-in that answers from canned rows. Run: node --test scripts/layers/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const INTERESTS = path.join(HERE, '..', 'interests')

/** Run Python with layers.py imported, its query service replaced by `answers` (class id -> rows); returns its JSON. */
function py(code, answers = {}) {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'interests-wd-'))
  const harness = `
import sys, json, re
sys.path.insert(0, ${JSON.stringify(INTERESTS)})
import layers, build
answers = json.loads(${JSON.stringify(JSON.stringify(answers))})
sent = []
def sparql(q):
    sent.append(q)
    cls = re.search(r'wd:(Q\\d+)[.}]', q.split('WHERE', 1)[1]).group(1)
    return answers.get(cls, [])
layers.sparql = sparql
layers.time.sleep = lambda s: None
build.R = ${JSON.stringify(raw + '/')}
${code}
`
  const r = spawnSync('python3', ['-I', '-c', harness], { encoding: 'utf8', env: { ...process.env, LAYER_RAW: raw, PYTHONDONTWRITEBYTECODE: '1' } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

const NI = 'FILTER NOT EXISTS{?s wdt:P131* wd:Q26}'
const row = (q, name, cls, co, o = {}) => ({ s: { value: `http://www.wikidata.org/entity/${q}` }, sLabel: { value: name }, co: { value: co }, clsLabel: { value: cls }, ...o })

test('the caves and trees queries have no Northern Ireland filter; every other theme keeps it and is otherwise as before', () => {
  const q = py(`print(json.dumps({t: [layers.wd_query(t, c) for c in json.load(open(layers.Qd + 'wikidata-themes.json'))[t]] for t in ['caves', 'wells', 'follies', 'hillfigures', 'prehistoric', 'trees']}))`)
  const body = (s) => s.split('\n').filter((l) => !l.startsWith('#')).join('\n')
  assert.equal(q.caves.length, 3)
  for (const s of q.caves) { assert.ok(!body(s).includes(NI)); assert.match(body(s), /\?cls wdt:P279\* wd:Q\d+\./) }
  assert.ok(!body(q.trees[0]).includes(NI))
  for (const t of ['wells', 'follies', 'hillfigures', 'prehistoric']) for (const s of q[t]) assert.ok(body(s).includes(NI), t)
  assert.match(body(q.trees[0]), /VALUES \?cls\{wd:Q811534\}/)
  for (const s of [...q.caves, ...q.wells]) assert.ok(!/\{[A-Z_]+\}/.test(body(s)), 'every placeholder is filled')
  // Apart from the filter, the caves query is the one every theme sends.
  assert.equal(body(q.caves[1]).replace(/\s+/g, ' '), body(q.wells[0]).replace(NI, '').replace('wd:Q1371047', 'wd:Q35509').replace(/\s+/g, ' '))
})

test('the answers to the caves classes merge into one record per item, and Northern Ireland is left out by position', () => {
  const answers = {
    // show cave
    Q2232001: [row('Q1', 'Wookey Hole Caves', 'show cave', 'Point(-2.6719 51.2275)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg' } })],
    // cave (the closure includes show caves, so the show cave comes again with both classes)
    Q35509: [
      row('Q1', 'Wookey Hole Caves', 'show cave', 'Point(-2.6719 51.2275)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg' }, art: { value: 'https://en.wikipedia.org/wiki/Wookey_Hole_Caves' } }),
      row('Q2', 'Goatchurch Cavern', 'cave', 'Point(-2.7442 51.3017)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/B1.jpg' } }),
      row('Q2', 'Goatchurch Cavern', 'cave', 'Point(-2.7442 51.3017)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/B2.jpg' } }),
      row('Q3', 'Marble Arch Caves', 'show cave', 'Point(-7.814 54.258)'),
      row('Q4', 'Grotto at Somewhere', 'grotto', 'Point(-1.5 52.5)'),
    ],
    // show mine
    Q1506469: [row('Q5', 'Chislehurst Caves', 'show mine', 'Point(0.0597 51.4108)')],
  }
  const out = py(`
d = layers.wd_fetch('caves')
json.dump(d, open(build.R + 'wd-caves.json', 'w'))
recs = build.wdrecs('caves', build.caves_wd)
grottoes = build.wdrecs('caves', lambda d: {'group': 'Grotto', '_score': 1} if build.has(d, 'grotto', 'shell grotto') else None)
print(json.dumps({'items': sorted(d, key=lambda x: x['q']), 'sent': len(sent), 'caves': sorted(r['src'] for r in recs), 'grottoes': [r['src'] for r in grottoes]}))
`, answers)
  assert.equal(out.sent, 3, 'one query per class')
  const byQ = Object.fromEntries(out.items.map((d) => [d.q, d]))
  assert.deepEqual(Object.keys(byQ), ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'])
  assert.deepEqual(byQ.Q1.cls, ['show cave'])
  assert.deepEqual(byQ.Q1.photos, ['http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg'])
  assert.equal(byQ.Q1.wp, 'https://en.wikipedia.org/wiki/Wookey_Hole_Caves')
  assert.equal(byQ.Q2.photos.length, 2)
  assert.deepEqual(out.caves, ['wikidata Q1', 'wikidata Q2', 'wikidata Q5'], 'the grotto goes to follies; the Northern Ireland cave is left out by position')
  assert.deepEqual(out.grottoes, ['wikidata Q4'])
})

test('the same answer in another row order gives the same items and the same merged records', () => {
  // Two records for one cave 10 m apart: build.merge keeps the first one's name and puts its id first.
  const rows = [
    row('Q900', 'Marilyn', 'cave', 'Point(-2.3805 54.147)'),
    row('Q12', 'Disappointment Pot', 'cave', 'Point(-2.38052 54.147)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/B.jpg' } }),
    row('Q12', 'Disappointment Pot', 'cave', 'Point(-2.38052 54.147)', { p: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg' } }),
    row('Q7', 'Gaping Gill', 'cave', 'Point(-2.38249 54.1496)'),
  ]
  const code = `
d = layers.wd_fetch('caves')
json.dump(d, open(build.R + 'wd-caves.json', 'w'))
recs = build.merge(build.wdrecs('caves', build.caves_wd))
print(json.dumps({'items': d, 'recs': [(r['name'], r['src']) for r in recs]}))
`
  const a = py(code, { Q35509: rows })
  const b = py(code, { Q35509: rows.slice().reverse() })
  assert.deepEqual(a, b)
  assert.deepEqual(a.items.map((d) => d.q), ['Q7', 'Q12', 'Q900'], 'items by Q number')
  assert.equal(a.items[1].photos.length, 2)
  assert.deepEqual(a.recs.map((r) => r[0]).sort(), ['Disappointment Pot', 'Gaping Gill'])
})

test('a Commons search that is too busy is asked again, and one that stays busy fails the fetch instead of coming out short', () => {
  const page = { query: { pages: { 1: { title: 'File:A.jpg', coordinates: [{ lat: 52, lon: -1 }], categories: [{ title: 'Category:X' }] } } } }
  const stand = `
import urllib.parse
busy = {'error': {'code': 'cirrussearch-too-busy-error', 'info': 'Search is currently too busy. Please try again later.'}}
page = json.loads(${JSON.stringify(JSON.stringify(page))})
calls = []
`
  const again = py(`${stand}
def get(url):
    calls.append(url); return busy if len(calls) <= 2 else page
build.get = layers.build.get = get
print(json.dumps({'out': layers.commons_fetch(), 'calls': len(calls)}))`)
  assert.deepEqual(Object.keys(again.out), ['File:A.jpg'])
  assert.deepEqual(again.out['File:A.jpg'].cats, ['Category:X'])
  assert.equal(again.calls, 8 + 2 + 1, 'eight searches, the two that were refused again, and one for the categories')
  const gone = py(`${stand}
def get(url):
    calls.append(url); return busy
build.get = layers.build.get = get
try:
    layers.commons_fetch(); print(json.dumps('came out short'))
except SystemExit as e: print(json.dumps(str(e)))`)
  assert.match(gone, /Commons search: Search is currently too busy/)
})

test('a church on the map keeps the photo it is known by, whatever order the search answers in', () => {
  const photo = (t, lat) => `d[${JSON.stringify(t)}] = {'ll': [${lat}, -1.0], 'cats': ['Category:St Mary\\'s Church, Anytown']}`
  const src = (order) => py(`
import tempfile, os
repo = tempfile.mkdtemp(); os.makedirs(repo + '/data/layers')
json.dump([{'name': 'x', 'src': 'commons File:Church boss B.jpg'}], open(repo + '/data/layers/greenman-1.json', 'w'))
build._REPO = repo
d = {}
${order.join('\n')}
build.jl = lambda n: d
print(json.dumps([r['src'] for r in build.greenmen()]))`)
  const a = photo('File:Church boss A.jpg', 52), b = photo('File:Church boss B.jpg', 52), other = [photo('File:Church boss Z.jpg', 53), photo('File:Church boss Y.jpg', 53)]
  const want = ['commons File:Church boss B.jpg', 'commons File:Church boss Y.jpg']
  assert.deepEqual(src([a, b, ...other]), want)
  assert.deepEqual(src([...other.reverse(), b, a]), want)
})
