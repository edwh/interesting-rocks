// Puts text on the phone's clipboard. The page's own clipboard first (the WebView allows it on the app's secure
// origin); the older select-and-copy command if that is refused. The navigator and the document are arguments so a
// test can give it fakes. Returns false, never throws, when neither works.

interface ClipboardNav {
  clipboard?: { writeText(text: string): Promise<void> }
}
interface CopyDoc {
  body: { appendChild(el: unknown): unknown; removeChild(el: unknown): unknown }
  createElement(tag: string): { value: string; style: Record<string, string>; setAttribute(n: string, v: string): void; select(): void; focus(): void }
  execCommand(command: string): boolean
}

export async function copyText(
  text: string,
  nav: ClipboardNav = typeof navigator === 'undefined' ? {} : (navigator as ClipboardNav),
  doc: CopyDoc | null = typeof document === 'undefined' ? null : (document as unknown as CopyDoc),
): Promise<boolean> {
  try {
    if (nav.clipboard) {
      await nav.clipboard.writeText(text)
      return true
    }
  } catch {
    // Refused (no permission, or the page is not focused): try the older way.
  }
  if (!doc) return false
  const el = doc.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.opacity = '0'
  doc.body.appendChild(el)
  try {
    el.focus()
    el.select()
    return doc.execCommand('copy')
  } catch {
    return false
  } finally {
    doc.body.removeChild(el)
  }
}
