// The checker's emails, in the design of the server's own: its layout (server/internal/mail/templates/layout.html, made from MJML)
// filled in here, with the logo inline, and a plain part beside it. Every one begins with the note, in both parts:
// (This email was written and sent by an AI assistant on Edward's behalf.)
// If the layout cannot be filled in as expected (it changed), the plain part goes alone: a plain email is better than none.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const NOTE = "(This email was written and sent by an AI assistant on Edward's behalf.)"
const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'server', 'internal', 'mail', 'templates')

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const LEFT = 'text-align:left;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:1.5'

/** One thing in the list: { title, sub, now, lines: [], suggestion }. All of it is text from outside, and is escaped. */
function itemHtml(it, n) {
  const line = (label, text) => `<div style="margin:4px 0 0 0"><strong>${label}</strong> ${esc(text)}</div>`
  return `<div style="${LEFT};padding:14px 0 14px 0;border-top:1px solid #9aa49c"><div style="font-size:17px;font-weight:bold;overflow-wrap:anywhere">${n ? `${n}. ` : ''}${esc(it.title)}</div>` +
    (it.sub ? `<div style="font-size:14px">${esc(it.sub)}</div>` : '') + (it.now ? line('New name:', it.now) : '') +
    (it.lines || []).map((l) => `<div style="margin:6px 0 0 0;overflow-wrap:anywhere">${esc(l)}</div>`).join('') + (it.suggestion ? line('Suggestion:', it.suggestion) : '') + '</div>'
}

/** The table row of the layout that holds `mark`, taken out. */
function withoutRow(html, mark) {
  const at = html.indexOf(mark)
  const from = html.lastIndexOf('<tr>', html.lastIndexOf('<td', at)), end = /\n {14}<\/tr>\n/g
  end.lastIndex = at
  const m = end.exec(html)
  if (at < 0 || from < 0 || !m) throw new Error(`the layout has no row with ${mark}`)
  return html.slice(0, from) + html.slice(m.index + m[0].length)
}

/** m: { subject, preview, heading, paras: [], items: [], after: [], link, button, lasts, small }. Throws when the layout is not as expected. */
export function mailHtml(m, layout = fs.readFileSync(path.join(TEMPLATES, 'layout.html'), 'utf8')) {
  let h = layout
  for (const f of ['Code', 'LinkIntro']) h = h.replace(new RegExp(`\\{\\{if \\.${f}\\}\\}[\\s\\S]*?\\{\\{end\\}\\}`), '')
  h = h.replace(/\{\{if \.FooterRun\}\}[\s\S]*\{\{\.PrivacyText\}\}<\/a>\{\{end\}\}/, '')
  if (!m.link) { h = withoutRow(h, 'class="ir-button"'); h = withoutRow(h, '{{.Fallback}}') }
  if (!m.lasts || !m.link) h = withoutRow(h, '{{.Lasts}}')
  const para = (t) => `<p style="margin:0 0 14px 0;${LEFT};overflow-wrap:anywhere">${esc(t).replace(/\n/g, '<br>')}</p>`
  const items = m.items || []
  const body = `<div style="font-size:13px;margin:0 0 14px 0">${esc(NOTE)}</div>${(m.paras || []).map(para).join('')}${items.map((x, i) => itemHtml(x, items.length > 1 ? i + 1 : 0)).join('')}${(m.after || []).map(para).join('')}`
  const values = { Subject: esc(m.subject), Preview: esc(`${NOTE} ${m.preview || ''}`), Name: 'Interesting Rocks', Heading: esc(m.heading), Intro: body, Link: esc(m.link), Button: esc(m.button), Lasts: esc(m.lasts),
    Fallback: 'If the button does not work, open this link:', Unasked: esc(m.small || '') }
  const left = h.replace(/\{\{\.(\w+)\}\}/g, (all, k) => (k in values ? '' : all))
  if (left.includes('{{') || !h.includes('{{.Intro}}')) throw new Error('the layout has parts this does not know')
  return h.replace(/\{\{\.(\w+)\}\}/g, (all, k) => values[k])
}

/** The plain part of the same message. */
export function mailText(m) {
  const items = m.items || []
  return [NOTE, ...(m.paras || []), ...items.map((x, i) => [`${items.length > 1 ? `${i + 1}. ` : ''}${x.title}${x.sub ? `, ${x.sub}` : ''}`, x.now && `New name: ${x.now}`, ...(x.lines || []), x.suggestion && `Suggestion: ${x.suggestion}`].filter(Boolean).join('\n')),
    ...(m.after || []), m.link && `${m.button}:\n${m.link}`, m.link && m.lasts, m.small].filter(Boolean).join('\n\n') + '\n'
}

const b64 = (x) => Buffer.from(x).toString('base64').replace(/.{76}(?=.)/g, '$&\n')
/** The whole message as it is handed to the mail command. */
export function rawMail(m, { from, to, now = new Date() }) {
  const text = mailText(m), id = randomBytes(8).toString('hex')
  const subject = m.subject.replace(/[\r\n]+/g, ' ')
  const head = [`From: Interesting Rocks <${from}>`, `To: ${to}`, `Subject: ${/^[\x20-\x7e]*$/.test(subject) ? subject : `=?utf-8?B?${Buffer.from(subject).toString('base64')}?=`}`, `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${Date.now()}.${id}@${from.split('@')[1] || 'localhost'}>`, 'MIME-Version: 1.0', 'Auto-Submitted: auto-generated']
  const plain = ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text)]
  let html, logo
  try { html = mailHtml(m); logo = fs.readFileSync(path.join(TEMPLATES, 'logo.png')) } catch (e) { console.error(`the email goes without its design: ${e.message}`) }
  if (!html) return [...head, ...plain, ''].join('\n')
  return [...head, `Content-Type: multipart/alternative; boundary="a-${id}"`, '', `--a-${id}`, ...plain, `--a-${id}`, `Content-Type: multipart/related; type="text/html"; boundary="r-${id}"`, '',
    `--r-${id}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html),
    `--r-${id}`, 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-ID: <logo@interesting-rocks>', 'Content-Disposition: inline; filename="logo.png"', '', b64(logo), `--r-${id}--`, `--a-${id}--`, ''].join('\n')
}

/** Hands one message to the mail command; { ok, error }. */
export function sendMail(m, env = process.env) {
  if (!env.CHECKER_MAIL_TO || !env.CHECKER_MAIL_COMMAND) return { ok: false, error: 'CHECKER_MAIL_TO and CHECKER_MAIL_COMMAND are not set' }
  const r = spawnSync('bash', ['-c', env.CHECKER_MAIL_COMMAND], { input: rawMail(m, { from: env.CHECKER_MAIL_FROM || env.CHECKER_MAIL_TO, to: env.CHECKER_MAIL_TO }), encoding: 'utf8', timeout: 120000 })
  return r.status === 0 ? { ok: true } : { ok: false, error: (r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 200) }
}
