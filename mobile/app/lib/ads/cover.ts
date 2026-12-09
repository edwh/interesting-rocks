// When the network's banner may be on the screen (decision I-38). The banner is drawn natively over the web view, so it
// cannot be covered by anything of the page: anything that would cover the slot, or stand where the person is busy
// next to it, takes the banner off instead, and the slot under it shows the owner's own advertisement or the
// placeholder until the banner comes back. One rule, a function of what the page knows, so each case is tested.

export interface BannerMoment {
  /** The slot is on this screen (the layout's own rule of decision I-21: not on first start, a permission
   *  explanation, sign-in or account, or the start-up screen). */
  slotShown: boolean
  /** The Welcome sheet is closed and the offer of nearby alerts has been decided and is closed, this start. */
  firstStartDone: boolean
  /** How many layers are open over the screen: sheets, full-height layers, the menu, a dialog (ui store depth). */
  layersOpen: number
  /** A text field has the focus, so the keyboard is up or coming. */
  typing: boolean
  /** Something the stores do not know of stands over the slot (looked for at points along it). */
  covered: boolean
  /** The phone has a connection (offline the slot shows the placeholder). */
  online: boolean
  /** The app is on the screen. */
  visible: boolean
}

export type BannerHold = 'no_slot' | 'first_start' | 'layer' | 'keyboard' | 'covered' | 'offline' | 'hidden'

/** Why the banner must be off the screen now, or null when it may be on it. */
export function bannerHold(m: BannerMoment): BannerHold | null {
  if (!m.slotShown) return 'no_slot'
  if (!m.visible) return 'hidden'
  if (!m.firstStartDone) return 'first_start'
  if (!m.online) return 'offline'
  if (m.layersOpen > 0) return 'layer'
  if (m.typing) return 'keyboard'
  if (m.covered) return 'covered'
  return null
}

/** True when the element takes typed text (the keyboard is up for it). */
export function takesText(el: Element | null): boolean {
  if (el === null) return false
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea') return true
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image', 'hidden'].includes(type)
  }
  return (el as HTMLElement).isContentEditable === true
}

/**
 * True when something other than the slot is the topmost thing at any of three points along the slot's middle
 * (`at` is document.elementFromPoint). A slot not laid out (no size) counts as covered.
 */
export function slotCovered(slot: Element, at: (x: number, y: number) => Element | null): boolean {
  const r = slot.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return true
  const y = r.top + r.height / 2
  return [0.2, 0.5, 0.8].some((f) => {
    const top = at(r.left + r.width * f, y)
    return top !== null && top !== slot && !slot.contains(top)
  })
}
