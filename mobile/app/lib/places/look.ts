// How one of the person's own places looks (new-places.md section 2 step 6, ux.md S-08 "The pin"): the layer's colour and glyph,
// or for "I am not sure" the muted colour with the glyph `ask`, a question mark drawn here as SVG (the data's glyphs have none);
// and the square pin's markup for the map, in its three looks: waiting (a dashed ring outside the rim), accepted (plain) and
// faded (not accepted, not checked in time, taken off, or failed: white fill, glyph in the layer colour, 45 per cent). Never a
// visited or wanted badge. Pure.
import { glyphSvg } from '@rocks/core/icons'
import type { LayerRow } from '@rocks/core/ports'
import type { PlaceStatusView } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'

export interface OwnLook {
  colour: string
  ink: string
  icon: string
}

/** The glyph name of "I am not sure". */
export const ASK_GLYPH = 'ask'
/** The muted colour (a token, read where the pin is drawn) and white glyph ink of a place of no layer. */
const UNSURE: OwnLook = { colour: 'var(--muted)', ink: '#ffffff', icon: ASK_GLYPH }

const SAFE_COLOUR = /^[#a-zA-Z0-9(),.%\s-]+$/
const safe = (c: string): string => (SAFE_COLOUR.test(c) ? c : 'currentColor')

/** The look of an own place in layer `key` (null: not sure), from the data's layers. */
export function ownLook(key: string | null, layers: readonly Pick<LayerRow, 'key' | 'color' | 'ink' | 'icon'>[]): OwnLook {
  const l = key === null ? undefined : layers.find((x) => x.key === key)
  return l === undefined ? UNSURE : { colour: l.color, ink: l.ink, icon: l.icon || 'star' }
}

/** The question mark of `ask`, in `ink` (or the current colour). */
export function askSvg(size: number, ink = 'currentColor'): string {
  return (
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${safe(ink)}" stroke-width="2.8" ` +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M8.6 9.2a3.4 3.4 0 1 1 4.9 3.05c-.9.45-1.5 1.25-1.5 2.25v.6"/><path d="M12 19h.01"/></svg>'
  )
}

/** The glyph of a look, at `size` px. */
export function glyphFor(look: OwnLook, size: number, ink?: string): string {
  return look.icon === ASK_GLYPH ? askSvg(size, ink ?? 'currentColor') : glyphSvg(look.icon, { size, ink })
}

/** The square pin as markup for the map's marker (the glyph takes the CSS colour: white, or the layer colour when faded). */
export function ownPinHtml(look: OwnLook, state: PlaceStatusView['look'], selected: boolean): string {
  const cls = ['pin', 'own', `own-${state}`, ...(selected ? ['selected'] : [])].join(' ')
  return `<span class="${cls}" data-look="${state}" style="--c:${safe(look.colour)};--k:${safe(look.ink)}">${glyphFor(look, 12)}</span>`
}

/** The pin's name for a screen reader: "Trough by the gate, added by you, Waiting to be checked". */
export function ownPinLabel(name: string, status: Pick<PlaceStatusView, 'word'>): string {
  return t('place_mine.pin_label', { name, state: t(status.word.key, status.word.params) })
}
