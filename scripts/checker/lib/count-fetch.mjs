// Loaded into the Node fetch scripts during a check (node --import): counts each fetch() by host and writes the
// counts to CHECKER_COUNT_FILE when the process ends. It changes nothing about the request.
import fs from 'node:fs'

const file = process.env.CHECKER_COUNT_FILE
if (file && typeof globalThis.fetch === 'function') {
  const counts = {}
  const real = globalThis.fetch
  globalThis.fetch = function (input, init) {
    try {
      const u = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
      counts[u.hostname] = (counts[u.hostname] || 0) + 1
    } catch { /* not a URL we can read: counted nowhere, sent as it is */ }
    return real.call(this, input, init)
  }
  process.on('exit', () => {
    if (Object.keys(counts).length) fs.appendFileSync(file, JSON.stringify(counts) + '\n')
  })
}
