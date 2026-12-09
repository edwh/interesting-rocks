// The privacy notice (ux.md S-21) is core/text/privacy.en-GB.md, the same file the server serves. It is written in
// a small part of Markdown: "# " the title, "## " a heading, "- " a list item, blank lines between blocks, and lines
// wrapped inside a block. This reads it into blocks that the page draws with ordinary elements (no HTML from text).

export type PrivacyBlock =
  | { kind: 'title'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'para'; text: string }
  | { kind: 'list'; items: string[] }

/** The owner values the notice may hold (ux.md D-UX table 7; scripts/app/lint-text.mjs PRIVACY_VALUES). */
export const PRIVACY_VALUES = ['owner', 'contact', 'mailer', 'delete_url', 'log_days'] as const
export type PrivacyValues = Record<(typeof PRIVACY_VALUES)[number], string>

/**
 * Puts the owner's values into the notice. A value the build was not given stays as its placeholder, so a
 * gap is plain to see; the handover lists them as to be filled before any store release (REQ-17).
 */
export function fillPrivacy(md: string, values: PrivacyValues): string {
  return md.replace(/\{([a-z_]+)\}/g, (whole, name: string) => {
    const v = (values as Record<string, string | undefined>)[name]
    return typeof v === 'string' && v.trim() !== '' ? v : whole
  })
}

export function parsePrivacy(md: string): PrivacyBlock[] {
  const out: PrivacyBlock[] = []
  let para: string[] = []
  let list: string[] | null = null

  function endPara(): void {
    if (para.length > 0) out.push({ kind: 'para', text: para.join(' ') })
    para = []
  }
  function endList(): void {
    if (list !== null) out.push({ kind: 'list', items: list })
    list = null
  }

  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') {
      endPara()
      endList()
      continue
    }
    const heading = /^(#{1,2})\s+(.*)$/.exec(line)
    if (heading) {
      endPara()
      endList()
      out.push({ kind: heading[1] === '#' ? 'title' : 'heading', text: heading[2] ?? '' })
      continue
    }
    const item = /^-\s+(.*)$/.exec(line)
    if (item) {
      endPara()
      list ??= []
      list.push(item[1] ?? '')
      continue
    }
    if (list !== null && /^\s/.test(raw)) {
      // An indented line carries on the list item above it.
      list[list.length - 1] += ` ${line}`
      continue
    }
    endList()
    para.push(line)
  }
  endPara()
  endList()
  return out
}
