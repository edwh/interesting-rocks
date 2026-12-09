import { describe, expect, it } from 'vitest'
import { PRIVACY_VALUES, fillPrivacy, parsePrivacy } from './privacy'

// The shipped notice, read from disk (the app gets it from the build; see mobile/modules/privacy.ts). Node's types are
// not part of the app's type check, so fs is typed here by hand.
async function shippedNotice(): Promise<string> {
  // Vitest runs in mobile/.
  const fs = (await import('node:fs')) as unknown as { readFileSync(p: string, enc: 'utf8'): string }
  return fs.readFileSync('../core/text/privacy.en-GB.md', 'utf8')
}

describe('parsePrivacy', () => {
  it('AU-PRIV-01 headings, paragraphs and lists are read, wrapped lines joined [REQ-14]', () => {
    const md = '# Title\n\n## First\n\nOne line\nwraps here.\n\n- item one\n  continues\n- item two\n\nAfter.\n'
    expect(parsePrivacy(md)).toEqual([
      { kind: 'title', text: 'Title' },
      { kind: 'heading', text: 'First' },
      { kind: 'para', text: 'One line wraps here.' },
      { kind: 'list', items: ['item one continues', 'item two'] },
      { kind: 'para', text: 'After.' },
    ])
  })

  it('AU-PRIV-02 the owner values are filled; one not set stays visible as its placeholder [REQ-14][REQ-17]', () => {
    const filled = fillPrivacy('Run by {owner}. Write to {contact}. Kept {log_days} days.', {
      owner: 'A Person',
      contact: 'a@example.org',
      mailer: '',
      delete_url: '',
      log_days: '14',
    })
    expect(filled).toBe('Run by A Person. Write to a@example.org. Kept 14 days.')
    expect(fillPrivacy('Mail by {mailer}.', { owner: '', contact: '', mailer: '', delete_url: '', log_days: '' })).toBe(
      'Mail by {mailer}.',
    )
    expect(PRIVACY_VALUES).toEqual(['owner', 'contact', 'mailer', 'delete_url', 'log_days'])
  })

  it('AU-PRIV-03 the shipped notice parses into its sections and names postcodes.io, OpenStreetMap and Wikimedia Commons [REQ-14]', async () => {
    const blocks = parsePrivacy(await shippedNotice())
    expect(blocks[0]).toEqual({ kind: 'title', text: 'Privacy notice' })
    const headings = blocks.filter((b) => b.kind === 'heading').map((b) => (b.kind === 'heading' ? b.text : ''))
    expect(headings.length).toBeGreaterThanOrEqual(8)
    const all = JSON.stringify(blocks)
    for (const name of ['postcodes.io', 'OpenStreetMap', 'Wikimedia Commons']) expect(all).toContain(name)
  })
})
