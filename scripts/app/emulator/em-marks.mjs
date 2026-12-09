#!/usr/bin/env node
// EM-DB-01: marking a place visited (and another wanted) through the debug commands is written to the user database
// on the phone and survives a force-stop and a restart. The app's own count (the `marks` beacon) and the database
// file itself (read with the device's sqlite3 through run-as) must both agree before and after.
//
//   node scripts/app/emulator/em-marks.mjs        prints PASSED or FAILED
import { forceStop, launch, scenario, sendLink, sh, waitBeacon, waitReady, APP_ID } from './lib/emu.mjs'

const VISITED = 'wd-q1055469' // Cerne Abbas Giant
const WANTED = 'arch-at-goodwood'

// Waits up to 10 s for a write of the app's to finish (the database keeps a rollback journal; a read during a write is busy).
const db = (sql) => sh(`run-as ${APP_ID} sqlite3 -cmd '.timeout 10000' databases/meSQLite.db "${sql}"`).trim()
const ids = (table) => db(`SELECT place_id FROM ${table} WHERE removed = 0 ORDER BY place_id`).split('\n').filter(Boolean)

async function command(text) {
  const since = sendLink(`interestingrocks://debug/${text}`)
  return waitBeacon('marks', { since, timeoutMs: 30_000 })
}

await scenario('EM-DB-01', 'a place marked visited survives a force-stop and a restart [REQ-05][REQ-09]', async (note) => {
  forceStop()
  const first = launch()
  await waitReady(first.since)

  // Start from nothing marked for these two places.
  await command(`mark?id=${VISITED}&as=none`)
  await command(`mark?id=${WANTED}&as=none`)
  const base = await command('marks')
  note(`before: ${base.visited} visited, ${base.wishlist} want to visit`)

  const afterVisit = await command(`mark?id=${VISITED}&as=visited`)
  if (afterVisit.visited !== base.visited + 1) throw new Error(`visited count ${afterVisit.visited}, expected ${base.visited + 1}`)
  const afterWish = await command(`mark?id=${WANTED}&as=wishlist`)
  if (afterWish.wishlist !== base.wishlist + 1) throw new Error(`wishlist count ${afterWish.wishlist}, expected ${base.wishlist + 1}`)
  if (!ids('visited').includes(VISITED)) throw new Error(`meSQLite.db has no visited row for ${VISITED} straight after the mark: ${ids('visited')}`)
  if (!ids('wishlist').includes(WANTED)) throw new Error(`meSQLite.db has no wishlist row for ${WANTED}`)
  const row = db(`SELECT snap_name, snap_layer, snap_lat5, snap_lon5, visited_on FROM visited WHERE place_id = '${VISITED}'`)
  note(`user database row: ${row}`)
  if (!row.startsWith('Cerne Abbas Giant|')) throw new Error(`the saved snapshot of the place is wrong: ${row}`)

  // The hard stop: no chance to flush anything.
  forceStop()
  if (sh(`pidof ${APP_ID}`, { allowFail: true }).trim()) throw new Error('the app is still running after force-stop')
  const second = launch()
  await waitReady(second.since)
  const restored = await command('marks')
  note(`after force-stop and restart: ${restored.visited} visited, ${restored.wishlist} want to visit`)
  if (restored.visited !== afterVisit.visited || restored.wishlist !== afterWish.wishlist) {
    throw new Error(`the counts changed over the restart: ${JSON.stringify(afterWish)} then ${JSON.stringify(restored)}`)
  }
  if (!ids('visited').includes(VISITED) || !ids('wishlist').includes(WANTED)) throw new Error('the rows are gone from meSQLite.db after the restart')

  // Leave the phone as it was.
  await command(`mark?id=${VISITED}&as=none`)
  const end = await command(`mark?id=${WANTED}&as=none`)
  if (end.visited !== base.visited || end.wishlist !== base.wishlist) throw new Error(`clearing the marks left ${JSON.stringify(end)}`)
})
