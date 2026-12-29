#!/usr/bin/env node
// The source checker: re-reads the sources the map uses, in a copy of the repository, and reports what changed
// since the data that is published. It never changes the published data by itself. See scripts/checker/README.md.
//
//   node scripts/checker/check.mjs run [--force NAME,...|all] [--only NAME,...] [--no-judge] [--judge-limit N] [--no-load-wait] [--timer] [--data-as-is] [--auto]
//     --auto: the routine changes go onto the map, and anything odd waits for the owner (lib/auto.mjs)
//   node scripts/checker/check.mjs approve KEY|NUMBER...|all   lets waiting changes through
//   node scripts/checker/check.mjs run --failed     only the sources that failed last time, and with --auto those with a change the owner let through; every day, by a timer
//   node scripts/checker/check.mjs test-alert       a test of the message that says a source is dead
//   node scripts/checker/check.mjs judge [RUN] [--limit N] [--calls N]
//   node scripts/checker/check.mjs accept RUN [--layers a,b] [--alarm CODE]...
//   node scripts/checker/check.mjs undo [ACCEPT]
//   node scripts/checker/check.mjs status
// Common: --repo DIR (default: this repository), --config FILE (default scripts/checker/checker.config.json),
// --tool-dir DIR (default from the config: scripts/work/checker).
// Exit code 0 done (also with alarms, and when the run stood down for a busy machine or another live run), 1 refused
// or failed (for run: the dry-run build failed, or jobs were due and no source could be checked), 2 usage. Stopped by
// Ctrl-C or a signal: 128 + the signal's number.
// Every email it sends begins with the note in lib/mail.mjs: (This email was written and sent by an AI assistant on Edward's behalf.)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runCheck, runJudge, toolPaths } from './lib/check-run.mjs'
import { acceptRun, undoAccept } from './lib/accept.mjs'
import { loadConfig } from './lib/config.mjs'
import { clockNow, readJson, writeJson } from './lib/util.mjs'
import { approve, autoApply, takeAnswers } from './lib/auto.mjs'
import { updateAppPlaces } from './lib/places.mjs'
import { alertOwner, sendMail, testMessage } from './lib/alert.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const USAGE = 'usage: check.mjs run|judge|accept|undo|status|approve|test-alert [options]; see the comment at the top of scripts/checker/check.mjs'

