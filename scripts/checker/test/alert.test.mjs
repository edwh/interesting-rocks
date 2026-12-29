// The owner is told when a source goes dead (lib/alert.mjs), with no network: the mail command writes to a file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { alertOwner, NOTE, recordAttempt, sendMail, testMessage, toTell } from '../lib/alert.mjs'
import { mailHtml, mailText, rawMail } from '../lib/mail.mjs'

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
  assert.ok(mailText(sent[0]).startsWith(NOTE))
  assert.match(mailText(sent[0]), /Not working since Sunday,? 27 December, after 2 tries\. What went wrong: returned 19 records/)
  // told already: the next days are quiet, another source is still told, and the first comes again after a week
  run(state, 'greenman', false, 51); run(state, 'trees', false, 27); run(state, 'trees', false, 51); tell(51)
  assert.equal(sent.length, 2)
  assert.match(sent[1].subject, /Notable trees/)
  assert.doesNotMatch(mailText(sent[1]), /Green Men/)
  state.lastRun.finished = at(168).toISOString()
  run(state, 'greenman', false, 195); tell(195)
  assert.match(sent[2].subject, /Green Men/)
  // it answers again: said once
  run(state, 'greenman', true, 219); tell(219); tell(243)
  assert.equal(sent.length, 4)
  assert.match(mailText(sent[3]), /Working again: Green Men/)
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
  const plain = Buffer.from(mail.split('Content-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n')[1].split('\n--')[0], 'base64').toString()
  assert.equal(plain.split('\n\n')[0], NOTE)
  assert.equal(sendMail(testMessage(), { CHECKER_MAIL_TO: 'owner@example.org', CHECKER_MAIL_COMMAND: 'exit 3', PATH: process.env.PATH }).ok, false)
})

test('the email has the design of the server\'s own, with the note first, and nothing from outside can put markup in it', () => {
  const m = { subject: 'Interesting Rocks: 2 map changes', heading: 'Two changes', paras: ['Hello & welcome'], items: [{ title: '<img src=x onerror=alert(1)>', sub: 'Plaques', now: '$& {{.Name}} B', lines: ['Moved.'], suggestion: 'Yes.' }, { title: 'Other' }], link: 'https://example.org/r/a?b=1&c=2', button: 'Say yes or no', lasts: 'Seven days.' }
  const h = mailHtml(m)
  assert.ok(!h.includes('<img src=x') && h.includes('&lt;img src=x'))
  assert.ok(h.includes('cid:logo@interesting-rocks') && h.includes('href="https://example.org/r/a?b=1&amp;c=2"') && h.includes('$&amp; {{.Name}} B'))
  assert.ok(h.indexOf('by an AI assistant') < h.indexOf('Hello &amp; welcome'))
  const plain = mailHtml({ ...m, items: [], link: undefined })
  assert.ok(!plain.includes('ir-button"') && !plain.includes('If the button does not work') && !plain.includes('Seven days'))
  const raw = rawMail(m, { from: 'map@example.org', to: 'owner@example.org' })
  assert.match(raw, /Content-Type: text\/plain[\s\S]*Content-Type: text\/html[\s\S]*Content-ID: <logo@interesting-rocks>/)
  assert.ok(raw.split('\n').every((l) => l.length < 998))
  assert.throws(() => mailHtml(m, '<html>{{.New}}</html>'))
  assert.ok(mailText(m).startsWith(NOTE))
})
