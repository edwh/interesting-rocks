// One check at a time: a lock file made with exclusive create, holding the owner's process id, the machine's boot id,
// the script it runs and when it started. A lock is stale, and is taken over, when its process has ended, when it
// was written before the machine last started (process ids are reused after a restart), when its process id now
// belongs to another program, or when it is older than any run may last (the run's own deadline is 11 hours and
// the timer's limit 12). The process group of the fetch the holder was running, if it wrote one, is kept in the
// lock so that a run taking over can stop a fetch left behind.
import fs from 'node:fs'
import path from 'node:path'

const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
export const bootId = () => { try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() } catch { return null } }
/** The command line of a process, or null when it cannot be read (no /proc, or no such process). */
export const cmdlineOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() } catch { return null } }

export const LOCK_MAX_HOURS = 13

/** Why a lock's holder is no longer a check in progress, or null when it is. */
export function staleReason(holder, { now = new Date(), isAlive = alive, boot = bootId(), cmdOf = cmdlineOf, maxAgeHours = LOCK_MAX_HOURS } = {}) {
  if (!holder || typeof holder.pid !== 'number') return 'the lock file cannot be read'
  if (holder.boot && boot && holder.boot !== boot) return 'it was written before the machine last started'
  if (!isAlive(holder.pid)) return `its process ${holder.pid} has ended`
  if (holder.script) {
    const c = cmdOf(holder.pid)
    if (c !== null && !c.includes(holder.script)) return `process ${holder.pid} is now another program`
  }
  if (holder.started && maxAgeHours && now - new Date(holder.started) > maxAgeHours * 3600000) return `it is older than ${maxAgeHours} hours`
  return null
}

/**
 * Take the lock. o: { pid, now, isAlive, boot, cmdOf, script, maxAgeHours }. Returns { ok: true } (with tookOver,
 * staleBecause and the old holder when a stale lock was taken over) or { ok: false, holder }.
 */
export function acquireLock(file, o = {}) {
  const { pid = process.pid, now = new Date(), boot = bootId(), script = process.argv[1] } = o
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const body = JSON.stringify({ pid, started: now.toISOString(), ...(boot ? { boot } : {}), ...(script ? { script } : {}) })
  let taken = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, body, { flag: 'wx' })
      return taken ? { ok: true, tookOver: taken.holder?.pid ?? null, staleBecause: taken.reason, holder: taken.holder } : { ok: true }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let holder = null
      try { holder = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { holder = null }
      const reason = staleReason(holder, { ...o, now, boot })
      if (!reason) return { ok: false, holder }
      fs.rmSync(file, { force: true })
      taken = { holder, reason }
    }
  }
  return { ok: false, holder: null }
}

/** Add fields to a lock this process holds (the process group of the fetch it is running). */
export function updateLock(file, fields, pid = process.pid) {
  try {
    const holder = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (holder.pid !== pid) return
    const tmp = `${file}.${pid}.part`
    fs.writeFileSync(tmp, JSON.stringify({ ...holder, ...fields }))
    fs.renameSync(tmp, file)
  } catch { /* no lock of ours */ }
}

export function releaseLock(file, pid = process.pid) {
  try {
    const holder = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (holder.pid === pid) fs.rmSync(file, { force: true })
  } catch { /* nothing to release */ }
}
