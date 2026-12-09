// The comparison of records before and after (scripts/checker/lib/compare.mjs): every kind of change from small
// before-and-after fixtures, and the changes that mean nothing kept quiet. Run: node --test scripts/checker/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSets, primaryRef, refsOf, diffRecord } from '../lib/compare.mjs'

const rec = (o) => ({ id: 'wd-q1', name: 'Bowder Stone', ll: [54.54, -3.15], kind: 'Glacial erratic', src: 'wikidata Q1', fetched: '2026-11-21', ...o })
const one = (before, after, opts) => compareSets(before, after, opts)

test('primaryRef follows the build: Wikidata before NHLE before OSM, then Commons and Geograph', () => {
  assert.equal(primaryRef({ src: 'osm node 5; wikidata Q7' }), 'wd-q7')
  assert.equal(primaryRef({ src: 'nhle 1234' }), 'nhle-1234')
  assert.equal(primaryRef({ src: 'hes LB31' }), 'hes-lb31')
  assert.equal(primaryRef({ src: 'osm way 99' }), 'osm-w99')
  assert.equal(primaryRef({ src: 'openplaques 12; wikidata Q3' }), 'op-12')
  assert.equal(primaryRef({ src: 'geograph 9; geograph 3' }), 'geo-3')
  assert.equal(primaryRef({ src: 'hand' }), null)
  assert.deepEqual(refsOf({ src: 'wikidata Q1; osm node 2', wikidata: 'Q1' }).sort(), ['osm-n2', 'wd-q1'])
})

test('added and removed records are told apart, with their values', () => {
  const r = one([rec(), rec({ id: 'wd-q2', src: 'wikidata Q2', name: 'Other', ll: [55, -2] })],
    [rec(), rec({ id: 'wd-q3', src: 'wikidata Q3', name: 'New stone', ll: [52, -1] })])
  assert.equal(r.added.length, 1)
  assert.equal(r.added[0].after.name, 'New stone')
  assert.equal(r.removed.length, 1)
  assert.equal(r.removed[0].before.name, 'Other')
  assert.equal(r.unchanged, 1)
})

test('a move is reported with its distance; a shift of a metre or two is quiet', () => {
  const far = one([rec()], [rec({ ll: [54.541, -3.15] })])
  assert.equal(far.changed.length, 1)
  assert.deepEqual(far.changed[0].aspects, ['moved'])
  assert.ok(Math.abs(far.changed[0].distanceM - 111) < 2, String(far.changed[0].distanceM))
  const near = one([rec()], [rec({ ll: [54.54001, -3.15] })])
  assert.equal(near.changed.length, 0)
  assert.equal(near.quiet['position-nudge'], 1)
})

test('a rename is reported; spacing and letter case alone are quiet', () => {
  const r = one([rec()], [rec({ name: 'The Bowder Stone' })])
  assert.deepEqual(r.changed[0].aspects, ['renamed'])
  assert.equal(r.changed[0].before.name, 'Bowder Stone')
  assert.equal(r.changed[0].after.name, 'The Bowder Stone')
  const q = one([rec()], [rec({ name: '  bowder   STONE ' })])
  assert.equal(q.changed.length, 0)
  assert.equal(q.quiet.spacing_or_case, 1)
})

test('kind, group, tier and grade changes are one aspect; text and links are told apart', () => {
  const r = one([rec({ group: 'Erratic', tier: 2, about: 'A boulder.', url: 'https://a.example/x' })],
    [rec({ group: 'Tor', tier: 1, about: 'A big boulder.', url: 'https://a.example/y' })])
  assert.deepEqual(r.changed[0].aspects.sort(), ['kind', 'links', 'text'])
  assert.equal(r.changed[0].before.group, 'Erratic')
  assert.equal(r.changed[0].after.tier, 1)
})

test('photos added, removed and re-credited; a re-ordered list is quiet', () => {
  const a = { src: 'https://u/a.jpg', page: 'https://commons/A', license: 'CC BY-SA 4.0', artist: 'Ann' }
  const b = { src: 'https://u/b.jpg', page: 'https://commons/B', license: 'CC0', artist: 'Bob' }
  const c = { src: 'https://u/c.jpg', page: 'https://commons/C', license: 'CC0', artist: 'Cat' }
  const added = one([rec({ photos: [a] })], [rec({ photos: [a, b] })])
  assert.deepEqual(added.changed[0].aspects, ['photos-added'])
  const removed = one([rec({ photos: [a, b] })], [rec({ photos: [a] })])
  assert.deepEqual(removed.changed[0].aspects, ['photos-removed'])
  const credited = one([rec({ photos: [a] })], [rec({ photos: [{ ...a, artist: 'Ann Smith' }] })])
  assert.deepEqual(credited.changed[0].aspects, ['photos-recredited'])
  const licence = one([rec({ photos: [a] })], [rec({ photos: [{ ...a, license: 'CC BY 4.0' }] })])
  assert.deepEqual(licence.changed[0].aspects, ['photos-recredited'])
  const reordered = one([rec({ photos: [a, b, c] })], [rec({ photos: [c, a, b] })])
  assert.equal(reordered.changed.length, 0)
  assert.equal(reordered.quiet.reordered, 1)
})

