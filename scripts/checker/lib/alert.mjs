// Telling the owner that a source has gone dead (29 December 2026: "If a data source goes dead, then we want alerting Edward
// about it"). A failed fetch is tried again every day (check.mjs run --failed); when it has failed for afterHours, over at
// least two tries, an email goes, and again every againDays while it stays dead. When it answers again, one more says so.
// Each source keeps its own record, so one never holds back another. An email that cannot be sent is tried the next day.
// The checker itself is watched too: no weekly run finished for overdueDays is told in the same way.
//
// Where the mail goes is not in the repository. CHECKER_MAIL_TO is the address and CHECKER_MAIL_COMMAND a shell command
// that takes a whole message on its standard input; the timer's units read them from ~/.config/rocks-source-check.env.
import { NOTE, sendMail } from './mail.mjs'

export { NOTE, sendMail }

const HOUR = 3600000
/** The owner's rule for every email an assistant writes: it says so first. */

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
/** The email, for mail.mjs, or null when there is nothing to tell. layersOf: job name -> the names of its layers. */
export function message({ dead, back, overdue }, layersOf) {
  if (!dead.length && !back.length && !overdue) return null
  const what = (n) => layersOf(n).join(', ') || n
  const subject = dead.length === 1 ? `Interesting Rocks: a data source has stopped working (${what(dead[0].name)})`
    : dead.length ? `Interesting Rocks: ${dead.length} data sources have stopped working`
      : overdue ? 'Interesting Rocks: the weekly check of the data sources is not running'
        : `Interesting Rocks: ${back.length === 1 ? 'a data source is' : `${back.length} data sources are`} working again`
  const p = []
  const items = dead.map(({ name, st }) => ({ title: what(name), lines: [`Not working since ${day(st.failingSince)}, after ${st.tries} tries. What went wrong: ${st.reason}`, `(job "${name}")`] }))
  if (dead.length) p.push('The map keeps the places it already has from there. It gets no additions, corrections or removals until the source answers again. It is tried again every day.')
  if (overdue) p.push(overdue === 'never' ? 'The weekly check of the data sources has never finished.' : `The weekly check of the data sources last finished on ${day(overdue)}, so none of them is being checked. The machine it runs on may have been off.`)
  if (back.length) p.push(`Working again: ${back.map(({ name }) => what(name)).join('; ')}.`)
  return { subject, heading: subject.replace('Interesting Rocks: ', '').replace(/^./, (c) => c.toUpperCase()), items, after: p,
    small: "This comes automatically from the map's source checker: when a source has not worked for a day, once a week while it stays that way, and when it works again." }
}

export const testMessage = () => ({ subject: 'Interesting Rocks: test of the data source alert',
  heading: 'This is a test: nothing is wrong', paras: ["You will get an email like this when one of the map's data sources has not worked for a day, once a week while it stays that way, and when it works again."] })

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
