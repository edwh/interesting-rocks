// Stops what a crashed run left behind, by the PIDs globalSetup recorded and never by name (testing.md 4.1): a pkill
// aimed at another checkout's server must not match, and ours must not hit another's. The normal stop is the function
// globalSetup returns; this is the belt to that brace.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { PIDS_FILE } from './globalSetup'

export default async function globalTeardown(): Promise<void> {
  if (!existsSync(PIDS_FILE)) return
  try {
    const pids = JSON.parse(readFileSync(PIDS_FILE, 'utf8')) as Record<string, number>
    for (const [name, pid] of Object.entries(pids)) {
      if (name === 'host' || pid === process.pid) continue
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // already gone
      }
    }
  } finally {
    rmSync(PIDS_FILE, { force: true })
  }
}
