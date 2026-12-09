// One check at a time: a lock file made with exclusive create, holding the owner's process id. A lock whose owner is
// no longer running (the machine was switched off mid-run) is taken over.
import fs from 'node:fs'
import path from 'node:path'

const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

export function acquireLock(file, { pid = process.pid, now = new Date(), isAlive = alive } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid, started: now.toISOString() }), { flag: 'wx' })
      return { ok: true }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let holder = null
      try { holder = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { holder = null }
      if (holder && isAlive(holder.pid)) return { ok: false, holder }
      fs.rmSync(file, { force: true })
      if (attempt === 0) {
        const r = acquireLock(file, { pid, now, isAlive })
        return r.ok ? { ...r, tookOver: holder?.pid ?? null } : r
      }
    }
  }
  return { ok: false, holder: null }
}

export function releaseLock(file, pid = process.pid) {
  try {
    const holder = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (holder.pid === pid) fs.rmSync(file, { force: true })
  } catch { /* nothing to release */ }
}
