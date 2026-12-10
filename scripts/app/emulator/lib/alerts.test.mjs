// ST-EMAL-nn: the readers of the alert scenarios, run on a real `dumpsys notification --noredact` taken from the emulator.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { WALK_MPS, approach, distM, highRuns, metresEast, metresNorth, nextLeg, parseNotifications } from './alerts.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const single = readFileSync(join(here, 'fixtures', 'shade-single.txt'), 'utf8')
const PKG = 'io.github.edwh.interestingrocks.dev'

test('ST-EMAL-01 a picture alert is read as channel, tag, title, text, summary, picture size, three actions and its group [REQ-12]', () => {
  const all = parseNotifications(single, PKG)
  assert.equal(all.length, 2, 'only this app\'s notifications, not the system\'s')
  const a = all.find((n) => n.tag === 'alert-0e337153')
  assert.equal(a.id, 100)
  assert.equal(a.channel, 'nearby_buzz_v1')
  assert.equal(a.group, 'io.github.edwh.interestingrocks.NEARBY')
  assert.equal(a.title, "Green Man, St John's Church, Axbridge")
  assert.equal(a.text, 'Green Men, about 50 yards north')
  assert.equal(a.summaryText, 'Green Men, about 50 yards north. Photo: Neil Owen, CC BY-SA 2.0, via Geograph')
  assert.deepEqual(a.picture, { w: 1024, h: 512 })
  assert.deepEqual(a.actions, ['Mark visited', 'Directions', 'Not now'])
  assert.equal(a.timeout, 'PT45M')
  assert.equal(a.summary, false)
  assert.equal(a.ongoing, false)
})

test('ST-EMAL-02 the running notice is read as ongoing, on its own channel, with the Stop action and no group [REQ-12]', () => {
  const s = parseNotifications(single, PKG).find((n) => n.id === 1)
  assert.equal(s.channel, 'explore_status_v1')
  assert.equal(s.ongoing, true)
  assert.equal(s.title, 'Exploring')
  assert.equal(s.text, 'Watching 1 place within 1 mile')
  assert.deepEqual(s.actions, ['Stop'])
  assert.equal(s.group, null)
  assert.equal(s.picture, null)
  assert.equal(s.tag, null)
})

test('ST-EMAL-03 a notification of another package is not returned, and a dump with none gives an empty list [REQ-12]', () => {
  assert.deepEqual(parseNotifications(single, 'com.example.other'), [])
  assert.deepEqual(parseNotifications('Current Notification Manager state:\n  Notification List:\n', PKG), [])
})

test('ST-EMAL-05 a record that the dump shows again in a later section (found on the emulator) is one notification, and only the live list counts [REQ-12]', () => {
  const live = single.slice(0, single.indexOf('  Notification attention state:'))
  const alert = live.slice(live.indexOf('    NotificationRecord(0x02f6816c'), live.indexOf('    NotificationRecord(0x06aeb296'))
  const again = `${live}  Notification attention state:\n  Archived or enqueued:\n${alert}`
  const all = parseNotifications(again, PKG)
  assert.equal(all.filter((n) => n.tag === 'alert-0e337153').length, 1)
  assert.equal(all.length, 2)
})

test('ST-EMAL-04 an approach walks from the stated distance south to the end distance along a meridian in equal steps [REQ-12]', () => {
  const place = { lat: 51.0, lon: -2.0 }
  const pts = approach(place, { fromM: 700, endM: 20, steps: 5 })
  assert.equal(pts.length, 5)
  assert.ok(pts.every(([, lon]) => lon === -2.0))
  const south = pts.map(([lat]) => Math.round((place.lat - lat) * 111_320))
  assert.deepEqual(south, [700, 530, 360, 190, 20])
  assert.ok(Math.abs(metresNorth(51, 111.32) - 51.001) < 1e-9)
  assert.ok(metresEast(51, -2, 100) > -2)
})

test('ST-EMAL-07 a walk goes at walking pace: each leg is at most 4 m/s times the time since the last position, and the last leg ends on the target [REQ-12]', () => {
  const from = [51, -2]
  const to = [metresNorth(51, 170), -2]
  const leg = nextLeg(from, to, { sinceMs: 5000 })
  assert.ok(Math.abs(distM(from, leg) - 20) < 0.01, `${distM(from, leg)}`)
  assert.ok(WALK_MPS < 6, 'under the engine speed gate')
  assert.equal(nextLeg(from, to, { sinceMs: 60_000 }), to)
  assert.ok(Math.abs(distM(from, nextLeg(from, to, { sinceMs: 0 })) - 10) < 0.01, 'at least 10 m, so a walk always moves')
  // Less than 10 m would be left: the leg goes to the target (a 5 m minimum distance would drop so short a last step).
  assert.equal(nextLeg(from, to, { sinceMs: 41_000 }), to)
  assert.notEqual(nextLeg(from, to, { sinceMs: 36_000 }), to)
  // A request with a minimum distance of 30 m: no leg is shorter than the minimum given.
  assert.ok(Math.abs(distM(from, nextLeg(from, to, { sinceMs: 1000, minM: 35 })) - 35) < 0.01)
})

test('ST-EMAL-08 the plans the plugin applied are read as runs of high accuracy: a repeat of high continues a run, a balanced plan ends it, one still on ends at the end [REQ-12]', () => {
  const plans = [
    { at: 0, priority: 'balanced' },
    { at: 10, priority: 'high' },
    { at: 20, priority: 'high' },
    { at: 130, priority: 'balanced' },
    { at: 140, priority: 'balanced' },
    { at: 700, priority: 'high' },
  ]
  assert.deepEqual(highRuns(plans, 800), [{ from: 10, to: 130, ms: 120 }, { from: 700, to: 800, ms: 100, open: true }])
  assert.deepEqual(highRuns([{ at: 5, priority: 'balanced' }], 50), [])
})
