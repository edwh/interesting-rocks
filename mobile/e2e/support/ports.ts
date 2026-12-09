// The ports of the browser tests come from scripts/app/ports.mjs, the one place they are chosen (testing.md 4.1).
// It is asked as a child process so that this TypeScript, which Playwright loads as CommonJS, needs no ES module import.
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

export interface Ports {
  web: number
  server: number
  smtp: number
  spare: number
  'emu-server': number
  'emu-smtp': number
}

/** The repository root: mobile/e2e/support is three folders down. */
export function repoRoot(): string {
  return realpathSync(join(__dirname, '..', '..', '..'))
}

export function readPorts(root: string = repoRoot()): Ports {
  const out = execFileSync('node', [join(root, 'scripts', 'app', 'ports.mjs'), '--json'], { encoding: 'utf8' })
  return JSON.parse(out) as Ports
}
