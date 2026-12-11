import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { getActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'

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
 *
 * Pick mode (LAYER.PICK, ux.md section B "Choose on the map", review 7): every layer already open when pick mode opens
 * steps aside until it closes. It holds nothing inert and traps no focus meanwhile, so the map moves under the cross
 * for a finger, a mouse, the keyboard and a screen reader; both come back with the layer. The rule is here, once, so
 * no screen that hides itself for pick mode has to remember it. A layer opened while pick mode is open is above it
 * and stays modal.
 */
export function useModalFocus(
  root: Ref<HTMLElement | null>,
  heading: Ref<HTMLElement | null>,
  o: { inertMap?: boolean; modal?: () => boolean } = {},
) {
  let opener: Element | null = null
  const inerted: Element[] = []
  // (inside a component the store comes from the app's own pinia; a layer drawn with none has no pick mode to step aside for)
  const ui = getActivePinia() ? useUiStore() : null
  const pickOpen = (): boolean => ui?.has(LAYER.PICK) ?? false
  /** Pick mode opened while this layer was open: it has stepped aside for the map. */
  const asideForPick = ref(false)
  const modal = (): boolean => (o.modal?.() ?? true) && !asideForPick.value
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
  // Pick mode opening while this layer is open puts it aside; pick mode closing brings it back. The control inside the
  // layer that had focus ("Choose on the map", "Change") is noted before the layer is hidden (this runs before the page is
  // drawn again), and has focus back once the layer shows again, unless something else (a question) took it meanwhile.
  let asideFocus: Element | null = null
  watch(pickOpen, (open) => {
    if (!mounted) return
    const doc = root.value?.ownerDocument ?? document
    if (open) {
      const active = doc.activeElement
      asideFocus = active !== null && root.value?.contains(active) === true ? active : null
    }
    asideForPick.value = open
    if (open) return
    const back = asideFocus
    asideFocus = null
    void nextTick(() => {
      const now = doc.activeElement
      if (back instanceof HTMLElement && back.isConnected && (now === null || now === doc.body)) back.focus()
    })
  })
  watch(modal, (on) => mounted && holdMap(on))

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
