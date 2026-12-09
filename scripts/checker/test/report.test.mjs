// The report: the same inputs give the same bytes (stable order, no times in the compared part), and the page for
// a person puts alarms first, shows each judgement item with its verdict, what was not checked and why, the time
// taken, the requests per service and what to do next, with no personal details.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, renderMarkdown, reportJson } from '../lib/report.mjs'

const change = (key, o = {}) => ({ kind: 'added', key, class: 'routine', reasons: ['new at the source'], flags: [], after: { id: key, name: `Place ${key}`, ll: [54, -3] }, rec: { secret: 1 }, ...o })
function inputs(order = 1) {
  const sources = [
    { name: 'wells', job: 'wells', layers: ['wells'], status: 'checked', counts: { before: 10, after: 11, added: 1, removed: 0, changed: 0, pairs: 0, unchanged: 10, quiet: 2 }, quiet: { reordered: 2 }, findings: [change('wd-q2'), change('wd-q1')].slice().sort(() => order), alarms: [] },
    { name: 'rocks', job: 'rocks', layers: ['rocks'], status: 'failed', reason: 'exited with code 1', counts: { before: 5 }, findings: [], quiet: {},
      alarms: [{ code: 'failed:rocks', level: 'source', source: 'rocks', layers: ['rocks'], message: 'the check of rocks failed: exited with code 1; its layers are not checked' }] },
  ]
  const layers = [
    { key: 'wells', name: 'Holy wells', status: 'checked', counts: { before: 10, after: 11, added: 1, removed: 0, changed: 0, pairs: 0, unchanged: 10, quiet: 0 }, quiet: {},
      findings: [change('wd-q1', { class: 'judgement', reasons: ['a kind of place this layer did not have before ("Car park")'], judge: { case: 'edge', question: 'Does it belong?' } })], alarms: [], aliasCandidates: [] },
    { key: 'rocks', name: 'Interesting rocks', status: 'not checked', reason: 'source rocks failed', counts: {}, findings: [], alarms: [], aliasCandidates: [] },
  ]
  return {
    name: '2026-12-09-0300', sources: order > 0 ? sources : sources.slice().reverse(), layers: order > 0 ? layers : layers.slice().reverse(),
    notChecked: [{ layer: 'writers', reason: 'its inputs are private and the checker never reads them' }],
    judgement: [{ key: 'abc', case: 'edge', question: 'Does it belong?', layer: 'wells', rule: 'a kind of place this layer did not have before' }],
    appBuild: { ok: false, rules: ['shrink:rocks'], accepted: ['shrink:rocks'], message: 'layer rocks lost more than 20 percent' },
    osm: { status: 'refreshed', dataAsOf: '2026-12-08T21:21:21Z' }, candidates: [], aliasCandidates: [],
    run: { started: '2026-12-09T03:00:00.000Z', finished: '2026-12-09T05:30:00.000Z', jobs: [{ name: 'wells', status: 'checked', seconds: 60 }], requests: { 'query.wikidata.org': 12, 'commons.wikimedia.org': 40 }, repo: '/home/someone/map' },
  }
}

test('the same inputs give the same bytes, whatever order they arrive in', () => {
  const a = reportJson(buildReport(inputs(1)))
  const b = reportJson(buildReport(inputs(-1)))
  assert.equal(a, b)
  assert.ok(!a.includes('secret'), 'working fields are not written')
})

test('the compared part has no times in it: a different clock changes only the run part', () => {
  const x = buildReport(inputs(1))
  const y = buildReport({ ...inputs(1), run: { ...inputs(1).run, started: '2026-12-16T03:00:00.000Z', finished: '2026-12-16T04:00:00.000Z' } })
  assert.equal(JSON.stringify(x.findings), JSON.stringify(y.findings))
  assert.notEqual(JSON.stringify(x.run), JSON.stringify(y.run))
  assert.ok(!/\d{4}-\d\d-\d\dT\d\d:/.test(JSON.stringify(x.findings)))
})

test('the page: alarms first, then layers, judgement items with verdicts, not checked, time, requests, next steps', () => {
  const r = buildReport(inputs(1))
  const md = renderMarkdown(r, { abc: { verdict: 'no', reason: 'A car park is not a holy well.', model: 'stand-in-model', date: '2026-12-09' } })
  const at = (s) => md.indexOf(s)
  assert.ok(at('## Alarms') > 0 && at('## Alarms') < at('## Layers'))
  assert.match(md, /failed:rocks/)
  assert.match(md, /\| Holy wells \| checked \| 1 \| 0 \| 0 \|/)
  assert.match(md, /A car park is not a holy well\. \(no; stand-in-model, 2026-12-09\)/)
  assert.match(md, /writers: its inputs are private/)
  assert.match(md, /2 h 30 min/)
  assert.match(md, /query\.wikidata\.org \| 12/)
  assert.match(md, /## What to do next/)
  assert.match(md, /--alarm failed:rocks/)
  assert.ok(!md.includes('/home/'), 'no home path')
  assert.ok(!reportJson(r).includes('/home/'), 'no home path in the file either')
})

test('an item not yet judged says it is queued', () => {
  const md = renderMarkdown(buildReport(inputs(1)), {})
  assert.match(md, /AI: not judged yet \(queued\)/)
})
