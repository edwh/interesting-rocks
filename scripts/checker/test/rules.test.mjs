// The rules that sort each change into routine, needs judgement or alarm, each with its reason; the health check
// that turns a failed or shrunken source into a failed check (never into removals); the overrides and alias flags.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sourceHealth, assessSource, assessLayer, overridesIndex, THRESHOLDS } from '../lib/rules.mjs'

const rec = (n, o = {}) => ({ id: `wd-q${n}`, name: `Stone ${n}`, ll: [54 + n / 1000, -3], kind: 'Tor', src: `wikidata Q${n}`, ...o })
const many = (n, o) => Array.from({ length: n }, (_, i) => rec(i + 1, o))
const health = (o) => sourceHealth({ exitCode: 0, timedOut: false, log: '', outputOk: true, before: 100, after: 100, ...o }, THRESHOLDS)

test('a source that errors, times out, writes nothing or answers partly is a failed check', () => {
  assert.equal(health({}).ok, true)
  assert.match(health({ exitCode: 1 }).reason, /exited with code 1/)
  assert.match(health({ timedOut: true, timeoutMinutes: 90 }).reason, /90 minutes/)
  assert.match(health({ outputOk: false }).reason, /no readable file/)
  assert.match(health({ log: 'ok\nfetch failed wd-wells.json HTTP 429\nmore' }).reason, /fetch failed wd-wells\.json/)
  assert.match(health({ log: '  WIKIDATA FAILED for Q1 Tor' }).reason, /WIKIDATA FAILED/)
})

test('far fewer records than last time is a failed check; a small drop is not', () => {
  assert.equal(health({ after: 95 }).ok, true)
  const r = health({ after: 85 })
  assert.equal(r.ok, false)
  assert.match(r.reason, /85 records against 100/)
  // A tiny source losing a few is not a failure, but losing everything is.
  assert.equal(sourceHealth({ exitCode: 0, outputOk: true, log: '', before: 8, after: 5 }, THRESHOLDS).ok, true)
  assert.equal(sourceHealth({ exitCode: 0, outputOk: true, log: '', before: 8, after: 0 }, THRESHOLDS).ok, false)
})

test('a failed source never becomes removals: no findings, one alarm, the layer is not checked', () => {
  const before = many(200)
  const a = assessSource({ name: 'rocks', layers: ['rocks'], health: { ok: false, reason: 'exited with code 1' }, before, after: before.slice(0, 20) })
  assert.equal(a.status, 'failed')
  assert.deepEqual(a.findings, [])
  assert.deepEqual(a.alarms.map((x) => x.code), ['failed:rocks'])
  assert.equal(a.counts.removed, undefined)
})

test('a source losing more than the alarm share raises an alarm, and its removals are still shown', () => {
  const before = many(200)
  const a = assessSource({ name: 'rocks', layers: ['rocks'], health: { ok: true }, before, after: before.slice(0, 190) })
  assert.equal(a.status, 'checked')
  assert.equal(a.counts.removed, 10)
  assert.deepEqual(a.alarms.map((x) => x.code), ['loss:source:rocks'])
  const b = assessSource({ name: 'rocks', layers: ['rocks'], health: { ok: true }, before, after: before.slice(0, 198) })
  assert.deepEqual(b.alarms, [])
  assert.ok(b.findings.every((f) => f.class === 'routine'))
})

test('a change of a photo credit or a record licence is an alarm', () => {
  const p = { src: 'https://u/a.jpg', page: 'https://c/A', license: 'CC BY 4.0', artist: 'Ann' }
  const a = assessLayer({ key: 'wells', layer: { key: 'wells', name: 'Holy wells', description: 'Holy wells.' },
    before: [rec(1, { photos: [p] }), rec(2, { lic: 'PDDL' })], after: [rec(1, { photos: [{ ...p, license: 'CC BY-SA 4.0' }] }), rec(2, { lic: 'ODbL' })] })
  assert.ok(a.findings.every((f) => f.class === 'alarm'))
  assert.deepEqual(a.alarms.map((x) => x.code), ['credit:wells'])
  assert.equal(a.alarms[0].count, 2)
})

test('a layer losing more than the alarm share raises an alarm with the count', () => {
  const before = many(100)
  const a = assessLayer({ key: 'rocks', layer: { key: 'rocks' }, before, after: before.slice(0, 90) })
  assert.deepEqual(a.alarms.map((x) => x.code), ['loss:layer:rocks'])
})

