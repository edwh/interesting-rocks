// The page where the owner says yes or no to what waits (/review/data on the server, decision I-91). The server keeps the list and the
// answers; this sends the one, reads the other, and asks for the address of the email's button, which signs a reviewer in.
//
// CHECKER_REVIEW_COMMAND runs rocks-server where the server is (an ssh command, in the private settings). Without it there is no page:
// the email says so by having no button, and answers are given with check.mjs approve.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

export const callServer = (env, args, input) => spawnSync('bash', ['-c', `${env.CHECKER_REVIEW_COMMAND} ${args}`], { input, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 })

/** What exactly is on offer, in a few letters: an answer counts only for the change that was shown. */
export function versionOf(h) {
  const ll = (p) => (Array.isArray(p) ? p.map((x) => x.toFixed(4)) : null)
  // A layer's numbers move a little every week without its being another question: the size counts in steps of a quarter.
  const what = h.id ? [h.kind, h.id, h.to || null, h.name, h.now || null, ll(h.ll), ll(h.llNow), h.why] : ['layer', h.layer, (h.alarms || []).map(([code, n]) => [code, Math.round(Math.log(Math.max(1, n || 1)) / Math.log(1.25))])]
  return createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 12)
}

/** Sends the list to the page. items: [{ key, version, ... }]. */
export function putItems(run, items, env = process.env) {
  if (!env.CHECKER_REVIEW_COMMAND) return { ok: false, off: true }
  const r = callServer(env, 'review-data put', JSON.stringify({ run, items }))
  return r.status === 0 ? { ok: true } : { ok: false, error: (r.stderr || `exit ${r.status}`).trim().slice(0, 200) }
}

/** The answers given so far: { ok, answers: [{ key, version, answer }] }. */
export function readAnswers(env = process.env) {
  if (!env.CHECKER_REVIEW_COMMAND) return { ok: false, off: true, answers: [] }
  const r = callServer(env, 'review-data answers')
  try {
    if (r.status !== 0) throw new Error((r.stderr || `exit ${r.status}`).trim().slice(0, 200))
    const answers = JSON.parse(r.stdout)
    if (!Array.isArray(answers)) throw new Error('the answers are not a list')
    return { ok: true, answers: answers.filter((a) => a && typeof a.key === 'string' && typeof a.version === 'string' && (a.answer === 'yes' || a.answer === 'no')) }
  } catch (e) { return { ok: false, error: e.message, answers: [] } }
}

/** Notes the answers in what is held (changed in place), each only for the version it was given for. Returns how many are new. */
export function noteAnswers(held, answers) {
  let n = 0
  for (const { key, version, answer } of answers) {
    const h = Object.hasOwn(held, key) ? held[key] : null
    if (!h || key === 'stop' || h.version !== version) continue
    if (!!h.approved === (answer === 'yes') && !!h.declined === (answer === 'no')) continue
    delete h.approved
    delete h.declined
    h[answer === 'yes' ? 'approved' : 'declined'] = true
    n++
  }
  return n
}

/** The address of the email's button: it signs the owner in and opens the page. Null when there is none. */
export function reviewLink(env = process.env) {
  if (!env.CHECKER_REVIEW_COMMAND || !/^[\w.+-]+@[\w.-]+$/.test(env.CHECKER_MAIL_TO || '')) return null
  const r = callServer(env, `review-link '${env.CHECKER_MAIL_TO}' --to /review/data`), link = (r.stdout || '').trim()
  return r.status === 0 && /^https:\/\/[^\s"'<>]+$/.test(link) ? link : null
}
