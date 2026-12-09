// Waiting for a quieter machine: this machine is shared, so a check waits while the five-minute load average is above
// the limit, looking again every few minutes, and gives up for that run (with a note) after the wait limit.
import fs from 'node:fs'

export const readLoadAverage = (file = '/proc/loadavg') => Number(fs.readFileSync(file, 'utf8').split(/\s+/)[1])

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function waitForLoad({ max, waitMinutes, everyMinutes, readLoad = readLoadAverage, sleep = realSleep }) {
  let waited = 0
  for (;;) {
    const load = readLoad()
    if (!(load > max)) return { ok: true, waitedMinutes: waited, load }
    if (waited + everyMinutes > waitMinutes) {
      return { ok: false, waitedMinutes: waited, load, reason: `load average ${load} stayed above ${max} for ${waited} minutes (the limit is ${waitMinutes} minutes)` }
    }
    await sleep(everyMinutes * 60000)
    waited += everyMinutes
  }
}
