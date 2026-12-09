// Reading the list as a person scrolls it (ux.md S-07: the list draws a window of rows at a time). No test code lives here.
import type { Page } from '@playwright/test'

export type ListEntry = { kind: 'heading'; text: string } | { kind: 'row'; id: string; text: string }

/**
 * Scrolls the list from the top to the bottom, half a screen at a time, and returns every heading and row in the order
 * they were met. A row that is only reached by scrolling is therefore proof that the list has no cap.
 */
export async function readList(page: Page): Promise<ListEntry[]> {
  return page.evaluate(async () => {
    const scroller = document.querySelector('[data-testid=list-scroller]') as HTMLElement
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
    const out: Array<{ kind: 'heading'; text: string } | { kind: 'row'; id: string; text: string }> = []
    const seenRows = new Set<string>()
    const seenHeads = new Set<string>()
    const take = (): void => {
      const els = document.querySelectorAll('[data-testid=sticky-heading], [data-testid=list-scroller] > *')
      for (const el of Array.from(els)) {
        const head = el.matches('[data-testid=sticky-heading]') ? el : el.querySelector('[data-testid=layer-heading]') ?? (el.matches('[data-testid=layer-heading]') ? el : null)
        if (head) {
          const text = (head as HTMLElement).innerText.replace(/\s+/g, ' ').trim()
          if (text && !seenHeads.has(text)) {
            seenHeads.add(text)
            out.push({ kind: 'heading', text })
          }
          continue
        }
        const id = el.getAttribute('data-testid')?.replace(/^place-row-/, '')
        if (el.getAttribute('data-testid')?.startsWith('place-row-') && id && !seenRows.has(id)) {
          seenRows.add(id)
          out.push({ kind: 'row', id, text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim() })
        }
      }
    }
    scroller.scrollTop = 0
    await frame()
    take()
    let guard = 0
    while (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1 && guard++ < 2000) {
      scroller.scrollTop += Math.max(40, Math.floor(scroller.clientHeight / 2))
      await frame()
      take()
    }
    return out
  })
}

export const rowsOf = (entries: ListEntry[]): Array<{ id: string; text: string }> =>
  entries.flatMap((e) => (e.kind === 'row' ? [{ id: e.id, text: e.text }] : []))
export const headingsOf = (entries: ListEntry[]): string[] => entries.flatMap((e) => (e.kind === 'heading' ? [e.text] : []))
