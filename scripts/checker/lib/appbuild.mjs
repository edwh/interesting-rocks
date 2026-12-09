// The app's own data build (scripts/app/build-app-db.mjs), run with its real flags and baseline on the dry-run data,
// into the checker's folder. The build stops at the first threshold rule (F-16) it would refuse; to list them all,
// this step passes --accept for each rule found and runs again. Nothing here is published: the output goes to the
// run's folder and the large files are deleted afterwards, keeping the build's report.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const F16 = /FAIL F-16: (.*?) \(pass --accept (\S+) to let it through once\)/

export function runAppBuild({ node = process.execPath, script, tree, out, baseline, maxRounds = 30, env = {}, timeoutMs = 600000 }) {
  const rules = []
  let message
  for (let round = 0; round < maxRounds; round++) {
    const args = ['--disable-warning=ExperimentalWarning', script, '--repo', tree, '--out', out, '--baseline', baseline,
      '--report', path.join(out, 'build-report.json'), '--quiet', ...rules.flatMap((c) => ['--accept', c])]
    fs.mkdirSync(out, { recursive: true })
    const r = spawnSync(node, args, { encoding: 'utf8', env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 1 << 26 })
    const err = `${r.stderr || ''}`
    if (r.status === 0) { tidy(out); return { ok: rules.length === 0, rules, accepted: rules.slice(), message } }
    const m = F16.exec(err)
    if (m && !rules.includes(m[2])) {
      rules.push(m[2])
      message ??= m[1]
      continue
    }
    tidy(out)
    const line = err.split('\n').find((l) => l.startsWith('FAIL')) || err.trim().split('\n').pop() || `exit ${r.status}${r.error ? ` (${r.error.code})` : ''}`
    return { ok: false, rules, accepted: rules.slice(), failure: line.replace(/^FAIL /, '').slice(0, 300), message }
  }
  tidy(out)
  return { ok: false, rules, accepted: rules.slice(), failure: `more than ${maxRounds} threshold rules`, message }
}

/** Remove the database and points files; keep the build's report and manifest. */
function tidy(out) {
  if (!fs.existsSync(out)) return
  for (const e of fs.readdirSync(out, { withFileTypes: true })) {
    if (e.isDirectory()) fs.rmSync(path.join(out, e.name), { recursive: true, force: true })
    else if (/^places-/.test(e.name)) fs.rmSync(path.join(out, e.name), { force: true })
  }
}

/** Each rule the build would refuse, and any failure, as an alarm. */
export function appBuildAlarms(r) {
  const alarms = r.rules.map((code) => ({ code: `app:${code}`, level: 'app', layers: /^[a-z-]+:([a-z]+)$/.test(code) ? [code.split(':')[1]] : [],
    message: `the app's data build would refuse this data on rule ${code}${r.message && code === r.rules[0] ? ` (${r.message})` : ''}` }))
  if (r.failure) {
    const rule = /^(F-\d+)/.exec(r.failure)?.[1] || 'build-failed'
    alarms.push({ code: `app:${rule}`, level: 'app', layers: [], message: `the app's data build failed: ${r.failure}` })
  }
  return alarms
}
