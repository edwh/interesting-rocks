// Stopping a fetch's process group: each fetch command runs in a group of its own (run-command.mjs), so a check that
// is interrupted, or a run that takes over the lock of one that was killed, can stop the whole fetch it started.
import fs from 'node:fs'

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Is any process of the group still running? A process that has ended but not been reaped yet (a zombie, as the
 * fetch is while a signal handler blocks) does not count; /proc tells them apart.
 */
export function groupAlive(pgid) {
  if (!Number.isInteger(pgid) || pgid <= 1) return false
  try { process.kill(-pgid, 0) } catch (e) { if (e.code !== 'EPERM') return false }
  let entries
  try { entries = fs.readdirSync('/proc') } catch { return true } // no /proc: the signal test is all there is
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue
    let stat
    try { stat = fs.readFileSync(`/proc/${e}/stat`, 'utf8') } catch { continue }
    // pid (comm) state ppid pgrp ...; comm may hold spaces and brackets, so read after the last ')'.
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    if (Number(f[2]) === pgid && f[0] !== 'Z' && f[0] !== 'X') return true
  }
  return false
}

/** Ask the group to stop, wait up to graceMs, then kill what is left. Synchronous, so a signal handler can use it. */
export function stopGroup(pgid, graceMs = 5000) {
  if (!groupAlive(pgid)) return false
  try { process.kill(-pgid, 'SIGTERM') } catch { return false }
  for (let waited = 0; waited < graceMs && groupAlive(pgid); waited += 100) sleepSync(100)
  if (groupAlive(pgid)) { try { process.kill(-pgid, 'SIGKILL') } catch { /* gone */ } }
  return true
}
