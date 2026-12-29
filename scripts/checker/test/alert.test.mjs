// The owner is told when a source goes dead (lib/alert.mjs), with no network: the mail command writes to a file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { alertOwner, NOTE, recordAttempt, sendMail, testMessage, toTell } from '../lib/alert.mjs'

const T0 = new Date('2026-12-27T03:50:00Z')
const at = (hours) => new Date(T0.getTime() + hours * 3600000)
const layersOf = (j) => ({ greenman: ['Green Men'], trees: ['Notable trees'] })[j] || []
const run = (state, name, ok, hours, reason = 'HTTP 503') => { state.jobs[name] = recordAttempt(state.jobs[name], { ok, at: at(hours), reason }) }

test('one failure is not told; a source that still fails a day later is, once, and again each week until it answers', () => {
  const sent = []
  const state = { jobs: {}, lastRun: { finished: T0.toISOString() } }
  const tell = (h) => alertOwner({ state, now: at(h), layersOf, send: (m) => { sent.push(m); return { ok: true } } })
  run(state, 'greenman', false, 0); tell(1)
  assert.equal(sent.length, 0)
  run(state, 'greenman', false, 27, 'returned 19 records against 109 last time'); tell(27)
  assert.equal(sent.length, 1)
  assert.match(sent[0].subject, /a data source has stopped working \(Green Men\)/)
  assert.ok(sent[0].text.startsWith(NOTE))
  assert.match(sent[0].text, /Not working since Sunday,? 27 December, after 2 tries\. What went wrong: returned 19 records/)
  // told already: the next days are quiet, another source is still told, and the first comes again after a week
  run(state, 'greenman', false, 51); run(state, 'trees', false, 27); run(state, 'trees', false, 51); tell(51)
  assert.equal(sent.length, 2)
  assert.match(sent[1].subject, /Notable trees/)
  assert.doesNotMatch(sent[1].text, /Green Men/)
  state.lastRun.finished = at(168).toISOString()
  run(state, 'greenman', false, 195); tell(195)
  assert.match(sent[2].subject, /Green Men/)
  // it answers again: said once
  run(state, 'greenman', true, 219); tell(219); tell(243)
  assert.equal(sent.length, 4)
  assert.match(sent[3].text, /Working again: Green Men/)
})

test('a source that failed once and then answered is never mentioned', () => {
  const state = { jobs: {}, lastRun: { finished: T0.toISOString() } }
  run(state, 'trees', false, 0); run(state, 'trees', true, 27)
  assert.deepEqual(toTell(state, at(27)), { dead: [], back: [], overdue: null })
})

test('an alert that could not be sent stays due; a weekly check that has stopped is told too', () => {
  const state = { jobs: {}, lastRun: { finished: T0.toISOString() } }
  run(state, 'trees', false, 0); run(state, 'trees', false, 27)
  assert.match(alertOwner({ state, now: at(27), layersOf, send: () => ({ ok: false, error: 'no route' }) })[0], /could NOT be told.*no route/)
  assert.equal(toTell(state, at(28)).dead.length, 1)
  assert.equal(toTell(state, at(8.4 * 24)).overdue, null)
  assert.equal(toTell(state, at(8.6 * 24)).overdue, T0.toISOString())
})

test('the message goes whole to the mail command, and nothing is sent when no address is set', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'checker-mail-')), 'mail.txt')
  assert.equal(sendMail(testMessage(), {}).ok, false)
  assert.deepEqual(sendMail(testMessage(), { CHECKER_MAIL_TO: 'owner@example.org', CHECKER_MAIL_FROM: 'map@example.org', CHECKER_MAIL_COMMAND: `cat > '${out}'`, PATH: process.env.PATH }), { ok: true })
  const mail = fs.readFileSync(out, 'utf8')
  assert.match(mail, /^From: Interesting Rocks <map@example\.org>\nTo: owner@example\.org\nSubject: Interesting Rocks: test/)
  assert.equal(mail.split('\n\n')[1], NOTE)
  assert.equal(sendMail(testMessage(), { CHECKER_MAIL_TO: 'owner@example.org', CHECKER_MAIL_COMMAND: 'exit 3', PATH: process.env.PATH }).ok, false)
})
