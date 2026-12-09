// Accessibility checks of our own (testing.md section 7, D-TEST-11): no third-party checker is used. The checking
// rules (a name, a 48 px target, contrast) are core's (core/src/a11y); this file only reads the page, so the same rules
// run in the browser as in the unit tests. No test code lives here.
import type { Page } from '@playwright/test'
import { checkElements, contrastRatio, isLargeText } from '../../../core/src/a11y'
import type { ElementInfo, TokenPair, Violation } from '../../../core/src/a11y'

export interface ControlInfo extends ElementInfo {
  /** A short description for a message: the test id or the text. */
  where: string
  /** An inline link inside a sentence is exempt from the size rule (ux.md section B). */
  inline: boolean
  /** The test id of the nearest region around it. */
  region: string
}

/**
 * Controls that the design lets be smaller than 48 px, each with its reason and the least size they still keep.
 * The map's credit is 12 px text that opens Credits (ux.md D-UX-19): 24 px is the WCAG 2.2 minimum (2.5.8).
 */
export const REVIEWED_SMALL_TARGETS: ReadonlyArray<{ region: string; min: number; reason: string }> = [
  { region: 'map-attribution', min: 24, reason: 'the credit is 12 px text by design (D-UX-19); WCAG 2.2 2.5.8 asks 24 px' },
]

const SELECTOR = 'button, a[href], input, select, textarea, [role=button], [role=switch], [role=link], [tabindex]'

/** Every control a person can reach now: visible, not inert, not hidden from readers. */
export async function collectControls(page: Page): Promise<ControlInfo[]> {
  return page.evaluate((selector) => {
    const out: unknown[] = []
    const visible = (el: Element): boolean => {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return false
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        if (s.display === 'none' || s.visibility === 'hidden') return false
        if (e.hasAttribute('inert') || e.getAttribute('aria-hidden') === 'true') return false
      }
      return true
    }
    const textOf = (id: string | null): string =>
      (id ?? '')
        .split(/\s+/)
        .map((i) => document.getElementById(i)?.textContent ?? '')
        .join(' ')
    for (const el of Array.from(document.querySelectorAll(selector))) {
      if (!visible(el)) continue
      if (el.closest('.leaflet-control-container, .leaflet-tile-pane, .leaflet-overlay-pane')) continue
      const he = el as HTMLElement
      const inputs = el as HTMLInputElement
      const labels = inputs.labels ? Array.from(inputs.labels).map((l) => l.textContent ?? '').join(' ') : ''
      // A tick box or a radio is touched through its label: the label's box is the target.
      const lab = inputs.labels && inputs.labels.length > 0 && (inputs.type === 'checkbox' || inputs.type === 'radio') ? inputs.labels[0] : null
      const own = el.getBoundingClientRect()
      const lr = lab ? lab.getBoundingClientRect() : null
      const r = lr && lr.width * lr.height > own.width * own.height ? lr : own
      const tag = el.tagName.toLowerCase()
      const display = getComputedStyle(el).display
      // A link that runs on in a line of text (display: inline) is exempt from the size rule (ux.md section B).
      const inline = tag === 'a' && display === 'inline'
      out.push({
        tag,
        role: el.getAttribute('role') ?? undefined,
        type: inputs.type || undefined,
        href: el.getAttribute('href') ?? undefined,
        tabindex: el.hasAttribute('tabindex') ? Number(el.getAttribute('tabindex')) : undefined,
        ariaLabel: el.getAttribute('aria-label') ?? undefined,
        labelledByText: textOf(el.getAttribute('aria-labelledby')) || undefined,
        labelText: labels || undefined,
        text: he.innerText ?? el.textContent ?? '',
        alt: el.getAttribute('alt') ?? undefined,
        title: el.getAttribute('title') ?? undefined,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100,
        where: el.getAttribute('data-testid') ?? `${tag}${he.innerText ? ` "${he.innerText.slice(0, 24)}"` : ''}`,
        inline,
        region: el.closest('[data-testid]')?.getAttribute('data-testid') ?? '',
      })
    }
    return out
  }, SELECTOR) as Promise<ControlInfo[]>
}

export interface ControlViolation extends Violation {
  where: string
}

/** Names and targets. Inline links in a sentence need a name but not 48 px. */
export function controlViolations(controls: readonly ControlInfo[], o: { minTarget?: number } = {}): ControlViolation[] {
  const found = checkElements(controls, o).map((v) => ({ ...v, where: controls[v.index]?.where ?? '?' }))
  return found.filter((v) => {
    if (v.code !== 'small-target') return true
    const c = controls[v.index] as ControlInfo
    if (c.inline) return false
    const reviewed = REVIEWED_SMALL_TARGETS.find((r) => r.region === c.region)
    return !(reviewed && (c.width ?? 0) >= reviewed.min && (c.height ?? 0) >= reviewed.min)
  })
}

export interface TextSample {
  text: string
  fg: string
  bg: string
  sizePx: number
  bold: boolean
  /** Why the background could not be told: over a picture, or the bare map. */
  unknown?: string
  where: string
}

