// Run one fetch command in the copy of the repository, with its output kept in a log file and a time limit. The
// command runs in its own process group so that a time-out stops everything it started.
import fs from 'node:fs'
import { spawn } from 'node:child_process'

export function runCommand(command, { cwd, env, timeoutMs, logFile, clock = () => new Date(), onSpawn = () => {} }) {
  return new Promise((resolve) => {
    const started = clock().getTime()
    const log = fs.openSync(logFile, 'a')
    fs.writeSync(log, `$ ${command}\n`)
    const child = spawn('bash', ['-c', command], { cwd, env, detached: true, stdio: ['ignore', log, log] })
    // The child leads its own process group, so its pid is the group's id.
    if (child.pid) onSpawn(child.pid)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid, 'SIGTERM') } catch { /* already gone */ }
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* gone */ } }, 10000).unref()
    }, timeoutMs)
    const done = (exitCode) => {
      clearTimeout(timer)
      fs.writeSync(log, `\n[exit ${exitCode}${timedOut ? ', stopped at the time limit' : ''}]\n`)
      fs.closeSync(log)
      resolve({ exitCode, timedOut, seconds: Math.round((clock().getTime() - started) / 1000) })
    }
    child.on('error', () => done(127))
    child.on('close', (code, signal) => done(code ?? (signal ? 128 : 1)))
  })
}