async function main(argv) {
  const { values: a, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      repo: { type: 'string' }, config: { type: 'string' }, 'tool-dir': { type: 'string' },
      force: { type: 'string' }, only: { type: 'string' }, 'no-judge': { type: 'boolean' }, 'judge-limit': { type: 'string' }, 'no-load-wait': { type: 'boolean' }, timer: { type: 'boolean' }, failed: { type: 'boolean' }, 'data-as-is': { type: 'boolean' }, auto: { type: 'boolean' },
      limit: { type: 'string' }, calls: { type: 'string' }, layers: { type: 'string' }, alarm: { type: 'string', multiple: true }, help: { type: 'boolean' },
    },
  })
  const [cmd, arg] = positionals
  if (a.help || !cmd) { console.log(USAGE); return a.help ? 0 : 2 }
  const repo = path.resolve(a.repo || path.join(HERE, '..', '..'))
  const configFile = path.resolve(a.config || path.join(repo, 'scripts', 'checker', 'checker.config.json'))
  const clock = () => clockNow()
  const common = { repo, configFile, toolDir: a['tool-dir'], clock }
  const num = (s) => (s === undefined ? undefined : Number(s))
  if (cmd === 'run') {
    // A check is a background job on a shared machine: it runs at the lowest priority, and so does all it starts.
    try { os.setPriority(19) } catch { /* not allowed: carry on */ }
    const config = loadConfig(configFile)
    const judgeOn = !a['no-judge'] && config.judge?.enabled && (!a.timer || config.judge.onTimer)
    const p = toolPaths(repo, config, a['tool-dir'])
    // After any run, and on a day with nothing to try again, the owner is told what has gone dead or come back (alert.mjs).
    const tell = () => {
      const state = readJson(p.state, { jobs: {} })
      const layers = readJson(path.join(repo, 'scripts', 'layers.config.json'), [])
      const layersOf = (job) => layers.filter((l) => (config.jobs.find((j) => j.name === job)?.writes || []).some((s) => (l.sources || [l.key]).includes(s))).map((l) => l.name)
      const lines = alertOwner({ state, now: clock(), settings: config.alert, layersOf })
      if (lines.length) writeJson(p.state, state)
      for (const l of lines) (/could NOT/.test(l) ? console.error : console.log)(`${a.timer && /could NOT/.test(l) ? '<3>' : ''}${l}`)
    }
    let only = (a.only || '').split(',').filter(Boolean)
    const say = (l) => (/could NOT|not applied/.test(l) ? console.error : console.log)(`${a.timer && /could NOT|not applied/.test(l) ? '<4>' : ''}${l}`)
    const answered = a.auto ? takeAnswers(common) : { log: [], jobs: [] }
    answered.log.forEach(say)
    if (a.auto) updateAppPlaces(common).forEach(say)
    if (a.failed) {
      only = Object.entries(readJson(p.state, { jobs: {} }).jobs || {}).filter(([n, st]) => st.lastOk === false && config.jobs.some((j) => j.name === n)).map(([n]) => n)
      only = [...new Set([...only, ...answered.jobs])]
      if (!only.length) { console.log('no source failed last time, and nothing was let through'); tell(); return 0 }
    }
    const r = await runCheck({ ...common, force: a.failed ? only : (a.force || '').split(',').filter(Boolean), only, retry: !!a.failed, dataAsIs: !!a['data-as-is'], judge: judgeOn, judgeLimit: num(a['judge-limit']),
      loadWait: !a['no-load-wait'], log: (l) => console.log(l) })
    if (r.status !== 'locked') tell()
    if (a.auto && r.status === 'complete') autoApply({ ...common, run: r.name }).forEach(say)
    // Under the timer the journal takes a <N> prefix as the line's priority: 3 error, 4 warning.
    const tag = (n) => (a.timer ? `<${n}>` : '')
    if (r.status === 'failed') { console.error(`${tag(3)}${r.message}`); return 1 }
    console.log(r.message)
    if (r.alarms?.length) console.error(`${tag(4)}check ${r.name}: ${r.alarms.length} alarms to examine before accepting (${r.alarms.slice(0, 8).join(', ')}${r.alarms.length > 8 ? ', ...' : ''}); report at ${path.relative(repo, path.join(r.runDir, 'report.md'))}`)
    return 0
  }
  if (cmd === 'test-alert') {
    const r = sendMail(testMessage())
    console.log(r.ok ? 'the test was handed over' : `not sent: ${r.error}`)
    return r.ok ? 0 : 1
  }
  if (cmd === 'approve') {
    const r = approve({ ...common, which: positionals.slice(1) })
    ;(r.ok ? console.log : console.error)(r.message)
    return r.ok ? 0 : 1
  }
  if (cmd === 'judge') {
    const r = await runJudge({ ...common, run: arg, limit: num(a.limit), calls: num(a.calls) })
    console.log(r.message)
    return r.ok ? 0 : 1
  }
  if (cmd === 'accept') {
    const r = acceptRun({ ...common, run: arg, layers: a.layers ? a.layers.split(',').filter(Boolean) : null, alarms: a.alarm || [] })
    ;(r.ok ? console.log : console.error)(r.message)
    return r.ok ? 0 : 1
  }
  if (cmd === 'undo') {
    const r = undoAccept({ ...common, id: arg })
    ;(r.ok ? console.log : console.error)(r.message)
    return r.ok ? 0 : 1
  }
  if (cmd === 'status') {
    const config = loadConfig(configFile)
    const p = toolPaths(repo, config, a['tool-dir'])
    const latest = fs.existsSync(p.latestName) ? fs.readFileSync(p.latestName, 'utf8').trim() : null
    const state = readJson(p.state, { jobs: {} })
    const queue = readJson(p.queue, { items: {} })
    console.log(`latest run: ${latest || 'none'}${latest ? ` (report: ${path.relative(repo, path.join(p.runs, latest, 'report.md'))})` : ''}`)
    const last = state.lastRun
    if (last) console.log(`  finished ${last.finished}: ${last.failure ? `FAILED (${last.failure})` : `${last.alarms} alarms`}`)
    // A weekly check that has not finished for eight days has stopped working (a timer that is off, a lock, a fault).
    const ageDays = last ? (clock() - new Date(last.finished)) / 86400000 : Infinity
    if (ageDays > 8.5) console.log(`WARNING: no check has finished ${last ? `since ${last.finished.slice(0, 10)}` : 'yet'}; see notes.log, journalctl --user -u rocks-source-check, and systemctl --user list-timers`)
    for (const [k, v] of Object.entries(state.jobs || {}).sort()) console.log(`  ${k.padEnd(18)} last tried ${v.lastAttempt?.slice(0, 10)}${v.lastOk ? '' : ' (failed)'}`)
    console.log(`judgement items queued: ${Object.keys(queue.items || {}).length}`)
    if (fs.existsSync(p.notes)) console.log('recent notes:\n' + fs.readFileSync(p.notes, 'utf8').trim().split('\n').slice(-5).map((l) => '  ' + l).join('\n'))
    return 0
  }
  console.error(USAGE)
  return 2
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code }, (e) => { console.error(e.stack || String(e)); process.exitCode = 1 })
