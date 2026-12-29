import assert from 'node:assert/strict'
import test from 'node:test'
import { countsIn, judge, placesOf } from './check-counts.mjs'

test('ST-COUNT-01 the counts of places a text states are found, and other numbers are left alone', () => {
  assert.deepEqual(countsIn("Britain&#39;s odd corners: about 120,000 places in all. <b>Over 245,000</b> interesting places."), [120000, 245000])
  assert.deepEqual(countsIn('245,148 other odd corners of Britain; 14,623 members; 25,738 stones; within 10 places'), [245148])
})

test('ST-COUNT-02 a count 1% out or more is to be updated, one nearer is not, and a text with none is not passed over', () => {
  assert.equal(judge('x', [246053], 248538).ok, true)
  assert.equal(judge('x', [246052], 248538).ok, false)
  assert.equal(judge('x', [251024], 248538).ok, false)
  assert.match(judge('x', [248000, 120000], 248538).say, /^says 120,000 \(51\.7% out\): update it to 248,538/)
  assert.equal(judge('x', [], 248538).ok, false)
})

test('ST-COUNT-03 the number of places comes from the app\'s manifest or from the list of layers', () => {
  assert.equal(placesOf({ counts: { places: 7, layers: 2 } }), 7)
  assert.equal(placesOf([{ key: 'a', count: 3 }, { key: 'b', count: 4 }]), 7)
})
