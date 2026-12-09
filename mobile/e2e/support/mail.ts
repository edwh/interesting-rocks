// The mail the real server wrote as files (testing.md 4.3): the server's own file mailer, MAIL_OUTBOX_DIR, instead of
// an SMTP sink. The server's SMTP code has its own tests against a local sink; here what matters is the link and the
// code a person would read in the mail, so a file is enough and nothing can be lost on the way. Plain functions over a
// folder, so they are tested without a server (mail.test.ts).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export interface Mail {
  to: string
  subject: string
  text: string
  html: string
  kind: string
  /** The file, for a message when a test fails. */
  file: string
}

/** Every mail in the folder, oldest first (the file's modification time, then the counter in its name). */
export function allMail(dir: string): Mail[] {
  if (!existsSync(dir)) return []
  const rows: Array<{ m: Mail; t: number; n: number }> = []
  for (const name of readdirSync(dir)) {
    const hit = /^(\d+)-(\d+)\.json$/.exec(name)
    if (!hit) continue
    const file = join(dir, name)
    let raw: Record<string, string>
    try {
      raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    } catch {
      continue // a file still being written; the next poll reads it whole
    }
    rows.push({
      m: { to: raw.to ?? '', subject: raw.subject ?? '', text: raw.text ?? '', html: raw.html ?? '', kind: raw.kind ?? '', file },
      t: statSync(file).mtimeMs,
      n: Number(hit[2]),
    })
  }
  rows.sort((a, b) => a.n - b.n || a.t - b.t)
  return rows.map((r) => r.m)
}

/** The mail sent to one address (case folded), oldest first. */
export function mailTo(dir: string, to: string): Mail[] {
  const want = to.trim().toLowerCase()
  return allMail(dir).filter((m) => m.to.trim().toLowerCase() === want)
}

/** The addresses in a mail's plain text, in order. */
export function linksIn(m: Pick<Mail, 'text'>): string[] {
  return (m.text.match(/https?:\/\/[^\s<>"')]+/g) ?? []).map((l) => l.replace(/[.,;]+$/, ''))
}

/** The first link that starts with an origin (the web origin of the run), or throws saying what was there. */
export function linkStartingWith(m: Mail, origin: string): string {
  const found = linksIn(m).find((l) => l.startsWith(origin))
  if (!found) throw new Error(`no link starting with ${origin} in the mail "${m.subject}" to ${m.to}; links: ${linksIn(m).join(' ') || 'none'}`)
  return found
}

/** The first run of six digits in the plain text: the deletion code. */
export function codeIn(m: Pick<Mail, 'text'>): string {
  const hit = /(?<![0-9])([0-9]{6})(?![0-9])/.exec(m.text)
  if (!hit) throw new Error(`no six-digit code in: ${m.text}`)
  return hit[1] as string
}
