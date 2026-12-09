import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogue } from '@rocks/core/text'

// Vitest runs from the mobile folder.
const file = resolve(process.cwd(), 'app/spa-loading-template.html')
const html = readFileSync(file, 'utf8')
const markup = html.replace(/<script>[\s\S]*<\/script>/, '')
const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? ''

function load(): void {
  document.body.innerHTML = markup
  // The template's script is page code: run it as the page would.
  new Function(script)()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('loading template', () => {
  it('AU-BOOT-09 the words it shows that the catalogue has are the catalogue words [REQ-03]', () => {
    const values = new Set(Object.values(catalogue))
    for (const text of ['Interesting Rocks', 'Opening the map…', 'Show details', 'Something went wrong. Try again.']) {
      expect(values.has(text), text).toBe(true)
      expect(html.includes(text), text).toBe(true)
    }
  })

  it('AU-BOOT-10 a script error before Vue mounts prints its message into the page and offers the details [REQ-05]', () => {
    load()
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom in init', filename: 'entry.js', lineno: 7 }))
    const details = document.getElementById('ir-loading-details') as HTMLElement
    expect(details.hidden).toBe(false)
    expect(details.textContent).toContain('boom in init')
    expect(document.getElementById('ir-loading-status')?.textContent).toBe('Something went wrong. Try again.')
  })

  it('AU-BOOT-11 an unhandled rejection is printed too [REQ-05]', () => {
    load()
    const reason = new Error('no data')
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }))
    expect((document.getElementById('ir-loading-details') as HTMLElement).textContent).toContain('no data')
  })

  it('AU-BOOT-12 after eight seconds it says it is still starting and shows the details button, not before [REQ-05]', () => {
    load()
    const still = document.getElementById('ir-loading-still') as HTMLElement
    const button = document.getElementById('ir-loading-details-button') as HTMLElement
    vi.advanceTimersByTime(7999)
    expect(still.hidden).toBe(true)
    expect(button.hidden).toBe(true)
    vi.advanceTimersByTime(1)
    expect(still.hidden).toBe(false)
    expect(button.hidden).toBe(false)
    button.click()
    expect((document.getElementById('ir-loading-details') as HTMLElement).hidden).toBe(false)
  })
})