test('access changes, and a change of the licence a record carries, are their own aspects', () => {
  const r = one([rec({ access: 'open' })], [rec({ access: 'limited' })])
  assert.deepEqual(r.changed[0].aspects, ['access'])
  const l = one([rec({ lic: 'PDDL' })], [rec({ lic: 'ODbL' })])
  assert.deepEqual(l.changed[0].aspects, ['licence'])
})

test('the fetch date and the order of fields mean nothing', () => {
  const r = one([rec()], [{ fetched: '2026-12-09', src: 'wikidata Q1', kind: 'Glacial erratic', ll: [54.54, -3.15], name: 'Bowder Stone', id: 'wd-q1' }])
  assert.equal(r.changed.length, 0)
  assert.equal(r.unchanged, 1)
})

test('the same source record under a new id is an id change, matched by source', () => {
  const r = one([rec({ id: 'bowder-stone' })], [rec({ id: 'bowder-stone-2' })])
  assert.equal(r.changed.length, 1)
  assert.deepEqual(r.changed[0].aspects, ['id-changed'])
  assert.equal(r.changed[0].before.id, 'bowder-stone')
  assert.equal(r.changed[0].after.id, 'bowder-stone-2')
})

test('the same place under a new source record is a re-identification and an alias candidate', () => {
  const r = one([rec({ id: 'osm-n5', src: 'osm node 5' })], [rec({ id: 'osm-w9', src: 'osm way 9', ll: [54.5401, -3.15] })])
  assert.equal(r.added.length, 0)
  assert.equal(r.removed.length, 0)
  assert.equal(r.pairs.length, 1)
  assert.equal(r.pairs[0].kind, 'reidentified')
  assert.equal(r.pairs[0].subtype, 'osm-node-to-way')
  assert.deepEqual(r.pairs[0].alias, { from: 'osm-n5', to: 'osm-w9' })
})

test('a Wikidata item merged into another (removed, its twin nearby kept) is a merge', () => {
  const keep = rec({ id: 'wd-q2', src: 'wikidata Q2' })
  const r = one([rec(), keep], [{ ...keep, src: 'wikidata Q2; wikidata Q1' }])
  assert.equal(r.pairs.length, 1)
  assert.equal(r.pairs[0].kind, 'merged')
  assert.equal(r.pairs[0].before.id, 'wd-q1')
  assert.equal(r.pairs[0].into, 'wd-q2')
})

test('a split: a new record that shares a source reference with one still present', () => {
  const r = one([rec({ src: 'wikidata Q1; osm node 4' })], [rec({ src: 'wikidata Q1' }), rec({ id: 'osm-n4', src: 'osm node 4', name: 'Bowder Stone ladder', ll: [54.5402, -3.1501] })])
  assert.equal(r.pairs.length, 1)
  assert.equal(r.pairs[0].kind, 'split')
  assert.equal(r.pairs[0].from, 'wd-q1')
})

test('records with no id are keyed by source, duplicates in a stable order', () => {
  const x = { name: 'A', ll: [51.5, -0.1], src: 'london-ghostsigns a-1' }
  const y = { name: 'B', ll: [51.6, -0.1], src: 'london-ghostsigns a-1' }
  const r = one([x, y], [y, x])
  assert.equal(r.changed.length, 0)
  assert.equal(r.unchanged, 2)
})

test('keying by id (hand-curated layers) follows the readable id even when the source changes', () => {
  const r = one([rec({ id: 'angel', src: 'osm way 1' })], [rec({ id: 'angel', src: 'hand' })], { keyBy: 'id' })
  assert.deepEqual(r.changed[0].aspects, ['sources'])
})

test('diffRecord lists the quiet differences it ignored', () => {
  const d = diffRecord(rec({ about: 'A  boulder' }), rec({ about: 'a boulder' }), { quietMoveM: 3 })
  assert.deepEqual(d.aspects, [])
  assert.deepEqual(d.quiet, ['spacing_or_case'])
})

test('the same records in another order give the same findings (merged into and split from break ties by key)', () => {
  const m = (n, ll, o = {}) => rec({ id: `wd-q${n}`, src: `wikidata Q${n}`, name: 'War Memorial', ll, ...o })
  const before = [m(1, [51, -2]), m(2, [51.0005, -2]), m(3, [50.9995, -2])]
  const a = JSON.stringify(compareSets(before, [before[1], before[2]]))
  const b = JSON.stringify(compareSets([before[2], before[0], before[1]], [before[2], before[1]]))
  assert.equal(a, b)
  assert.equal(compareSets(before, [before[2], before[1]]).pairs[0].into, 'wd-q2')
  const s = [rec({ id: 'wd-q10', src: 'wikidata Q10; osm node 5' }), rec({ id: 'wd-q11', src: 'wikidata Q11; osm node 5', ll: [54.54, -3.15] })]
  const add = rec({ id: 'wd-q12', src: 'wikidata Q12; osm node 5', name: 'Other', ll: [54.6, -3.1] })
  const x = compareSets(s, [s[0], s[1], add])
  const y = compareSets([s[1], s[0]], [add, s[1], s[0]])
  assert.equal(JSON.stringify(x), JSON.stringify(y))
  assert.equal(x.pairs[0].from, 'wd-q10')
})