test('a removal and an addition that are one place need judgement, with an alias candidate and the mark forecast', () => {
  const a = assessLayer({ key: 'rocks', layer: { key: 'rocks' }, before: [rec(1, { id: 'osm-n5', src: 'osm node 5' })], after: [rec(1, { id: 'osm-w9', src: 'osm way 9' })] })
  const f = a.findings[0]
  assert.equal(f.kind, 'reidentified')
  assert.equal(f.class, 'judgement')
  assert.equal(f.judge.case, 'reidentified')
  assert.deepEqual(a.aliasCandidates, [{ from: 'osm-n5', to: 'osm-w9', layer: 'rocks' }])
  assert.equal(f.mark.verdict, 'carried')
  assert.equal(f.mark.how, 'auto')
})

test('a removed place says whether marks are carried or orphaned', () => {
  const a = assessLayer({ key: 'rocks', layer: { key: 'rocks' }, before: [rec(1), rec(2)], after: [rec(2)] })
  const f = a.findings.find((x) => x.kind === 'removed')
  assert.equal(f.mark.verdict, 'orphaned')
  assert.equal(f.class, 'routine')
})

test('a rename that keeps a word is routine; one that changes the meaning or looks like vandalism needs judgement', () => {
  const ok = assessLayer({ key: 'wells', layer: { key: 'wells' }, before: [rec(1, { name: "St Helen's Well" })], after: [rec(1, { name: 'Saint Helen Well' })] })
  assert.equal(ok.findings[0].class, 'routine')
  const odd = assessLayer({ key: 'wells', layer: { key: 'wells' }, before: [rec(1, { name: "St Helen's Well" })], after: [rec(1, { name: 'Bus Shelter' })] })
  assert.equal(odd.findings[0].class, 'judgement')
  assert.equal(odd.findings[0].judge.case, 'rename')
  const vandal = assessLayer({ key: 'wells', layer: { key: 'wells' }, before: [rec(1, { name: "St Helen's Well" })], after: [rec(1, { name: "St Helen's Well http://spam.example" })] })
  assert.equal(vandal.findings[0].judge.case, 'rename')
})

test('a new record of a kind the layer never had needs judgement against the layer description', () => {
  const a = assessLayer({ key: 'wells', layer: { key: 'wells', name: 'Holy wells', description: 'Holy wells and springs.' },
    before: [rec(1, { kind: 'Holy well' })], after: [rec(1, { kind: 'Holy well' }), rec(2, { kind: 'Car park', ll: [55, -2] }), rec(3, { kind: 'Holy well', ll: [56, -2] })] })
  const edge = a.findings.find((f) => f.after?.kind === 'Car park')
  assert.equal(edge.class, 'judgement')
  assert.equal(edge.judge.case, 'edge')
  assert.match(edge.judge.question, /Holy wells and springs/)
  assert.equal(a.findings.find((f) => f.after?.kind === 'Holy well').class, 'routine')
})

test('a hand-curated layer: a place whose source record vanished needs judgement', () => {
  const a = assessSource({ name: 'gormley', layers: ['gormley'], curated: true, health: { ok: true },
    before: [rec(1, { id: 'angel', src: 'osm way 1' })], after: [rec(1, { id: 'angel', src: 'hand' })] })
  assert.equal(a.findings[0].class, 'judgement')
  assert.match(a.findings[0].reasons.join(' '), /source record/)
})

test('overrides: the source catching up, contradicting, or removing a corrected record is flagged', () => {
  const ov = overridesIndex({ wells: { 'wikidata Q1': { name: 'Holy Well of St Anne', by: 'owner' }, 'wd-q2': { ll: [54.002, -3] }, 'wikidata Q3': { name: 'X' } } })
  const before = [rec(1), rec(2), rec(3)]
  const after = [rec(1, { name: 'Holy Well of St Anne' }), rec(2, { ll: [54.5, -3] })]
  const a = assessSource({ name: 'wells', layers: ['wells'], health: { ok: true }, before, after, overrides: ov })
  const by = (id) => a.findings.find((f) => (f.before?.id || f.after?.id) === id)
  assert.equal(by('wd-q1').override.case, 'caught-up')
  assert.equal(by('wd-q1').judge.case, 'override')
  assert.equal(by('wd-q2').override.case, 'contradicted')
  assert.equal(by('wd-q3').override.case, 'removed')
  assert.equal(by('wd-q3').class, 'judgement')
})

