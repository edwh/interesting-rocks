import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The nearby alerts screens take every colour and shadow from the tokens (ux.md section A), so dark mode and the
// high-contrast setting reach them. A literal colour in a style block is a defect.
const dir = dirname(fileURLToPath(import.meta.url))
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g

describe('alerts components and tokens', () => {
  it('CT-ALERT-35 no alerts component names a colour in a style block: colours and shadows come from the tokens [REQ-12]', () => {
    const found: string[] = []
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.vue'))) {
      const src = readFileSync(join(dir, f), 'utf8')
      for (const block of src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        for (const m of (block[1] ?? '').matchAll(LITERAL)) found.push(`${f}: ${m[0]}`)
      }
    }
    expect(found).toEqual([])
  })
})
