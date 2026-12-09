// Would a phone carry a person's mark across, or orphan it? The verdict follows data.md section 7.2 (30 m rename in
// place, same name within 2 km, a same-name replacement searched within 150 m, an alias first).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markVerdict, placeIndex } from '../lib/marks.mjs'

const place = (id, name, ll) => ({ id, name, ll })
const ctx = (records, aliases = {}) => ({ index: placeIndex(records), aliases })
// About 0.0009 degrees of latitude is 100 m.
const BASE = [54.5, -3.0]
const north = (m) => [BASE[0] + m / 111195, BASE[1]]

test('a place still there under its id, renamed within 30 m, keeps its marks', () => {
  const v = markVerdict(place('x', 'Old name', BASE), ctx([place('x', 'New name', north(20))]))
  assert.equal(v.verdict, 'kept')
})

test('the same name moved up to 2 km keeps its marks; further is a reused id', () => {
  assert.equal(markVerdict(place('x', 'Stone', BASE), ctx([place('x', 'Stone', north(1900))])).verdict, 'kept')
  const far = markVerdict(place('x', 'Stone', BASE), ctx([place('x', 'Stone', north(2500))]))
  assert.equal(far.verdict, 'orphaned')
  assert.equal(far.reason, 'reused')
})

test('a different name more than 30 m away is a reused id: a same-name place within 150 m takes the marks', () => {
  const v = markVerdict(place('x', 'Stone', BASE), ctx([place('x', 'Tree', north(190)), place('y', 'Stone', north(10))]))
  assert.equal(v.verdict, 'carried')
  assert.equal(v.how, 'auto')
  assert.equal(v.to, 'y')
})

test('a removed place: an alias carries the marks', () => {
  const v = markVerdict(place('x', 'Stone', BASE), ctx([place('y', 'Renamed stone', north(500))], { x: 'y' }))
  assert.deepEqual([v.verdict, v.how, v.to], ['carried', 'alias', 'y'])
})

test('a removed place with one same-name place within 150 m is relinked by itself; two ask the person', () => {
  assert.deepEqual(Object.values(markVerdict(place('x', 'Stone', BASE), ctx([place('y', 'stone', north(100))]))).slice(0, 3), ['carried', 'auto', 'y'])
  const two = markVerdict(place('x', 'Stone', BASE), ctx([place('y', 'Stone', north(120)), place('z', 'Stone', north(60))]))
  assert.deepEqual([two.verdict, two.how, two.to], ['carried', 'confirm', 'z'])
})

test('a removed place with nothing of the same name within 150 m is orphaned', () => {
  const v = markVerdict(place('x', 'Stone', BASE), ctx([place('y', 'Stone', north(160)), place('z', 'Other', north(5))]))
  assert.equal(v.verdict, 'orphaned')
  assert.equal(v.reason, 'removed')
})

test('folding: accents, case and apostrophes do not make a name different', () => {
  const v = markVerdict(place('x', "St Helen's Well", BASE), ctx([place('y', 'ST HÉLENS WELL', north(30))]))
  assert.equal(v.verdict, 'carried')
})