test('aliases: a change to a place named in id-aliases.json is flagged', () => {
  const a = assessLayer({ key: 'rocks', layer: { key: 'rocks' }, aliases: { 'wd-q9': 'wd-q1' }, before: [rec(1), rec(2)], after: [rec(2)] })
  const f = a.findings.find((x) => x.kind === 'removed')
  assert.equal(f.class, 'judgement')
  assert.ok(f.flags.includes('alias-target'))
})

test('a move of more than 2 km needs judgement and orphans the marks', () => {
  const a = assessLayer({ key: 'rocks', layer: { key: 'rocks' }, before: [rec(1)], after: [rec(1, { ll: [54.05, -3] })] })
  assert.equal(a.findings[0].class, 'judgement')
  assert.equal(a.findings[0].mark.verdict, 'orphaned')
})

test('removals hidden as same-name merges still count towards the loss alarm, and a name-only merge needs judgement', () => {
  // 300 war memorials in same-name pairs 50 m apart; 25 of them gone, each beside its unchanged twin.
  const wm = []
  for (let i = 0; i < 150; i++) {
    const ll = [51 + i / 50, -2]
    wm.push(rec(1000 + 2 * i, { name: 'War Memorial', ll }), rec(1001 + 2 * i, { name: 'War Memorial', ll: [ll[0] + 0.00045, ll[1]] }))
  }
  const after = wm.filter((r, i) => !(i % 2 === 1 && i < 50))
  for (const a of [assessSource({ name: 'wm', layers: ['wm'], health: { ok: true }, before: wm, after }), assessLayer({ key: 'wm', layer: { key: 'wm' }, before: wm, after })]) {
    assert.ok(a.alarms.some((x) => /^loss:(source|layer):wm$/.test(x.code)), JSON.stringify(a.alarms))
    const merged = a.findings.filter((f) => f.kind === 'merged')
    assert.equal(merged.length, 25)
    assert.ok(merged.every((f) => f.class === 'judgement'))
  }
})

test('every id of a source changing at once (re-keyed) raises an alarm, though each place is paired', () => {
  const before = many(300)
  const after = before.map((r, i) => ({ ...r, id: `wd-q${500000 + i}`, src: `wikidata Q${500000 + i}` }))
  const s = assessSource({ name: 'x', layers: ['x'], health: { ok: true }, before, after })
  assert.deepEqual(s.alarms.map((a) => a.code), ['churn:source:x'])
  const l = assessLayer({ key: 'x', layer: { key: 'x' }, before, after })
  assert.deepEqual(l.alarms.map((a) => a.code), ['churn:layer:x'])
  assert.equal(l.alarms[0].count, 300)
  // A few re-identified places are judgement only.
  const few = before.map((r, i) => (i < 5 ? { ...r, id: `wd-q${500000 + i}`, src: `wikidata Q${500000 + i}` } : r))
  assert.deepEqual(assessLayer({ key: 'x', layer: { key: 'x' }, before, after: few }).alarms, [])
})

test("each fetch script's own line for a part that failed makes the check fail", () => {
  // A line as each script prints it when it carries on (or stops paging) after a failure.
  const lines = {
    'ghostsigns/geo.py, geo2.py': "stop ghost sign 7 HTTP Error 503: Service Unavailable",
    'greenman/geograph.mjs': 'fetch failed https://www.geograph.org.uk/syndicator.php?q=%22green+man%22&format=JSON&perpage=100',
    'interests/layers.py': 'fetch failed wd-caves.json HTTP Error 500',
    'interests/build.py': 'pc fail <urlopen error timed out>',
    'sculpture/run.py': 'photo lookup failed angel-of-the-north HTTPError 429',
    'plaques/build_plaques.py': 'Overpass unavailable after 4 consecutive tile failures; skipping the rest of OSM',
  }
  for (const [script, line] of Object.entries(lines)) assert.equal(health({ log: `start\n${line}\nwrote 100` }).ok, false, script)
  // "stop" only at the start of a line, as geo.py prints it.
  assert.equal(health({ log: 'bus stop 4 found' }).ok, true)
  // Geograph ends a search at 1,000 results with HTTP 400 (page 11): the normal end, seen in the real run.
  assert.equal(health({ log: 'ghost sign 10 1000\nstop ghost sign 11 HTTP Error 400: Bad Request' }).ok, true)
  // A hand-listed place whose OSM element is gone is a real change (judgement), not a failed fetch.
  assert.equal(health({ log: 'OSM elements not found (deleted or merged?), check by hand: angel (w1)' }).ok, true)
})

