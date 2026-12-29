// Telling the owner that a source has gone dead (29 December 2026: "If a data source goes dead, then we want alerting Edward
// about it"). A failed fetch is tried again every day (check.mjs run --failed); when it has failed for afterHours, over at
// least two tries, an email goes, and again every againDays while it stays dead. When it answers again, one more says so.
// Each source keeps its own record, so one never holds back another. An email that cannot be sent is tried the next day.
// The checker itself is watched too: no weekly run finished for overdueDays is told in the same way.
//
// Where the mail goes is not in the repository. CHECKER_MAIL_TO is the address and CHECKER_MAIL_COMMAND a shell command
// that takes a whole message on its standard input; the timer's units read them from ~/.config/rocks-source-check.env.
import { spawnSync } from 'node:child_process'

const HOUR = 3600000
/** The owner's rule for every email an assistant writes: it says so first. */
export const NOTE = "(This email was written and sent by an AI assistant on Edward's behalf.)"

/** A job's record after an attempt: since when it fails, how often it was tried, why, and when the owner was told. */
export function recordAttempt(old, { ok, at, reason }) {
  const st = { lastAttempt: at.toISOString(), lastOk: ok }
  if (ok) return old?.told ? { ...st, recovered: { since: old.failingSince, told: old.told } } : { ...st, ...(old?.recovered ? { recovered: old.recovered } : {}) }
  return { ...st, failingSince: old?.failingSince || at.toISOString(), tries: (old?.lastOk === false ? old.tries || 1 : 0) + 1, reason: String(reason || 'no reason given').slice(0, 300), ...(old?.told ? { told: old.told } : {}) }
}

/** What has to be told now: { dead: [{ name, st }], back: [{ name, st }], overdue: ISO time, 'never' or null }. */
export function toTell(state, now, { afterHours = 20, againDays = 7, overdueDays = 8.5 } = {}) {
  const dead = [], back = []
  const due = (told) => !told || now - new Date(told) >= (againDays - 0.25) * 24 * HOUR
  for (const [name, st] of Object.entries(state.jobs || {}).sort()) {
    if (st.recovered) back.push({ name, st })
    if (st.lastOk !== false || !st.failingSince) continue
    if (st.tries >= 2 && new Date(st.lastAttempt) - new Date(st.failingSince) >= afterHours * HOUR && due(st.told)) dead.push({ name, st })
  }
  const last = state.lastRun?.finished
  const late = !last || now - new Date(last) >= overdueDays * 24 * HOUR
  return { dead, back, overdue: late && due(state.overdueTold) ? last || 'never' : null }
}

const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' })
/** The email: { subject, text }, or null when there is nothing to tell. layersOf: job name -> the names of its layers. */
export function message({ dead, back, overdue }, layersOf) {
  if (!dead.length && !back.length && !overdue) return null
  const what = (n) => layersOf(n).join(', ') || n
  const subject = dead.length === 1 ? `Interesting Rocks: a data source has stopped working (${what(dead[0].name)})`
    : dead.length ? `Interesting Rocks: ${dead.length} data sources have stopped working`
      : overdue ? 'Interesting Rocks: the weekly check of the data sources is not running'
        : `Interesting Rocks: ${back.length === 1 ? 'a data source is' : `${back.length} data sources are`} working again`
  const p = [NOTE]
  for (const { name, st } of dead) p.push(`${what(name)}\nNot working since ${day(st.failingSince)}, after ${st.tries} tries. What went wrong: ${st.reason}\n(job "${name}")`)
  if (dead.length) p.push('The map keeps the places it already has from there. It gets no additions, corrections or removals until the source answers again. It is tried again every day.')
  if (overdue) p.push(overdue === 'never' ? 'The weekly check of the data sources has never finished.' : `The weekly check of the data sources last finished on ${day(overdue)}, so none of them is being checked. The machine it runs on may have been off.`)
  if (back.length) p.push(`Working again: ${back.map(({ name }) => what(name)).join('; ')}.`)
  p.push("This comes automatically from the map's source checker: when a source has not worked for a day, once a week while it stays that way, and when it works again.")
  return { subject, text: p.join('\n\n') + '\n' }
}

export const testMessage = () => ({ subject: 'Interesting Rocks: test of the data source alert',
  text: [NOTE, 'This is a test: nothing is wrong.', "You will get an email like this when one of the map's data sources has not worked for a day, once a week while it stays that way, and when it works again."].join('\n\n') + '\n' })

/** Hands one message to the mail command; { ok, error }. */
export function sendMail({ subject, text }, env = process.env) {
  if (!env.CHECKER_MAIL_TO || !env.CHECKER_MAIL_COMMAND) return { ok: false, error: 'CHECKER_MAIL_TO and CHECKER_MAIL_COMMAND are not set' }
  const from = env.CHECKER_MAIL_FROM || env.CHECKER_MAIL_TO
  const mail = [`From: Interesting Rocks <${from}>`, `To: ${env.CHECKER_MAIL_TO}`, `Subject: ${subject.replace(/[\r\n]+/g, ' ')}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${Date.now()}.${process.pid}@${from.split('@')[1] || 'localhost'}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', 'Auto-Submitted: auto-generated', '', text].join('\n')
  const r = spawnSync('bash', ['-c', env.CHECKER_MAIL_COMMAND], { input: mail, encoding: 'utf8', timeout: 120000 })
  return r.status === 0 ? { ok: true } : { ok: false, error: (r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 200) }
}

/** Tells what has to be told and notes it in the state (changed in place). Returns lines for the log. */
export function alertOwner({ state, now, settings, layersOf, send = sendMail }) {
  const t = toTell(state, now, settings)
  const m = message(t, layersOf)
  if (!m) return []
  const r = send(m)
  if (!r.ok) return [`the owner could NOT be told (${m.subject}): ${r.error}`]
  for (const { name } of t.dead) state.jobs[name].told = now.toISOString()
  for (const { name } of t.back) delete state.jobs[name].recovered
  if (t.overdue) state.overdueTold = now.toISOString()
  return [`told the owner: ${m.subject}`]
}
