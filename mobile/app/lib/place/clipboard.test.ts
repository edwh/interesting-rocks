import { describe, expect, it } from 'vitest'
import { copyText } from './clipboard'

describe('copyText', () => {
  it('AU-COPY-01 it uses the clipboard of the page when there is one [REQ-03]', async () => {
    const got: string[] = []
    const ok = await copyText('54.45123, -2.99871', { clipboard: { writeText: async (s: string) => void got.push(s) } }, null)
    expect(ok).toBe(true)
    expect(got).toEqual(['54.45123, -2.99871'])
  })

  it('AU-COPY-02 a refused clipboard falls back to the older copy command, and reports whether that worked [REQ-03]', async () => {
    const calls: string[] = []
    const doc = {
      body: { appendChild: () => {}, removeChild: () => {} },
      createElement: () => ({ value: '', style: {}, setAttribute: () => {}, select: () => {}, focus: () => {} }),
      execCommand: (c: string) => (calls.push(c), true),
    }
    const refuse = { clipboard: { writeText: async () => Promise.reject(new Error('denied')) } }
    expect(await copyText('x', refuse, doc as never)).toBe(true)
    expect(calls).toEqual(['copy'])
    const failing = { ...doc, execCommand: () => false }
    expect(await copyText('x', refuse, failing as never)).toBe(false)
  })

  it('AU-COPY-03 with neither way it says it could not copy rather than throwing [REQ-03]', async () => {
    expect(await copyText('x', {}, null)).toBe(false)
  })
})
