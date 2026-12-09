import { onBeforeUnmount, onMounted } from 'vue'
import type { Ref } from 'vue'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The elements the map's root carries so a modal layer can make them unreachable (README: data-map-root). */
export const MAP_ROOT_SELECTOR = '[data-map-root]'

/** How many open layers hold each element inert; the element is released when the last one closes. */
const holds = new WeakMap<Element, number>()
function hold(el: Element): void {
  holds.set(el, (holds.get(el) ?? 0) + 1)
  el.setAttribute('inert', '')
}
function release(el: Element): void {
  const n = (holds.get(el) ?? 1) - 1
  holds.set(el, n)
  if (n <= 0) el.removeAttribute('inert')
}

/**
 * What a modal layer does for people who do not see it (ux.md section B): focus goes to its heading, Tab stays
 * inside, the map behind is `inert` while it is open, and focus returns to what opened it when it closes.
 * `heading` is the element to focus first; `root` is the layer's own element.
 */
export function useModalFocus(root: Ref<HTMLElement | null>, heading: Ref<HTMLElement | null>, o: { inertMap?: boolean } = {}) {
  let opener: Element | null = null
  const inerted: Element[] = []

  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || root.value === null) return
    const items = [...root.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute('hidden'))
    if (items.length === 0) {
      e.preventDefault()
      heading.value?.focus()
      return
    }
    const first = items[0] as HTMLElement
    const last = items[items.length - 1] as HTMLElement
    const active = root.value.ownerDocument.activeElement
    if (e.shiftKey && (active === first || active === heading.value)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  onMounted(() => {
    const doc = root.value?.ownerDocument ?? document
    opener = doc.activeElement
    if (o.inertMap !== false) {
      for (const el of doc.querySelectorAll(MAP_ROOT_SELECTOR)) {
        hold(el)
        inerted.push(el)
      }
    }
    heading.value?.focus()
    root.value?.addEventListener('keydown', onKey)
  })

  onBeforeUnmount(() => {
    root.value?.removeEventListener('keydown', onKey)
    for (const el of inerted) release(el)
    inerted.length = 0
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    else (document.querySelector(MAP_ROOT_SELECTOR) as HTMLElement | null)?.focus?.()
  })
}