test('a source that had to retry and came back smaller is a failed check, even under the shrink threshold', () => {
  // greenman-geograph: 183 to 174 after retries.
  const r = sourceHealth({ exitCode: 0, outputOk: true, log: "  retry HTTP Error 429\nwrote 174", before: 183, after: 174 }, THRESHOLDS)
  assert.equal(r.ok, false)
  assert.match(r.reason, /retr/)
  // Retries and the same count, or a loss of one or two, are fine.
  assert.equal(sourceHealth({ exitCode: 0, outputOk: true, log: '  Wikidata answered 429, retrying', before: 183, after: 183 }, THRESHOLDS).ok, true)
  assert.equal(sourceHealth({ exitCode: 0, outputOk: true, log: '  retry x', before: 31470, after: 31468 }, THRESHOLDS).ok, true)
  // No retries: a small loss is real.
  assert.equal(sourceHealth({ exitCode: 0, outputOk: true, log: '', before: 183, after: 174 }, THRESHOLDS).ok, true)
})

test('a large absolute loss is an alarm even when it is under the share (listed buildings, 940 of 31,470)', () => {
  const before = many(31470)
  const a = assessSource({ name: 'listed-england', layers: ['listed'], health: { ok: true }, before, after: before.slice(0, 30530) })
  assert.deepEqual(a.alarms.map((x) => x.code), ['loss:source:listed-england'])
})

test('the greenman Geograph fetch says when it gives up on a page', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../../layers/greenman/geograph.mjs', import.meta.url), 'utf8')
  assert.match(src, /fetch failed/)
})

test('a layer or source losing the photos or descriptions of many places raises an alarm; one after retries needs judgement', () => {
  const ph = (n) => [{ src: `https://u/${n}.jpg`, page: `https://c/File:${n}.jpg`, license: 'CC BY-SA 4.0', artist: 'Ann' }]
  const before = Array.from({ length: 300 }, (_, i) => rec(i + 1, { about: `About stone ${i + 1}`, photos: ph(i + 1) }))
  const after = before.map(({ photos, about, ...r }) => r) // a Commons or Wikidata batch failed silently
  const s = assessSource({ name: 'x', layers: ['x'], health: { ok: true }, before, after })
  assert.deepEqual(s.alarms.map((a) => a.code), ['about:source:x', 'photos:source:x'])
  const l = assessLayer({ key: 'x', layer: { key: 'x' }, before, after })
  assert.deepEqual(l.alarms.map((a) => a.code), ['about:layer:x', 'photos:layer:x'])
  assert.equal(l.alarms[1].count, 300)
  // A few places losing a photo is routine...
  const few = before.map((r, i) => (i < 3 ? { ...r, photos: [] } : r))
  const f = assessSource({ name: 'x', layers: ['x'], health: { ok: true }, before, after: few })
  assert.deepEqual(f.alarms, [])
  assert.ok(f.findings.every((x) => x.class === 'routine'))
  // ...unless the source had to retry: then each needs judgement.
  const g = assessSource({ name: 'x', layers: ['x'], health: { ok: true, retried: '  retry HTTP Error 429' }, before, after: few })
  assert.ok(g.findings.every((x) => x.class === 'judgement'))
  assert.match(g.findings[0].reasons.join(' '), /retr/)
})

test('a place that moves between layers (claims) is one finding, and marks on it are kept', async () => {
  const { placeIndex } = await import('../lib/marks.mjs')
  const { crossLayerMoves } = await import('../lib/rules.mjs')
  const moving = rec(1, { name: 'War Memorial 1' })
  const before = { stones: [moving, rec(2)], memorials: [rec(9, { name: 'Cross' })] }
  const after = { stones: [rec(2)], memorials: [rec(9, { name: 'Cross' }), moving] }
  const index = placeIndex(Object.values(after).flat())
  const results = ['stones', 'memorials'].map((k) => ({ key: k, ...assessLayer({ key: k, layer: { key: k }, before: before[k], after: after[k], markIndex: index }) }))
  crossLayerMoves(results)
  const [stones, memorials] = results
  assert.equal(memorials.findings.length, 0, 'not also an addition in the other layer')
  assert.equal(stones.findings.length, 1)
  const f = stones.findings[0]
  assert.equal(f.kind, 'moved-layer')
  assert.equal(f.to, 'memorials')
  assert.equal(f.mark.verdict, 'kept')
  assert.deepEqual([stones.counts.movedOut, memorials.counts.movedIn], [1, 1])
})