/** The colour and the background of every piece of visible text on the page. */
export async function collectText(page: Page): Promise<TextSample[]> {
  return page.evaluate(() => {
    const out: unknown[] = []
    // Computed colours come back as rgb() or rgba(), or as color(srgb ...) when a rule mixed them: a canvas turns any of them into rgba.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const parse = (c: string): number[] => {
      const plain = /^rgba?\(([^)]+)\)$/.exec(c.trim())
      if (plain) return (plain[1] as string).split(',').map((x) => parseFloat(x))
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = c
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      // A translucent colour is read back premultiplied-then-rounded; recover the alpha from the painted pixel.
      return [d[0] as number, d[1] as number, d[2] as number, (d[3] as number) / 255]
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const seen = new Set<Element>()
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!el || seen.has(el) || !(n.textContent ?? '').trim()) continue
      if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue
      seen.add(el)
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      let hidden = false
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        if (s.display === 'none' || s.visibility === 'hidden' || e.hasAttribute('inert') || e.getAttribute('aria-hidden') === 'true') hidden = true
        if (e.classList.contains('sr-only')) hidden = true
      }
      if (hidden) continue
      const s = getComputedStyle(el)
      const fgc = parse(s.color)
      // The background: the nearest opaque colour up the tree, translucent ones blended on the way.
      const layers: number[][] = []
      let unknown: string | undefined
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e)
        if (cs.backgroundImage !== 'none') {
          unknown = 'a picture or gradient'
          break
        }
        const b = parse(cs.backgroundColor)
        if ((b[3] ?? 1) > 0) layers.push(b)
        if ((b[3] ?? 1) >= 1) break
        if (e.classList.contains('leaflet-container') && layers.length === 0) {
          unknown = 'the bare map'
          break
        }
      }
      let base = [255, 255, 255]
      for (const l of layers.reverse()) {
        const a = l[3] ?? 1
        base = [0, 1, 2].map((i) => (l[i] as number) * a + (base[i] as number) * (1 - a))
      }
      const fa = fgc[3] ?? 1
      out.push({
        text: (n.textContent ?? '').trim().slice(0, 40),
        fg: `rgba(${fgc[0]}, ${fgc[1]}, ${fgc[2]}, ${fa})`,
        bg: `rgb(${Math.round(base[0] as number)}, ${Math.round(base[1] as number)}, ${Math.round(base[2] as number)})`,
        sizePx: parseFloat(s.fontSize),
        bold: Number(s.fontWeight) >= 700 || s.fontWeight === 'bold',
        unknown,
        where: el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName.toLowerCase(),
      })
    }
    return out
  }) as Promise<TextSample[]>
}

export interface ContrastViolation {
  text: string
  where: string
  ratio: number
  needs: number
}

/**
 * Text that is too faint for its background. Text over a picture or the bare map cannot be judged from the styles;
 * the ones on the reviewed list in tokens.json (`overImages`) are passed with their reason, and any other is reported.
 */
export function contrastViolations(samples: readonly TextSample[], reviewed: readonly string[]): ContrastViolation[] {
  const out: ContrastViolation[] = []
  for (const s of samples) {
    if (s.unknown) {
      if (!reviewed.some((id) => s.where.includes(id))) out.push({ text: s.text, where: `${s.where} (${s.unknown})`, ratio: 0, needs: 0 })
      continue
    }
    const needs = isLargeText(s.sizePx, s.bold) ? 3 : 4.5
    const ratio = contrastRatio(s.fg, s.bg)
    if (ratio < needs) out.push({ text: s.text, where: s.where, ratio: Math.round(ratio * 100) / 100, needs })
  }
  return out
}

export type Look = 'light' | 'dark' | 'light-strong' | 'dark-strong'

/** The colours the page itself carries (its custom properties) for each pair of tokens.json, in the look now set. */
export async function pageTokenRatios(page: Page, pairs: readonly TokenPair[]): Promise<Array<TokenPair & { ratio: number }>> {
  const colours = await page.evaluate((names) => {
    const s = getComputedStyle(document.documentElement)
    return Object.fromEntries(names.map((n) => [n, s.getPropertyValue(`--${n}`).trim()]))
  }, [...new Set(pairs.flatMap((p) => [p.fg, p.bg]))])
  return pairs.map((p) => ({ ...p, ratio: contrastRatio(colours[p.fg] as string, colours[p.bg] as string) }))
}

/** Sets the look the way the app does: the theme and the contrast attributes on the root. */
export async function setLook(page: Page, look: Look): Promise<void> {
  await page.evaluate((l) => {
    const root = document.documentElement
    root.dataset.theme = l.startsWith('dark') ? 'dark' : 'light'
    if (l.endsWith('strong')) root.dataset.contrast = 'high'
    else delete root.dataset.contrast
  }, look)
}

/** Text at 200 per cent: the root font size doubled, whatever the app's own setting says. */
export async function textAt200(page: Page): Promise<void> {
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
}

/** Does the page scroll sideways? */
export async function horizontalOverflow(page: Page): Promise<{ scrollWidth: number; innerWidth: number }> {
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }))
}
