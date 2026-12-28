// The alias file of the app's data (scripts/layers/aliases.mjs): a mark on a stone that is now the Milestone Society's record
// must land on that record, not on another stone near it. The records here are made up.
// Run: node --test scripts/layers/test/*.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aliasesFor, metres, refOf } from '../aliases.mjs'

const AT = [52.5, -1.5]
const north = (m) => [AT[0] + m / 111195, AT[1]]
const old = (id, m, more = {}) => ({ id, name: 'Milestone', ll: north(m), layer: 'milestones', kind: 'Milestone', ...more })
const soc = (id, m, more = {}) => ({ id: `mss-${id}`, name: 'Milestone, A660', ll: north(m), layer: 'milestones', kind: 'Milestone', ...more })

test('ALIAS-01 a listed stone leads to the listed Society record near it, though another stone is nearer; without one, to the nearest', () => {
  const { aliases, lost } = aliasesFor(
    [old('nhle-1', 0), old('nhle-2', 5000)],
    [soc('yw_a', 14), soc('yw_b', 41, { grade: 'II' }), soc('yw_c', 5030), soc('yw_d', 5012)],
  )
  assert.deepEqual(aliases, { 'nhle-1': 'mss-yw_b', 'nhle-2': 'mss-yw_d' })
  assert.deepEqual(lost, [])
})

test('ALIAS-02 past 50 m, and up to 150 m, a listed stone needs a listed record, and an OpenStreetMap one a record of the same sort', () => {
  const { aliases, lost } = aliasesFor(
    [old('nhle-1', 0), old('nhle-2', 5000), old('osm-n1', 10000), old('osm-n2', 15000), old('osm-n3', 20000)],
    [soc('a', 120, { grade: 'II' }), soc('b', 5120), soc('c', 10074), soc('fp-d', 15074, { kind: 'Fingerpost', name: 'Fingerpost, Pool' }), soc('e', 20160)],
  )
  assert.deepEqual(aliases, { 'nhle-1': 'mss-a', 'osm-n1': 'mss-c' })
  assert.deepEqual(lost.map((r) => r.id), ['nhle-2', 'osm-n2', 'osm-n3'])
})

test('ALIAS-03 an id still in the data has no alias; one that lost or gained its layer\'s name leads to itself; other layers\' Society records never count', () => {
  const pump = { name: 'Pump and Milestone', ll: north(0), layer: 'village', kind: 'Pump' }
  const { aliases, lost } = aliasesFor(
    [{ ...pump, id: 'village-nhle-7' }, old('nhle-8', 5000), old('nhle-9', 9000)],
    [{ ...pump, id: 'nhle-7' }, old('nhle-8', 5000), { ...soc('th-x', 9010), layer: 'tollhouses' }],
  )
  assert.deepEqual(aliases, { 'village-nhle-7': 'nhle-7' })
  assert.deepEqual(lost.map((r) => r.id), ['nhle-9'])
})

test('ALIAS-04 the distance is in metres', () => {
  assert.ok(Math.abs(metres(AT, north(74)) - 74) < 0.5)
})

test('ALIAS-05 a place another layer took over leads to the record that holds its source now; one whose holder is not in the data stays without', () => {
  const mill = { name: 'Windmill at the ford', ll: north(0), layer: 'listed', kind: 'Windmill' }
  const { aliases, lost } = aliasesFor(
    [{ ...mill, id: 'nhle-7' }, { ...mill, id: 'hes-lb8' }, { ...mill, id: 'cadw-9' }],
    [{ ...mill, id: 'wd-q5', layer: 'mills', name: 'Ford Mill' }],
    { 'nhle 7': 'wd-q5', 'hes LB8': 'wd-q6' },
  )
  assert.deepEqual(aliases, { 'nhle-7': 'wd-q5' })
  assert.deepEqual(lost.map((r) => r.id), ['hes-lb8', 'cadw-9'])
})

test('ALIAS-06 an id gives its source record back, with or without the layer\'s name in front', () => {
  assert.deepEqual(
    [['nhle-7', 'listed'], ['listed-nhle-7', 'listed'], ['hes-lb21', 'listed'], ['cadw-3', 'listed'], ['wd-q42', 'mills'], ['op-9', 'plaques'], ['osm-w12', 'street'], ['angel-of-the-north', 'gormley']].map(([id, l]) => refOf(id, l)),
    ['nhle 7', 'nhle 7', 'hes LB21', 'cadw 3', 'wikidata Q42', 'openplaques 9', 'osm way 12', null],
  )
})
