import { onBeforeUnmount, onMounted, watch } from 'vue'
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
 * `modal`, when given, may turn false while the layer is open (a side panel on a wide window, ux.md 1.5): the map
 * beside it is then reachable and Tab leaves the panel; it is held inert again as soon as `modal` is true.
 */
export function useModalFocus(
  root: Ref<HTMLElement | null>,
  heading: Ref<HTMLElement | null>,
  o: { inertMap?: boolean; modal?: () => boolean } = {},
) {
  let opener: Element | null = null
  const inerted: Element[] = []
  const modal = (): boolean => o.modal?.() ?? true
  let mounted = false

  function holdMap(on: boolean): void {
    if (o.inertMap === false) return
    if (on && inerted.length === 0) {
      const doc = root.value?.ownerDocument ?? document
      for (const el of doc.querySelectorAll(MAP_ROOT_SELECTOR)) {
        hold(el)
        inerted.push(el)
      }
    } else if (!on) {
      for (const el of inerted) release(el)
      inerted.length = 0
    }
  }
  if (o.modal !== undefined) watch(modal, (on) => mounted && holdMap(on))

  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || root.value === null || !modal()) return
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
    mounted = true
    holdMap(modal())
    heading.value?.focus()
    root.value?.addEventListener('keydown', onKey)
  })

  onBeforeUnmount(() => {
    mounted = false
    root.value?.removeEventListener('keydown', onKey)
    holdMap(false)
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    else (document.querySelector(MAP_ROOT_SELECTOR) as HTMLElement | null)?.focus?.()
  })
}
